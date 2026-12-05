import {NextResponse} from 'next/server';
import {atlasCountryCode,atlasEnabled,atlasVariants} from '@/app/lib/atlas';
export const dynamic='force-dynamic';export const maxDuration=30;
// The exact products matching a typed name in one Atlas country (interface v1_variants).
export async function POST(req:Request){
 const body=await req.json().catch(()=>null);
 const country=atlasCountryCode(body?.country),name=typeof body?.name==='string'?body.name.trim().slice(0,120):'';
 if(!country||name.length<3)return NextResponse.json({error:'INVALID_REQUEST'},{status:400});
 try{
  if(!(await atlasEnabled(country))&&!(body?.diagnostic===true&&process.env.VERCEL_ENV!=='production'))return NextResponse.json({error:'COUNTRY_NOT_IN_ATLAS'},{status:404});
  const started=Date.now(),rows=await atlasVariants(country,name);
  console.info('[Atlas] variants',{country,rows:rows.length,ms:Date.now()-started});
  return NextResponse.json({country,rows,truncated:rows.some((r:any)=>r.truncated===true)});
 }catch(error){console.error('[Atlas] variants',(error as Error)?.message?.slice(0,200));return NextResponse.json({error:'ATLAS_UNAVAILABLE'},{status:503});}
}
