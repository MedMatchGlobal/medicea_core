// Accumulating cache of VERIFIED equivalent products (no personal data).
// Key: the origin's clinical composition (ingredients, strengths, form, route, release)
// + destination country, so any origin brand with the same composition shares one entry.
// Disabled (no-op) unless MEDICEA_RESULT_CACHE_DATABASE_URL is set. Every failure is
// swallowed: the cache can never break or slow a search beyond a short timeout.
import {createHash} from 'crypto';

type Db={$queryRawUnsafe:(sql:string,...values:unknown[])=>Promise<any>;$executeRawUnsafe:(sql:string,...values:unknown[])=>Promise<any>};
let client:Db|undefined,schemaReady=false,override:Db|undefined;
export function setResultCacheClientForTests(db:Db|undefined){override=db;schemaReady=false;}
export const resultCacheEnabled=()=>!!override||!!process.env.MEDICEA_RESULT_CACHE_DATABASE_URL;
const days=()=>{const n=Number(process.env.MEDICEA_RESULT_CACHE_DAYS);return Number.isFinite(n)&&n>0?n:180;};
async function db():Promise<Db>{
 if(override)return override;
 // The other database variables on this branch are stored without the scheme, and app/lib/atlas.ts adds it. This one
 // did not, so a value pasted the same way was rejected by Prisma ("the URL must start with postgresql://") and every
 // read and write failed silently: summaries were rewritten and charged on each open (found 8 December 2026).
 const raw=String(process.env.MEDICEA_RESULT_CACHE_DATABASE_URL||'').trim().replace(/^['"]|['"]$/g,'');
 if(!raw)throw new Error('cache not configured');
 const url=/^postgres(ql)?:\/\//.test(raw)?raw:'postgresql://'+raw;
 if(client)return client;
 const {PrismaClient}=await import('@prisma/client');
 // PlanetScale's pooled port (6432) is PgBouncer in transaction mode: no named prepared statements.
 let connection=url;
 try{const u=new URL(url.trim().replace(/^['"]|['"]$/g,''));
  // Prisma understands disable/prefer/require; PlanetScale's copied string asks for verify-full (still TLS).
  if(/^verify-/.test(u.searchParams.get('sslmode')||''))u.searchParams.set('sslmode','require');
  for(const p of ['sslnegotiation','sslrootcert'])u.searchParams.delete(p);
  if(u.port==='6432'){u.searchParams.set('pgbouncer','true');}if(!u.searchParams.has('connection_limit'))u.searchParams.set('connection_limit','1');connection=u.toString();}catch{connection=url.trim().replace(/^['"]|['"]$/g,'');}
 return client=new PrismaClient({datasources:{db:{url:connection}},log:['error']}) as unknown as Db;
}
// Error text from the driver can quote the configured value. A URL-shaped value was already hidden, but a bare
// credential is not URL-shaped and went through in clear text (seen in the Vercel logs, 8 December 2026), so any
// token that looks like a credential is hidden too, and whatever is left is cut short.
const safeError=(error:any)=>String(error?.message||'')
 .replace(/\S*:\/\/\S+/g,'<url>')
 .replace(/pscale_(?:pw|api|token)_\S+/gi,'<credential>')
 .replace(/\b[A-Za-z0-9_-]{24,}\b/g,'<credential>')
 .slice(0,120);
// Request-scoped search accounting (lib/membership/search-result.ts owns it); absent outside a metered search.
const noteSpend=(what:'model'|'saved')=>{try{const s:any=(globalThis as any).__mediceaSearchSpend?.getStore?.();if(s){if(what==='model')s.modelCalls++;else s.savedUsed=true;}}catch{/* accounting never breaks a search */}};
const norm=(v:unknown)=>String(v??'').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g,'').replace(/\s+/g,' ').trim();

export function resultCacheKey(origin:any,species?:string):string{
 const ing=(origin?.ingredients||[]).map((i:any,k:number)=>{
  const s=origin?.std?.ingredients?.[k];
  return s?norm([s.inn,s.salt,s.amount,s.unit,s.per].filter(x=>x!=null&&x!=='').join(' ')):norm(i?.name)+'|'+norm(i?.strength).replace(/\s+/g,'');
 }).sort();
 // Form/route/release wording varies between runs ("compressa"/"compresse"); the caller re-checks the full composition on every cached product.
 return createHash('sha256').update(JSON.stringify(species?['vet',norm(species).replace(/s$/,''),ing]:ing)).digest('hex').slice(0,40);
}
export const productCacheKey=(p:any)=>createHash('sha256').update(JSON.stringify([norm(p?.name),norm(p?.supplier),norm(p?.product_identifier?.system)+'|'+norm(p?.product_identifier?.value)])).digest('hex').slice(0,40);

async function ensureSchema(d:Db){
 if(schemaReady)return;
 await d.$executeRawUnsafe('CREATE SCHEMA IF NOT EXISTS medicea_cache');
 await d.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS medicea_cache.equivalent_product(
  composition_key text NOT NULL, target_country text NOT NULL, product_key text NOT NULL,
  product jsonb NOT NULL, first_seen timestamptz NOT NULL DEFAULT now(), last_verified timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(composition_key,target_country,product_key))`);
 await d.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS medicea_cache.medicine_research(
  research_key text PRIMARY KEY, alias_of text, payload jsonb, updated timestamptz NOT NULL DEFAULT now())`);
 schemaReady=true;
}
function withTimeout<T>(work:Promise<T>,ms:number,fallback:T):Promise<T>{let timer:any;return Promise.race([work,new Promise<T>(r=>{timer=setTimeout(()=>r(fallback),ms);})]).finally(()=>clearTimeout(timer));}

export async function readResultCache(key:string,country:string):Promise<any[]>{
 if(!resultCacheEnabled())return [];
 try{
  return await withTimeout((async()=>{
   const d=await db();await ensureSchema(d);
   const rows=await d.$queryRawUnsafe(`SELECT product FROM medicea_cache.equivalent_product WHERE composition_key=$1 AND target_country=$2 AND last_verified>now()-($3||' days')::interval LIMIT 60`,key,norm(country),String(days()));
   const found=(Array.isArray(rows)?rows:[]).map((r:any)=>typeof r.product==='string'?JSON.parse(r.product):r.product).filter((p:any)=>p&&typeof p==='object'&&Array.isArray(p.sources)&&p.sources.length);
   if(found.length)noteSpend('saved');
   return found;
  })(),2500,[] as any[]);
 }catch(error:any){console.warn('[Result cache read failed]',safeError(error));return [];}
}
export async function writeResultCache(key:string,country:string,products:any[]):Promise<void>{
 if(!resultCacheEnabled())return;
 // Only products with at least one source URL are ever stored.
 const rows=products.filter(p=>p&&Array.isArray(p.sources)&&p.sources.length).slice(0,60);
 if(!rows.length)return;
 try{
  await withTimeout((async()=>{
   const d=await db();await ensureSchema(d);
   for(const p of rows)await d.$executeRawUnsafe(`INSERT INTO medicea_cache.equivalent_product(composition_key,target_country,product_key,product) VALUES($1,$2,$3,$4::jsonb)
    ON CONFLICT(composition_key,target_country,product_key) DO UPDATE SET product=EXCLUDED.product,last_verified=now()`,key,norm(country),productCacheKey(p),JSON.stringify(p));
   return true;
  })(),8000,false).then(done=>console.info('[Result cache] write',{products:rows.length,saved:done}));
 }catch(error:any){console.warn('[Result cache write failed]',safeError(error));}
}

// v3 medicine research cache: the retrieved research text and its structured profiles, shared by every user
// (no personal data), so the same medicine is researched once per cache period. A record is stored under
// its search name and under each profile name (alias rows), so the leaflet request can find it by the
// selected product's name. Same safety rules as above: disabled without a database, every failure swallowed.
export const medicineResearchKey=(name:unknown,country:unknown)=>createHash('sha256').update(JSON.stringify(['med',norm(name),norm(country)])).digest('hex').slice(0,40);
// keepDays: official documents and the leaflets written from them do not expire; a freshness check keeps them current.
export async function readMedicineResearch(name:string,country:string,keepDays?:number):Promise<any|null>{
 if(!resultCacheEnabled())return null;
 try{
  return await withTimeout((async()=>{
   const d=await db();await ensureSchema(d);
   const fetchRow=async(key:string)=>{const rows=await d.$queryRawUnsafe(`SELECT alias_of,payload FROM medicea_cache.medicine_research WHERE research_key=$1 AND updated>now()-($2||' days')::interval`,key,String(keepDays||days()));return Array.isArray(rows)?rows[0]:undefined;};
   let row=await fetchRow(medicineResearchKey(name,country));
   if(row?.alias_of)row=await fetchRow(row.alias_of);
   const payload=row?(typeof row.payload==='string'?JSON.parse(row.payload):row.payload):null;
   const found=payload&&typeof payload==='object'&&typeof payload.text==='string'&&payload.text.length?payload:null;
   if(found)noteSpend('saved');
   return found;
  })(),2500,null);
 }catch(error:any){console.warn('[Research cache read failed]',safeError(error));return null;}
}
export async function writeMedicineResearch(name:string,country:string,aliases:string[],payload:any):Promise<void>{
 if(!resultCacheEnabled()||!payload||typeof payload.text!=='string'||!payload.text)return;
 try{
  await withTimeout((async()=>{
   const d=await db();await ensureSchema(d);
   const main=medicineResearchKey(name,country);
   await d.$executeRawUnsafe(`INSERT INTO medicea_cache.medicine_research(research_key,alias_of,payload) VALUES($1,NULL,$2::jsonb) ON CONFLICT(research_key) DO UPDATE SET alias_of=NULL,payload=EXCLUDED.payload,updated=now()`,main,JSON.stringify(payload));
   for(const alias of [...new Set(aliases.filter(Boolean))].slice(0,12)){const key=medicineResearchKey(alias,country);if(key===main)continue;
    await d.$executeRawUnsafe(`INSERT INTO medicea_cache.medicine_research(research_key,alias_of,payload) VALUES($1,$2,NULL) ON CONFLICT(research_key) DO UPDATE SET alias_of=EXCLUDED.alias_of,updated=now() WHERE medicea_cache.medicine_research.payload IS NULL`,key,main);}
   return true;
  })(),8000,false).then(done=>console.info('[Research cache] write',{saved:done,aliases:aliases.length}));
 }catch(error:any){console.warn('[Research cache write failed]',safeError(error));}
}

export async function deleteMedicineResearch(name:string,country:string):Promise<void>{
 if(!resultCacheEnabled())return;
 try{
  await withTimeout((async()=>{const d=await db();await ensureSchema(d);
   await d.$executeRawUnsafe(`DELETE FROM medicea_cache.medicine_research WHERE research_key=$1`,medicineResearchKey(name,country));})(),2500,undefined);
 }catch(error:any){console.warn('[Research cache delete failed]',safeError(error));}
}
