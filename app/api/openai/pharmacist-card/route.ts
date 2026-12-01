import {membershipPreviewEnabled} from '@/lib/membership/config';
import {membershipUser} from '@/lib/membership/auth';
import {claudePreviewEnabled} from '@/app/lib/claude-preview';
import {refreshAiConfig} from '@/app/lib/ai-config';
import {sonnetCompletion} from '@/app/lib/sonnet-client';
export const maxDuration=30;
// Translates the four fixed pharmacist-card sentences into the languages used in
// the destination country (plus the patient's own language). Ingredient names,
// strengths and product names are never sent for translation; the page adds them.
const SOURCE={intro:'I am looking for a medicine with these active ingredients and strengths',form:'Form',usual:'My usual medicine',ask:'Could you tell me whether you have this exact product, or advise me on a suitable alternative?'};
const memory=new Map<string,{at:number;cards:any[]}>();
const DAY=24*3600*1000;
const clean=(v:unknown,n:number)=>typeof v==='string'?v.replace(/[\u0000-\u001f<>]/g,' ').trim().slice(0,n):'';
export async function POST(req:Request){
  if(process.env.VERCEL_ENV!=='preview'&&process.env.NODE_ENV!=='development')return Response.json({error:'NOT_FOUND'},{status:404});
  try{
    if(new URL(req.url).origin!==req.headers.get('origin'))return Response.json({error:'INVALID_ORIGIN'},{status:403});
    if(membershipPreviewEnabled()&&!await membershipUser())return Response.json({error:'SIGN_IN_REQUIRED',membershipAccess:true},{status:401});
    const body=await req.json();
    const country=clean(body?.country,80),uiLang=clean(body?.lang,12).toLowerCase()||'en';
    if(!country)return Response.json({error:'COUNTRY_REQUIRED'},{status:400});
    await refreshAiConfig();
    if(!claudePreviewEnabled())return Response.json({error:'NOT_FOUND'},{status:404});
    const key=country.toLowerCase()+'|'+uiLang;
    const hit=memory.get(key);if(hit&&Date.now()-hit.at<DAY)return Response.json({cards:hit.cards,cached:true});
    const system='You are a precise translator for pharmacy requests. Return only JSON.';
    const prompt=`A traveller is in ${country} and will show a pharmacist a card. Choose the official or most widely used languages a pharmacist in ${country} would read (at most 3, most common first). ${uiLang!=='en'?`Also include the language with code "${uiLang}" (the traveller's own language). `:''}Do not include English. Translate each of these English sentences into every chosen language, keeping the meaning exact and the tone polite:\n${JSON.stringify(SOURCE)}\nReturn JSON: {"cards":[{"code":"<ISO 639-1>","language":"<language name in that language>","intro":"","form":"","usual":"","ask":""}]}`;
    const response=await sonnetCompletion({method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({messages:[{role:'system',content:system},{role:'user',content:prompt}],max_tokens:1200})});
    const data=await response.json();
    const parsed=JSON.parse(data?.choices?.[0]?.message?.content||'{}');
    const cards=(Array.isArray(parsed.cards)?parsed.cards:[]).slice(0,4).map((c:any)=>({code:clean(c?.code,8).toLowerCase(),language:clean(c?.language,40),intro:clean(c?.intro,300),form:clean(c?.form,60),usual:clean(c?.usual,100),ask:clean(c?.ask,400)})).filter((c:any)=>c.code&&c.intro&&c.form&&c.usual&&c.ask);
    if(!cards.length)return Response.json({error:'TRANSLATION_UNAVAILABLE'},{status:502});
    memory.set(key,{at:Date.now(),cards});
    return Response.json({cards});
  }catch(error:any){console.error('[Pharmacist card failed]',{name:String(error?.name||'Error').slice(0,60),message:String(error?.message||'').slice(0,200)});return Response.json({error:'TRANSLATION_UNAVAILABLE'},{status:502});}
}
