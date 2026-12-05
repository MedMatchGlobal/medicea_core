// medicéa Atlas: read-only calls to the database chat's interface v1 (schema medicea_search).
// Contract: project document claude/medicea-search-layer-STATE.md, sections 2 and 3. Columns are read by name.
// This file never writes; the login it uses (MEDICEA_CATALOGUE_DATABASE_URL) is read-only at the database.
type Db={$queryRawUnsafe:(query:string,...values:unknown[])=>Promise<any[]>};
let client:Db|null=null;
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
  if(!u.searchParams.has('connection_limit'))u.searchParams.set('connection_limit','1');
  connection=u.toString();}catch{/* use as given */}
 return client=new PrismaClient({datasources:{db:{url:connection}},log:['error']}) as unknown as Db;
}
// Shown on the site: human medicines and supplements; products with no category stated by the source are kept
// (the UK source states none for 16,945 products). Homeopathic products are left out of searches (owner, 5 Dec 2026).
const CATEGORIES=['human medicine','food supplement','not stated'];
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
let countriesCache:{at:number;rows:any[]}|null=null;
export async function atlasCountries():Promise<any[]>{
 if(countriesCache&&Date.now()-countriesCache.at<5*60_000)return countriesCache.rows;
 const rows=plain(await (await db()).$queryRawUnsafe('SELECT * FROM medicea_search.v1_countries()'));
 const preview=previewCodes();
 const out=rows.map((r:any)=>({...r,name:atlasCountryName(String(r.country)),enabled:r.status==='ready'||preview.includes(String(r.country)),preview:r.status!=='ready'&&preview.includes(String(r.country))}));
 countriesCache={at:Date.now(),rows:out};return out;
}
export async function atlasEnabled(code:string):Promise<boolean>{return (await atlasCountries()).some(c=>c.country===code&&c.enabled);}
export async function atlasVariants(country:string,typed:string):Promise<any[]>{
 return plain(await (await db()).$queryRawUnsafe('SELECT * FROM medicea_search.v1_variants($1,$2,$3::text[],false)',country,typed,CATEGORIES));
}
export async function atlasProduct(variantId:string):Promise<any|null>{
 return plain(await (await db()).$queryRawUnsafe('SELECT * FROM medicea_search.v1_product($1)',variantId))[0]||null;
}
export async function atlasEquivalents(variantId:string,destination:string):Promise<any[]>{
 return plain(await (await db()).$queryRawUnsafe('SELECT * FROM medicea_search.v1_equivalents($1,$2,$3::text[],false)',variantId,destination,CATEGORIES));
}
export async function atlasGenerics(variantId:string):Promise<any[]>{
 return plain(await (await db()).$queryRawUnsafe('SELECT * FROM medicea_search.v1_generics($1,$2::text[],false)',variantId,CATEGORIES));
}
