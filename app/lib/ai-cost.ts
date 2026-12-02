// Estimated Anthropic cost per call, from list prices in USD per million tokens
// (Claude Console, 2026-12-02). An estimate for monitoring only; the invoice decides.
type Rate={input:number;output:number;write:number;read:number};
const SONNET:Rate={input:2,output:10,write:2.5,read:0.1};
const HAIKU:Rate={input:0.1,output:0.5,write:0.125,read:0.01};
// Haiku 5.5 prompts over 100K tokens are priced higher.
const HAIKU_LONG:Rate={input:0.5,output:2.5,write:0.625,read:0.05};
export const LONG_PROMPT_TOKENS=100_000;
export function promptTokens(u:any){return (u?.input_tokens||0)+(u?.cache_read_input_tokens||0)+(u?.cache_creation_input_tokens||0);}
export function estimateCostUsd(model:string,u:any):number|null{
 const total=promptTokens(u);
 const rate=/haiku-5/.test(model)?(total>LONG_PROMPT_TOKENS?HAIKU_LONG:HAIKU):/sonnet-5/.test(model)?SONNET:null;
 if(!rate)return null;
 const usd=((u?.input_tokens||0)*rate.input+(u?.output_tokens||0)*rate.output+(u?.cache_creation_input_tokens||0)*rate.write+(u?.cache_read_input_tokens||0)*rate.read)/1e6;
 return Math.round(usd*10000)/10000;
}
