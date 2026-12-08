import {AsyncLocalStorage} from 'node:async_hooks';
// Request-scoped accounting for one metered search, so the meter can tell a search that cost us nothing from one
// that did. Terms section 9: "Showing a result or summary that is already saved never counts."
//
// A search is released only when BOTH are true: no call was made to any model, and the saved-results store actually
// supplied something. Requiring both keeps the default to charge. A model layer that is stubbed in a test, or a
// provider whose call site is not instrumented, reports no calls and would otherwise make every search free.
//
// Server-side only: nothing here can be set from a request body, a header or a client flag.
export type SearchSpend={modelCalls:number;savedUsed:boolean};
// Held on one documented global so that nothing in the search path needs to import this module: the model call site
// and the saved-results store each note their own activity through the same global, with no dependency on billing.
const spend:AsyncLocalStorage<SearchSpend>=((globalThis as any).__mediceaSearchSpend||=new AsyncLocalStorage<SearchSpend>());
export async function countingSearchSpend<T>(run:()=>Promise<T>):Promise<{value:T;spend:SearchSpend}>{
 const counter:SearchSpend={modelCalls:0,savedUsed:false};
 const value=await spend.run(counter,run);
 return {value,spend:counter};
}
export function noteModelCall(){const c=spend.getStore();if(c)c.modelCalls++;}
export function noteSavedResult(){const c=spend.getStore();if(c)c.savedUsed=true;}
// True only when the search was answered entirely from saved results.
export const costNothing=(s:SearchSpend)=>s.modelCalls===0&&s.savedUsed;

export type SearchKind='matches'|'leaflet'|'information'|'text'|'plain';
function meaningful(value:unknown):value is string {
 return typeof value==='string'&&!!value.trim()&&!['No response.','No response','No content received.','No leaflet generated.'].includes(value.trim());
}
export function successfulSearch(kind:SearchKind,body:any) {
 if(!body||body.error)return false;
 if(kind==='matches') {
  const composition=body.originProfile?.active_ingredients;
  return Array.isArray(composition)&&composition.some((item:any)=>meaningful(item?.name)&&meaningful(item?.strength))&&meaningful(body.equivalentResults?.raw_text);
 }
 if(kind==='leaflet')return meaningful(body.leaflet?.leaflet_text);
 if(kind==='information')return Array.isArray(body.sections)&&body.sections.some((section:any)=>Array.isArray(section?.bullets)&&section.bullets.some(meaningful));
 if(kind==='plain')return meaningful(body);
 return meaningful(body.response)||meaningful(body.result);
}
