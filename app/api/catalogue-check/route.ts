// READ-ONLY inspection of the medicea-catalogue database for the search-layer design.
// Preview deployments only. Fixed, named SELECT queries: no SQL is accepted from the request.
// Every query runs inside a READ ONLY transaction with a time limit. Nothing is written.
import {NextResponse} from 'next/server';
export const dynamic='force-dynamic';
export const maxDuration=60;

type Db={$transaction:(fn:(tx:any)=>Promise<any>,opts?:any)=>Promise<any>};
const clients:Record<string,Db>={};
// Accept a value pasted with a prefix (e.g. NAME=postgresql://...) or without the leading postgresql://
function tidy(v:string):string{
 const m=v.match(/postgres(?:ql)?:\/\/[^\s'"]+/);if(m)return m[0];
 return /^[^\s:@\/]+:[^\s@]+@[^\s\/]+/.test(v)?'postgresql://'+v:v;
}
// which='search' uses the build login; it is used here ONLY to read back its own name and privileges.
async function db(which='catalogue'):Promise<Db>{
 if(clients[which])return clients[which];
 const raw0=((which==='search'?process.env.MEDICEA_SEARCH_LAYER_DATABASE_URL:process.env.MEDICEA_CATALOGUE_DATABASE_URL)||'').trim().replace(/^['"]|['"]$/g,'');
 const raw=tidy(raw0);
 let connection=raw;
 try{const u=new URL(raw);
  if(/^verify-/.test(u.searchParams.get('sslmode')||''))u.searchParams.set('sslmode','require');
  for(const p of ['sslnegotiation','sslrootcert'])u.searchParams.delete(p);
  if(u.port==='6432')u.searchParams.set('pgbouncer','true');
  if(!u.searchParams.has('connection_limit'))u.searchParams.set('connection_limit','1');
  connection=u.toString();}catch{}
 const {PrismaClient}=await import('@prisma/client');
 return clients[which]=new PrismaClient({datasources:{db:{url:connection}},log:['error']}) as unknown as Db;
}

const IT=`(SELECT snapshot_id FROM medicine_catalogue.source_snapshot WHERE market_code='IT' AND import_verified ORDER BY retrieved_at DESC LIMIT 1)`;
const HEAD=`(SELECT release_sha256 FROM medicine_catalogue.dmd_feed_head LIMIT 1)`;
const D=`upper(raw_fields->>'DESCRIZIONE')`;
const UNIT=`(MG|G|MCG|MICROGRAMMI|NANOGRAMMI|ML|L|UI|U\\.I\\.|U|MUI|MEQ|MMOL|%|KBQ|MBQ|GBQ)`;
const NUM=`[0-9]+([.,][0-9]+)*`;
const START=`'^\\s*${NUM}\\s*${UNIT}([^A-Z]|$)'`;
const ANY=`'(^|[^0-9A-Z])${NUM}\\s*${UNIT}([^A-Z]|$)'`;

const CHECKS:Record<string,string[]>={
 role:[`SELECT current_user AS role, current_database() AS database,
   EXISTS(SELECT 1 FROM pg_namespace WHERE nspname='medicea_search') AS search_schema_exists,
   CASE WHEN EXISTS(SELECT 1 FROM pg_namespace WHERE nspname='medicea_search') THEN has_schema_privilege(current_user,'medicea_search','CREATE') END AS can_create_in_search_schema,
   has_table_privilege(current_user,'medicine_catalogue.product','SELECT') AS can_read_catalogue,
   has_schema_privilege(current_user,'medicine_catalogue','CREATE') AS can_create_in_catalogue,
   has_table_privilege(current_user,'medicine_catalogue.product','INSERT') AS can_insert,
   has_table_privilege(current_user,'medicine_catalogue.product','UPDATE') AS can_update,
   has_table_privilege(current_user,'medicine_catalogue.product','DELETE') AS can_delete,
   has_database_privilege(current_user,current_database(),'CREATE') AS can_create_schema`],
 snapshots:[`SELECT snapshot_id,market_code,dataset,source_effective_date::text,retrieved_at::text,import_verified FROM medicine_catalogue.source_snapshot WHERE market_code IN ('IT','GB') ORDER BY market_code,retrieved_at`,
  `SELECT h.feed_name,r.release_id,r.release_version,r.publication_date::text,r.verified_at::text,r.record_counts FROM medicine_catalogue.dmd_feed_head h JOIN medicine_catalogue.dmd_release r USING(release_sha256)`],
 it_counts:[`SELECT count(*)::int AS packs, count(DISTINCT product_key)::int AS product_groups,
   count(DISTINCT raw_fields->>'PA_ASSOCIATI')::int AS distinct_substance_texts,
   count(DISTINCT raw_fields->>'FORMA')::int AS distinct_forms,
   count(*) FILTER (WHERE coalesce(raw_fields->>'PA_ASSOCIATI','')='')::int AS no_substance,
   count(*) FILTER (WHERE coalesce(raw_fields->>'FORMA','')='')::int AS no_form,
   count(*) FILTER (WHERE coalesce(raw_fields->>'LINK_FI','')='')::int AS no_leaflet_link,
   count(*) FILTER (WHERE coalesce(raw_fields->>'LINK_RCP','')='')::int AS no_smpc_link,
   count(*) FILTER (WHERE coalesce(raw_fields->>'CODICE_ATC','')='')::int AS no_atc,
   count(*) FILTER (WHERE pack_key !~ '^[0-9]{9}$')::int AS aic_not_9_digits
   FROM medicine_catalogue.pack WHERE snapshot_id=${IT}`,
  `SELECT raw_fields->>'STATO_AMMINISTRATIVO' AS state, count(*)::int AS packs FROM medicine_catalogue.pack WHERE snapshot_id=${IT} GROUP BY 1 ORDER BY 2 DESC`],
 it_separators:[`SELECT
   count(*) FILTER (WHERE s LIKE '%/%')::int AS with_slash, count(*) FILTER (WHERE s LIKE '%;%')::int AS with_semicolon,
   count(*) FILTER (WHERE s LIKE '%,%')::int AS with_comma, count(*) FILTER (WHERE s LIKE '%+%')::int AS with_plus,
   count(*) FILTER (WHERE s LIKE '%|%')::int AS with_pipe, count(*) FILTER (WHERE s ~ ' E ')::int AS with_e,
   count(*)::int AS distinct_texts
   FROM (SELECT DISTINCT raw_fields->>'PA_ASSOCIATI' AS s FROM medicine_catalogue.pack WHERE snapshot_id=${IT}) t`,
  `SELECT s, n FROM (SELECT raw_fields->>'PA_ASSOCIATI' AS s, count(*)::int AS n FROM medicine_catalogue.pack WHERE snapshot_id=${IT} GROUP BY 1) t WHERE s ~ '[/;,+|]' ORDER BY n DESC LIMIT 25`],
 it_strength:[`SELECT count(*)::int AS packs,
   count(*) FILTER (WHERE ${D} ~ ${START})::int AS strength_at_start,
   count(*) FILTER (WHERE ${D} !~ ${START} AND ${D} ~ ${ANY})::int AS amount_elsewhere_only,
   count(*) FILTER (WHERE ${D} !~ ${ANY})::int AS no_amount_with_unit
   FROM medicine_catalogue.pack WHERE snapshot_id=${IT}`,
  `SELECT (raw_fields->>'PA_ASSOCIATI' ~ '[/;,+|]') AS several_substances, count(*)::int AS packs,
   count(*) FILTER (WHERE ${D} ~ ${START})::int AS strength_at_start
   FROM medicine_catalogue.pack WHERE snapshot_id=${IT} GROUP BY 1`],
 it_samples:[`SELECT pack_key, raw_fields->>'PA_ASSOCIATI' AS pa, raw_fields->>'FORMA' AS forma, raw_fields->>'DESCRIZIONE' AS descr FROM medicine_catalogue.pack WHERE snapshot_id=${IT} AND ${D} !~ ${START} ORDER BY md5(pack_key) LIMIT 30`,
  `SELECT pack_key, raw_fields->>'PA_ASSOCIATI' AS pa, raw_fields->>'FORMA' AS forma, raw_fields->>'DESCRIZIONE' AS descr FROM medicine_catalogue.pack WHERE snapshot_id=${IT} AND raw_fields->>'PA_ASSOCIATI' ~ '[/;,+|]' ORDER BY md5(pack_key) LIMIT 25`,
  `SELECT pack_key, raw_fields->>'DENOMINAZIONE' AS name, raw_fields->>'PA_ASSOCIATI' AS pa, raw_fields->>'FORMA' AS forma, raw_fields->>'DESCRIZIONE' AS descr FROM medicine_catalogue.pack WHERE snapshot_id=${IT} AND raw_fields->>'PA_ASSOCIATI' ILIKE 'ROSUVASTATINA%' AND raw_fields->>'PA_ASSOCIATI' !~ '[/;,+|]' ORDER BY pack_key LIMIT 20`],
 it_forms:[`SELECT raw_fields->>'FORMA' AS forma, count(*)::int AS packs FROM medicine_catalogue.pack WHERE snapshot_id=${IT} GROUP BY 1 ORDER BY 2 DESC LIMIT 40`],
 uk_kinds:[`SELECT record_kind, count(*)::int AS records FROM medicine_catalogue.dmd_versioned_record WHERE release_sha256=${HEAD} GROUP BY 1 ORDER BY 2 DESC`],
 uk_shapes:[`SELECT DISTINCT ON (v.record_kind) v.record_kind, v.record_key, o.payload FROM medicine_catalogue.dmd_versioned_record v JOIN medicine_catalogue.dmd_record_object o USING(object_sha256)
   WHERE v.release_sha256=${HEAD} AND v.record_kind IN ('actual_product','actual_pack','virtual_product','composition','product_form','product_route','substance','terminology','virtual_pack','therapeutic_moiety') ORDER BY v.record_kind, v.record_key`],
 uk_coverage:[`WITH amp AS (SELECT o.payload->>'virtual_product_id' AS vp FROM medicine_catalogue.dmd_versioned_record v JOIN medicine_catalogue.dmd_record_object o USING(object_sha256) WHERE v.release_sha256=${HEAD} AND v.record_kind='actual_product'),
   k AS (SELECT o.payload->>'virtual_product_id' AS vp, v.record_kind FROM medicine_catalogue.dmd_versioned_record v JOIN medicine_catalogue.dmd_record_object o USING(object_sha256) WHERE v.release_sha256=${HEAD} AND v.record_kind IN ('composition','product_form','product_route'))
   SELECT count(*)::int AS actual_products,
    count(*) FILTER (WHERE vp IN (SELECT vp FROM k WHERE record_kind='composition'))::int AS with_ingredient_rows,
    count(*) FILTER (WHERE vp IN (SELECT vp FROM k WHERE record_kind='product_form'))::int AS with_form,
    count(*) FILTER (WHERE vp IN (SELECT vp FROM k WHERE record_kind='product_route'))::int AS with_route FROM amp`],

 // Round 2: Italian strength share once homeopathic products are separated, plus database size.
 it_round2:[`WITH p AS (SELECT upper(regexp_replace(raw_fields->>'DESCRIZIONE','^[^0-9A-Za-z]+','')) AS d, raw_fields->>'CODICE_ATC' AS atc, raw_fields->>'TIPO_PROCEDURA' AS proc, raw_fields->>'PA_ASSOCIATI' AS pa FROM medicine_catalogue.pack WHERE snapshot_id=${IT}),
   q AS (SELECT *, (d ~ '^([0-9]+ ?)?(CH|DH|LM|K|MK|CMK|XMK|DMK|LMK|CDMK|MMK|TM)([^A-Z]|$)' OR d ~ '^[0-9]+(CH|DH|LM|K|MK)([^A-Z]|$)') AS dilution,
     (d ~ '^${NUM}\\s*${UNIT}([^A-Z]|$)') AS s_start,
     (d ~ '^${NUM}\\s*(/\\s*${NUM}\\s*)+${UNIT}([^A-Z]|$)') AS s_shared_unit,
     (d ~ '(^|[^0-9A-Z])${NUM}\\s*${UNIT}([^A-Z]|$)') AS s_any FROM p)
   SELECT count(*)::int AS packs,
    count(*) FILTER (WHERE dilution)::int AS homeopathic_dilution,
    count(*) FILTER (WHERE NOT dilution)::int AS other,
    count(*) FILTER (WHERE NOT dilution AND (s_start OR s_shared_unit))::int AS other_strength_at_start,
    count(*) FILTER (WHERE NOT dilution AND NOT (s_start OR s_shared_unit) AND s_any)::int AS other_amount_elsewhere,
    count(*) FILTER (WHERE NOT dilution AND NOT s_any)::int AS other_no_amount,
    count(*) FILTER (WHERE pa='N.D.')::int AS substance_not_declared FROM q`,
  `SELECT raw_fields->>'TIPO_PROCEDURA' AS procedure, count(*)::int AS packs FROM medicine_catalogue.pack WHERE snapshot_id=${IT} GROUP BY 1 ORDER BY 2 DESC`,
  `SELECT left(raw_fields->>'CODICE_ATC',1) AS atc_first, count(*)::int AS packs FROM medicine_catalogue.pack WHERE snapshot_id=${IT} GROUP BY 1 ORDER BY 2 DESC LIMIT 20`,
  `SELECT pack_key, raw_fields->>'PA_ASSOCIATI' AS pa, raw_fields->>'CODICE_ATC' AS atc, raw_fields->>'DESCRIZIONE' AS descr FROM medicine_catalogue.pack p WHERE snapshot_id=${IT}
    AND upper(regexp_replace(raw_fields->>'DESCRIZIONE','^[^0-9A-Za-z]+','')) !~ '^([0-9]+ ?)?(CH|DH|LM|K|MK|CMK|XMK|DMK|LMK|CDMK|MMK|TM)([^A-Z]|$)'
    AND upper(regexp_replace(raw_fields->>'DESCRIZIONE','^[^0-9A-Za-z]+','')) !~ '^${NUM}\\s*(/\\s*${NUM}\\s*)*${UNIT}([^A-Z]|$)' ORDER BY md5(pack_key) LIMIT 40`,
  `SELECT pg_size_pretty(pg_database_size(current_database())) AS database_size,
    (SELECT pg_size_pretty(sum(pg_total_relation_size(c.oid))) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='medicine_catalogue' AND c.relname='pack') AS pack_table_size`],

 // Round 3: what the build needs to know (NHS lookup domains, Italian distinct term counts).
 round3:[`SELECT o.payload->>'domain' AS domain, count(*)::int AS codes, min(o.payload->>'code') AS example_code, min(o.payload->>'description') AS example_text FROM medicine_catalogue.dmd_versioned_record v JOIN medicine_catalogue.dmd_record_object o USING(object_sha256) WHERE v.release_sha256=${HEAD} AND v.record_kind='terminology' GROUP BY 1 ORDER BY 2 DESC`,
  `WITH p AS (SELECT raw_fields->>'PA_ASSOCIATI' AS pa, raw_fields->>'FORMA' AS forma, raw_fields->>'DESCRIZIONE' AS d, (raw_fields->>'TIPO_PROCEDURA'='Omeopatico') AS homeo FROM medicine_catalogue.pack WHERE snapshot_id=${IT})
   SELECT count(*) FILTER (WHERE NOT homeo)::int AS ordinary_packs,
    count(DISTINCT d) FILTER (WHERE NOT homeo)::int AS ordinary_distinct_descriptions,
    count(DISTINCT pa) FILTER (WHERE NOT homeo)::int AS ordinary_distinct_substance_texts,
    count(DISTINCT forma) FILTER (WHERE NOT homeo)::int AS ordinary_distinct_forms,
    (SELECT count(DISTINCT trim(x))::int FROM p, unnest(string_to_array(pa,'/')) x WHERE NOT homeo) AS ordinary_distinct_single_substances,
    count(*) FILTER (WHERE NOT homeo AND pa='N.D.')::int AS ordinary_substance_not_declared,
    count(*) FILTER (WHERE NOT homeo AND forma='Non nota')::int AS ordinary_form_unknown FROM p`,
  `SELECT count(*)::int AS uk_substances_used, (SELECT count(DISTINCT o.payload->>'form_code')::int FROM medicine_catalogue.dmd_versioned_record v JOIN medicine_catalogue.dmd_record_object o USING(object_sha256) WHERE v.release_sha256=${HEAD} AND v.record_kind='product_form') AS uk_forms_used,
    (SELECT count(DISTINCT o.payload->>'route_code')::int FROM medicine_catalogue.dmd_versioned_record v JOIN medicine_catalogue.dmd_record_object o USING(object_sha256) WHERE v.release_sha256=${HEAD} AND v.record_kind='product_route') AS uk_routes_used
   FROM (SELECT DISTINCT coalesce(o.payload->>'basis_substance_id',o.payload->>'substance_id') FROM medicine_catalogue.dmd_versioned_record v JOIN medicine_catalogue.dmd_record_object o USING(object_sha256) WHERE v.release_sha256=${HEAD} AND v.record_kind='composition') t`,
  `SELECT o.payload->>'strength_basis_code' AS basis_code, (o.payload->>'basis_substance_id' IS NOT NULL) AS has_basis_substance, (o.payload->>'denominator_text' IS NOT NULL) AS has_denominator, count(*)::int AS n FROM medicine_catalogue.dmd_versioned_record v JOIN medicine_catalogue.dmd_record_object o USING(object_sha256) WHERE v.release_sha256=${HEAD} AND v.record_kind='composition' GROUP BY 1,2,3 ORDER BY 4 DESC`],

 // Round 4: where the NHS raw record keeps the licensing authority, and which units occur.
 round4:[`SELECT v.record_key, left(o.payload::text,900) AS payload FROM medicine_catalogue.dmd_versioned_record v JOIN medicine_catalogue.dmd_record_object o USING(object_sha256) WHERE v.release_sha256=${HEAD} AND v.record_kind='source_record' AND o.payload::text LIKE '%LIC_AUTH%' LIMIT 3`,
  `SELECT o.payload->>'record_tag' AS tag, o.payload->>'source_file' AS file, count(*)::int AS n FROM medicine_catalogue.dmd_versioned_record v JOIN medicine_catalogue.dmd_record_object o USING(object_sha256) WHERE v.release_sha256=${HEAD} AND v.record_kind='source_record' GROUP BY 1,2 ORDER BY 3 DESC LIMIT 40`,
  `SELECT lower(unit_source) AS unit, lower(per_unit_source) AS per_unit, count(*)::int AS n FROM medicea_search.ingredient_b1204a WHERE country='GB' GROUP BY 1,2 ORDER BY 3 DESC LIMIT 45`,
  `SELECT unit_source AS unit, per_unit_source AS per_unit, count(*)::int AS n FROM medicea_search.ingredient_b1204a WHERE country='IT' AND amount IS NOT NULL GROUP BY 1,2 ORDER BY 3 DESC LIMIT 25`],
 units:[`SELECT lower(unit_source) AS unit, lower(per_unit_source) AS per_unit, count(*)::int AS n FROM medicea_search.ingredient_b1204a WHERE country='GB' GROUP BY 1,2 ORDER BY 3 DESC LIMIT 40`,
  `SELECT unit_source AS unit, per_unit_source AS per_unit, count(*)::int AS n FROM medicea_search.ingredient_b1204a WHERE country='IT' AND amount IS NOT NULL GROUP BY 1,2 ORDER BY 3 DESC LIMIT 20`],
 rawsample:[`SELECT v.record_key, left(o.payload::text,700) AS payload FROM medicine_catalogue.dmd_versioned_record v JOIN medicine_catalogue.dmd_record_object o USING(object_sha256) WHERE v.release_sha256=${HEAD} AND v.record_kind='source_record' AND v.record_key LIKE '%AMP%' LIMIT 3`,
  `SELECT v.record_key, left(o.payload::text,300) AS payload FROM medicine_catalogue.dmd_versioned_record v JOIN medicine_catalogue.dmd_record_object o USING(object_sha256) WHERE v.release_sha256=${HEAD} AND v.record_kind='source_record' LIMIT 3`],
 size:[`SELECT pg_size_pretty(pg_database_size(current_database())) AS database_size`],
};

export async function GET(req:Request){
 if(process.env.VERCEL_ENV!=='preview'||!process.env.MEDICEA_CATALOGUE_DATABASE_URL)return new NextResponse('Not found',{status:404});
 const name=new URL(req.url).searchParams.get('check')||'';
 if(name==='shape'){ // describes the two settings without revealing them
  const shape=(v?:string)=>{const t=(v||'').trim().replace(/^['"]|['"]$/g,'');return {present:!!t,starts_with_postgres_url:/^postgres(ql)?:\/\//.test(t),looks_like_password_only:/^pscale_pw_/.test(t),contains_at_sign:t.includes('@'),url_found_inside:/postgres(ql)?:\/\//.test(t),looks_like_user_password_host:/^[^\s:@\/]+:[^\s@]+@[^\s\/]+/.test(t),has_port:/:\d{4,5}(\/|$|\?)/.test(t),has_spaces_or_line_breaks:/\s/.test(t)};};
  return NextResponse.json({catalogue:shape(process.env.MEDICEA_CATALOGUE_DATABASE_URL),search:shape(process.env.MEDICEA_SEARCH_LAYER_DATABASE_URL)});
 }
 if(name==='country'){ // read-only first look at one loaded country (market code as two capital letters)
  const m=(new URL(req.url).searchParams.get('market')||'').toUpperCase();
  if(!/^[A-Z]{2}$/.test(m))return NextResponse.json({error:'market must be two letters'},{status:400});
  const SN=`(SELECT snapshot_id FROM medicine_catalogue.source_snapshot WHERE market_code='${m}')`;
  const list:Record<string,string>={
   tables:`SELECT table_name, string_agg(column_name,', ' ORDER BY ordinal_position) AS columns FROM information_schema.columns WHERE table_schema='medicine_catalogue' AND table_name NOT LIKE 'dmd%' GROUP BY 1 ORDER BY 1`,
   snapshots:`SELECT snapshot_id, dataset, source_effective_date::text, retrieved_at::text, import_verified FROM medicine_catalogue.source_snapshot WHERE market_code='${m}' ORDER BY retrieved_at`,
   products:`SELECT snapshot_id, count(*)::int AS n FROM medicine_catalogue.product WHERE snapshot_id IN ${SN} GROUP BY 1`,
   packs:`SELECT snapshot_id, count(*)::int AS n FROM medicine_catalogue.pack WHERE snapshot_id IN ${SN} GROUP BY 1`,
   composition:`SELECT snapshot_id, count(*)::int AS n FROM medicine_catalogue.composition WHERE snapshot_id IN ${SN} GROUP BY 1`,
   product_sample:`SELECT left(to_jsonb(x)::text,1300) AS row FROM medicine_catalogue.product x WHERE snapshot_id IN ${SN} ORDER BY md5(product_key) LIMIT 2`,
   pack_sample:`SELECT left(to_jsonb(x)::text,1300) AS row FROM medicine_catalogue.pack x WHERE snapshot_id IN ${SN} ORDER BY md5(pack_key) LIMIT 2`,
   composition_sample:`SELECT left(to_jsonb(x)::text,900) AS row FROM medicine_catalogue.composition x WHERE snapshot_id IN ${SN} LIMIT 3`,
  };
  const d=await db(),out:Record<string,any>={};
  for(const [k,sql] of Object.entries(list)){try{out[k]=await d.$transaction(async(tx:any)=>{await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');await tx.$executeRawUnsafe(`SET LOCAL statement_timeout='40s'`);return tx.$queryRawUnsafe(sql);},{timeout:45000,maxWait:8000});}catch(e:any){out[k]={error:String(e?.message||e).slice(-200)};}}
  return new NextResponse(JSON.stringify({market:m,out},(_k,v)=>typeof v==='bigint'?v.toString():v),{headers:{'content-type':'application/json'}});
 }
 if(name==='fr_shapes'){ // read-only look at how the French source writes strengths, references, component types and supply conditions
  const part=new URL(req.url).searchParams.get('part')||'1';
  const C='medicine_catalogue';
  const SN=`(SELECT snapshot_id FROM ${C}.source_snapshot WHERE market_code='FR' AND import_verified AND retrieved_at=(SELECT max(retrieved_at) FROM ${C}.source_snapshot WHERE market_code='FR' AND import_verified))`;
  const shape=(c:string)=>`regexp_replace(regexp_replace(lower(coalesce(${c},'<null>')),'[0-9]+([.,][0-9]+)?','9','g'),'9( 9)+','9_9','g')`;
  const lists:Record<string,Record<string,string>>={
   '1':{
    snapshots:`SELECT snapshot_id, dataset FROM ${C}.source_snapshot WHERE snapshot_id IN ${SN}`,
    strength_shapes:`SELECT ${shape('strength_raw')} AS shape, count(*)::int AS n, min(strength_raw) AS example FROM ${C}.composition WHERE snapshot_id IN ${SN} GROUP BY 1 ORDER BY 2 DESC LIMIT 70`,
    strength_shape_total:`SELECT count(DISTINCT ${shape('strength_raw')})::int AS shapes, count(*)::int AS lines FROM ${C}.composition WHERE snapshot_id IN ${SN}`,
    reference_shapes:`SELECT ${shape('strength_reference_raw')} AS shape, count(*)::int AS n FROM ${C}.composition WHERE snapshot_id IN ${SN} GROUP BY 1 ORDER BY 2 DESC LIMIT 90`,
    reference_shape_total:`SELECT count(DISTINCT ${shape('strength_reference_raw')})::int AS shapes FROM ${C}.composition WHERE snapshot_id IN ${SN}`,
    component_types:`SELECT snapshot_id LIKE 'fr-bdpm%' AS bdpm, component_type_raw, (raw_fields->>7) IS NOT NULL AS has_link, jsonb_array_length(raw_fields) AS fields, count(*)::int AS n FROM ${C}.composition WHERE snapshot_id IN ${SN} GROUP BY 1,2,3,4 ORDER BY 5 DESC`,
   },
   '2':{
    elements_per_product:`SELECT els, count(*)::int AS products FROM (SELECT product_key, count(DISTINCT raw_fields->>1) AS els FROM ${C}.composition WHERE snapshot_id IN ${SN} GROUP BY 1) t GROUP BY 1 ORDER BY 1`,
    link_patterns:`SELECT sa, ft, count(*)::int AS groups FROM (SELECT product_key, raw_fields->>1 AS el, raw_fields->>7 AS link, count(*) FILTER (WHERE component_type_raw='SA') AS sa, count(*) FILTER (WHERE component_type_raw='FT') AS ft FROM ${C}.composition WHERE snapshot_id IN ${SN} GROUP BY 1,2,3) t GROUP BY 1,2 ORDER BY 3 DESC LIMIT 20`,
    link_example:`SELECT product_key, raw_fields FROM ${C}.composition WHERE snapshot_id IN ${SN} AND product_key IN (SELECT product_key FROM ${C}.composition WHERE snapshot_id IN ${SN} AND component_type_raw='FT' ORDER BY md5(product_key) LIMIT 4) ORDER BY product_key, source_line LIMIT 24`,
    multi_element_example:`SELECT product_key, raw_fields FROM ${C}.composition WHERE snapshot_id IN ${SN} AND product_key IN (SELECT product_key FROM ${C}.composition WHERE snapshot_id IN ${SN} GROUP BY 1 HAVING count(DISTINCT raw_fields->>1)>1 ORDER BY md5(product_key) LIMIT 3) ORDER BY product_key, source_line LIMIT 24`,
    distinct_terms:`SELECT (SELECT count(DISTINCT substance_name) FROM ${C}.composition WHERE snapshot_id IN ${SN})::int AS substances, (SELECT count(DISTINCT pharmaceutical_form) FROM ${C}.product WHERE snapshot_id IN ${SN})::int AS forms, (SELECT count(DISTINCT r) FROM ${C}.product p, jsonb_array_elements_text(CASE WHEN jsonb_typeof(to_jsonb(p.routes))='array' THEN to_jsonb(p.routes) ELSE '[]'::jsonb END) r WHERE snapshot_id IN ${SN})::int AS routes`,
    products_without_composition:`SELECT p.snapshot_id LIKE 'fr-bdpm%' AS bdpm, count(*)::int AS products, count(*) FILTER (WHERE NOT EXISTS(SELECT 1 FROM ${C}.composition c WHERE c.snapshot_id=p.snapshot_id AND c.product_key=p.product_key))::int AS without_composition, count(*) FILTER (WHERE NOT EXISTS(SELECT 1 FROM ${C}.pack k WHERE k.snapshot_id=p.snapshot_id AND k.product_key=p.product_key))::int AS without_packs FROM ${C}.product p WHERE snapshot_id IN ${SN} GROUP BY 1`,
    overlap:`SELECT count(*)::int AS extension_products_also_in_bdpm FROM ${C}.product a JOIN ${C}.product b USING(product_key) WHERE a.snapshot_id IN ${SN} AND a.snapshot_id LIKE 'fr-ansm%' AND b.snapshot_id IN ${SN} AND b.snapshot_id LIKE 'fr-bdpm%'`,
   },
   '3':{
    procedure_types:`SELECT snapshot_id LIKE 'fr-bdpm%' AS bdpm, raw_fields->>5 AS procedure, count(*)::int AS n FROM ${C}.product WHERE snapshot_id IN ${SN} GROUP BY 1,2 ORDER BY 3 DESC LIMIT 30`,
    states:`SELECT snapshot_id LIKE 'fr-bdpm%' AS bdpm, authorisation_state_raw, marketing_state_raw, count(*)::int AS n FROM ${C}.product WHERE snapshot_id IN ${SN} GROUP BY 1,2,3 ORDER BY 4 DESC LIMIT 30`,
    supply_condition_counts:`SELECT snapshot_id LIKE 'fr-bdpm%' AS bdpm, jsonb_typeof(to_jsonb(supply_conditions)) AS type, CASE WHEN jsonb_typeof(to_jsonb(supply_conditions))='array' THEN least(jsonb_array_length(to_jsonb(supply_conditions)),4) END AS conditions, count(*)::int AS products FROM ${C}.product WHERE snapshot_id IN ${SN} GROUP BY 1,2,3 ORDER BY 1,3`,
    supply_conditions_top:`SELECT s->>'condition' AS condition, count(*)::int AS n FROM ${C}.product p, jsonb_array_elements(CASE WHEN jsonb_typeof(to_jsonb(p.supply_conditions))='array' THEN to_jsonb(p.supply_conditions) ELSE '[]'::jsonb END) s WHERE snapshot_id IN ${SN} GROUP BY 1 ORDER BY 2 DESC LIMIT 45`,
    supply_conditions_distinct:`SELECT count(DISTINCT s->>'condition')::int AS n FROM ${C}.product p, jsonb_array_elements(CASE WHEN jsonb_typeof(to_jsonb(p.supply_conditions))='array' THEN to_jsonb(p.supply_conditions) ELSE '[]'::jsonb END) s WHERE snapshot_id IN ${SN}`,
    forms_top:`SELECT pharmaceutical_form, count(*)::int AS n FROM ${C}.product WHERE snapshot_id IN ${SN} GROUP BY 1 ORDER BY 2 DESC LIMIT 25`,
    routes_shape:`SELECT left(to_jsonb(routes)::text,80) AS routes, count(*)::int AS n FROM ${C}.product WHERE snapshot_id IN ${SN} GROUP BY 1 ORDER BY 2 DESC LIMIT 15`,
    pack_states:`SELECT snapshot_id LIKE 'fr-bdpm%' AS bdpm, status_raw, marketing_state_raw, count(*)::int AS n FROM ${C}.pack WHERE snapshot_id IN ${SN} GROUP BY 1,2,3 ORDER BY 4 DESC LIMIT 20`,
    pack_keys:`SELECT snapshot_id LIKE 'fr-bdpm%' AS bdpm, count(*)::int AS packs, count(DISTINCT pack_key)::int AS distinct_keys, count(*) FILTER (WHERE cip13 ~ '^[0-9]{13}$')::int AS with_cip13 FROM ${C}.pack WHERE snapshot_id IN ${SN} GROUP BY 1`,
    documents:`SELECT document_type, verification_state, count(*)::int AS n, min(url) AS example FROM ${C}.document_link WHERE snapshot_id IN ${SN} GROUP BY 1,2`,
    scope:`SELECT medicine_domain, verification_state, count(*)::int AS n FROM ${C}.medicine_scope_assertion WHERE snapshot_id IN ${SN} GROUP BY 1,2`,
    extension_samples:`SELECT 'product' AS kind, left(to_jsonb(x)::text,700) AS row FROM ${C}.product x WHERE snapshot_id IN ${SN} AND snapshot_id LIKE 'fr-ansm%' AND product_key=(SELECT min(product_key) FROM ${C}.composition WHERE snapshot_id IN ${SN} AND snapshot_id LIKE 'fr-ansm%') UNION ALL SELECT 'composition', left(raw_fields::text,300) FROM ${C}.composition WHERE snapshot_id IN ${SN} AND snapshot_id LIKE 'fr-ansm%' AND product_key=(SELECT min(product_key) FROM ${C}.composition WHERE snapshot_id IN ${SN} AND snapshot_id LIKE 'fr-ansm%')`,
    snapshot_terms:`SELECT snapshot_id, left(reuse_basis::text,400) AS reuse_basis, left(coverage_limits::text,400) AS coverage_limits, left(source_files::text,500) AS source_files FROM ${C}.source_snapshot WHERE snapshot_id IN ${SN}`,
   },
  };
  const list=lists[part]||lists['1'];
  const d=await db(),out:Record<string,any>={};
  for(const [k,sql] of Object.entries(list)){try{out[k]=await d.$transaction(async(tx:any)=>{await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');await tx.$executeRawUnsafe(`SET LOCAL statement_timeout='40s'`);return tx.$queryRawUnsafe(sql);},{timeout:45000,maxWait:8000});}catch(e:any){out[k]={error:String(e?.message||e).slice(-200)};}}
  return new NextResponse(JSON.stringify({part,out},(_k,v)=>typeof v==='bigint'?v.toString():v),{headers:{'content-type':'application/json'}});
 }
 const sqls=CHECKS[name];
 if(!sqls)return NextResponse.json({checks:Object.keys(CHECKS)});
 const started=Date.now();
 try{
  const which=new URL(req.url).searchParams.get('db')==='search'?'search':'catalogue';
  if(which==='search'&&name!=='role')return NextResponse.json({error:'the build login may only run the role check here'},{status:400});
  const d=await db(which);
  const results=await d.$transaction(async(tx:any)=>{
   await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
   await tx.$executeRawUnsafe(`SET LOCAL statement_timeout='50s'`);
   const out:any[]=[];
   for(const sql of sqls)out.push(await tx.$queryRawUnsafe(sql));
   return out;
  },{timeout:55000,maxWait:8000});
  return new NextResponse(JSON.stringify({check:name,ms:Date.now()-started,results},(_k,v)=>typeof v==='bigint'?v.toString():v),{headers:{'content-type':'application/json'}});
 }catch(error:any){
  return NextResponse.json({check:name,ms:Date.now()-started,error:String(error?.message||error).replace(/\S*:\/\/\S+/g,'<url>').slice(0,600)},{status:500});
 }
}
