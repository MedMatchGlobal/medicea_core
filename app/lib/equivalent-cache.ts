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
const days=()=>{const n=Number(process.env.MEDICEA_RESULT_CACHE_DAYS);return Number.isFinite(n)&&n>0?n:7;};
async function db():Promise<Db>{
 if(override)return override;
 const url=process.env.MEDICEA_RESULT_CACHE_DATABASE_URL;
 if(!url)throw new Error('cache not configured');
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
 schemaReady=true;
}
function withTimeout<T>(work:Promise<T>,ms:number,fallback:T):Promise<T>{let timer:any;return Promise.race([work,new Promise<T>(r=>{timer=setTimeout(()=>r(fallback),ms);})]).finally(()=>clearTimeout(timer));}

export async function readResultCache(key:string,country:string):Promise<any[]>{
 if(!resultCacheEnabled())return [];
 try{
  return await withTimeout((async()=>{
   const d=await db();await ensureSchema(d);
   const rows=await d.$queryRawUnsafe(`SELECT product FROM medicea_cache.equivalent_product WHERE composition_key=$1 AND target_country=$2 AND last_verified>now()-($3||' days')::interval LIMIT 60`,key,norm(country),String(days()));
   return (Array.isArray(rows)?rows:[]).map((r:any)=>typeof r.product==='string'?JSON.parse(r.product):r.product).filter((p:any)=>p&&typeof p==='object'&&Array.isArray(p.sources)&&p.sources.length);
  })(),2500,[] as any[]);
 }catch(error:any){console.warn('[Result cache read failed]',String(error?.message||'').replace(/\S*:\/\/\S+/g,'<url>').slice(0,120));return [];}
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
 }catch(error:any){console.warn('[Result cache write failed]',String(error?.message||'').replace(/\S*:\/\/\S+/g,'<url>').slice(0,120));}
}
