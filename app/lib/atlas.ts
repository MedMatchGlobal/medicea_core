// medicéa Atlas: read-only calls to the database chat's interface v1 (schema medicea_search).
// Contract: project document claude/medicea-search-layer-STATE.md, sections 2 and 3. Columns are read by name.
// This file never writes; the login it uses (MEDICEA_CATALOGUE_DATABASE_URL) is read-only at the database.
type Db={$queryRawUnsafe:(query:string,...values:unknown[])=>Promise<any[]>};
let client:(Db&{$disconnect?:()=>Promise<void>})|null=null;
async function db():Promise<Db>{
 const raw=(process.env.MEDICEA_CATALOGUE_DATABASE_URL||'').trim().replace(/^['"]|['"]$/g,'');
 if(!raw)throw new Error('ATLAS_NOT_CONFIGURED');
 if(client)return client;
 const {PrismaClient}=await import('@prisma/client');
 let connection=/^postgres(ql)?:\/\//.test(raw)?raw:'postgresql://'+raw;
 try{const u=new URL(connection);
  if(/^verify-/.test(u.searchParams.get('sslmode')||''))u.searchParams.set('sslmode','require');
  for(const p of ['sslnegotiation','sslrootcert'])u.searchParams.delete(p);
  if(u.port==='6432')u.searchParams.set('pgbouncer','true');
  // Several Atlas calls can share one server instance at once (page warm-up, countries, search): allow 3 connections.
  // A connection the database has silently dropped must fail fast and be replaced, not hang the search for 30 s.
  if(!u.searchParams.has('connection_limit'))u.searchParams.set('connection_limit','3');
  for(const [k,v] of [['connect_timeout','8'],['pool_timeout','8'],['socket_timeout','40']])if(!u.searchParams.has(k))u.searchParams.set(k,v);
  connection=u.toString();}catch{/* use as given */}
 return client=new PrismaClient({datasources:{db:{url:connection}},log:['error']}) as unknown as Db;
}
// Shown on the site: human medicines and supplements; products with no category stated by the source are kept
// (the UK source states none for 16,945 products). Homeopathic products are left out of searches (owner, 5 Dec 2026).
const CATEGORIES=['human medicine','food supplement','not stated'];
// One Atlas query. On a connection failure (dropped or stale connection, pool timeout) the client is replaced and
// the query is tried once more, so a person never waits on a dead connection (seen 7 Dec 2026).
const CONNECTION=/connection|pool|timed out|ECONNRESET|socket|closed|terminat|P1001|P1017|P2024/i;
async function q(sql:string,...values:unknown[]):Promise<any[]>{
 try{return await (await db()).$queryRawUnsafe(sql,...values);}
 catch(error:any){
  const text=String(error?.message||error?.code||'');
  if(!CONNECTION.test(text)||/query execution/i.test(text))throw error; // a slow query is not retried
  console.warn('[Atlas] connection replaced',String(error?.code||'').slice(0,12));
  const old=client;client=null;old?.$disconnect?.().catch(()=>{});
  return await (await db()).$queryRawUnsafe(sql,...values);
 }
}
const plain=(rows:any[])=>JSON.parse(JSON.stringify(rows,(_k,v)=>typeof v==='bigint'?Number(v):v));
const ISO=/^[A-Z]{2}$/;
// Country names as the site's pickers use them. Only countries the Atlas can hold are listed.
const NAMES:Record<string,string>={GB:'United Kingdom',IT:'Italy',FR:'France',ES:'Spain',US:'United States',CA:'Canada',BE:'Belgium',CZ:'Czech Republic',DK:'Denmark',AT:'Austria',DE:'Germany'};
export const atlasCountryName=(code:string)=>NAMES[code]||code;
export const atlasCountryCode=(value:unknown):string|null=>{
 const text=String(value||'').trim();if(ISO.test(text.toUpperCase())&&text.length===2)return text.toUpperCase();
 const hit=Object.entries(NAMES).find(([,name])=>name.toLowerCase()===text.toLowerCase());return hit?hit[0]:null;
};
// A country is offered to users when the Atlas marks it ready. On non-production deployments the owner may also
// list countries still in preparation (MEDICEA_ATLAS_PREVIEW_COUNTRIES=GB,IT,FR) to test them before they go live.
const previewCodes=()=>process.env.VERCEL_ENV==='production'?[]:(process.env.MEDICEA_ATLAS_PREVIEW_COUNTRIES||'').toUpperCase().split(/[\s,]+/).filter(c=>ISO.test(c));
// v1_countries() takes about 15 s (7 Dec 2026). Its answer is kept in Vercel's shared data cache for an hour and
// refreshed in the background, so no person waits for it; each server instance also keeps its own copy.
async function loadCountries(){const t0=Date.now();const rows=plain(await q('SELECT * FROM medicea_search.v1_countries()'));console.info('[Atlas] countries ms',Date.now()-t0);return rows;}
async function sharedCountries():Promise<any[]>{
 let cached:null|(()=>Promise<any[]>)=null;
 try{const {unstable_cache}=await import('next/cache');cached=unstable_cache(loadCountries,['atlas-v1-countries'],{revalidate:3600});}catch{/* outside Next.js */}
 return cached?cached():loadCountries();
}
// The country list never makes a person wait: if the Atlas does not answer within 5 s (v1_countries has taken 15–40 s,
// 7 Dec 2026), the last good list is used — this server's copy, else the snapshot file — and the fresh answer replaces
// it when it arrives.
import snapshot from './atlas-countries-snapshot.json';
let countriesCache:{at:number;rows:any[]}|null=null;let countriesLoading:Promise<any[]>|null=null;
const shapeCountries=(rows:any[])=>{const preview=previewCodes();return rows.map((r:any)=>({...r,name:atlasCountryName(String(r.country)),enabled:r.status==='ready'||preview.includes(String(r.country)),preview:r.status!=='ready'&&preview.includes(String(r.country))}));};
export async function atlasCountries():Promise<any[]>{
 if(countriesCache&&Date.now()-countriesCache.at<60*60_000)return countriesCache.rows;
 if(!countriesLoading){countriesLoading=sharedCountries().then(rows=>{const out=shapeCountries(rows);countriesCache={at:Date.now(),rows:out};return out;}).finally(()=>{countriesLoading=null;});countriesLoading.catch(()=>{});}
 const timeout=new Promise<null>(resolve=>setTimeout(()=>resolve(null),5_000));
 const fresh=await Promise.race([countriesLoading.catch(()=>null),timeout]);
 if(fresh)return fresh;
 console.warn('[Atlas] countries slow or failed; using',countriesCache?'last list':'snapshot');
 return countriesCache?.rows||shapeCountries((snapshot as any).countries);
}
export async function atlasEnabled(code:string):Promise<boolean>{return (await atlasCountries()).some(c=>c.country===code&&c.enabled);}
export async function atlasVariants(country:string,typed:string):Promise<any[]>{
 return plain(await q('SELECT * FROM medicea_search.v1_variants($1,$2,$3::text[],false)',country,typed,CATEGORIES));
}
export async function atlasProduct(variantId:string):Promise<any|null>{
 return plain(await q('SELECT * FROM medicea_search.v1_product($1)',variantId))[0]||null;
}
export async function atlasEquivalents(variantId:string,destination:string):Promise<any[]>{
 return plain(await q('SELECT * FROM medicea_search.v1_equivalents($1,$2,$3::text[],false)',variantId,destination,CATEGORIES));
}
export async function atlasGenerics(variantId:string):Promise<any[]>{
 return plain(await q('SELECT * FROM medicea_search.v1_generics($1,$2::text[],false)',variantId,CATEGORIES));
}

// Closest products when the register lists no exact equivalent (owner's near-match design of 4 Dec 2026, applied to
// the Atlas on 6 Dec). Read from the destination register only, never inferred, never offered as equivalents:
//  - "same": the same active ingredients, differing in strength, form or route;
//  - "except": one active ingredient more or fewer (only for products of two or more ingredients).
// Each product carries the plain differences, compared field by field as the registers state them.
const LEGAL_ORDER:Record<string,number>={'over-the-counter':0,'pharmacy-only':1,'prescription-only':2};
const ingredientNames=(row:any)=>[...new Set<string>((row?.ingredients||[]).map((i:any)=>String(i.name||'')).filter((n:string)=>n&&n!=='not stated'))];
const strengthOf=(i:any)=>i&&i.amount!==null&&i.amount!==undefined&&String(i.amount)!=='not stated'?[i.amount,i.unit,i.per_amount&&i.per_amount!=='none'?'/'+i.per_amount:'',i.per_unit&&i.per_unit!=='none'?i.per_unit:''].filter(v=>v!==null&&v!==undefined&&v!=='').join(' ').trim():'';
export async function atlasNearMatches(product:any,destination:string,limit=30):Promise<any[]>{
 if(product?.comparable!==true)return [];
 const names=ingredientNames(product);if(!names.length||names.length>4)return [];
 const lists=await Promise.all(names.map(n=>atlasVariants(destination,n).catch(()=>[])));
 const origin=new Set(names),seen=new Set<string>(),out:any[]=[];
 for(const row of lists.flat()){
  if(!row||seen.has(row.variant_id)||row.variant_id===product.variant_id||row.comparable!==true||row.homeopathic==='yes')continue;
  seen.add(row.variant_id);
  const set=new Set(ingredientNames(row));
  const missing=names.filter(n=>!set.has(n)),extra=[...set].filter(n=>!origin.has(n));
  const kind=!missing.length&&!extra.length?'same':names.length>=2&&missing.length+extra.length===1&&set.size>=1?'except':null;
  if(!kind)continue;
  const differences:any[]=[];
  for(const n of names){if(!set.has(n))continue;
   const a=strengthOf(product.ingredients.find((i:any)=>i.name===n)),b=strengthOf(row.ingredients.find((i:any)=>i.name===n));
   if(a!==b)differences.push({type:'strength',name:n,yours:a||'not stated',thisOne:b||'not stated'});}
  for(const n of missing)differences.push({type:'missing',name:n});
  for(const n of extra)differences.push({type:'extra',name:n,thisOne:strengthOf(row.ingredients.find((i:any)=>i.name===n))});
  if(String(row.form)!==String(product.form))differences.push({type:'form',yours:product.form,thisOne:row.form});
  if(row.route!=='not stated'&&product.route!=='not stated'&&String(row.route)!==String(product.route))differences.push({type:'route',yours:product.route,thisOne:row.route});
  if(!differences.length)continue;   // identical by every stated field: v1_equivalents decides those, not this list
  out.push({...row,near:kind,near_differences:differences});
 }
 out.sort((x,y)=>(x.near===y.near?0:x.near==='same'?-1:1)||((LEGAL_ORDER[x.legal_status]??3)-(LEGAL_ORDER[y.legal_status]??3))||(x.near_differences.length-y.near_differences.length)||String(x.brand_name).localeCompare(String(y.brand_name)));
 // One card per product name and form: the register lists each pack separately, which read as duplicates.

 const shown=new Set<string>();
 return out.filter(r=>{const k=[String(r.brand_name).toUpperCase().replace(/[^A-Z0-9]/g,''),r.form,r.legal_status].join('|');if(shown.has(k))return false;shown.add(k);return true;}).slice(0,limit);
}
