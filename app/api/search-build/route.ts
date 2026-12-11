// Builds the medicea search layer (schema medicea_search) from the catalogue, by code.
// Preview deployments only. Uses the build login, which can read the catalogue and write ONLY in medicea_search.
// No SQL is accepted from the request: `step` picks a fixed step and `build` is a short id.
// No AI is called anywhere in this file.
import {NextResponse} from 'next/server';
import {parseItalianStrength} from '@/app/lib/search-layer/it-strength';
import {parseFrenchStrength} from '@/app/lib/search-layer/fr-strength';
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
 const SNF=`(SELECT jsonb_array_elements_text(sources->'fr'->'snapshot_ids') FROM ${S}.build_log WHERE build_id='${b}')`;
 const FS=`${S}.fr_strength_${b}`,FL=`${S}.fr_line_${b}`;
 const SNU=`(SELECT sources->'us'->>'snapshot_id' FROM ${S}.build_log WHERE build_id='${b}')`;
 const SNC=`(SELECT sources->'ca'->>'snapshot_id' FROM ${S}.build_log WHERE build_id='${b}')`;
 const SNE=`(SELECT sources->'es'->>'snapshot_id' FROM ${S}.build_log WHERE build_id='${b}')`;
 const SNB=`(SELECT sources->'be'->>'snapshot_id' FROM ${S}.build_log WHERE build_id='${b}')`;
 const SNZ=`(SELECT sources->'cz'->>'snapshot_id' FROM ${S}.build_log WHERE build_id='${b}')`;
 const SNA=`(SELECT sources->'at'->>'snapshot_id' FROM ${S}.build_log WHERE build_id='${b}')`;
 const SND=`(SELECT sources->'dk'->>'snapshot_id' FROM ${S}.build_log WHERE build_id='${b}')`;
 const SNDM=`(SELECT sources->'dkmp'->>'snapshot_id' FROM ${S}.build_log WHERE build_id='${b}')`;
 const SNN=`(SELECT sources->'nl'->>'snapshot_id' FROM ${S}.build_log WHERE build_id='${b}')`;
 const UW=(x:string)=>`(CASE ${x} WHEN 'ug' THEN 'mcg' WHEN '[iU]' THEN 'IU' WHEN 'mL' THEN 'ml' WHEN 'L' THEN 'l' WHEN 'uL' THEN 'microlitre' ELSE ${x} END)`;
 return {
  // France 1. Pin the newest verified pair of French snapshots (the public medicines database and the regulator's wider register).
  fr_pin:[
   `UPDATE ${S}.build_log SET sources=sources||jsonb_build_object('fr',(SELECT jsonb_build_object('snapshot_ids',jsonb_agg(snapshot_id ORDER BY snapshot_id),'datasets',jsonb_agg(dataset ORDER BY snapshot_id),'retrieved_at',max(retrieved_at))
      FROM ${C}.source_snapshot WHERE market_code='FR' AND import_verified AND retrieved_at=(SELECT max(retrieved_at) FROM ${C}.source_snapshot WHERE market_code='FR' AND import_verified)))
    WHERE build_id='${b}' AND sources->'fr' IS NULL`,
  ],
  // France 2. Presentations: one row per French product (CIS code) of the pinned snapshots.
  fr_presentations:[
   `DELETE FROM ${P} WHERE country='FR'`,
   `INSERT INTO ${P}(country,presentation_id,group_id,name,company,company_role,forms,routes,category,status,documents,source_snapshot,source_date,source_retrieved,source_hash,catalogue_ref)
    SELECT 'FR', p.product_key, NULL, p.name, nullif(trim(p.holder),''), 'authorisation holder',
     CASE WHEN coalesce(p.pharmaceutical_form,'')='' THEN '[]'::jsonb ELSE jsonb_build_array(jsonb_build_object('code',NULL,'text',p.pharmaceutical_form)) END,
     coalesce((SELECT jsonb_agg(jsonb_build_object('code',NULL,'text',x.r) ORDER BY x.ord) FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(to_jsonb(p.routes))='array' THEN to_jsonb(p.routes) ELSE '[]'::jsonb END) WITH ORDINALITY x(r,ord)),'[]'::jsonb),
     CASE WHEN p.raw_fields->>5 LIKE 'Enreg homéo%' THEN 'homeopathic' ELSE 'medicine' END,
     jsonb_build_object('authorisation_state',p.authorisation_state,'authorisation_state_raw',p.authorisation_state_raw,'marketing_state_raw',p.marketing_state_raw,'procedure',p.raw_fields->>5,
       'supply_conditions',coalesce((SELECT jsonb_agg(DISTINCT c->>'condition') FROM jsonb_array_elements(CASE WHEN jsonb_typeof(to_jsonb(p.supply_conditions))='array' THEN to_jsonb(p.supply_conditions) ELSE '[]'::jsonb END) c WHERE c->>'condition' IS NOT NULL),'[]'::jsonb),
       'supply_conditions_state',coalesce(p.provenance->>'supply_conditions_state','in source')),
     '[]'::jsonb, p.snapshot_id, s.source_effective_date, s.retrieved_at::date, coalesce(p.provenance->>'sha256',p.provenance->>'member_sha256','missing'),
     jsonb_build_object('table','${C}.product','snapshot_id',p.snapshot_id,'product_key',p.product_key,'source_line',p.provenance->'line')
    FROM ${C}.product p JOIN ${C}.source_snapshot s USING(snapshot_id) WHERE p.snapshot_id IN ${SNF}`,
  ],
  // France 4 (after the strength reader, step fr_parse). Ingredient lines. The source links each "substance active" (SA) row to its
  // "fraction thérapeutique" (FT) row by a link number: where the FT row carries the amount, the amount is of the base and says so.
  fr_ingredients:[
   `DROP TABLE IF EXISTS ${FL}`,
   `CREATE TABLE ${FL} AS
    WITH c AS (SELECT c.product_key AS pk, coalesce(c.raw_fields->>1,'') AS el, coalesce(c.raw_fields->>7,'') AS link, c.component_type_raw AS t, trim(c.substance_name) AS nm, c.substance_code AS code,
        coalesce(c.strength_raw,'') AS s, coalesce(c.strength_reference_raw,'') AS r, c.source_line AS ln FROM ${C}.composition c WHERE c.snapshot_id IN ${SNF}),
    g AS (SELECT pk, el, link, count(*) FILTER (WHERE t='SA') AS sa, count(*) FILTER (WHERE t='FT') AS ft, count(*) FILTER (WHERE t NOT IN ('SA','FT')) AS other, min(ln) AS ord,
        min(nm) FILTER (WHERE t='SA') AS sa_nm, min(code) FILTER (WHERE t='SA') AS sa_code, coalesce(min(s) FILTER (WHERE t='SA'),'') AS sa_s, coalesce(min(r) FILTER (WHERE t='SA'),'') AS sa_r,
        min(nm) FILTER (WHERE t='FT') AS ft_nm, min(code) FILTER (WHERE t='FT') AS ft_code, coalesce(min(s) FILTER (WHERE t='FT'),'') AS ft_s, coalesce(min(r) FILTER (WHERE t='FT'),'') AS ft_r FROM c GROUP BY 1,2,3),
    m AS (SELECT g.*, (sa=1 AND ft<=1 AND other=0) AS clean,
        CASE WHEN va.state LIKE 'confirmed%' AND vf.state LIKE 'confirmed%' AND va.std->>'inn' IS NOT NULL AND vf.std->>'inn' IS NOT NULL THEN coalesce(aa.canonical,va.std->>'inn')=coalesce(af.canonical,vf.std->>'inn') END AS same_moiety
      FROM g LEFT JOIN ${S}.vocabulary va ON va.kind='substance' AND va.source_system='FR-BDPM' AND va.source_term=g.sa_nm
      LEFT JOIN ${S}.vocabulary vf ON vf.kind='substance' AND vf.source_system='FR-BDPM' AND vf.source_term=g.ft_nm
      LEFT JOIN ${S}.inn_alias aa ON aa.applied AND aa.inn=va.std->>'inn' LEFT JOIN ${S}.inn_alias af ON af.applied AND af.inn=vf.std->>'inn'),
    u AS (SELECT m.*, (clean AND ft=1 AND ft_s<>'' AND NOT (same_moiety IS FALSE AND sa_s<>'')) AS use_ft, (clean AND ft=1 AND ft_s<>'' AND same_moiety IS FALSE AND sa_s='') AS other_moiety FROM m)
    SELECT u.pk, u.el, u.link, u.ord, u.clean, u.use_ft, u.other_moiety, u.same_moiety, u.sa, u.ft, u.sa_nm, u.sa_code, u.ft_nm, u.ft_code, x.s, x.r,
      fs.status AS read_status, fs.amount, fs.unit, fs.per_amount, fs.per_unit, fs.reference_kind
    FROM u JOIN ${P} p ON p.country='FR' AND p.presentation_id=u.pk AND p.category='medicine'
    CROSS JOIN LATERAL (SELECT CASE WHEN u.use_ft THEN u.ft_s ELSE u.sa_s END AS s, CASE WHEN u.use_ft THEN u.ft_r ELSE u.sa_r END AS r) x
    LEFT JOIN ${FS} fs ON fs.el=u.el AND fs.s=x.s AND fs.r=x.r AND fs.f=coalesce(p.forms->0->>'text','')`,
   `CREATE INDEX ON ${FL}(pk)`,
   `DELETE FROM ${I} WHERE country='FR'`,
   `INSERT INTO ${I}(country,presentation_id,ordinal,substance_source,substance_code,basis_substance_source,basis_substance_code,amount,unit_source,per_amount,per_unit_source,amount_text,basis,basis_source,pairing)
    SELECT 'FR', l.pk, row_number() OVER (PARTITION BY l.pk ORDER BY l.ord, l.el, l.link), l.sa_nm, l.sa_code, CASE WHEN l.ft=1 AND (l.use_ft OR l.s='') THEN l.ft_nm END, CASE WHEN l.ft=1 AND (l.use_ft OR l.s='') THEN l.ft_code END,
     CASE WHEN l.read_status='ok' THEN l.amount END, CASE WHEN l.read_status='ok' THEN l.unit END, CASE WHEN l.read_status='ok' THEN l.per_amount END, CASE WHEN l.read_status='ok' THEN l.per_unit END,
     nullif(l.s||CASE WHEN l.r<>'' THEN ' / '||l.r ELSE '' END,''),
     CASE WHEN l.s='' THEN 'not stated' WHEN l.use_ft THEN 'base' ELSE 'ingredient' END,
     CASE WHEN l.s='' THEN NULL WHEN l.use_ft THEN 'amount given on the fraction thérapeutique (FT) row linked to the substance' WHEN l.ft=1 THEN 'amount given on the substance active (SA) row; the linked FT row expresses it as a different substance ('||l.ft_nm||')' ELSE 'amount given on the substance active (SA) row' END, 'stated'
    FROM ${FL} l WHERE l.clean AND l.sa_nm IS NOT NULL`,
   // Groups the source does not link one-to-one: every substance is still listed (so the product can be found), with no amount.
   `INSERT INTO ${I}(country,presentation_id,ordinal,substance_source,substance_code,amount_text,basis,pairing)
    SELECT 'FR', c.product_key, 1000+row_number() OVER (PARTITION BY c.product_key ORDER BY c.source_line), trim(c.substance_name), c.substance_code, nullif(coalesce(c.strength_raw,''),''), 'not stated', 'stated'
    FROM ${C}.composition c JOIN (SELECT DISTINCT pk, el, link FROM ${FL} WHERE NOT clean) x ON x.pk=c.product_key AND x.el=coalesce(c.raw_fields->>1,'') AND x.link=coalesce(c.raw_fields->>7,'')
    WHERE c.snapshot_id IN ${SNF} AND c.component_type_raw='SA' AND trim(c.substance_name)<>''`,
   `UPDATE ${P} p SET readiness=CASE
      WHEN q.category='homeopathic' THEN 'homeopathic: the register gives a dilution, not an amount'
      WHEN q.status->>'authorisation_state' IS DISTINCT FROM 'active' THEN 'authorisation not active in the source ('||coalesce(q.status->>'authorisation_state_raw','not stated')||')'
      WHEN a.pk IS NULL THEN 'no ingredient data in the source'
      WHEN a.els>1 THEN 'more than one pharmaceutical element in the product (for example two different tablets); not yet compared'
      WHEN a.unclean>0 THEN 'ingredient rows are not linked one-to-one in the source'
      WHEN a.other_moiety>0 THEN 'the source gives the amount only as a different substance ('||a.other_nm||'); not yet compared'
      WHEN a.unread>0 THEN 'strength not readable: '||a.why
      WHEN jsonb_array_length(q.forms)=0 THEN 'no form in the source'
      ELSE 'ready' END
    FROM ${P} q LEFT JOIN (SELECT pk, count(DISTINCT el) AS els, count(*) FILTER (WHERE NOT clean) AS unclean, count(*) FILTER (WHERE read_status IS DISTINCT FROM 'ok') AS unread,
        min(coalesce(read_status,'no amount stated')) FILTER (WHERE read_status IS DISTINCT FROM 'ok') AS why, count(*) FILTER (WHERE other_moiety) AS other_moiety, min(ft_nm) FILTER (WHERE other_moiety) AS other_nm FROM ${FL} GROUP BY 1) a ON a.pk=q.presentation_id
    WHERE p.country='FR' AND q.country='FR' AND q.presentation_id=p.presentation_id`,
  ],
  // France 5 (after the vocabulary mapping of the French supply conditions). Pack rows, and the legal status of each product:
  // prescription-only when any listed condition is one; otherwise not stated. Nothing is deduced from the absence of a condition.
  fr_packs:[
   `CREATE TABLE IF NOT EXISTS ${S}.gpack_${b}(country text NOT NULL, presentation_id text NOT NULL, pack_id text NOT NULL, description text, status_source text, legal_std text NOT NULL, legal_source text NOT NULL, PRIMARY KEY(country,presentation_id,pack_id))`,
   `UPDATE ${P} p SET status=p.status||jsonb_build_object('legal_std',CASE WHEN x.rx THEN 'prescription-only' WHEN x.n=0 AND p.status->>'supply_conditions_state' IS DISTINCT FROM 'not_in_source' THEN 'pharmacy-only' ELSE 'not stated' END,
       'legal_source',CASE WHEN x.n>0 THEN x.src WHEN p.status->>'supply_conditions_state'='not_in_source' THEN 'not stated' ELSE 'no prescription or supply condition listed in the source (shown as pharmacy-only by owner decision of 5 Dec 2026)' END)
    FROM (SELECT q.presentation_id, coalesce(bool_or(v.state LIKE 'confirmed%' AND v.std->>'legal'='prescription-only'),false) AS rx, string_agg(c.c,' ; ' ORDER BY c.c) AS src, count(c.c) AS n
          FROM ${P} q LEFT JOIN LATERAL jsonb_array_elements_text(q.status->'supply_conditions') c(c) ON true
          LEFT JOIN ${S}.vocabulary v ON v.kind='legal' AND v.source_system='FR-BDPM' AND v.source_term=c.c WHERE q.country='FR' GROUP BY 1) x
    WHERE p.country='FR' AND p.presentation_id=x.presentation_id`,
   `DELETE FROM ${S}.gpack_${b} WHERE country='FR'`,
   `INSERT INTO ${S}.gpack_${b}(country,presentation_id,pack_id,description,status_source,legal_std,legal_source)
    SELECT 'FR', k.product_key, k.pack_key, k.label, concat_ws(' ; ',k.status_raw,k.marketing_state_raw), p.status->>'legal_std', p.status->>'legal_source'
    FROM ${C}.pack k JOIN ${P} p ON p.country='FR' AND p.presentation_id=k.product_key WHERE k.snapshot_id IN ${SNF}`,
  ],
  // USA 1. Pin the newest verified copy of the FDA NDC Directory (the list of medicines that companies have listed with FDA as marketed).
  us_pin:[
   `UPDATE ${S}.build_log SET sources=sources||jsonb_build_object('us',(SELECT to_jsonb(x) FROM (SELECT snapshot_id,dataset,retrieved_at,import_verified FROM ${C}.source_snapshot WHERE market_code='US' AND snapshot_id LIKE 'us-ndc-%' AND import_verified ORDER BY retrieved_at DESC LIMIT 1) x))
    WHERE build_id='${b}' AND sources->'us' IS NULL AND EXISTS(SELECT 1 FROM ${C}.source_snapshot WHERE market_code='US' AND snapshot_id LIKE 'us-ndc-%' AND import_verified)`,
  ],
  // USA 2. Presentations: one row per product listing (FDA PRODUCTID) of the pinned copy. The company is the labeler, as FDA calls it.
  us_presentations:[
   `DELETE FROM ${P} WHERE country='US'`,
   `INSERT INTO ${P}(country,presentation_id,group_id,name,company,company_role,forms,routes,category,status,documents,substance_text,source_snapshot,source_date,source_retrieved,source_hash,catalogue_ref)
    SELECT 'US', p.product_key, NULL, coalesce(nullif(trim(p.name),''),'not stated'), nullif(trim(p.holder),''), 'labeler',
     CASE WHEN coalesce(p.pharmaceutical_form,'')='' THEN '[]'::jsonb ELSE jsonb_build_array(jsonb_build_object('code',NULL,'text',p.pharmaceutical_form)) END,
     coalesce((SELECT jsonb_agg(jsonb_build_object('code',NULL,'text',x.r) ORDER BY x.ord) FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(to_jsonb(p.routes))='array' THEN to_jsonb(p.routes) ELSE '[]'::jsonb END) WITH ORDINALITY x(r,ord)),'[]'::jsonb),
     CASE WHEN p.authorisation_state_raw='UNAPPROVED HOMEOPATHIC' THEN 'homeopathic' ELSE 'medicine' END,
     jsonb_build_object('product_type',to_jsonb(p.supply_conditions)->>'product_type','marketing_category',p.authorisation_state_raw,'application_number',p.authorisation_id,'dea_schedule',to_jsonb(p.supply_conditions)->>'dea_schedule','ndc',p.national_product_id,
       'start_marketing_date',m.s,'end_marketing_date',m.e,'marketing_state_raw',nullif(concat_ws('; ','marketing start date '||nullif(m.s,''),'marketing end date '||nullif(m.e,'')),'')),
     '[]'::jsonb, CASE WHEN p.authorisation_state_raw='UNAPPROVED HOMEOPATHIC' THEN hc.t END,
     p.snapshot_id, s.source_effective_date, s.retrieved_at::date, coalesce(p.provenance->>'archive_sha256',p.provenance->>'sha256','missing'),
     jsonb_build_object('table','${C}.product','snapshot_id',p.snapshot_id,'product_key',p.product_key,'source_line',p.provenance->'source_line')
    FROM ${C}.product p JOIN ${C}.source_snapshot s USING(snapshot_id)
    CROSS JOIN LATERAL (SELECT (p.marketing_state_raw::jsonb)->>'start_marketing_date' AS s, (p.marketing_state_raw::jsonb)->>'end_marketing_date' AS e) m
    LEFT JOIN (SELECT c.product_key, string_agg(trim(c.substance_name),'/' ORDER BY c.source_line) AS t FROM ${C}.composition c WHERE c.snapshot_id=${SNU} GROUP BY 1) hc ON hc.product_key=p.product_key
    WHERE p.snapshot_id=${SNU}`,
  ],
  // USA 3. Ingredient lines, copied from the source's own columns: one substance, one amount and one unit per line, so the pairing is stated.
  // The unit is written as "unit/quantity" (for example mg/1 = per dose unit, mg/5mL, g/100g). Standard unit codes are written as the layer's
  // plain units (ug = microgram, [iU] = international unit). The NDC Directory does not say whether an amount is of the salt or the base.
  us_ingredients:[
   `DELETE FROM ${I} WHERE country='US'`,
   `INSERT INTO ${I}(country,presentation_id,ordinal,substance_source,amount,unit_source,per_amount,per_unit_source,amount_text,basis,basis_source,pairing)
    WITH c AS (SELECT c.product_key AS pk, c.source_line AS ln, trim(c.substance_name) AS nm, trim(coalesce(c.strength_raw,'')) AS s, trim(coalesce(c.strength_reference_raw,'')) AS r
        FROM ${C}.composition c JOIN ${P} p ON p.country='US' AND p.presentation_id=c.product_key AND p.category='medicine' WHERE c.snapshot_id=${SNU}),
    u AS (SELECT c.*, split_part(r,'/',1) AS nu, CASE WHEN position('/' in r)>0 THEN substr(r,position('/' in r)+1) END AS den FROM c),
    d AS (SELECT u.*, substring(den from '^([0-9]*[.]?[0-9]+)') AS dn, regexp_replace(coalesce(den,''),'^[0-9]*[.]?[0-9]+','') AS du FROM u),
    x AS (SELECT d.*, coalesce(s ~ '^[0-9]*[.]?[0-9]+$' AND nu<>'' AND nu !~ '[0-9]' AND (den IS NULL OR (position('/' in den)=0 AND du !~ '[0-9]' AND (du<>'' OR dn::numeric=1))),false) AS ok FROM d)
    SELECT 'US', pk, row_number() OVER (PARTITION BY pk ORDER BY ln), nm,
     CASE WHEN ok THEN s::numeric END, CASE WHEN ok THEN ${UW('nu')} END,
     CASE WHEN ok AND du<>'' THEN coalesce(dn::numeric,1) END, CASE WHEN ok AND du<>'' THEN ${UW('du')} END,
     nullif(trim(s||' '||r),''), 'not stated', NULL, 'stated'
    FROM x WHERE nm<>''`,
   `UPDATE ${P} p SET readiness=CASE
      WHEN q.category='homeopathic' THEN 'homeopathic: the source gives a dilution, not an amount'
      WHEN coalesce(q.status->>'end_marketing_date','')<>'' AND q.status->>'end_marketing_date' < to_char(q.source_retrieved,'YYYYMMDD') THEN 'marketing end date has passed in the source'
      WHEN a.pk IS NULL THEN 'no ingredient data in the source'
      WHEN a.unread>0 THEN 'strength not readable: the amount or unit is not in a plain pattern'
      WHEN jsonb_array_length(q.forms)=0 THEN 'no form in the source'
      ELSE 'ready' END
    FROM ${P} q LEFT JOIN (SELECT presentation_id AS pk, count(*) FILTER (WHERE amount IS NULL) AS unread FROM ${I} WHERE country='US' GROUP BY 1) a ON a.pk=q.presentation_id
    WHERE p.country='US' AND q.country='US' AND q.presentation_id=p.presentation_id`,
  ],
  // USA 4 (after the vocabulary mapping of the FDA product types). Legal status of each product from its FDA product type, and its package rows.
  us_packs:[
   `CREATE TABLE IF NOT EXISTS ${S}.gpack_${b}(country text NOT NULL, presentation_id text NOT NULL, pack_id text NOT NULL, description text, status_source text, legal_std text NOT NULL, legal_source text NOT NULL, PRIMARY KEY(country,presentation_id,pack_id))`,
   `UPDATE ${P} p SET status=p.status||jsonb_build_object('legal_std',coalesce(CASE WHEN v.state LIKE 'confirmed%' OR v.state='reviewed' THEN v.std->>'legal' END,'not stated'),
       'legal_source',coalesce(nullif(concat_ws('; ',nullif(q.status->>'product_type',''),'DEA schedule '||nullif(q.status->>'dea_schedule','')),''),'not stated'))
    FROM ${P} q LEFT JOIN ${S}.vocabulary v ON v.kind='legal' AND v.source_system='US-NDC' AND v.source_term=q.status->>'product_type'
    WHERE p.country='US' AND q.country='US' AND q.presentation_id=p.presentation_id`,
   `DELETE FROM ${S}.gpack_${b} WHERE country='US'`,
   `INSERT INTO ${S}.gpack_${b}(country,presentation_id,pack_id,description,status_source,legal_std,legal_source)
    SELECT 'US', k.product_key, k.pack_key, k.label, k.marketing_state_raw, p.status->>'legal_std', p.status->>'legal_source'
    FROM ${C}.pack k JOIN ${P} p ON p.country='US' AND p.presentation_id=k.product_key WHERE k.snapshot_id=${SNU}`,
  ],
  // Canada 1. Pin the newest verified copy of Health Canada's Drug Product Database extract.
  ca_pin:[
   `UPDATE ${S}.build_log SET sources=sources||jsonb_build_object('ca',(SELECT to_jsonb(x) FROM (SELECT snapshot_id,dataset,retrieved_at,import_verified FROM ${C}.source_snapshot WHERE market_code='CA' AND snapshot_id LIKE 'ca-dpdextract-%' AND import_verified ORDER BY retrieved_at DESC LIMIT 1) x))
    WHERE build_id='${b}' AND sources->'ca' IS NULL AND EXISTS(SELECT 1 FROM ${C}.source_snapshot WHERE market_code='CA' AND snapshot_id LIKE 'ca-dpdextract-%' AND import_verified)`,
  ],
  // Canada 2. Presentations: one row per product (DRUG_CODE; each has its own DIN). Every status and class is kept and shown as listed.
  ca_presentations:[
   `DELETE FROM ${P} WHERE country='CA'`,
   `INSERT INTO ${P}(country,presentation_id,group_id,name,company,company_role,forms,routes,category,status,documents,source_snapshot,source_date,source_retrieved,source_hash,catalogue_ref)
    SELECT 'CA', p.product_key, NULL, coalesce(nullif(trim(p.name),''),'not stated'), nullif(trim(p.holder),''),
     coalesce(nullif(lower(trim(p.raw_fields->'companies'->0->>'COMPANY_TYPE')),''),'company'),
     coalesce((SELECT jsonb_agg(jsonb_build_object('code',nullif(x.f->>'PHARM_FORM_CODE',''),'text',trim(x.f->>'PHARMACEUTICAL_FORM')) ORDER BY x.ord) FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p.raw_fields->'forms')='array' THEN p.raw_fields->'forms' ELSE '[]'::jsonb END) WITH ORDINALITY x(f,ord) WHERE trim(x.f->>'PHARMACEUTICAL_FORM')<>''),'[]'::jsonb),
     coalesce((SELECT jsonb_agg(jsonb_build_object('code',NULL,'text',x.r) ORDER BY x.ord) FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(to_jsonb(p.routes))='array' THEN to_jsonb(p.routes) ELSE '[]'::jsonb END) WITH ORDINALITY x(r,ord)),'[]'::jsonb),
     'medicine',
     jsonb_build_object('class',to_jsonb(p.supply_conditions)->>'class','product_categorization',to_jsonb(p.supply_conditions)->>'product_categorization','schedules',coalesce(to_jsonb(p.supply_conditions)->'schedules','[]'::jsonb),
       'din',p.national_product_id,'status_raw',p.marketing_state_raw,'marketing_state_raw',p.marketing_state_raw,'last_update_date',p.raw_fields->'drug'->>'LAST_UPDATE_DATE'),
     '[]'::jsonb, p.snapshot_id, s.source_effective_date, s.retrieved_at::date, coalesce(p.provenance->>'archive_sha256','missing'),
     jsonb_build_object('table','${C}.product','snapshot_id',p.snapshot_id,'product_key',p.product_key,'member',p.provenance->'member','source_row',p.provenance->'source_row')
    FROM ${C}.product p JOIN ${C}.source_snapshot s USING(snapshot_id) WHERE p.snapshot_id=${SNC}`,
  ],
  // Canada 3. Ingredient lines, copied from the source's own columns: STRENGTH and STRENGTH_UNIT, with DOSAGE_VALUE and DOSAGE_UNIT as the
  // quantity the strength refers to ("5 MG / ML" = per 1 ml; "250 MG / 5 ML"). A percentage keeps its W/W, W/V or V/V wording in the source text.
  // TAB and CAP mean per unit of the form. The source writes many names as "X (Y)". Health Canada's terminology page and its DPD guide state that
  // the name in brackets is the salt as supplied and that the strength is of the first name ("calcium (calcium carbonate) 200 mg" is 200 mg of calcium).
  // So such a line is recorded as an amount of the base, with the whole name kept; a name without brackets is an amount of the ingredient as named.
  ca_ingredients:[
   `DELETE FROM ${I} WHERE country='CA'`,
   `INSERT INTO ${I}(country,presentation_id,ordinal,substance_source,substance_code,basis_substance_source,amount,unit_source,per_amount,per_unit_source,amount_text,basis,basis_source,pairing)
    WITH c AS (SELECT c.product_key AS pk, c.source_line AS ln, trim(c.substance_name) AS nm, c.substance_code AS code, trim(coalesce(c.strength_raw,'')) AS s, trim(coalesce(c.strength_reference_raw,'')) AS u,
        trim(coalesce(c.raw_fields->>'DOSAGE_VALUE','')) AS dv, trim(coalesce(c.raw_fields->>'DOSAGE_UNIT','')) AS du FROM ${C}.composition c WHERE c.snapshot_id=${SNC}),
    x AS (SELECT c.*, (s ~ '^[0-9]*[.]?[0-9]+$' AND u<>'' AND (dv='' OR dv ~ '^[0-9]*[.]?[0-9]+$')
            AND CASE WHEN u='%' THEN upper(du) IN ('','W/W','W/V','V/V','%') AND dv='' ELSE upper(du) NOT IN ('W/W','W/V','V/V','%') END) AS ok,
          (u='%' OR (upper(du) IN ('','TAB','CAP') AND dv IN ('','1'))) AS plain FROM c)
    SELECT 'CA', pk, row_number() OVER (PARTITION BY pk ORDER BY ln), nm, code, CASE WHEN nm ~ '^[^(]+ [(].+[)]$' THEN nm END,
     CASE WHEN ok THEN s::numeric END,
     CASE WHEN ok THEN CASE upper(u) WHEN 'MG' THEN 'mg' WHEN 'G' THEN 'g' WHEN 'MCG' THEN 'mcg' WHEN 'KG' THEN 'kg' WHEN 'ML' THEN 'ml' WHEN 'UNIT' THEN 'unit' ELSE u END END,
     CASE WHEN ok AND NOT plain THEN coalesce(nullif(dv,'')::numeric,1) END,
     CASE WHEN ok AND NOT plain THEN CASE upper(du) WHEN 'ML' THEN 'ml' WHEN 'L' THEN 'l' WHEN 'G' THEN 'g' WHEN 'KG' THEN 'kg' WHEN 'MG' THEN 'mg' ELSE lower(du) END END,
     nullif(concat_ws(' ',nullif(s,''),nullif(u,''),CASE WHEN dv<>'' OR du<>'' THEN '/ '||concat_ws(' ',nullif(dv,''),nullif(du,'')) END),''),
     CASE WHEN s='' THEN 'not stated' WHEN nm ~ '^[^(]+ [(].+[)]$' THEN 'base' ELSE 'ingredient' END,
     CASE WHEN s='' THEN NULL WHEN nm ~ '^[^(]+ [(].+[)]$' THEN 'Health Canada: the name in brackets is the salt as supplied; the strength is of the first name' ELSE 'Health Canada: the strength is of the ingredient as named' END, 'stated'
    FROM x JOIN ${P} p ON p.country='CA' AND p.presentation_id=x.pk WHERE nm<>''`,
   `UPDATE ${P} p SET readiness=CASE
      WHEN coalesce(q.status->>'status_raw','') NOT IN ('MARKETED','APPROVED','DORMANT') THEN 'status in the source: '||coalesce(q.status->>'status_raw','not stated')
      WHEN q.status->>'class'='Disinfectant' THEN 'disinfectant: listed in the source, not compared with medicines'
      WHEN a.pk IS NULL THEN 'no ingredient data in the source'
      WHEN a.unread>0 THEN 'strength not readable: the amount or unit is not in a plain pattern'
      WHEN jsonb_array_length(q.forms)=0 THEN 'no form in the source'
      WHEN jsonb_array_length(q.forms)>1 THEN 'more than one form listed for the product; not yet compared'
      ELSE 'ready' END
    FROM ${P} q LEFT JOIN (SELECT presentation_id AS pk, count(*) FILTER (WHERE amount IS NULL) AS unread FROM ${I} WHERE country='CA' GROUP BY 1) a ON a.pk=q.presentation_id
    WHERE p.country='CA' AND q.country='CA' AND q.presentation_id=p.presentation_id`,
  ],
  // Canada 4 (after the vocabulary mapping of the schedules). Legal status from the schedules listed for the product: prescription-only when any
  // schedule is a prescription one; otherwise the most restrictive stated class; otherwise not stated. Then the package rows.
  ca_packs:[
   `CREATE TABLE IF NOT EXISTS ${S}.gpack_${b}(country text NOT NULL, presentation_id text NOT NULL, pack_id text NOT NULL, description text, status_source text, legal_std text NOT NULL, legal_source text NOT NULL, PRIMARY KEY(country,presentation_id,pack_id))`,
   `UPDATE ${P} p SET status=p.status||jsonb_build_object('legal_std',CASE WHEN x.rx THEN 'prescription-only' WHEN x.ph THEN 'pharmacy-only' WHEN x.otc THEN 'over-the-counter' ELSE 'not stated' END,'legal_source',coalesce(x.src,'not stated'))
    FROM (SELECT q.presentation_id, coalesce(bool_or(v.std->>'legal'='prescription-only'),false) AS rx, coalesce(bool_or(v.std->>'legal'='pharmacy-only'),false) AS ph, coalesce(bool_or(v.std->>'legal'='over-the-counter'),false) AS otc, string_agg(c.c,' ; ' ORDER BY c.c) AS src
          FROM ${P} q LEFT JOIN LATERAL jsonb_array_elements_text(q.status->'schedules') c(c) ON true
          LEFT JOIN ${S}.vocabulary v ON v.kind='legal' AND v.source_system='CA-DPD' AND v.source_term=c.c AND (v.state LIKE 'confirmed%' OR v.state='reviewed') WHERE q.country='CA' GROUP BY 1) x
    WHERE p.country='CA' AND p.presentation_id=x.presentation_id`,
   `DELETE FROM ${S}.gpack_${b} WHERE country='CA'`,
   `INSERT INTO ${S}.gpack_${b}(country,presentation_id,pack_id,description,status_source,legal_std,legal_source)
    SELECT 'CA', k.product_key, k.pack_key, k.label, NULL, p.status->>'legal_std', p.status->>'legal_source'
    FROM ${C}.pack k JOIN ${P} p ON p.country='CA' AND p.presentation_id=k.product_key WHERE k.snapshot_id=${SNC}`,
  ],
  // Spain 1. Pin the newest verified copy of the AEMPS Nomenclátor de prescripción.
  es_pin:[
   `UPDATE ${S}.build_log SET sources=sources||jsonb_build_object('es',(SELECT to_jsonb(x) FROM (SELECT snapshot_id,dataset,retrieved_at,import_verified FROM ${C}.source_snapshot WHERE market_code='ES' AND snapshot_id LIKE 'es-nomenclator-%' AND import_verified ORDER BY retrieved_at DESC LIMIT 1) x))
    WHERE build_id='${b}' AND sources->'es' IS NULL AND EXISTS(SELECT 1 FROM ${C}.source_snapshot WHERE market_code='ES' AND snapshot_id LIKE 'es-nomenclator-%' AND import_verified)`,
  ],
  // Spain 2. Presentations: one row per registration number (nro_definitivo). Every registration status is kept and shown as listed.
  // Product fields are those of the first pack the source lists for the number (as stored by the update job); each pack keeps its own row (step es_packs).
  es_presentations:[
   `DELETE FROM ${P} WHERE country='ES'`,
   `INSERT INTO ${P}(country,presentation_id,group_id,name,company,company_role,forms,routes,category,status,documents,source_snapshot,source_date,source_retrieved,source_hash,catalogue_ref)
    SELECT 'ES', p.product_key, NULL, coalesce(nullif(trim(p.name),''),'not stated'), nullif(trim(p.holder),''), 'authorisation holder',
     coalesce((SELECT jsonb_agg(jsonb_build_object('code',nullif(p.raw_fields->'first_pack'->'formasfarmaceuticas'->(x.ord::int-1)->>'cod_forfar',''),'text',trim(x.f)) ORDER BY x.ord) FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(p.raw_fields->'names'->'formas')='array' THEN p.raw_fields->'names'->'formas' ELSE '[]'::jsonb END) WITH ORDINALITY x(f,ord) WHERE trim(coalesce(x.f,''))<>''),'[]'::jsonb),
     coalesce((SELECT jsonb_agg(jsonb_build_object('code',NULL,'text',x.r) ORDER BY x.ord) FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(to_jsonb(p.routes))='array' THEN to_jsonb(p.routes) ELSE '[]'::jsonb END) WITH ORDINALITY x(r,ord)),'[]'::jsonb),
     'medicine',
     jsonb_build_object('status_raw',p.authorisation_state_raw,'authorisation_state_raw',p.authorisation_state_raw,
       'marketing_state_raw',CASE WHEN p.marketing_state='marketed' THEN 'sw_comercializado=1' ELSE 'sw_comercializado=0' END,'marketing_detail',p.marketing_state_raw,
       'flags',to_jsonb(p.supply_conditions)-'source','first_pack',p.raw_fields->'first_pack'->>'cod_nacion','atc',coalesce(p.raw_fields->'names'->'atc','[]'::jsonb)),
     jsonb_build_array(jsonb_build_object('type','leaflet','url',p.raw_fields->'first_pack'->>'url_prosp','state','unverified pointer'),jsonb_build_object('type','SmPC','url',p.raw_fields->'first_pack'->>'url_fictec','state','unverified pointer')),
     p.snapshot_id, s.source_effective_date, s.retrieved_at::date, coalesce(p.provenance->>'archive_sha256','missing'),
     jsonb_build_object('table','${C}.product','snapshot_id',p.snapshot_id,'product_key',p.product_key,'member',p.provenance->'member','source_record',p.provenance->'source_record')
    FROM ${C}.product p JOIN ${C}.source_snapshot s USING(snapshot_id) WHERE p.snapshot_id=${SNE}`,
  ],
  // Spain 3. Ingredient lines, copied from the source's own columns: dosis_pa and unidad_dosis_pa, per dosis_composicion of unidad_composicion
  // ("2 mg per 1 ml"; "10 mg per 1 comprimido" = per unit of the form). The lines are those of the first pack listed for the product; where the
  // packs of one product state the composition differently, the product is not compared. The source writes numbers in several ways:
  // "37,5" and "4.5" are decimals, "2.081,8" has a thousands point; "1.000" can be one thousand or one, so it is read only when the same
  // record states the dose per unit a second time without that doubt (dosis_prescripcion, for a product whose composition is per one unit
  // of the form), and is otherwise left unread. Salt or base is not stated by this source.
  es_ingredients:[
   `DELETE FROM ${I} WHERE country='ES'`,
   `CREATE TABLE IF NOT EXISTS ${S}.es_thousands(descr text PRIMARY KEY, product_name text, substance text, answer_a text, answer_b text, agreed text)`,
   `CREATE OR REPLACE FUNCTION ${S}.es_num(x text) RETURNS numeric LANGUAGE sql IMMUTABLE AS $f$ SELECT CASE
      WHEN x ~ '^[0-9]+$' THEN x::numeric
      WHEN x ~ '^[0-9]+,[0-9]+$' THEN replace(x,',','.')::numeric
      WHEN x ~ '^[0-9]{1,3}([.][0-9]{3})+,[0-9]+$' THEN replace(replace(x,'.',''),',','.')::numeric
      WHEN x ~ '^[1-9][0-9]{0,2}[.][0-9]{3}$' THEN NULL
      WHEN x ~ '^[0-9]+[.][0-9]+$' THEN x::numeric
      WHEN x ~ '^[0-9]+([.][0-9]+)?e[+][0-9]{1,2}$' THEN x::numeric END $f$`,
   `INSERT INTO ${I}(country,presentation_id,ordinal,substance_source,substance_code,amount,unit_source,per_amount,per_unit_source,amount_text,basis,basis_source,pairing)
    WITH c AS (SELECT c.product_key AS pk, p.name AS pname, c.source_line AS ln, trim(c.substance_name) AS nm, c.substance_code AS code, trim(coalesce(c.strength_raw,'')) AS s, trim(coalesce(c.strength_reference_raw,'')) AS u,
        trim(coalesce(c.raw_fields->>'dosis_composicion','')) AS dc, trim(coalesce(c.raw_fields->>'unidad_composicion','')) AS uc,
        trim(coalesce(c.raw_fields->>'dosis_administracion','')) AS da, trim(coalesce(c.raw_fields->>'unidad_administracion','')) AS ua,
        trim(coalesce(c.raw_fields->>'dosis_prescripcion','')) AS dp, trim(coalesce(c.raw_fields->>'unidad_prescripcion','')) AS up
        FROM ${C}.composition c JOIN ${P} p ON p.country='ES' AND p.presentation_id=c.product_key AND p.status->>'first_pack'=c.raw_fields->>'cod_nacion' WHERE c.snapshot_id=${SNE}),
    r AS (SELECT c.*, lower(uc) IN ('ml','g','l','mg','kg','cm2') AS measure,
        coalesce(CASE WHEN s ~ '^[1-9][0-9]{0,2}[.][0-9]{3}$' AND dc='1' AND da='1' AND uc=ua AND lower(uc) NOT IN ('ml','g','l','mg','kg','cm2','unidad de volumen')
               AND NOT EXISTS(SELECT 1 FROM unnest(string_to_array(up,'/')) t(x) WHERE trim(x)<>u)
          THEN (SELECT CASE WHEN bool_or(v=replace(s,'.','')::numeric) AND NOT bool_or(v=s::numeric) THEN replace(s,'.','')::numeric
                            WHEN bool_or(v=s::numeric) AND NOT bool_or(v=replace(s,'.','')::numeric) THEN s::numeric END
                FROM (SELECT ${S}.es_num(trim(x)) AS v FROM unnest(string_to_array(dp,'/')) t(x)) y WHERE v IS NOT NULL)
          ELSE ${S}.es_num(s) END,
          CASE th.agreed WHEN 'thousands' THEN replace(s,'.','')::numeric WHEN 'decimal' THEN s::numeric END) AS amt, ${S}.es_num(dc) AS den
        FROM c LEFT JOIN ${S}.es_thousands th ON c.s ~ '^[1-9][0-9]{0,2}[.][0-9]{3}$' AND th.agreed IN ('thousands','decimal')
          AND th.descr=c.pname||' :: '||c.nm||' :: '||concat_ws(' ',nullif(c.s,''),nullif(c.u,''),CASE WHEN c.dc<>'' OR c.uc<>'' THEN '/ '||concat_ws(' ',nullif(c.dc,''),nullif(c.uc,'')) END)),
    x AS (SELECT r.*, (amt IS NOT NULL AND u<>'' AND u NOT LIKE 'N/A%' AND u !~ '[+]' AND den IS NOT NULL AND den>0 AND uc<>'' AND uc NOT LIKE 'N/A%') AS ok FROM r)
    SELECT 'ES', pk, row_number() OVER (PARTITION BY pk ORDER BY ln), nm, code,
     CASE WHEN ok THEN amt END,
     CASE WHEN ok THEN CASE u WHEN 'microgramos' THEN 'mcg' WHEN 'UI' THEN 'IU' WHEN 'U' THEN 'unit' ELSE u END END,
     CASE WHEN ok AND (measure OR den<>1) THEN den END,
     CASE WHEN ok AND (measure OR den<>1) THEN lower(uc) END,
     nullif(concat_ws(' ',nullif(s,''),nullif(u,''),CASE WHEN dc<>'' OR uc<>'' THEN '/ '||concat_ws(' ',nullif(dc,''),nullif(uc,'')) END),''),
     'not stated', NULL, 'stated'
    FROM x WHERE nm<>''`,
   `UPDATE ${P} p SET readiness=CASE
      WHEN coalesce(q.status->>'status_raw','')<>'Autorizado' THEN 'status in the source: '||coalesce(q.status->>'status_raw','not stated')
      WHEN a.pk IS NULL THEN 'no ingredient data in the source'
      WHEN d.pk IS NOT NULL THEN 'the packs of the product state the composition differently in the source; not yet compared'
      WHEN a.twoways>0 THEN 'strength not readable: a number such as 1.000 can be read as one thousand or as one'
      WHEN a.unread>0 THEN 'strength not readable: the amount or unit is not in a plain pattern'
      WHEN jsonb_array_length(q.forms)=0 THEN 'no form in the source'
      WHEN jsonb_array_length(q.forms)>1 THEN 'more than one form listed for the product; not yet compared'
      WHEN m.pk IS NOT NULL THEN 'ready (figure with a full stop read by two models)'
      ELSE 'ready' END
    FROM ${P} q
    LEFT JOIN (SELECT presentation_id AS pk, count(*) FILTER (WHERE amount IS NULL) AS unread, count(*) FILTER (WHERE amount IS NULL AND split_part(amount_text,' ',1) ~ '^[1-9][0-9]{0,2}[.][0-9]{3}$') AS twoways FROM ${I} WHERE country='ES' GROUP BY 1) a ON a.pk=q.presentation_id
    LEFT JOIN (SELECT DISTINCT i.presentation_id AS pk FROM ${I} i JOIN ${P} pp ON pp.country='ES' AND pp.presentation_id=i.presentation_id JOIN ${S}.es_thousands th ON th.agreed IN ('thousands','decimal') AND th.descr=pp.name||' :: '||i.substance_source||' :: '||i.amount_text WHERE i.country='ES' AND i.amount IS NOT NULL AND split_part(i.amount_text,' ',1) ~ '^[1-9][0-9]{0,2}[.][0-9]{3}$') m ON m.pk=q.presentation_id
    LEFT JOIN (SELECT product_key AS pk FROM (SELECT c.product_key, c.raw_fields->>'cod_nacion' AS pack,
          string_agg(concat_ws('|',coalesce(c.substance_code,''),replace(coalesce(c.strength_raw,''),',','.'),coalesce(c.strength_reference_raw,''),replace(coalesce(c.raw_fields->>'dosis_composicion',''),',','.'),coalesce(c.raw_fields->>'unidad_composicion','')),';' ORDER BY coalesce(c.substance_code,''), c.source_line) AS sig
          FROM ${C}.composition c WHERE c.snapshot_id=${SNE} GROUP BY 1,2) z GROUP BY 1 HAVING count(DISTINCT sig)>1) d ON d.pk=q.presentation_id
    WHERE p.country='ES' AND q.country='ES' AND q.presentation_id=p.presentation_id`,
  ],
  // Spain 4 (after the vocabulary mapping of the prescription flag). One row per pack (código nacional), each with its own legal status from
  // its own sw_receta flag; the hospital flags are shown beside it in the source wording.
  es_packs:[
   `CREATE TABLE IF NOT EXISTS ${S}.gpack_${b}(country text NOT NULL, presentation_id text NOT NULL, pack_id text NOT NULL, description text, status_source text, legal_std text NOT NULL, legal_source text NOT NULL, PRIMARY KEY(country,presentation_id,pack_id))`,
   `DELETE FROM ${S}.gpack_${b} WHERE country='ES'`,
   `INSERT INTO ${S}.gpack_${b}(country,presentation_id,pack_id,description,status_source,legal_std,legal_source)
    SELECT 'ES', k.product_key, k.pack_key, k.label, concat_ws('; ',k.status_raw,k.marketing_state_raw),
     coalesce(v.std->>'legal','not stated'),
     concat_ws('; ','sw_receta='||coalesce(k.raw_fields->>'sw_receta',''),CASE WHEN k.raw_fields->>'sw_uso_hospitalario'='1' THEN 'sw_uso_hospitalario=1' END,CASE WHEN k.raw_fields->>'sw_diagnostico_hospitalario'='1' THEN 'sw_diagnostico_hospitalario=1' END)
    FROM ${C}.pack k JOIN ${P} p ON p.country='ES' AND p.presentation_id=k.product_key
    LEFT JOIN ${S}.vocabulary v ON v.kind='legal' AND v.source_system='ES-NOM' AND v.source_term='sw_receta='||coalesce(k.raw_fields->>'sw_receta','') AND (v.state LIKE 'confirmed%' OR v.state='reviewed')
    WHERE k.snapshot_id=${SNE}`,
  ],
  // Belgium 1. Pin the newest verified copy of the SAM v2 export.
  be_pin:[
   `UPDATE ${S}.build_log SET sources=sources||jsonb_build_object('be',(SELECT to_jsonb(x) FROM (SELECT snapshot_id,dataset,retrieved_at,import_verified FROM ${C}.source_snapshot WHERE market_code='BE' AND snapshot_id LIKE 'be-sam-%' AND import_verified ORDER BY retrieved_at DESC LIMIT 1) x))
    WHERE build_id='${b}' AND sources->'be' IS NULL AND EXISTS(SELECT 1 FROM ${C}.source_snapshot WHERE market_code='BE' AND snapshot_id LIKE 'be-sam-%' AND import_verified)`,
  ],
  // Belgium 2. Presentations: one row per actual medicinal product (AMP). Every status is kept and shown as listed. Forms and routes are the
  // source's own English terms. The delivery modus of each pack that has the product's own status is listed in the source wording; the
  // leaflet and summary links are those of the first such pack, in Dutch, French and German as the source gives them.
  be_presentations:[
   `DELETE FROM ${P} WHERE country='BE'`,
   `INSERT INTO ${P}(country,presentation_id,group_id,name,company,company_role,forms,routes,category,status,documents,source_snapshot,source_date,source_retrieved,source_hash,catalogue_ref)
    WITH k AS MATERIALIZED (SELECT product_key, pack_key, status_raw, raw_fields->'DeliveryModus'->>'@code' AS code, raw_fields->'DeliveryModus'->>'Description' AS descr, raw_fields->'LeafletLink' AS l, raw_fields->'SpcLink' AS s FROM ${C}.pack WHERE snapshot_id=${SNB}),
    dl AS (SELECT product_key, status_raw, jsonb_agg(DISTINCT code||': '||descr) AS delivery FROM k WHERE code IS NOT NULL AND descr IS NOT NULL GROUP BY 1,2),
    dc AS (SELECT DISTINCT ON (product_key, status_raw) product_key, status_raw, l, s FROM k ORDER BY product_key, status_raw, (l IS NOT NULL) DESC, pack_key)
    SELECT 'BE', p.product_key, NULL, coalesce(nullif(trim(p.name),''),'not stated'), nullif(trim(p.holder),''), 'authorisation holder',
     coalesce((SELECT jsonb_agg(jsonb_build_object('code',x.code,'text',x.text) ORDER BY x.ord) FROM (SELECT DISTINCT ON (f->>'code') f->>'code' AS code, trim(coalesce(f->'name'->>'En',f->'name'->>'Fr',f->'name'->>'Nl')) AS text, ord
        FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p.raw_fields->'forms')='array' THEN p.raw_fields->'forms' ELSE '[]'::jsonb END) WITH ORDINALITY t(f,ord) ORDER BY f->>'code', ord) x WHERE coalesce(x.text,'')<>''),'[]'::jsonb),
     coalesce((SELECT jsonb_agg(jsonb_build_object('code',x.code,'text',x.text) ORDER BY x.ord) FROM (SELECT DISTINCT ON (r->>'code') r->>'code' AS code, trim(coalesce(r->'name'->>'En',r->'name'->>'Fr',r->'name'->>'Nl')) AS text, ord
        FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p.raw_fields->'routes')='array' THEN p.raw_fields->'routes' ELSE '[]'::jsonb END) WITH ORDINALITY t(r,ord) ORDER BY r->>'code', ord) x WHERE coalesce(x.text,'')<>''),'[]'::jsonb),
     CASE WHEN p.raw_fields->>'MedicineType'='HOMEOPATHIC' THEN 'homeopathic' ELSE 'medicine' END,
     jsonb_build_object('status_raw',p.authorisation_state_raw,'authorisation_state_raw',p.authorisation_state_raw,
       'marketing_state_raw',CASE WHEN p.marketing_state='marketed' THEN 'commercialised' ELSE 'not commercialised' END,'marketing_detail',p.marketing_state_raw,
       'medicine_type',p.raw_fields->>'MedicineType','black_triangle',p.raw_fields->>'BlackTriangle','vmp',p.raw_fields->>'vmpCode',
       'delivery',coalesce(dl.delivery,'[]'::jsonb)),
     coalesce((SELECT jsonb_agg(jsonb_build_object('type',d.t,'url',d.u,'language',d.l,'state','unverified pointer') ORDER BY d.n)
        FROM (VALUES (1,'leaflet','nl',dc.l->>'Nl'),(2,'leaflet','fr',dc.l->>'Fr'),(3,'leaflet','de',dc.l->>'De'),(4,'SmPC','nl',dc.s->>'Nl'),(5,'SmPC','fr',dc.s->>'Fr'),(6,'SmPC','de',dc.s->>'De')) d(n,t,l,u) WHERE coalesce(d.u,'')<>''),'[]'::jsonb),
     p.snapshot_id, s.source_effective_date, s.retrieved_at::date, coalesce(p.provenance->>'archive_sha256','missing'),
     jsonb_build_object('table','${C}.product','snapshot_id',p.snapshot_id,'product_key',p.product_key,'member',p.provenance->'member','source_record',p.provenance->'source_record')
    FROM ${C}.product p JOIN ${C}.source_snapshot s USING(snapshot_id)
    LEFT JOIN dl ON dl.product_key=p.product_key AND coalesce(dl.status_raw,'')=coalesce(p.authorisation_state_raw,'')
    LEFT JOIN dc ON dc.product_key=p.product_key AND coalesce(dc.status_raw,'')=coalesce(p.authorisation_state_raw,'')
    WHERE p.snapshot_id=${SNB}`,
  ],
  // Belgium 3. Ingredient lines: the rows the source marks ACTIVE_SUBSTANCE (excipients are not lines here). SAM states the amount of the
  // substance as supplied ("Amlodipine Besilate 6.94 mg") and, for many lines, the equivalent amount of another substance ("Amlodipine 5 mg").
  // Where an equivalent is stated, the line carries the equivalent amount and names the equivalent substance as what the amount is of;
  // otherwise the amount is of the ingredient as named. Units are the source's (UCUM style): "mg/mL" is 1 ml; a second quantity
  // ("5 g" with "100 mL") is the quantity the amount refers to. Ranges and "at least" amounts are not read as an amount.
  be_ingredients:[
   `DELETE FROM ${I} WHERE country='BE'`,
   `CREATE OR REPLACE FUNCTION ${S}.be_unit(x text) RETURNS text LANGUAGE sql IMMUTABLE AS $f$ SELECT CASE x WHEN 'ug' THEN 'mcg' WHEN '[iU]' THEN 'IU' WHEN '{unit}' THEN 'unit' WHEN 'mL' THEN 'ml' WHEN 'L' THEN 'l' WHEN '{dose}' THEN 'dose' ELSE x END $f$`,
   `INSERT INTO ${I}(country,presentation_id,ordinal,substance_source,substance_code,basis_substance_source,amount,unit_source,per_amount,per_unit_source,amount_text,basis,basis_source,pairing)
    WITH c AS (SELECT c.product_key AS pk, c.source_line AS ln, trim(c.substance_name) AS nm, c.substance_code AS code,
        trim(coalesce(c.strength_raw,'')) AS s, trim(coalesce(c.strength_reference_raw,'')) AS u, coalesce(c.raw_fields->'Strength'->>'Operator','') AS op,
        coalesce(c.raw_fields->'Strength'->'SecondQuantity'->>'value','') AS s2, coalesce(c.raw_fields->'Strength'->'SecondQuantity'->>'@unit','') AS u2,
        CASE WHEN jsonb_typeof(c.raw_fields->'equivalents')='array' AND jsonb_array_length(c.raw_fields->'equivalents')=1 THEN c.raw_fields->'equivalents'->0 END AS e
        FROM ${C}.composition c JOIN ${P} p ON p.country='BE' AND p.presentation_id=c.product_key WHERE c.snapshot_id=${SNB} AND c.component_type_raw='ACTIVE_SUBSTANCE'),
    d AS (SELECT c.*, trim(coalesce(e->'Substance'->'Name'->>'En',e->'Substance'->'Name'->>'Fr','')) AS en, coalesce(e->'Strength'->'Quantity'->>'value','') AS es, coalesce(e->'Strength'->'Quantity'->>'@unit','') AS eu,
        coalesce(e->'Strength'->>'Operator','') AS eop, coalesce(e->'Strength'->'SecondQuantity'->>'value','') AS es2, coalesce(e->'Strength'->'SecondQuantity'->>'@unit','') AS eu2 FROM c),
    m AS (SELECT d.*, (en<>'' AND es<>'') AS eq, CASE WHEN en<>'' AND es<>'' THEN es ELSE s END AS ms, CASE WHEN en<>'' AND es<>'' THEN eu ELSE u END AS mu, CASE WHEN en<>'' AND es<>'' THEN eop ELSE op END AS mop,
        CASE WHEN en<>'' AND es<>'' THEN es2 ELSE s2 END AS ms2, CASE WHEN en<>'' AND es<>'' THEN eu2 ELSE u2 END AS mu2 FROM d),
    x AS (SELECT m.*, (mop='=' AND ms ~ '^[0-9]+([.][0-9]+)?$' AND mu<>'' AND (ms2='' OR (ms2 ~ '^[0-9]+([.][0-9]+)?$' AND ms2::numeric>0 AND mu2<>'' AND position('/' in mu)=0))) AS ok,
        split_part(mu,'/',1) AS un, CASE WHEN position('/' in mu)>0 THEN substr(mu,position('/' in mu)+1) ELSE '' END AS ud FROM m)
    SELECT 'BE', pk, row_number() OVER (PARTITION BY pk ORDER BY ln), nm, code, CASE WHEN eq THEN en END,
     CASE WHEN ok THEN ms::numeric END,
     CASE WHEN ok THEN ${S}.be_unit(un) END,
     CASE WHEN ok AND ms2<>'' THEN ms2::numeric WHEN ok AND ud<>'' THEN 1 END,
     CASE WHEN ok AND ms2<>'' THEN ${S}.be_unit(mu2) WHEN ok AND ud<>'' THEN ${S}.be_unit(ud) END,
     nullif(concat_ws(' ',nullif(CASE WHEN op NOT IN ('','=') THEN op END,''),nullif(s,''),nullif(u,''),CASE WHEN s2<>'' THEN '/ '||s2||' '||u2 END,
       CASE WHEN eq THEN '(= '||concat_ws(' ',nullif(CASE WHEN eop NOT IN ('','=') THEN eop END,''),es,nullif(eu,''),CASE WHEN es2<>'' THEN '/ '||es2||' '||eu2 END,en)||')' END),''),
     CASE WHEN ms='' THEN 'not stated' WHEN eq THEN 'base' ELSE 'ingredient' END,
     CASE WHEN ms='' THEN NULL WHEN eq THEN 'SAM states the equivalent amount of '||en||' beside the amount of the substance as supplied; the amount shown is that equivalent' ELSE 'SAM: the amount is of the ingredient as named; no equivalent amount is stated' END, 'stated'
    FROM x WHERE nm<>''`,
   `UPDATE ${P} p SET readiness=CASE
      WHEN coalesce(q.status->>'status_raw','')<>'AUTHORIZED' THEN 'status in the source: '||coalesce(q.status->>'status_raw','not stated')
      WHEN q.category='homeopathic' THEN 'homeopathic: the source gives a dilution, not an amount'
      WHEN a.pk IS NULL THEN 'no ingredient data in the source'
      WHEN a.unread>0 THEN 'strength not readable: the amount is missing, a range, or not in a plain pattern'
      WHEN jsonb_array_length(q.forms)=0 THEN 'no form in the source'
      WHEN jsonb_array_length(q.forms)>1 THEN 'more than one form listed for the product; not yet compared'
      ELSE 'ready' END
    FROM ${P} q LEFT JOIN (SELECT presentation_id AS pk, count(*) FILTER (WHERE amount IS NULL) AS unread FROM ${I} WHERE country='BE' GROUP BY 1) a ON a.pk=q.presentation_id
    WHERE p.country='BE' AND q.country='BE' AND q.presentation_id=p.presentation_id`,
  ],
  // Belgium 4 (after the vocabulary mapping of the delivery modus). One row per pack that has the product's own status, each with its own
  // legal status from its own delivery modus; the delivery specification is shown beside it in the source wording.
  be_packs:[
   `CREATE TABLE IF NOT EXISTS ${S}.gpack_${b}(country text NOT NULL, presentation_id text NOT NULL, pack_id text NOT NULL, description text, status_source text, legal_std text NOT NULL, legal_source text NOT NULL, PRIMARY KEY(country,presentation_id,pack_id))`,
   // The source sometimes names as "equivalent" a substance that is a different substance (seen: clavulanic acid with amoxicillin trihydrate as
   // its equivalent). Where the standard names of the two differ, the equivalent is not used: the line goes back to the amount of the
   // ingredient as named, read from the same source text, or stays unread when that text has no plain amount.
   `UPDATE ${I} i SET amount=CASE WHEN x.m IS NOT NULL AND NOT (x.m[3] IS NOT NULL AND position('/' in x.m[2])>0) THEN x.m[1]::numeric END,
      unit_source=CASE WHEN x.m IS NOT NULL AND NOT (x.m[3] IS NOT NULL AND position('/' in x.m[2])>0) THEN ${S}.be_unit(split_part(x.m[2],'/',1)) END,
      per_amount=CASE WHEN x.m IS NULL OR (x.m[3] IS NOT NULL AND position('/' in x.m[2])>0) THEN NULL WHEN x.m[3] IS NOT NULL THEN x.m[3]::numeric WHEN position('/' in x.m[2])>0 THEN 1 END,
      per_unit_source=CASE WHEN x.m IS NULL OR (x.m[3] IS NOT NULL AND position('/' in x.m[2])>0) THEN NULL WHEN x.m[3] IS NOT NULL THEN ${S}.be_unit(x.m[4]) WHEN position('/' in x.m[2])>0 THEN ${S}.be_unit(substr(x.m[2],position('/' in x.m[2])+1)) END,
      basis=CASE WHEN x.m IS NOT NULL THEN 'ingredient' ELSE 'not stated' END, basis_substance_source=NULL,
      basis_source='SAM names '||x.bs||' as the equivalent of this line, which is a different substance; the equivalent amount is not used'
    FROM (SELECT i2.presentation_id, i2.ordinal, i2.basis_substance_source AS bs,
            regexp_match(split_part(i2.amount_text,' (= ',1),'^([0-9]+(?:[.][0-9]+)?) ([^ ]+)(?: / ([0-9]+(?:[.][0-9]+)?) ([^ ]+))?$') AS m
          FROM ${I} i2
          JOIN ${S}.vocabulary v ON v.kind='substance' AND v.source_system='BE-SAM' AND v.source_term=i2.substance_source AND v.state LIKE 'confirmed%' AND v.std->>'inn' IS NOT NULL
          JOIN ${S}.vocabulary vb ON vb.kind='substance' AND vb.source_system='BE-SAM' AND vb.source_term=i2.basis_substance_source AND vb.state LIKE 'confirmed%' AND vb.std->>'inn' IS NOT NULL
          LEFT JOIN ${S}.inn_alias al ON al.applied AND al.inn=v.std->>'inn' LEFT JOIN ${S}.inn_alias alb ON alb.applied AND alb.inn=vb.std->>'inn'
          WHERE i2.country='BE' AND i2.basis='base' AND coalesce(al.canonical,v.std->>'inn')<>coalesce(alb.canonical,vb.std->>'inn')) x
    WHERE i.country='BE' AND i.presentation_id=x.presentation_id AND i.ordinal=x.ordinal`,
   `UPDATE ${P} p SET readiness='strength not readable: the amount is missing, a range, or not in a plain pattern'
    WHERE p.country='BE' AND p.readiness LIKE 'ready%' AND EXISTS(SELECT 1 FROM ${I} i WHERE i.country='BE' AND i.presentation_id=p.presentation_id AND (i.amount IS NULL OR i.unit_source IS NULL))`,
   `DELETE FROM ${S}.gpack_${b} WHERE country='BE'`,
   `INSERT INTO ${S}.gpack_${b}(country,presentation_id,pack_id,description,status_source,legal_std,legal_source)
    SELECT 'BE', k.product_key, k.pack_key, k.label, concat_ws('; ',k.status_raw,k.marketing_state_raw),
     coalesce(v.std->>'legal','not stated'),
     coalesce(concat_ws('; ',(k.raw_fields->'DeliveryModus'->>'@code')||': '||(k.raw_fields->'DeliveryModus'->>'Description'),k.raw_fields->'DeliveryModusSpecification'->>'Description'),'not stated')
    FROM ${C}.pack k JOIN ${P} p ON p.country='BE' AND p.presentation_id=k.product_key AND coalesce(k.status_raw,'')=coalesce(p.status->>'status_raw','')
    LEFT JOIN ${S}.vocabulary v ON v.kind='legal' AND v.source_system='BE-SAM' AND v.source_term=(k.raw_fields->'DeliveryModus'->>'@code')||': '||(k.raw_fields->'DeliveryModus'->>'Description') AND (v.state LIKE 'confirmed%' OR v.state='reviewed')
    WHERE k.snapshot_id=${SNB}`,
  ],
  // Czechia 1. Pin the newest verified copy of SÚKL's open data (DLP).
  cz_pin:[
   `UPDATE ${S}.build_log SET sources=sources||jsonb_build_object('cz',(SELECT to_jsonb(x) FROM (SELECT snapshot_id,dataset,retrieved_at,import_verified FROM ${C}.source_snapshot WHERE market_code='CZ' AND snapshot_id LIKE 'cz-sukl-dlp-%' AND import_verified ORDER BY retrieved_at DESC LIMIT 1) x))
    WHERE build_id='${b}' AND sources->'cz' IS NULL AND EXISTS(SELECT 1 FROM ${C}.source_snapshot WHERE market_code='CZ' AND snapshot_id LIKE 'cz-sukl-dlp-%' AND import_verified)`,
  ],
  // Czechia 2. SÚKL gives one code per variant and pack size. Codes that agree in every one of: name, strength text, form, route, holder,
  // registration state, parallel-import number and the whole composition are one presentation; each code stays a pack of it. The
  // presentation carries the lowest code. Every registration state is kept and shown as listed.
  // Documents (9 Dec 2026): where the copy names a leaflet or summary file for the code, the link is SÚKL's public address for that code
  // (prehledy.sukl.gov.cz/dlp/v1/dokumenty/<code>/pil or /spc, which returns the file); where the copy gives the European Medicines
  // Agency's address (centrally authorised products), that address is used. No link where the copy names no file.
  cz_presentations:[
   `DELETE FROM ${P} WHERE country='CZ'`,
   `DROP TABLE IF EXISTS ${S}.cz_code_${b}`,
   `CREATE TABLE ${S}.cz_code_${b} AS
    WITH sig AS (SELECT product_key, md5(string_agg(concat_ws('|',component_type_raw,substance_code,raw_fields->>'AMNT_OD',strength_raw,strength_reference_raw),';' ORDER BY (raw_fields->>'SQ')::int, source_line)) AS sig
                 FROM ${C}.composition WHERE snapshot_id=${SNZ} AND component_type_raw<>'T' AND raw_fields->>'SQ' ~ '^[0-9]+$' GROUP BY 1)
    SELECT p.product_key AS code, min(p.product_key) OVER (PARTITION BY p.name, p.raw_fields->'row'->>'SILA', p.raw_fields->'row'->>'FORMA', p.raw_fields->'row'->>'CESTA', p.raw_fields->'row'->>'DRZ',
        p.raw_fields->'row'->>'ZEMDRZ', p.authorisation_state_raw, p.raw_fields->'row'->>'SDOV', p.raw_fields->'row'->>'TYP_LP', sig.sig) AS presentation_id
    FROM ${C}.product p LEFT JOIN sig USING(product_key) WHERE p.snapshot_id=${SNZ}`,
   `CREATE UNIQUE INDEX ON ${S}.cz_code_${b}(code)`,
   `CREATE INDEX ON ${S}.cz_code_${b}(presentation_id)`,
   `ANALYZE ${S}.cz_code_${b}`,
   `INSERT INTO ${P}(country,presentation_id,group_id,name,company,company_role,forms,routes,category,status,documents,source_snapshot,source_date,source_retrieved,source_hash,catalogue_ref)
    WITH g AS (SELECT m.presentation_id, bool_or(q.marketing_state='marketed') AS marketed, count(*) AS codes,
          jsonb_agg(DISTINCT (q.supply_conditions->>'VYDEJ')||': '||(q.supply_conditions->>'name')) FILTER (WHERE q.supply_conditions->>'VYDEJ' IS NOT NULL AND q.supply_conditions->>'name' IS NOT NULL) AS dispensing
        FROM ${S}.cz_code_${b} m JOIN ${C}.product q ON q.snapshot_id=${SNZ} AND q.product_key=m.code GROUP BY 1)
    SELECT 'CZ', p.product_key, NULL, coalesce(nullif(trim(p.name),''),'not stated'), nullif(trim(p.holder),''), 'authorisation holder',
     CASE WHEN coalesce(p.raw_fields->'row'->>'FORMA','')<>'' THEN jsonb_build_array(jsonb_build_object('code',p.raw_fields->'row'->>'FORMA','text',coalesce(nullif(trim(p.pharmaceutical_form),''),p.raw_fields->'row'->>'FORMA'))) ELSE '[]'::jsonb END,
     CASE WHEN coalesce(p.raw_fields->'row'->>'CESTA','')<>'' THEN jsonb_build_array(jsonb_build_object('code',p.raw_fields->'row'->>'CESTA','text',coalesce(to_jsonb(p.routes)->>0,p.raw_fields->'row'->>'CESTA'))) ELSE '[]'::jsonb END,
     CASE WHEN p.raw_fields->'row'->>'TYP_LP'='HO' THEN 'homeopathic' ELSE 'medicine' END,
     jsonb_build_object('status_raw',concat_ws(': ',p.authorisation_state_raw,p.raw_fields->'names'->>'registration_state'),'reg',p.authorisation_state_raw,'authorisation_state_raw',p.authorisation_state_raw,
       'marketing_state_raw',CASE WHEN g.marketed THEN 'DODAVKY=1' ELSE 'DODAVKY=0' END,'sila',p.raw_fields->'row'->>'SILA','type',p.raw_fields->'row'->>'TYP_LP','type_name',p.raw_fields->'names'->'type'->>'NAZEV_EN',
       'registration_number',p.authorisation_id,'parallel_import',p.raw_fields->'row'->>'SDOV','codes',g.codes,'dispensing',coalesce(g.dispensing,'[]'::jsonb),'atc',p.raw_fields->'row'->>'ATC_WHO'),
     coalesce((SELECT jsonb_agg(jsonb_build_object('type',d.t,'url',d.u,'language','cs','state','unverified pointer') ORDER BY d.n)
        FROM (VALUES (1,'leaflet',p.raw_fields->'documents'->>'PIL','pil'),(2,'SmPC',p.raw_fields->'documents'->>'SPC','spc')) x(n,t,f,k)
        CROSS JOIN LATERAL (SELECT x.n, x.t, CASE WHEN x.f ~ '^https://www[.]ema[.]europa[.]eu/[^ ]+$' THEN x.f
            WHEN x.f ~ '^[A-Za-z0-9_.-]+[.](pdf|PDF|doc|DOC|docx|DOCX)$' THEN 'https://prehledy.sukl.gov.cz/dlp/v1/dokumenty/'||p.product_key||'/'||x.k END AS u) d WHERE d.u IS NOT NULL),'[]'::jsonb),
     p.snapshot_id, s.source_effective_date, s.retrieved_at::date, coalesce(p.provenance->>'archive_sha256','missing'),
     jsonb_build_object('table','${C}.product','snapshot_id',p.snapshot_id,'product_key',p.product_key,'member',p.provenance->'member','source_row',p.provenance->'source_row')
    FROM ${C}.product p JOIN ${C}.source_snapshot s USING(snapshot_id) JOIN g ON g.presentation_id=p.product_key WHERE p.snapshot_id=${SNZ}`,
  ],
  // Czechia 3. Ingredient lines: the rows SÚKL flags L (active substance). The composition table gives the amount of the substance as
  // supplied, often followed by "CORRESPONDING TO:" and the equivalent amount of one or more other substances (flag O), and by a row
  // "made up to" (flag A) that gives the quantity the amounts refer to. The table does not itself say what the labelled strength is, so an
  // amount is read only when the product's own strength text (SILA) states it. Rules, in order of preference (9 Dec 2026):
  //  0 the figure as listed, or converted to the quantity the strength text refers to ("24MG/ML" from 2,4 G made up to 100 ML);
  //  1 the same after a unit prefix (KU, MU, MIU = thousand / million units) or with the one solvent supplied in the pack as the volume;
  //  2 the listed amount rounded to the decimals the strength text shows, and within 2% (24,3 MG listed, "24MG" stated);
  //  3 the content of the whole container: concentration times the one volume all pack descriptions give ("100MG", 10 MG in 1 ML, "1X10ML").
  // An equivalent (O) is preferred to the substance as supplied, but only when exactly one of the listed equivalents fits any figure. In a product with several
  // substances each must claim its own figure of the strength text (so "49MG/51MG" cannot give both substances 51), and a trailing
  // "/0,5G" is the second substance, not "per 0,5 g", when the text has exactly one figure per substance. A product is read as a whole or not at all.
  //  4 (9 Dec 2026) one active substance labelled per hour (a patch's release rate), or per dose while the composition gives a concentration:
  //    the composition cannot state such an amount, so the strength text alone is read and what it is expressed as stays "not stated".
  // Where the two give the same kind of figure and disagree (a range, a different amount), the product is left unread.
  cz_ingredients:[
   `DELETE FROM ${I} WHERE country='CZ'`,
   `CREATE OR REPLACE FUNCTION ${S}.cz_cands(a text, u text, ranged boolean, d numeric, adu text, dr numeric, tn numeric[], ts text[], tu text[], skiplast boolean, pa numeric, pu text, pct boolean, vol numeric) RETURNS jsonb LANGUAGE plpgsql IMMUTABLE AS $f$
    DECLARE v numeric; mass boolean; uf boolean; out jsonb := '[]'::jsonb; base numeric; pout text; nt int := coalesce(array_length(tn,1),0); i int; x numeric; b numeric; lvl int; pass int; rounded boolean; pam numeric; pun text; fu numeric; ok boolean; dv numeric; k numeric; tok text; ou text; j int; z numeric;
    BEGIN
     IF coalesce(ranged,false) OR a IS NULL OR a !~ '^[0-9]*[.]?[0-9]+$' OR coalesce(u,'')='' OR nt=0 THEN RETURN out; END IF;
     v := a::numeric; mass := u IN ('KG','G','MG','MCG','NG'); uf := u IN ('U','IU','KU','KIU','MU','MIU');
     IF mass THEN v := v * CASE u WHEN 'KG' THEN 1000000 WHEN 'G' THEN 1000 WHEN 'MG' THEN 1 WHEN 'MCG' THEN 0.001 ELSE 0.000001 END; END IF;
     IF uf THEN v := v * CASE WHEN u IN ('KU','KIU') THEN 1000 WHEN u IN ('MU','MIU') THEN 1000000 ELSE 1 END; END IF;
     IF pct THEN
      x := CASE WHEN u='PC' THEN v WHEN mass AND d IS NOT NULL THEN v/1000/d*100 END;
      IF x IS NULL THEN RETURN out; END IF;
      FOR i IN 1..nt LOOP
       IF tu[i]='%' AND tn[i]>0 AND abs(x-tn[i])<=0.005*tn[i] THEN out := out || jsonb_build_object('k',tn[i]::float8::text||'|%','amount',tn[i],'unit','%','lvl',0); END IF;
      END LOOP;
      RETURN out;
     END IF;
     pout := CASE pu WHEN 'ML' THEN 'ml' WHEN 'L' THEN 'l' WHEN 'G' THEN 'g' WHEN 'KG' THEN 'kg' WHEN 'DÁV' THEN 'dose' WHEN 'H' THEN 'h' END;
     base := v;
     IF pu IS NOT NULL AND d IS NOT NULL AND ((adu IN ('ML','L') AND pu IN ('ML','L')) OR (adu IN ('G','KG') AND pu IN ('G','KG'))) THEN base := v / d * pa * CASE WHEN pu IN ('L','KG') THEN 1000 ELSE 1 END; END IF;
     dv := CASE WHEN d IS NOT NULL AND adu IN ('ML','L') THEN d WHEN d IS NULL THEN dr END;
     -- pass 1: as listed (level 0); 2: with the supplied solvent (level 1); 3: rounded as the strength text shows (level 2); 4: content of the whole container (level 3)
     FOR pass IN 1..4 LOOP
      rounded := (pass=3); lvl := pass-1; b := base; pam := CASE WHEN pu IS NOT NULL THEN pa END; pun := pout;
      IF pass=2 THEN
       IF pu IS NULL OR d IS NOT NULL OR dr IS NULL OR pu NOT IN ('ML','L') THEN CONTINUE; END IF;
       b := v / dr * pa * CASE WHEN pu='L' THEN 1000 ELSE 1 END;
      ELSIF pass=4 THEN
       IF vol IS NULL OR pu IS NOT NULL OR dv IS NULL OR NOT (mass OR uf) THEN CONTINUE; END IF;
       b := v / dv * vol; pam := vol; pun := 'ml';
      END IF;
      FOR i IN 1..nt LOOP
       IF tn[i]<=0 OR (skiplast AND i=nt) THEN CONTINUE; END IF;
       IF mass THEN
        FOR j IN 1..3 LOOP
         k := (ARRAY[1,1000,0.001])[j]; tok := (ARRAY['MG','MCG','G'])[j]; ou := (ARRAY['mg','mcg','g'])[j];
         IF tu[i] IN (tok,'') THEN
          z := b*k;
          ok := CASE WHEN rounded THEN abs(z-tn[i])<=0.02*tn[i] AND round(z,scale(ts[i]::numeric))=tn[i] ELSE abs(z-tn[i])<=0.005*tn[i] END;
          IF ok THEN out := out || jsonb_build_object('k',tn[i]::float8::text||'|'||tu[i],'amount',tn[i],'unit',ou,'pa',pam,'pu',pun,'lvl',lvl); EXIT; END IF;
         END IF;
        END LOOP;
       ELSIF uf THEN
        IF tu[i] IN ('',u) THEN
         fu := CASE WHEN u IN ('KU','KIU') THEN 1000 WHEN u IN ('MU','MIU') THEN 1000000 ELSE 1 END; z := b/fu;
         ok := CASE WHEN rounded THEN abs(z-tn[i])<=0.02*tn[i] AND round(z,scale(ts[i]::numeric))=tn[i] ELSE abs(z-tn[i])<=0.005*tn[i] END;
         IF ok THEN out := out || jsonb_build_object('k',tn[i]::float8::text||'|'||tu[i],'amount',tn[i]*fu,'unit',CASE WHEN u LIKE '%IU' THEN 'IU' ELSE 'unit' END,'pa',pam,'pu',pun,'lvl',lvl); END IF;
        ELSIF tu[i] IN ('U','IU','KU','KIU','MU','MIU') AND ((tu[i] LIKE '%IU')=(u LIKE '%IU') OR u IN ('KU','MU')) THEN
         fu := CASE WHEN tu[i] IN ('KU','KIU') THEN 1000 WHEN tu[i] IN ('MU','MIU') THEN 1000000 ELSE 1 END; z := b/fu;
         ok := CASE WHEN rounded THEN abs(z-tn[i])<=0.02*tn[i] AND round(z,scale(ts[i]::numeric))=tn[i] ELSE abs(z-tn[i])<=0.005*tn[i] END;
         IF ok THEN out := out || jsonb_build_object('k',tn[i]::float8::text||'|'||tu[i],'amount',tn[i]*fu,'unit',CASE WHEN tu[i] LIKE '%IU' THEN 'IU' ELSE 'unit' END,'pa',pam,'pu',pun,'lvl',greatest(lvl,1)); END IF;
        END IF;
       ELSE
        IF tu[i] IN (u,'') THEN
         z := b;
         ok := CASE WHEN rounded THEN abs(z-tn[i])<=0.02*tn[i] AND round(z,scale(ts[i]::numeric))=tn[i] ELSE abs(z-tn[i])<=0.005*tn[i] END;
         IF ok THEN out := out || jsonb_build_object('k',tn[i]::float8::text||'|'||tu[i],'amount',tn[i],'unit',lower(u),'pa',pam,'pu',pun,'lvl',lvl); END IF;
        END IF;
       END IF;
      END LOOP;
     END LOOP;
     RETURN out;
    END $f$`,
   `CREATE OR REPLACE FUNCTION ${S}.cz_read2(comp jsonb, sila_in text, vol numeric) RETURNS jsonb LANGUAGE plpgsql IMMUTABLE AS $f$
    DECLARE sila text := replace(coalesce(sila_in,''),',','.'); tn numeric[] := '{}'; ts text[] := '{}'; tu text[] := '{}'; m text[]; sfx text[]; pa numeric; pu text; pct boolean; skiplast boolean := false;
     r jsonb; n int := 0; nt int; d numeric; adu text; dr numeric; na int := 0; nr int := 0; nrq int := 0; ra text; ru text;
     lsq int[] := '{}'; lrow jsonb[] := '{}'; orows jsonb[] := '{}'; cur int := 0; hasl boolean := false;
     lines jsonb[] := '{}'; cs jsonb; oc jsonb; lc jsonb; c jsonb; o jsonb; lvl int; nm_o int; pick jsonb; seen text[]; i int; j int;
     avail jsonb := '{}'::jsonb; res jsonb[]; lft int[]; prog boolean; opts jsonb; firsts jsonb; need jsonb; key text; okk boolean; outp jsonb := '[]'::jsonb;
    BEGIN
     FOR m IN SELECT regexp_matches(sila,'([0-9]+(?:[.][0-9]+)?)([A-ZÁ%]*)','g') LOOP tn := tn || m[1]::numeric; ts := ts || m[1]; tu := tu || m[2]; END LOOP;
     nt := coalesce(array_length(tn,1),0);
     sfx := regexp_match(sila,'/([0-9]+(?:[.][0-9]+)?)?(ML|L|G|KG|DÁV|H)$');
     -- the composition: active substances (L), each with the equivalents listed after it (O); "made up to" rows (A); a supplied solvent (R)
     FOR r IN SELECT * FROM jsonb_array_elements(coalesce(comp,'[]'::jsonb)) LOOP
      IF r->>1='L' THEN
       hasl := true;
       IF coalesce(trim(r->>2),'')<>'' THEN n := n+1; lrow := lrow || r; orows := orows || '[]'::jsonb; cur := n; ELSE cur := 0; END IF;
      ELSIF r->>1='O' AND hasl AND cur>0 THEN orows[cur] := orows[cur] || jsonb_build_array(r);
      ELSIF r->>1='A' AND replace(trim(coalesce(r->>4,'')),',','.') ~ '^[0-9]*[.]?[0-9]+$' AND upper(trim(coalesce(r->>5,''))) IN ('ML','L','G','KG') THEN
       na := na+1; d := replace(trim(r->>4),',','.')::numeric; adu := upper(trim(r->>5));
      ELSIF r->>1='R' THEN
       nr := nr+1; ra := replace(trim(coalesce(r->>4,'')),',','.'); ru := upper(trim(coalesce(r->>5,'')));
      END IF;
     END LOOP;
     IF n=0 THEN RETURN outp; END IF;
     IF nt=0 THEN RETURN NULL; END IF;
     -- a trailing "/<number><weight>" is one of the substances, not "per", when the text has exactly one figure per active substance
     IF sfx IS NOT NULL AND sfx[1] IS NOT NULL AND sfx[2] IN ('G','KG') AND n>=2 AND nt=n THEN sfx := NULL; END IF;
     IF sfx IS NOT NULL THEN
      pa := coalesce(sfx[1]::numeric,1); pu := sfx[2]; skiplast := sfx[1] IS NOT NULL;
      IF pa<=0 OR na>1 THEN RETURN NULL; END IF;
     END IF;
     IF na=1 AND d>0 THEN d := d * CASE WHEN adu IN ('L','KG') THEN 1000 ELSE 1 END; ELSE d := NULL; adu := CASE WHEN na>=1 THEN adu END; END IF;
     IF na=0 AND nr=1 AND ra ~ '^[0-9]*[.]?[0-9]+$' AND ru IN ('ML','L') AND ra::numeric>0 THEN dr := ra::numeric * CASE WHEN ru='L' THEN 1000 ELSE 1 END; END IF;
     pct := sfx IS NULL AND sila LIKE '%!%%' ESCAPE '!';
     FOR i IN 1..nt LOOP
      IF NOT (skiplast AND i=nt) THEN key := tn[i]::float8::text||'|'||tu[i]; avail := jsonb_set(avail,ARRAY[key],to_jsonb(coalesce((avail->>key)::int,0)+1)); END IF;
     END LOOP;
     -- what each substance could claim, best first: exact before rounded; an equivalent before the substance as supplied, but only when exactly one equivalent fits
     FOR i IN 1..n LOOP
      r := lrow[i];
      lc := ${S}.cz_cands(replace(trim(coalesce(r->>4,'')),',','.'), upper(trim(coalesce(r->>5,''))), r->>3 IS NOT NULL, d, adu, dr, tn, ts, tu, skiplast, pa, pu, pct, vol);
      oc := '[]'::jsonb;
      FOR o IN SELECT * FROM jsonb_array_elements(orows[i]) LOOP
       oc := oc || jsonb_build_array(jsonb_build_object('nm',trim(o->>2),'c',${S}.cz_cands(replace(trim(coalesce(o->>4,'')),',','.'), upper(trim(coalesce(o->>5,''))), o->>3 IS NOT NULL, d, adu, dr, tn, ts, tu, skiplast, pa, pu, pct, vol)));
      END LOOP;
      cs := '[]'::jsonb; seen := '{}';
      FOR lvl IN 0..3 LOOP
       SELECT count(*) INTO nm_o FROM jsonb_array_elements(oc) e WHERE EXISTS(SELECT 1 FROM jsonb_array_elements(e->'c') x WHERE (x->>'lvl')::int=lvl);
       IF nm_o=1 AND (SELECT count(*) FROM jsonb_array_elements(oc) e WHERE jsonb_array_length(e->'c')>0)=1 THEN
        FOR o IN SELECT * FROM jsonb_array_elements(oc) LOOP
         FOR c IN SELECT * FROM jsonb_array_elements(o->'c') LOOP
          IF (c->>'lvl')::int=lvl AND NOT (c->>'k' = ANY(seen)) THEN seen := seen || (c->>'k'); cs := cs || (c || jsonb_build_object('basis','base','onm',o->>'nm')); END IF;
         END LOOP;
        END LOOP;
       END IF;
       FOR c IN SELECT * FROM jsonb_array_elements(lc) LOOP
        IF (c->>'lvl')::int=lvl AND NOT (c->>'k' = ANY(seen)) THEN seen := seen || (c->>'k'); cs := cs || (c || jsonb_build_object('basis','ingredient')); END IF;
       END LOOP;
      END LOOP;
      IF jsonb_array_length(cs)=0 THEN
       -- one active substance, labelled by release rate (per hour) or per dose while the composition gives a concentration: the composition cannot state
       -- such an amount, so the strength text alone is read; what the amount is expressed as stays "not stated"
       IF n=1 AND pu IS NOT NULL AND (pu='H' OR (pu='DÁV' AND na>=1)) AND nt-(CASE WHEN skiplast THEN 1 ELSE 0 END)=1 AND tn[1]>0 AND tu[1] IN ('MG','MCG','G','NG','U','IU') THEN
        RETURN jsonb_build_array(jsonb_build_object('k','text','amount',tn[1],'unit',CASE tu[1] WHEN 'MG' THEN 'mg' WHEN 'MCG' THEN 'mcg' WHEN 'G' THEN 'g' WHEN 'NG' THEN 'ng' WHEN 'IU' THEN 'IU' ELSE 'unit' END,
          'pa',pa,'pu',CASE pu WHEN 'H' THEN 'h' ELSE 'dose' END,'lvl',4,'basis','not stated','sq',(lrow[1]->>0)::int));
       END IF;
       RETURN NULL;
      END IF;
      lines := lines || cs;
     END LOOP;
     -- each substance must claim its own figure of the strength text
     res := array_fill(NULL::jsonb, ARRAY[n]); lft := ARRAY(SELECT generate_series(1,n));
     WHILE coalesce(array_length(lft,1),0)>0 LOOP
      prog := false;
      FOREACH i IN ARRAY lft LOOP
       SELECT coalesce(jsonb_agg(e ORDER BY ord),'[]'::jsonb) INTO opts FROM jsonb_array_elements(lines[i]) WITH ORDINALITY t(e,ord) WHERE coalesce((avail->>(e->>'k'))::int,0)>0;
       IF jsonb_array_length(opts)=0 THEN RETURN NULL; END IF;
       IF jsonb_array_length(opts)=1 THEN
        res[i] := opts->0; key := opts->0->>'k'; avail := jsonb_set(avail,ARRAY[key],to_jsonb((avail->>key)::int-1)); lft := array_remove(lft,i); prog := true;
       END IF;
      END LOOP;
      IF NOT prog THEN
       need := '{}'::jsonb;
       FOREACH i IN ARRAY lft LOOP
        SELECT e INTO pick FROM jsonb_array_elements(lines[i]) WITH ORDINALITY t(e,ord) WHERE coalesce((avail->>(e->>'k'))::int,0)>0 ORDER BY ord LIMIT 1;
        res[i] := pick; key := pick->>'k'; need := jsonb_set(need,ARRAY[key],to_jsonb(coalesce((need->>key)::int,0)+1));
       END LOOP;
       SELECT bool_and((avail->>t.key)::int>=t.value::int) INTO okk FROM jsonb_each_text(need) t;
       IF NOT okk THEN RETURN NULL; END IF;
       lft := '{}';
      END IF;
     END LOOP;
     FOR i IN 1..n LOOP outp := outp || jsonb_build_array(res[i] || jsonb_build_object('sq',(lrow[i]->>0)::int)); END LOOP;
     RETURN outp;
    END $f$`,
   `INSERT INTO ${I}(country,presentation_id,ordinal,substance_source,substance_code,basis_substance_source,amount,unit_source,per_amount,per_unit_source,amount_text,basis,basis_source,pairing)
    WITH rep AS (SELECT presentation_id AS pk, status->>'sila' AS sila_raw, replace(coalesce(status->>'sila',''),',','.') AS sila FROM ${P} WHERE country='CZ'),
    r AS (SELECT c.product_key AS pk, (c.raw_fields->>'SQ')::int AS sq, c.source_line AS sl, c.component_type_raw AS f, c.substance_code AS code,
        trim(coalesce(nullif(c.raw_fields->'names'->>'NAZEV_EN',''),c.substance_name)) AS nm, c.strength_raw AS a_raw, c.strength_reference_raw AS u_raw,
        CASE WHEN c.raw_fields ? 'AMNT_OD' THEN coalesce(c.raw_fields->>'AMNT_OD','') END AS od,
        replace(trim(coalesce(c.strength_raw,'')),',','.') AS a, upper(trim(coalesce(c.strength_reference_raw,''))) AS u, (c.raw_fields ? 'AMNT_OD') AS ranged
        FROM ${C}.composition c JOIN rep ON rep.pk=c.product_key WHERE c.snapshot_id=${SNZ} AND c.raw_fields->>'SQ' ~ '^[0-9]+$'),
    k AS (SELECT pk, jsonb_agg(jsonb_build_array(sq::text,f,nm,od,a_raw,u_raw) ORDER BY sq, sl) AS comp FROM r GROUP BY 1),
    vol AS (SELECT m.presentation_id AS pk, CASE WHEN bool_and(x.n=1) AND count(DISTINCT x.v)=1 THEN min(x.v) END AS v
        FROM ${S}.cz_code_${b} m JOIN ${C}.pack pk2 ON pk2.snapshot_id=${SNZ} AND pk2.pack_key=m.code
        CROSS JOIN LATERAL (SELECT count(*) AS n, min(replace(mm[1],',','.')::numeric) AS v FROM regexp_matches(coalesce(pk2.label,''),'X *([0-9]+(?:,[0-9]+)?) *ML(?![A-Za-z0-9_])','g') mm) x GROUP BY 1),
    rd AS (SELECT rep.pk, ${S}.cz_read2(k.comp, rep.sila_raw, vol.v) AS j FROM rep JOIN k USING(pk) LEFT JOIN vol USING(pk)),
    x AS (SELECT rd.pk, (e->>'sq')::int AS sq, e FROM rd CROSS JOIN LATERAL jsonb_array_elements(rd.j) e WHERE rd.j IS NOT NULL),
    w AS (SELECT r.*, max(sq) FILTER (WHERE f='L') OVER (PARTITION BY pk ORDER BY sq) AS lsq FROM r),
    o AS (SELECT pk, lsq, count(*) AS n, string_agg(concat_ws(' ',nullif(a,''),nullif(u,''),nm),'; ' ORDER BY sq) AS txt FROM w WHERE f='O' AND lsq IS NOT NULL GROUP BY 1,2),
    ad AS (SELECT pk, count(*) AS n, min(a) AS a, min(u) AS u FROM r WHERE f='A' AND a ~ '^[0-9]*[.]?[0-9]+$' AND u IN ('ML','L','G','KG') GROUP BY 1),
    l AS (SELECT w.pk, w.sq, w.nm, w.code, w.a, w.u, o.n AS on_, o.txt AS otxt, ad.n AS an, ad.a AS ada, ad.u AS adu, rep.sila, x.e
        FROM w JOIN rep USING(pk) LEFT JOIN o ON o.pk=w.pk AND o.lsq=w.sq LEFT JOIN ad ON ad.pk=w.pk LEFT JOIN x ON x.pk=w.pk AND x.sq=w.sq WHERE w.f='L' AND w.nm<>'')
    SELECT 'CZ', pk, row_number() OVER (PARTITION BY pk ORDER BY sq), nm, code, CASE WHEN e->>'basis'='base' THEN e->>'onm' END,
     (e->>'amount')::numeric, e->>'unit', (e->>'pa')::numeric, e->>'pu',
     nullif(concat_ws(' ',nullif(a,''),nullif(u,''),CASE WHEN on_>=1 THEN '(= '||otxt||')' END,CASE WHEN an>=1 THEN 'ad '||concat_ws(' ',nullif(ada,''),nullif(adu,'')) END,'| strength text: '||nullif(sila,'')),''),
     CASE WHEN e IS NULL THEN 'not stated' ELSE e->>'basis' END,
     CASE WHEN e IS NULL THEN NULL WHEN (e->>'lvl')::int=4 THEN 'SÚKL: the strength text of the product alone (a release rate or an amount per dose, which the composition does not give)' ELSE
       CASE WHEN e->>'basis'='base' THEN 'SÚKL lists '||(e->>'onm')||' as corresponding to this substance, and the strength text of the product states that amount' ELSE 'SÚKL: the strength text of the product states the amount of the substance as listed' END
       || CASE (e->>'lvl')::int WHEN 1 THEN ' (after converting the unit prefix, or with the solvent supplied in the pack)' WHEN 2 THEN ' (the strength text gives the listed amount rounded)' WHEN 3 THEN ' (the strength text gives the content of the whole container; the volume is taken from the pack description)' ELSE '' END END, 'stated'
    FROM l`,
   `UPDATE ${P} p SET readiness=CASE
      WHEN coalesce(q.status->>'reg','') NOT IN ('R','B') THEN 'status in the source: '||coalesce(q.status->>'status_raw','not stated')
      WHEN q.category='homeopathic' THEN 'homeopathic: the source gives a dilution, not an amount'
      WHEN a.pk IS NULL THEN 'no ingredient data in the source'
      WHEN a.unread>0 THEN 'strength not readable: the composition and the strength text of the product do not state the same amount in a plain way'
      WHEN jsonb_array_length(q.forms)=0 THEN 'no form in the source'
      ELSE 'ready' END
    FROM ${P} q LEFT JOIN (SELECT presentation_id AS pk, count(*) FILTER (WHERE amount IS NULL) AS unread FROM ${I} WHERE country='CZ' GROUP BY 1) a ON a.pk=q.presentation_id
    WHERE p.country='CZ' AND q.country='CZ' AND q.presentation_id=p.presentation_id`,
  ],
  // Czechia 4 (after the vocabulary mapping of the dispensing classes). One row per SÚKL code of the presentation, each with its own legal
  // status from its own dispensing class.
  cz_packs:[
   `CREATE TABLE IF NOT EXISTS ${S}.gpack_${b}(country text NOT NULL, presentation_id text NOT NULL, pack_id text NOT NULL, description text, status_source text, legal_std text NOT NULL, legal_source text NOT NULL, PRIMARY KEY(country,presentation_id,pack_id))`,
   `DELETE FROM ${S}.gpack_${b} WHERE country='CZ'`,
   `INSERT INTO ${S}.gpack_${b}(country,presentation_id,pack_id,description,status_source,legal_std,legal_source)
    SELECT 'CZ', m.presentation_id, q.product_key, k.label, concat_ws('; ',q.authorisation_state_raw,q.marketing_state_raw),
     coalesce(v.std->>'legal','not stated'), coalesce((q.supply_conditions->>'VYDEJ')||': '||(q.supply_conditions->>'name'),'not stated')
    FROM ${S}.cz_code_${b} m JOIN ${C}.product q ON q.snapshot_id=${SNZ} AND q.product_key=m.code
    LEFT JOIN ${C}.pack k ON k.snapshot_id=q.snapshot_id AND k.pack_key=q.product_key
    LEFT JOIN ${S}.vocabulary v ON v.kind='legal' AND v.source_system='CZ-SUKL' AND v.source_term=(q.supply_conditions->>'VYDEJ')||': '||(q.supply_conditions->>'name') AND (v.state LIKE 'confirmed%' OR v.state='reviewed')`,
  ],
  // Austria 1. Pin the newest verified copy of the BASG register export (Medikamente Info Austria, human medicines).
  at_pin:[
   `UPDATE ${S}.build_log SET sources=sources||jsonb_build_object('at',(SELECT to_jsonb(x) FROM (SELECT snapshot_id,dataset,retrieved_at,import_verified FROM ${C}.source_snapshot WHERE market_code='AT' AND snapshot_id LIKE 'at-basg-%' AND import_verified ORDER BY retrieved_at DESC LIMIT 1) x))
    WHERE build_id='${b}' AND sources->'at' IS NULL AND EXISTS(SELECT 1 FROM ${C}.source_snapshot WHERE market_code='AT' AND snapshot_id LIKE 'at-basg-%' AND import_verified)`,
  ],
  // Austria 2. One presentation per authorisation number. The register gives no packs and no route; the form is the register's own term.
  // Marketing: the register only flags products whose holder has reported that placing on the market has stopped; nothing else is said.
  at_presentations:[
   `DELETE FROM ${P} WHERE country='AT'`,
   `INSERT INTO ${P}(country,presentation_id,group_id,name,company,company_role,forms,routes,category,status,documents,substance_text,strength_text,source_snapshot,source_date,source_retrieved,source_hash,catalogue_ref)
    SELECT 'AT', p.product_key, NULL, coalesce(nullif(trim(p.raw_fields->>'Name'),''),nullif(trim(p.name),''),'not stated'), nullif(trim(p.raw_fields->>'Inhaber:in'),''), 'authorisation holder',
     CASE WHEN coalesce(trim(p.raw_fields->>'Darreichungsform'),'')<>'' THEN jsonb_build_array(jsonb_build_object('code',trim(p.raw_fields->>'Darreichungsform'),'text',trim(p.raw_fields->>'Darreichungsform'))) ELSE '[]'::jsonb END,
     '[]'::jsonb,
     CASE WHEN p.raw_fields->>'Arzneimittelkategorie'='Homöopathika' THEN 'homeopathic' ELSE 'medicine' END,
     jsonb_build_object('status_raw','listed in the register','marketing_state_raw',CASE WHEN p.raw_fields->>'Einstellung des In-Verkehr-Bringens gemeldet'='Ja' THEN 'Einstellung des In-Verkehr-Bringens gemeldet: Ja' ELSE 'not stated' END,
       'category_raw',p.raw_fields->>'Arzneimittelkategorie','legal',nullif(concat_ws(' | ',nullif(trim(p.raw_fields->>'Rezeptpflichtstatus'),''),nullif(trim(p.raw_fields->>'Abgabestatus'),'')),''),
       'staerke',p.raw_fields->>'Stärke','einheit',p.raw_fields->>'Einheit Stärke','atc',p.raw_fields->>'ATC Code','registration_number',p.raw_fields->>'Zulassungsnummer',
       'narcotic',p.raw_fields->>'relevant gemäß Suchtgift VO','psychotropic',p.raw_fields->>'relevant gemäß Psychotropen VO'),
     coalesce((SELECT jsonb_agg(jsonb_build_object('type',d.t,'url',d.u,'language','de','state','unverified pointer') ORDER BY d.n)
        FROM (VALUES (1,'leaflet',trim(p.raw_fields->>'Gebrauchsinformation')),(2,'SmPC',trim(p.raw_fields->>'Fachinformation'))) d(n,t,u) WHERE d.u ~ '^https://medikamente[.]basg[.]gv[.]at/[^ ]+$'),'[]'::jsonb),
     nullif(trim(p.raw_fields->>'Wirkstoff(e)'),''), nullif(trim(concat_ws(' ',nullif(trim(p.raw_fields->>'Stärke'),''),nullif(trim(p.raw_fields->>'Einheit Stärke'),''))),''),
     p.snapshot_id, s.source_effective_date, s.retrieved_at::date, coalesce(p.provenance->>'source_csv_sha256','missing'),
     jsonb_build_object('table','${C}.product','snapshot_id',p.snapshot_id,'product_key',p.product_key,'source_row',p.provenance->'source_row')
    FROM ${C}.product p JOIN ${C}.source_snapshot s USING(snapshot_id) WHERE p.snapshot_id=${SNA}`,
  ],
  // Austria 3. Ingredient lines. The register gives the substances as one text joined with commas, a strength and a unit. Rules (8 Dec 2026):
  //  - The text is separated at commas outside brackets, but only when every name is also listed on its own as the whole substance text of
  //    another product, or when the strength gives exactly one amount per name. Otherwise the list is left whole and the product is not read.
  //  - An amount is used only when the product's own name states the same figure with the same unit (the unit column has errors: a
  //    3,5 mg product listed with "mEq/ml"). A figure such as "10.000" (ten thousand, or ten) is left unread.
  //  - Where the strength field is empty and the product has one substance and its name states exactly one amount, that amount is read
  //    from the name (owner, 9 Dec 2026).
  //  - Where a product has several substances the register does not say which amount belongs to which, so the amounts are kept as a set
  //    and the pairing is "not stated", as for Italy.
  at_ingredients:[
   `DELETE FROM ${I} WHERE country='AT'`,
   `CREATE OR REPLACE FUNCTION ${S}.at_num(s_in text) RETURNS numeric[] LANGUAGE plpgsql IMMUTABLE AS $f$
    DECLARE s text := trim(s_in);
    BEGIN
     IF s ~ '^[0-9]+$' THEN RETURN ARRAY[s::numeric,0]; END IF;
     IF s ~ '^[0-9]+,[0-9]+$' THEN RETURN ARRAY[replace(s,',','.')::numeric,0]; END IF;
     IF s ~ '^0[.][0-9]+$' THEN RETURN ARRAY[s::numeric,0]; END IF;
     IF s ~ '^[0-9]{1,3}( [0-9]{3})+(,[0-9]+)?$' THEN RETURN ARRAY[replace(replace(s,' ',''),',','.')::numeric,0]; END IF;
     IF s ~ '^[0-9]{1,3}([.][0-9]{3})+$' THEN RETURN ARRAY[replace(s,'.','')::numeric, CASE WHEN length(s)-length(replace(s,'.',''))=1 THEN 1 ELSE 0 END]; END IF;
     IF s ~ '^[0-9]{1,3}([.][0-9]{3})+,[0-9]+$' THEN RETURN ARRAY[replace(replace(s,'.',''),',','.')::numeric,0]; END IF;
     IF s ~ '^[0-9]+[.][0-9]+$' THEN RETURN ARRAY[s::numeric,0]; END IF;
     RETURN NULL;
    END $f$`,
   `CREATE OR REPLACE FUNCTION ${S}.at_unit(u_in text) RETURNS text[] LANGUAGE sql IMMUTABLE AS $f$
    SELECT CASE regexp_replace(lower(trim(u_in)),'\\s+',' ','g')
     WHEN 'mg' THEN ARRAY['mg','1'] WHEN 'g' THEN ARRAY['g','1'] WHEN 'µg' THEN ARRAY['mcg','1'] WHEN 'mikrogramm' THEN ARRAY['mcg','1'] WHEN 'mcg' THEN ARRAY['mcg','1'] WHEN 'microgram(s)' THEN ARRAY['mcg','1']
     WHEN 'ng' THEN ARRAY['ng','1'] WHEN 'nanogramm' THEN ARRAY['ng','1']
     WHEN 'ie' THEN ARRAY['IU','1'] WHEN 'i.e.' THEN ARRAY['IU','1'] WHEN 'iu' THEN ARRAY['IU','1'] WHEN 'i.u.' THEN ARRAY['IU','1']
     WHEN 'e' THEN ARRAY['unit','1'] WHEN 'e.' THEN ARRAY['unit','1'] WHEN 'u' THEN ARRAY['unit','1'] WHEN 'einheiten' THEN ARRAY['unit','1']
     WHEN 'mie' THEN ARRAY['IU','1000000'] WHEN 'mio. ie' THEN ARRAY['IU','1000000'] WHEN 'mio. i.e.' THEN ARRAY['IU','1000000'] WHEN 'mio.e.' THEN ARRAY['unit','1000000'] WHEN 'mio. e.' THEN ARRAY['unit','1000000']
     WHEN 'kie' THEN ARRAY['IU','1000']
     WHEN '%' THEN ARRAY['%','1'] WHEN 'mmol' THEN ARRAY['mmol','1'] WHEN 'ml' THEN ARRAY['ml','1'] WHEN 'mbq' THEN ARRAY['MBq','1'] WHEN 'gbq' THEN ARRAY['GBq','1'] END $f$`,
   `CREATE OR REPLACE FUNCTION ${S}.at_den(u_in text) RETURNS text LANGUAGE sql IMMUTABLE AS $f$
    SELECT CASE lower(trim(u_in)) WHEN 'ml' THEN 'ml' WHEN 'l' THEN 'l' WHEN 'g' THEN 'g' WHEN 'kg' THEN 'kg' WHEN 'h' THEN 'h' WHEN 'stunde' THEN 'h' WHEN 'stunden' THEN 'h'
     WHEN 'dose' THEN 'dose' WHEN 'dosis' THEN 'dose' WHEN 'sprühstoß' THEN 'dose' WHEN 'hub' THEN 'dose' WHEN 'actuation' THEN 'dose' WHEN 'einzeldosis' THEN 'dose' END $f$`,
   `CREATE OR REPLACE FUNCTION ${S}.at_toks(t_in text) RETURNS jsonb LANGUAGE plpgsql IMMUTABLE AS $f$
    DECLARE t text := replace(coalesce(t_in,''),chr(160),' '); m text[]; u text[]; pa numeric; pu text; part text; v numeric[]; out jsonb := '[]'::jsonb; grp jsonb; okk boolean;
     nr constant text := '(?:[0-9]{1,3}(?:[. ][0-9]{3})+(?:,[0-9]+)?|[0-9]+(?:[.,][0-9]+)?)';
     uw constant text := '(?:Mio[.] ?I[.]E[.]|Mio[.] ?IE|Mio[.] ?E[.]|I[.]E[.]|I[.]U[.]|IE|IU|MIE|KIE|Mikrogramm|Nanogramm|microgram[(]s[)]|µg|mcg|mg|ng|g|ml|mmol|MBq|GBq|Einheiten|E[.]|E|U|%)';
     dw constant text := '(?:ml|l|g|kg|h|Stunden|Stunde|Dosis|Dose|Sprühstoß|Hub|Einzeldosis|actuation)';
     wc constant text := '[0-9A-Za-zÄÖÜäöüßµ]';
    BEGIN
     FOR m IN SELECT regexp_matches(t, '(?<![0-9A-Za-zÄÖÜäöüßµ,.])('||nr||'(?:\\s*/\\s*'||nr||')*)\\s*('||uw||')(?!'||wc||')(?:\\s*(?:/|pro)\\s*('||nr||')?\\s*('||dw||')(?!'||wc||'))?', 'gi') LOOP
      u := ${S}.at_unit(m[2]);
      IF u IS NULL THEN CONTINUE; END IF;
      pa := NULL; pu := NULL;
      IF m[4] IS NOT NULL THEN
       pu := ${S}.at_den(m[4]);
       IF m[3] IS NOT NULL THEN v := ${S}.at_num(m[3]); IF v IS NULL THEN CONTINUE; END IF; pa := v[1]; ELSE pa := 1; END IF;
      END IF;
      FOREACH part IN ARRAY regexp_split_to_array(m[1],'\\s*/\\s*') LOOP
       v := ${S}.at_num(part);
       EXIT WHEN v IS NULL;
       out := out || jsonb_build_array(jsonb_build_array(v[1]*u[2]::numeric, u[1], pa, pu, v[2]));
      END LOOP;
     END LOOP;
     RETURN out;
    END $f$`,
   `CREATE OR REPLACE FUNCTION ${S}.at_pieces(s text) RETURNS text[] LANGUAGE plpgsql IMMUTABLE AS $f$
    DECLARE out text[] := '{}'; cur text := ''; depth int := 0; i int := 1; ch text; n int := length(coalesce(s,''));
    BEGIN
     WHILE i<=n LOOP
      ch := substr(s,i,1);
      IF ch IN ('(','[') THEN depth := depth+1; ELSIF ch IN (')',']') THEN depth := greatest(0,depth-1); END IF;
      IF depth=0 AND substr(s,i,2)=', ' THEN
       IF trim(cur)<>'' THEN out := out || trim(cur); END IF; cur := ''; i := i+2; CONTINUE;
      END IF;
      cur := cur || ch; i := i+1;
     END LOOP;
     IF trim(cur)<>'' THEN out := out || trim(cur); END IF;
     RETURN out;
    END $f$`,
   `CREATE OR REPLACE FUNCTION ${S}.at_agree(x jsonb, y jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE AS $f$
    SELECT a.ux=a.uy AND abs(a.vx-a.vy)<=0.000000001*greatest(1,abs(a.vy))
       AND ((x->>3) IS NULL)=((y->>3) IS NULL) AND ((x->>3) IS NULL OR ((x->>3)=(y->>3) AND abs((x->>2)::numeric-(y->>2)::numeric)<=0.000000001*greatest(1,abs((y->>2)::numeric))))
    FROM (SELECT CASE WHEN x->>1 IN ('g','mg','mcg','ng') THEN 'mg' ELSE x->>1 END AS ux, CASE WHEN y->>1 IN ('g','mg','mcg','ng') THEN 'mg' ELSE y->>1 END AS uy,
       (x->>0)::numeric * CASE x->>1 WHEN 'g' THEN 1000 WHEN 'mcg' THEN 0.001 WHEN 'ng' THEN 0.000001 ELSE 1 END AS vx,
       (y->>0)::numeric * CASE y->>1 WHEN 'g' THEN 1000 WHEN 'mcg' THEN 0.001 WHEN 'ng' THEN 0.000001 ELSE 1 END AS vy) a $f$`,
   `CREATE OR REPLACE FUNCTION ${S}.at_read(name text, st_in text, eu_in text, np int, allknown boolean, homeo boolean) RETURNS jsonb LANGUAGE plpgsql IMMUTABLE AS $f$
    DECLARE st text := trim(coalesce(st_in,'')); eu text := trim(coalesce(eu_in,'')); cands jsonb := '[]'::jsonb; v numeric[]; u text[]; pe_u text[]; pe_pa numeric; pe_pu text; has_pe boolean := false;
     parts text[]; vals jsonb := '[]'::jsonb; p text; us text[]; allu boolean; c jsonb; lst jsonb; i int; n int; sep boolean := true; ts jsonb; nt jsonb; fit jsonb := '[]'::jsonb; ok jsonb := '[]'::jsonb;
     k0 text; k text; good boolean; m text[]; right_ text; nstr boolean;
    BEGIN
     nstr := (st='' OR st='-');
     IF NOT nstr THEN
      -- the unit column as "unit" or "unit / [number] quantity"
      IF eu<>'' AND length(eu)-length(replace(eu,'/',''))<=1 THEN
       IF position('/' IN eu)=0 THEN pe_u := ${S}.at_unit(eu); has_pe := pe_u IS NOT NULL;
       ELSE
        pe_u := ${S}.at_unit(split_part(eu,'/',1)); right_ := trim(split_part(eu,'/',2)); m := regexp_match(right_,'^([0-9]+)?\\s*(.+)$');
        IF pe_u IS NOT NULL AND m IS NOT NULL AND ${S}.at_den(m[2]) IS NOT NULL THEN has_pe := true; pe_pa := coalesce(m[1]::numeric,1); pe_pu := ${S}.at_den(m[2]); END IF;
       END IF;
      END IF;
      v := ${S}.at_num(st);
      IF v IS NOT NULL THEN
       IF has_pe THEN cands := jsonb_build_array(jsonb_build_array(jsonb_build_array(v[1]*pe_u[2]::numeric, pe_u[1], pe_pa, pe_pu, v[2]))); END IF;
      ELSE
       ts := ${S}.at_toks(st);
       IF jsonb_array_length(ts)>0 THEN cands := cands || jsonb_build_array(ts); END IF;
       parts := regexp_split_to_array(st,'\\s*[/+]\\s*'); good := array_length(parts,1)>=2 AND eu<>'';
       IF good THEN
        FOREACH p IN ARRAY parts LOOP v := ${S}.at_num(p); IF v IS NULL THEN good := false; EXIT; END IF; vals := vals || jsonb_build_array(jsonb_build_array(v[1],v[2])); END LOOP;
       END IF;
       IF good THEN
        us := string_to_array(eu,'/'); allu := true;
        FOREACH p IN ARRAY us LOOP IF ${S}.at_unit(p) IS NULL THEN allu := false; END IF; END LOOP;
        IF allu AND array_length(us,1)=jsonb_array_length(vals) THEN
         lst := '[]'::jsonb;
         FOR i IN 1..array_length(us,1) LOOP u := ${S}.at_unit(us[i]); lst := lst || jsonb_build_array(jsonb_build_array((vals->(i-1)->>0)::numeric*u[2]::numeric, u[1], NULL, NULL, (vals->(i-1)->>1)::numeric)); END LOOP;
         cands := cands || jsonb_build_array(lst);
        END IF;
        IF array_length(us,1)=1 AND allu THEN
         u := ${S}.at_unit(us[1]); lst := '[]'::jsonb;
         FOR i IN 0..jsonb_array_length(vals)-1 LOOP lst := lst || jsonb_build_array(jsonb_build_array((vals->i->>0)::numeric*u[2]::numeric, u[1], NULL, NULL, (vals->i->>1)::numeric)); END LOOP;
         cands := cands || jsonb_build_array(lst);
        END IF;
        IF has_pe AND pe_pu IS NOT NULL THEN
         lst := '[]'::jsonb;
         FOR i IN 0..jsonb_array_length(vals)-1 LOOP lst := lst || jsonb_build_array(jsonb_build_array((vals->i->>0)::numeric*pe_u[2]::numeric, pe_u[1], pe_pa, pe_pu, (vals->i->>1)::numeric)); END LOOP;
         cands := cands || jsonb_build_array(lst);
        END IF;
       END IF;
      END IF;
     END IF;
     -- how many substances: the comma-separated names, when each is known on its own or the strength gives one amount per name
     IF np<=1 OR allknown THEN n := np;
     ELSIF EXISTS(SELECT 1 FROM jsonb_array_elements(cands) e WHERE jsonb_array_length(e)=np) THEN n := np;
     ELSE n := 1; sep := false; END IF;
     IF homeo THEN RETURN jsonb_build_object('r','homeopathic: the register gives no amount','sep',sep); END IF;
     IF np=0 THEN RETURN jsonb_build_object('r','no substance in the register','sep',sep); END IF;
     IF nstr THEN
      -- owner, 9 Dec 2026: one substance and exactly one amount in the product's own name: that amount is the substance's
      nt := ${S}.at_toks(name);
      IF sep AND n=1 AND jsonb_array_length(nt)=1 AND (nt->0->>4)::numeric=0 THEN
       RETURN jsonb_build_object('r','ready','sep',sep,'src','name','a',jsonb_build_array(jsonb_build_object('amount',(nt->0->>0)::numeric,'unit',nt->0->>1,'per_amount',(nt->0->>2)::numeric,'per_unit',nt->0->>3)));
      END IF;
      RETURN jsonb_build_object('r','no strength in the register','sep',sep);
     END IF;
     IF NOT sep THEN RETURN jsonb_build_object('r','substances could not be separated: the register joins them with commas','sep',sep); END IF;
     IF jsonb_array_length(cands)=0 THEN RETURN jsonb_build_object('r','strength not readable','sep',sep); END IF;
     SELECT coalesce(jsonb_agg(e ORDER BY ord),'[]'::jsonb) INTO fit FROM jsonb_array_elements(cands) WITH ORDINALITY t(e,ord) WHERE jsonb_array_length(e)=n;
     IF jsonb_array_length(fit)=0 THEN RETURN jsonb_build_object('r','number of amounts differs from number of substances','sep',sep); END IF;
     nt := ${S}.at_toks(name);
     SELECT coalesce(jsonb_agg(e ORDER BY ord),'[]'::jsonb) INTO ok FROM jsonb_array_elements(fit) WITH ORDINALITY t(e,ord)
      WHERE NOT EXISTS(SELECT 1 FROM jsonb_array_elements(e) x WHERE NOT EXISTS(SELECT 1 FROM jsonb_array_elements(nt) y WHERE ${S}.at_agree(x,y)));
     IF jsonb_array_length(ok)=0 THEN RETURN jsonb_build_object('r','strength not confirmed by the product name','sep',sep); END IF;
     FOR i IN 0..jsonb_array_length(ok)-1 LOOP
      SELECT string_agg(concat_ws('|',round((x->>0)::numeric,9)::float8::text,x->>1,coalesce((x->>2)::numeric,0)::float8::text,coalesce(x->>3,'')),';' ORDER BY round((x->>0)::numeric,9), x->>1, coalesce((x->>2)::numeric,0), coalesce(x->>3,'')) INTO k FROM jsonb_array_elements(ok->i) x;
      IF i=0 THEN k0 := k; ELSIF k<>k0 THEN RETURN jsonb_build_object('r','strength can be read in more than one way','sep',sep); END IF;
     END LOOP;
     c := ok->0;
     IF EXISTS(SELECT 1 FROM jsonb_array_elements(c) x WHERE (x->>4)::numeric=1) THEN RETURN jsonb_build_object('r','a figure can be read two ways (thousands or decimal)','sep',sep); END IF;
     RETURN jsonb_build_object('r',CASE WHEN n=1 THEN 'ready' ELSE 'ready (pairing of amounts to substances not stated)' END,'sep',sep,
       'a',(SELECT jsonb_agg(jsonb_build_object('amount',(x->>0)::numeric,'unit',x->>1,'per_amount',(x->>2)::numeric,'per_unit',x->>3) ORDER BY ord) FROM jsonb_array_elements(c) WITH ORDINALITY t(x,ord)));
    END $f$`,
   `DROP TABLE IF EXISTS ${S}.at_read_${b}`,
   `CREATE TABLE ${S}.at_read_${b} AS
    WITH k AS (SELECT DISTINCT substance_text AS s FROM ${P} WHERE country='AT' AND substance_text IS NOT NULL AND cardinality(${S}.at_pieces(substance_text))=1),
    x AS (SELECT p.presentation_id, p.substance_text, ${S}.at_pieces(p.substance_text) AS pc FROM ${P} p WHERE p.country='AT')
    SELECT x.presentation_id, x.pc, ${S}.at_read(q.name, q.status->>'staerke', q.status->>'einheit', cardinality(x.pc),
        coalesce((SELECT bool_and(pp IN (SELECT s FROM k)) FROM unnest(x.pc) pp),true), q.category='homeopathic') AS j
    FROM x JOIN ${P} q ON q.country='AT' AND q.presentation_id=x.presentation_id`,
   `CREATE UNIQUE INDEX ON ${S}.at_read_${b}(presentation_id)`,
   `INSERT INTO ${I}(country,presentation_id,ordinal,substance_source,amount,unit_source,per_amount,per_unit_source,amount_text,basis,basis_source,pairing)
    SELECT 'AT', r.presentation_id, s.ord, s.nm,
     CASE WHEN r.j->>'r'='ready' THEN (r.j->'a'->0->>'amount')::numeric END, CASE WHEN r.j->>'r'='ready' THEN r.j->'a'->0->>'unit' END,
     CASE WHEN r.j->>'r'='ready' THEN (r.j->'a'->0->>'per_amount')::numeric END, CASE WHEN r.j->>'r'='ready' THEN r.j->'a'->0->>'per_unit' END,
     coalesce(p.strength_text, CASE WHEN r.j->>'src'='name' THEN 'from the product name: '||p.name END), 'not stated',
     CASE WHEN r.j->>'src'='name' THEN 'BASG register: the strength field is empty; the amount is the one figure with a unit that the product''s authorised name states' END, CASE WHEN s.n=1 THEN 'stated' ELSE 'not stated' END
    FROM ${S}.at_read_${b} r JOIN ${P} p ON p.country='AT' AND p.presentation_id=r.presentation_id
    CROSS JOIN LATERAL (SELECT t.nm, t.ord, count(*) OVER () AS n FROM unnest(CASE WHEN (r.j->>'sep')::boolean THEN r.pc ELSE ARRAY[p.substance_text] END) WITH ORDINALITY t(nm,ord)) s
    WHERE p.substance_text IS NOT NULL`,
   `UPDATE ${P} p SET readiness=r.j->>'r', amount_set=CASE WHEN r.j->>'r' LIKE 'ready (pairing%' THEN r.j->'a' END
    FROM ${S}.at_read_${b} r WHERE p.country='AT' AND p.presentation_id=r.presentation_id`,
   `DROP TABLE ${S}.at_read_${b}`,
  ],
  // Austria 4. The register has no packs. One entry per authorisation carries the legal status, as the register lists it
  // (prescription status and where the product may be supplied).
  at_packs:[
   `CREATE TABLE IF NOT EXISTS ${S}.gpack_${b}(country text NOT NULL, presentation_id text NOT NULL, pack_id text NOT NULL, description text, status_source text, legal_std text NOT NULL, legal_source text NOT NULL, PRIMARY KEY(country,presentation_id,pack_id))`,
   `DELETE FROM ${S}.gpack_${b} WHERE country='AT'`,
   `INSERT INTO ${S}.gpack_${b}(country,presentation_id,pack_id,description,status_source,legal_std,legal_source)
    SELECT 'AT', p.presentation_id, p.presentation_id, 'the register lists no pack sizes', p.status->>'marketing_state_raw', coalesce(v.std->>'legal','not stated'), coalesce(p.status->>'legal','not stated')
    FROM ${P} p LEFT JOIN ${S}.vocabulary v ON v.kind='legal' AND v.source_system='AT-BASG' AND v.source_term=p.status->>'legal' AND (v.state LIKE 'confirmed%' OR v.state='reviewed')
    WHERE p.country='AT'`,
  ],
  // Denmark 1. Pin the newest verified copy of the Danish Medicines Agency's list of authorised medicines (human medicines).
  dk_pin:[
   `UPDATE ${S}.build_log SET sources=sources||jsonb_build_object('dk',(SELECT to_jsonb(x) FROM (SELECT snapshot_id,dataset,retrieved_at,import_verified FROM ${C}.source_snapshot WHERE market_code='DK' AND snapshot_id LIKE 'dk-dkma-%' AND import_verified ORDER BY retrieved_at DESC LIMIT 1) x))
    WHERE build_id='${b}' AND sources->'dk' IS NULL AND EXISTS(SELECT 1 FROM ${C}.source_snapshot WHERE market_code='DK' AND snapshot_id LIKE 'dk-dkma-%' AND import_verified)`,
   // The packs on sale and their dispensing group: the newest verified copy read from the Agency's public price site (medicinpriser.dk).
   `UPDATE ${S}.build_log SET sources=sources||jsonb_build_object('dkmp',(SELECT to_jsonb(x) FROM (SELECT snapshot_id,dataset,retrieved_at,import_verified FROM ${C}.source_snapshot WHERE market_code='DK' AND snapshot_id LIKE 'dk-medicinpriser-%' AND import_verified ORDER BY retrieved_at DESC LIMIT 1) x))
    WHERE build_id='${b}' AND sources->'dkmp' IS NULL AND EXISTS(SELECT 1 FROM ${C}.source_snapshot WHERE market_code='DK' AND snapshot_id LIKE 'dk-medicinpriser-%' AND import_verified)`,
  ],
  // Denmark 2. One presentation per Drugid. The list gives no route, no leaflet address and no dispensing group; the form is the list's own term.
  // Marketing: the list only says whether the medicine is in the current price list (Medicinpriser); it is passed on as listed.
  // Dispensing group: known only for the packs on the Agency's list of over-the-counter medicines sold outside pharmacies.
  dk_presentations:[
   `DELETE FROM ${P} WHERE country='DK'`,
   `INSERT INTO ${P}(country,presentation_id,group_id,name,company,company_role,forms,routes,category,status,documents,substance_text,strength_text,source_snapshot,source_date,source_retrieved,source_hash,catalogue_ref)
    SELECT 'DK', p.product_key, NULL, coalesce(nullif(trim(p.raw_fields->>'Navn'),''),nullif(trim(p.name),''),'not stated'), nullif(trim(p.raw_fields->>'MftIndehaver'),''), 'authorisation holder',
     CASE WHEN coalesce(trim(p.raw_fields->>'Lægemiddelform'),'')<>'' THEN jsonb_build_array(jsonb_build_object('code',trim(p.raw_fields->>'Lægemiddelform'),'text',trim(p.raw_fields->>'Lægemiddelform'))) ELSE '[]'::jsonb END,
     '[]'::jsonb, 'medicine',
     jsonb_build_object('status_raw','listed in the list of authorised medicines','marketing_state_raw','Er i Medicinpriser: '||coalesce(nullif(trim(p.raw_fields->>'Er i Medicinpriser'),''),'not stated'),
       'styrke',p.raw_fields->>'Styrketekst','atc',p.raw_fields->>'ATC-kode','procedure',p.raw_fields->>'Godkendt procedure','registered',p.raw_fields->>'Registreringsdato',
       'legal_terms',coalesce((SELECT jsonb_agg('Udleveringsgruppe '||g ORDER BY g) FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(p.supply_conditions->'Udleveringsgruppe')='array' THEN p.supply_conditions->'Udleveringsgruppe' ELSE '[]'::jsonb END) g),'[]'::jsonb)),
     '[]'::jsonb,
     nullif(trim(p.raw_fields->>'AktiveSubstanser'),''), nullif(trim(p.raw_fields->>'Styrketekst'),''),
     p.snapshot_id, s.source_effective_date, s.retrieved_at::date, coalesce(p.provenance->>'source_workbook_sha256','missing'),
     jsonb_build_object('table','${C}.product','snapshot_id',p.snapshot_id,'product_key',p.product_key,'source_row',p.provenance->'source_row')
    FROM ${C}.product p JOIN ${C}.source_snapshot s USING(snapshot_id) WHERE p.snapshot_id=${SND}`,
  ],
  // Denmark 3. Ingredient lines. The list gives the substances as one text joined with commas (cut at 255 characters) and one strength text
  // that carries its own units ("80+12,5 mg", "20 mg/ml+5 mikrogram/ml"). Rules (9 Dec 2026), the same as for Austria where they apply:
  //  - The substance text is separated at commas outside brackets, but only when every name is also listed on its own as the whole substance
  //    text of another product, or when the strength gives exactly one amount per name. A text cut at 255 characters is never separated.
  //  - The strength text is read only when all of it is understood: amounts joined with "+" (or with "/" where what follows is not a
  //    quantity an amount refers to), each with a known unit, or taking the unit of the last amount ("80+12,5 mg").
  //  - A figure such as "10.000" (ten thousand, or ten) is left unread.
  //  - Where a product has several substances the list does not say which amount belongs to which (the names are in alphabetical order),
  //    so the amounts are kept as a set and the pairing is "not stated", as for Italy and Austria.
  dk_ingredients:[
   `DELETE FROM ${I} WHERE country='DK'`,
   `CREATE OR REPLACE FUNCTION ${S}.dk_unit(u_in text) RETURNS text[] LANGUAGE sql IMMUTABLE AS $f$
     SELECT CASE regexp_replace(lower(trim(u_in)),'\\s+',' ','g')
      WHEN 'mg' THEN ARRAY['mg','1'] WHEN 'g' THEN ARRAY['g','1']
      WHEN 'mikrogram' THEN ARRAY['mcg','1'] WHEN 'mikrog' THEN ARRAY['mcg','1'] WHEN 'mikrog.' THEN ARRAY['mcg','1'] WHEN 'mikg' THEN ARRAY['mcg','1'] WHEN 'mikg.' THEN ARRAY['mcg','1']
      WHEN 'µg' THEN ARRAY['mcg','1'] WHEN 'mcg' THEN ARRAY['mcg','1'] WHEN 'microgram' THEN ARRAY['mcg','1']
      WHEN 'ng' THEN ARRAY['ng','1'] WHEN 'nanogram' THEN ARRAY['ng','1']
      WHEN 'ie' THEN ARRAY['IU','1'] WHEN 'iu' THEN ARRAY['IU','1'] WHEN 'i.e.' THEN ARRAY['IU','1'] WHEN 'i.u.' THEN ARRAY['IU','1']
      WHEN 'enheder' THEN ARRAY['unit','1'] WHEN 'enhed' THEN ARRAY['unit','1'] WHEN 'e' THEN ARRAY['unit','1'] WHEN 'e.' THEN ARRAY['unit','1'] WHEN 'u' THEN ARRAY['unit','1'] WHEN 'units' THEN ARRAY['unit','1']
      WHEN 'mill. ie' THEN ARRAY['IU','1000000'] WHEN 'mio. ie' THEN ARRAY['IU','1000000'] WHEN 'mie' THEN ARRAY['IU','1000000'] WHEN 'mill. enheder' THEN ARRAY['unit','1000000']
      WHEN '%' THEN ARRAY['%','1'] WHEN 'mmol' THEN ARRAY['mmol','1'] WHEN 'ml' THEN ARRAY['ml','1'] WHEN 'mbq' THEN ARRAY['MBq','1'] WHEN 'gbq' THEN ARRAY['GBq','1'] WHEN 'kbq' THEN ARRAY['kBq','1']
      WHEN 'mikromol' THEN ARRAY['micromol','1'] END $f$`,
   `CREATE OR REPLACE FUNCTION ${S}.dk_den(u_in text) RETURNS text[] LANGUAGE sql IMMUTABLE AS $f$
     SELECT CASE regexp_replace(lower(trim(u_in)),'\\s+',' ','g') WHEN 'ml' THEN ARRAY['ml','1'] WHEN 'l' THEN ARRAY['l','1'] WHEN 'g' THEN ARRAY['g','1'] WHEN 'kg' THEN ARRAY['kg','1']
      WHEN 'dosis' THEN ARRAY['dose','1'] WHEN 'dose' THEN ARRAY['dose','1'] WHEN 'pust' THEN ARRAY['dose','1'] WHEN 'sug' THEN ARRAY['dose','1']
      WHEN 'time' THEN ARRAY['h','1'] WHEN 'timer' THEN ARRAY['h','1'] WHEN 't' THEN ARRAY['h','1'] WHEN 'døgn' THEN ARRAY['h','24'] END $f$`,
   `CREATE OR REPLACE FUNCTION ${S}.dk_part(p_in text, allow_den boolean) RETURNS jsonb LANGUAGE plpgsql IMMUTABLE AS $f$
     DECLARE p text := trim(p_in); lft text; rgt text; m text[]; v numeric[]; w numeric[]; u text[]; d text[]; pa numeric; k int;
      nr constant text := '(?:[0-9]{1,3}(?:[. ][0-9]{3})+(?:,[0-9]+)?|[0-9]+(?:[.,][0-9]+)?)';
     BEGIN
      k := position('/' IN p);
      IF k>0 THEN lft := substr(p,1,k-1); rgt := substr(p,k+1); ELSE lft := p; END IF;
      m := regexp_match(lft,'^('||nr||')(.*)$');
      IF m IS NULL THEN RETURN NULL; END IF;
      v := ${S}.at_num(m[1]);
      IF v IS NULL OR m[2] ~ '[0-9]' THEN RETURN NULL; END IF;
      IF trim(m[2])<>'' THEN u := ${S}.dk_unit(m[2]); IF u IS NULL THEN RETURN NULL; END IF; END IF;
      IF rgt IS NULL THEN RETURN jsonb_build_array(v[1], u[1], u[2]::numeric, NULL, NULL, v[2]); END IF;
      IF NOT allow_den OR position('/' IN rgt)>0 THEN RETURN NULL; END IF;
      rgt := trim(rgt);
      m := regexp_match(rgt,'^('||nr||')(.*)$');
      IF m IS NULL THEN pa := 1; d := ${S}.dk_den(rgt);
      ELSE w := ${S}.at_num(m[1]); IF w IS NULL OR w[2]<>0 OR m[2] ~ '[0-9]' THEN RETURN NULL; END IF; pa := w[1]; d := ${S}.dk_den(m[2]); END IF;
      IF d IS NULL THEN RETURN NULL; END IF;
      RETURN jsonb_build_array(v[1], u[1], u[2]::numeric, pa*d[2]::numeric, d[1], v[2]);
     END $f$`,
   `CREATE OR REPLACE FUNCTION ${S}.dk_cand(st text, seps text, allow_den boolean) RETURNS jsonb LANGUAGE plpgsql IMMUTABLE AS $f$
     DECLARE parts text[] := regexp_split_to_array(st, seps); p text; o jsonb; lst jsonb := '[]'::jsonb; last jsonb; out jsonb := '[]'::jsonb; i int;
     BEGIN
      FOREACH p IN ARRAY parts LOOP o := ${S}.dk_part(p, allow_den); IF o IS NULL THEN RETURN NULL; END IF; lst := lst || jsonb_build_array(o); END LOOP;
      last := lst->(jsonb_array_length(lst)-1);
      IF (last->>1) IS NULL THEN RETURN NULL; END IF;
      FOR i IN 0..jsonb_array_length(lst)-1 LOOP
       o := lst->i;
       IF (o->>1) IS NULL THEN
        IF (o->>4) IS NOT NULL THEN RETURN NULL; END IF;
        o := jsonb_build_array(o->0, last->1, last->2, last->3, last->4, o->5);
       END IF;
       out := out || jsonb_build_array(jsonb_build_array((o->>0)::numeric*(o->>2)::numeric, o->>1, (o->>3)::numeric, o->>4, (o->>5)::numeric));
      END LOOP;
      RETURN out;
     END $f$`,
   `CREATE OR REPLACE FUNCTION ${S}.dk_cands(st_in text) RETURNS jsonb LANGUAGE plpgsql IMMUTABLE AS $f$
     DECLARE st text := trim(replace(coalesce(st_in,''),chr(160),' ')); c jsonb := '[]'::jsonb; a jsonb; m text[]; slash_is_per boolean := false;
      nr constant text := '(?:[0-9]{1,3}(?:[. ][0-9]{3})+(?:,[0-9]+)?|[0-9]+(?:[.,][0-9]+)?)';
     BEGIN
      IF st='' THEN RETURN c; END IF;
      a := ${S}.dk_cand(st,'\\s*\\+\\s*',true);
      IF a IS NOT NULL THEN c := c || jsonb_build_array(a); END IF;
      IF position('/' IN st)>0 THEN
       -- "/" as a separator between amounts, but never where what follows it is a quantity an amount can refer to (ml, g, dose, hour ...)
       FOR m IN SELECT regexp_matches(st,'/\\s*(?:'||nr||')?\\s*([^0-9/+]+)','g') LOOP IF ${S}.dk_den(m[1]) IS NOT NULL THEN slash_is_per := true; END IF; END LOOP;
       IF NOT slash_is_per THEN a := ${S}.dk_cand(st,'\\s*[+/]\\s*',false); IF a IS NOT NULL THEN c := c || jsonb_build_array(a); END IF; END IF;
      END IF;
      RETURN c;
     END $f$`,
   `CREATE OR REPLACE FUNCTION ${S}.dk_read(st_in text, np int, allknown boolean, cut boolean) RETURNS jsonb LANGUAGE plpgsql IMMUTABLE AS $f$
     DECLARE st text := trim(replace(coalesce(st_in,''),chr(160),' ')); cands jsonb; n int; sep boolean := true; fit jsonb; c jsonb; k0 text; k text; i int;
     BEGIN
      IF np=0 THEN RETURN jsonb_build_object('r','no substance in the list','sep',true); END IF;
      cands := ${S}.dk_cands(st);
      IF cut THEN n := 1; sep := false;
      ELSIF np<=1 OR allknown THEN n := np;
      ELSIF EXISTS(SELECT 1 FROM jsonb_array_elements(cands) e WHERE jsonb_array_length(e)=np) THEN n := np;
      ELSE n := 1; sep := false; END IF;
      IF st='' THEN RETURN jsonb_build_object('r','no strength in the list','sep',sep); END IF;
      IF NOT sep THEN RETURN jsonb_build_object('r',CASE WHEN cut THEN 'substance list cut at 255 characters by the source' ELSE 'substances could not be separated: the list joins them with commas' END,'sep',sep); END IF;
      IF jsonb_array_length(cands)=0 THEN RETURN jsonb_build_object('r','strength not readable','sep',sep); END IF;
      SELECT coalesce(jsonb_agg(e ORDER BY ord),'[]'::jsonb) INTO fit FROM jsonb_array_elements(cands) WITH ORDINALITY t(e,ord) WHERE jsonb_array_length(e)=n;
      IF jsonb_array_length(fit)=0 THEN RETURN jsonb_build_object('r','number of amounts differs from number of substances','sep',sep); END IF;
      FOR i IN 0..jsonb_array_length(fit)-1 LOOP
       SELECT string_agg(concat_ws('|',round((x->>0)::numeric,9)::float8::text,x->>1,coalesce((x->>2)::numeric,0)::float8::text,coalesce(x->>3,'')),';' ORDER BY round((x->>0)::numeric,9), x->>1, coalesce((x->>2)::numeric,0), coalesce(x->>3,'')) INTO k FROM jsonb_array_elements(fit->i) x;
       IF i=0 THEN k0 := k; ELSIF k<>k0 THEN RETURN jsonb_build_object('r','strength can be read in more than one way','sep',sep); END IF;
      END LOOP;
      c := fit->0;
      IF EXISTS(SELECT 1 FROM jsonb_array_elements(c) x WHERE (x->>4)::numeric=1) THEN RETURN jsonb_build_object('r','a figure can be read two ways (thousands or decimal)','sep',sep); END IF;
      RETURN jsonb_build_object('r',CASE WHEN n=1 THEN 'ready' ELSE 'ready (pairing of amounts to substances not stated)' END,'sep',sep,
        'a',(SELECT jsonb_agg(jsonb_build_object('amount',(x->>0)::numeric,'unit',x->>1,'per_amount',(x->>2)::numeric,'per_unit',x->>3) ORDER BY ord) FROM jsonb_array_elements(c) WITH ORDINALITY t(x,ord)));
     END $f$`,
   `DROP TABLE IF EXISTS ${S}.dk_read_${b}`,
   `CREATE TABLE ${S}.dk_read_${b} AS
    WITH k AS (SELECT DISTINCT lower(substance_text) AS s FROM ${P} WHERE country='DK' AND substance_text IS NOT NULL AND cardinality(${S}.at_pieces(substance_text))=1),
    x AS (SELECT p.presentation_id, p.substance_text, ${S}.at_pieces(p.substance_text) AS pc FROM ${P} p WHERE p.country='DK')
    SELECT x.presentation_id, x.pc, ${S}.dk_read(q.strength_text, cardinality(x.pc),
        coalesce((SELECT bool_and(lower(pp) IN (SELECT s FROM k)) FROM unnest(x.pc) pp),true), length(coalesce(q.substance_text,''))>=255) AS j
    FROM x JOIN ${P} q ON q.country='DK' AND q.presentation_id=x.presentation_id`,
   `CREATE UNIQUE INDEX ON ${S}.dk_read_${b}(presentation_id)`,
   `INSERT INTO ${I}(country,presentation_id,ordinal,substance_source,amount,unit_source,per_amount,per_unit_source,amount_text,basis,basis_source,pairing)
    SELECT 'DK', r.presentation_id, s.ord, s.nm,
     CASE WHEN r.j->>'r'='ready' THEN (r.j->'a'->0->>'amount')::numeric END, CASE WHEN r.j->>'r'='ready' THEN r.j->'a'->0->>'unit' END,
     CASE WHEN r.j->>'r'='ready' THEN (r.j->'a'->0->>'per_amount')::numeric END, CASE WHEN r.j->>'r'='ready' THEN r.j->'a'->0->>'per_unit' END,
     p.strength_text, 'not stated', NULL, CASE WHEN s.n=1 THEN 'stated' ELSE 'not stated' END
    FROM ${S}.dk_read_${b} r JOIN ${P} p ON p.country='DK' AND p.presentation_id=r.presentation_id
    CROSS JOIN LATERAL (SELECT t.nm, t.ord, count(*) OVER () AS n FROM unnest(CASE WHEN (r.j->>'sep')::boolean THEN r.pc ELSE ARRAY[p.substance_text] END) WITH ORDINALITY t(nm,ord)) s
    WHERE p.substance_text IS NOT NULL`,
   `UPDATE ${P} p SET readiness=r.j->>'r', amount_set=CASE WHEN r.j->>'r' LIKE 'ready (pairing%' THEN r.j->'a' END
    FROM ${S}.dk_read_${b} r WHERE p.country='DK' AND p.presentation_id=r.presentation_id`,
   `DROP TABLE ${S}.dk_read_${b}`,
  ],
  // Denmark 4. Packs and legal status (rewritten 9 Dec 2026 on the owner's instruction: "not stated" must mean the regulator does not
  // publish it, not that it was missing from the first file opened).
  // The Agency publishes the dispensing group (udleveringsgruppe) per pack in Medicinpriser; the catalogue holds a copy read from the
  // public price site, one record per pack number, with the Health Data Authority's full name, strength and form for the pack.
  // The price site gives no Drugid. A pack is tied to a medicine of the list of authorised medicines in two ways only:
  //  (a) the Agency's own over-the-counter list names the Drugid of a pack number;
  //  (b) the pack's full name, strength and form are exactly the medicine's, and the medicine is marked "in the price list".
  // Where several medicines share that name, strength and form (the same medicine from several holders), the packs cannot be told apart:
  // each of those medicines gets one entry per dispensing group with the number of packs, not the packs themselves.
  // The code is kept as given ("Udleveringsgruppe HA"); the legal status is our mapping of it through the vocabulary.
  // Conditions the rules attach to a code are carried as data, not prose (owner, 9 Dec 2026); see the statement that sets them below.
  // Only a mapping set from the regulator's code list (state "reviewed", step code_list_legal_dk of the vocabulary route) is used:
  // a bare code such as "A" is never left to the models' reading.
  dk_packs:[
   `CREATE TABLE IF NOT EXISTS ${S}.gpack_${b}(country text NOT NULL, presentation_id text NOT NULL, pack_id text NOT NULL, description text, status_source text, legal_std text NOT NULL, legal_source text NOT NULL, PRIMARY KEY(country,presentation_id,pack_id))`,
   `ALTER TABLE ${S}.gpack_${b} ADD COLUMN IF NOT EXISTS conditions jsonb`,
   `DELETE FROM ${S}.gpack_${b} WHERE country='DK'`,
   `DROP TABLE IF EXISTS ${S}.dk_mp_${b}`,
   `CREATE TABLE ${S}.dk_mp_${b} AS
    SELECT m.product_key AS vnr, m.raw_fields->>'Udleveringsgruppe' AS code,
     coalesce(nullif(trim(m.raw_fields->'sundhedsdatastyrelsen'->>'Pakning'),''), nullif(trim(m.raw_fields->>'Pakning'),''), 'pack size not stated') AS pack_text,
     CASE WHEN m.raw_fields->'sundhedsdatastyrelsen'->>'Lægemiddel' IS NOT NULL THEN lower(regexp_replace(trim(m.raw_fields->'sundhedsdatastyrelsen'->>'Lægemiddel'),'\\s+',' ','g')) END AS k_name,
     lower(regexp_replace(trim(coalesce(m.raw_fields->'sundhedsdatastyrelsen'->>'Styrke','')),'\\s+',' ','g')) AS k_strength,
     lower(regexp_replace(trim(coalesce(m.raw_fields->'sundhedsdatastyrelsen'->>'Form','')),'\\s+',' ','g')) AS k_form,
     (SELECT min(k.product_key) FROM ${C}.pack k WHERE k.snapshot_id=${SND} AND lpad(k.pack_key,6,'0')=m.product_key) AS otc_drugid
    FROM ${C}.product m WHERE m.snapshot_id=${SNDM} AND m.raw_fields->>'søgt_udleveringsgruppe'<>'Udgaaet' AND coalesce(m.raw_fields->>'Udleveringsgruppe','') NOT IN ('','-')`,
   `CREATE INDEX ON ${S}.dk_mp_${b}(k_name,k_strength,k_form)`,
   `DROP TABLE IF EXISTS ${S}.dk_pk_${b}`,
   `CREATE TABLE ${S}.dk_pk_${b} AS
    SELECT p.presentation_id, lower(regexp_replace(trim(p.name),'\\s+',' ','g')) AS k_name, lower(regexp_replace(trim(coalesce(p.strength_text,'')),'\\s+',' ','g')) AS k_strength,
     lower(regexp_replace(trim(coalesce(p.forms->0->>'text','')),'\\s+',' ','g')) AS k_form, p.status->>'marketing_state_raw' AS mk,
     count(*) OVER (PARTITION BY lower(regexp_replace(trim(p.name),'\\s+',' ','g')), lower(regexp_replace(trim(coalesce(p.strength_text,'')),'\\s+',' ','g')), lower(regexp_replace(trim(coalesce(p.forms->0->>'text','')),'\\s+',' ','g'))) AS sharing
    FROM ${P} p WHERE p.country='DK' AND p.status->>'marketing_state_raw'='Er i Medicinpriser: Ja'`,
   `CREATE INDEX ON ${S}.dk_pk_${b}(k_name,k_strength,k_form)`,
   // (a) packs the Agency's over-the-counter list ties to a Drugid, and (b) packs whose name, strength and form are one medicine's alone
   `INSERT INTO ${S}.gpack_${b}(country,presentation_id,pack_id,description,status_source,legal_std,legal_source)
    SELECT 'DK', x.presentation_id, x.vnr, x.pack_text, 'Er i Medicinpriser: Ja', coalesce(v.std->>'legal','not stated'), 'Udleveringsgruppe '||x.code
    FROM (SELECT p.presentation_id, m.vnr, m.pack_text, m.code FROM ${S}.dk_mp_${b} m JOIN ${P} p ON p.country='DK' AND p.presentation_id=m.otc_drugid
          UNION
          SELECT k.presentation_id, m.vnr, m.pack_text, m.code FROM ${S}.dk_mp_${b} m JOIN ${S}.dk_pk_${b} k ON k.k_name=m.k_name AND k.k_strength=m.k_strength AND k.k_form=m.k_form
           WHERE k.sharing=1 AND m.otc_drugid IS NULL) x
    LEFT JOIN ${S}.vocabulary v ON v.kind='legal' AND v.source_system='DK-DKMA' AND v.source_term='Udleveringsgruppe '||x.code AND v.state='reviewed'`,
   // several medicines share the name, strength and form: one entry per dispensing group, with the number of packs
   `INSERT INTO ${S}.gpack_${b}(country,presentation_id,pack_id,description,status_source,legal_std,legal_source)
    SELECT 'DK', x.presentation_id, 'group-'||x.code, x.n||' pack'||CASE WHEN x.n=1 THEN '' ELSE 's' END||' in the price list under this name, strength and form; several authorisation holders share them, so pack sizes are not listed here',
     'Er i Medicinpriser: Ja', coalesce(v.std->>'legal','not stated'), 'Udleveringsgruppe '||x.code
    FROM (SELECT k.presentation_id, m.code, count(*) AS n FROM ${S}.dk_mp_${b} m JOIN ${S}.dk_pk_${b} k ON k.k_name=m.k_name AND k.k_strength=m.k_strength AND k.k_form=m.k_form
           WHERE k.sharing>1 AND m.otc_drugid IS NULL GROUP BY 1,2) x
    LEFT JOIN ${S}.vocabulary v ON v.kind='legal' AND v.source_system='DK-DKMA' AND v.source_term='Udleveringsgruppe '||x.code AND v.state='reviewed'
    ON CONFLICT DO NOTHING`,
   // Conditions, each read in the full text of the order that sets it (9 Dec 2026), never from a summary:
   //  - order no. 815 of 24 June 2024 on dispensing rules for over-the-counter medicines, section 2(3), (8) and (9): HA18, HX, HX18;
   //  - order no. 1274 of 27 November 2017 on sale of over-the-counter medicines outside pharmacies, section 12(1): a dealer outside a
   //    pharmacy must not sell to children under 15 (HF, HX; for HX18 the higher limit of 18 applies everywhere).
   `UPDATE ${S}.gpack_${b} g SET conditions=c.j FROM (VALUES
      ('Udleveringsgruppe HF','{"code":"HF","sale_outside_pharmacy":true,"minimum_age_outside_pharmacy":15,"source":"BEK nr. 1274 af 27/11/2017, § 12, stk. 1"}'::jsonb),
      ('Udleveringsgruppe HX','{"code":"HX","sale_outside_pharmacy":true,"minimum_age_outside_pharmacy":15,"maximum_packs_per_customer_per_day_outside_pharmacy":1,"outside_pharmacy_limit_counts":"medicines with the same active substance","source":"BEK nr. 815 af 24/06/2024, § 2, stk. 8; BEK nr. 1274 af 27/11/2017, § 12, stk. 1"}'::jsonb),
      ('Udleveringsgruppe HX18','{"code":"HX18","sale_outside_pharmacy":true,"minimum_age":18,"minimum_age_waived_by_prescription":true,"maximum_packs_per_customer_per_day_outside_pharmacy":1,"outside_pharmacy_limit_counts":"medicines with the same active substance","maximum_packs_per_customer_per_day_in_pharmacy":2,"pharmacy_limit_counts":"the same active substance in the same formulation and strength","pharmacy_limit_waived_by_prescription":true,"source":"BEK nr. 815 af 24/06/2024, § 2, stk. 9"}'::jsonb),
      ('Udleveringsgruppe HA18','{"code":"HA18","sale_outside_pharmacy":false,"minimum_age":18,"minimum_age_waived_by_prescription":true,"maximum_packs_per_customer_per_day_in_pharmacy":2,"pharmacy_limit_counts":"the same active substance in the same formulation and strength","pharmacy_limit_waived_by_prescription":true,"source":"BEK nr. 815 af 24/06/2024, § 2, stk. 3"}'::jsonb)) c(term,j)
    WHERE g.country='DK' AND g.legal_source=c.term`,
   // every other medicine: nothing is published for it
   `INSERT INTO ${S}.gpack_${b}(country,presentation_id,pack_id,description,status_source,legal_std,legal_source)
    SELECT 'DK', p.presentation_id, p.presentation_id,
     CASE WHEN p.status->>'marketing_state_raw'='Er i Medicinpriser: Ja' THEN 'no pack of the price list could be tied to this medicine' ELSE 'no pack in the Danish price list; the dispensing group is published only there' END,
     p.status->>'marketing_state_raw', 'not stated', 'not stated'
    FROM ${P} p WHERE p.country='DK' AND NOT EXISTS(SELECT 1 FROM ${S}.gpack_${b} g WHERE g.country='DK' AND g.presentation_id=p.presentation_id)`,
   `DROP TABLE ${S}.dk_mp_${b}`,
   `DROP TABLE ${S}.dk_pk_${b}`,
  ],
  // One-off, on the owner's instruction of 9 Dec 2026 ("I don't want any max, I want all countries"): the catalogue's table of sources
  // accepted only eleven country codes. The rule is replaced by one that accepts any two-letter code. No data is read or changed.
  allow_markets:[
   `ALTER TABLE ${C}.source_snapshot DROP CONSTRAINT IF EXISTS source_snapshot_market_code_check`,
   `ALTER TABLE ${C}.source_snapshot ADD CONSTRAINT source_snapshot_market_code_check CHECK (market_code ~ '^[A-Z]{2}$')`,
  ],
  // The Netherlands 1. Pin the newest verified copy of the CBG data file (Geneesmiddeleninformatiebank).
  nl_pin:[
   `UPDATE ${S}.build_log SET sources=sources||jsonb_build_object('nl',(SELECT to_jsonb(x) FROM (SELECT snapshot_id,dataset,retrieved_at,import_verified FROM ${C}.source_snapshot WHERE market_code='NL' AND snapshot_id LIKE 'nl-cbg-%' AND import_verified ORDER BY retrieved_at DESC LIMIT 1) x))
    WHERE build_id='${b}' AND sources->'nl' IS NULL AND EXISTS(SELECT 1 FROM ${C}.source_snapshot WHERE market_code='NL' AND snapshot_id LIKE 'nl-cbg-%' AND import_verified)`,
  ],
  // The Netherlands 2. One presentation per line of the data file (its own page address is the key). The file gives the form, the route,
  // the supply status and the addresses of the leaflet and the product summary; it gives no strength, no packs and no marketing status.
  // In the supply status the file writes "$SEMICOLON$" where the database shows ";": that is put back, nothing else is changed.
  nl_presentations:[
   `DELETE FROM ${P} WHERE country='NL'`,
   `INSERT INTO ${P}(country,presentation_id,group_id,name,company,company_role,forms,routes,category,status,documents,substance_text,strength_text,source_snapshot,source_date,source_retrieved,source_hash,catalogue_ref)
    SELECT 'NL', p.product_key, NULL, coalesce(nullif(trim(p.raw_fields->>'PRODUCTNAAM'),''),nullif(trim(p.name),''),'not stated'), nullif(trim(p.raw_fields->>'HANDELSVERGUNNINGHOUDER'),''), 'authorisation holder',
     CASE WHEN coalesce(trim(p.raw_fields->>'FARMACEUTISCHEVORM'),'')<>'' THEN jsonb_build_array(jsonb_build_object('code',trim(p.raw_fields->>'FARMACEUTISCHEVORM'),'text',trim(p.raw_fields->>'FARMACEUTISCHEVORM'))) ELSE '[]'::jsonb END,
     coalesce((SELECT jsonb_agg(jsonb_build_object('code',trim(r),'text',trim(r)) ORDER BY ord) FROM unnest(string_to_array(p.raw_fields->>'TOEDIENINGSWEG','#')) WITH ORDINALITY t(r,ord) WHERE trim(r)<>''),'[]'::jsonb),
     CASE WHEN trim(p.raw_fields->>'SOORT')='RVH' THEN 'homeopathic' ELSE 'medicine' END,
     jsonb_build_object('status_raw','listed in the data file','marketing_state_raw','not stated','kind_raw',nullif(trim(p.raw_fields->>'SOORT'),''),
       'legal',nullif(replace(trim(p.raw_fields->>'AFLEVERSTATUS'),'$SEMICOLON$',';'),''),
       'atc',p.raw_fields->>'ATC','registration_number',p.raw_fields->>'REGISTRATIENUMMER','procedure',nullif(p.raw_fields->>'PROCEDURENUMMER',''),'registered',p.raw_fields->>'INSCHRIJVINGSDATUM',
       'additional_monitoring',p.raw_fields->>'AANVULLENDEMONITORING','page',p.raw_fields->>'PRODUCTDETAIL_LINK'),
     coalesce((SELECT jsonb_agg(jsonb_build_object('type',d.t,'url',d.u,'language','nl','state','unverified pointer') ORDER BY d.n)
        FROM (VALUES (1,'leaflet',trim(p.raw_fields->>'BIJSLUITER_FILENAAM')),(2,'SmPC',trim(p.raw_fields->>'SMPC_FILENAAM'))) d(n,t,u) WHERE d.u ~ '^https://(www[.]geneesmiddeleninformatiebank[.]nl|www[.]ema[.]europa[.]eu)/[^ ]+$'),'[]'::jsonb),
     nullif(trim(p.raw_fields->>'WERKZAMESTOFFEN'),''), NULL,
     p.snapshot_id, s.source_effective_date, s.retrieved_at::date, coalesce(p.provenance->>'source_file_sha256','missing'),
     jsonb_build_object('table','${C}.product','snapshot_id',p.snapshot_id,'product_key',p.product_key,'source_line',p.provenance->'source_line')
    FROM ${C}.product p JOIN ${C}.source_snapshot s USING(snapshot_id) WHERE p.snapshot_id=${SNN}`,
  ],
  // The Netherlands 3. Ingredient lines, from the regulator's own page for each medicine (owner, 10 Dec 2026: amounts from the page,
  // not from the name). The update job stores what the page lists under "Werkzame stof", as written: "<substance> <amount> <unit>/<per>"
  // and, where it applies, "SAMENSTELLING overeenkomend met <substance 2> <amount> <unit>/<per>" (the amount it corresponds to: salt ->
  // base, hydrate -> anhydrous form). One line per substance; "per stuk / st / flacon" is the amount in one unit of the medicine.
  // Where the page gives both amounts, the one the medicine's authorised name states is the labelled strength and is the one compared
  // (the other is kept in the line's text); where the name states neither or both, the corresponding amount. Both are the page's figures:
  // the name only chooses between them. A medicine is left unread, with the reason, when an amount is not written exactly in that way
  // (a range, ">=", an unknown unit), when a substance is listed twice (several parts), when a corresponding amount cannot be tied to
  // one substance, when the page's substances are not the file's, or when its page has not been read yet. The file's own substance
  // names are then shown without amounts.
  nl_ingredients:[
   `DELETE FROM ${I} WHERE country='NL'`,
   `CREATE OR REPLACE FUNCTION ${S}.nl_unit(u_in text) RETURNS text[] LANGUAGE sql IMMUTABLE AS $f$
     SELECT CASE regexp_replace(lower(trim(u_in)),'\\s+',' ','g')
      WHEN 'mg' THEN ARRAY['mg','1'] WHEN 'milligram' THEN ARRAY['mg','1'] WHEN 'g' THEN ARRAY['g','1'] WHEN 'gram' THEN ARRAY['g','1']
      WHEN 'µg' THEN ARRAY['mcg','1'] WHEN 'mcg' THEN ARRAY['mcg','1'] WHEN 'microgram' THEN ARRAY['mcg','1'] WHEN 'ng' THEN ARRAY['ng','1'] WHEN 'nanogram' THEN ARRAY['ng','1']
      WHEN 'ie' THEN ARRAY['IU','1'] WHEN 'i.e.' THEN ARRAY['IU','1'] WHEN 'iu' THEN ARRAY['IU','1'] WHEN 'i.u.' THEN ARRAY['IU','1']
      WHEN 'e' THEN ARRAY['unit','1'] WHEN 'e.' THEN ARRAY['unit','1'] WHEN 'eenheden' THEN ARRAY['unit','1']
      WHEN 'miljoen ie' THEN ARRAY['IU','1000000'] WHEN 'mie' THEN ARRAY['IU','1000000']
      WHEN '%' THEN ARRAY['%','1'] WHEN 'mmol' THEN ARRAY['mmol','1'] WHEN 'ml' THEN ARRAY['ml','1'] WHEN 'mbq' THEN ARRAY['MBq','1'] WHEN 'gbq' THEN ARRAY['GBq','1'] END $f$`,
   `CREATE OR REPLACE FUNCTION ${S}.nl_den(u_in text) RETURNS text LANGUAGE sql IMMUTABLE AS $f$
     SELECT CASE lower(trim(u_in)) WHEN 'ml' THEN 'ml' WHEN 'l' THEN 'l' WHEN 'g' THEN 'g' WHEN 'kg' THEN 'kg' WHEN 'uur' THEN 'h' WHEN 'u' THEN 'h'
      WHEN 'dosis' THEN 'dose' WHEN 'dose' THEN 'dose' WHEN 'verstuiving' THEN 'dose' WHEN 'inhalatie' THEN 'dose' WHEN 'actuatie' THEN 'dose' WHEN 'spray' THEN 'dose' END $f$;`,
   `CREATE OR REPLACE FUNCTION ${S}.nl_toks(t_in text) RETURNS jsonb LANGUAGE plpgsql IMMUTABLE AS $f$
     DECLARE t text := replace(coalesce(t_in,''),chr(160),' '); m text[]; u text[]; pa numeric; pu text; part text; v numeric[]; out jsonb := '[]'::jsonb;
      nr constant text := '(?:[0-9]{1,3}(?:[. ][0-9]{3})+(?:,[0-9]+)?|[0-9]+(?:[.,][0-9]+)?)';
      uw constant text := '(?:miljoen IE|MIE|I[.]E[.]|I[.]U[.]|IE|IU|microgram|milligram|nanogram|gram|µg|mcg|mg|ng|g|ml|mmol|MBq|GBq|eenheden|E[.]|E|%)';
      dw constant text := '(?:ml|l|g|kg|uur|u|dosis|dose|verstuiving|inhalatie|actuatie|spray)';
      wc constant text := '[0-9A-Za-zÀ-ÿµ]';
     BEGIN
      FOR m IN SELECT regexp_matches(t, '(?<![0-9A-Za-zÀ-ÿµ,./+-])('||nr||'(?:\\s*[/+]\\s*'||nr||')*)\\s*('||uw||')(?!'||wc||'|-)(?:\\s*(?:/|per)\\s*('||nr||')?\\s*('||dw||')(?!'||wc||'))?', 'gi') LOOP
       u := ${S}.nl_unit(m[2]);
       IF u IS NULL THEN CONTINUE; END IF;
       pa := NULL; pu := NULL;
       IF m[4] IS NOT NULL THEN
        pu := ${S}.nl_den(m[4]);
        IF m[3] IS NOT NULL THEN v := ${S}.at_num(m[3]); IF v IS NULL THEN CONTINUE; END IF; pa := v[1]; ELSE pa := 1; END IF;
       END IF;
       FOREACH part IN ARRAY regexp_split_to_array(m[1],'\\s*[/+]\\s*') LOOP
        v := ${S}.at_num(part);
        IF v IS NULL THEN out := out || jsonb_build_array(jsonb_build_array(NULL, u[1], pa, pu, 1)); CONTINUE; END IF;
        out := out || jsonb_build_array(jsonb_build_array(v[1]*u[2]::numeric, u[1], pa, pu, v[2]));
       END LOOP;
      END LOOP;
      RETURN out;
     END $f$;`,
   `CREATE OR REPLACE FUNCTION ${S}.nl_other(t_in text) RETURNS boolean LANGUAGE sql IMMUTABLE AS $f$
     SELECT replace(coalesce(t_in,''),chr(160),' ') ~* '[0-9]\\s*(?:mg|g|microgram|mcg|µg|ie|i[.]e[.]|e|eenheden|mmol|%)\\s*(?:(?:/|per(?![a-zà-ÿ]))\\s*(?![0-9.,]*\\s*(?:ml|l|g|kg|uur|u|dosis|dose|verstuiving|inhalatie|actuatie|spray)(?![a-zà-ÿ]))[a-zà-ÿ0-9]|\\s+[a-zà-ÿ]{1,3}\\s*/|\\s*[=()+])' $f$`,
   `CREATE OR REPLACE FUNCTION ${S}.nl_read(name text, np int, homeo boolean) RETURNS jsonb LANGUAGE plpgsql IMMUTABLE AS $f$
     DECLARE nt jsonb;
     BEGIN
      IF homeo THEN RETURN jsonb_build_object('r','homeopathic: the data file gives no amount'); END IF;
      IF np=0 THEN RETURN jsonb_build_object('r','no substance in the data file'); END IF;
      IF np>1 THEN RETURN jsonb_build_object('r','several substances: the data file gives no amount per substance'); END IF;
      nt := ${S}.nl_toks(name);
      SELECT coalesce(jsonb_agg(e ORDER BY o),'[]'::jsonb) INTO nt FROM (SELECT e, min(ord) AS o FROM jsonb_array_elements(nt) WITH ORDINALITY t(e,ord) GROUP BY e) d;
      IF jsonb_array_length(nt)=0 THEN RETURN jsonb_build_object('r','no strength in the data file, and the product name states no amount'); END IF;
      IF jsonb_array_length(nt)>1 THEN RETURN jsonb_build_object('r','no strength in the data file, and the product name states more than one amount'); END IF;
      IF (nt->0->>4)::numeric<>0 THEN RETURN jsonb_build_object('r','a figure in the product name can be read two ways (thousands or decimal)'); END IF;
      IF nt->0->>1='ml' THEN RETURN jsonb_build_object('r','no strength in the data file, and the product name states a volume, not an amount of the substance'); END IF;
      IF ${S}.nl_other(name) THEN RETURN jsonb_build_object('r','no strength in the data file, and the amount in the product name refers to a quantity that is not understood'); END IF;
      RETURN jsonb_build_object('r','ready','src','name','a',jsonb_build_array(jsonb_build_object('amount',(nt->0->>0)::numeric,'unit',nt->0->>1,'per_amount',(nt->0->>2)::numeric,'per_unit',nt->0->>3)));
     END $f$`,
   `DROP FUNCTION IF EXISTS ${S}.nl_page(jsonb,text[],text,boolean)`,
   `CREATE OR REPLACE FUNCTION ${S}.nl_punit(u_in text) RETURNS text[] LANGUAGE sql IMMUTABLE AS $f$
     SELECT CASE lower(trim(u_in))
      WHEN 'mg' THEN ARRAY['mg','1'] WHEN 'g' THEN ARRAY['g','1'] WHEN 'µg' THEN ARRAY['mcg','1'] WHEN 'ng' THEN ARRAY['ng','1']
      WHEN 'ie' THEN ARRAY['IU','1'] WHEN 'kie' THEN ARRAY['IU','1000'] WHEN 'mie' THEN ARRAY['IU','1000000'] WHEN 'e' THEN ARRAY['unit','1']
      WHEN 'mmol' THEN ARRAY['mmol','1'] WHEN 'mbq' THEN ARRAY['MBq','1'] WHEN 'gbq' THEN ARRAY['GBq','1'] WHEN 'ml' THEN ARRAY['ml','1'] END $f$`,
   `CREATE OR REPLACE FUNCTION ${S}.nl_pden(u_in text) RETURNS text LANGUAGE sql IMMUTABLE AS $f$
     SELECT CASE lower(trim(u_in)) WHEN 'stuk' THEN '' WHEN 'st' THEN '' WHEN 'flacon' THEN '' WHEN 'ml' THEN 'ml' WHEN 'l' THEN 'l' WHEN 'g' THEN 'g' WHEN 'kg' THEN 'kg' WHEN 'dosis' THEN 'dose' END $f$;`,
   `CREATE OR REPLACE FUNCTION ${S}.nl_phalf(t_in text) RETURNS jsonb LANGUAGE plpgsql IMMUTABLE AS $f$
     DECLARE m text[]; v numeric[]; u text[]; d text;
     BEGIN
      m := regexp_match(trim(t_in), '^(.*\\S)\\s+([0-9][0-9.,]*)\\s+([A-Za-zµ]+)/([A-Za-z]+)$');
      IF m IS NULL THEN RETURN NULL; END IF;
      IF m[1] ~ '(>|<|=|-|\\+|/)$' THEN RETURN NULL; END IF;
      v := ${S}.at_num(m[2]); u := ${S}.nl_punit(m[3]); d := ${S}.nl_pden(m[4]);
      IF v IS NULL OR v[2]<>0 OR u IS NULL OR d IS NULL THEN RETURN NULL; END IF;
      RETURN jsonb_build_array(m[1], v[1]*u[2]::numeric, u[1], CASE WHEN d='' THEN NULL ELSE 1 END, nullif(d,''));
     END $f$;`,
   `CREATE OR REPLACE FUNCTION ${S}.nl_cmp(amount numeric, unit text, per_amount numeric) RETURNS text LANGUAGE sql IMMUTABLE AS $f$
     SELECT CASE WHEN amount IS NULL OR unit IS NULL THEN NULL ELSE
       (CASE WHEN unit IN ('mg','g','mcg','ng') THEN 'mass' ELSE unit END)||':'||trim_scale(round(amount * (CASE unit WHEN 'g' THEN 1000 WHEN 'mcg' THEN 0.001 WHEN 'ng' THEN 0.000001 ELSE 1 END) / coalesce(nullif(per_amount,0),1), 9))::text END $f$`,
   `CREATE OR REPLACE FUNCTION ${S}.nl_page(items jsonb, file_names text[], state text, homeo boolean, name text) RETURNS jsonb LANGUAGE plpgsql IMMUTABLE AS $f$
     DECLARE it text; a jsonb; b jsonb; parts text[]; out jsonb := '[]'::jsonb; n int; last jsonb; names text[] := '{}'; bnames text[] := '{}'; seen_alone int := 0; fn text[]; nk text[];
      sep constant text := ' SAMENSTELLING overeenkomend met ';
     BEGIN
      IF homeo THEN RETURN jsonb_build_object('r','homeopathic: no amount is read'); END IF;
      IF state IS DISTINCT FROM 'read' OR items IS NULL OR jsonb_typeof(items)<>'array' OR jsonb_array_length(items)=0 THEN
       RETURN jsonb_build_object('r', CASE coalesce(state,'not yet read') WHEN 'not yet read' THEN 'the page of this medicine has not been read yet' WHEN 'read' THEN 'the page of this medicine lists no active substance' ELSE 'the page of this medicine: '||state END);
      END IF;
      FOR it IN SELECT jsonb_array_elements_text(items) LOOP
       IF seen_alone>0 THEN RETURN jsonb_build_object('r','the page gives a corresponding amount that cannot be tied to one substance'); END IF;
       IF it LIKE 'SAMENSTELLING overeenkomend met %' THEN
        n := jsonb_array_length(out); seen_alone := seen_alone + 1;
        IF n<>1 OR seen_alone>1 OR (out->(n-1)->>'bnm') IS NOT NULL THEN RETURN jsonb_build_object('r','the page gives a corresponding amount that cannot be tied to one substance'); END IF;
        b := ${S}.nl_phalf(substr(it, length('SAMENSTELLING overeenkomend met ')+1));
        IF b IS NULL THEN RETURN jsonb_build_object('r','an amount on the page is not written as amount, unit and quantity it refers to'); END IF;
        last := out->(n-1);
        out := (out - (n-1)) || jsonb_build_array(last || jsonb_build_object('bnm',b->>0,'b',b,'text',(last->>'text')||' '||it));
        bnames := bnames || (b->>0);
        CONTINUE;
       END IF;
       parts := regexp_split_to_array(it, sep);
       IF cardinality(parts)>2 THEN RETURN jsonb_build_object('r','an amount on the page is not written as amount, unit and quantity it refers to'); END IF;
       a := ${S}.nl_phalf(parts[1]);
       b := NULL;
       IF cardinality(parts)=2 THEN
        b := ${S}.nl_phalf(parts[2]);
        IF b IS NULL THEN RETURN jsonb_build_object('r','an amount on the page is not written as amount, unit and quantity it refers to'); END IF;
        IF a IS NULL AND trim(parts[1])<>'' AND trim(parts[1]) !~ '[0-9]\\s*(mg|g|µg|IE|E|ml|mmol)(/|\\s|$)' THEN a := jsonb_build_array(trim(parts[1]), NULL, NULL, NULL, NULL); END IF;
        bnames := bnames || (b->>0);
       END IF;
       IF a IS NULL THEN RETURN jsonb_build_object('r','an amount on the page is not written as amount, unit and quantity it refers to'); END IF;
       IF (a->>0) = ANY(names) THEN RETURN jsonb_build_object('r','the page lists the same substance more than once'); END IF;
       names := names || (a->>0);
       out := out || jsonb_build_array(jsonb_build_object('nm',a->>0,'a',a,'bnm',b->>0,'b',b,'text',it));
      END LOOP;
      fn := ARRAY(SELECT regexp_replace(trim(x),'\\s+',' ','g') FROM unnest(coalesce(file_names,'{}')) x);
      IF EXISTS(SELECT 1 FROM unnest(names) x WHERE NOT (x = ANY(fn))) OR EXISTS(SELECT 1 FROM unnest(fn) x WHERE NOT (x = ANY(names || bnames))) THEN
       RETURN jsonb_build_object('r','the substances on the page are not the substances the data file lists');
      END IF;
      nk := ARRAY(SELECT ${S}.nl_cmp((e->>0)::numeric, e->>1, (e->>2)::numeric)
         FROM (SELECT jsonb_array_elements(${S}.nl_toks(name)) AS e UNION ALL
               SELECT jsonb_array_elements(${S}.nl_toks(regexp_replace(name, '(mg|g|microgram|µg|mcg|IE|E)\\s*/\\s*([0-9][0-9.,]*\\s*(?:mg|g|microgram|µg|mcg|IE|E)(?![A-Za-z]))', '\\1 en \\2', 'g')))) z
         WHERE (e->>4)::numeric=0 AND e->>0 IS NOT NULL);
      IF EXISTS(SELECT 1 FROM jsonb_array_elements(out) e WHERE e->'a'->1='null'::jsonb AND (e->'b' IS NULL OR e->'b'='null'::jsonb OR (e->>'bnm')=(e->>'nm'))) THEN
       RETURN jsonb_build_object('r','an amount on the page is not written as amount, unit and quantity it refers to'); END IF;
      RETURN jsonb_build_object('r','ready','src','page','a',(SELECT jsonb_agg(
         CASE WHEN e->'b' IS NOT NULL AND e->'b'<>'null'::jsonb AND (e->>'bnm')<>(e->>'nm')
           AND (e->'a'->1='null'::jsonb OR ((e->'a'->>4) IS NOT DISTINCT FROM (e->'b'->>4) AND ((e->'a'->>2)=(e->'b'->>2) OR ((e->'a'->>2) IN ('mg','g','mcg','ng') AND (e->'b'->>2) IN ('mg','g','mcg','ng')))))
           AND NOT (e->'a'->1<>'null'::jsonb AND ${S}.nl_cmp((e->'a'->>1)::numeric, e->'a'->>2, 1) = ANY(nk) AND NOT (${S}.nl_cmp((e->'b'->>1)::numeric, e->'b'->>2, 1) = ANY(nk)))
          THEN jsonb_build_object('nm',e->>'nm','bnm',e->>'bnm','amount',e->'b'->1,'unit',e->'b'->>2,'per_amount',e->'b'->3,'per_unit',e->'b'->>4,'basis','base','text',e->>'text')
          ELSE jsonb_build_object('nm',e->>'nm','bnm',e->>'bnm','amount',e->'a'->1,'unit',e->'a'->>2,'per_amount',e->'a'->3,'per_unit',e->'a'->>4,'basis','ingredient','text',e->>'text') END ORDER BY o)
         FROM jsonb_array_elements(out) WITH ORDINALITY t(e,o)));
     END $f$`,
   `DROP TABLE IF EXISTS ${S}.nl_read_${b}`,
   `CREATE TABLE ${S}.nl_read_${b} AS
    SELECT p.presentation_id, x.pc, ${S}.nl_page(c.raw_fields->'page_substances', x.pc, c.raw_fields->>'page_state', p.category='homeopathic', p.name) AS j
    FROM ${P} p JOIN ${C}.product c ON c.snapshot_id=p.source_snapshot AND c.product_key=p.presentation_id
    CROSS JOIN LATERAL (SELECT array_agg(nm ORDER BY ord) AS pc FROM (SELECT regexp_replace(trim(t.nm),'\\s+',' ','g') AS nm, min(t.ord) AS ord FROM unnest(string_to_array(coalesce(p.substance_text,''),'#')) WITH ORDINALITY t(nm,ord) WHERE trim(t.nm)<>'' GROUP BY 1) d) x
    WHERE p.country='NL'`,
   `CREATE UNIQUE INDEX ON ${S}.nl_read_${b}(presentation_id)`,
   `INSERT INTO ${I}(country,presentation_id,ordinal,substance_source,basis_substance_source,amount,unit_source,per_amount,per_unit_source,amount_text,basis,basis_source,pairing)
    SELECT 'NL', r.presentation_id, e.ord, e.a->>'nm', e.a->>'bnm', (e.a->>'amount')::numeric, e.a->>'unit', (e.a->>'per_amount')::numeric, e.a->>'per_unit',
     'page: '||(e.a->>'text'), e.a->>'basis',
     CASE e.a->>'basis' WHEN 'base' THEN 'CBG, page of the medicine: lists '||(e.a->>'bnm')||' as what this substance corresponds to, with that amount'
       ELSE 'CBG, page of the medicine: the amount of the substance as listed' END,
     'stated'
    FROM ${S}.nl_read_${b} r CROSS JOIN LATERAL jsonb_array_elements(r.j->'a') WITH ORDINALITY e(a,ord)
    WHERE r.j->>'r'='ready'`,
   `INSERT INTO ${I}(country,presentation_id,ordinal,substance_source,amount_text,basis,pairing)
    SELECT 'NL', r.presentation_id, s.ord, s.nm, NULL, 'not stated', CASE WHEN cardinality(r.pc)=1 THEN 'stated' ELSE 'not stated' END
    FROM ${S}.nl_read_${b} r CROSS JOIN LATERAL unnest(r.pc) WITH ORDINALITY s(nm,ord)
    WHERE r.j->>'r'<>'ready' AND r.pc IS NOT NULL`,
   `UPDATE ${P} p SET readiness=r.j->>'r' FROM ${S}.nl_read_${b} r WHERE p.country='NL' AND p.presentation_id=r.presentation_id`,
   `DROP TABLE ${S}.nl_read_${b}`,
  ],
  // The Netherlands 4. The file has no packs. The supply status is the regulator's own text. Most medicines have one category; some have
  // several, with the pack sizes each applies to ("Uitsluitend apotheek; Uitsluitend apotheek of drogist - UA meer dan 24 eenheden - UAD
  // maximaal 24 eenheden"). One entry per category: the category as listed is the term that is mapped; what follows it in the text
  // (the list it was set under, or the pack-size condition) is kept as listed and, where it is a pack-size limit, also as data.
  // Only a mapping set from the regulator's four categories (state "reviewed", step code_list_legal_nl of the vocabulary route) is used.
  nl_packs:[
   `CREATE TABLE IF NOT EXISTS ${S}.gpack_${b}(country text NOT NULL, presentation_id text NOT NULL, pack_id text NOT NULL, description text, status_source text, legal_std text NOT NULL, legal_source text NOT NULL, PRIMARY KEY(country,presentation_id,pack_id))`,
   `ALTER TABLE ${S}.gpack_${b} ADD COLUMN IF NOT EXISTS conditions jsonb`,
   `DELETE FROM ${S}.gpack_${b} WHERE country='NL'`,
   `INSERT INTO ${S}.gpack_${b}(country,presentation_id,pack_id,description,status_source,legal_std,legal_source,conditions)
    SELECT 'NL', p.presentation_id, CASE WHEN c.n=1 THEN p.presentation_id ELSE p.presentation_id||'#'||c.ord END,
     'the data file lists no pack sizes'||CASE WHEN c.cond IS NOT NULL THEN '; this category applies to: '||c.cond WHEN c.rest<>'' THEN '; as listed: '||c.cat||' '||c.rest ELSE '' END,
     'not stated', coalesce(v.std->>'legal','not stated'), c.cat,
     CASE WHEN c.cond IS NOT NULL THEN jsonb_strip_nulls(jsonb_build_object('code',c.code,'condition_as_listed',c.cond,
        'pack_size_more_than',CASE WHEN c.m[1]='meer dan' THEN c.m[2]::numeric END,'pack_size_at_most',CASE WHEN c.m[1]='maximaal' THEN c.m[2]::numeric END,'pack_size_unit_as_listed',c.m[3],
        'source','CBG data file, supply status as listed: '||(p.status->>'legal'))) END
    FROM ${P} p
    CROSS JOIN LATERAL (
      SELECT q.cat, q.ord, q.n, q.rest, q.code, k.cond, regexp_match(k.cond,'^(meer dan|maximaal) ([0-9]+) (eenheden|ml)$') AS m
      FROM (SELECT t.ord, count(*) OVER () AS n,
              (regexp_match(trim(t.seg),'^(Uitsluitend recept|Uitsluitend apotheek of drogist|Uitsluitend apotheek|Algemene verkoop)'))[1] AS cat,
              trim(regexp_replace(trim(t.seg),'^(Uitsluitend recept|Uitsluitend apotheek of drogist|Uitsluitend apotheek|Algemene verkoop)','')) AS rest,
              CASE (regexp_match(trim(t.seg),'^(Uitsluitend recept|Uitsluitend apotheek of drogist|Uitsluitend apotheek|Algemene verkoop)'))[1]
                WHEN 'Uitsluitend recept' THEN 'UR' WHEN 'Uitsluitend apotheek of drogist' THEN 'UAD' WHEN 'Uitsluitend apotheek' THEN 'UA' WHEN 'Algemene verkoop' THEN 'AV' END AS code
            FROM unnest(string_to_array(p.status->>'legal',';')) WITH ORDINALITY t(seg,ord)) q
      LEFT JOIN LATERAL (SELECT trim(substr(trim(x.c), length(q.code)+1)) AS cond FROM unnest(regexp_split_to_array(p.status->>'legal',' - ')) WITH ORDINALITY x(c,i)
                         WHERE x.i>1 AND trim(x.c) ~ ('^'||q.code||' ') LIMIT 1) k ON true
      WHERE q.cat IS NOT NULL) c
    LEFT JOIN ${S}.vocabulary v ON v.kind='legal' AND v.source_system='NL-CBG' AND v.source_term=c.cat AND v.state='reviewed'
    WHERE p.country='NL' AND p.status->>'legal' IS NOT NULL`,
   // a medicine whose supply status is empty or is not one of the four categories: shown as listed, never guessed
   `INSERT INTO ${S}.gpack_${b}(country,presentation_id,pack_id,description,status_source,legal_std,legal_source)
    SELECT 'NL', p.presentation_id, p.presentation_id, 'the data file lists no pack sizes', 'not stated', 'not stated', coalesce(p.status->>'legal','not stated')
    FROM ${P} p WHERE p.country='NL' AND NOT EXISTS(SELECT 1 FROM ${S}.gpack_${b} g WHERE g.country='NL' AND g.presentation_id=p.presentation_id)`,
  ],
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
 const SNU=`(SELECT sources->'us'->>'snapshot_id' FROM ${S}.build_log WHERE build_id='${b}')`,NOUS=`(${SNU} IS NULL)`;
 const SNC=`(SELECT sources->'ca'->>'snapshot_id' FROM ${S}.build_log WHERE build_id='${b}')`,NOCA=`(${SNC} IS NULL)`;
 const SNE=`(SELECT sources->'es'->>'snapshot_id' FROM ${S}.build_log WHERE build_id='${b}')`,NOES=`(${SNE} IS NULL)`;
 const SNB=`(SELECT sources->'be'->>'snapshot_id' FROM ${S}.build_log WHERE build_id='${b}')`,NOBE=`(${SNB} IS NULL)`;
 const SNZ=`(SELECT sources->'cz'->>'snapshot_id' FROM ${S}.build_log WHERE build_id='${b}')`,NOCZ=`(${SNZ} IS NULL)`;
 const SNA=`(SELECT sources->'at'->>'snapshot_id' FROM ${S}.build_log WHERE build_id='${b}')`,NOAT=`(${SNA} IS NULL)`;
 const SND=`(SELECT sources->'dk'->>'snapshot_id' FROM ${S}.build_log WHERE build_id='${b}')`,NODK=`(${SND} IS NULL)`;
 const SNDM=`(SELECT sources->'dkmp'->>'snapshot_id' FROM ${S}.build_log WHERE build_id='${b}')`;
 const SNN=`(SELECT sources->'nl'->>'snapshot_id' FROM ${S}.build_log WHERE build_id='${b}')`,NONL=`(${SNN} IS NULL)`;
 const REL=`(SELECT sources->'gb'->>'release_sha256' FROM ${S}.build_log WHERE build_id='${b}')`;
 const SNAP=`(SELECT sources->'it'->>'snapshot_id' FROM ${S}.build_log WHERE build_id='${b}')`;
 const SNF=`(SELECT jsonb_array_elements_text(sources->'fr'->'snapshot_ids') FROM ${S}.build_log WHERE build_id='${b}')`,FL=`${S}.fr_line_${b}`;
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
   `NOT EXISTS(SELECT 1 FROM ${I} i JOIN ${P} p USING(country,presentation_id) WHERE i.country='IT' AND i.amount IS NOT NULL AND position(translate(i.amount_text,' ,.'||chr(160)||chr(9),'') IN translate(upper(p.strength_text),' ,.'||chr(160)||chr(9),''))=0)
    AND NOT EXISTS(SELECT 1 FROM ${I} i WHERE i.country='IT' AND i.amount IS NOT NULL AND replace((regexp_match(i.amount_text,'[0-9]+(?:[.,][0-9]+)?'))[1],',','.')::numeric<>i.amount)
    AND NOT EXISTS(SELECT 1 FROM ${I} i JOIN ${P} p USING(country,presentation_id) JOIN ${X} x ON x.descr=p.strength_text WHERE i.country='IT' AND i.amount IS NOT NULL AND x.pattern NOT LIKE '%figure with a full stop read by two models%' AND position(translate(i.amount_text,' '||chr(160)||chr(9),'') IN translate(upper(p.strength_text),' '||chr(160)||chr(9),''))=0)`,
   `SELECT count(*)||' Italian amounts checked' FROM ${I} WHERE country='IT' AND amount IS NOT NULL`),
  row('6b','UK: every amount equals the NHS numerator it was copied from',
   `NOT EXISTS(SELECT 1 FROM ${I} WHERE country='GB' AND amount IS NOT NULL AND split_part(amount_text,' ',1)::numeric<>amount)`,
   `SELECT count(*)||' UK amounts checked' FROM ${I} WHERE country='GB' AND amount IS NOT NULL`),
  row('7','Every Italian AIC has 9 digits (no leading zero lost)',
   `NOT EXISTS(SELECT 1 FROM ${P} WHERE country='IT' AND presentation_id !~ '^[0-9]{9}$')`,
   `SELECT count(*) FILTER (WHERE presentation_id LIKE '0%')||' AICs start with zero' FROM ${P} WHERE country='IT'`),
  row('8','No row comes from a release or snapshot other than the ones this build is pinned to',
   `NOT EXISTS(SELECT 1 FROM ${P} WHERE source_snapshot NOT IN (SELECT sources->'gb'->>'release_id' FROM ${S}.build_log WHERE build_id='${b}' UNION ALL SELECT ${SNAP} UNION ALL SELECT jsonb_array_elements_text(coalesce(sources->'fr'->'snapshot_ids','[]'::jsonb)) FROM ${S}.build_log WHERE build_id='${b}' UNION ALL SELECT coalesce(sources->'us'->>'snapshot_id','') FROM ${S}.build_log WHERE build_id='${b}' UNION ALL SELECT coalesce(sources->'es'->>'snapshot_id','') FROM ${S}.build_log WHERE build_id='${b}' UNION ALL SELECT coalesce(sources->'be'->>'snapshot_id','') FROM ${S}.build_log WHERE build_id='${b}' UNION ALL SELECT coalesce(sources->'cz'->>'snapshot_id','') FROM ${S}.build_log WHERE build_id='${b}' UNION ALL SELECT coalesce(sources->'at'->>'snapshot_id','') FROM ${S}.build_log WHERE build_id='${b}' UNION ALL SELECT coalesce(sources->'dk'->>'snapshot_id','') FROM ${S}.build_log WHERE build_id='${b}' UNION ALL SELECT coalesce(sources->'nl'->>'snapshot_id','') FROM ${S}.build_log WHERE build_id='${b}' UNION ALL SELECT coalesce(sources->'ca'->>'snapshot_id','') FROM ${S}.build_log WHERE build_id='${b}'))`,
   `SELECT string_agg(DISTINCT source_snapshot,' | ') FROM ${P}`),
  // USA tests apply only to a build that is pinned to a US copy.
  row('U1','USA: one presentation per product of the pinned copy, and one ingredient line per source line of an ordinary medicine',
   `${NOUS} OR ((SELECT count(*) FROM ${P} WHERE country='US')=(SELECT count(*) FROM ${C}.product WHERE snapshot_id=${SNU})
      AND (SELECT count(*) FROM ${I} WHERE country='US')=(SELECT count(*) FROM ${C}.composition c JOIN ${P} p ON p.country='US' AND p.presentation_id=c.product_key AND p.category='medicine' WHERE c.snapshot_id=${SNU} AND trim(c.substance_name)<>''))`,
   `SELECT (SELECT count(*) FROM ${P} WHERE country='US')||' presentations, '||(SELECT count(*) FROM ${I} WHERE country='US')||' ingredient lines'`),
  row('U2','USA read-back: 500 random rows identical to the catalogue, field by field',
   `${NOUS} OR NOT EXISTS(SELECT 1 FROM (SELECT * FROM ${P} WHERE country='US' ORDER BY md5(presentation_id||'${b}') LIMIT 500) p
      LEFT JOIN ${C}.product c ON c.snapshot_id=${SNU} AND c.product_key=p.presentation_id
      WHERE c.product_key IS NULL OR p.name IS DISTINCT FROM coalesce(nullif(trim(c.name),''),'not stated') OR p.company IS DISTINCT FROM nullif(trim(c.holder),'') OR p.forms->0->>'text' IS DISTINCT FROM nullif(c.pharmaceutical_form,'')
        OR p.status->>'application_number' IS DISTINCT FROM c.authorisation_id OR p.status->>'marketing_category' IS DISTINCT FROM c.authorisation_state_raw OR p.status->>'ndc' IS DISTINCT FROM c.national_product_id)`,
   `SELECT '500 rows compared on 6 fields'`),
  row('U3','USA: every amount and unit is the one written in the source text beside it',
   `${NOUS} OR NOT EXISTS(SELECT 1 FROM ${I} i WHERE i.country='US' AND i.amount IS NOT NULL AND (split_part(i.amount_text,' ',1) !~ '^[0-9]*[.]?[0-9]+$' OR split_part(i.amount_text,' ',1)::numeric<>i.amount
      OR lower(split_part(split_part(i.amount_text,' ',2),'/',1)) NOT IN (lower(i.unit_source), CASE i.unit_source WHEN 'mcg' THEN 'ug' WHEN 'IU' THEN '[iu]' END)))`,
   `SELECT count(*) FILTER (WHERE amount IS NOT NULL)||' of '||count(*)||' lines have an amount' FROM ${I} WHERE country='US'`),
  row('U4','USA: no homeopathic product and no product with a missing amount is marked ready',
   `${NOUS} OR NOT EXISTS(SELECT 1 FROM ${P} p WHERE p.country='US' AND p.readiness LIKE 'ready%' AND (p.category<>'medicine' OR NOT EXISTS(SELECT 1 FROM ${I} i WHERE i.country='US' AND i.presentation_id=p.presentation_id)
      OR EXISTS(SELECT 1 FROM ${I} i WHERE i.country='US' AND i.presentation_id=p.presentation_id AND (i.amount IS NULL OR i.unit_source IS NULL))))`,
   `SELECT count(*) FILTER (WHERE readiness LIKE 'ready%')||' of '||count(*)||' ready' FROM ${P} WHERE country='US'`),
  // Canada tests apply only to a build that is pinned to a Canadian copy.
  row('C1','Canada: one presentation per product of the pinned copy, and one ingredient line per source line with a name',
   `${NOCA} OR ((SELECT count(*) FROM ${P} WHERE country='CA')=(SELECT count(*) FROM ${C}.product WHERE snapshot_id=${SNC})
      AND (SELECT count(*) FROM ${I} WHERE country='CA')=(SELECT count(*) FROM ${C}.composition c WHERE c.snapshot_id=${SNC} AND trim(c.substance_name)<>''))`,
   `SELECT (SELECT count(*) FROM ${P} WHERE country='CA')||' presentations, '||(SELECT count(*) FROM ${I} WHERE country='CA')||' ingredient lines'`),
  row('C2','Canada read-back: 500 random rows identical to the catalogue, field by field',
   `${NOCA} OR NOT EXISTS(SELECT 1 FROM (SELECT * FROM ${P} WHERE country='CA' ORDER BY md5(presentation_id||'${b}') LIMIT 500) p
      LEFT JOIN ${C}.product c ON c.snapshot_id=${SNC} AND c.product_key=p.presentation_id
      WHERE c.product_key IS NULL OR p.name IS DISTINCT FROM coalesce(nullif(trim(c.name),''),'not stated') OR p.company IS DISTINCT FROM nullif(trim(c.holder),'') OR p.status->>'din' IS DISTINCT FROM c.national_product_id
        OR p.status->>'status_raw' IS DISTINCT FROM c.marketing_state_raw OR p.status->>'class' IS DISTINCT FROM to_jsonb(c.supply_conditions)->>'class')`,
   `SELECT '500 rows compared on 5 fields'`),
  row('C3','Canada: every amount is the number written in the source text beside it',
   `${NOCA} OR NOT EXISTS(SELECT 1 FROM ${I} i WHERE i.country='CA' AND i.amount IS NOT NULL AND (split_part(i.amount_text,' ',1) !~ '^[0-9]*[.]?[0-9]+$' OR split_part(i.amount_text,' ',1)::numeric<>i.amount))`,
   `SELECT count(*) FILTER (WHERE amount IS NOT NULL)||' of '||count(*)||' lines have an amount' FROM ${I} WHERE country='CA'`),
  row('C4','Canada: no cancelled product, no disinfectant and no product with a missing amount is marked ready',
   `${NOCA} OR NOT EXISTS(SELECT 1 FROM ${P} p WHERE p.country='CA' AND p.readiness LIKE 'ready%' AND (p.status->>'status_raw' NOT IN ('MARKETED','APPROVED','DORMANT') OR p.status->>'class'='Disinfectant'
      OR NOT EXISTS(SELECT 1 FROM ${I} i WHERE i.country='CA' AND i.presentation_id=p.presentation_id) OR EXISTS(SELECT 1 FROM ${I} i WHERE i.country='CA' AND i.presentation_id=p.presentation_id AND (i.amount IS NULL OR i.unit_source IS NULL))))`,
   `SELECT count(*) FILTER (WHERE readiness LIKE 'ready%')||' of '||count(*)||' ready' FROM ${P} WHERE country='CA'`),
  // Spain tests apply only to a build that is pinned to a Spanish copy.
  row('E1','Spain: one presentation per product of the pinned copy, and one ingredient line per line of the first pack of each product',
   `${NOES} OR ((SELECT count(*) FROM ${P} WHERE country='ES')=(SELECT count(*) FROM ${C}.product WHERE snapshot_id=${SNE})
      AND (SELECT count(*) FROM ${I} WHERE country='ES')=(SELECT count(*) FROM ${C}.composition c JOIN ${C}.product p ON p.snapshot_id=c.snapshot_id AND p.product_key=c.product_key AND p.raw_fields->'first_pack'->>'cod_nacion'=c.raw_fields->>'cod_nacion' WHERE c.snapshot_id=${SNE} AND trim(c.substance_name)<>''))`,
   `SELECT (SELECT count(*) FROM ${P} WHERE country='ES')||' presentations, '||(SELECT count(*) FROM ${I} WHERE country='ES')||' ingredient lines'`),
  row('E2','Spain read-back: 500 random rows identical to the catalogue, field by field',
   `${NOES} OR NOT EXISTS(SELECT 1 FROM (SELECT * FROM ${P} WHERE country='ES' ORDER BY md5(presentation_id||'${b}') LIMIT 500) p
      LEFT JOIN ${C}.product c ON c.snapshot_id=${SNE} AND c.product_key=p.presentation_id
      WHERE c.product_key IS NULL OR p.name IS DISTINCT FROM coalesce(nullif(trim(c.name),''),'not stated') OR p.company IS DISTINCT FROM nullif(trim(c.holder),'')
        OR p.status->>'status_raw' IS DISTINCT FROM c.authorisation_state_raw OR p.forms->0->>'text' IS DISTINCT FROM nullif(trim(c.pharmaceutical_form),'') OR p.status->'flags'->>'sw_receta' IS DISTINCT FROM to_jsonb(c.supply_conditions)->>'sw_receta')`,
   `SELECT '500 rows compared on 5 fields'`),
  row('E3','Spain: every amount is the number written in the source text beside it (decimal comma or point; a doubtful 1.000 only as the record itself states it a second time)',
   `${NOES} OR NOT EXISTS(SELECT 1 FROM ${I} i CROSS JOIN LATERAL (SELECT split_part(i.amount_text,' ',1) AS t) t WHERE i.country='ES' AND i.amount IS NOT NULL
      AND i.amount IS DISTINCT FROM ${S}.es_num(t.t) AND NOT (t.t ~ '^[1-9][0-9]{0,2}[.][0-9]{3}$' AND i.amount IN (t.t::numeric, replace(t.t,'.','')::numeric)))`,
   `SELECT count(*) FILTER (WHERE amount IS NOT NULL)||' of '||count(*)||' lines have an amount; '||count(*) FILTER (WHERE amount IS NOT NULL AND split_part(amount_text,' ',1) ~ '^[1-9][0-9]{0,2}[.][0-9]{3}$')||' doubtful numbers read from the second statement, '||count(*) FILTER (WHERE amount IS NULL AND split_part(amount_text,' ',1) ~ '^[1-9][0-9]{0,2}[.][0-9]{3}$')||' left unread' FROM ${I} WHERE country='ES'`),
  row('E4','Spain: no product that is not "Autorizado" and no product with a missing amount is marked ready',
   `${NOES} OR NOT EXISTS(SELECT 1 FROM ${P} p WHERE p.country='ES' AND p.readiness LIKE 'ready%' AND (p.status->>'status_raw' IS DISTINCT FROM 'Autorizado'
      OR NOT EXISTS(SELECT 1 FROM ${I} i WHERE i.country='ES' AND i.presentation_id=p.presentation_id) OR EXISTS(SELECT 1 FROM ${I} i WHERE i.country='ES' AND i.presentation_id=p.presentation_id AND (i.amount IS NULL OR i.unit_source IS NULL))))`,
   `SELECT count(*) FILTER (WHERE readiness LIKE 'ready%')||' of '||count(*)||' ready' FROM ${P} WHERE country='ES'`),
  // Belgium tests apply only to a build that is pinned to a Belgian copy.
  row('B1','Belgium: one presentation per product of the pinned copy, and one ingredient line per active-substance row',
   `${NOBE} OR ((SELECT count(*) FROM ${P} WHERE country='BE')=(SELECT count(*) FROM ${C}.product WHERE snapshot_id=${SNB})
      AND (SELECT count(*) FROM ${I} WHERE country='BE')=(SELECT count(*) FROM ${C}.composition c WHERE c.snapshot_id=${SNB} AND c.component_type_raw='ACTIVE_SUBSTANCE' AND trim(c.substance_name)<>''))`,
   `SELECT (SELECT count(*) FROM ${P} WHERE country='BE')||' presentations, '||(SELECT count(*) FROM ${I} WHERE country='BE')||' ingredient lines'`),
  row('B2','Belgium read-back: 500 random rows identical to the catalogue, field by field',
   `${NOBE} OR NOT EXISTS(SELECT 1 FROM (SELECT * FROM ${P} WHERE country='BE' ORDER BY md5(presentation_id||'${b}') LIMIT 500) p
      LEFT JOIN ${C}.product c ON c.snapshot_id=${SNB} AND c.product_key=p.presentation_id
      WHERE c.product_key IS NULL OR p.name IS DISTINCT FROM coalesce(nullif(trim(c.name),''),'not stated') OR p.company IS DISTINCT FROM nullif(trim(c.holder),'')
        OR p.status->>'status_raw' IS DISTINCT FROM c.authorisation_state_raw OR (c.pharmaceutical_form IS NOT NULL AND p.forms->0->>'text' IS DISTINCT FROM trim(c.pharmaceutical_form))
        OR p.status->>'medicine_type' IS DISTINCT FROM c.raw_fields->>'MedicineType')`,
   `SELECT '500 rows compared on 5 fields'`),
  row('B3','Belgium: every amount is a number the source states for that line (its own amount, or the equivalent amount it gives), and never a range',
   `${NOBE} OR NOT EXISTS(SELECT 1 FROM ${I} i WHERE i.country='BE' AND i.amount IS NOT NULL AND ((i.basis<>'base' AND i.amount_text ~ '^(Between|>=|>|<|<=) ')
      OR NOT EXISTS(SELECT 1 FROM regexp_matches(i.amount_text,'[0-9]+(?:[.][0-9]+)?','g') g(m) WHERE g.m[1]::numeric=i.amount)))`,
   `SELECT count(*) FILTER (WHERE amount IS NOT NULL)||' of '||count(*)||' lines have an amount; '||count(*) FILTER (WHERE amount IS NOT NULL AND basis='base')||' use the equivalent amount the source states' FROM ${I} WHERE country='BE'`),
  row('B4','Belgium: no product that is not AUTHORIZED, no homeopathic product and no product with a missing amount is marked ready',
   `${NOBE} OR NOT EXISTS(SELECT 1 FROM ${P} p WHERE p.country='BE' AND p.readiness LIKE 'ready%' AND (p.status->>'status_raw' IS DISTINCT FROM 'AUTHORIZED' OR p.category='homeopathic'
      OR NOT EXISTS(SELECT 1 FROM ${I} i WHERE i.country='BE' AND i.presentation_id=p.presentation_id) OR EXISTS(SELECT 1 FROM ${I} i WHERE i.country='BE' AND i.presentation_id=p.presentation_id AND (i.amount IS NULL OR i.unit_source IS NULL))))`,
   `SELECT count(*) FILTER (WHERE readiness LIKE 'ready%')||' of '||count(*)||' ready' FROM ${P} WHERE country='BE'`),
  // Czech tests apply only to a build that is pinned to a Czech copy.
  row('Z1','Czechia: every SÚKL code of the pinned copy belongs to exactly one presentation, and each presentation has one line per active-substance row of its own code',
   `${NOCZ} OR ((SELECT count(*) FROM ${S}.cz_code_${b})=(SELECT count(*) FROM ${C}.product WHERE snapshot_id=${SNZ})
      AND (SELECT count(*) FROM ${P} WHERE country='CZ')=(SELECT count(DISTINCT presentation_id) FROM ${S}.cz_code_${b})
      AND NOT EXISTS(SELECT 1 FROM ${P} p WHERE p.country='CZ' AND NOT EXISTS(SELECT 1 FROM ${S}.cz_code_${b} m WHERE m.code=p.presentation_id AND m.presentation_id=p.presentation_id))
      AND (SELECT count(*) FROM ${I} WHERE country='CZ')=(SELECT count(*) FROM ${C}.composition c JOIN ${P} p ON p.country='CZ' AND p.presentation_id=c.product_key WHERE c.snapshot_id=${SNZ} AND c.component_type_raw='L' AND c.raw_fields->>'SQ' ~ '^[0-9]+$' AND trim(coalesce(nullif(c.raw_fields->'names'->>'NAZEV_EN',''),c.substance_name))<>''))`,
   `SELECT (SELECT count(*) FROM ${S}.cz_code_${b})||' codes in '||(SELECT count(*) FROM ${P} WHERE country='CZ')||' presentations, '||(SELECT count(*) FROM ${I} WHERE country='CZ')||' ingredient lines'`),
  row('Z2','Czechia: the codes gathered into one presentation agree on name, strength text, form, route, holder and registration state (500 random presentations)',
   `${NOCZ} OR NOT EXISTS(SELECT 1 FROM (SELECT presentation_id FROM ${P} WHERE country='CZ' ORDER BY md5(presentation_id||'${b}') LIMIT 500) p
      JOIN ${S}.cz_code_${b} m USING(presentation_id) JOIN ${C}.product c ON c.snapshot_id=${SNZ} AND c.product_key=m.code JOIN ${C}.product r ON r.snapshot_id=${SNZ} AND r.product_key=m.presentation_id
      WHERE c.name IS DISTINCT FROM r.name OR c.raw_fields->'row'->>'SILA' IS DISTINCT FROM r.raw_fields->'row'->>'SILA' OR c.raw_fields->'row'->>'FORMA' IS DISTINCT FROM r.raw_fields->'row'->>'FORMA'
        OR c.raw_fields->'row'->>'CESTA' IS DISTINCT FROM r.raw_fields->'row'->>'CESTA' OR c.holder IS DISTINCT FROM r.holder OR c.authorisation_state_raw IS DISTINCT FROM r.authorisation_state_raw)`,
   `SELECT '500 presentations compared with all their codes on 6 fields'`),
  row('Z3','Czechia: every amount is a number written in the strength text of the product itself (thousand and million units written out)',
   `${NOCZ} OR NOT EXISTS(SELECT 1 FROM ${I} i JOIN ${P} p USING(country,presentation_id) WHERE i.country='CZ' AND i.amount IS NOT NULL
      AND NOT EXISTS(SELECT 1 FROM regexp_matches(replace(coalesce(p.status->>'sila',''),',','.'),'[0-9]+(?:[.][0-9]+)?','g') g(m) WHERE g.m[1]::numeric=i.amount OR (i.unit_source IN ('IU','unit') AND g.m[1]::numeric*1000 IN (i.amount,i.amount/1000))))`,
   `SELECT count(*) FILTER (WHERE amount IS NOT NULL)||' of '||count(*)||' lines have an amount; '||count(*) FILTER (WHERE amount IS NOT NULL AND basis='base')||' use the corresponding amount the source lists' FROM ${I} WHERE country='CZ'`),
  row('Z4','Czechia: only registered products (states R and B) with every amount read, and no homeopathic product, are marked ready',
   `${NOCZ} OR NOT EXISTS(SELECT 1 FROM ${P} p WHERE p.country='CZ' AND p.readiness LIKE 'ready%' AND (coalesce(p.status->>'reg','') NOT IN ('R','B') OR p.category='homeopathic'
      OR NOT EXISTS(SELECT 1 FROM ${I} i WHERE i.country='CZ' AND i.presentation_id=p.presentation_id) OR EXISTS(SELECT 1 FROM ${I} i WHERE i.country='CZ' AND i.presentation_id=p.presentation_id AND (i.amount IS NULL OR i.unit_source IS NULL))))`,
   `SELECT count(*) FILTER (WHERE readiness LIKE 'ready%')||' of '||count(*)||' ready' FROM ${P} WHERE country='CZ'`),
  // Austrian tests apply only to a build that is pinned to an Austrian copy.
  row('A1','Austria: one presentation per product of the pinned copy, and every product with a substance text has at least one ingredient line',
   `${NOAT} OR ((SELECT count(*) FROM ${P} WHERE country='AT')=(SELECT count(*) FROM ${C}.product WHERE snapshot_id=${SNA})
      AND NOT EXISTS(SELECT 1 FROM ${P} p WHERE p.country='AT' AND p.substance_text IS NOT NULL AND NOT EXISTS(SELECT 1 FROM ${I} i WHERE i.country='AT' AND i.presentation_id=p.presentation_id)))`,
   `SELECT (SELECT count(*) FROM ${P} WHERE country='AT')||' presentations, '||(SELECT count(*) FROM ${I} WHERE country='AT')||' ingredient lines'`),
  row('A2','Austria: the substance names of a product, joined with commas in their order, give back the register text exactly',
   `${NOAT} OR NOT EXISTS(SELECT 1 FROM ${P} p WHERE p.country='AT' AND p.substance_text IS NOT NULL
      AND (SELECT string_agg(i.substance_source,', ' ORDER BY i.ordinal) FROM ${I} i WHERE i.country='AT' AND i.presentation_id=p.presentation_id) IS DISTINCT FROM p.substance_text)`,
   `SELECT count(*) FILTER (WHERE n>1)||' products with several substances; '||count(*)||' with ingredient lines' FROM (SELECT presentation_id, count(*) n FROM ${I} WHERE country='AT' GROUP BY 1) t`),
  row('A3',"Austria: every amount is a figure of the register's strength field (or, where that field is empty, the one amount in the name), and the product's own name states the same figure with a unit",
   `${NOAT} OR NOT EXISTS(SELECT 1 FROM ${P} p CROSS JOIN LATERAL (SELECT (i.amount)::numeric AS amount FROM ${I} i WHERE i.country='AT' AND i.presentation_id=p.presentation_id AND i.amount IS NOT NULL
         UNION ALL SELECT (a->>'amount')::numeric FROM jsonb_array_elements(coalesce(p.amount_set,'[]'::jsonb)) a) x
      WHERE p.country='AT' AND ((coalesce(trim(p.status->>'staerke'),'') NOT IN ('','-') AND NOT EXISTS(SELECT 1 FROM regexp_matches(replace(p.status->>'staerke',chr(160),' '),'[0-9]+(?:[. ][0-9]{3})*(?:,[0-9]+)?|[0-9]+[.][0-9]+','g') g WHERE (${S}.at_num(g[1]))[1] IN (x.amount,x.amount/1000,x.amount/1000000)))
        OR (coalesce(trim(p.status->>'staerke'),'') IN ('','-') AND jsonb_array_length(${S}.at_toks(p.name))<>1)
        OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(${S}.at_toks(p.name)) y WHERE (y->>0)::numeric IN (x.amount,x.amount*1000,x.amount/1000))))`,
   `SELECT count(*) FILTER (WHERE amount IS NOT NULL)||' of '||count(*)||' lines have their own amount' FROM ${I} WHERE country='AT'`),
  row('A4','Austria: no homeopathic product, no product without substance and no product whose substance list could not be separated is marked ready',
   `${NOAT} OR NOT EXISTS(SELECT 1 FROM ${P} p WHERE p.country='AT' AND p.readiness LIKE 'ready%' AND (p.category='homeopathic' OR p.substance_text IS NULL
      OR (p.readiness='ready' AND EXISTS(SELECT 1 FROM ${I} i WHERE i.country='AT' AND i.presentation_id=p.presentation_id AND (i.amount IS NULL OR i.unit_source IS NULL)))
      OR (p.readiness LIKE 'ready (pairing%' AND jsonb_array_length(coalesce(p.amount_set,'[]'::jsonb))<>(SELECT count(*) FROM ${I} i WHERE i.country='AT' AND i.presentation_id=p.presentation_id))))`,
   `SELECT count(*) FILTER (WHERE readiness='ready')||' ready, '||count(*) FILTER (WHERE readiness LIKE 'ready (pairing%')||' ready with pairing not stated, of '||count(*) FROM ${P} WHERE country='AT'`),
  // Danish tests apply only to a build that is pinned to a Danish copy.
  row('D1','Denmark: one presentation per product of the pinned copy, and every product with a substance text has at least one ingredient line',
   `${NODK} OR ((SELECT count(*) FROM ${P} WHERE country='DK')=(SELECT count(*) FROM ${C}.product WHERE snapshot_id=${SND})
      AND NOT EXISTS(SELECT 1 FROM ${P} p WHERE p.country='DK' AND p.substance_text IS NOT NULL AND NOT EXISTS(SELECT 1 FROM ${I} i WHERE i.country='DK' AND i.presentation_id=p.presentation_id)))`,
   `SELECT (SELECT count(*) FROM ${P} WHERE country='DK')||' presentations, '||(SELECT count(*) FROM ${I} WHERE country='DK')||' ingredient lines'`),
  row('D2','Denmark: the substance names of a product, joined with commas in their order, give back the list text exactly',
   `${NODK} OR NOT EXISTS(SELECT 1 FROM ${P} p WHERE p.country='DK' AND p.substance_text IS NOT NULL
      AND (SELECT string_agg(i.substance_source,', ' ORDER BY i.ordinal) FROM ${I} i WHERE i.country='DK' AND i.presentation_id=p.presentation_id) IS DISTINCT FROM p.substance_text)`,
   `SELECT count(*) FILTER (WHERE n>1)||' products with several substances; '||count(*)||' with ingredient lines' FROM (SELECT presentation_id, count(*) n FROM ${I} WHERE country='DK' GROUP BY 1) t`),
  row('D3',"Denmark: every amount is a figure of the list's strength text",
   `${NODK} OR NOT EXISTS(SELECT 1 FROM ${P} p CROSS JOIN LATERAL (SELECT (i.amount)::numeric AS amount FROM ${I} i WHERE i.country='DK' AND i.presentation_id=p.presentation_id AND i.amount IS NOT NULL
         UNION ALL SELECT (a->>'amount')::numeric FROM jsonb_array_elements(coalesce(p.amount_set,'[]'::jsonb)) a) x
      WHERE p.country='DK' AND NOT EXISTS(SELECT 1 FROM regexp_matches(replace(coalesce(p.strength_text,''),chr(160),' '),'[0-9]+(?:[. ][0-9]{3})*(?:,[0-9]+)?|[0-9]+[.][0-9]+','g') g WHERE (${S}.at_num(g[1]))[1] IN (x.amount,x.amount/1000000)))`,
   `SELECT count(*) FILTER (WHERE amount IS NOT NULL)||' of '||count(*)||' lines have their own amount' FROM ${I} WHERE country='DK'`),
  row('D4','Denmark: no product without substance, without strength, or whose substance list could not be separated is marked ready, and a ready product has an amount and a unit for every substance',
   `${NODK} OR NOT EXISTS(SELECT 1 FROM ${P} p WHERE p.country='DK' AND p.readiness LIKE 'ready%' AND (p.substance_text IS NULL OR p.strength_text IS NULL OR length(p.substance_text)>=255
      OR (p.readiness='ready' AND EXISTS(SELECT 1 FROM ${I} i WHERE i.country='DK' AND i.presentation_id=p.presentation_id AND (i.amount IS NULL OR i.unit_source IS NULL)))
      OR (p.readiness LIKE 'ready (pairing%' AND jsonb_array_length(coalesce(p.amount_set,'[]'::jsonb))<>(SELECT count(*) FROM ${I} i WHERE i.country='DK' AND i.presentation_id=p.presentation_id))))`,
   `SELECT count(*) FILTER (WHERE readiness='ready')||' ready, '||count(*) FILTER (WHERE readiness LIKE 'ready (pairing%')||' ready with pairing not stated, of '||count(*) FROM ${P} WHERE country='DK'`),
  row('D5','Denmark: a dispensing group is shown only for a medicine marked as in the price list or named on the over-the-counter list, and every pack number shown carries the group the price-site copy gives it',
   `${NODK} OR to_regclass('${S}.gpack_${b}') IS NULL OR (NOT EXISTS(SELECT 1 FROM ${S}.gpack_${b} g JOIN ${P} p ON p.country='DK' AND p.presentation_id=g.presentation_id
        WHERE g.country='DK' AND g.legal_source<>'not stated' AND p.status->>'marketing_state_raw'<>'Er i Medicinpriser: Ja' AND jsonb_array_length(p.status->'legal_terms')=0)
      AND NOT EXISTS(SELECT 1 FROM ${S}.gpack_${b} g WHERE g.country='DK' AND g.pack_id ~ '^[0-9]{6}$'
        AND NOT EXISTS(SELECT 1 FROM ${C}.product m WHERE m.snapshot_id=${SNDM} AND m.product_key=g.pack_id AND 'Udleveringsgruppe '||(m.raw_fields->>'Udleveringsgruppe')=g.legal_source))
      AND NOT EXISTS(SELECT 1 FROM ${P} p WHERE p.country='DK' AND NOT EXISTS(SELECT 1 FROM ${S}.gpack_${b} g WHERE g.country='DK' AND g.presentation_id=p.presentation_id)))`,
   `SELECT count(DISTINCT presentation_id) FILTER (WHERE legal_source<>'not stated')||' medicines with a dispensing group, '||count(*) FILTER (WHERE pack_id ~ '^[0-9]{6}$')||' packs listed' FROM ${S}.gpack_${b} WHERE country='DK'`),
  // Dutch tests apply only to a build that is pinned to a Dutch copy.
  row('N1','Netherlands: one presentation per line of the pinned copy, and every medicine with a substance text has at least one ingredient line',
   `${NONL} OR ((SELECT count(*) FROM ${P} WHERE country='NL')=(SELECT count(*) FROM ${C}.product WHERE snapshot_id=${SNN})
      AND NOT EXISTS(SELECT 1 FROM ${P} p WHERE p.country='NL' AND p.substance_text IS NOT NULL AND NOT EXISTS(SELECT 1 FROM ${I} i WHERE i.country='NL' AND i.presentation_id=p.presentation_id)))`,
   `SELECT (SELECT count(*) FROM ${P} WHERE country='NL')||' presentations, '||(SELECT count(*) FROM ${I} WHERE country='NL')||' ingredient lines'`),
  row('N2','Netherlands: every ingredient name is one of the names the file lists for that medicine, and no name of the file is missing (as the substance or as what it corresponds to)',
   `${NONL} OR NOT EXISTS(SELECT 1 FROM ${P} p WHERE p.country='NL' AND p.substance_text IS NOT NULL AND (
      EXISTS(SELECT 1 FROM ${I} i WHERE i.country='NL' AND i.presentation_id=p.presentation_id AND NOT EXISTS(SELECT 1 FROM unnest(string_to_array(p.substance_text,'#')) x WHERE regexp_replace(trim(x),'\\s+',' ','g')=i.substance_source))
      OR EXISTS(SELECT 1 FROM unnest(string_to_array(p.substance_text,'#')) x WHERE trim(x)<>'' AND NOT EXISTS(SELECT 1 FROM ${I} i WHERE i.country='NL' AND i.presentation_id=p.presentation_id AND regexp_replace(trim(x),'\\s+',' ','g') IN (i.substance_source,i.basis_substance_source)))))`,
   `SELECT count(*) FILTER (WHERE n>1)||' medicines with several substances; '||count(*)||' with ingredient lines' FROM (SELECT presentation_id, count(*) n FROM ${I} WHERE country='NL' GROUP BY 1) t`),
  row('N3','Netherlands: an amount is shown only for a medicine read from its page, and the figure stands in the page text of that line',
   `${NONL} OR NOT EXISTS(SELECT 1 FROM ${I} i JOIN ${P} p ON p.country='NL' AND p.presentation_id=i.presentation_id WHERE i.country='NL' AND i.amount IS NOT NULL
      AND (p.readiness<>'ready' OR i.basis NOT IN ('base','ingredient') OR i.amount_text NOT LIKE 'page: %' OR (i.basis='base' AND i.basis_substance_source IS NULL)
        OR NOT EXISTS(SELECT 1 FROM regexp_matches(i.amount_text,'[0-9]+(?:[.][0-9]{3})*(?:,[0-9]+)?','g') g WHERE (${S}.at_num(g[1]))[1] IN (i.amount,i.amount/1000,i.amount/1000000))))`,
   `SELECT count(*) FILTER (WHERE readiness='ready')||' ready of '||count(*)||'; '||(SELECT count(*) FILTER (WHERE basis='base')||' lines on the corresponding amount, '||count(*) FILTER (WHERE basis='ingredient')||' on the amount as listed' FROM ${I} WHERE country='NL' AND amount IS NOT NULL) FROM ${P} WHERE country='NL'`),
  row('N4','Netherlands: every medicine has its supply status as the file lists it, and a category is mapped only from the four categories of the regulator',
   `${NONL} OR to_regclass('${S}.gpack_${b}') IS NULL OR (NOT EXISTS(SELECT 1 FROM ${P} p WHERE p.country='NL' AND NOT EXISTS(SELECT 1 FROM ${S}.gpack_${b} g WHERE g.country='NL' AND g.presentation_id=p.presentation_id))
      AND NOT EXISTS(SELECT 1 FROM ${S}.gpack_${b} g JOIN ${P} p ON p.country='NL' AND p.presentation_id=g.presentation_id WHERE g.country='NL'
          AND ((g.legal_std<>'not stated' AND g.legal_source NOT IN ('Uitsluitend recept','Uitsluitend apotheek of drogist','Uitsluitend apotheek','Algemene verkoop'))
            OR (g.legal_source<>'not stated' AND position(g.legal_source IN coalesce(p.status->>'legal',''))=0))))`,
   `SELECT string_agg(legal_std||' '||n, '; ' ORDER BY n DESC) FROM (SELECT legal_std, count(*) n FROM ${S}.gpack_${b} WHERE country='NL' GROUP BY 1) t`),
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
  row('F1','France: presentations equal the products in the pinned snapshots',
   `(SELECT count(*) FROM ${P} WHERE country='FR')=(SELECT count(*) FROM ${C}.product WHERE snapshot_id IN ${SNF})`,
   `SELECT (SELECT count(*) FROM ${P} WHERE country='FR')||' built; '||(SELECT count(*) FROM ${C}.product WHERE snapshot_id IN ${SNF})||' in the snapshots'`),
  row('F2','France read-back: 500 random rows identical to the catalogue, field by field',
   `NOT EXISTS(SELECT 1 FROM (SELECT * FROM ${P} WHERE country='FR' ORDER BY md5(presentation_id||'${b}') LIMIT 500) p LEFT JOIN ${C}.product k ON k.snapshot_id=p.source_snapshot AND k.product_key=p.presentation_id
      WHERE k.product_key IS NULL OR p.name IS DISTINCT FROM k.name OR p.company IS DISTINCT FROM nullif(trim(k.holder),'') OR p.forms->0->>'text' IS DISTINCT FROM nullif(k.pharmaceutical_form,'')
       OR p.status->>'authorisation_state_raw' IS DISTINCT FROM k.authorisation_state_raw OR p.status->>'marketing_state_raw' IS DISTINCT FROM k.marketing_state_raw OR p.source_hash !~ '^[0-9a-f]{64}$')`,
   `SELECT '500 rows compared on 6 fields'`),
  row('F3','France: every amount is the number written in the source field beside it',
   `NOT EXISTS(SELECT 1 FROM ${I} i WHERE i.country='FR' AND i.amount IS NOT NULL AND replace(replace((regexp_match(i.amount_text,'^[0-9][0-9 ]*(?:[.,][0-9]+)?'))[1],' ',''),',','.')::numeric<>i.amount)`,
   `SELECT count(*)||' French amounts checked' FROM ${I} WHERE country='FR' AND amount IS NOT NULL`),
  row('F4','France: every ingredient line with an amount comes from one substance row, with at most one linked base row',
   `NOT EXISTS(SELECT 1 FROM ${I} i WHERE i.country='FR' AND i.amount IS NOT NULL AND i.ordinal>=1000) AND NOT EXISTS(SELECT 1 FROM ${FL} WHERE clean AND (sa<>1 OR ft>1))`,
   `SELECT count(*) FILTER (WHERE basis='base')||' lines on the base, '||count(*) FILTER (WHERE basis='ingredient')||' on the substance as named, '||count(*) FILTER (WHERE basis='not stated')||' with no amount' FROM ${I} WHERE country='FR'`),
  row('F5','France: no homeopathic or non-active product is marked ready',
   `NOT EXISTS(SELECT 1 FROM ${P} WHERE country='FR' AND readiness='ready' AND (category='homeopathic' OR status->>'authorisation_state' IS DISTINCT FROM 'active'))`,
   `SELECT string_agg(readiness||': '||n,' | ' ORDER BY n DESC) FROM (SELECT left(readiness,60) readiness, count(*) n FROM ${P} WHERE country='FR' GROUP BY 1) t`),
  row('F6','Known answer: France 69514954 (eletriptan) names the hydrobromide and gives 40 mg of the base',
   `EXISTS(SELECT 1 FROM ${I} WHERE country='FR' AND presentation_id='69514954' AND basis='base' AND amount=40 AND unit_source='mg' AND basis_substance_source='ÉLÉTRIPTAN')`,
   `SELECT string_agg(substance_source||' | '||coalesce(basis_substance_source,'-')||' | '||coalesce(amount_text,'-')||' | '||basis,' ; ') FROM ${I} WHERE country='FR' AND presentation_id='69514954'`),
  row('C2','Strength reader: every stored reading is either ok with amounts or a stated reason',
   `NOT EXISTS(SELECT 1 FROM ${X} WHERE (status='ok') <> (jsonb_array_length(amounts)>0))`,
   `SELECT count(*)||' distinct descriptions read, '||count(*) FILTER (WHERE status='ok')||' ok' FROM ${X}`),
 ];
}


