// One-off vocabulary mapping for the medicea search layer (schema medicea_search).
// Maps each DISTINCT source term (substance name, form, route, legal-status wording) to the app's standard
// English lists, once, on Haiku, in two independent passes. Terms where the passes disagree are left for review.
// AI is never called per product or per search. Preview deployments only; no SQL or prompt text is accepted from the request.
import {NextResponse} from 'next/server';
export const dynamic='force-dynamic';
export const maxDuration=300;

const MODEL='claude-haiku-5-5';
const S='medicea_search';
const FORMS=['tablet','effervescent tablet','dispersible tablet','orodispersible tablet','chewable tablet','sublingual tablet','buccal tablet','capsule','chewable capsule','powder','effervescent powder','granules','oral solution','oral suspension','oral drops','syrup','oral spray','solution for injection','powder for injection','concentrate for infusion','cream','ointment','gel','lotion','eye drops','ear drops','nasal spray','inhaler','suppository','transdermal patch','lozenge','other'];
// Routes added on 6 Dec 2026 (owner request) for terms the first list could only call "other".
const ROUTES_EXTRA=['intradermal','intrathecal','epidural','intravitreal','intraocular','intracameral','subconjunctival','intravesical','intraarticular','periarticular','intraarterial','intracardiac','intracoronary','intraosseous','intraperitoneal','intrapleural','intralesional','intratumoral','peritumoral','intracavernous','intrauterine','endocervical','intracerebroventricular','intracisternal','intradiscal','intralymphatic','intraglandular','perineural','infiltration','submucosal','dental','gingival','periodontal','oromucosal','oropharyngeal','laryngopharyngeal','endotracheopulmonary','gastroenteral','intestinal','urethral','haemodialysis','extracorporeal','implantation','iontophoresis','epilesional','intraserosal','intradural','intrasternal','intraventricular cardiac','intrabursal','intraepidermal','scalp','nail'];
// Forms added on 6 Dec 2026 (owner approval) for terms the first list could only call "other". Route stays a separate field.
const FORMS_EXTRA=['suspension for injection','emulsion for injection','dispersion for injection','emulsion for infusion','implant','intrauterine delivery system','vaginal ring','pessary','shampoo','cutaneous solution','cutaneous suspension','cutaneous emulsion','cutaneous spray','cutaneous powder','cutaneous stick','foam','paste','medicated plaster','impregnated dressing','medicated nail lacquer','collodion','bath additive','nasal drops','nebuliser solution','nebuliser suspension','inhalation vapour','medicinal gas','mouthwash','gargle','oromucosal solution','medicated chewing gum','orodispersible film','buccal film','toothpaste','enema','irrigation solution','intravesical solution','solution for haemodialysis or haemofiltration','solution for peritoneal dialysis','solution for organ preservation','radiopharmaceutical kit','radionuclide generator','ophthalmic insert','medicated sponge','tissue sealant','herbal tea','oral gel','oral paste','oral emulsion','dental solution','eye ointment','eye gel'];
const ROUTES=['oral','sublingual','buccal','topical','transdermal','ophthalmic','otic','nasal','inhalation','rectal','vaginal','intravenous','intramuscular','subcutaneous','other'];
const RELEASES=['immediate','prolonged','delayed','modified','unknown'];
const LEGAL=['over-the-counter','pharmacy-only','prescription-only','not stated'];

