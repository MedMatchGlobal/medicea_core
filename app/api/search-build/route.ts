// Builds the medicea search layer (schema medicea_search) from the catalogue, by code.
// Preview deployments only. Uses the build login, which can read the catalogue and write ONLY in medicea_search.
// No SQL is accepted from the request: `step` picks a fixed step and `build` is a short id.
// No AI is called anywhere in this file.
import {NextResponse} from 'next/server';
import {parseItalianStrength} from '@/app/lib/search-layer/it-strength';
export const dynamic='force-dynamic';
export const maxDuration=300;

type Db={$transaction:(fn:(tx:any)=>Promise<any>,opts?:any)=>Promise<any>};
let client:Db|undefined;
function tidy(v:string):string{
 const m=v.match(/postgres(?:ql)?:\/\/[^\s'"]+/);if(m)return m[0];
 return /^[^\s:@\/]+:[^\s@]+@[^\s\/]+/.test(v)?'postgresql://'+v:v;
}
async function db():Promise<Db>{
 if(client)return client;
 let connection=tidy((process.env.MEDICEA_SEARCH_LAYER_DATABASE_URL||'').trim().replace(/^['"]|['"]$/g,''));
 try{const u=new URL(connection);
  if(/^verify-/.test(u.searchParams.get('sslmode')||''))u.searchParams.set('sslmode','require');
  for(const p of ['sslnegotiation','sslrootcert'])u.searchParams.delete(p);
  if(u.port==='6432')u.searchParams.set('pgbouncer','true');
  if(!u.searchParams.has('connection_limit'))u.searchParams.set('connection_limit','1');
  connection=u.toString();}catch{}
 const {PrismaClient}=await import('@prisma/client');
 return client=new PrismaClient({datasources:{db:{url:connection}},log:['error']}) as unknown as Db;
}

const S='medicea_search',C='medicine_catalogue';

function steps(b:string):Record<string,string[]>{
 const P=`${S}.presentation_${b}`,I=`${S}.ingredient_${b}`,X=`${S}.it_strength_${b}`,G=`${S}.stg_uk_${b}`;
 const REL=`(SELECT sources->'gb'->>'release_sha256' FROM ${S}.build_log WHERE build_id='${b}')`;
 const SNAP=`(SELECT sources->'it'->>'snapshot_id' FROM ${S}.build_log WHERE build_id='${b}')`;
 const NUMERIC=`'^[0-9]+(\\.[0-9]+)?$'`;
 return {
  // 1. Tables, and the sources this build is pinned to (the active NHS release and the newest verified Italian snapshot).
  init:[
   `CREATE TABLE IF NOT EXISTS ${S}.build_log(build_id text PRIMARY KEY, started_at timestamptz NOT NULL DEFAULT now(), finished_at timestamptz, status text NOT NULL DEFAULT 'building', sources jsonb NOT NULL, counts jsonb NOT NULL DEFAULT '{}', tests jsonb NOT NULL DEFAULT '[]')`,
   `INSERT INTO ${S}.build_log(build_id,sources) SELECT '${b}', jsonb_build_object(
      'gb',(SELECT to_jsonb(x) FROM (SELECT r.release_sha256,r.release_id,r.release_version,r.publication_date,r.verified_at FROM ${C}.dmd_feed_head h JOIN ${C}.dmd_release r USING(release_sha256)) x),
      'it',(SELECT to_jsonb(x) FROM (SELECT snapshot_id,dataset,retrieved_at,import_verified FROM ${C}.source_snapshot WHERE market_code='IT' AND import_verified ORDER BY retrieved_at DESC LIMIT 1) x))
    ON CONFLICT (build_id) DO NOTHING`,
   `CREATE TABLE IF NOT EXISTS ${P}(
      country text NOT NULL, presentation_id text NOT NULL, group_id text, name text NOT NULL,
      company text, company_role text NOT NULL,
      forms jsonb NOT NULL DEFAULT '[]', routes jsonb NOT NULL DEFAULT '[]',
      category text NOT NULL, status jsonb NOT NULL, documents jsonb NOT NULL DEFAULT '[]',
      substance_text text, strength_text text, amount_set jsonb, readiness text,
      source_snapshot text NOT NULL, source_date date, source_retrieved date, source_hash text NOT NULL, catalogue_ref jsonb NOT NULL,
      PRIMARY KEY(country,presentation_id))`,
   `CREATE TABLE IF NOT EXISTS ${I}(
      country text NOT NULL, presentation_id text NOT NULL, ordinal int NOT NULL,
      substance_source text NOT NULL, substance_code text, basis_substance_source text, basis_substance_code text,
      amount numeric, unit_source text, per_amount numeric, per_unit_source text, amount_text text,
      basis text NOT NULL, basis_source text, pairing text NOT NULL,
      PRIMARY KEY(country,presentation_id,ordinal))`,
   `CREATE TABLE IF NOT EXISTS ${X}(descr text PRIMARY KEY, status text NOT NULL, pattern text, amounts jsonb NOT NULL, matched_text text)`,
  ],
  // 2. UK: copy the active release's records once into a working table (dropped at the end).
  uk_stage:[
   `DROP TABLE IF EXISTS ${G}`,
   `CREATE TABLE ${G} AS SELECT v.record_kind AS k, v.record_key AS key, v.object_sha256 AS h, o.payload AS p
      FROM ${C}.dmd_versioned_record v JOIN ${C}.dmd_record_object o USING(object_sha256)
      WHERE v.release_sha256=${REL} AND v.record_kind IN ('actual_product','actual_pack','virtual_product','composition','product_form','product_route','substance','terminology')`,
   `CREATE INDEX ON ${G}(k,key)`,
   `CREATE INDEX ON ${G}(k,(p->>'virtual_product_id'))`,
   `CREATE INDEX ON ${G}(k,(p->>'actual_product_id'))`,
   `ANALYZE ${G}`,
  ],
  // 3. UK presentations: one row per NHS actual product (AMP).
  uk_presentations:[
   `DELETE FROM ${P} WHERE country='GB'`,
   `INSERT INTO ${P}(country,presentation_id,group_id,name,company,company_role,forms,routes,category,status,documents,source_snapshot,source_date,source_retrieved,source_hash,catalogue_ref)
    WITH term AS (SELECT p->>'domain' d, p->>'code' c, p->>'description' t FROM ${G} WHERE k='terminology'),
     comp AS (SELECT DISTINCT p->>'virtual_product_id' vp FROM ${G} WHERE k='composition'),
     forms AS (SELECT s.p->>'virtual_product_id' vp, jsonb_agg(jsonb_build_object('code',s.p->>'form_code','text',t.t) ORDER BY s.key) j FROM ${G} s LEFT JOIN term t ON t.d='FORM' AND t.c=s.p->>'form_code' WHERE s.k='product_form' GROUP BY 1),
     routes AS (SELECT s.p->>'virtual_product_id' vp, jsonb_agg(jsonb_build_object('code',s.p->>'route_code','text',t.t) ORDER BY s.key) j FROM ${G} s LEFT JOIN term t ON t.d='ROUTE' AND t.c=s.p->>'route_code' WHERE s.k='product_route' GROUP BY 1),
     packs AS (SELECT s.p->>'actual_product_id' amp, count(*) n, count(*) FILTER (WHERE s.p->>'discontinuation_code' IS NOT NULL) disc,
        jsonb_agg(DISTINCT coalesce(t.t,s.p->>'legal_category_code')) FILTER (WHERE s.p->>'legal_category_code' IS NOT NULL) legal
        FROM ${G} s LEFT JOIN term t ON t.d='LEGAL_CATEGORY' AND t.c=s.p->>'legal_category_code' WHERE s.k='actual_pack' GROUP BY 1)
    SELECT 'GB', a.key, a.p->>'virtual_product_id', a.p->>'name', sup.t, 'supplier',
     coalesce(f.j,'[]'::jsonb), coalesce(r.j,'[]'::jsonb),
     CASE WHEN c.vp IS NOT NULL THEN 'medicine' ELSE 'no ingredient data' END,
     jsonb_build_object('product_invalid',a.p->>'invalid_code','availability_restriction',ar.t,
       'virtual_product_name',v.p->>'name','virtual_product_invalid',v.p->>'invalid_code','virtual_product_non_availability',na.t,
       'pack_count',coalesce(pk.n,0),'packs_with_discontinuation_flag',coalesce(pk.disc,0),'legal_categories',coalesce(pk.legal,'[]'::jsonb)),
     '[]'::jsonb,
     (SELECT sources->'gb'->>'release_id' FROM ${S}.build_log WHERE build_id='${b}'),
     (SELECT (sources->'gb'->>'publication_date')::date FROM ${S}.build_log WHERE build_id='${b}'), NULL,
     ${REL}, jsonb_build_object('table','${C}.dmd_versioned_record','record_kind','actual_product','record_key',a.key,'object_sha256',a.h)
    FROM ${G} a
    LEFT JOIN ${G} v ON v.k='virtual_product' AND v.key=a.p->>'virtual_product_id'
    LEFT JOIN comp c ON c.vp=a.p->>'virtual_product_id'
    LEFT JOIN forms f ON f.vp=a.p->>'virtual_product_id'
    LEFT JOIN routes r ON r.vp=a.p->>'virtual_product_id'
    LEFT JOIN packs pk ON pk.amp=a.key
    LEFT JOIN term sup ON sup.d='SUPPLIER' AND sup.c=a.p->>'supplier_code'
    LEFT JOIN term ar ON ar.d='AVAILABILITY_RESTRICTION' AND ar.c=a.p->>'availability_restriction_code'
    LEFT JOIN term na ON na.d='VIRTUAL_PRODUCT_NON_AVAIL' AND na.c=v.p->>'non_availability_code'
    WHERE a.k='actual_product'`,
  ],
  // 4. UK ingredient lines: copied from the NHS ingredient rows of the product's virtual product.
  uk_ingredients:[
   `DELETE FROM ${I} WHERE country='GB'`,
   `INSERT INTO ${I}(country,presentation_id,ordinal,substance_source,substance_code,basis_substance_source,basis_substance_code,amount,unit_source,per_amount,per_unit_source,amount_text,basis,basis_source,pairing)
    WITH term AS (SELECT p->>'domain' d, p->>'code' c, p->>'description' t FROM ${G} WHERE k='terminology')
    SELECT 'GB', a.key, row_number() OVER (PARTITION BY a.key ORDER BY c.key),
     coalesce(sub.p->>'name','[code '||(c.p->>'substance_id')||']'), c.p->>'substance_id', bs.p->>'name', c.p->>'basis_substance_id',
     CASE WHEN c.p->>'numerator_text' ~ ${NUMERIC} THEN (c.p->>'numerator_text')::numeric END, un.t,
     CASE WHEN c.p->>'denominator_text' ~ ${NUMERIC} THEN (c.p->>'denominator_text')::numeric END, ud.t,
     nullif(concat_ws(' ',c.p->>'numerator_text',un.t,CASE WHEN c.p->>'denominator_text' IS NOT NULL THEN '/' END,c.p->>'denominator_text',ud.t),''),
     CASE WHEN bt.t ILIKE '%base substance%' THEN 'base' WHEN bt.t ILIKE '%ingredient substance%' THEN 'ingredient' ELSE 'not stated' END, bt.t, 'stated'
    FROM ${G} a
    JOIN ${G} c ON c.k='composition' AND c.p->>'virtual_product_id'=a.p->>'virtual_product_id'
    LEFT JOIN ${G} sub ON sub.k='substance' AND sub.key=c.p->>'substance_id'
    LEFT JOIN ${G} bs ON bs.k='substance' AND bs.key=c.p->>'basis_substance_id'
    LEFT JOIN term un ON un.d='UNIT_OF_MEASURE' AND un.c=c.p->>'numerator_unit_code'
    LEFT JOIN term ud ON ud.d='UNIT_OF_MEASURE' AND ud.c=c.p->>'denominator_unit_code'
    LEFT JOIN term bt ON bt.d='BASIS_OF_STRNTH' AND bt.c=c.p->>'strength_basis_code'
    WHERE a.k='actual_product'`,
   `UPDATE ${P} p SET readiness=CASE
      WHEN p.category<>'medicine' THEN 'no ingredient data in the NHS source'
      WHEN p.status->>'product_invalid' IS NOT NULL OR p.status->>'virtual_product_invalid' IS NOT NULL THEN 'marked invalid in the NHS source'
      WHEN EXISTS(SELECT 1 FROM ${I} i WHERE i.country='GB' AND i.presentation_id=p.presentation_id AND (i.amount IS NULL OR i.unit_source IS NULL)) THEN 'an ingredient has no amount or unit'
      WHEN jsonb_array_length(p.forms)=0 THEN 'no form in the NHS source'
      ELSE 'ready' END
    WHERE p.country='GB'`,
  ],
  // 5. Italy presentations: one row per AIFA pack (9-digit AIC) of the pinned snapshot.
  it_presentations:[
   `DELETE FROM ${P} WHERE country='IT'`,
   `INSERT INTO ${P}(country,presentation_id,group_id,name,company,company_role,forms,routes,category,status,documents,substance_text,strength_text,source_snapshot,source_date,source_retrieved,source_hash,catalogue_ref)
    SELECT 'IT', k.pack_key, k.product_key, coalesce(nullif(k.raw_fields->>'DENOMINAZIONE',''),k.label), k.raw_fields->>'RAGIONE_SOCIALE', 'authorisation holder',
     jsonb_build_array(jsonb_build_object('code',NULL,'text',k.raw_fields->>'FORMA')), '[]'::jsonb,
     CASE WHEN k.raw_fields->>'TIPO_PROCEDURA'='Omeopatico' THEN 'homeopathic' ELSE 'medicine' END,
     jsonb_build_object('STATO_AMMINISTRATIVO',k.raw_fields->>'STATO_AMMINISTRATIVO','FORNITURA',k.raw_fields->>'FORNITURA','TIPO_PROCEDURA',k.raw_fields->>'TIPO_PROCEDURA','CODICE_ATC',k.raw_fields->>'CODICE_ATC'),
     jsonb_build_array(jsonb_build_object('type','leaflet','url',k.raw_fields->>'LINK_FI','state','unverified pointer'),jsonb_build_object('type','SmPC','url',k.raw_fields->>'LINK_RCP','state','unverified pointer')),
     k.raw_fields->>'PA_ASSOCIATI', k.raw_fields->>'DESCRIZIONE',
     k.snapshot_id, s.source_effective_date, s.retrieved_at::date, k.provenance->>'source_sha256',
     jsonb_build_object('table','${C}.pack','snapshot_id',k.snapshot_id,'pack_key',k.pack_key,'source_line',k.provenance->'source_line')
    FROM ${C}.pack k JOIN ${C}.source_snapshot s USING(snapshot_id) WHERE k.snapshot_id=${SNAP}`,
  ],
  // 7. Italy ingredient lines (after the strength reader has run, step it_parse).
  it_ingredients:[
   `DELETE FROM ${I} WHERE country='IT'`,
   `INSERT INTO ${I}(country,presentation_id,ordinal,substance_source,amount,unit_source,per_amount,per_unit_source,amount_text,basis,basis_source,pairing)
    SELECT 'IT', p.presentation_id, x.ord, trim(x.s),
     CASE WHEN one.ok THEN (sp.amounts->0->>'amount')::numeric END, CASE WHEN one.ok THEN sp.amounts->0->>'unit' END,
     CASE WHEN one.ok THEN (sp.amounts->0->>'per_amount')::numeric END, CASE WHEN one.ok THEN sp.amounts->0->>'per_unit' END,
     CASE WHEN one.ok THEN sp.matched_text END, 'not stated', NULL, CASE WHEN n.n=1 THEN 'stated' ELSE 'not stated' END
    FROM ${P} p
    CROSS JOIN LATERAL (SELECT cardinality(string_to_array(p.substance_text,'/')) n) n
    CROSS JOIN LATERAL unnest(string_to_array(p.substance_text,'/')) WITH ORDINALITY x(s,ord)
    LEFT JOIN ${X} sp ON sp.descr=p.strength_text
    CROSS JOIN LATERAL (SELECT (n.n=1 AND sp.status='ok' AND jsonb_array_length(sp.amounts)=1) ok) one
    WHERE p.country='IT' AND p.category='medicine' AND trim(x.s)<>''`,
   `UPDATE ${P} p SET amount_set=CASE WHEN sp.status='ok' AND cardinality(string_to_array(p.substance_text,'/'))>1 AND jsonb_array_length(sp.amounts)=cardinality(string_to_array(p.substance_text,'/')) THEN sp.amounts END,
     readiness=CASE
      WHEN p.category='homeopathic' THEN 'homeopathic: the register gives a dilution, not an amount'
      WHEN p.substance_text IS NULL OR p.substance_text IN ('','N.D.') THEN 'substance not declared in the register'
      WHEN p.forms->0->>'text' IS NULL OR p.forms->0->>'text' IN ('','Non nota') THEN 'form not declared in the register'
      WHEN p.substance_text ~ '[,;+]| E ' THEN 'substance text needs review (contains a comma, plus sign or "E")'
      WHEN sp.status IS NULL THEN 'strength not read'
      WHEN sp.status<>'ok' THEN 'strength not readable: '||sp.status
      WHEN jsonb_array_length(sp.amounts)<>cardinality(string_to_array(p.substance_text,'/')) THEN 'number of amounts differs from number of substances'
      WHEN cardinality(string_to_array(p.substance_text,'/'))>1 THEN 'ready (pairing of amounts to substances not stated)'
      ELSE 'ready' END
    FROM ${P} q LEFT JOIN ${X} sp ON sp.descr=q.strength_text
    WHERE p.country='IT' AND q.country='IT' AND q.presentation_id=p.presentation_id`,
  ],
  // 8. Tidy up the UK working table and record the counts.
  finish:[
   `DROP TABLE IF EXISTS ${G}`,
   `UPDATE ${S}.build_log SET finished_at=now(), status='built, awaiting tests', counts=(
      SELECT jsonb_build_object('presentations',(SELECT jsonb_object_agg(country,n) FROM (SELECT country,count(*) n FROM ${P} GROUP BY 1) t),
       'ingredient_lines',(SELECT jsonb_object_agg(country,n) FROM (SELECT country,count(*) n FROM ${I} GROUP BY 1) t),
       'readiness',(SELECT jsonb_agg(to_jsonb(t) ORDER BY t.country,t.n DESC) FROM (SELECT country,readiness,count(*) n FROM ${P} GROUP BY 1,2) t)))
    WHERE build_id='${b}'`,
  ],
 };
}

// The tests. Each returns one row: test number, name, passed, detail.
function tests(b:string):string[]{
 const P=`${S}.presentation_${b}`,I=`${S}.ingredient_${b}`,X=`${S}.it_strength_${b}`;
 const REL=`(SELECT sources->'gb'->>'release_sha256' FROM ${S}.build_log WHERE build_id='${b}')`;
 const SNAP=`(SELECT sources->'it'->>'snapshot_id' FROM ${S}.build_log WHERE build_id='${b}')`;
 const row=(n:string,name:string,pass:string,detail:string)=>`SELECT '${n}' AS test, '${name.replace(/'/g,"''")}' AS name, (${pass}) AS passed, (${detail})::text AS detail`;
 return [
  row('2a','Build login has no write permission on any catalogue table',
   `NOT EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('medicine_catalogue','dmd_staging','leaflet_library') AND c.relkind='r' AND (has_table_privilege(c.oid,'INSERT') OR has_table_privilege(c.oid,'UPDATE') OR has_table_privilege(c.oid,'DELETE') OR has_table_privilege(c.oid,'TRUNCATE')))`,
   `SELECT count(*)||' catalogue tables checked' FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('medicine_catalogue','dmd_staging','leaflet_library') AND c.relkind='r'`),
  row('3a','UK: presentations equal the products in the active NHS release',
   `(SELECT count(*) FROM ${P} WHERE country='GB')=(SELECT count(*) FROM ${C}.dmd_versioned_record WHERE release_sha256=${REL} AND record_kind='actual_product')`,
   `SELECT (SELECT count(*) FROM ${P} WHERE country='GB')||' built; '||(SELECT count(*) FROM ${C}.dmd_versioned_record WHERE release_sha256=${REL} AND record_kind='actual_product')||' in the release'`),
  row('3b','Italy: presentations equal the packs in the current snapshot',
   `(SELECT count(*) FROM ${P} WHERE country='IT')=(SELECT count(*) FROM ${C}.pack WHERE snapshot_id=${SNAP})`,
   `SELECT (SELECT count(*) FROM ${P} WHERE country='IT')||' built; '||(SELECT count(*) FROM ${C}.pack WHERE snapshot_id=${SNAP})||' in the snapshot'`),
  row('3c','UK: ingredient lines equal the NHS ingredient rows joined to products',
   `(SELECT count(*) FROM ${I} WHERE country='GB')=(SELECT count(*) FROM ${C}.dmd_versioned_record a JOIN ${C}.dmd_record_object ao ON ao.object_sha256=a.object_sha256 JOIN (SELECT o.payload->>'virtual_product_id' vp FROM ${C}.dmd_versioned_record v JOIN ${C}.dmd_record_object o USING(object_sha256) WHERE v.release_sha256=${REL} AND v.record_kind='composition') c ON c.vp=ao.payload->>'virtual_product_id' WHERE a.release_sha256=${REL} AND a.record_kind='actual_product')`,
   `SELECT count(*)||' lines' FROM ${I} WHERE country='GB'`),
  row('4','Every row carries a source snapshot and hash that exist in the catalogue',
   `NOT EXISTS(SELECT 1 FROM ${P} WHERE country='GB' AND source_hash IS DISTINCT FROM ${REL}) AND NOT EXISTS(SELECT 1 FROM ${P} WHERE country='IT' AND (source_snapshot IS DISTINCT FROM ${SNAP} OR source_hash !~ '^[0-9a-f]{64}$'))`,
   `SELECT count(DISTINCT source_hash)||' distinct source hashes' FROM ${P}`),
  row('5a','Italy read-back: 500 random rows identical to the catalogue, field by field',
   `NOT EXISTS(SELECT 1 FROM (SELECT * FROM ${P} WHERE country='IT' ORDER BY md5(presentation_id||'${b}') LIMIT 500) p LEFT JOIN ${C}.pack k ON k.snapshot_id=${SNAP} AND k.pack_key=p.presentation_id
      WHERE k.pack_key IS NULL OR p.group_id IS DISTINCT FROM k.product_key OR p.name IS DISTINCT FROM coalesce(nullif(k.raw_fields->>'DENOMINAZIONE',''),k.label) OR p.company IS DISTINCT FROM k.raw_fields->>'RAGIONE_SOCIALE'
       OR p.forms->0->>'text' IS DISTINCT FROM k.raw_fields->>'FORMA' OR p.substance_text IS DISTINCT FROM k.raw_fields->>'PA_ASSOCIATI' OR p.strength_text IS DISTINCT FROM k.raw_fields->>'DESCRIZIONE'
       OR p.status->>'STATO_AMMINISTRATIVO' IS DISTINCT FROM k.raw_fields->>'STATO_AMMINISTRATIVO' OR p.status->>'FORNITURA' IS DISTINCT FROM k.raw_fields->>'FORNITURA'
       OR p.documents->0->>'url' IS DISTINCT FROM k.raw_fields->>'LINK_FI' OR p.documents->1->>'url' IS DISTINCT FROM k.raw_fields->>'LINK_RCP')`,
   `SELECT '500 rows compared on 10 fields'`),
  row('5b','UK read-back: 500 random rows identical to the catalogue, field by field',
   `NOT EXISTS(SELECT 1 FROM (SELECT * FROM ${P} WHERE country='GB' ORDER BY md5(presentation_id||'${b}') LIMIT 500) p
      LEFT JOIN ${C}.dmd_versioned_record v ON v.release_sha256=${REL} AND v.record_kind='actual_product' AND v.record_key=p.presentation_id
      LEFT JOIN ${C}.dmd_record_object o ON o.object_sha256=v.object_sha256
      WHERE o.payload IS NULL OR p.name IS DISTINCT FROM o.payload->>'name' OR p.group_id IS DISTINCT FROM o.payload->>'virtual_product_id' OR p.catalogue_ref->>'object_sha256' IS DISTINCT FROM v.object_sha256 OR p.status->>'product_invalid' IS DISTINCT FROM o.payload->>'invalid_code')`,
   `SELECT '500 rows compared on 4 fields'`),
  row('6a','Italy: every amount appears literally in the source text beside it',
   `NOT EXISTS(SELECT 1 FROM ${I} i JOIN ${P} p USING(country,presentation_id) WHERE i.country='IT' AND i.amount IS NOT NULL AND position(translate(i.amount_text,' '||chr(160)||chr(9),'') IN translate(upper(p.strength_text),' '||chr(160)||chr(9),''))=0)
    AND NOT EXISTS(SELECT 1 FROM ${I} i WHERE i.country='IT' AND i.amount IS NOT NULL AND replace((regexp_match(i.amount_text,'[0-9]+(?:[.,][0-9]+)?'))[1],',','.')::numeric<>i.amount)`,
   `SELECT count(*)||' Italian amounts checked' FROM ${I} WHERE country='IT' AND amount IS NOT NULL`),
  row('6b','UK: every amount equals the NHS numerator it was copied from',
   `NOT EXISTS(SELECT 1 FROM ${I} WHERE country='GB' AND amount IS NOT NULL AND split_part(amount_text,' ',1)::numeric<>amount)`,
   `SELECT count(*)||' UK amounts checked' FROM ${I} WHERE country='GB' AND amount IS NOT NULL`),
  row('7','Every Italian AIC has 9 digits (no leading zero lost)',
   `NOT EXISTS(SELECT 1 FROM ${P} WHERE country='IT' AND presentation_id !~ '^[0-9]{9}$')`,
   `SELECT count(*) FILTER (WHERE presentation_id LIKE '0%')||' AICs start with zero' FROM ${P} WHERE country='IT'`),
  row('8','No row comes from an older release, the frozen UK copy or the older Italian snapshot',
   `(SELECT count(DISTINCT source_snapshot) FROM ${P})=2`,
   `SELECT string_agg(DISTINCT source_snapshot,' | ') FROM ${P}`),
  row('9','No native identifier appears twice in a country',
   `(SELECT count(*) FROM ${P})=(SELECT count(DISTINCT (country,presentation_id)) FROM ${P})`,
   `SELECT count(*)||' rows' FROM ${P}`),
  row('14','Known answer: UK co-amoxiclav 400mg/57mg/5ml has two ingredient lines with their own amounts',
   `EXISTS(SELECT 1 FROM ${P} p WHERE p.country='GB' AND p.group_id='43801211000001105' AND (SELECT count(*) FROM ${I} i WHERE i.country='GB' AND i.presentation_id=p.presentation_id AND i.amount IS NOT NULL)=2)`,
   `SELECT string_agg(DISTINCT i.substance_source||' '||i.amount_text,' ; ') FROM ${I} i JOIN ${P} p USING(country,presentation_id) WHERE p.country='GB' AND p.group_id='43801211000001105'`),
  row('13','Known answer: Italy Provisacor (rosuvastatin) 10 mg and 20 mg are separate rows with their own amount and leaflet link',
   `(SELECT count(DISTINCT i.amount) FROM ${I} i JOIN ${P} p USING(country,presentation_id) WHERE p.country='IT' AND p.group_id='035883' AND i.amount IN (10,20))=2 AND NOT EXISTS(SELECT 1 FROM ${P} WHERE country='IT' AND group_id='035883' AND coalesce(documents->0->>'url','')='')`,
   `SELECT string_agg(DISTINCT i.amount||' '||i.unit_source,', ') FROM ${I} i JOIN ${P} p USING(country,presentation_id) WHERE p.country='IT' AND p.group_id='035883'`),
  row('15','Known answer: Italy 037165 (amoxicillin + clavulanic acid) keeps tablet and oral powder as separate forms',
   `(SELECT count(DISTINCT forms->0->>'text') FROM ${P} WHERE country='IT' AND group_id='037165')>=2`,
   `SELECT string_agg(DISTINCT forms->0->>'text',' | ') FROM ${P} WHERE country='IT' AND group_id='037165'`),
  row('16','Known answer: Italy 000527034 (Magnesia Sella, "FLACONE 115 G") has no amount and is not marked ready',
   `EXISTS(SELECT 1 FROM ${P} WHERE country='IT' AND presentation_id='000527034' AND readiness NOT LIKE 'ready%') AND NOT EXISTS(SELECT 1 FROM ${I} WHERE country='IT' AND presentation_id='000527034' AND amount IS NOT NULL)`,
   `SELECT readiness FROM ${P} WHERE country='IT' AND presentation_id='000527034'`),
  row('17','Known answer: a UK appliance (Nu-Hope belt) is present, has no ingredients and is not marked ready',
   `EXISTS(SELECT 1 FROM ${P} WHERE country='GB' AND presentation_id='10000111000001105' AND readiness<>'ready') AND NOT EXISTS(SELECT 1 FROM ${I} WHERE country='GB' AND presentation_id='10000111000001105')`,
   `SELECT readiness FROM ${P} WHERE country='GB' AND presentation_id='10000111000001105'`),
  row('C1','Italian combinations never have an amount assigned to a substance',
   `NOT EXISTS(SELECT 1 FROM ${I} WHERE country='IT' AND pairing='not stated' AND amount IS NOT NULL)`,
   `SELECT count(*)||' combination lines' FROM ${I} WHERE country='IT' AND pairing='not stated'`),
  row('C2','Strength reader: every stored reading is either ok with amounts or a stated reason',
   `NOT EXISTS(SELECT 1 FROM ${X} WHERE (status='ok') <> (jsonb_array_length(amounts)>0))`,
   `SELECT count(*)||' distinct descriptions read, '||count(*) FILTER (WHERE status='ok')||' ok' FROM ${X}`),
 ];
}

export async function GET(req:Request){
 if(process.env.VERCEL_ENV!=='preview'||!process.env.MEDICEA_SEARCH_LAYER_DATABASE_URL)return new NextResponse('Not found',{status:404});
 const q=new URL(req.url).searchParams,step=q.get('step')||'',b=q.get('build')||'';
 if(!/^[a-z0-9]{3,12}$/.test(b))return NextResponse.json({error:'build id must be 3-12 lowercase letters or digits'},{status:400});
 const started=Date.now(),json=(o:any,status=200)=>new NextResponse(JSON.stringify(o,(_k,v)=>typeof v==='bigint'?v.toString():v),{status,headers:{'content-type':'application/json'}});
 const run=async(fn:(tx:any)=>Promise<any>)=>(await db()).$transaction(async(tx:any)=>{await tx.$executeRawUnsafe(`SET LOCAL statement_timeout='280s'`);return fn(tx);},{timeout:290000,maxWait:10000});
 const P=`${S}.presentation_${b}`,X=`${S}.it_strength_${b}`;
 try{
  if(step==='it_parse'){
   // 6. Read the strength from each distinct Italian description (ordinary medicines only), by fixed patterns, in code.
   const out=await run(async tx=>{
    const rows:{d:string}[]=await tx.$queryRawUnsafe(`SELECT DISTINCT strength_text AS d FROM ${P} WHERE country='IT' AND category='medicine' AND strength_text IS NOT NULL`);
    await tx.$executeRawUnsafe(`DELETE FROM ${X}`);
    const parsed=rows.map(r=>{const p=parseItalianStrength(r.d);return {descr:r.d,status:p.status,pattern:p.pattern,amounts:p.amounts,matched_text:p.matched};});
    for(let i=0;i<parsed.length;i+=4000)await tx.$executeRawUnsafe(`INSERT INTO ${X}(descr,status,pattern,amounts,matched_text) SELECT descr,status,pattern,amounts,matched_text FROM jsonb_to_recordset($1::jsonb) AS t(descr text,status text,pattern text,amounts jsonb,matched_text text)`,JSON.stringify(parsed.slice(i,i+4000)));
    const by:Record<string,number>={};for(const p of parsed)by[p.status]=(by[p.status]||0)+1;
    return {distinct_descriptions:parsed.length,by_status:by};
   });
   return json({step,build:b,ms:Date.now()-started,result:out});
  }
  if(step==='write_refused'){
   // Test 2b: deliberately try to write to a catalogue table. The statement changes no rows even if it were allowed.
   try{await run(tx=>tx.$executeRawUnsafe(`UPDATE ${C}.product SET name=name WHERE false`));return json({step,refused:false,detail:'THE DATABASE ACCEPTED A WRITE STATEMENT ON THE CATALOGUE'},500);}
   catch(e:any){const m=String(e?.message||e);return json({step,refused:/permission denied/i.test(m),detail:m.replace(/\S*:\/\/\S+/g,'<url>').slice(-160)});}
  }
  if(step==='tests'){
   const out=await run(async tx=>{const r:any[]=[];for(const sql of tests(b))r.push(...await tx.$queryRawUnsafe(sql));
    await tx.$executeRawUnsafe(`UPDATE ${S}.build_log SET tests=$1::jsonb, status=CASE WHEN $2::boolean THEN 'tests passed (before vocabulary mapping)' ELSE 'TESTS FAILED' END WHERE build_id='${b}'`,JSON.stringify(r),r.every(x=>x.passed===true));
    return r;});
   return json({step,build:b,ms:Date.now()-started,all_passed:out.every((x:any)=>x.passed===true),tests:out});
  }
  if(step==='report'){
   const out=await run(async tx=>({log:await tx.$queryRawUnsafe(`SELECT build_id,started_at::text,finished_at::text,status,sources,counts FROM ${S}.build_log WHERE build_id='${b}'`),
    strength:await tx.$queryRawUnsafe(`SELECT status,count(*)::int AS distinct_descriptions FROM ${X} GROUP BY 1 ORDER BY 2 DESC`),
    size:await tx.$queryRawUnsafe(`SELECT pg_size_pretty(sum(pg_total_relation_size(c.oid))) AS search_layer_size FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='${S}' AND c.relkind='r'`)}));
   return json({step,build:b,ms:Date.now()-started,result:out});
  }
  const sqls=steps(b)[step];
  if(!sqls)return json({steps:['init','uk_stage','uk_presentations','uk_ingredients','it_presentations','it_parse','it_ingredients','finish','write_refused','tests','report']});
  const affected=await run(async tx=>{const r:number[]=[];for(const sql of sqls)r.push(await tx.$executeRawUnsafe(sql));return r;});
  return json({step,build:b,ms:Date.now()-started,rows_affected:affected});
 }catch(error:any){
  return json({step,build:b,ms:Date.now()-started,error:String(error?.message||error).replace(/\S*:\/\/\S+/g,'<url>').slice(-700)},500);
 }
}
