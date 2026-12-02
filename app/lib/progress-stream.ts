import {productionStrengthSearch} from './sonnet-research-matches';

// NDJSON progress for the researched searches: stage lines, then the normal result as the last line.
export function streamedSearch(params:Parameters<typeof productionStrengthSearch>[0]){
 const encoder=new TextEncoder();
 const stream=new ReadableStream({async start(controller){
  const emit=(event:unknown)=>{try{controller.enqueue(encoder.encode(JSON.stringify(event)+'\n'));}catch{}};
  try{
   const response=await productionStrengthSearch(params,false,false,(stage,count)=>emit({type:'progress',stage,...(typeof count==='number'?{count}:{})}));
   emit({type:'result',status:response.status,data:await response.json().catch(()=>({error:'MATCHING_UNAVAILABLE'}))});
  }catch(error:any){
   console.error('[Search failed]',{name:String(error?.name||'Error').slice(0,60),message:String(error?.message||'').replace(/https?:\/\/\S+/g,'<url>').slice(0,200)});
   emit({type:'result',status:503,data:{error:'MATCHING_UNAVAILABLE'}});
  }
  controller.close();
 }});
 return new Response(stream,{headers:{'Content-Type':'application/x-ndjson','Cache-Control':'no-store'}});
}
