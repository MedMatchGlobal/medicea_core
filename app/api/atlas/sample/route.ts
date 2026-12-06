import {NextResponse} from 'next/server';
import {atlasCountryCode,atlasVariants,atlasEquivalents,atlasGenerics,atlasNearMatches,atlasProduct} from '@/app/lib/atlas';
export const dynamic='force-dynamic';export const maxDuration=30;
// Development check only (never on production): a few rows from the Atlas, to verify the shape the site reads.
export async function GET(req:Request){
 if(process.env.VERCEL_ENV==='production')return new NextResponse(null,{status:404});
 const q=new URL(req.url).searchParams,country=atlasCountryCode(q.get('country')),name=(q.get('name')||'').slice(0,80),to=q.get('to')?atlasCountryCode(q.get('to')):null,pick=Math.max(0,Number(q.get('pick'))||0),n=Math.min(5,Number(q.get('n'))||2);
 if(!country||name.length<3)return NextResponse.json({error:'INVALID_REQUEST'},{status:400});
 try{
  const variants=await atlasVariants(country,name),chosen=q.get('id')||variants.find((v:any)=>v.comparable===true&&String(v.brand_name||'').toLowerCase().includes((q.get('has')||'').toLowerCase()))?.variant_id||variants[pick]?.variant_id;
  if(q.get('near')==='1'&&chosen){const product=await atlasProduct(chosen);const near=await atlasNearMatches(product,to||country);
   return NextResponse.json({chosen:[product?.brand_name,product?.ingredients],near:near.map((r:any)=>[r.brand_name,r.near,r.legal_status,r.near_differences])});}
  const rows=chosen?(to&&to!==country?await atlasEquivalents(chosen,to):await atlasGenerics(chosen)):[];
  const tally=(list:any[],key:string)=>list.reduce((a:any,r:any)=>{a[String(r[key])]=(a[String(r[key])]||0)+1;return a;},{});
  return NextResponse.json({variantCount:variants.length,variantKeys:variants[0]?Object.keys(variants[0]):[],variants:variants.slice(pick,pick+n),names:variants.slice(0,40).map((v:any)=>[v.variant_id,v.brand_name,v.company,v.comparable,v.legal_status]),chosen,equivalentCount:rows.length,match:tally(rows,'match'),legal:tally(rows,'legal_status'),equivalents:rows.slice(0,n)});
 }catch(error){return NextResponse.json({error:(error as Error)?.message?.slice(0,300)},{status:503});}
}
