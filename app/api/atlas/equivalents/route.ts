import {NextResponse} from 'next/server';
import {membershipPreviewEnabled} from '@/lib/membership/config';
import {membershipUser} from '@/lib/membership/auth';
import {atlasCountries,atlasCountryCode,atlasEnabled,atlasEquivalents,atlasGenerics,atlasNearMatches,atlasProduct} from '@/app/lib/atlas';
export const dynamic='force-dynamic';export const maxDuration=60;
// Equivalents in another Atlas country (v1_equivalents) or generics in the product's own country (v1_generics).
export async function POST(req:Request){
 const body=await req.json().catch(()=>null);
 // Warm-up when the search page opens: starts this function and its database connection, returns no data.
 if(body?.warm===true){await atlasCountries().catch(()=>null);return new NextResponse(null,{status:204});}
 // Results need a signed-in account; Atlas searches are not counted against the monthly allowance.
 if(membershipPreviewEnabled()&&!(await membershipUser().catch(()=>null)))return NextResponse.json({error:'SIGN_IN_REQUIRED',membershipAccess:true},{status:401});
 const variantId=typeof body?.variantId==='string'?body.variantId.trim().slice(0,200):'';
 const destination=body?.destination?atlasCountryCode(body.destination):null;
 if(!variantId||(body?.destination&&!destination))return NextResponse.json({error:'INVALID_REQUEST'},{status:400});
 try{
  const product=await atlasProduct(variantId);
  if(!product)return NextResponse.json({error:'PRODUCT_NOT_FOUND'},{status:404});
  const diagnostic=body?.diagnostic===true&&process.env.VERCEL_ENV!=='production';
  if(!diagnostic&&(!(await atlasEnabled(String(product.country)))||(destination&&!(await atlasEnabled(destination)))))return NextResponse.json({error:'COUNTRY_NOT_IN_ATLAS'},{status:404});
  const started=Date.now();
  // Products the register marks as no longer marketed are never offered as equivalents (owner, 8 Dec 2026).
  const sold=(r:any)=>r?.marketing_status!=='not marketed';
  const rows=(destination&&destination!==product.country?await atlasEquivalents(variantId,destination):await atlasGenerics(variantId)).filter(sold);
  // No exact equivalent: the closest products in the same register, clearly marked as not equivalent.
  const near=rows.length?[]:(await atlasNearMatches(product,destination||String(product.country)).catch(()=>[])).filter(sold);
  console.info('[Atlas] equivalents',{from:product.country,to:destination||product.country,rows:rows.length,near:near.length,ms:Date.now()-started});
  return NextResponse.json({product,rows,near,truncated:rows.some((r:any)=>r.truncated===true)});
 }catch(error){console.error('[Atlas] equivalents',(error as Error)?.message?.slice(0,200));return NextResponse.json({error:'ATLAS_UNAVAILABLE'},{status:503});}
}