type Db={$transaction:(fn:(tx:any)=>Promise<any>,opts?:any)=>Promise<any>;$queryRawUnsafe:(sql:string,...v:unknown[])=>Promise<any>;$executeRawUnsafe:(sql:string,...v:unknown[])=>Promise<any>};
let client:Db|undefined;
function tidy(v:string):string{const m=v.match(/postgres(?:ql)?:\/\/[^\s'"]+/);if(m)return m[0];return /^[^\s:@\/]+:[^\s@]+@[^\s\/]+/.test(v)?'postgresql://'+v:v;}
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

// ---- The instructions given to Haiku. Two differently worded versions per kind (pass a and pass b). ----
const COMMON=`You receive a JSON list of numbered terms copied from an official medicines register. Reply with ONLY a JSON array, one object per term, in the same order, each with the term's number as "n". Do not add commentary. If you are not sure about a term, set "sure" to false; never guess.`;
const PROMPTS:Record<string,{a:string;b:string}>={
 substance:{
  a:`${COMMON}\nEach term is the name of an active substance as written in an official register (Italian, French or English, often in capitals; it may include a salt, ester or hydrate; French names often put the salt first, as in "chlorhydrate de ...").\nReturn for each term: "inn", "salt", "kind", "sure". Follow these conventions exactly, so that the same substance always gets the same answer whatever language or register it comes from:\n1. "inn" is the WHO recommended International Nonproprietary Name (rINN) of the active moiety, in English, lowercase, with no salt, ester or hydrate. Where a British or American name differs from the rINN, use the rINN (epinephrine not adrenaline; norepinephrine not noradrenaline; paracetamol not acetaminophen; salbutamol not albuterol; mercaptamine not cysteamine; lidocaine not lignocaine; furosemide not frusemide).\n2. When the rINN is an acid, "inn" is the acid and the cation is the salt ("alendronate sodium" or "sodio alendronato" -> inn "alendronic acid", salt "sodium"; "sodium valproate" -> "valproic acid", "sodium").\n3. For mineral or elemental compounds given for their metal (iron, calcium, magnesium, zinc, potassium, sodium, lithium, aluminium, bismuth, copper, selenium), "inn" is the element name and "salt" is the rest, without oxidation-state words ("ferrous sulfate", "ferroso solfato" -> inn "iron", salt "sulfate"; "calcium carbonate" -> "calcium", "carbonate"; "ferric carboxymaltose" -> "iron", "carboxymaltose").\n4. "salt" is the salt, ester or counter-ion in English, lowercase, INN spelling (mesilate, besilate, tosilate, sulfate, hydrochloride), with no hydration words; null when the term names none.\n5. Ignore hydration and physical-state words (monohydrate, anhydrous, dried, micronised, "base").\n6. A chemically modified derivative with its own INN is a different substance and keeps its own INN (pegfilgrastim is not filgrastim; peginterferon alfa-2a is not interferon alfa-2a).\n7. "kind" is "chemical", "biological", "herbal", "vaccine", "mixture" or "other". For herbal materials, vaccines, allergens and mixtures put a short plain English name in "inn" and null in "salt".\n8. "sure" is false whenever you do not recognise the term or are not certain of the rINN; then set "inn" to null. Never guess.`,
  b:`${COMMON}\nYou are standardising pharmaceutical substance names from medicine registers of different countries. The same substance must always come out identically. For each term give "english" (the full English name, with salt), then split it into "inn" and "salt", plus "kind" and "sure".\nConventions:\n- "inn": the WHO rINN of the active part only, English, lowercase. Never a BAN or USAN synonym when the rINN differs: write epinephrine, norepinephrine, paracetamol, salbutamol, mercaptamine, lidocaine, furosemide.\n- If the rINN itself is an acid (for example alendronic acid, valproic acid, clodronic acid, ibandronic acid), "inn" is that acid and "salt" is the cation, even when the term is written as "...ate sodium".\n- Metal and mineral compounds used to supply the element: "inn" = the element (iron, calcium, magnesium, zinc, potassium, sodium, lithium, aluminium, bismuth, copper, selenium); "salt" = the remaining part, dropping "ferrous"/"ferric" and similar ("ferrous gluconate" -> "iron" + "gluconate"; "magnesium oxide" -> "magnesium" + "oxide").\n- "salt": the salt, ester or counter-ion, English, lowercase, INN spelling (mesilate, besilate, tosilate, sulfate), no water of hydration; null if none is named.\n- Drop hydrate, anhydrous, dried, micronised and "base".\n- Modified derivatives with their own INN stay separate substances (pegfilgrastim, peginterferon alfa-2a, lipegfilgrastim).\n- "kind": "chemical", "biological", "herbal", "vaccine", "mixture" or "other". Herbal materials, vaccines, allergens, mixtures: short plain English name in "inn", "salt" null.\n- Unrecognised or uncertain: "inn" null and "sure" false. Do not invent.`},
 form:{
  a:`${COMMON}\nEach term is a pharmaceutical form as written in the register (Italian, French or English).\nReturn: "form" = exactly one of ${JSON.stringify(FORMS)}. Ignore coating (film-coated, sugar-coated and gastro-resistant tablets are "tablet"; hard and soft capsules are "capsule"). Effervescent or soluble tablets are "effervescent tablet". Use "other" when none fits.\n"release" = one of ${JSON.stringify(RELEASES)}: use "prolonged", "delayed" (gastro-resistant / enteric) or "modified" ONLY when the term itself says so; use "immediate" only if the term itself says so; otherwise "unknown".\n"route" = one of ${JSON.stringify(ROUTES)} ONLY when the term itself names the route or site of use (for example "nasal spray" -> "nasal", "eye drops" -> "ophthalmic", "oral solution" -> "oral", "solution for intravenous infusion" -> "intravenous"); otherwise null. A plain tablet, capsule, cream or "solution for injection" names no route: null.\n"sure" = true/false.`,
  b:`${COMMON}\nClassify each dose-form term. Translate it to English in "english". Then choose "form" from this closed list only: ${JSON.stringify(FORMS)} (coatings are ignored: any coated or gastro-resistant tablet is "tablet"; any hard/soft capsule is "capsule"; soluble/effervescent tablets are "effervescent tablet"; nothing suitable -> "other").\n"release": one of ${JSON.stringify(RELEASES)}. Only what the wording states: prolonged/extended/sustained -> "prolonged"; gastro-resistant/enteric/delayed -> "delayed"; modified -> "modified"; explicitly immediate -> "immediate"; no statement -> "unknown".\n"route": one of ${JSON.stringify(ROUTES)} only if the wording itself names where or how it is given (oral, nasal, eye, ear, rectal, vaginal, cutaneous -> "topical", intravenous, intramuscular, subcutaneous, inhalation, sublingual, buccal, transdermal); if the wording names no route, null. Do not deduce a route from the type of form.\n"sure": true/false.`},
 route:{
  a:`${COMMON}\nEach term is a route of administration as written in the register. Return "route" = exactly one of ${JSON.stringify(ROUTES)} ("cutaneous" is "topical"; "ocular" is "ophthalmic"; "auricular" is "otic"; anything not in the list is "other"), and "sure" = true/false.`,
  b:`${COMMON}\nMap each administration-route term to the closest entry of this closed list and nothing else: ${JSON.stringify(ROUTES)}. Skin application -> "topical"; eye -> "ophthalmic"; ear -> "otic"; by mouth -> "oral"; inhaled -> "inhalation". If no entry is the same route, use "other". Return "route" and "sure" (true/false).`},
 legal:{
  a:`${COMMON}\nEach term is the supply (legal) status of a medicine as written in an official register (Italian, French or English).\nReturn "legal" = exactly one of ${JSON.stringify(LEGAL)}: "over-the-counter" = no prescription needed and may be sold on open sale / self-selection (UK "GSL"; Italian "da banco", OTC); "pharmacy-only" = no prescription needed but supplied only by or under a pharmacist (UK "P"; Italian "non soggetti a prescrizione medica ma non da banco", SOP); "prescription-only" = any kind of medical prescription is required, including restricted, hospital-only or specialist prescriptions (UK "POM"; French "liste I", "liste II", "stupéfiants", and any wording that says who may prescribe or how the prescription must be written); "not stated" = the term does not say. Return "sure" = true/false.`,
  b:`${COMMON}\nDecide, from the wording alone, how each medicine supply class may be obtained. "legal" must be one of ${JSON.stringify(LEGAL)}. A class needing any medical prescription (ordinary, repeatable, non-repeatable, restricted, special, hospital or specialist use) is "prescription-only". A class needing no prescription and allowed on general/open sale is "over-the-counter". A class needing no prescription but available only through a pharmacist is "pharmacy-only". Wording that gives no supply class (for example a note only about monitoring during treatment) is "not stated". Also return "sure" (true/false).`},
};
const BATCH:Record<string,{a:number;b:number}>={substance:{a:60,b:45},form:{a:50,b:35},route:{a:40,b:30},legal:{a:20,b:15}};

function clean(kind:string,o:any):any|null{
 const low=(v:any)=>typeof v==='string'&&v.trim()?v.trim().toLowerCase().replace(/\s+/g,' '):null;
 if(!o||typeof o!=='object')return null;
 const sure=o.sure!==false;
 if(kind==='substance'){const inn=low(o.inn);return {inn,salt:low(o.salt),kind:low(o.kind),english:low(o.english),sure:sure&&!!inn,standard:o.standard!==false};}
 if(kind==='form'){const form=low(o.form),release=low(o.release)||'unknown',route=low(o.route);
  if(!form||!FORMS.includes(form)||!RELEASES.includes(release)||(route&&!ROUTES.includes(route)))return null;
  return {form,release,route,english:low(o.english),sure};}
 if(kind==='route'){const route=low(o.route);return route&&ROUTES.includes(route)?{route,sure}:null;}
 if(kind==='legal'){const legal=low(o.legal);return legal&&LEGAL.includes(legal)?{legal,sure}:null;}
 return null;
}
// Spelling variants of the same word are made identical before answers are compared (no meaning is changed).
const spell=(v:string|null)=>v?v.replace(/sulph/g,'sulf').replace(/\b(me|be|to|e|cam|nap|ed|i)sylate\b/g,'$1silate').replace(/\bhcl\b/g,'hydrochloride').replace(/\s+/g,' ').trim():v;
const saltSpell=(v:string|null)=>{const t=spell(v);return t?t.replace(/\b(mono|di|tri|tetra|hemi|sesqui)(?=(sodium|potassium|calcium|magnesium|hydrochloride|hydrobromide|maleate|fumarate|tartrate|citrate|phosphate|sulfate|mesilate|acetate|succinate|nitrate|lactate)\b)/g,''):t;};
const KEY:Record<string,(x:any)=>string>={substance:x=>`${spell(x.inn)}|${saltSpell(x.salt)||''}`,form:x=>`${x.form}|${x.release}|${x.route||''}`,route:x=>x.route,legal:x=>x.legal};

async function askHaiku(kind:string,pass:'a'|'b',terms:string[],model=MODEL):Promise<{results:(any|null)[];input:number;output:number}>{
 const key=process.env.ANTHROPIC_API_KEY?.trim();if(!key)throw Error('ANTHROPIC_API_KEY missing');
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),90_000);
 try{
  const response=await fetch('https://api.anthropic.com/v1/messages',{method:'POST',cache:'no-store',signal:controller.signal,
   headers:{'Content-Type':'application/json','Authorization':'Bearer '+key,'anthropic-version':'2023-06-01'},
   body:JSON.stringify({model,max_tokens:8000,system:PROMPTS[kind][pass],messages:[{role:'user',content:JSON.stringify(terms.map((t,i)=>({n:i+1,term:t})))}]})});
  const payload:any=await response.json();
  if(!response.ok)throw Error('HAIKU_HTTP_'+response.status+' '+String(payload?.error?.type||''));
  const text=(payload.content||[]).filter((c:any)=>c.type==='text').map((c:any)=>c.text).join('');
  const start=text.indexOf('['),end=text.lastIndexOf(']');
  let arr:any[]=[];try{arr=JSON.parse(text.slice(start,end+1));}catch{arr=[];}
  const byN=new Map<number,any>();for(const o of Array.isArray(arr)?arr:[])if(o&&Number.isInteger(o.n))byN.set(o.n,o);
  return {results:terms.map((_t,i)=>clean(kind,byN.get(i+1))),input:payload.usage?.input_tokens||0,output:payload.usage?.output_tokens||0};
 }finally{clearTimeout(timer);}
}

export async function GET(req:Request){
 if(process.env.VERCEL_ENV!=='preview'||!process.env.MEDICEA_SEARCH_LAYER_DATABASE_URL)return new NextResponse('Not found',{status:404});
 const q=new URL(req.url).searchParams,step=q.get('step')||'',b=q.get('build')||'';
 const json=(o:any,status=200)=>new NextResponse(JSON.stringify(o,(_k,v)=>typeof v==='bigint'?v.toString():v),{status,headers:{'content-type':'application/json'}});
 const started=Date.now();
 try{
  const d=await db();
  const V=`${S}.vocabulary`,U=`${S}.vocabulary_usage`;
  if(step==='init'){
   if(!/^[a-z0-9]{3,12}$/.test(b))return json({error:'build id needed'},400);
   const P=`${S}.presentation_${b}`,I=`${S}.ingredient_${b}`;
   const sqls=[
    `CREATE TABLE IF NOT EXISTS ${V}(kind text NOT NULL, source_system text NOT NULL, source_term text NOT NULL, pass_a jsonb, pass_b jsonb, tries_a int NOT NULL DEFAULT 0, tries_b int NOT NULL DEFAULT 0, std jsonb, state text NOT NULL DEFAULT 'pending', reviewed_by text, updated_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(kind,source_system,source_term))`,
    `CREATE TABLE IF NOT EXISTS ${U}(id bigserial PRIMARY KEY, at timestamptz NOT NULL DEFAULT now(), model text NOT NULL, kind text NOT NULL, pass text NOT NULL, terms int NOT NULL, input_tokens bigint NOT NULL, output_tokens bigint NOT NULL)`,
    `INSERT INTO ${V}(kind,source_system,source_term) SELECT DISTINCT 'substance','IT-AIFA',trim(x) FROM ${P} p, unnest(string_to_array(p.substance_text,'/')) x WHERE p.country='IT' AND p.category='medicine' AND trim(x) NOT IN ('','N.D.') ON CONFLICT DO NOTHING`,
    `INSERT INTO ${V}(kind,source_system,source_term) SELECT DISTINCT 'substance','GB-dmd',s FROM (SELECT substance_source s FROM ${I} WHERE country='GB' UNION SELECT basis_substance_source FROM ${I} WHERE country='GB' AND basis_substance_source IS NOT NULL) t WHERE s IS NOT NULL AND s NOT LIKE '[code %' ON CONFLICT DO NOTHING`,
    `INSERT INTO ${V}(kind,source_system,source_term) SELECT DISTINCT 'form','IT-AIFA',p.forms->0->>'text' FROM ${P} p WHERE p.country='IT' AND p.category='medicine' AND coalesce(p.forms->0->>'text','') NOT IN ('','Non nota') ON CONFLICT DO NOTHING`,
    `INSERT INTO ${V}(kind,source_system,source_term) SELECT DISTINCT 'form','GB-dmd',f->>'text' FROM ${P} p, jsonb_array_elements(p.forms) f WHERE p.country='GB' AND f->>'text' IS NOT NULL ON CONFLICT DO NOTHING`,
    `INSERT INTO ${V}(kind,source_system,source_term) SELECT DISTINCT 'route','GB-dmd',r->>'text' FROM ${P} p, jsonb_array_elements(p.routes) r WHERE p.country='GB' AND r->>'text' IS NOT NULL ON CONFLICT DO NOTHING`,
    `INSERT INTO ${V}(kind,source_system,source_term) SELECT DISTINCT 'legal','IT-AIFA',p.status->>'FORNITURA' FROM ${P} p WHERE p.country='IT' AND coalesce(p.status->>'FORNITURA','')<>'' ON CONFLICT DO NOTHING`,
    `INSERT INTO ${V}(kind,source_system,source_term) SELECT DISTINCT 'legal','GB-dmd',l FROM ${P} p, jsonb_array_elements_text(p.status->'legal_categories') l WHERE p.country='GB' ON CONFLICT DO NOTHING`,
    `INSERT INTO ${V}(kind,source_system,source_term) SELECT DISTINCT 'substance','FR-BDPM',s FROM (SELECT substance_source s FROM ${I} WHERE country='FR' UNION SELECT basis_substance_source FROM ${I} WHERE country='FR' AND basis_substance_source IS NOT NULL) t WHERE s IS NOT NULL AND s<>'' ON CONFLICT DO NOTHING`,
    `INSERT INTO ${V}(kind,source_system,source_term) SELECT DISTINCT 'form','FR-BDPM',p.forms->0->>'text' FROM ${P} p WHERE p.country='FR' AND p.category='medicine' AND coalesce(p.forms->0->>'text','')<>'' ON CONFLICT DO NOTHING`,
    `INSERT INTO ${V}(kind,source_system,source_term) SELECT DISTINCT 'route','FR-BDPM',r->>'text' FROM ${P} p, jsonb_array_elements(p.routes) r WHERE p.country='FR' AND r->>'text' IS NOT NULL ON CONFLICT DO NOTHING`,
    `INSERT INTO ${V}(kind,source_system,source_term) SELECT DISTINCT 'legal','FR-BDPM',c FROM ${P} p, jsonb_array_elements_text(p.status->'supply_conditions') c WHERE p.country='FR' ON CONFLICT DO NOTHING`,
    `INSERT INTO ${V}(kind,source_system,source_term) SELECT DISTINCT 'substance','US-NDC',substance_source FROM ${I} WHERE country='US' ON CONFLICT DO NOTHING`,
    `INSERT INTO ${V}(kind,source_system,source_term) SELECT DISTINCT 'form','US-NDC',p.forms->0->>'text' FROM ${P} p WHERE p.country='US' AND p.category='medicine' AND coalesce(p.forms->0->>'text','')<>'' ON CONFLICT DO NOTHING`,
    `INSERT INTO ${V}(kind,source_system,source_term) SELECT DISTINCT 'route','US-NDC',r->>'text' FROM ${P} p, jsonb_array_elements(p.routes) r WHERE p.country='US' AND p.category='medicine' AND r->>'text' IS NOT NULL ON CONFLICT DO NOTHING`,
    `INSERT INTO ${V}(kind,source_system,source_term) SELECT DISTINCT 'legal','US-NDC',p.status->>'product_type' FROM ${P} p WHERE p.country='US' AND coalesce(p.status->>'product_type','')<>'' ON CONFLICT DO NOTHING`,
    // Canada: only terms used by products that can be compared (marketed, approved or dormant medicines) are sent for mapping.
    `INSERT INTO ${V}(kind,source_system,source_term) SELECT DISTINCT 'substance','CA-DPD',i.substance_source FROM ${I} i JOIN ${P} p USING(country,presentation_id) WHERE i.country='CA' AND p.readiness LIKE 'ready%' ON CONFLICT DO NOTHING`,
    `INSERT INTO ${V}(kind,source_system,source_term) SELECT DISTINCT 'form','CA-DPD',p.forms->0->>'text' FROM ${P} p WHERE p.country='CA' AND p.readiness LIKE 'ready%' AND coalesce(p.forms->0->>'text','')<>'' ON CONFLICT DO NOTHING`,
    `INSERT INTO ${V}(kind,source_system,source_term) SELECT DISTINCT 'route','CA-DPD',r->>'text' FROM ${P} p, jsonb_array_elements(p.routes) r WHERE p.country='CA' AND p.readiness LIKE 'ready%' AND r->>'text' IS NOT NULL ON CONFLICT DO NOTHING`,
    `INSERT INTO ${V}(kind,source_system,source_term) SELECT DISTINCT 'legal','CA-DPD',c FROM ${P} p, jsonb_array_elements_text(p.status->'schedules') c WHERE p.country='CA' ON CONFLICT DO NOTHING`,
    // Spain: terms of products that can be compared. The prescription flag is a yes/no column in the source (sw_receta).
    `INSERT INTO ${V}(kind,source_system,source_term) SELECT DISTINCT 'substance','ES-NOM',i.substance_source FROM ${I} i JOIN ${P} p USING(country,presentation_id) WHERE i.country='ES' AND p.readiness LIKE 'ready%' AND i.substance_source NOT LIKE '[%' ON CONFLICT DO NOTHING`,
    `INSERT INTO ${V}(kind,source_system,source_term) SELECT DISTINCT 'form','ES-NOM',p.forms->0->>'text' FROM ${P} p WHERE p.country='ES' AND p.readiness LIKE 'ready%' AND coalesce(p.forms->0->>'text','')<>'' ON CONFLICT DO NOTHING`,
    `INSERT INTO ${V}(kind,source_system,source_term) SELECT DISTINCT 'route','ES-NOM',r->>'text' FROM ${P} p, jsonb_array_elements(p.routes) r WHERE p.country='ES' AND p.readiness LIKE 'ready%' AND r->>'text' IS NOT NULL ON CONFLICT DO NOTHING`,
    `INSERT INTO ${V}(kind,source_system,source_term) SELECT DISTINCT 'legal','ES-NOM','sw_receta='||(p.status->'flags'->>'sw_receta') FROM ${P} p WHERE p.country='ES' AND p.status->'flags'->>'sw_receta' IS NOT NULL ON CONFLICT DO NOTHING`,
    // Belgium: terms of products that can be compared (the source's own English terms); the delivery modus of their packs, code and description.
    `INSERT INTO ${V}(kind,source_system,source_term) SELECT DISTINCT 'substance','BE-SAM',i.substance_source FROM ${I} i JOIN ${P} p USING(country,presentation_id) WHERE i.country='BE' AND p.readiness LIKE 'ready%' ON CONFLICT DO NOTHING`,
    `INSERT INTO ${V}(kind,source_system,source_term) SELECT DISTINCT 'substance','BE-SAM',i.basis_substance_source FROM ${I} i JOIN ${P} p USING(country,presentation_id) WHERE i.country='BE' AND p.readiness LIKE 'ready%' AND i.basis_substance_source IS NOT NULL ON CONFLICT DO NOTHING`,
    `INSERT INTO ${V}(kind,source_system,source_term) SELECT DISTINCT 'form','BE-SAM',p.forms->0->>'text' FROM ${P} p WHERE p.country='BE' AND p.readiness LIKE 'ready%' AND coalesce(p.forms->0->>'text','')<>'' ON CONFLICT DO NOTHING`,
    `INSERT INTO ${V}(kind,source_system,source_term) SELECT DISTINCT 'route','BE-SAM',r->>'text' FROM ${P} p, jsonb_array_elements(p.routes) r WHERE p.country='BE' AND p.readiness LIKE 'ready%' AND r->>'text' IS NOT NULL ON CONFLICT DO NOTHING`,
    `INSERT INTO ${V}(kind,source_system,source_term) SELECT DISTINCT 'legal','BE-SAM',c FROM ${P} p, jsonb_array_elements_text(p.status->'delivery') c WHERE p.country='BE' AND p.status->>'status_raw'='AUTHORIZED' ON CONFLICT DO NOTHING`,
    // Czechia: terms of products that can be compared (English names from SÚKL's own code lists where given, otherwise its Latin or Czech names).
    `INSERT INTO ${V}(kind,source_system,source_term) SELECT DISTINCT 'substance','CZ-SUKL',x.s FROM ${I} i JOIN ${P} p USING(country,presentation_id) CROSS JOIN LATERAL (VALUES (i.substance_source),(i.basis_substance_source)) x(s) WHERE i.country='CZ' AND p.readiness LIKE 'ready%' AND x.s IS NOT NULL ON CONFLICT DO NOTHING`,
    `INSERT INTO ${V}(kind,source_system,source_term) SELECT DISTINCT 'form','CZ-SUKL',p.forms->0->>'text' FROM ${P} p WHERE p.country='CZ' AND p.readiness LIKE 'ready%' AND coalesce(p.forms->0->>'text','')<>'' ON CONFLICT DO NOTHING`,
    `INSERT INTO ${V}(kind,source_system,source_term) SELECT DISTINCT 'route','CZ-SUKL',r->>'text' FROM ${P} p, jsonb_array_elements(p.routes) r WHERE p.country='CZ' AND p.readiness LIKE 'ready%' AND r->>'text' IS NOT NULL ON CONFLICT DO NOTHING`,
    `INSERT INTO ${V}(kind,source_system,source_term) SELECT DISTINCT 'legal','CZ-SUKL',c FROM ${P} p, jsonb_array_elements_text(p.status->'dispensing') c WHERE p.country='CZ' AND p.status->>'reg' IN ('R','B') ON CONFLICT DO NOTHING`,
    // Austria: terms of products that can be compared (the register's German substance names and form terms); the legal term is the register's prescription status and supply channel, joined.
    `INSERT INTO ${V}(kind,source_system,source_term) SELECT DISTINCT 'substance','AT-BASG',i.substance_source FROM ${I} i JOIN ${P} p USING(country,presentation_id) WHERE i.country='AT' AND p.readiness LIKE 'ready%' ON CONFLICT DO NOTHING`,
    `INSERT INTO ${V}(kind,source_system,source_term) SELECT DISTINCT 'form','AT-BASG',p.forms->0->>'text' FROM ${P} p WHERE p.country='AT' AND p.readiness LIKE 'ready%' AND coalesce(p.forms->0->>'text','')<>'' ON CONFLICT DO NOTHING`,
    `INSERT INTO ${V}(kind,source_system,source_term) SELECT DISTINCT 'legal','AT-BASG',p.status->>'legal' FROM ${P} p WHERE p.country='AT' AND p.status->>'legal' IS NOT NULL ON CONFLICT DO NOTHING`,
    // The Netherlands: terms of medicines that can be compared (the file's Dutch substance names, form terms and routes); the legal term is one of the regulator's four supply categories, as listed.
    `INSERT INTO ${V}(kind,source_system,source_term) SELECT DISTINCT 'substance','NL-CBG',x.s FROM ${I} i JOIN ${P} p USING(country,presentation_id) CROSS JOIN LATERAL (VALUES (i.substance_source),(i.basis_substance_source)) x(s) WHERE i.country='NL' AND p.readiness LIKE 'ready%' AND x.s IS NOT NULL ON CONFLICT DO NOTHING`,
    `INSERT INTO ${V}(kind,source_system,source_term) SELECT DISTINCT 'form','NL-CBG',p.forms->0->>'text' FROM ${P} p WHERE p.country='NL' AND p.readiness LIKE 'ready%' AND coalesce(p.forms->0->>'text','')<>'' ON CONFLICT DO NOTHING`,
    `INSERT INTO ${V}(kind,source_system,source_term) SELECT DISTINCT 'route','NL-CBG',r->>'text' FROM ${P} p, jsonb_array_elements(p.routes) r WHERE p.country='NL' AND p.readiness LIKE 'ready%' AND r->>'text' IS NOT NULL ON CONFLICT DO NOTHING`,
    `INSERT INTO ${V}(kind,source_system,source_term) SELECT DISTINCT 'legal','NL-CBG',(regexp_match(trim(t.seg),'^(Uitsluitend recept|Uitsluitend apotheek of drogist|Uitsluitend apotheek|Algemene verkoop)'))[1] FROM ${P} p CROSS JOIN LATERAL unnest(string_to_array(p.status->>'legal',';')) t(seg) WHERE p.country='NL' AND trim(t.seg) ~ '^(Uitsluitend recept|Uitsluitend apotheek|Algemene verkoop)' ON CONFLICT DO NOTHING`,
    `INSERT INTO ${V}(kind,source_system,source_term) SELECT DISTINCT 'substance','DK-DKMA',i.substance_source FROM ${I} i JOIN ${P} p USING(country,presentation_id) WHERE i.country='DK' AND p.readiness LIKE 'ready%' ON CONFLICT DO NOTHING`,
    `INSERT INTO ${V}(kind,source_system,source_term) SELECT DISTINCT 'form','DK-DKMA',p.forms->0->>'text' FROM ${P} p WHERE p.country='DK' AND p.readiness LIKE 'ready%' AND coalesce(p.forms->0->>'text','')<>'' ON CONFLICT DO NOTHING`,
    `INSERT INTO ${V}(kind,source_system,source_term) SELECT DISTINCT 'legal','DK-DKMA',t.x FROM ${P} p CROSS JOIN LATERAL jsonb_array_elements_text(coalesce(p.status->'legal_terms','[]'::jsonb)) t(x) WHERE p.country='DK' ON CONFLICT DO NOTHING`,
    // Denmark: every dispensing group the newest verified price-site copy shows (the code as given, after the word the site uses for it).
    `INSERT INTO ${V}(kind,source_system,source_term) SELECT DISTINCT 'legal','DK-DKMA','Udleveringsgruppe '||(m.raw_fields->>'Udleveringsgruppe') FROM medicine_catalogue.product m WHERE m.snapshot_id=(SELECT snapshot_id FROM medicine_catalogue.source_snapshot WHERE market_code='DK' AND snapshot_id LIKE 'dk-medicinpriser-%' AND import_verified ORDER BY retrieved_at DESC LIMIT 1) AND coalesce(m.raw_fields->>'Udleveringsgruppe','') NOT IN ('','-') ON CONFLICT DO NOTHING`,
   ];
   const out:number[]=[];for(const sql of sqls)out.push(await d.$executeRawUnsafe(sql));
   return json({step,ms:Date.now()-started,rows_affected:out});
  }
  if(step==='run'){
   // Work through terms that still lack a pass, until about 3.5 minutes have gone; call again to continue.
   const totals={calls:0,terms:0,input:0,output:0,failed_batches:0};
   const todo:{kind:string;pass:'a'|'b';terms:string[];system:string}[]=[];
   for(const pass of ['a','b'] as const){
    const rows:any[]=await d.$queryRawUnsafe(`SELECT kind,source_system,source_term FROM ${V} WHERE pass_${pass} IS NULL AND tries_${pass}<3 ORDER BY kind,source_system,${pass==='a'?'source_term':'md5(source_term)'}`);
    const groups=new Map<string,string[]>();for(const r of rows){const k=r.kind+'\u0001'+r.source_system;(groups.get(k)||groups.set(k,[]).get(k)!).push(r.source_term);}
    for(const [k,terms] of groups){const [kind,system]=k.split('\u0001');const size=BATCH[kind][pass];for(let i=0;i<terms.length;i+=size)todo.push({kind,pass,terms:terms.slice(i,i+size),system});}
   }
   let next=0;
   const worker=async()=>{while(next<todo.length&&Date.now()-started<205_000){const job=todo[next++];
    try{const r=await askHaiku(job.kind,job.pass,job.terms);totals.calls++;totals.terms+=job.terms.length;totals.input+=r.input;totals.output+=r.output;
     const payload=job.terms.map((t,i)=>({t,r:r.results[i]}));
     await d.$executeRawUnsafe(`UPDATE ${V} v SET pass_${job.pass}=x.r, tries_${job.pass}=v.tries_${job.pass}+1, updated_at=now() FROM jsonb_to_recordset($1::jsonb) AS x(t text, r jsonb) WHERE v.kind=$2 AND v.source_system=$3 AND v.source_term=x.t`,JSON.stringify(payload),job.kind,job.system);
     await d.$executeRawUnsafe(`INSERT INTO ${U}(model,kind,pass,terms,input_tokens,output_tokens) VALUES($1,$2,$3,$4,$5,$6)`,MODEL,job.kind,job.pass,job.terms.length,r.input,r.output);
    }catch(e:any){totals.failed_batches++;console.warn('[Vocabulary]',String(e?.message||e).slice(0,120));
     await d.$executeRawUnsafe(`UPDATE ${V} v SET tries_${job.pass}=v.tries_${job.pass}+1 FROM jsonb_to_recordset($1::jsonb) AS x(t text) WHERE v.kind=$2 AND v.source_system=$3 AND v.source_term=x.t`,JSON.stringify(job.terms.map(t=>({t}))),job.kind,job.system).catch(()=>{});}
   }};
   await Promise.all(Array.from({length:4},worker));
   const left:any[]=await d.$queryRawUnsafe(`SELECT count(*) FILTER (WHERE pass_a IS NULL AND tries_a<3)::int AS pass_a_left, count(*) FILTER (WHERE pass_b IS NULL AND tries_b<3)::int AS pass_b_left FROM ${V}`);
   return json({step,ms:Date.now()-started,batches_planned:todo.length,...totals,left:left[0]});
  }
  if(step==='settle'){
   // Compare the two passes in code. Agreement and both "sure" -> confirmed. Anything else -> review. No AI here.
   const sys=q.get('system')||'';if(!/^[A-Z]{2}-[A-Za-z]{2,12}$/.test(sys))return json({error:'system needed (for example FR-BDPM): only that source system is settled'},400);
   const rows:any[]=await d.$queryRawUnsafe(`SELECT kind,source_system,source_term,pass_a,pass_b FROM ${V} WHERE state<>'reviewed' AND state NOT LIKE '%extended form list%' AND state NOT LIKE '%extended route list%' AND source_system=$1`,sys);
   const out=rows.map(r=>{const a=typeof r.pass_a==='string'?JSON.parse(r.pass_a):r.pass_a,bb=typeof r.pass_b==='string'?JSON.parse(r.pass_b):r.pass_b;
    const ok=a&&bb&&a.sure!==false&&bb.sure!==false&&KEY[r.kind](a)===KEY[r.kind](bb);
    const std=ok?(r.kind==='substance'?{inn:a.inn,salt:a.salt,kind:a.kind}:r.kind==='form'?{form:a.form,release:a.release,route:a.route}:r.kind==='route'?{route:a.route}:{legal:a.legal}):null;
    return {k:r.kind,s:r.source_system,t:r.source_term,std,state:ok?'confirmed':(!a||!bb?'review: no usable answer':(a.sure===false||bb.sure===false?'review: model unsure':'review: passes disagree'))};});
   for(let i=0;i<out.length;i+=3000)await d.$executeRawUnsafe(`UPDATE ${V} v SET std=x.std, state=x.state, updated_at=now() FROM jsonb_to_recordset($1::jsonb) AS x(k text,s text,t text,std jsonb,state text) WHERE v.kind=x.k AND v.source_system=x.s AND v.source_term=x.t`,JSON.stringify(out.slice(i,i+3000)));
   return json({step,ms:Date.now()-started,settled:out.length});
  }
  if(step==='status'){
   const only=q.get('system')||'';
   const by=await d.$queryRawUnsafe(`SELECT kind,source_system,state,count(*)::int AS terms, count(*) FILTER (WHERE pass_a IS NULL AND tries_a<3)::int AS pass_a_left, count(*) FILTER (WHERE pass_b IS NULL AND tries_b<3)::int AS pass_b_left FROM ${V} WHERE ($1='' OR source_system=$1) GROUP BY 1,2,3 ORDER BY 1,2,3`,only);
   const usage=await d.$queryRawUnsafe(`SELECT model,count(*)::int AS calls,sum(terms)::int AS terms,sum(input_tokens)::bigint AS input_tokens,sum(output_tokens)::bigint AS output_tokens FROM ${U} GROUP BY 1`);
   return json({step,by,usage});
  }
  if(step==='sample'){
   const kind=q.get('kind')||'substance',system=q.get('system')||'IT-AIFA',state=q.get('state')||'confirmed';
   const n=Math.min(200,Math.max(1,Number(q.get('n'))||50));
   const rows=await d.$queryRawUnsafe(`SELECT source_term,std,pass_a,pass_b,state FROM ${V} WHERE kind=$1 AND source_system=$2 AND state LIKE $3 ORDER BY md5(source_term) LIMIT ${n}`,kind,system,state+'%');
   return json({step,kind,system,rows});
  }

  if(step==='reset_substances'){
   // Substances are mapped again under the stricter naming conventions (round 2). Earlier answers are cleared.
   const n=await d.$executeRawUnsafe(`UPDATE ${V} SET pass_a=NULL, pass_b=NULL, pass_c=NULL, tries_a=0, tries_b=0, tries_c=0, std=NULL, state='pending' WHERE kind='substance'`);
   return json({step,reset:n});
  }

  if(step==='decide'){
   // Final decision for terms still in review: Fable sees the term AND the earlier answers, and decides under the same conventions.
   const model='claude-fable-5-2';
   await d.$executeRawUnsafe(`ALTER TABLE ${V} ADD COLUMN IF NOT EXISTS pass_d jsonb, ADD COLUMN IF NOT EXISTS tries_d int NOT NULL DEFAULT 0, ADD COLUMN IF NOT EXISTS model_d text, ADD COLUMN IF NOT EXISTS made_up_as text, ADD COLUMN IF NOT EXISTS made_up_a text, ADD COLUMN IF NOT EXISTS made_up_b text`);
   const rows:any[]=await d.$queryRawUnsafe(`SELECT kind,source_system,source_term,pass_a,pass_b,pass_c FROM ${V} WHERE state LIKE 'review%' AND pass_d IS NULL AND tries_d<2 ORDER BY kind,source_system,md5('d'||source_term)`);
   const P=(v:any)=>typeof v==='string'?JSON.parse(v):v;
   const groups=new Map<string,any[]>();for(const r of rows){const k=r.kind+'\u0001'+r.source_system;(groups.get(k)||groups.set(k,[]).get(k)!).push(r);}
   const todo:{kind:string;system:string;rows:any[]}[]=[];
   for(const [k,list] of groups){const [kind,system]=k.split('\u0001');for(let i=0;i<list.length;i+=25)todo.push({kind,system,rows:list.slice(i,i+25)});}
   const totals={calls:0,terms:0,input:0,output:0,failed_batches:0,first_error:''};let next=0;
   const extra=`\nAdditional task. Each item also carries "candidates": earlier answers that disagreed or were uncertain. Decide the correct answer under the conventions above; you may pick one candidate or give your own. Add "standard": false when no single standard name exists for the term (an undefined mixture, a herbal or allergen extract, a descriptively named vaccine); in that case still give the best short plain English name. Set "sure": false only if you cannot decide.`;
   const key=process.env.ANTHROPIC_API_KEY?.trim();
   const worker=async()=>{while(next<todo.length&&Date.now()-started<200_000){const job=todo[next++];
    try{
     const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),110_000);
     let payload:any;try{const response=await fetch('https://api.anthropic.com/v1/messages',{method:'POST',cache:'no-store',signal:controller.signal,headers:{'Content-Type':'application/json','Authorization':'Bearer '+key,'anthropic-version':'2023-06-01'},
       body:JSON.stringify({model,max_tokens:8000,system:PROMPTS[job.kind].a+extra,messages:[{role:'user',content:JSON.stringify(job.rows.map((r,i)=>({n:i+1,term:r.source_term,candidates:[P(r.pass_a),P(r.pass_b),P(r.pass_c)].filter(Boolean)})))}]})});
      payload=await response.json();if(!response.ok)throw Error('HTTP_'+response.status+' '+String(payload?.error?.type||''));}finally{clearTimeout(timer);}
     const text=(payload.content||[]).filter((c:any)=>c.type==='text').map((c:any)=>c.text).join('');
     let arr:any[]=[];try{arr=JSON.parse(text.slice(text.indexOf('['),text.lastIndexOf(']')+1));}catch{arr=[];}
     const byN=new Map<number,any>();for(const o of Array.isArray(arr)?arr:[])if(o&&Number.isInteger(o.n))byN.set(o.n,o);
     totals.calls++;totals.terms+=job.rows.length;totals.input+=payload.usage?.input_tokens||0;totals.output+=payload.usage?.output_tokens||0;
     await d.$executeRawUnsafe(`UPDATE ${V} v SET pass_d=x.r, model_d=$4, tries_d=v.tries_d+1, updated_at=now() FROM jsonb_to_recordset($1::jsonb) AS x(t text, r jsonb) WHERE v.kind=$2 AND v.source_system=$3 AND v.source_term=x.t`,JSON.stringify(job.rows.map((r,i)=>({t:r.source_term,r:clean(job.kind,byN.get(i+1))}))),job.kind,job.system,model);
     await d.$executeRawUnsafe(`INSERT INTO ${U}(model,kind,pass,terms,input_tokens,output_tokens) VALUES($1,$2,'d',$3,$4,$5)`,model,job.kind,job.rows.length,payload.usage?.input_tokens||0,payload.usage?.output_tokens||0);
    }catch(e:any){totals.failed_batches++;if(!totals.first_error)totals.first_error=String(e?.message||e).slice(0,140);
     await d.$executeRawUnsafe(`UPDATE ${V} v SET tries_d=v.tries_d+1 FROM jsonb_to_recordset($1::jsonb) AS x(t text) WHERE v.kind=$2 AND v.source_system=$3 AND v.source_term=x.t`,JSON.stringify(job.rows.map(r=>({t:r.source_term}))),job.kind,job.system).catch(()=>{});}
   }};
   await Promise.all(Array.from({length:6},worker));
   const left:any[]=await d.$queryRawUnsafe(`SELECT count(*)::int AS left FROM ${V} WHERE state LIKE 'review%' AND pass_d IS NULL AND tries_d<2`);
   return json({step,model,ms:Date.now()-started,batches_planned:todo.length,...totals,left:left[0].left});
  }
  if(step==='made_up'){
   // For every form term: is the product supplied in one form to be made up into another before use? Two models, compared in code.
   await d.$executeRawUnsafe(`ALTER TABLE ${V} ADD COLUMN IF NOT EXISTS made_up_as text, ADD COLUMN IF NOT EXISTS made_up_a text, ADD COLUMN IF NOT EXISTS made_up_b text`);
   const system=`You receive a JSON list of numbered pharmaceutical form terms from an official medicines register (Italian, French or English). Reply with ONLY a JSON array, one object per term, with the term's number as "n" and "made_up_as".\n"made_up_as" is one of ${JSON.stringify(FORMS)} ONLY when the wording of the term itself says the product is supplied in one form to be prepared into another before use, and it names that other form: "powder for oral suspension", "polvere per sospensione orale" or "poudre pour suspension buvable" -> "oral suspension"; "granules for oral solution" or "granulato per soluzione orale" -> "oral solution"; "powder for solution for injection", "powder and solvent for solution for injection" or "polvere per soluzione iniettabile" -> "solution for injection". In every other case, including ready-made forms, effervescent or dispersible tablets, and concentrates or powders for infusion, "made_up_as" is "none". Do not deduce anything the wording does not say.`;
   const totals={calls:0,input:0,output:0,failed:0,first_error:''};
   const key=process.env.ANTHROPIC_API_KEY?.trim();
   for(const [col,model] of [['made_up_a','claude-fable-5-2'],['made_up_b',MODEL]] as const){
    const rows:any[]=await d.$queryRawUnsafe(`SELECT source_system,source_term FROM ${V} WHERE kind='form' AND ${col} IS NULL ORDER BY source_system,${col==='made_up_a'?'source_term':'md5(source_term)'}`);
    const jobs:any[][]=[];for(let i=0;i<rows.length;i+=40)jobs.push(rows.slice(i,i+40));
    let next=0;
    const worker=async()=>{while(next<jobs.length&&Date.now()-started<200_000){const job=jobs[next++];
     try{const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),100_000);let payload:any;
      try{const response=await fetch('https://api.anthropic.com/v1/messages',{method:'POST',cache:'no-store',signal:controller.signal,headers:{'Content-Type':'application/json','Authorization':'Bearer '+key,'anthropic-version':'2023-06-01'},
        body:JSON.stringify({model,max_tokens:6000,system,messages:[{role:'user',content:JSON.stringify(job.map((r,i)=>({n:i+1,term:r.source_term})))}]})});
       payload=await response.json();if(!response.ok)throw Error('HTTP_'+response.status+' '+String(payload?.error?.type||''));}finally{clearTimeout(timer);}
      const text=(payload.content||[]).filter((c:any)=>c.type==='text').map((c:any)=>c.text).join('');
      let arr:any[]=[];try{arr=JSON.parse(text.slice(text.indexOf('['),text.lastIndexOf(']')+1));}catch{arr=[];}
      const byN=new Map<number,any>();for(const o of Array.isArray(arr)?arr:[])if(o&&Number.isInteger(o.n))byN.set(o.n,o);
      totals.calls++;totals.input+=payload.usage?.input_tokens||0;totals.output+=payload.usage?.output_tokens||0;
      const out=job.map((r,i)=>{const v=String(byN.get(i+1)?.made_up_as||'').trim().toLowerCase();return {s:r.source_system,t:r.source_term,v:v==='none'||FORMS.includes(v)?v:null};});
      await d.$executeRawUnsafe(`UPDATE ${V} v SET ${col}=x.v FROM jsonb_to_recordset($1::jsonb) AS x(s text,t text,v text) WHERE v.kind='form' AND v.source_system=x.s AND v.source_term=x.t`,JSON.stringify(out));
      await d.$executeRawUnsafe(`INSERT INTO ${U}(model,kind,pass,terms,input_tokens,output_tokens) VALUES($1,'form',$2,$3,$4,$5)`,model,col,job.length,payload.usage?.input_tokens||0,payload.usage?.output_tokens||0);
     }catch(e:any){totals.failed++;if(!totals.first_error)totals.first_error=String(e?.message||e).slice(0,140);}
    }};
    await Promise.all(Array.from({length:6},worker));
   }
   await d.$executeRawUnsafe(`UPDATE ${V} SET made_up_as=CASE WHEN made_up_a IS NOT NULL AND made_up_a=made_up_b AND made_up_a<>'none' THEN made_up_a END WHERE kind='form'`);
   const res=await d.$queryRawUnsafe(`SELECT count(*)::int AS form_terms, count(*) FILTER (WHERE made_up_a IS NULL OR made_up_b IS NULL)::int AS unanswered, count(*) FILTER (WHERE made_up_as IS NOT NULL)::int AS made_up, count(*) FILTER (WHERE made_up_a IS DISTINCT FROM made_up_b AND made_up_a IS NOT NULL AND made_up_b IS NOT NULL)::int AS models_disagree FROM ${V} WHERE kind='form'`);
   return json({step,ms:Date.now()-started,...totals,result:res});
  }
  if(step==='settle3'){
   // Apply Fable's decisions. Nothing else changes.
   const rows:any[]=await d.$queryRawUnsafe(`SELECT kind,source_system,source_term,pass_d FROM ${V} WHERE state LIKE 'review%' AND pass_d IS NOT NULL`);
   const P=(v:any)=>typeof v==='string'?JSON.parse(v):v;
   const out=rows.map(r=>{const x=P(r.pass_d);const ok=x&&x.sure!==false;
    const std=ok?(r.kind==='substance'?{inn:spell(x.inn),salt:saltSpell(x.salt),kind:x.kind,standard:x.standard!==false}:r.kind==='form'?{form:x.form,release:x.release,route:x.route}:r.kind==='route'?{route:x.route}:{legal:x.legal}):null;
    return {k:r.kind,s:r.source_system,t:r.source_term,std,state:ok?(r.kind==='substance'&&x.standard===false?'confirmed (decided by Fable; no standard name exists)':'confirmed (decided by Fable)'):'review: undecided'};});
   if(out.length)await d.$executeRawUnsafe(`UPDATE ${V} v SET std=x.std, state=x.state, updated_at=now() FROM jsonb_to_recordset($1::jsonb) AS x(k text,s text,t text,std jsonb,state text) WHERE v.kind=x.k AND v.source_system=x.s AND v.source_term=x.t`,JSON.stringify(out));
   return json({step,ms:Date.now()-started,settled:out.length});
  }
  if(step==='decided_sample'){
   const rows=await d.$queryRawUnsafe(`SELECT kind, source_system, source_term AS term, std, state FROM ${V} WHERE state LIKE 'confirmed (decided by Fable%' ORDER BY md5('s'||source_term) LIMIT 40`);
   return new NextResponse((rows as any[]).map(r=>`${r.kind} | ${r.source_system} | ${r.term} => ${JSON.stringify(typeof r.std==='string'?JSON.parse(r.std):r.std)}${/no standard/.test(r.state)?' [no standard name]':''}`).join('\n'),{headers:{'content-type':'text/plain; charset=utf-8'}});
  }
  if(step==='adjudicate'){
   // Third, independent answer from a stronger model, ONLY for terms still in review. It is not shown the earlier answers.
   const model=q.get('model')==='sonnet'?'claude-sonnet-5-5':'claude-opus-5-5';
   await d.$executeRawUnsafe(`ALTER TABLE ${V} ADD COLUMN IF NOT EXISTS pass_c jsonb, ADD COLUMN IF NOT EXISTS tries_c int NOT NULL DEFAULT 0, ADD COLUMN IF NOT EXISTS model_c text`);
   const rows:any[]=await d.$queryRawUnsafe(`SELECT kind,source_system,source_term FROM ${V} WHERE state LIKE 'review%' AND pass_c IS NULL AND tries_c<2 ORDER BY kind,source_system,md5('c'||source_term)`);
   const groups=new Map<string,string[]>();for(const r of rows){const k=r.kind+'\u0001'+r.source_system;(groups.get(k)||groups.set(k,[]).get(k)!).push(r.source_term);}
   const todo:{kind:string;system:string;terms:string[]}[]=[];
   for(const [k,terms] of groups){const [kind,system]=k.split('\u0001');for(let i=0;i<terms.length;i+=30)todo.push({kind,system,terms:terms.slice(i,i+30)});}
   const totals={calls:0,terms:0,input:0,output:0,failed_batches:0,first_error:''};let next=0;
   const worker=async()=>{while(next<todo.length&&Date.now()-started<200_000){const job=todo[next++];
    try{const r=await askHaiku(job.kind,'a',job.terms,model);totals.calls++;totals.terms+=job.terms.length;totals.input+=r.input;totals.output+=r.output;
     await d.$executeRawUnsafe(`UPDATE ${V} v SET pass_c=x.r, model_c=$4, tries_c=v.tries_c+1, updated_at=now() FROM jsonb_to_recordset($1::jsonb) AS x(t text, r jsonb) WHERE v.kind=$2 AND v.source_system=$3 AND v.source_term=x.t`,JSON.stringify(job.terms.map((t,i)=>({t,r:r.results[i]}))),job.kind,job.system,model);
     await d.$executeRawUnsafe(`INSERT INTO ${U}(model,kind,pass,terms,input_tokens,output_tokens) VALUES($1,$2,'c',$3,$4,$5)`,model,job.kind,job.terms.length,r.input,r.output);
    }catch(e:any){totals.failed_batches++;if(!totals.first_error)totals.first_error=String(e?.message||e).slice(0,120);
     await d.$executeRawUnsafe(`UPDATE ${V} v SET tries_c=v.tries_c+1 FROM jsonb_to_recordset($1::jsonb) AS x(t text) WHERE v.kind=$2 AND v.source_system=$3 AND v.source_term=x.t`,JSON.stringify(job.terms.map(t=>({t}))),job.kind,job.system).catch(()=>{});}
   }};
   await Promise.all(Array.from({length:6},worker));
   const left:any[]=await d.$queryRawUnsafe(`SELECT count(*)::int AS left FROM ${V} WHERE state LIKE 'review%' AND pass_c IS NULL AND tries_c<2`);
   return json({step,model,ms:Date.now()-started,batches_planned:todo.length,...totals,left:left[0].left});
  }
  if(step==='settle2'){
   // Final comparison in code. Confirmed when the two Haiku passes agree, or when the stronger model's independent
   // answer agrees with one of them. Anything else stays in review and is never used for matching.
   const sys=q.get('system')||'';if(!/^[A-Z]{2}-[A-Za-z]{2,12}$/.test(sys))return json({error:'system needed (for example FR-BDPM): only that source system is settled'},400);
   const rows:any[]=await d.$queryRawUnsafe(`SELECT kind,source_system,source_term,pass_a,pass_b,pass_c FROM ${V} WHERE state<>'reviewed' AND state NOT LIKE '%extended form list%' AND state NOT LIKE '%extended route list%' AND source_system=$1`,sys);
   const P=(v:any)=>typeof v==='string'?JSON.parse(v):v;
   const out=rows.map(r=>{const a=P(r.pass_a),bb=P(r.pass_b),c=P(r.pass_c),key=KEY[r.kind];
    let pick:any=null,how='';
    if(a&&bb&&a.sure!==false&&bb.sure!==false&&key(a)===key(bb)){pick=a;how='confirmed';}
    else if(c&&c.sure!==false&&((a&&key(a)===key(c))||(bb&&key(bb)===key(c)))){pick=c;how='confirmed (third answer agreed)';}
    const std=pick?(r.kind==='substance'?{inn:spell(pick.inn),salt:saltSpell(pick.salt),kind:pick.kind}:r.kind==='form'?{form:pick.form,release:pick.release,route:pick.route}:r.kind==='route'?{route:pick.route}:{legal:pick.legal}):null;
    const why=pick?how:(c?(c.sure===false?'review: stronger model also unsure':'review: three different answers'):'review: no third answer');
    return {k:r.kind,s:r.source_system,t:r.source_term,std,state:why};});
   for(let i=0;i<out.length;i+=3000)await d.$executeRawUnsafe(`UPDATE ${V} v SET std=x.std, state=x.state, updated_at=now() FROM jsonb_to_recordset($1::jsonb) AS x(k text,s text,t text,std jsonb,state text) WHERE v.kind=x.k AND v.source_system=x.s AND v.source_term=x.t`,JSON.stringify(out.slice(i,i+3000)));
   return json({step,ms:Date.now()-started,settled:out.length});
  }
  if(step==='crosscheck'){
   // Official check: where the NHS itself names the base substance of an ingredient, the mapping must agree with it.
   if(!/^[a-z0-9]{3,12}$/.test(b))return json({error:'build id needed'},400);
   const I=`${S}.ingredient_${b}`,P2=`${S}.presentation_${b}`;
   const pairs=`(SELECT DISTINCT substance_source s, basis_substance_source bs FROM ${I} WHERE country='GB' AND basis_substance_source IS NOT NULL)`;
   const join=`FROM ${pairs} p LEFT JOIN ${V} vs ON vs.kind='substance' AND vs.source_system='GB-dmd' AND vs.source_term=p.s LEFT JOIN ${V} vb ON vb.kind='substance' AND vb.source_system='GB-dmd' AND vb.source_term=p.bs`;
   const summary=await d.$queryRawUnsafe(`SELECT count(*)::int AS official_pairs, count(*) FILTER (WHERE vs.state LIKE 'confirmed%' AND vb.state LIKE 'confirmed%')::int AS both_mapped, count(*) FILTER (WHERE vs.state LIKE 'confirmed%' AND vb.state LIKE 'confirmed%' AND vs.std->>'inn'=vb.std->>'inn')::int AS mapping_agrees_with_nhs ${join}`);
   const disagree=await d.$queryRawUnsafe(`SELECT p.s AS ingredient, p.bs AS nhs_base, vs.std->>'inn' AS mapped_ingredient_to, vb.std->>'inn' AS mapped_base_to ${join} WHERE vs.state LIKE 'confirmed%' AND vb.state LIKE 'confirmed%' AND vs.std->>'inn'<>vb.std->>'inn' ORDER BY 1 LIMIT 40`);
   const overlap=await d.$queryRawUnsafe(`SELECT count(*)::int AS italian_substances_confirmed, count(*) FILTER (WHERE EXISTS(SELECT 1 FROM ${V} g WHERE g.kind='substance' AND g.source_system='GB-dmd' AND g.state LIKE 'confirmed%' AND g.std->>'inn'=i.std->>'inn'))::int AS also_found_in_uk FROM ${V} i WHERE i.kind='substance' AND i.source_system='IT-AIFA' AND i.state LIKE 'confirmed%'`);
   const impact=await d.$queryRawUnsafe(`SELECT v.source_system, v.kind, count(DISTINCT v.source_term)::int AS terms_in_review FROM ${V} v WHERE v.state LIKE 'review%' GROUP BY 1,2 ORDER BY 1,2`);
   const itImpact=await d.$queryRawUnsafe(`SELECT count(*)::int AS ready_italian_packs, count(*) FILTER (WHERE EXISTS(SELECT 1 FROM unnest(string_to_array(p.substance_text,'/')) x JOIN ${V} v ON v.kind='substance' AND v.source_system='IT-AIFA' AND v.source_term=trim(x) WHERE v.state LIKE 'review%'))::int AS blocked_by_a_substance_in_review, count(*) FILTER (WHERE EXISTS(SELECT 1 FROM ${V} v WHERE v.kind='form' AND v.source_system='IT-AIFA' AND v.source_term=p.forms->0->>'text' AND v.state LIKE 'review%'))::int AS blocked_by_a_form_in_review FROM ${P2} p WHERE p.country='IT' AND p.readiness LIKE 'ready%'`);
   return json({step,summary,disagree,overlap,impact,itImpact});
  }
  if(step==='canon'){
   // One standard name per substance across all countries. Each distinct standard name already in the vocabulary is checked once:
   // if it is a synonym or spelling variant of a WHO recommended name, that recommended name is recorded. Two models answer
   // independently; a change is applied only when both give the same answer. A different substance is never merged.
   const A=`${S}.inn_alias`;
   await d.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS ${A}(inn text PRIMARY KEY, answer_a text, answer_b text, canonical text, applied boolean NOT NULL DEFAULT false, updated_at timestamptz NOT NULL DEFAULT now())`);
   await d.$executeRawUnsafe(`INSERT INTO ${A}(inn) SELECT DISTINCT std->>'inn' FROM ${V} WHERE kind='substance' AND state LIKE 'confirmed%' AND std->>'inn' IS NOT NULL AND state NOT LIKE '%no standard name%' ON CONFLICT DO NOTHING`);
   const system=`You receive a JSON list of numbered names of pharmaceutical active substances, in English, lowercase. Reply with ONLY a JSON array, one object per name, with the name's number as "n" and "rinn".\n"rinn" is the WHO recommended International Nonproprietary Name (rINN) of exactly that substance, lowercase.\n- If the name is only a synonym or spelling variant of the rINN (a British, American or Japanese name, an older name, or another spelling), return the rINN: cholecalciferol -> colecalciferol; adrenaline -> epinephrine; acetaminophen -> paracetamol; mechlorethamine -> chlormethine; aspirin -> acetylsalicylic acid; frusemide -> furosemide; glyceryl trinitrate -> glyceryl trinitrate (no change: it is the rINN-accepted name in use; when unsure, do not change).\n- If the name is already the rINN, return it unchanged.\n- If the substance has no INN (elements, minerals, extracts, vaccines, blood products, descriptive names), return the name unchanged.\n- Never replace a name by a different substance. A prodrug, ester, isomer, metabolite, or a combination is a different substance: esomeprazole stays esomeprazole, fosphenytoin stays fosphenytoin, levothyroxine stays levothyroxine, dexamfetamine stays dexamfetamine.\n- When in doubt, return the name unchanged.`;
   const key=process.env.ANTHROPIC_API_KEY?.trim();
   const totals={calls:0,input:0,output:0,failed:0,first_error:''};
   for(const [col,model] of [['answer_a','claude-fable-5-2'],['answer_b','claude-opus-5-5']] as const){
    const rows:any[]=await d.$queryRawUnsafe(`SELECT inn FROM ${A} WHERE ${col} IS NULL ORDER BY ${col==='answer_a'?'inn':'md5(inn)'}`);
    const jobs:any[][]=[];for(let i=0;i<rows.length;i+=80)jobs.push(rows.slice(i,i+80));
    let next=0;
    const worker=async()=>{while(next<jobs.length&&Date.now()-started<200_000){const job=jobs[next++];
     try{const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),100_000);let payload:any;
      try{const response=await fetch('https://api.anthropic.com/v1/messages',{method:'POST',cache:'no-store',signal:controller.signal,headers:{'Content-Type':'application/json','Authorization':'Bearer '+key,'anthropic-version':'2023-06-01'},
        body:JSON.stringify({model,max_tokens:6000,system,messages:[{role:'user',content:JSON.stringify(job.map((r,i)=>({n:i+1,name:r.inn})))}]})});
       payload=await response.json();if(!response.ok)throw Error('HTTP_'+response.status+' '+String(payload?.error?.type||''));}finally{clearTimeout(timer);}
      const text=(payload.content||[]).filter((c:any)=>c.type==='text').map((c:any)=>c.text).join('');
      let arr:any[]=[];try{arr=JSON.parse(text.slice(text.indexOf('['),text.lastIndexOf(']')+1));}catch{arr=[];}
      const byN=new Map<number,any>();for(const o of Array.isArray(arr)?arr:[])if(o&&Number.isInteger(o.n))byN.set(o.n,o);
      totals.calls++;totals.input+=payload.usage?.input_tokens||0;totals.output+=payload.usage?.output_tokens||0;
      const out=job.map((r,i)=>{const v=spell(String(byN.get(i+1)?.rinn||'').trim().toLowerCase().replace(/\s+/g,' '));return {inn:r.inn,v:v||null};});
      await d.$executeRawUnsafe(`UPDATE ${A} a SET ${col}=x.v, updated_at=now() FROM jsonb_to_recordset($1::jsonb) AS x(inn text,v text) WHERE a.inn=x.inn`,JSON.stringify(out));
      await d.$executeRawUnsafe(`INSERT INTO ${U}(model,kind,pass,terms,input_tokens,output_tokens) VALUES($1,'substance',$2,$3,$4,$5)`,model,'canon_'+col,job.length,payload.usage?.input_tokens||0,payload.usage?.output_tokens||0);
     }catch(e:any){totals.failed++;if(!totals.first_error)totals.first_error=String(e?.message||e).slice(0,140);}
    }};
    await Promise.all(Array.from({length:6},worker));
   }
   // Applied only when both answers agree and differ from the present name.
   await d.$executeRawUnsafe(`UPDATE ${A} SET canonical=CASE WHEN answer_a IS NOT NULL AND answer_a=answer_b AND answer_a<>inn THEN answer_a END, applied=(answer_a IS NOT NULL AND answer_a=answer_b AND answer_a<>inn)`);
   const res=await d.$queryRawUnsafe(`SELECT count(*)::int AS names, count(*) FILTER (WHERE answer_a IS NULL OR answer_b IS NULL)::int AS unanswered, count(*) FILTER (WHERE applied)::int AS renamed, count(*) FILTER (WHERE answer_a IS NOT NULL AND answer_b IS NOT NULL AND answer_a<>answer_b)::int AS models_disagree FROM ${A}`);
   return json({step,ms:Date.now()-started,...totals,result:res});
  }
  if(step==='canon_list'){
   const A=`${S}.inn_alias`;
   const applied=await d.$queryRawUnsafe(`SELECT inn, canonical FROM ${A} WHERE applied ORDER BY 1`);
   const disagree=await d.$queryRawUnsafe(`SELECT inn, answer_a, answer_b FROM ${A} WHERE answer_a IS NOT NULL AND answer_b IS NOT NULL AND answer_a<>answer_b ORDER BY 1 LIMIT 150`);
   return new NextResponse('RENAMED (both models agree)\n'+(applied as any[]).map(r=>`${r.inn} -> ${r.canonical}`).join('\n')+'\n\nNOT CHANGED (models disagree)\n'+(disagree as any[]).map(r=>`${r.inn}: ${r.answer_a} | ${r.answer_b}`).join('\n'),{headers:{'content-type':'text/plain; charset=utf-8'}});
  }
  if(step==='thousands'){
   // Italian pack descriptions with a figure such as "8.000" (eight thousand, or eight to three decimals). Each distinct description is
   // read once by two models, independently, with the product name and substance beside it. Applied only where both agree (owner approval 5 Dec 2026).
   if(!/^[a-z0-9]{3,12}$/.test(b))return json({error:'build id needed'},400);
   const es=(q.get('system')||'')==='ES-NOM';
   const T=es?`${S}.es_thousands`:`${S}.it_thousands`;
   await d.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS ${T}(descr text PRIMARY KEY, product_name text, substance text, answer_a text, answer_b text, agreed text)`);
   // Spain (owner approval 8 Dec 2026, same method): one item per ingredient line whose amount has such a figure and was left unread.
   if(es)await d.$executeRawUnsafe(`INSERT INTO ${T}(descr,product_name,substance) SELECT DISTINCT p.name||' :: '||i.substance_source||' :: '||i.amount_text, p.name, i.substance_source FROM ${S}.ingredient_${b} i JOIN ${S}.presentation_${b} p USING(country,presentation_id) WHERE i.country='ES' AND i.amount IS NULL AND split_part(i.amount_text,' ',1) ~ '^[1-9][0-9]{0,2}[.][0-9]{3}$' ON CONFLICT DO NOTHING`);
   else await d.$executeRawUnsafe(`INSERT INTO ${T}(descr,product_name,substance) SELECT x.descr, min(p.name), min(p.substance_text) FROM ${S}.it_strength_${b} x JOIN ${S}.presentation_${b} p ON p.country='IT' AND p.strength_text=x.descr WHERE x.status LIKE '%ambiguous%' GROUP BY 1 ON CONFLICT DO NOTHING`);
   const systemIt=`You receive a JSON list of numbered Italian medicine pack descriptions from the official AIFA register, each with the product name and the active substance(s). Each description contains at least one number written with a full stop followed by exactly three digits, for example "8.000 UI" or "1.000 MG". In such a number the full stop is either a thousands separator (8.000 = eight thousand) or a decimal point (8.000 = eight).\nReply with ONLY a JSON array, one object per item, with the item's number as "n" and "reading": "thousands", "decimal" or "unsure".\nDecide from your knowledge of the medicine: the strengths in which this substance and product are actually authorised and marketed, the unit, the product name (which often repeats the strength), and the rest of the description. Use "thousands" or "decimal" only when you are certain which strength this pack has. If two different dotted numbers in one description would need different readings, or you are not certain, answer "unsure". Never guess.`;
   const system=es?systemIt.replace('Italian medicine pack descriptions from the official AIFA register, each with the product name and the active substance(s). Each description contains','ingredient lines from the official Spanish medicines register (AEMPS, Nomenclátor de prescripción). Each "description" is written as: product name :: active substance :: amount and unit / the quantity the amount refers to (for example "1.000 mg / 1 comprimido" or "149.254 mg / 1 ml"); this register uses the full stop in both ways. Each description contains').replace('this pack has','this product has'):systemIt;
   const key=process.env.ANTHROPIC_API_KEY?.trim();
   const totals={calls:0,input:0,output:0,failed:0,first_error:''};
   for(const [col,model] of [['answer_a','claude-fable-5-2'],['answer_b','claude-opus-5-5']] as const){
    const rows:any[]=await d.$queryRawUnsafe(`SELECT descr,product_name,substance FROM ${T} WHERE ${col} IS NULL ORDER BY ${col==='answer_a'?'descr':'md5(descr)'}`);
    const jobs:any[][]=[];for(let i=0;i<rows.length;i+=40)jobs.push(rows.slice(i,i+40));
    let next=0;
    const worker=async()=>{while(next<jobs.length&&Date.now()-started<200_000){const job=jobs[next++];
     try{const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),100_000);let payload:any;
      try{const response=await fetch('https://api.anthropic.com/v1/messages',{method:'POST',cache:'no-store',signal:controller.signal,headers:{'Content-Type':'application/json','Authorization':'Bearer '+key,'anthropic-version':'2023-06-01'},
        body:JSON.stringify({model,max_tokens:4000,system,messages:[{role:'user',content:JSON.stringify(job.map((r,i)=>({n:i+1,description:r.descr,product:r.product_name,substance:r.substance})))}]})});
       payload=await response.json();if(!response.ok)throw Error('HTTP_'+response.status+' '+String(payload?.error?.type||''));}finally{clearTimeout(timer);}
      const text=(payload.content||[]).filter((c:any)=>c.type==='text').map((c:any)=>c.text).join('');
      let arr:any[]=[];try{arr=JSON.parse(text.slice(text.indexOf('['),text.lastIndexOf(']')+1));}catch{arr=[];}
      const byN=new Map<number,any>();for(const o of Array.isArray(arr)?arr:[])if(o&&Number.isInteger(o.n))byN.set(o.n,o);
      totals.calls++;totals.input+=payload.usage?.input_tokens||0;totals.output+=payload.usage?.output_tokens||0;
      const out=job.map((r,i)=>{const v=String(byN.get(i+1)?.reading||'').trim().toLowerCase();return {descr:r.descr,v:['thousands','decimal','unsure'].includes(v)?v:null};});
      await d.$executeRawUnsafe(`UPDATE ${T} t SET ${col}=x.v FROM jsonb_to_recordset($1::jsonb) AS x(descr text,v text) WHERE t.descr=x.descr`,JSON.stringify(out));
      await d.$executeRawUnsafe(`INSERT INTO ${U}(model,kind,pass,terms,input_tokens,output_tokens) VALUES($1,'strength',$2,$3,$4,$5)`,model,'thousands_'+col,job.length,payload.usage?.input_tokens||0,payload.usage?.output_tokens||0);
     }catch(e:any){totals.failed++;if(!totals.first_error)totals.first_error=String(e?.message||e).slice(0,140);}
    }};
    await Promise.all(Array.from({length:6},worker));
   }
   await d.$executeRawUnsafe(`UPDATE ${T} SET agreed=CASE WHEN answer_a IS NULL OR answer_b IS NULL THEN NULL WHEN answer_a=answer_b AND answer_a IN ('thousands','decimal') THEN answer_a WHEN answer_a=answer_b THEN 'both unsure' ELSE 'not agreed' END`);
   const res=await d.$queryRawUnsafe(`SELECT coalesce(agreed,'unanswered') AS result, count(*)::int AS descriptions FROM ${T} GROUP BY 1 ORDER BY 2 DESC`);
   return json({step,ms:Date.now()-started,...totals,result:res});
  }
  if(step==='formroute'){
   // General form terms with a separately stated route (owner approval 7 Dec 2026). Where a register gives only a general form word
   // ("SOLUTION") and states the route in its own field ("ORAL"), the pair is mapped once to the standard form list.
   // Fable and Opus answer independently; a pair is used only where both give the same form and it is not "other". Needs &build=.
   if(!/^[a-z0-9]{3,12}$/.test(b))return json({error:'build id needed'},400);
   const FR=`${S}.form_route`,P=`${S}.presentation_${b}`;
   await d.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS ${FR}(source_system text NOT NULL, form_term text NOT NULL, route_text text NOT NULL, answer_a text, answer_b text, form text, updated_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(source_system,form_term,route_text))`);
   const added=await d.$executeRawUnsafe(`INSERT INTO ${FR}(source_system,form_term,route_text)
     SELECT DISTINCT cs.source_system, p.forms->0->>'text', (SELECT string_agg(r->>'text',', ') FROM jsonb_array_elements(p.routes) r)
     FROM ${P} p JOIN ${S}.country_source cs USING(country) JOIN ${V} v ON v.kind='form' AND v.source_system=cs.source_system AND v.source_term=p.forms->0->>'text'
     WHERE jsonb_array_length(p.forms)=1 AND jsonb_array_length(p.routes)>0 AND v.state LIKE 'confirmed%' AND v.std->>'form'='other' AND p.category='medicine' ON CONFLICT DO NOTHING`);
   const system=`You receive a JSON list of numbered items from official medicines registers. Each item has "form" (the register's dose-form term, which alone is too general to classify) and "route" (the route or routes of administration the same register states for the product, in a separate field). Reply with ONLY a JSON array, one object per item, with the item's number as "n" and "form".\n"form" is exactly one entry of this closed list: ${JSON.stringify([...FORMS.filter(f=>f!=='other'),...FORMS_EXTRA,'other'])}.\nRules:\n- Choose an entry only when the form term and the stated route together name that entry without doubt: a solution given by mouth is "oral solution"; a suspension given by mouth is "oral suspension"; drops given in the eye are "eye drops"; a spray given in the nose is "nasal spray"; a solution applied to the skin is "cutaneous solution"; a spray applied to the skin is "cutaneous spray"; a solution given only by injection or infusion routes is "solution for injection".\n- The form term must itself name the physical form. A word that does not (for example "liquid", which may be a solution, a suspension or an emulsion; "kit"; "concentrate") is "other" whatever the route.\n- If several routes are stated and they would lead to different entries, answer "other".\n- A term that says the product must be made up first (for example "for suspension", "powder, for solution") is "other".\n- If no entry is certain, answer "other". Never pick an entry that is only similar.`;
   const key=process.env.ANTHROPIC_API_KEY?.trim();
   const totals={calls:0,input:0,output:0,failed:0,first_error:''};
   const allowed=new Set([...FORMS,...FORMS_EXTRA]);
   for(const [col,model] of [['answer_a','claude-fable-5-2'],['answer_b','claude-opus-5-5']] as const){
    const rows:any[]=await d.$queryRawUnsafe(`SELECT source_system,form_term,route_text FROM ${FR} WHERE ${col} IS NULL ORDER BY ${col==='answer_a'?'form_term,route_text':'md5(form_term||route_text)'}`);
    const jobs:any[][]=[];for(let i=0;i<rows.length;i+=50)jobs.push(rows.slice(i,i+50));
    let next=0;
    const worker=async()=>{while(next<jobs.length&&Date.now()-started<200_000){const job=jobs[next++];
     try{const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),100_000);let payload:any;
      try{const response=await fetch('https://api.anthropic.com/v1/messages',{method:'POST',cache:'no-store',signal:controller.signal,headers:{'Content-Type':'application/json','Authorization':'Bearer '+key,'anthropic-version':'2023-06-01'},
        body:JSON.stringify({model,max_tokens:5000,system,messages:[{role:'user',content:JSON.stringify(job.map((r,i)=>({n:i+1,form:r.form_term,route:r.route_text})))}]})});
       payload=await response.json();if(!response.ok)throw Error('HTTP_'+response.status+' '+String(payload?.error?.type||''));}finally{clearTimeout(timer);}
      const text=(payload.content||[]).filter((c:any)=>c.type==='text').map((c:any)=>c.text).join('');
      let arr:any[]=[];try{arr=JSON.parse(text.slice(text.indexOf('['),text.lastIndexOf(']')+1));}catch{arr=[];}
      const byN=new Map<number,any>();for(const o of Array.isArray(arr)?arr:[])if(o&&Number.isInteger(o.n))byN.set(o.n,o);
      totals.calls++;totals.input+=payload.usage?.input_tokens||0;totals.output+=payload.usage?.output_tokens||0;
      const out=job.map((r,i)=>{const v=String(byN.get(i+1)?.form||'').trim().toLowerCase();return {sys:r.source_system,f:r.form_term,r:r.route_text,v:allowed.has(v)?v:null};});
      await d.$executeRawUnsafe(`UPDATE ${FR} t SET ${col}=x.v, updated_at=now() FROM jsonb_to_recordset($1::jsonb) AS x(sys text,f text,r text,v text) WHERE t.source_system=x.sys AND t.form_term=x.f AND t.route_text=x.r`,JSON.stringify(out));
      await d.$executeRawUnsafe(`INSERT INTO ${U}(model,kind,pass,terms,input_tokens,output_tokens) VALUES($1,'form+route',$2,$3,$4,$5)`,model,col,job.length,payload.usage?.input_tokens||0,payload.usage?.output_tokens||0);
     }catch(e:any){totals.failed++;if(!totals.first_error)totals.first_error=String(e?.message||e).slice(0,140);}
    }};
    await Promise.all(Array.from({length:6},worker));
   }
   const applied=await d.$executeRawUnsafe(`UPDATE ${FR} SET form=answer_a, updated_at=now() WHERE form IS NULL AND answer_a=answer_b AND answer_a<>'other'`);
   const res=await d.$queryRawUnsafe(`SELECT source_system, count(*)::int AS pairs, count(*) FILTER (WHERE form IS NOT NULL)::int AS named, count(*) FILTER (WHERE answer_a='other' AND answer_b='other')::int AS other_both_agree, count(*) FILTER (WHERE answer_a IS DISTINCT FROM answer_b)::int AS models_disagree, count(*) FILTER (WHERE answer_a IS NULL OR answer_b IS NULL)::int AS unanswered FROM ${FR} GROUP BY 1 ORDER BY 1`);
   const list=await d.$queryRawUnsafe(`SELECT source_system||' | '||form_term||' + '||route_text||' => '||coalesce(form,'('||coalesce(answer_a,'?')||' / '||coalesce(answer_b,'?')||')') AS line FROM ${FR} ORDER BY (form IS NULL), 1 LIMIT 400`);
   const only=q.get('system')||'';
   return json({step,ms:Date.now()-started,added,...totals,applied,result:res,list:(list as any[]).map(r=>r.line).filter(l=>!only||l.startsWith(only+' |')).filter(l=>q.get('quiet')!=='1'||!l.endsWith(')'))});
  }
  if(step==='forms2'){
   // Extended standard form list (owner approval 6 Dec 2026). Only terms whose agreed form is "other" are looked at again, in every country.
   // Fable and Opus answer independently; a term changes only where both give the same form and it is not "other".
   await d.$executeRawUnsafe(`ALTER TABLE ${V} ADD COLUMN IF NOT EXISTS form2_a text, ADD COLUMN IF NOT EXISTS form2_b text`);
   const system=`You receive a JSON list of numbered pharmaceutical dose-form terms from official medicines registers (Italian, French or English). Reply with ONLY a JSON array, one object per term, with the term's number as "n" and "form".\n"form" is exactly one entry of this closed list: ${JSON.stringify([...FORMS.filter(f=>f!=='other'),...FORMS_EXTRA,'other'])}.\nRules:\n- Choose the entry that names the same dose form as the term. Ignore container, pack, coating, flavour and strength words.\n- Route is recorded separately, so use the general entry with any route (a rectal or vaginal gel is "gel"; a rectal or cutaneous foam is "foam"; an oral or dental paste is "paste").\n- "solution for injection" is for a ready solution given by injection or infusion; "suspension for injection", "emulsion for injection" and "dispersion for injection" are for those physical forms; "emulsion for infusion" is for lipid or nutrition emulsions given by infusion.\n- A term that names two or more different forms supplied together (for example a tablet and a solution, or powder and solvent for something not in the list) is "other".\n- If no entry names the same dose form, answer "other". Never pick an entry that is only similar.`;
   const key=process.env.ANTHROPIC_API_KEY?.trim();
   const totals={calls:0,input:0,output:0,failed:0,first_error:''};
   const allowed=new Set([...FORMS,...FORMS_EXTRA]);
   for(const [col,model] of [['form2_a','claude-fable-5-2'],['form2_b','claude-opus-5-5']] as const){
    const rows:any[]=await d.$queryRawUnsafe(`SELECT source_system,source_term FROM ${V} WHERE kind='form' AND state LIKE 'confirmed%' AND std->>'form'='other' AND ${col} IS NULL ORDER BY ${col==='form2_a'?'source_term':'md5(source_term)'}`);
    const jobs:any[][]=[];for(let i=0;i<rows.length;i+=60)jobs.push(rows.slice(i,i+60));
    let next=0;
    const worker=async()=>{while(next<jobs.length&&Date.now()-started<200_000){const job=jobs[next++];
     try{const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),100_000);let payload:any;
      try{const response=await fetch('https://api.anthropic.com/v1/messages',{method:'POST',cache:'no-store',signal:controller.signal,headers:{'Content-Type':'application/json','Authorization':'Bearer '+key,'anthropic-version':'2023-06-01'},
        body:JSON.stringify({model,max_tokens:5000,system,messages:[{role:'user',content:JSON.stringify(job.map((r,i)=>({n:i+1,term:r.source_term})))}]})});
       payload=await response.json();if(!response.ok)throw Error('HTTP_'+response.status+' '+String(payload?.error?.type||''));}finally{clearTimeout(timer);}
      const text=(payload.content||[]).filter((c:any)=>c.type==='text').map((c:any)=>c.text).join('');
      let arr:any[]=[];try{arr=JSON.parse(text.slice(text.indexOf('['),text.lastIndexOf(']')+1));}catch{arr=[];}
      const byN=new Map<number,any>();for(const o of Array.isArray(arr)?arr:[])if(o&&Number.isInteger(o.n))byN.set(o.n,o);
      totals.calls++;totals.input+=payload.usage?.input_tokens||0;totals.output+=payload.usage?.output_tokens||0;
      const out=job.map((r,i)=>{const v=String(byN.get(i+1)?.form||'').trim().toLowerCase();return {sys:r.source_system,term:r.source_term,v:allowed.has(v)?v:null};});
      await d.$executeRawUnsafe(`UPDATE ${V} t SET ${col}=x.v FROM jsonb_to_recordset($1::jsonb) AS x(sys text,term text,v text) WHERE t.kind='form' AND t.source_system=x.sys AND t.source_term=x.term`,JSON.stringify(out));
      await d.$executeRawUnsafe(`INSERT INTO ${U}(model,kind,pass,terms,input_tokens,output_tokens) VALUES($1,'form',$2,$3,$4,$5)`,model,col,job.length,payload.usage?.input_tokens||0,payload.usage?.output_tokens||0);
     }catch(e:any){totals.failed++;if(!totals.first_error)totals.first_error=String(e?.message||e).slice(0,140);}
    }};
    await Promise.all(Array.from({length:6},worker));
   }
   const left:any[]=await d.$queryRawUnsafe(`SELECT count(*)::int AS n FROM ${V} WHERE kind='form' AND state LIKE 'confirmed%' AND std->>'form'='other' AND (form2_a IS NULL OR form2_b IS NULL)`);
   let applied=0;
   if(left[0].n===0)applied=await d.$executeRawUnsafe(`UPDATE ${V} SET std=jsonb_set(std,'{form}',to_jsonb(form2_a)), state='confirmed (extended form list, two models agreed)', updated_at=now() WHERE kind='form' AND state LIKE 'confirmed%' AND std->>'form'='other' AND form2_a=form2_b AND form2_a<>'other'`);
   const res=await d.$queryRawUnsafe(`SELECT source_system, count(*) FILTER (WHERE state LIKE '%extended form list%')::int AS now_named, count(*) FILTER (WHERE std->>'form'='other' AND form2_a='other' AND form2_b='other')::int AS still_other_both_agree, count(*) FILTER (WHERE std->>'form'='other' AND form2_a IS DISTINCT FROM form2_b)::int AS still_other_models_disagree FROM ${V} WHERE kind='form' AND (form2_a IS NOT NULL OR form2_b IS NOT NULL) GROUP BY 1 ORDER BY 1`);
   return json({step,ms:Date.now()-started,...totals,unanswered:left[0].n,applied,result:res});
  }
  if(step==='forms2_list'){
   const named=await d.$queryRawUnsafe(`SELECT std->>'form' AS form, count(*)::int AS terms, (array_agg(source_term ORDER BY md5(source_term)))[1:3] AS examples FROM ${V} WHERE kind='form' AND state LIKE '%extended form list%' GROUP BY 1 ORDER BY 2 DESC`);
   const other=await d.$queryRawUnsafe(`SELECT source_system, source_term, form2_a, form2_b FROM ${V} WHERE kind='form' AND state LIKE 'confirmed%' AND std->>'form'='other' ORDER BY 1,2 LIMIT 200`);
   return new NextResponse('NOW NAMED\n'+(named as any[]).map(r=>`${r.form} (${r.terms}): ${r.examples.join(' ; ')}`).join('\n')+'\n\nSTILL OTHER\n'+(other as any[]).map(r=>`${r.source_system} | ${r.source_term} | ${r.form2_a} | ${r.form2_b}`).join('\n'),{headers:{'content-type':'text/plain; charset=utf-8'}});
  }
  if(step==='owner_legal_ca'){
   // Owner's decision of 7 Dec 2026: the Canadian schedule ETHICAL (no prescription needed, not on open sale) is shown as pharmacy-only.
   const n=await d.$executeRawUnsafe(`UPDATE ${V} SET std=jsonb_build_object('legal','pharmacy-only'), state='reviewed', reviewed_by='owner, 7 Dec 2026', updated_at=now() WHERE kind='legal' AND source_system='CA-DPD' AND source_term='ETHICAL'`);
   return json({step,rows_updated:n});
  }
  if(step==='owner_legal_es'){
   // Owner's decisions of 8 Dec 2026 for the Spanish prescription flag: sw_receta=1 is prescription-only; sw_receta=0 (no prescription needed; sold in pharmacies) is pharmacy-only.
   const n1=await d.$executeRawUnsafe(`UPDATE ${V} SET std=jsonb_build_object('legal','prescription-only'), state='reviewed', reviewed_by='owner, 8 Dec 2026', updated_at=now() WHERE kind='legal' AND source_system='ES-NOM' AND source_term='sw_receta=1'`);
   const n0=await d.$executeRawUnsafe(`UPDATE ${V} SET std=jsonb_build_object('legal','pharmacy-only'), state='reviewed', reviewed_by='owner, 8 Dec 2026', updated_at=now() WHERE kind='legal' AND source_system='ES-NOM' AND source_term='sw_receta=0'`);
   return json({step,rows_updated:[n1,n0]});
  }
  if(step==='owner_legal_cz'){
   // Owner's decisions of 8 Dec 2026 for the Czech dispensing classes: F (volně prodejné léčivé přípravky: no prescription, sold in pharmacies) is pharmacy-only; V (vyhrazená léčiva: may be sold outside pharmacies) is over-the-counter.
   const nf=await d.$executeRawUnsafe(`UPDATE ${V} SET std=jsonb_build_object('legal','pharmacy-only'), state='reviewed', reviewed_by='owner, 8 Dec 2026', updated_at=now() WHERE kind='legal' AND source_system='CZ-SUKL' AND source_term LIKE 'F: %'`);
   const nv=await d.$executeRawUnsafe(`UPDATE ${V} SET std=jsonb_build_object('legal','over-the-counter'), state='reviewed', reviewed_by='owner, 8 Dec 2026', updated_at=now() WHERE kind='legal' AND source_system='CZ-SUKL' AND source_term LIKE 'V: %'`);
   return json({step,rows_updated:[nf,nv]});
  }
  if(step==='code_list_legal_dk'){
   // Denmark: a dispensing-group code is a bare letter code ("A", "B", "HA"); two models read "A" and "B" as non-prescription (9 Dec 2026),
   // so the codes are never left to models. The mapping follows the regulator's own definitions of the groups:
   //  - A, B, AP4, AP4BG, AP4NB, BEGR, NBS: supplied on prescription (A once per prescription; B repeatedly; AP4 under section 4 of the
   //    prescription order; BEGR and AP4BG to hospitals only; NBS and AP4NB to hospitals or on the prescription of named specialists)
   //    (Danish Medicines Agency glossary of dispensing groups; the order on prescriptions) -> prescription-only;
   //  - HA, HA18: "Håndkøb. Apoteksforbeholdt lægemiddel" (order on dispensing rules for over-the-counter medicines, section 1) -> pharmacy-only;
   //  - HF, HX, HX18: "Håndkøb. Ikke apoteksforbeholdt lægemiddel til mennesker"; GH: "Håndkøb. Ikke apoteksforbeholdt gas til medicinsk brug"
   //    (same order) -> over-the-counter.
   // Owner's rule of 9 Dec 2026: HA is pharmacy-only; HF, HX, HX18 are over-the-counter; the prescription groups are prescription-only.
   const set=async(legal:string,codes:string[])=>d.$executeRawUnsafe(`UPDATE ${V} SET std=jsonb_build_object('legal','${legal}'), state='reviewed', reviewed_by='regulator''s code list and owner''s rule, 9 Dec 2026', updated_at=now() WHERE kind='legal' AND source_system='DK-DKMA' AND source_term IN (${codes.map(c=>`'Udleveringsgruppe ${c}'`).join(',')})`);
   const np=await set('prescription-only',['A','B','AP4','AP4BG','AP4NB','BEGR','NBS']);
   const nh=await set('pharmacy-only',['HA','HA18']);
   const no=await set('over-the-counter',['HF','HX','HX18','GH']);
   const left=await d.$queryRawUnsafe(`SELECT source_term, state FROM ${V} WHERE kind='legal' AND source_system='DK-DKMA' AND state<>'reviewed'`);
   return json({step,rows_updated:[np,nh,no],not_covered:left});
  }
  if(step==='code_list_legal_nl'){
   // The Netherlands: the supply status is one of four categories of the Dutch Medicines Act (Geneesmiddelenwet), as the regulator's file names them:
   //  - "Uitsluitend recept" (UR): supplied on prescription only -> prescription-only;
   //  - "Uitsluitend apotheek" (UA): without prescription, in a pharmacy only -> pharmacy-only;
   //  - "Uitsluitend apotheek of drogist" (UAD): without prescription, in a pharmacy or a drugstore -> over-the-counter
   //    (the owner's rule for Austria, 9 Dec 2026: sale outside pharmacies, drugstores included, is over-the-counter; TO BE CONFIRMED by the owner for the Netherlands);
   //  - "Algemene verkoop" (AV): general sale -> over-the-counter.
   // Set from the regulator's own category names, never by models.
   const set=async(legal:string,terms:string[])=>d.$executeRawUnsafe(`UPDATE ${V} SET std=jsonb_build_object('legal','${legal}'), state='reviewed', reviewed_by='regulator''s categories; owner''s rules of 9 Dec 2026 (UAD to be confirmed)', updated_at=now() WHERE kind='legal' AND source_system='NL-CBG' AND source_term IN (${terms.map(c=>`'${c}'`).join(',')})`);
   const np=await set('prescription-only',['Uitsluitend recept']);
   const nh=await set('pharmacy-only',['Uitsluitend apotheek']);
   const no=await set('over-the-counter',['Uitsluitend apotheek of drogist','Algemene verkoop']);
   const left=await d.$queryRawUnsafe(`SELECT source_term, state FROM ${V} WHERE kind='legal' AND source_system='NL-CBG' AND state<>'reviewed'`);
   return json({step,rows_updated:[np,nh,no],not_covered:left});
  }
  if(step==='fix_legal'){
   // Two French administration conditions were mapped as prescription conditions while their near-identical siblings were not; set by review (6 Dec 2026).
   const nrows=await d.$executeRawUnsafe(`UPDATE ${V} SET std=jsonb_build_object('legal','not stated'), state='reviewed', updated_at=now() WHERE kind='legal' AND source_system='FR-BDPM' AND source_term IN ('L''administration doit être effectuée dans un établissement de santé','deux premières administrations en milieu hospitalier')`);
   return json({step,updated:nrows});
  }
  if(step==='routes2'){
   // Extended standard route list (owner request 6 Dec 2026). Only terms whose agreed route is "other" are looked at again:
   // route terms, and form terms that themselves name a route. Fable and Opus answer independently; changed only where both agree.
   await d.$executeRawUnsafe(`ALTER TABLE ${V} ADD COLUMN IF NOT EXISTS route2_a text, ADD COLUMN IF NOT EXISTS route2_b text`);
   const system=`You receive a JSON list of numbered terms from official medicines registers (Italian, French or English). Each term is either a route of administration, or a pharmaceutical dose form whose wording names a route (for example "cream for dental use"). Reply with ONLY a JSON array, one object per term, with the term's number as "n" and "route".\n"route" is exactly one entry of this closed list: ${JSON.stringify([...ROUTES.filter(r=>r!=='other'),...ROUTES_EXTRA,'other'])}.\nRules:\n- Choose the entry that names the same route as the term states. "cutaneous" is "topical"; "ocular" is "ophthalmic"; "auricular" is "otic".\n- For a dose-form term, answer the route its wording names, not a route you would expect for that kind of product.\n- If the term names two or more routes, or no entry names the same route, answer "other". Never pick an entry that is only similar.`;
   const key=process.env.ANTHROPIC_API_KEY?.trim();
   const totals={calls:0,input:0,output:0,failed:0,first_error:''};
   const allowed=new Set([...ROUTES,...ROUTES_EXTRA]);
   const WHERE=`kind IN ('route','form') AND state LIKE 'confirmed%' AND std->>'route'='other'`;
   for(const [col,model] of [['route2_a','claude-fable-5-2'],['route2_b','claude-opus-5-5']] as const){
    const rows:any[]=await d.$queryRawUnsafe(`SELECT kind,source_system,source_term FROM ${V} WHERE ${WHERE} AND ${col} IS NULL ORDER BY ${col==='route2_a'?'source_term':'md5(source_term)'}`);
    const jobs:any[][]=[];for(let i=0;i<rows.length;i+=60)jobs.push(rows.slice(i,i+60));
    let next=0;
    const worker=async()=>{while(next<jobs.length&&Date.now()-started<200_000){const job=jobs[next++];
     try{const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),100_000);let payload:any;
      try{const response=await fetch('https://api.anthropic.com/v1/messages',{method:'POST',cache:'no-store',signal:controller.signal,headers:{'Content-Type':'application/json','Authorization':'Bearer '+key,'anthropic-version':'2023-06-01'},
        body:JSON.stringify({model,max_tokens:5000,system,messages:[{role:'user',content:JSON.stringify(job.map((r,i)=>({n:i+1,term:r.source_term})))}]})});
       payload=await response.json();if(!response.ok)throw Error('HTTP_'+response.status+' '+String(payload?.error?.type||''));}finally{clearTimeout(timer);}
      const text=(payload.content||[]).filter((c:any)=>c.type==='text').map((c:any)=>c.text).join('');
      let arr:any[]=[];try{arr=JSON.parse(text.slice(text.indexOf('['),text.lastIndexOf(']')+1));}catch{arr=[];}
      const byN=new Map<number,any>();for(const o of Array.isArray(arr)?arr:[])if(o&&Number.isInteger(o.n))byN.set(o.n,o);
      totals.calls++;totals.input+=payload.usage?.input_tokens||0;totals.output+=payload.usage?.output_tokens||0;
      const out=job.map((r,i)=>{const v=String(byN.get(i+1)?.route||'').trim().toLowerCase();return {kind:r.kind,sys:r.source_system,term:r.source_term,v:allowed.has(v)?v:null};});
      await d.$executeRawUnsafe(`UPDATE ${V} t SET ${col}=x.v FROM jsonb_to_recordset($1::jsonb) AS x(kind text,sys text,term text,v text) WHERE t.kind=x.kind AND t.source_system=x.sys AND t.source_term=x.term`,JSON.stringify(out));
      await d.$executeRawUnsafe(`INSERT INTO ${U}(model,kind,pass,terms,input_tokens,output_tokens) VALUES($1,'route',$2,$3,$4,$5)`,model,col,job.length,payload.usage?.input_tokens||0,payload.usage?.output_tokens||0);
     }catch(e:any){totals.failed++;if(!totals.first_error)totals.first_error=String(e?.message||e).slice(0,140);}
    }};
    await Promise.all(Array.from({length:6},worker));
   }
   const left:any[]=await d.$queryRawUnsafe(`SELECT count(*)::int AS n FROM ${V} WHERE ${WHERE} AND (route2_a IS NULL OR route2_b IS NULL)`);
   let applied=0;
   if(left[0].n===0)applied=await d.$executeRawUnsafe(`UPDATE ${V} SET std=jsonb_set(std,'{route}',to_jsonb(route2_a)), state=state||' ; extended route list, two models agreed', updated_at=now() WHERE ${WHERE} AND route2_a=route2_b AND route2_a<>'other'`);
   const named=await d.$queryRawUnsafe(`SELECT kind, std->>'route' AS route, count(*)::int AS terms, (array_agg(source_term ORDER BY md5(source_term)))[1:2] AS examples FROM ${V} WHERE state LIKE '%extended route list%' GROUP BY 1,2 ORDER BY 1,3 DESC`);
   const other=await d.$queryRawUnsafe(`SELECT kind, source_system, source_term, route2_a, route2_b FROM ${V} WHERE ${WHERE} ORDER BY 1,2,3 LIMIT 80`);
   if(q.get('quiet')==='1')return json({step,ms:Date.now()-started,...totals,unanswered:left[0].n,applied,named_kinds:(named as any[]).length,still_other:(other as any[]).length});
   return json({step,ms:Date.now()-started,...totals,unanswered:left[0].n,applied,named,still_other:other});
  }
  if(step==='fix_forms'){
   // Owner review of the French sample (6 Dec 2026): a solution licensed both to drink and to inject gets its own form name, so the French products of that kind can be compared with each other.
   const nrows=await d.$executeRawUnsafe(`UPDATE ${V} SET std=jsonb_set(std,'{form}','"oral or injectable solution"'), state='reviewed', updated_at=now() WHERE kind='form' AND source_system='FR-BDPM' AND source_term IN ('solution buvable et injectable','solution injectable et buvable')`);
   const check=await d.$queryRawUnsafe(`SELECT source_term, std->>'form' AS form, std->>'route' AS route, state FROM ${V} WHERE kind='form' AND source_system='FR-BDPM' AND source_term IN ('vernis à ongles médicamenteux(se)','suspension pour injection','dispersion pour perfusion','solution buvable et injectable','solution injectable et buvable')`);
   return json({step,updated:nrows,check});
  }
  if(step==='owner_sample'){
   // A fixed random sample of confirmed Italian mappings for the owner to read.
   const sys=/^[A-Z]{2}-[A-Za-z]{2,12}$/.test(q.get('system')||'')?q.get('system')!:'IT-AIFA';
   const subs=await d.$queryRawUnsafe(`SELECT source_term AS term, std->>'inn' AS inn, std->>'salt' AS salt FROM ${V} WHERE kind='substance' AND source_system=$1 AND state LIKE 'confirmed%' ORDER BY md5('owner'||source_term) LIMIT 70`,sys);
   const forms=await d.$queryRawUnsafe(`SELECT source_term AS term, std->>'form' AS form, std->>'release' AS release, std->>'route' AS route, coalesce(made_up_as,'-') AS made_up_as FROM ${V} WHERE kind='form' AND source_system=$1 AND state LIKE 'confirmed%' ORDER BY md5('owner'||source_term) LIMIT 30`,sys);
   const legal=sys==='IT-AIFA'?await d.$queryRawUnsafe(`SELECT source_system, source_term AS term, std->>'legal' AS legal FROM ${V} WHERE kind='legal' AND source_system IN ('IT-AIFA','GB-dmd') ORDER BY 1,2`):await d.$queryRawUnsafe(`SELECT source_system, source_term AS term, coalesce(std->>'legal',state) AS legal FROM ${V} WHERE kind='legal' AND source_system=$1 ORDER BY md5('owner'||source_term) LIMIT 40`,sys);
   const routes=sys==='IT-AIFA'?[]:await d.$queryRawUnsafe(`SELECT source_term AS term, coalesce(std->>'route',state) AS route FROM ${V} WHERE kind='route' AND source_system=$1 ORDER BY md5('owner'||source_term) LIMIT 25`,sys);
   const fmt=(rows:any[],cols:string[])=>rows.map(r=>cols.map(c=>r[c]??'-').join(' | ')).join('\n');
   return new NextResponse('SUBSTANCES\n'+fmt(subs as any[],['term','inn','salt'])+'\n\nFORMS\n'+fmt(forms as any[],['term','form','release','route'])+'\n\nLEGAL\n'+fmt(legal as any[],['source_system','term','legal'])+((routes as any[]).length?'\n\nROUTES\n'+fmt(routes as any[],['term','route']):''),{headers:{'content-type':'text/plain; charset=utf-8'}});
  }
  return json({steps:['init','run','settle','status','sample','adjudicate','settle2','crosscheck','owner_sample']});
 }catch(error:any){
  return json({step,ms:Date.now()-started,error:String(error?.message||error).replace(/\S*:\/\/\S+/g,'<url>').slice(-600)},500);
 }
}
