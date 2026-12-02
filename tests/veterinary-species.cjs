const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path'),ts=require('typescript'),cp=require('node:child_process');
function loader(env={},overrides={},fetch=()=>{throw Error('Unexpected network');}){
 const cache={};return function read(file){if(cache[file])return cache[file];const module={exports:{}};const code=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 vm.runInNewContext(code,{module,exports:module.exports,process:{env},fetch,Response,Request,Headers,AbortController,URL,Buffer,Date,Error,SyntaxError,TypeError,setTimeout,clearTimeout,console,require:name=>overrides[name]||(name.startsWith('.')?read(path.join(path.dirname(file),name+'.ts')):require(name))});return cache[file]=module.exports;};
}
const read=loader({VERCEL_ENV:'preview',ANTHROPIC_API_KEY:'test-key'});
const vet=(over={})=>({name:'Meloxicam 1.5 mg/ml oral suspension',country:'United Kingdom',form:'oral suspension',route:'oral',release:'immediate-release',species:['dog'],complete:true,generic:true,ingredients:[{name:'Meloxicam',strength:'1.5 mg/ml'}],...over});
test('veterinary rule: the chosen species must be stated on the label; human rule is unchanged',()=>{
 const {explainCandidate}=read('app/lib/sonnet-research-matches.ts');
 const human=vet({species:[]});
 assert.equal(explainCandidate(human,human,'United Kingdom').accepted,true,'human product with no species still accepted');
 assert.ok(explainCandidate(human,vet(),'United Kingdom').reasons.includes('NON_HUMAN_OR_UNSPECIFIED_SPECIES'),'a veterinary product never passes the human search');
});
test('veterinary rule: accepted only when the chosen species is listed; other species and human searches are rejected',()=>{
 const {explainCandidateFor}=read('app/lib/sonnet-research-matches.ts');
 const origin=vet();
 assert.equal(explainCandidateFor(origin,vet({name:'Meloxicam 1.5 mg/ml suspension for dogs'}),'United Kingdom',undefined,undefined,'dog').accepted,true);
 assert.equal(explainCandidateFor(origin,vet({species:['Dogs','cats']}),'United Kingdom',undefined,undefined,'dog').accepted,true,'plural and capitalised label wording still matches');
 const cat=explainCandidateFor(origin,vet({species:['cat']}),'United Kingdom',undefined,undefined,'dog');
 assert.equal(cat.accepted,false);assert.ok(cat.reasons.includes('SPECIES_NOT_LISTED'));
 assert.equal(explainCandidateFor(origin,vet({species:[]}),'United Kingdom',undefined,undefined,'dog').accepted,false,'a label that states no species is never assumed');
});
test('cache keys: human keys are unchanged; veterinary keys differ by species',()=>{
 const {resultCacheKey}=read('app/lib/equivalent-cache.ts');
 const o=vet();
 assert.equal(resultCacheKey(o),resultCacheKey(o,undefined));
 assert.notEqual(resultCacheKey(o),resultCacheKey(o,'dog'));
 assert.notEqual(resultCacheKey(o,'dog'),resultCacheKey(o,'cat'));
 assert.equal(resultCacheKey(o,'dog'),resultCacheKey(o,'Dogs'),'plural/case of the same species share one key');
});
test('veterinary comparison: same composition and form with the chosen species on both labels; strength or species differences are never equivalents',()=>{
 const {sameProductCompositionFor}=read('app/lib/sonnet-research-matches.ts');
 const o=vet();
 assert.equal(sameProductCompositionFor(o,vet({name:'Other brand',species:['dog','cat']}),'dog'),true,'a label that lists the chosen species among others is acceptable');
 assert.equal(sameProductCompositionFor(o,vet({ingredients:[{name:'Meloxicam',strength:'0.5 mg/ml'}]}),'dog'),false);
 assert.equal(sameProductCompositionFor(o,vet({species:['cat']}),'dog'),false);
 assert.equal(sameProductCompositionFor(vet({species:['cat']}),vet(),'dog'),false,'the ORIGINAL product must also state the chosen species');
 assert.equal(sameProductCompositionFor(o,vet(),undefined),false,'the human comparison never accepts a veterinary product');
});
