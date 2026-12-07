import {NextResponse} from 'next/server';
import {atlasCountries} from '@/app/lib/atlas';
export const dynamic='force-dynamic';export const maxDuration=60;
// Which countries the medicéa Atlas answers for. No personal data; nothing is written.
export async function GET(){
 try{return NextResponse.json({countries:await atlasCountries()},{headers:{'Cache-Control':'no-store'}});}
 catch(error){console.error('[Atlas] countries',(error as Error)?.message?.slice(0,200));return NextResponse.json({countries:[]},{status:503,headers:{'Cache-Control':'no-store'}});}
}
