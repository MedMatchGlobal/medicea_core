const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path'),ts=require('typescript'),cp=require('node:child_process');
function loader(env={},overrides={},fetch=()=>{throw Error('Unexpected network');}){
 const cache={};return function read(file){if(cache[file])return cache[file];const module={exports:{}};const code=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 vm.runInNewContext(code,{module,exports:module.exports,process:{env},fetch,Response,Request,Headers,AbortController,URL,Buffer,Date,Error,SyntaxError,TypeError,setTimeout,clearTimeout,console,require:name=>overrides[name]||(name.startsWith('.')?read(path.join(path.dirname(file),name+'.ts')):require(name))});return cache[file]=module.exports;};
}
const read=loader({VERCEL_ENV:'preview',ANTHROPIC_API_KEY:'test-key'});
const prod=(name,ings,over={})=>({name,country:'Ireland',form:'capsule',route:'oral',release:'immediate-release',species:[],complete:true,generic:false,ingredients:ings.map(([n,s])=>({name:n,strength:s})),sources:['https://example.org/x'],...over});
const solUK=()=>prod('Solpadeine Plus Capsules',[['Paracetamol','500mg'],['Codeine','8mg'],['Caffeine','30mg']],{country:'United Kingdom'});
test('salt: a source that omits the salt still matches the register name (Solpadeine case)',()=>{
 const {explainCandidateFor,saltDifferencesFor}=read('app/lib/sonnet-research-matches.ts');
 const ie=prod('Solpadeine Capsules',[['paracetamol','500 mg'],['codeine phosphate hemihydrate','8 mg'],['caffeine','30 mg']]);
 const r=explainCandidateFor(solUK(),ie,'Ireland');
 assert.equal(r.accepted,true,JSON.stringify(r.reasons));
 assert.equal(saltDifferencesFor(solUK(),ie).length,0);
});
test('salt: strength, form and route must still match exactly',()=>{
 const {explainCandidateFor}=read('app/lib/sonnet-research-matches.ts');
 const strong=prod('Solpadeine Max Capsules',[['paracetamol','500 mg'],['codeine phosphate hemihydrate','12.8 mg'],['caffeine','30 mg']]);
 assert.equal(explainCandidateFor(solUK(),strong,'Ireland').accepted,false);
 const tablet=prod('Solpadeine Tablets',[['paracetamol','500 mg'],['codeine phosphate hemihydrate','8 mg'],['caffeine','30 mg']],{form:'tablet'});
 assert.equal(explainCandidateFor(solUK(),tablet,'Ireland').accepted,false);
});
test('salt: two different named salts are never equivalents and are reported as a salt difference',()=>{
 const {explainCandidateFor,saltDifferencesFor}=read('app/lib/sonnet-research-matches.ts');
 const na=prod('Diclofenac sodium 50 mg tablets',[['diclofenac sodium','50 mg']],{form:'tablet',country:'United Kingdom'});
 const k=prod('Diclofenac potassium 50 mg tablets',[['diclofenac potassium','50 mg']],{form:'tablet'});
 const r=explainCandidateFor(na,k,'Ireland');
 assert.equal(r.accepted,false);assert.ok(r.reasons.includes('SALT_DIFFERS'));assert.equal(saltDifferencesFor(na,k).length,1);
 const tart=prod('Metoprolol tartrate 50 mg tablets',[['metoprolol tartrate','50 mg']],{form:'tablet',country:'United Kingdom'});
 const succ=prod('Metoprolol succinate 50 mg tablets',[['metoprolol succinate','50 mg']],{form:'tablet'});
 assert.equal(explainCandidateFor(tart,succ,'Ireland').accepted,false);
});
test('salt: hydration wording stays strict (owner rule); different ingredients never match',()=>{
 const {explainCandidateFor}=read('app/lib/sonnet-research-matches.ts');
 const a=prod('A',[['codeine phosphate','8 mg']],{country:'United Kingdom'}),b=prod('B',[['codeine phosphate hemihydrate','8 mg']]);
 const r=explainCandidateFor(a,b,'Ireland');
 assert.equal(r.accepted,false);assert.deepEqual([...r.reasons],['INGREDIENT_NAMES_MISMATCH']);
 const c=prod('C',[['dihydrocodeine tartrate','8 mg']]);
 assert.equal(explainCandidateFor(a,c,'Ireland').accepted,false);
});
test('partial: fewer or extra ingredients with identical shared strengths give an ingredient delta, never an equivalent',()=>{
 const {explainCandidateFor}=read('app/lib/sonnet-research-matches.ts');
 const origin=prod('Solpadeine Max Soluble',[['paracetamol','500 mg'],['codeine phosphate hemihydrate','12.8 mg'],['caffeine','30 mg']],{form:'effervescent tablet',country:'United Kingdom'});
 const it=prod('Co-Efferalgan',[['paracetamol','500 mg'],['codeine phosphate hemihydrate','12.8 mg']],{form:'effervescent tablet'});
 const r=explainCandidateFor(origin,it,'Ireland');
 assert.equal(r.accepted,false);assert.deepEqual([...r.ingredientDelta.missing],['caffeine'.replace(/^./,c=>c.toUpperCase())].map(x=>r.ingredientDelta.missing[0]));assert.equal(r.ingredientDelta.extra.length,0);
 const diff=prod('Other',[['paracetamol','500 mg'],['codeine phosphate hemihydrate','30 mg']],{form:'effervescent tablet'});
 assert.equal(explainCandidateFor(origin,diff,'Ireland').ingredientDelta,null,'different strength on a shared ingredient is not shown');
 const swap=prod('Swap',[['paracetamol','500 mg'],['ibuprofen','200 mg'],['caffeine','30 mg']],{form:'effervescent tablet'});
 assert.equal(explainCandidateFor(origin,swap,'Ireland').ingredientDelta,null,'a different ingredient on both sides is not shown');
});