// ---------------------------------------------------------------------------------------------
// Variants, the matching keys and the website interface (version 1). No AI. All rules are general:
// they read facts recorded per source (pairing stated or not, basis stated or not), never a country name.
function variantSteps(b:string):Record<string,string[]>{
 const P=`${S}.presentation_${b}`,I=`${S}.ingredient_${b}`,X=`${S}.it_strength_${b}`,G=`${S}.stg_uk_${b}`;
 const V=`${S}.variant_${b}`,L=`${S}.vline_${b}`,T=`${S}.vterm_${b}`,K=`${S}.uk_pack_${b}`,PV=`${S}.pv_${b}`,VOC=`${S}.vocabulary`,CS=`${S}.country_source`;
 const MASS=`WHEN 'mg' THEN 1 WHEN 'milligram' THEN 1 WHEN 'g' THEN 1000 WHEN 'gram' THEN 1000 WHEN 'mcg' THEN 0.001 WHEN 'microgram' THEN 0.001 WHEN 'ng' THEN 0.000001 WHEN 'nanogram' THEN 0.000001 WHEN 'kg' THEN 1000000 WHEN 'kilogram' THEN 1000000`;
 const VOL=`WHEN 'ml' THEN 1 WHEN 'l' THEN 1000 WHEN 'litre' THEN 1000 WHEN 'liter' THEN 1000 WHEN 'microlitre' THEN 0.001`;
 return {
  prep:[
   `CREATE TABLE IF NOT EXISTS ${CS}(country text PRIMARY KEY, source_system text NOT NULL, source_name text NOT NULL, source_licence text NOT NULL, attribution_text text NOT NULL, default_category text, marks_homeopathic boolean NOT NULL, variant_is_presentation boolean NOT NULL, pharmacist_languages text[] NOT NULL, pharmacist_languages_source text NOT NULL, status text NOT NULL DEFAULT 'in preparation')`,
   `INSERT INTO ${CS} VALUES
     ('GB','GB-dmd','NHS dictionary of medicines and devices (dm+d), NHS Business Services Authority','Open Government Licence v3.0','Contains public sector information licensed under the Open Government Licence v3.0. Source: NHS dictionary of medicines and devices (dm+d), NHSBSA.',NULL,false,true,ARRAY['en'],'general reference (official language of the country); not taken from the medicines source','in preparation'),
     ('IT','IT-AIFA','AIFA, Anagrafica dei farmaci (confezioni e fornitura)','Creative Commons Attribution 4.0 (CC BY 4.0), as stated by AIFA for its open data','Fonte: Agenzia Italiana del Farmaco (AIFA), dati aperti, licenza CC BY 4.0.','human medicine',true,false,ARRAY['it'],'general reference (official language of the country); not taken from the medicines source','in preparation'),
     ('FR','FR-BDPM','Base de données publique des médicaments (BDPM; ANSM, HAS, UNCAM), with the ANSM Répertoire des spécialités pharmaceutiques for authorised products the BDPM does not list','Licence terms on the BDPM download page: free to reproduce, redistribute and exploit the data; do not alter it or distort its meaning; cite the source and its update date; no official endorsement implied; keep the copy up to date','Source : base de données publique des médicaments (https://base-donnees-publique.medicaments.gouv.fr), ANSM, HAS, UNCAM. Cette mention ne confère aucun caractère officiel à la réutilisation de ces données.','human medicine',true,true,ARRAY['fr'],'general reference (official language of the country); not taken from the medicines source','in preparation'),
     ('US','US-NDC','FDA National Drug Code (NDC) Directory, finished drug products, U.S. Food and Drug Administration','Public domain: FDA states that information on its website is in the public domain and may be used freely without permission; credit to FDA as the source is appreciated (FDA website policies, checked 7 Dec 2026)','Source: U.S. Food and Drug Administration, National Drug Code Directory. FDA has not reviewed or endorsed this use of its data.','human medicine',true,true,ARRAY['en'],'general reference (official language of the country); not taken from the medicines source','in preparation'),
     ('CA','CA-DPD','Drug Product Database (DPD) data extract, Health Canada','Open Government Licence - Canada (stated for this dataset on the Government of Canada open-data portal)','Contains information licensed under the Open Government Licence - Canada. Source: Health Canada, Drug Product Database.',NULL,false,true,ARRAY['en','fr'],'general reference (official languages of the country); not taken from the medicines source','in preparation'),
     ('ES','ES-NOM','Nomenclátor de prescripción, Agencia Española de Medicamentos y Productos Sanitarios (AEMPS)','AEMPS legal notice for the Nomenclátor de prescripción: free access; every use must carry the stated source wording and the date the information was obtained; data that has been changed must not be attributed to AEMPS; the notice also speaks of private copies not passed on to third parties, on which confirmation has been requested from AEMPS','Fuente de la información: Agencia Española de Medicamentos y Productos Sanitarios www.aemps.gob.es','human medicine',false,true,ARRAY['es'],'general reference (official language of the country); not taken from the medicines source','in preparation'),
     ('BE','BE-SAM','SAM (Source Authentique des Médicaments / Authentieke Bron Geneesmiddelen), eHealth platform, with data of the FAMHP, the NIHDI and the BCFI','SAM is made available as open data through the eHealth platform (statement of the FAMHP on its page "Authentic Source of Medicines (SAM)"); the export is public, without access control; no further written terms of reuse were found on the FAMHP page or the SAM portal (seen by the owner, 8 Dec 2026)','Source: SAM, the authentic source of medicines in Belgium (FAMHP, NIHDI, BCFI; eHealth platform).','human medicine',true,true,ARRAY['nl','fr','de'],'general reference (official languages of the country); not taken from the medicines source','in preparation'),
     ('CZ','CZ-SUKL','Databáze léčivých přípravků (DLP), Státní ústav pro kontrolu léčiv (SÚKL), open data','SÚKL open-data terms of use: sharing and use allowed, commercial use included; SÚKL must be named as the source without suggesting its support; the data may only be used in a way that does not change its meaning','Zdroj dat: SÚKL (Státní ústav pro kontrolu léčiv), otevřená data.','human medicine',true,true,ARRAY['cs'],'general reference (official language of the country); not taken from the medicines source','in preparation'),
     ('AT','AT-BASG','Medikamente Info Austria (Arzneispezialitätenregister), Bundesamt für Sicherheit im Gesundheitswesen (BASG) / AGES Medizinmarktaufsicht','BASG / AGES terms of use (Nutzungshinweise, last changed 14 Sep 2026): data that is downloaded and reused must not be changed in its content, and reuse is at the user''s own risk; parts of the data come from catalogues of the Apothekerverlag, the EMA (SPOR) and the EDQM, whose own terms apply; written confirmation for display on a public website is to be requested from BASG','Quelle: Medikamente Info Austria, Bundesamt für Sicherheit im Gesundheitswesen (BASG) / AGES Medizinmarktaufsicht.','human medicine',true,true,ARRAY['de'],'general reference (official language of the country); not taken from the medicines source','in preparation'),
     ('DK','DK-DKMA','Godkendte lægemidler (list of authorised medicines) and the list of over-the-counter medicines sold outside pharmacies, Lægemiddelstyrelsen (Danish Medicines Agency)','Danish Medicines Agency copyright notice (dated 12 February 2016): the contents of the website and the Agency''s publications may be used and quoted when the Danish Medicines Agency is expressly acknowledged as the source; the Agency''s logo may not be used; the notice does not speak about data files specifically','Kilde: Lægemiddelstyrelsen (Danish Medicines Agency), laegemiddelstyrelsen.dk.','human medicine',false,true,ARRAY['da'],'general reference (official language of the country); not taken from the medicines source','in preparation'),
     ('NL','NL-CBG','Geneesmiddeleninformatiebank, data file (metadata.csv), College ter Beoordeling van Geneesmiddelen (CBG, Medicines Evaluation Board)','CBG copyright page (https://www.cbg-meb.nl/service/copyright, seen 9 Dec 2026): the website is under the Creative Commons zero declaration (CC0 1.0), except where a text states that copyright applies; the medicines database has its own address and offers the data file on its front page without a separate licence statement','Bron: College ter Beoordeling van Geneesmiddelen (CBG), Geneesmiddeleninformatiebank.','human medicine',true,true,ARRAY['nl'],'general reference (official language of the country); not taken from the medicines source','in preparation')
    ON CONFLICT (country) DO UPDATE SET source_system=EXCLUDED.source_system, source_name=EXCLUDED.source_name, source_licence=EXCLUDED.source_licence, attribution_text=EXCLUDED.attribution_text, default_category=EXCLUDED.default_category, marks_homeopathic=EXCLUDED.marks_homeopathic, variant_is_presentation=EXCLUDED.variant_is_presentation, pharmacist_languages=EXCLUDED.pharmacist_languages, pharmacist_languages_source=EXCLUDED.pharmacist_languages_source`,
   `CREATE TABLE IF NOT EXISTS ${S}.inn_alias(inn text PRIMARY KEY, answer_a text, answer_b text, canonical text, applied boolean NOT NULL DEFAULT false, updated_at timestamptz NOT NULL DEFAULT now())`,
   `CREATE TABLE IF NOT EXISTS ${S}.form_route(source_system text NOT NULL, form_term text NOT NULL, route_text text NOT NULL, answer_a text, answer_b text, form text, updated_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(source_system,form_term,route_text))`,
   `CREATE TABLE IF NOT EXISTS ${S}.status_map(source_system text NOT NULL, source_term text NOT NULL, marketing_status text NOT NULL, PRIMARY KEY(source_system,source_term))`,
   `INSERT INTO ${S}.status_map VALUES ('FR-BDPM','Commercialisée','marketed'),('FR-BDPM','Non commercialisée','not marketed') ON CONFLICT DO NOTHING`,
   `INSERT INTO ${S}.status_map VALUES ('CA-DPD','MARKETED','marketed'),('CA-DPD','APPROVED','not marketed'),('CA-DPD','DORMANT','not marketed'),('CA-DPD','CANCELLED PRE MARKET','not marketed'),('CA-DPD','CANCELLED POST MARKET','not marketed'),('CA-DPD','CANCELLED (UNRETURNED ANNUAL)','not marketed'),('CA-DPD','CANCELLED (SAFETY ISSUE)','not marketed') ON CONFLICT DO NOTHING`,
   `INSERT INTO ${S}.status_map VALUES ('ES-NOM','sw_comercializado=1','marketed'),('ES-NOM','sw_comercializado=0','not marketed') ON CONFLICT DO NOTHING`,
   `INSERT INTO ${S}.status_map VALUES ('BE-SAM','commercialised','marketed'),('BE-SAM','not commercialised','not marketed') ON CONFLICT DO NOTHING`,
   `INSERT INTO ${S}.status_map VALUES ('CZ-SUKL','DODAVKY=1','marketed'),('CZ-SUKL','DODAVKY=0','not marketed') ON CONFLICT DO NOTHING`,
   `INSERT INTO ${S}.status_map VALUES ('AT-BASG','Einstellung des In-Verkehr-Bringens gemeldet: Ja','not marketed') ON CONFLICT DO NOTHING`,
   `CREATE TABLE IF NOT EXISTS ${S}.gpack_${b}(country text NOT NULL, presentation_id text NOT NULL, pack_id text NOT NULL, description text, status_source text, legal_std text NOT NULL, legal_source text NOT NULL, PRIMARY KEY(country,presentation_id,pack_id))`,
   `ALTER TABLE ${S}.gpack_${b} ADD COLUMN IF NOT EXISTS conditions jsonb`,
   `CREATE OR REPLACE FUNCTION ${S}.norm(t text) RETURNS text LANGUAGE sql IMMUTABLE AS $f$ SELECT trim(regexp_replace(lower(translate(coalesce(t,''),'ÀÁÂÃÄÅàáâãäåÈÉÊËèéêëÌÍÎÏìíîïÒÓÔÕÖòóôõöÙÚÛÜùúûüÇçÑñ','AAAAAAaaaaaaEEEEeeeeIIIIiiiiOOOOOoooooUUUUuuuuCcNn')),'[^a-z0-9]+',' ','g')) $f$`,
   `CREATE OR REPLACE FUNCTION ${S}.unit_kind(u text) RETURNS text LANGUAGE sql IMMUTABLE AS $f$ SELECT CASE WHEN u IS NULL THEN NULL WHEN (CASE lower(trim(u)) ${MASS} END) IS NOT NULL THEN 'mg' WHEN (CASE lower(trim(u)) ${VOL} END) IS NOT NULL THEN 'ml' WHEN lower(trim(u)) IN ('units','unit','iu','ui','u.i.') THEN 'unit' ELSE lower(trim(u)) END $f$`,
   `CREATE OR REPLACE FUNCTION ${S}.unit_factor(u text) RETURNS numeric LANGUAGE sql IMMUTABLE AS $f$ SELECT coalesce((CASE lower(trim(u)) ${MASS} END),(CASE lower(trim(u)) ${VOL} END),1)::numeric $f$`,
   `CREATE OR REPLACE FUNCTION ${S}.numtxt(n numeric) RETURNS text LANGUAGE sql IMMUTABLE AS $f$ SELECT CASE WHEN n IS NULL THEN NULL WHEN round(n,9)=trunc(n) THEN trunc(n)::text ELSE trim(trailing '0' FROM round(n,9)::text) END $f$`,
   `CREATE OR REPLACE FUNCTION ${S}.skey(amount numeric, unit text, per_amount numeric, per_unit text) RETURNS text LANGUAGE sql IMMUTABLE AS $f$ SELECT CASE WHEN amount IS NULL OR unit IS NULL THEN NULL ELSE ${S}.unit_kind(unit)||'/'||coalesce(${S}.unit_kind(per_unit),'')||':'||${S}.numtxt(amount*${S}.unit_factor(unit)/coalesce(nullif(coalesce(per_amount,1)*${S}.unit_factor(per_unit),0),1)) END $f$`,
  ],
  // UK pack sizes with their legal category (needs uk_stage to have been run just before).
  uk_packs:[
   `DROP TABLE IF EXISTS ${K}`,
   `CREATE TABLE ${K} AS SELECT s.p->>'actual_product_id' AS amp, s.key AS pack_id, s.p->>'name' AS name, t.p->>'description' AS legal_source, s.p->>'discontinuation_code' AS discontinuation_code
      FROM ${G} s LEFT JOIN ${G} t ON t.k='terminology' AND t.p->>'domain'='LEGAL_CATEGORY' AND t.p->>'code'=s.p->>'legal_category_code' WHERE s.k='actual_pack'`,
   `CREATE INDEX ON ${K}(amp)`,
   `DROP TABLE IF EXISTS ${G}`,
  ],
  // Ingredient lines with their standard names and comparison keys.
  vlines:[
   `DROP TABLE IF EXISTS ${L}`,
   `CREATE TABLE ${L} AS
    SELECT i.country, i.presentation_id, i.ordinal, i.substance_source, i.basis_substance_source,
     n.inn, v.std->>'salt' AS salt, coalesce(v.state LIKE 'confirmed%' AND n.inn IS NOT NULL,false) AS mapped,
     n.base_inn, coalesce(vb.state LIKE 'confirmed%' AND n.base_inn IS NOT NULL,false) AS base_mapped,
     i.amount, i.unit_source, i.per_amount, i.per_unit_source, i.basis, i.pairing,
     ${S}.skey(i.amount,i.unit_source,i.per_amount,i.per_unit_source) AS skey,
     CASE WHEN lower(trim(i.unit_source)) IN ('iu','ui','u.i.') THEN 'IU' WHEN lower(trim(i.unit_source)) IN ('unit','units') THEN 'unit' END AS unit_word,
     n.inn||'|'||coalesce(v.std->>'salt','') AS named,
     CASE i.basis WHEN 'base' THEN n.base_inn||'|' WHEN 'ingredient' THEN n.inn||'|'||coalesce(v.std->>'salt','') ELSE '?' END AS entity
    FROM ${I} i JOIN ${CS} cs USING(country)
    LEFT JOIN ${VOC} v ON v.kind='substance' AND v.source_system=cs.source_system AND v.source_term=i.substance_source
    LEFT JOIN ${VOC} vb ON vb.kind='substance' AND vb.source_system=cs.source_system AND vb.source_term=i.basis_substance_source
    LEFT JOIN ${S}.inn_alias al ON al.applied AND al.inn=v.std->>'inn'
    LEFT JOIN ${S}.inn_alias alb ON alb.applied AND alb.inn=vb.std->>'inn'
    CROSS JOIN LATERAL (SELECT coalesce(al.canonical,v.std->>'inn') AS inn, coalesce(alb.canonical,vb.std->>'inn') AS base_inn) n`,
   `CREATE INDEX ON ${L}(country,presentation_id)`,
   `ANALYZE ${L}`,
  ],
  // One variant = one exact product. Where the source lists pack sizes as separate rows, packs of the same
  // product group, form, substances and strength are gathered into one variant.
  variants:[
   `DROP TABLE IF EXISTS ${PV}`,
   `CREATE TABLE ${PV} AS SELECT p.country, p.presentation_id,
      CASE WHEN cs.variant_is_presentation OR p.group_id IS NULL THEN p.country||':'||p.presentation_id
       ELSE p.country||':'||p.group_id||':'||substr(md5(coalesce(p.forms->0->>'text','')||'|'||coalesce(p.substance_text,'')||'|'||coalesce(sp.amounts::text,'unread:'||coalesce(p.strength_text,''))),1,12) END AS variant_id
     FROM ${P} p JOIN ${CS} cs USING(country) LEFT JOIN ${X} sp ON sp.descr=p.strength_text AND sp.status='ok'`,
   `CREATE INDEX ON ${PV}(variant_id)`,
   `CREATE INDEX ON ${PV}(country,presentation_id)`,
   `ANALYZE ${PV}`,
  ],
  variants_main:[
   `DROP TABLE IF EXISTS ${V} CASCADE`,
   `CREATE TABLE ${V} AS
    WITH rep AS (SELECT DISTINCT ON (pv.variant_id) pv.variant_id, p.* FROM ${PV} pv JOIN ${P} p USING(country,presentation_id) ORDER BY pv.variant_id, p.presentation_id),
    ln AS (SELECT l.country, l.presentation_id, count(*) AS n_ing, bool_and(l.mapped) AS all_mapped, bool_and(l.basis<>'base' OR l.base_mapped) AS bases_mapped,
        bool_and(l.pairing='stated') AS pairing_stated, bool_and(l.basis<>'not stated') AS basis_stated, bool_and(l.skey IS NOT NULL) AS all_amounts,
        string_agg(l.inn,'+' ORDER BY l.inn) AS inn_key, string_agg(l.inn||'='||l.skey,';' ORDER BY l.inn,l.skey) AS full_key,
        string_agg(l.skey,';' ORDER BY l.skey) AS line_amount_key, count(DISTINCT l.skey) AS n_skey,
        string_agg(l.named,';' ORDER BY l.named) AS named_key, string_agg(l.entity,';' ORDER BY l.entity) AS entity_key,
        string_agg(DISTINCT l.unit_word,'+') AS unit_words, bool_and(l.unit_source='%') AS all_pct, max(l.amount) FILTER (WHERE l.unit_source='%') AS pct_amount,
        jsonb_agg(jsonb_build_object('source_name',l.substance_source,'name',coalesce(l.inn,'not stated'),'salt',CASE WHEN NOT l.mapped THEN 'not stated' ELSE coalesce(l.salt,'none') END,
          'amount',CASE WHEN l.amount IS NULL THEN to_jsonb('not stated'::text) ELSE to_jsonb(l.amount) END,'unit',coalesce(l.unit_source,'not stated'),
          'per_amount',CASE WHEN l.per_unit_source IS NULL THEN to_jsonb('none'::text) ELSE to_jsonb(coalesce(l.per_amount,1)) END,'per_unit',coalesce(l.per_unit_source,'none'),
          'basis',CASE l.basis WHEN 'base' THEN 'base' WHEN 'ingredient' THEN CASE WHEN l.salt IS NULL THEN 'base' ELSE 'salt' END ELSE 'not stated' END,
          'amount_expressed_as',CASE l.basis WHEN 'base' THEN coalesce(l.base_inn,l.basis_substance_source,'not stated') WHEN 'ingredient' THEN coalesce(l.inn||coalesce(' '||l.salt,''),l.substance_source) ELSE 'not stated' END,
          'pairing',l.pairing) ORDER BY l.ordinal) AS ingredients
       FROM ${L} l GROUP BY 1,2),
    packs AS (
      SELECT pv.variant_id, jsonb_agg(jsonb_build_object('pack_id',p.presentation_id,'description',coalesce(p.strength_text,'not stated'),'legal_status',coalesce(vl.std->>'legal','not stated'),'legal_status_source',coalesce(nullif(p.status->>'FORNITURA',''),'not stated')) ORDER BY p.presentation_id) AS packs,
        array_agg(DISTINCT coalesce(vl.std->>'legal','not stated')) AS legals, string_agg(DISTINCT nullif(p.status->>'FORNITURA',''),' | ') AS legal_src
       FROM ${PV} pv JOIN ${P} p USING(country,presentation_id) JOIN ${CS} cs USING(country) LEFT JOIN ${VOC} vl ON vl.kind='legal' AND vl.source_system=cs.source_system AND vl.source_term=p.status->>'FORNITURA'
       WHERE NOT cs.variant_is_presentation GROUP BY 1
      UNION ALL
      SELECT 'GB:'||k.amp, jsonb_agg(jsonb_build_object('pack_id',k.pack_id,'description',coalesce(k.name,'not stated'),'legal_status',coalesce(vl.std->>'legal','not stated'),'legal_status_source',coalesce(k.legal_source,'not stated')) ORDER BY k.pack_id),
        array_agg(DISTINCT coalesce(vl.std->>'legal','not stated')), string_agg(DISTINCT k.legal_source,' | ')
       FROM ${K} k LEFT JOIN ${VOC} vl ON vl.kind='legal' AND vl.source_system='GB-dmd' AND vl.source_term=k.legal_source GROUP BY 1
      UNION ALL
      SELECT g.country||':'||g.presentation_id, jsonb_agg(jsonb_build_object('pack_id',g.pack_id,'description',coalesce(g.description,'not stated'),'legal_status',g.legal_std,'legal_status_source',g.legal_source,'pack_status_source',coalesce(g.status_source,'not stated'))||CASE WHEN g.conditions IS NOT NULL THEN jsonb_build_object('conditions',g.conditions) ELSE '{}'::jsonb END ORDER BY g.pack_id),
        array_agg(DISTINCT g.legal_std), string_agg(DISTINCT g.legal_source,' | ')
       FROM ${S}.gpack_${b} g GROUP BY 1)
    SELECT rep.variant_id, rep.country, rep.name AS brand_name, ${S}.norm(rep.name) AS name_norm, coalesce(rep.company,'not stated') AS company, rep.company_role,
     coalesce(ln.ingredients,'[]'::jsonb) AS ingredients,
     CASE WHEN ln.pairing_stated IS FALSE THEN rep.amount_set END AS amounts_unpaired,
     coalesce(rep.forms->0->>'text','not stated') AS form_source,
     CASE WHEN jsonb_array_length(rep.forms)=1 AND fv.state LIKE 'confirmed%' THEN CASE WHEN fv.std->>'form'='other' AND fr.form IS NOT NULL THEN fr.form ELSE fv.std->>'form' END END AS form_std,
     CASE WHEN jsonb_array_length(rep.forms)=1 AND fv.state LIKE 'confirmed%' THEN fv.std->>'release' ELSE 'unknown' END AS release,
     CASE WHEN jsonb_array_length(rep.routes)>0 THEN (SELECT string_agg(r->>'text',', ') FROM jsonb_array_elements(rep.routes) r) ELSE 'not stated' END AS route_source,
     CASE WHEN jsonb_array_length(rep.routes)>0 THEN coalesce((SELECT array_agg(DISTINCT vr.std->>'route') FROM jsonb_array_elements(rep.routes) r JOIN ${VOC} vr ON vr.kind='route' AND vr.source_system=cs.source_system AND vr.source_term=r->>'text' WHERE vr.state LIKE 'confirmed%'),'{}'::text[])
          WHEN fv.state LIKE 'confirmed%' AND fv.std->>'route' IS NOT NULL THEN ARRAY[fv.std->>'route'] ELSE '{}'::text[] END AS routes,
     coalesce(cs.default_category,'not stated') AS category,
     CASE WHEN rep.category='homeopathic' THEN 'yes' WHEN cs.marks_homeopathic THEN 'no' ELSE 'not stated' END AS homeopathic,
     CASE WHEN lg.legals IS NULL THEN 'not stated' WHEN cardinality(lg.legals)=1 THEN lg.legals[1] ELSE 'varies by pack' END AS legal_status,
     coalesce(lg.legal_src,'not stated') AS legal_status_source,
     CASE WHEN 'over-the-counter'=ANY(lg.legals) THEN 1 WHEN 'pharmacy-only'=ANY(lg.legals) THEN 2 WHEN 'prescription-only'=ANY(lg.legals) THEN 3 ELSE 4 END AS legal_rank,
     coalesce(sm.marketing_status,'not stated') AS marketing_status, coalesce(rep.status->>'marketing_state_raw','not stated') AS marketing_status_source,
     coalesce(pk.packs,'[]'::jsonb) AS packs,
     coalesce((SELECT d->>'url' FROM jsonb_array_elements(rep.documents) d WHERE d->>'type'='leaflet' AND coalesce(d->>'url','')<>'' LIMIT 1),'not stated') AS leaflet_url,
     coalesce((SELECT d->>'url' FROM jsonb_array_elements(rep.documents) d WHERE d->>'type'='SmPC' AND coalesce(d->>'url','')<>'' LIMIT 1),'not stated') AS smpc_url,
     CASE WHEN jsonb_array_length(rep.documents)>0 THEN 'unverified pointer' ELSE 'not stated' END AS document_state,
     cs.source_name, coalesce(rep.source_date::text,'not stated') AS source_date,
     coalesce(rep.source_retrieved::text, left((SELECT coalesce(sources->lower(rep.country)->>'verified_at',sources->lower(rep.country)->>'retrieved_at') FROM ${S}.build_log WHERE build_id='${b}'),10),'not stated') AS source_retrieved,
     cs.source_licence,
     coalesce(ln.n_ing,0) AS n_ing, ln.inn_key, coalesce(ln.pairing_stated,true) AS pairing_stated, coalesce(ln.basis_stated,false) AS basis_stated,
     CASE WHEN ln.pairing_stated AND ln.all_amounts THEN ln.full_key END AS full_key,
     CASE WHEN ln.pairing_stated THEN CASE WHEN ln.all_amounts THEN ln.line_amount_key END
          ELSE (SELECT string_agg(k,';' ORDER BY k) FROM (SELECT ${S}.skey((a->>'amount')::numeric,a->>'unit',(a->>'per_amount')::numeric,a->>'per_unit') AS k FROM jsonb_array_elements(rep.amount_set) a) z) END AS amount_key,
     CASE WHEN ln.pairing_stated THEN ln.n_skey=1 ELSE (SELECT count(DISTINCT ${S}.skey((a->>'amount')::numeric,a->>'unit',(a->>'per_amount')::numeric,a->>'per_unit'))=1 FROM jsonb_array_elements(rep.amount_set) a) END AS amounts_all_equal,
     ln.named_key, ln.entity_key,
     ln.unit_words, CASE WHEN ln.n_ing=1 AND ln.all_pct THEN 'mg/mg:'||${S}.numtxt(ln.pct_amount/100) END AS alt_key_w, CASE WHEN ln.n_ing=1 AND ln.all_pct THEN 'mg/ml:'||${S}.numtxt(ln.pct_amount*10) END AS alt_key_v,
     CASE WHEN jsonb_array_length(rep.forms)=1 AND fv.state LIKE 'confirmed%' THEN fv.made_up_as END AS made_up_as, coalesce(sx.pattern, CASE WHEN rep.readiness LIKE '%figure with a full stop read by two models%' THEN 'figure with a full stop read by two models' END) AS strength_pattern,
     NULL::boolean AS comparable, NULL::text AS not_comparable_reason, rep.readiness,
     NULL::text AS category_source,
     (coalesce(ln.all_mapped,false) AND coalesce(ln.n_ing,0)>0) AS substances_known,
     (coalesce(rep.readiness,'') !~ '^(status in the source|authorisation not active|marked invalid|marketing end date has passed|disinfectant|homeopathic)') AS offerable
    FROM rep JOIN ${CS} cs ON cs.country=rep.country
    LEFT JOIN ln ON ln.country=rep.country AND ln.presentation_id=rep.presentation_id
    LEFT JOIN packs pk ON pk.variant_id=rep.variant_id
    CROSS JOIN LATERAL (SELECT coalesce(pk.legals, CASE WHEN rep.status->>'legal_std' IS NOT NULL THEN ARRAY[rep.status->>'legal_std'] END) AS legals, coalesce(pk.legal_src, rep.status->>'legal_source') AS legal_src) lg
    LEFT JOIN ${S}.status_map sm ON sm.source_system=cs.source_system AND sm.source_term=rep.status->>'marketing_state_raw'
    LEFT JOIN ${VOC} fv ON fv.kind='form' AND fv.source_system=cs.source_system AND fv.source_term=rep.forms->0->>'text'
    LEFT JOIN ${S}.form_route fr ON fr.source_system=cs.source_system AND fr.form_term=rep.forms->0->>'text' AND fr.route_text=(SELECT string_agg(r->>'text',', ') FROM jsonb_array_elements(rep.routes) r) AND fr.form IS NOT NULL
    LEFT JOIN ${X} sx ON sx.descr=rep.strength_text AND sx.status='ok'`,
  ],
  variants_flags:[
   `UPDATE ${V} SET not_comparable_reason=CASE
      WHEN readiness IS NULL OR readiness NOT LIKE 'ready%' THEN coalesce(readiness,'not assessed')
      WHEN inn_key IS NULL OR n_ing=0 THEN 'a substance name is not yet standardised'
      WHEN form_std IS NULL THEN 'the form is not yet standardised'
      WHEN form_std='other' AND cardinality(array_remove(routes,'other'))=0 THEN 'the form is given only in general terms and no route is stated'
      WHEN amount_key IS NULL THEN 'an amount or unit is missing'
      END`,
   `UPDATE ${V} v SET not_comparable_reason='a substance name is not yet standardised' WHERE not_comparable_reason IS NULL AND EXISTS(SELECT 1 FROM ${PV} pv JOIN ${L} l USING(country,presentation_id) WHERE pv.variant_id=v.variant_id AND (NOT l.mapped OR (l.basis='base' AND NOT l.base_mapped)))`,
   `UPDATE ${V} SET comparable=(not_comparable_reason IS NULL), not_comparable_reason=coalesce(not_comparable_reason,'none')`,
   `ALTER TABLE ${V} ADD PRIMARY KEY (variant_id)`,
  ],
  variants_index:[
   `CREATE INDEX ON ${V}(country,md5(inn_key)) WHERE comparable`,
   `CREATE INDEX ON ${V}(country,md5(inn_key)) WHERE substances_known`,
   `CREATE INDEX ON ${V}(country,name_norm text_pattern_ops)`,
   `DROP TABLE IF EXISTS ${T} CASCADE`,
   `CREATE TABLE ${T} AS SELECT DISTINCT pv.country, pv.variant_id, t.term_norm FROM ${PV} pv JOIN ${L} l USING(country,presentation_id) CROSS JOIN LATERAL (VALUES (${S}.norm(l.inn)),(${S}.norm(l.substance_source))) t(term_norm) WHERE t.term_norm<>''`,
   `INSERT INTO ${T} SELECT DISTINCT pv.country, pv.variant_id, ${S}.norm(x) FROM ${PV} pv JOIN ${P} p USING(country,presentation_id), unnest(string_to_array(p.substance_text,'/')) x WHERE p.substance_text IS NOT NULL AND p.category='homeopathic' AND ${S}.norm(x) NOT IN ('','n d')`,
   `CREATE INDEX ON ${T}(country,term_norm text_pattern_ops)`,
   `DROP TABLE IF EXISTS ${S}.vname_${b} CASCADE`,
   `CREATE TABLE ${S}.vname_${b} AS SELECT v.country, v.variant_id, left(array_to_string(w.a[i:],' '),60) AS suffix FROM ${V} v CROSS JOIN LATERAL (SELECT string_to_array(v.name_norm,' ') AS a) w CROSS JOIN LATERAL generate_subscripts(w.a,1) AS i WHERE i<=6 AND v.name_norm<>''`,
   `CREATE INDEX ON ${S}.vname_${b}(country,suffix text_pattern_ops)`,
   `ANALYZE ${S}.vname_${b}`,
   `ANALYZE ${V}`,
   `ANALYZE ${T}`,
  ],

  // UK category: read from the NHS "licensing authority" of each product (raw record), not guessed.
  uk_category:[
   `CREATE TABLE IF NOT EXISTS ${S}.category_map(source_system text NOT NULL, source_term text NOT NULL, category text NOT NULL, PRIMARY KEY(source_system,source_term))`,
   `INSERT INTO ${S}.category_map VALUES ('GB-dmd','Medicines - MHRA/EMA','human medicine'),('GB-dmd','Devices','medical device'),('GB-dmd','Traditional Herbal Medicines','human medicine'),('GB-dmd','Unknown','not stated'),('GB-dmd','None','not stated') ON CONFLICT DO NOTHING`,
   `DROP TABLE IF EXISTS ${S}.uk_lic_${b}`,
   `CREATE TABLE ${S}.uk_lic_${b} AS SELECT o.payload->'fields'->>'APID' AS amp, o.payload->'fields'->>'LIC_AUTHCD' AS code
      FROM ${C}.dmd_versioned_record v JOIN ${C}.dmd_record_object o USING(object_sha256)
      WHERE v.release_sha256=(SELECT sources->'gb'->>'release_sha256' FROM ${S}.build_log WHERE build_id='${b}') AND v.record_kind='source_record' AND o.payload->>'xml_path'='ACTUAL_MEDICINAL_PRODUCTS/AMPS/AMP'`,
   `CREATE INDEX ON ${S}.uk_lic_${b}(amp)`,
   `ALTER TABLE ${V} ADD COLUMN IF NOT EXISTS category_source text`,
   `UPDATE ${V} v SET category_source=coalesce(t.description,'not stated'), category=coalesce(m.category,'not stated')
      FROM ${S}.uk_lic_${b} l
      LEFT JOIN (SELECT o.payload->>'code' AS code, trim(o.payload->>'description') AS description FROM ${C}.dmd_versioned_record tv JOIN ${C}.dmd_record_object o USING(object_sha256)
                 WHERE tv.release_sha256=(SELECT sources->'gb'->>'release_sha256' FROM ${S}.build_log WHERE build_id='${b}') AND tv.record_kind='terminology' AND o.payload->>'domain'='LICENSING_AUTHORITY') t ON t.code=l.code
      LEFT JOIN ${S}.category_map m ON m.source_system='GB-dmd' AND m.source_term=t.description
      WHERE v.country='GB' AND v.variant_id='GB:'||l.amp`,
  ],
  // Set the UK category on a rebuilt variant table from the stored licensing codes (fast; no scan of the raw records).
  uk_category_set:[
   `ALTER TABLE ${V} ADD COLUMN IF NOT EXISTS category_source text`,
   `UPDATE ${V} v SET category_source=coalesce(t.description,'not stated'), category=coalesce(m.category,'not stated')
      FROM ${S}.uk_lic_${b} l
      LEFT JOIN (SELECT o.payload->>'code' AS code, trim(o.payload->>'description') AS description FROM ${C}.dmd_versioned_record tv JOIN ${C}.dmd_record_object o USING(object_sha256)
                 WHERE tv.release_sha256=(SELECT sources->'gb'->>'release_sha256' FROM ${S}.build_log WHERE build_id='${b}') AND tv.record_kind='terminology' AND o.payload->>'domain'='LICENSING_AUTHORITY') t ON t.code=l.code
      LEFT JOIN ${S}.category_map m ON m.source_system='GB-dmd' AND m.source_term=t.description
      WHERE v.country='GB' AND v.variant_id='GB:'||l.amp`,
  ],
  // Re-apply the category map to the stored NHS wording (light; no scan of the raw records).
  uk_category_apply:[
   `INSERT INTO ${S}.category_map VALUES ('GB-dmd','Traditional Herbal Medicines','human medicine') ON CONFLICT DO NOTHING`,
   `UPDATE ${V} v SET category=m.category FROM ${S}.category_map m WHERE v.country='GB' AND m.source_system='GB-dmd' AND m.source_term=v.category_source AND v.category IS DISTINCT FROM m.category`,
  ],
  // Canada category: read from the class the source gives each product (Human, Veterinary, Disinfectant, Radiopharmaceutical), not guessed.
  // Radiopharmaceuticals are shown as human medicines by the owner's decision of 7 Dec 2026 (they are given to people for diagnosis or treatment).
  ca_category:[
   `CREATE TABLE IF NOT EXISTS ${S}.category_map(source_system text NOT NULL, source_term text NOT NULL, category text NOT NULL, PRIMARY KEY(source_system,source_term))`,
   `INSERT INTO ${S}.category_map VALUES ('CA-DPD','Human','human medicine'),('CA-DPD','Veterinary','veterinary medicine'),('CA-DPD','Disinfectant','not stated'),('CA-DPD','Radiopharmaceutical','human medicine') ON CONFLICT (source_system,source_term) DO UPDATE SET category=EXCLUDED.category`,
   `ALTER TABLE ${V} ADD COLUMN IF NOT EXISTS category_source text`,
   `UPDATE ${V} v SET category_source=coalesce(p.status->>'class','not stated'), category=coalesce(m.category,'not stated')
      FROM ${P} p LEFT JOIN ${S}.category_map m ON m.source_system='CA-DPD' AND m.source_term=p.status->>'class'
      WHERE v.country='CA' AND p.country='CA' AND v.variant_id='CA:'||p.presentation_id`,
  ],
  name_index:[
   `DROP TABLE IF EXISTS ${S}.vname_${b} CASCADE`,
   `CREATE TABLE ${S}.vname_${b} AS SELECT v.country, v.variant_id, left(array_to_string(w.a[i:],' '),60) AS suffix FROM ${V} v CROSS JOIN LATERAL (SELECT string_to_array(v.name_norm,' ') AS a) w CROSS JOIN LATERAL generate_subscripts(w.a,1) AS i WHERE i<=6 AND v.name_norm<>''`,
   `CREATE INDEX ON ${S}.vname_${b}(country,suffix text_pattern_ops)`,
   `ANALYZE ${S}.vname_${b}`,
  ],
  // The website interface, version 1. Views point at this build; functions read the views.
  interface:[
   // Per-country figures are counted once here and stored, so v1_countries() answers at once instead of counting every product on each call
   // (it took 15 to 40 seconds on 7 Dec 2026 once the USA was in the layer).
   // Columns added to the variant table since the first builds, in the order in which they were added. A view can only gain columns at its end,
   // so every build must show them in this same order; an older build gets the missing ones here (empty), which also keeps a switch back possible.
   `ALTER TABLE ${V} ADD COLUMN IF NOT EXISTS category_source text`,
   `ALTER TABLE ${V} ADD COLUMN IF NOT EXISTS substances_known boolean`,
   `ALTER TABLE ${V} ADD COLUMN IF NOT EXISTS offerable boolean`,
   `CREATE TABLE IF NOT EXISTS ${S}.cstats_${b} AS SELECT country, max(source_date) AS source_date, max(source_retrieved) AS source_retrieved, array_agg(DISTINCT category) AS categories_present, count(*) AS variants, count(*) FILTER (WHERE comparable) AS variants_comparable FROM ${V} GROUP BY country`,
   `CREATE OR REPLACE VIEW ${S}.current_cstats AS SELECT * FROM ${S}.cstats_${b}`,
   `CREATE OR REPLACE VIEW ${S}.current_variant AS SELECT * FROM ${V}`,
   `CREATE OR REPLACE VIEW ${S}.current_vterm AS SELECT * FROM ${T}`,
   `CREATE OR REPLACE VIEW ${S}.current_vname AS SELECT * FROM ${S}.vname_${b}`,
   `CREATE OR REPLACE VIEW ${S}.v1_variant AS SELECT variant_id, country, brand_name, company, company_role, ingredients, form_source, coalesce(form_std,'not stated') AS form, route_source,
      CASE WHEN cardinality(routes)=0 THEN 'not stated' ELSE array_to_string(routes,', ') END AS route, release, category, homeopathic, legal_status, legal_status_source, packs, leaflet_url, smpc_url, document_state,
      comparable, not_comparable_reason, source_name, source_date, source_retrieved, source_licence, coalesce(amounts_unpaired,'[]'::jsonb) AS amounts_unpaired, marketing_status, marketing_status_source FROM ${S}.current_variant`,
   `CREATE OR REPLACE VIEW ${S}.v1_variants_result AS SELECT v.*, NULL::text AS matched_on, NULL::boolean AS truncated FROM ${S}.v1_variant v WHERE false`,
   `CREATE OR REPLACE VIEW ${S}.v1_equivalents_result AS SELECT v.*, NULL::text AS match, NULL::jsonb AS differences, NULL::boolean AS truncated FROM ${S}.v1_variant v WHERE false`,
   `DROP FUNCTION IF EXISTS ${S}.v1_variants(text,text,text[])`,
   `DROP FUNCTION IF EXISTS ${S}.v1_equivalents(text,text,text[])`,
   `DROP FUNCTION IF EXISTS ${S}.v1_generics(text,text[])`,
   `CREATE OR REPLACE FUNCTION ${S}.v1_product(p_variant_id text) RETURNS SETOF ${S}.v1_variant LANGUAGE sql STABLE AS $f$ SELECT * FROM ${S}.v1_variant WHERE variant_id=p_variant_id $f$`,
   `CREATE OR REPLACE FUNCTION ${S}.v1_variants(p_country text, p_typed_name text, p_categories text[] DEFAULT NULL, p_include_homeopathic boolean DEFAULT true) RETURNS SETOF ${S}.v1_variants_result LANGUAGE sql STABLE AS $f$
     WITH q AS (SELECT ${S}.norm(p_typed_name) AS t, upper(p_country) AS c),
     hits AS (
       SELECT vt.variant_id, 0 AS ord FROM ${S}.current_vterm vt, q WHERE length(q.t)>=3 AND vt.country=q.c AND vt.term_norm ~>=~ q.t AND vt.term_norm ~<~ (q.t||'~')
       UNION ALL
       SELECT vn.variant_id, 1 FROM ${S}.current_vname vn, q WHERE length(q.t)>=3 AND vn.country=q.c AND vn.suffix ~>=~ left(q.t,60) AND vn.suffix ~<~ (left(q.t,60)||'~')),
     best AS (SELECT variant_id, min(ord) AS ord FROM hits GROUP BY 1),
     rows AS (SELECT cv.variant_id, b.ord, cv.n_ing, cv.brand_name, count(*) OVER () AS total
       FROM best b JOIN ${S}.current_variant cv USING(variant_id) WHERE (p_categories IS NULL OR cv.category=ANY(p_categories)) AND (p_include_homeopathic OR cv.homeopathic<>'yes')
       ORDER BY b.ord, (cv.n_ing<>1), cv.brand_name, cv.variant_id LIMIT 200)
     SELECT v.*, CASE r.ord WHEN 0 THEN 'ingredient' ELSE 'brand' END, (r.total>200)
     FROM rows r JOIN ${S}.v1_variant v USING(variant_id) ORDER BY r.ord, (r.n_ing<>1), r.brand_name, r.variant_id $f$`,
   `CREATE OR REPLACE FUNCTION ${S}.v1_equivalents(p_variant_id text, p_destination_country text, p_categories text[] DEFAULT NULL, p_include_homeopathic boolean DEFAULT true) RETURNS SETOF ${S}.v1_equivalents_result LANGUAGE sql STABLE AS $f$
     WITH s AS (SELECT * FROM ${S}.current_variant WHERE variant_id=p_variant_id AND comparable),
     c AS (SELECT c.*,
        array_remove(ARRAY[
          CASE WHEN NOT (s.pairing_stated AND c.pairing_stated) AND NOT s.amounts_all_equal THEN 'pairing of amounts to substances not stated by the '||CASE WHEN NOT c.pairing_stated THEN c.country ELSE s.country END||' source' END,
          CASE WHEN s.named_key=c.named_key THEN NULL
               WHEN s.basis_stated AND c.named_key=s.entity_key THEN NULL
               WHEN c.basis_stated AND s.named_key=c.entity_key THEN NULL
               WHEN s.basis_stated AND c.basis_stated AND s.entity_key=c.entity_key THEN 'a different salt is named by each source; both amounts refer to the same base'
               WHEN s.basis_stated AND c.basis_stated THEN 'the two sources express the amount on different bases (salt or base)'
               ELSE 'the salts named differ, and '||CASE WHEN NOT s.basis_stated AND NOT c.basis_stated THEN 'neither source states' WHEN NOT c.basis_stated THEN 'the '||c.country||' source does not state' ELSE 'the '||s.country||' source does not state' END||' whether the amount is of the salt or the base' END,
          CASE WHEN c.release<>s.release THEN 'release wording differs: '||s.release||' and '||c.release END,
          CASE WHEN coalesce(s.unit_words,'')<>coalesce(c.unit_words,'') THEN 'the unit is named differently by the two sources (unit and IU)' END,
          CASE WHEN c.amount_key<>s.amount_key THEN 'one source gives the strength as a percentage; compared on the basis 1% = 10 mg per gram or per ml' END,
          CASE WHEN c.form_std='other' OR s.form_std='other' THEN 'the form is given only in general terms by the '||CASE WHEN c.form_std='other' AND s.form_std='other' THEN 'sources ('||s.form_source||' and '||c.form_source||')' WHEN c.form_std='other' THEN c.country||' source ('||c.form_source||')' ELSE s.country||' source ('||s.form_source||')' END||'; matched on substances, strength and route, so the form must be checked'
               WHEN c.form_std<>s.form_std THEN 'the form as supplied differs ('||s.form_source||' and '||c.form_source||'): one is supplied to be made up before use' END,
          CASE WHEN s.strength_pattern LIKE 'amount stated later in the description%' THEN 'strength read from the end of the pack description in the '||s.country||' source' WHEN c.strength_pattern LIKE 'amount stated later in the description%' THEN 'strength read from the end of the pack description in the '||c.country||' source' END,
          CASE WHEN s.strength_pattern LIKE '%figure with a full stop read by two models%' THEN 'the '||s.country||' source writes the amount with a full stop that can mean thousands or a decimal; it was read with computer assistance' WHEN c.strength_pattern LIKE '%figure with a full stop read by two models%' THEN 'the '||c.country||' source writes the amount with a full stop that can mean thousands or a decimal; it was read with computer assistance' END
        ],NULL) AS partial_diffs,
        array_remove(ARRAY[
          CASE WHEN cardinality(s.routes)=0 AND cardinality(c.routes)=0 THEN 'route not stated by either source' WHEN cardinality(c.routes)=0 THEN 'route not stated by the '||c.country||' source' WHEN cardinality(s.routes)=0 THEN 'route not stated by the '||s.country||' source' END,
          CASE WHEN s.named_key=c.named_key AND s.named_key ~ '\\|[^;]' AND NOT (s.basis_stated AND c.basis_stated) THEN 'same salt named by both; '||CASE WHEN NOT s.basis_stated AND NOT c.basis_stated THEN 'neither source states' WHEN NOT c.basis_stated THEN 'the '||c.country||' source does not state' ELSE 'the '||s.country||' source does not state' END||' whether the amount is of the salt or the base' END
        ],NULL) AS notes
       FROM ${S}.current_variant c, s
       WHERE c.country=upper(p_destination_country) AND c.comparable AND c.variant_id<>s.variant_id
        AND md5(c.inn_key)=md5(s.inn_key) AND c.inn_key=s.inn_key
        AND ((c.form_std=s.form_std AND s.form_std<>'other') OR c.made_up_as=s.form_std OR s.made_up_as=c.form_std
             OR ((c.form_std='other' OR s.form_std='other') AND array_remove(s.routes,'other') && array_remove(c.routes,'other')))
        AND (c.amount_key=s.amount_key OR (s.n_ing=1 AND (c.amount_key IN (s.alt_key_w,s.alt_key_v) OR s.amount_key IN (c.alt_key_w,c.alt_key_v))))
        AND (NOT (s.pairing_stated AND c.pairing_stated) OR c.full_key=s.full_key OR c.amount_key<>s.amount_key)
        AND (c.release=s.release OR (c.release IN ('prolonged','modified','delayed') AND s.release IN ('prolonged','modified','delayed')))
        AND NOT (cardinality(s.routes)>0 AND cardinality(c.routes)>0 AND NOT (s.routes && c.routes))
        AND (p_categories IS NULL OR c.category=ANY(p_categories)) AND (p_include_homeopathic OR c.homeopathic<>'yes')),
     rows AS (SELECT c.variant_id, c.legal_rank, c.brand_name, c.partial_diffs, c.notes, (c.marketing_status='not marketed') AS off_market, count(*) OVER () AS total FROM c ORDER BY c.legal_rank, cardinality(c.partial_diffs), (c.marketing_status='not marketed'), c.brand_name, c.variant_id LIMIT 200)
     SELECT v.*, CASE WHEN cardinality(r.partial_diffs)=0 THEN 'full' ELSE 'partial' END, to_jsonb(r.partial_diffs||r.notes), (r.total>200)
     FROM rows r JOIN ${S}.v1_variant v USING(variant_id) ORDER BY r.legal_rank, cardinality(r.partial_diffs), r.off_market, r.brand_name, r.variant_id $f$`,
   // Third list (owner's instruction of 7 Dec 2026): products with the same active substances that are NOT equivalents, because the strength, the form
   // or the route differs or is not stated. Never mixed with the equivalents: `match` is always 'same active substances' and `differences` says what differs.
   // The function body is not checked at creation, so that switching back to an older build (whose table lacks the two newer columns) still works;
   // on such a build the function exists and reports an error only if it is called.
   `SET LOCAL check_function_bodies = off`,
   `CREATE OR REPLACE FUNCTION ${S}.v1_same_substances(p_variant_id text, p_destination_country text, p_categories text[] DEFAULT NULL, p_include_homeopathic boolean DEFAULT true) RETURNS SETOF ${S}.v1_equivalents_result LANGUAGE sql STABLE AS $f$
     WITH s AS (SELECT * FROM ${S}.current_variant WHERE variant_id=p_variant_id AND substances_known),
     eq AS (SELECT variant_id FROM ${S}.v1_equivalents(p_variant_id,p_destination_country,p_categories,p_include_homeopathic)),
     c AS (SELECT c.variant_id, c.legal_rank, c.brand_name, c.marketing_status,
        (c.amount_key IS NOT NULL AND c.amount_key=s.amount_key) AS same_strength,
        (c.form_std IS NOT NULL AND c.form_std<>'other' AND c.form_std=s.form_std) AS same_form,
        array_remove(ARRAY[
          CASE WHEN s.amount_key IS NULL THEN 'strength not stated or not readable in the '||s.country||' source' WHEN c.amount_key IS NULL THEN 'strength not stated or not readable in the '||c.country||' source' WHEN c.amount_key<>s.amount_key THEN 'strength differs' END,
          CASE WHEN s.form_std IS NULL OR c.form_std IS NULL OR s.form_std='other' OR c.form_std='other' THEN 'form not classified ('||s.form_source||' and '||c.form_source||')' WHEN c.form_std<>s.form_std THEN 'form differs ('||s.form_std||' and '||c.form_std||')' END,
          CASE WHEN cardinality(s.routes)=0 AND cardinality(c.routes)=0 THEN 'route not stated by either source' WHEN cardinality(c.routes)=0 THEN 'route not stated by the '||c.country||' source' WHEN cardinality(s.routes)=0 THEN 'route not stated by the '||s.country||' source'
               WHEN NOT (s.routes && c.routes) THEN 'route differs ('||array_to_string(s.routes,', ')||' and '||array_to_string(c.routes,', ')||')' END,
          CASE WHEN c.release<>s.release THEN 'release wording differs: '||s.release||' and '||c.release END,
          CASE WHEN c.named_key IS DISTINCT FROM s.named_key THEN 'the salt named differs or is not named by one source' END
        ],NULL) AS diffs
       FROM ${S}.current_variant c, s
       WHERE c.country=upper(p_destination_country) AND c.substances_known AND c.offerable AND c.variant_id<>s.variant_id
        AND md5(c.inn_key)=md5(s.inn_key) AND c.inn_key=s.inn_key
        AND c.variant_id NOT IN (SELECT variant_id FROM eq)
        AND (p_categories IS NULL OR c.category=ANY(p_categories)) AND (p_include_homeopathic OR c.homeopathic<>'yes')),
     rows AS (SELECT c.*, count(*) OVER () AS total FROM c ORDER BY (NOT c.same_strength), (NOT c.same_form), c.legal_rank, (c.marketing_status='not marketed'), c.brand_name, c.variant_id LIMIT 200)
     SELECT v.*, 'same active substances'::text, to_jsonb(r.diffs), (r.total>200)
     FROM rows r JOIN ${S}.v1_variant v USING(variant_id) ORDER BY (NOT r.same_strength), (NOT r.same_form), r.legal_rank, (r.marketing_status='not marketed'), r.brand_name, r.variant_id $f$`,
   `SET LOCAL check_function_bodies = on`,
   `CREATE OR REPLACE FUNCTION ${S}.v1_generics(p_variant_id text, p_categories text[] DEFAULT NULL, p_include_homeopathic boolean DEFAULT true) RETURNS SETOF ${S}.v1_equivalents_result LANGUAGE sql STABLE AS $f$
     SELECT * FROM ${S}.v1_equivalents(p_variant_id,(SELECT country FROM ${S}.current_variant WHERE variant_id=p_variant_id),p_categories,p_include_homeopathic) $f$`,
   `CREATE OR REPLACE FUNCTION ${S}.v1_countries() RETURNS TABLE(country text, status text, source_name text, source_date text, source_retrieved text, source_licence text, attribution_text text, categories_present text[], homeopathic_present boolean, variants bigint, variants_comparable bigint, pharmacist_languages text[], pharmacist_languages_source text, data_last_changed text) LANGUAGE sql STABLE AS $f$
     SELECT cs.country, cs.status, cs.source_name, st.source_date, st.source_retrieved, cs.source_licence, cs.attribution_text, st.categories_present, cs.marks_homeopathic, st.variants, st.variants_comparable, cs.pharmacist_languages, cs.pharmacist_languages_source,
      (SELECT left(coalesce(finished_at,started_at)::text,10) FROM ${S}.build_log WHERE build_id='${b}')
     FROM ${S}.country_source cs JOIN ${S}.current_cstats st USING(country) $f$`,
  ],
 };
}
// Checks on the variants and the interface; results are returned for reading.
function tests2(b:string):Record<string,string>{
 const V=`${S}.variant_${b}`;
 return {
  counts:`SELECT country, count(*)::int AS variants, count(*) FILTER (WHERE comparable)::int AS comparable, count(*) FILTER (WHERE homeopathic='yes')::int AS homeopathic FROM ${V} GROUP BY 1 ORDER BY 1`,
  reasons:`SELECT country, not_comparable_reason, count(*)::int AS n FROM ${V} WHERE NOT comparable GROUP BY 1,2 ORDER BY 1,3 DESC LIMIT 30`,
  countries:`SELECT * FROM ${S}.v1_countries()`,
  it_rosuvastatina:`SELECT brand_name, company, form, legal_status, matched_on, jsonb_array_length(packs) AS packs, ingredients->0->>'amount' AS amount FROM ${S}.v1_variants('IT','rosuvastatina') WHERE jsonb_array_length(ingredients)=1 ORDER BY brand_name LIMIT 12`,
  it_rosuvastatina_total:`SELECT count(*)::int AS rows, bool_or(truncated) AS truncated FROM ${S}.v1_variants('IT','rosuvastatina')`,
  gb_crestor:`SELECT variant_id, brand_name, form, route, legal_status, matched_on, ingredients FROM ${S}.v1_variants('GB','crestor')`,
  crestor20_to_it:`WITH s AS (SELECT variant_id FROM ${S}.v1_variants('GB','crestor') WHERE brand_name ILIKE '%20mg%' LIMIT 1) SELECT e.brand_name, e.company, e.form, e.legal_status, e.match, e.differences, e.ingredients->0->>'amount' AS amount, jsonb_array_length(e.packs) AS packs FROM s, ${S}.v1_equivalents(s.variant_id,'IT') e LIMIT 12`,
  crestor20_to_it_summary:`WITH s AS (SELECT variant_id FROM ${S}.v1_variants('GB','crestor') WHERE brand_name ILIKE '%20mg%' LIMIT 1) SELECT e.match, count(*)::int AS n, count(*) FILTER (WHERE e.ingredients->0->>'amount'<>'20')::int AS not_20mg FROM s, ${S}.v1_equivalents(s.variant_id,'IT') e GROUP BY 1`,
  crestor20_generics:`WITH s AS (SELECT variant_id FROM ${S}.v1_variants('GB','crestor') WHERE brand_name ILIKE '%20mg%' LIMIT 1) SELECT e.match, count(*)::int AS n, min(e.brand_name) AS example, (array_agg(e.differences))[1] AS example_differences FROM s, ${S}.v1_generics(s.variant_id) e GROUP BY 1`,
  coamoxiclav_to_it:`WITH s AS (SELECT variant_id FROM ${V} WHERE country='GB' AND comparable AND brand_name ILIKE 'Co-amoxiclav 400mg/57mg/5ml%' LIMIT 1) SELECT s.variant_id AS source, e.brand_name, e.form, e.match, e.differences, e.amounts_unpaired FROM s LEFT JOIN LATERAL ${S}.v1_equivalents(s.variant_id,'IT') e ON true LIMIT 6`,
  paracetamol_it_to_gb:`WITH s AS (SELECT variant_id, brand_name FROM ${S}.v1_variants('IT','tachipirina') WHERE form='tablet' AND ingredients->0->>'amount'='500' LIMIT 1) SELECT s.brand_name AS source, e.match, count(*)::int AS n, min(e.brand_name) AS example, (array_agg(e.differences))[1] AS example_differences, min(e.legal_status) AS a_legal_status FROM s LEFT JOIN LATERAL ${S}.v1_equivalents(s.variant_id,'GB') e ON true GROUP BY 1,2`,
  not_comparable_returns_nothing:`WITH s AS (SELECT variant_id FROM ${V} WHERE NOT comparable LIMIT 50) SELECT count(e.variant_id)::int AS rows_returned FROM s LEFT JOIN LATERAL ${S}.v1_equivalents(s.variant_id,'IT') e ON true`,
  symmetry:`WITH s AS (SELECT variant_id FROM ${V} WHERE country='GB' AND comparable ORDER BY md5(variant_id) LIMIT 150), pairs AS (SELECT s.variant_id AS a, e.variant_id AS b, e.match FROM s, ${S}.v1_equivalents(s.variant_id,'IT') e) SELECT count(*)::int AS pairs, count(*) FILTER (WHERE EXISTS(SELECT 1 FROM ${S}.v1_equivalents(p.b,'GB') r WHERE r.variant_id=p.a AND r.match=p.match))::int AS same_in_reverse FROM pairs p`,
  gb_categories:`SELECT category, category_source, count(*)::int AS n FROM ${V} WHERE country='GB' GROUP BY 1,2 ORDER BY 3 DESC`,
  homeopathic_switch:`SELECT (SELECT count(*) FROM ${S}.v1_variants('IT','arnica'))::int AS with_homeopathic, (SELECT count(*) FROM ${S}.v1_variants('IT','arnica',NULL,false))::int AS without_homeopathic`,
  category_filter:`SELECT (SELECT count(*) FROM ${S}.v1_variants('IT','rosuvastatina',ARRAY['veterinary medicine']))::int AS veterinary_rows, (SELECT count(*) FROM ${S}.v1_variants('IT','rosuvastatina',ARRAY['human medicine']))::int AS human_rows`,
  homeopathic:`SELECT brand_name, category, homeopathic, comparable, not_comparable_reason FROM ${S}.v1_variants('IT','arnica') LIMIT 3`,
  short_name:`SELECT count(*)::int AS rows_for_two_letters FROM ${S}.v1_variants('GB','pa')`,
  rule_counts:`SELECT country, count(*) FILTER (WHERE comparable)::int AS comparable, count(*) FILTER (WHERE strength_pattern='amount stated later in the description')::int AS strength_read_later, count(*) FILTER (WHERE made_up_as IS NOT NULL)::int AS supplied_to_be_made_up, count(*) FILTER (WHERE alt_key_w IS NOT NULL)::int AS percentage_strengths, count(*) FILTER (WHERE unit_words IS NOT NULL)::int AS dosed_in_units FROM ${V} GROUP BY 1 ORDER BY 1`,
  insulin_gb_to_it:`WITH s AS (SELECT variant_id, brand_name FROM ${V} WHERE country='GB' AND comparable AND unit_words='unit' AND inn_key LIKE 'insulin%' ORDER BY variant_id LIMIT 1) SELECT s.brand_name AS source, e.brand_name, e.match, e.differences FROM s LEFT JOIN LATERAL ${S}.v1_equivalents(s.variant_id,'IT') e ON true LIMIT 4`,
  percent_it_to_gb:`WITH s AS (SELECT variant_id, brand_name, form_source FROM ${V} WHERE country='IT' AND comparable AND alt_key_w IS NOT NULL AND form_std='cream' ORDER BY variant_id LIMIT 1) SELECT s.brand_name AS source, s.form_source, e.brand_name, e.match, e.differences FROM s LEFT JOIN LATERAL ${S}.v1_equivalents(s.variant_id,'GB') e ON true LIMIT 3`,
  made_up_gb_to_it:`WITH s AS (SELECT variant_id FROM ${V} WHERE variant_id='GB:19876911000001100') SELECT e.brand_name, e.form_source, e.match, e.differences FROM s LEFT JOIN LATERAL ${S}.v1_equivalents(s.variant_id,'IT') e ON true LIMIT 4`,
  later_strength_example:`SELECT v.brand_name, v.packs->0->>'description' AS description, v.ingredients->0->>'amount' AS amount, v.ingredients->0->>'unit' AS unit FROM ${V} v WHERE v.country='IT' AND v.strength_pattern='amount stated later in the description' ORDER BY md5(v.variant_id) LIMIT 8`,
  crestor20_summary_again:`WITH s AS (SELECT variant_id FROM ${S}.v1_variants('GB','crestor') WHERE brand_name ILIKE '%20mg%' LIMIT 1) SELECT e.match, count(*)::int AS n, count(*) FILTER (WHERE e.ingredients->0->>'amount'<>'20')::int AS not_20mg, (array_agg(e.differences))[1] AS example_differences FROM s, ${S}.v1_equivalents(s.variant_id,'IT') e GROUP BY 1`,
  coamoxiclav_keys:`SELECT variant_id, brand_name, form_source, form_std, release, inn_key, amount_key, pairing_stated, comparable, not_comparable_reason FROM ${V} WHERE variant_id='GB:19876911000001100' OR (country='IT' AND variant_id LIKE 'IT:037165:%') LIMIT 8`,
  speed_brand:`SELECT count(*)::int AS n FROM ${S}.v1_variants('GB','crestor')`,
  speed_ingredient:`SELECT count(*)::int AS n FROM ${S}.v1_variants('GB','paracetamol')`,
  speed_ingredient_it:`SELECT count(*)::int AS n FROM ${S}.v1_variants('IT','paracetamolo')`,
  speed_second_word:`SELECT count(*)::int AS n, min(brand_name) AS example FROM ${S}.v1_variants('IT','abc farmaceutici')`,
  fr_readiness:`SELECT readiness, count(*)::int AS products FROM ${S}.presentation_${b} WHERE country='FR' GROUP BY 1 ORDER BY 2 DESC LIMIT 25`,
  fr_reference_kinds:`SELECT coalesce(read_status,'(no reading)') AS read_status, reference_kind, count(*)::int AS lines FROM ${S}.fr_line_${b} GROUP BY 1,2 ORDER BY 3 DESC`,
  fr_named_items:`SELECT per_unit, count(*)::int AS lines FROM ${S}.fr_line_${b} WHERE reference_kind='one of a named item' GROUP BY 1 ORDER BY 2 DESC LIMIT 40`,
  fr_legal:`SELECT legal_status, marketing_status, count(*)::int AS n, count(*) FILTER (WHERE comparable)::int AS comparable FROM ${V} WHERE country='FR' GROUP BY 1,2 ORDER BY 3 DESC`,
  fr_doliprane:`SELECT variant_id, brand_name, form, route, legal_status, legal_status_source, marketing_status, matched_on, comparable, not_comparable_reason, jsonb_array_length(packs) AS packs, ingredients FROM ${S}.v1_variants('FR','doliprane 1000') LIMIT 6`,
  fr_rosuvastatine:`SELECT brand_name, company, form, legal_status, marketing_status, comparable, ingredients->0->>'amount' AS amount, ingredients->0->>'salt' AS salt, ingredients->0->>'basis' AS basis FROM ${S}.v1_variants('FR','rosuvastatine') ORDER BY brand_name LIMIT 10`,
  crestor20_to_fr:`WITH s AS (SELECT variant_id FROM ${S}.v1_variants('GB','crestor') WHERE brand_name ILIKE '%20mg%' LIMIT 1) SELECT e.match, e.marketing_status, count(*)::int AS n, count(*) FILTER (WHERE e.ingredients->0->>'amount'<>'20')::int AS not_20mg, min(e.brand_name) AS example, (array_agg(e.differences))[1] AS example_differences FROM s, ${S}.v1_equivalents(s.variant_id,'FR') e GROUP BY 1,2`,
  doliprane_fr_to_gb:`WITH s AS (SELECT variant_id, brand_name FROM ${V} WHERE country='FR' AND comparable AND inn_key='paracetamol' AND form_std='tablet' AND amount_key='mg/:500' ORDER BY variant_id LIMIT 1) SELECT s.brand_name AS source, e.match, count(*)::int AS n, min(e.brand_name) AS example, (array_agg(e.differences))[1] AS example_differences FROM s LEFT JOIN LATERAL ${S}.v1_equivalents(s.variant_id,'GB') e ON true GROUP BY 1,2`,
  tachipirina_it_to_fr:`WITH s AS (SELECT variant_id, brand_name FROM ${S}.v1_variants('IT','tachipirina') WHERE form='tablet' AND ingredients->0->>'amount'='500' LIMIT 1) SELECT s.brand_name AS source, e.match, count(*)::int AS n, min(e.brand_name) AS example, (array_agg(e.differences))[1] AS example_differences FROM s LEFT JOIN LATERAL ${S}.v1_equivalents(s.variant_id,'FR') e ON true GROUP BY 1,2`,
  fr_generics:`WITH s AS (SELECT variant_id, brand_name FROM ${V} WHERE country='FR' AND comparable AND inn_key='amlodipine' AND amount_key='mg/:5' ORDER BY variant_id LIMIT 1) SELECT s.brand_name AS source, e.match, count(*)::int AS n, min(e.brand_name) AS example, (array_agg(e.differences))[1] AS example_differences FROM s LEFT JOIN LATERAL ${S}.v1_generics(s.variant_id) e ON true GROUP BY 1,2`,
  symmetry_fr:`WITH s AS (SELECT variant_id FROM ${V} WHERE country='FR' AND comparable ORDER BY md5(variant_id) LIMIT 120), pairs AS (SELECT s.variant_id AS a, e.variant_id AS b, e.match FROM s, ${S}.v1_equivalents(s.variant_id,'GB') e) SELECT count(*)::int AS pairs, count(*) FILTER (WHERE EXISTS(SELECT 1 FROM ${S}.v1_equivalents(p.b,'FR') r WHERE r.variant_id=p.a AND r.match=p.match))::int AS same_in_reverse FROM pairs p`,
  fr_moiety:`SELECT same_moiety, use_ft, other_moiety, count(*)::int AS lines FROM ${S}.fr_line_${b} WHERE ft=1 GROUP BY 1,2,3 ORDER BY 4 DESC`,
  alias_effect:`SELECT country, count(DISTINCT presentation_id)::int AS products_with_a_renamed_substance FROM ${S}.vline_${b} l JOIN ${S}.vocabulary v ON v.kind='substance' AND v.source_term=l.substance_source JOIN ${S}.inn_alias a ON a.applied AND a.inn=v.std->>'inn' GROUP BY 1`,
  fr_base_crosscheck:`SELECT count(*)::int AS lines_with_a_linked_base, count(*) FILTER (WHERE mapped AND base_mapped)::int AS both_mapped, count(*) FILTER (WHERE mapped AND base_mapped AND inn=base_inn)::int AS mapping_agrees_with_the_source, count(*) FILTER (WHERE mapped AND base_mapped AND inn<>base_inn)::int AS disagrees FROM ${S}.vline_${b} WHERE country='FR' AND basis_substance_source IS NOT NULL`,
  fr_base_disagreements:`SELECT DISTINCT substance_source, basis_substance_source, inn, base_inn FROM ${S}.vline_${b} WHERE country='FR' AND mapped AND base_mapped AND inn<>base_inn ORDER BY 1 LIMIT 40`,
  it_thousands:`SELECT agreed, count(*)::int AS descriptions FROM ${S}.it_thousands GROUP BY 1 ORDER BY 2 DESC`,
  it_thousands_examples:`SELECT t.descr, t.product_name, t.agreed, x.amounts FROM ${S}.it_thousands t JOIN ${S}.it_strength_${b} x USING(descr) WHERE x.status='ok' ORDER BY md5(t.descr) LIMIT 25`,
  it_thousands_variants:`SELECT count(*)::int AS variants, count(*) FILTER (WHERE comparable)::int AS comparable FROM ${V} WHERE strength_pattern LIKE '%figure with a full stop read by two models%'`,
  fr_legal_only_admin:`SELECT count(*)::int AS products_prescription_only_solely_through_an_administration_condition FROM ${S}.presentation_${b} p WHERE p.country='FR' AND p.status->>'legal_std'='prescription-only' AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements_text(p.status->'supply_conditions') c JOIN ${S}.vocabulary v ON v.kind='legal' AND v.source_system='FR-BDPM' AND v.source_term=c WHERE v.std->>'legal'='prescription-only' AND c NOT ILIKE '%administration%')`,
  layer_size:`SELECT pg_size_pretty(sum(pg_total_relation_size(c.oid))) AS size FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='medicea_search' AND c.relkind='r'`,
 };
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
    // Figures such as "8.000" (eight thousand or eight): where two models read the description independently and agreed, their reading is applied; otherwise the description stays unread.
    await tx.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS ${S}.it_thousands(descr text PRIMARY KEY, product_name text, substance text, answer_a text, answer_b text, agreed text)`);
    const agreedRows:{descr:string;agreed:string}[]=await tx.$queryRawUnsafe(`SELECT descr, agreed FROM ${S}.it_thousands WHERE agreed IN ('thousands','decimal')`);
    const agreed=new Map(agreedRows.map(a=>[a.descr,a.agreed]));
    const parsed=rows.map(r=>{let p=parseItalianStrength(r.d);const how=agreed.get(r.d);
     if(how&&/ambiguous/.test(p.status)){const d2=how==='thousands'?r.d.replace(/([0-9])\.([0-9]{3})(?![0-9])/g,'$1$2'):r.d.replace(/([0-9])\.([0-9]{3})(?![0-9])/g,'$1,$2');
      const p2=parseItalianStrength(d2);if(p2.status==='ok')p={...p2,pattern:(p2.pattern||'')+' | figure with a full stop read by two models ('+how+')'};}
     return {descr:r.d,status:p.status,pattern:p.pattern,amounts:p.amounts,matched_text:p.matched};});
    for(let i=0;i<parsed.length;i+=4000)await tx.$executeRawUnsafe(`INSERT INTO ${X}(descr,status,pattern,amounts,matched_text) SELECT descr,status,pattern,amounts,matched_text FROM jsonb_to_recordset($1::jsonb) AS t(descr text,status text,pattern text,amounts jsonb,matched_text text)`,JSON.stringify(parsed.slice(i,i+4000)));
    const by:Record<string,number>={};for(const p of parsed)by[p.status]=(by[p.status]||0)+1;
    return {distinct_descriptions:parsed.length,by_status:by};
   });
   return json({step,build:b,ms:Date.now()-started,result:out});
  }
  if(step==='fr_parse'){
   // France 3. Read the amount and its reference quantity from the two source fields, by fixed patterns, in code.
   const FS=`${S}.fr_strength_${b}`;
   const out=await run(async tx=>{
    await tx.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS ${FS}(el text NOT NULL, s text NOT NULL, r text NOT NULL, f text NOT NULL, status text NOT NULL, amount numeric, unit text, per_amount numeric, per_unit text, reference_kind text, PRIMARY KEY(el,s,r,f))`);
    const rows:{el:string;s:string;r:string;f:string}[]=await tx.$queryRawUnsafe(`SELECT DISTINCT coalesce(c.raw_fields->>1,'') AS el, coalesce(c.strength_raw,'') AS s, coalesce(c.strength_reference_raw,'') AS r, coalesce(p.forms->0->>'text','') AS f
      FROM ${C}.composition c JOIN ${P} p ON p.country='FR' AND p.presentation_id=c.product_key
      WHERE c.snapshot_id IN (SELECT jsonb_array_elements_text(sources->'fr'->'snapshot_ids') FROM ${S}.build_log WHERE build_id='${b}') AND p.category='medicine' AND coalesce(c.strength_raw,'')<>''`);
    await tx.$executeRawUnsafe(`DELETE FROM ${FS}`);
    const parsed=rows.map(x=>{const p=parseFrenchStrength(x.s,x.r,x.el,x.f);return {...x,status:p.status,amount:p.amount??null,unit:p.unit??null,per_amount:p.per_amount??null,per_unit:p.per_unit??null,reference_kind:p.reference_kind??null};});
    for(let i=0;i<parsed.length;i+=4000)await tx.$executeRawUnsafe(`INSERT INTO ${FS}(el,s,r,f,status,amount,unit,per_amount,per_unit,reference_kind) SELECT el,s,r,f,status,amount,unit,per_amount,per_unit,reference_kind FROM jsonb_to_recordset($1::jsonb) AS t(el text,s text,r text,f text,status text,amount numeric,unit text,per_amount numeric,per_unit text,reference_kind text)`,JSON.stringify(parsed.slice(i,i+4000)));
    const by:Record<string,number>={};for(const p of parsed)by[p.status]=(by[p.status]||0)+1;
    return {distinct_readings:parsed.length,by_status:by};
   });
   return json({step,build:b,ms:Date.now()-started,result:out});
  }
  if(step==='drop_build'){
   // Remove the tables of one build that is NOT in use (for example a finished repeat-build test). Needs the owner's approval each time.
   // Safety: the id must be repeated in `confirm`; no view may mention the build; tables are dropped without CASCADE, so anything still depending on them stops the whole step.
   const dry=q.get('dry')==='1';
   if(!dry&&q.get('confirm')!==b)return json({error:'repeat the build id in confirm'},400);
   const out=await run(async tx=>{
    const used:{viewname:string}[]=await tx.$queryRawUnsafe(`SELECT viewname FROM pg_views WHERE schemaname='${S}' AND definition ~ ('_${b}'||'\\M')`);
    const tables:{tablename:string;bytes:bigint}[]=await tx.$queryRawUnsafe(`SELECT tablename, pg_total_relation_size(format('%I.%I',schemaname,tablename)::regclass) AS bytes FROM pg_tables WHERE schemaname='${S}' AND tablename ~ ('_${b}'||'$') ORDER BY tablename`);
    const total=tables.reduce((a,t)=>a+Number(t.bytes),0);
    if(used.length)return {dropped:false,reason:'this build is in use by views',views:used.map(v=>v.viewname),tables:tables.map(t=>t.tablename),bytes:total};
    if(dry)return {dropped:false,dry_run:true,tables:tables.map(t=>({table:t.tablename,bytes:Number(t.bytes)})),bytes:total};
    for(const t of tables)await tx.$executeRawUnsafe(`DROP TABLE ${S}."${t.tablename}"`);
    await tx.$executeRawUnsafe(`UPDATE ${S}.build_log SET status='tables dropped' WHERE build_id='${b}'`);
    const left:{n:bigint}[]=await tx.$queryRawUnsafe(`SELECT count(*) AS n FROM pg_tables WHERE schemaname='${S}' AND tablename ~ ('_${b}'||'$')`);
    return {dropped:true,tables_dropped:tables.length,bytes_freed:total,tables_left:Number(left[0].n)};
   });
   return json({step,build:b,ms:Date.now()-started,result:out});
  }
  if(step==='live_build'){
   // Which build do the website's views point at? Read-only. (`build` is required by the route but not used here.)
   const out=await run(async tx=>{
    const v:{viewname:string;definition:string}[]=await tx.$queryRawUnsafe(`SELECT viewname, definition FROM pg_views WHERE schemaname='${S}' AND viewname IN ('current_variant','current_vterm','current_vname')`);
    const ids=[...new Set(v.map(x=>(x.definition.match(/(?:variant|vterm|vname)_([a-z0-9]{3,12})\b/)||[])[1]).filter(Boolean))];
    const builds=await tx.$queryRawUnsafe(`SELECT build_id, status, started_at::text, sources FROM ${S}.build_log ORDER BY started_at`);
    const tables:{b:string}[]=await tx.$queryRawUnsafe(`SELECT DISTINCT substring(tablename from 'variant_([a-z0-9]+)$') AS b FROM pg_tables WHERE schemaname='${S}' AND tablename ~ '^variant_[a-z0-9]+$'`);
    return {live:ids.length===1?ids[0]:null,views_point_at:ids,views:v.length,builds,builds_with_tables:tables.map(t=>t.b)};
   });
   return json({step,ms:Date.now()-started,result:out});
  }
  if(step==='init_from'){
   // Start a build pinned to the SAME sources as another build (used to prove that a rebuild made by the scheduled job is identical). Run `init` straight after.
   const other=q.get('other')||'';
   if(!/^[a-z0-9]{3,12}$/.test(other)||other===b)return json({error:'other build id needed'},400);
   const out=await run(async tx=>{
    const n=await tx.$executeRawUnsafe(`INSERT INTO ${S}.build_log(build_id,sources) SELECT '${b}', sources FROM ${S}.build_log WHERE build_id='${other}' ON CONFLICT (build_id) DO NOTHING`);
    return tx.$queryRawUnsafe(`SELECT build_id, status, sources, ${n}::int AS inserted FROM ${S}.build_log WHERE build_id='${b}'`);
   });
   return json({step,build:b,other,ms:Date.now()-started,result:out});
  }
  if(step==='analyze'){
   // Refresh the planner's statistics on this build's tables. Changes no data. Needed when steps run back to back
   // (a scheduled rebuild), because the database has not yet gathered statistics on tables filled seconds earlier.
   const out=await run(async tx=>{
    const tables:{tablename:string}[]=await tx.$queryRawUnsafe(`SELECT tablename FROM pg_tables WHERE schemaname='${S}' AND tablename ~ ('_${b}'||'$') ORDER BY tablename`);
    for(const t of tables)await tx.$executeRawUnsafe(`ANALYZE ${S}."${t.tablename}"`);
    return {analyzed:tables.map(t=>t.tablename)};
   });
   return json({step,build:b,ms:Date.now()-started,result:out});
  }
  if(step==='compare'){
   // Repeat-build test: every row of this build must be identical to the same table of another build made from the same sources.
   const other=q.get('other')||'';const which=q.get('only')||'presentation';
   if(!/^[a-z0-9]{3,12}$/.test(other)||!['presentation','ingredient','variant','vterm','vline'].includes(which))return json({error:'other build id and a table name needed'},400);
   const A=`${S}.${which}_${b}`,B=`${S}.${which}_${other}`;
   const out=await run(async tx=>{await tx.$executeRawUnsafe(`SET LOCAL statement_timeout='280s'`);
    return tx.$queryRawUnsafe(`WITH a AS (SELECT md5(to_jsonb(t)::text) AS h FROM ${A} t), b AS (SELECT md5(to_jsonb(t)::text) AS h FROM ${B} t)
      SELECT (SELECT count(*) FROM a)::int AS rows_this_build, (SELECT count(*) FROM b)::int AS rows_other_build,
       (SELECT count(*) FROM (SELECT h FROM a EXCEPT SELECT h FROM b) x)::int AS only_in_this_build, (SELECT count(*) FROM (SELECT h FROM b EXCEPT SELECT h FROM a) x)::int AS only_in_other_build`);});
   return json({step,table:which,build:b,other,ms:Date.now()-started,result:out});
  }
  if(step==='set_status'){
   // Marks countries `ready` or `in preparation` for the website. Done only on the owner's say-so, after the sample review and the repeat-build test.
   const list=(q.get('countries')||'').split(',').filter(c=>/^[A-Z]{2}$/.test(c)),to=q.get('to')||'';
   if(!list.length||!['ready','in preparation'].includes(to))return json({error:'countries (ISO codes) and to (ready | in preparation) needed'},400);
   const rows=await run(async tx=>{await tx.$executeRawUnsafe(`UPDATE ${S}.country_source SET status=$1 WHERE country=ANY($2::text[])`,to,list);
    return tx.$queryRawUnsafe(`SELECT country, status FROM ${S}.country_source ORDER BY 1`);});
   return json({step,rows});
  }
  if(step==='write_refused'){
   // Test 2b: deliberately try to write to a catalogue table. The statement changes no rows even if it were allowed.
   try{await run(tx=>tx.$executeRawUnsafe(`UPDATE ${C}.product SET name=name WHERE false`));return json({step,refused:false,detail:'THE DATABASE ACCEPTED A WRITE STATEMENT ON THE CATALOGUE'},500);}
   catch(e:any){const m=String(e?.message||e);return json({step,refused:/permission denied/i.test(m),detail:m.replace(/\S*:\/\/\S+/g,'<url>').slice(-160)});}
  }
  if(step==='tests'){
   const out=await run(async tx=>{const r:any[]=[];
    // Czechia is built in trials only for now: an empty table lets its tests (which pass when no Czech copy is pinned) be read.
    await tx.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS ${S}.cz_code_${b}(code text, presentation_id text)`);
    for(const sql of tests(b))r.push(...await tx.$queryRawUnsafe(sql));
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
  if(step==='tests2'){
   const only=q.get('only'),all=tests2(b),out:Record<string,any>={};
   for(const [name,sql] of Object.entries(all)){if(only&&only!==name)continue;const t0=Date.now();
    try{out[name]={ms:0,rows:await run(tx=>tx.$queryRawUnsafe(sql))};out[name].ms=Date.now()-t0;}catch(e:any){out[name]={error:String(e?.message||e).replace(/\S*:\/\/\S+/g,'<url>').slice(-300)};}}
   return json({step,build:b,ms:Date.now()-started,results:out});
  }
  const sqls=steps(b)[step]||variantSteps(b)[step];
  if(!sqls)return json({steps:['init','uk_stage','uk_presentations','uk_ingredients','it_presentations','it_parse','it_ingredients','finish','write_refused','tests','report']});
  const affected=await run(async tx=>{const r:number[]=[];for(const sql of sqls)r.push(await tx.$executeRawUnsafe(sql));return r;});
  return json({step,build:b,ms:Date.now()-started,rows_affected:affected});
 }catch(error:any){
  return json({step,build:b,ms:Date.now()-started,error:String(error?.message||error).replace(/\S*:\/\/\S+/g,'<url>').slice(-700)},500);
 }
}
