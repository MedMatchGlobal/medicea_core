import {NextResponse,after} from 'next/server';
import {membershipPreviewEnabled} from '@/lib/membership/config';
import {membershipUser} from '@/lib/membership/auth';
import {leafletIdentity} from '@/app/lib/leaflet-identity';
import {leafletDocumentKey,documentFreshness,recheckVariantDocument,savedLeafletText} from '@/app/lib/medicine-research';
import {readMedicineResearch} from '@/app/lib/equivalent-cache';
import {POST as writeLeaflet} from '@/app/api/openai/leaflet/route';
export const dynamic='force-dynamic';export const maxDuration=150;
// medicéa leaflet summary for a product found in the Atlas (owner decision, 6 December 2026).
// - Already written in this language: returned at once, free for everyone (never counted).
// - Not yet written: nothing happens until the person confirms; then the approved leaflet method runs (official
//   document first, summary written only from it, Haiku) and it counts as one search, like any leaflet.
// - The saved summary is kept until the official document changes: the approved 30-day freshness check compares the
//   document; when it has changed, the saved summaries are removed and the next person's request writes a new one.
export async function POST(req:Request){
 if(membershipPreviewEnabled()&&!(await membershipUser().catch(()=>null)))return NextResponse.json({error:'SIGN_IN_REQUIRED',membershipAccess:true},{status:401});
 const body=await req.json().catch(()=>null);
 const lang=String(body?.lang||'en').toLowerCase().slice(0,12);
 const identity=leafletIdentity(body?.selectedProduct,String(body?.drugName||''),String(body?.originCountry||''));
 if(!identity)return NextResponse.json({error:'INVALID_SELECTED_PRODUCT'},{status:400});
 try{
  const saved=await readMedicineResearch('leaflet v3 '+lang+': '+leafletDocumentKey(identity),identity.country,3650);
  if(saved?.text){
   const fresh=await documentFreshness(identity).catch(()=>({checked:null,due:false}));
   if(fresh.due)after(async()=>{try{await recheckVariantDocument(identity,Date.now()+60_000);}catch{/* retried at next use */}});
   console.info('[Atlas leaflet]',{saved:true,lang});
   const text=await savedLeafletText(saved,lang,identity,Date.now()+45_000);
   return NextResponse.json({leaflet_text:text,saved:true,checkedAt:fresh.checked},{headers:{'Cache-Control':'no-store'}});
  }
 }catch(e:any){console.warn('[Atlas leaflet] saved read failed',String(e?.message||'').slice(0,120));}
 if(body?.confirmed!==true)return NextResponse.json({saved:false,needsConfirmation:true},{headers:{'Cache-Control':'no-store'}});
 console.info('[Atlas leaflet]',{saved:false,lang});
 // The existing leaflet route: metered as one search, written in the person's language from the official document.
 return writeLeaflet(new Request(req.url,{method:'POST',headers:req.headers,body:JSON.stringify({originCountry:identity.country,drugName:body.drugName,lang,selectedProduct:body.selectedProduct})}));
}
