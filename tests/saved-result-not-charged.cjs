// Terms section 9: "Showing a result or summary that is already saved never counts." The meter enforces that by
// counting real calls to the model during a search: none means nothing was spent, so the reservation is released.
// The person still receives the result, and a match search still receives its follow-up grant.
// Checked here against the source, because the meter needs a signed-in user and a billing database to run.
const fs=require('fs');
const assert=require('assert');
const meter=fs.readFileSync(__dirname+'/../lib/membership/meter.ts','utf8');
const spend=fs.readFileSync(__dirname+'/../lib/membership/search-result.ts','utf8');
const cache=fs.readFileSync(__dirname+'/../app/lib/equivalent-cache.ts','utf8');
const claude=fs.readFileSync(__dirname+'/../app/lib/claude-preview.ts','utf8');

let ok=0,bad=0;
const t=(name,fn)=>{try{fn();ok++;}catch(e){bad++;console.log('FAIL',name,e.message);}};

t('every call to the model is counted',()=>{
 const trial=fs.readFileSync(__dirname+'/../app/lib/grounding/trial.ts','utf8');
 for(const [name,src] of [['claude-preview',claude],['grounding/trial',trial]]){
  const calls=src.match(/fetch\('https:\/\/api\.anthropic\.com/g)||[];
  assert.strictEqual(calls.length,1,name+' should have one call site, found '+calls.length);
  const before=src.slice(0,src.indexOf("fetch('https://api.anthropic.com")).slice(-220);
  assert.ok(/modelCalls\+\+|noteSpend\('model'\)/.test(before),
   name+' must record the call immediately before the request to the model');}});

t('the accounting cannot be set by a client',()=>{
 for(const name of ['noteModelCall','noteSavedResult']){
  const fn=spend.slice(spend.indexOf('export function '+name)).slice(0,200);
  assert.ok(/getStore\(\)/.test(fn),name+' must live in AsyncLocalStorage, not in any input');
  assert.ok(!/req|request|body|header/i.test(fn),name+' must not read anything from the request');}});

t('the meter runs the search inside the accounting',()=>{
 assert.ok(/countingSearchSpend\(\(\)=>authorisedSearch\.run\(true,\(\)=>run\(req\)\)\)/.test(meter),
  'the handler must run inside countingSearchSpend');});

t('releasing requires BOTH no model call and a saved result',()=>{
 const rule=(spend.match(/export const costNothing=[^;]*;/)||[''])[0];
 assert.ok(/modelCalls===0/.test(rule)&&/savedUsed/.test(rule)&&/&&/.test(rule),
  'costNothing must require both conditions, so a stubbed or uninstrumented model cannot make searches free: '+rule);
 assert.ok(/const charged=produced&&!costNothing\(spend\);/.test(meter),'charged must be the inverse of costNothing');
 assert.ok(/await finish\(userId,id,Boolean\(charged\)\)/.test(meter),'finish must be given charged, not produced');});

t('the saved-results store reports when it supplied something',()=>{
 const notes=(cache.match(/noteSpend\('saved'\)/g)||[]).length;
 assert.ok(notes>=2,'both saved-result reads should report, found '+notes);
 assert.ok(/if\(found\)noteSpend\('saved'\)/.test(cache)&&/if\(found\.length\)noteSpend\('saved'\)/.test(cache),
  'each must report only when something was actually found');});

t('the search path gains no import from the billing code',()=>{
 for(const [name,src] of [['claude-preview',claude],['equivalent-cache',cache]])
  assert.ok(!/from '@\/lib\/membership/.test(src),
   name+' must not import billing code: the test harnesses resolve imports by hand and eight test files broke on it');
 assert.ok(/__mediceaSearchSpend/.test(spend),'search-result.ts owns the global the search path writes to');});

t('the person still gets the result and the follow-up grant',()=>{
 assert.ok(/if\(produced&&kind==='matches'&&input\)/.test(meter),
  'the search grant must depend on produced, not on charged, or a saved result would lose its leaflet access');});

t('a failed search is still not charged',()=>{
 assert.ok(/const produced=result\.ok&&successfulSearch\(kind,body\)/.test(meter),
  'produced must still require a successful result');});

t('the release is visible in the logs without identifying anyone',()=>{
 const line=(meter.match(/console\.info\('\[Search meter\]'[^)]*\)/)||[''])[0];
 assert.ok(line,'a log line should record a released reservation');
 assert.ok(!/user|email|id|drug|medicine|country/i.test(line.replace('[Search meter]','')),
  'the log line must not carry anything identifying: '+line);});

console.log(`saved-result-not-charged: ${ok} passed, ${bad} failed`);process.exit(bad?1:0);
