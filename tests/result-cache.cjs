const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),ts=require('typescript');
function load(env={}){
 const module={exports:{}};
 const code=ts.transpileModule(fs.readFileSync('app/lib/equivalent-cache.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 vm.runInNewContext(code,{module,exports:module.exports,process:{env},require:n=>require(n),console,setTimeout,clearTimeout,Promise,JSON,String,Number,Array,Error});
 return module.exports;
}
function fakeDb(){
 const rows=new Map(),log=[];
 return {rows,log,
  async $executeRawUnsafe(sql,...v){log.push(sql.split('\n')[0].slice(0,40));if(/INSERT/.test(sql))rows.set(v.slice(0,3).join('|'),{composition_key:v[0],target_country:v[1],product:JSON.parse(v[3])});return 1;},
  async $queryRawUnsafe(sql,...v){return [...rows.values()].filter(r=>r.composition_key===v[0]&&r.target_country===v[1]).map(r=>({product:r.product}));}};
}
const origin=(name,strength='500 mg')=>({name,form:'effervescent tablet',route:'oral',release:'immediate',ingredients:[{name:'paracetamolo',strength},{name:'codeina fosfato',strength:'30 mg'}],std:{ingredients:[{inn:'paracetamol',salt:'',amount:'500',unit:'mg',per:'tablet'},{inn:'codeine',salt:'phosphate',amount:'30',unit:'mg',per:'tablet'}]}});
const prod=(name,supplier,sources=['https://example.com/x'])=>({name,supplier,country:'United Kingdom',sources,ingredients:[]});

test('cache key depends on ingredients and strengths, not on the origin brand, ingredient language or form wording',()=>{
 const {resultCacheKey}=load();
 assert.equal(resultCacheKey(origin('Co-Efferalgan')),resultCacheKey({...origin('Solpadol'),ingredients:[{name:'paracetamol',strength:'500mg'},{name:'codeine phosphate',strength:'30mg'}]}));
 const other=origin('X');other.std.ingredients[0].amount='1000';
 assert.notEqual(resultCacheKey(origin('X')),resultCacheKey(other));
 assert.equal(resultCacheKey(origin('X')),resultCacheKey({...origin('X'),form:'compresse effervescenti',route:'orale'}),'wording of form/route must not change the key; the read path re-checks composition');
});
test('disabled without a database: no reads, no writes, never throws',async()=>{
 const m=load({});
 assert.equal(m.resultCacheEnabled(),false);
 assert.equal((await m.readResultCache('k','United Kingdom')).length,0);
 await m.writeResultCache('k','United Kingdom',[prod('A','S')]);
});
test('results accumulate; unsourced products are never stored; same product updates in place',async()=>{
 const m=load({}),db=fakeDb();m.setResultCacheClientForTests(db);
 const key=m.resultCacheKey(origin('X'));
 await m.writeResultCache(key,'United Kingdom',[prod('Co-codamol (Zentiva)','Zentiva'),prod('Unsourced','Z',[])]);
 await m.writeResultCache(key,'United Kingdom',[prod('Co-codamol (Zentiva)','Zentiva'),prod('Solpadol (Sanofi)','Sanofi')]);
 const names=(await m.readResultCache(key,'United Kingdom')).map(p=>p.name).sort();
 assert.equal(names.join('|'),'Co-codamol (Zentiva)|Solpadol (Sanofi)');
 assert.equal((await m.readResultCache(key,'Italy')).length,0,'other country is a different entry');
 assert.ok(db.log.some(l=>/CREATE SCHEMA/.test(l))&&db.log.some(l=>/CREATE TABLE/.test(l)));
});
test('a failing database is swallowed',async()=>{
 const m=load({});m.setResultCacheClientForTests({async $executeRawUnsafe(){throw Error('postgres://u:p@host/db refused');},async $queryRawUnsafe(){throw Error('boom');}});
 assert.equal((await m.readResultCache('k','United Kingdom')).length,0);
 await m.writeResultCache('k','United Kingdom',[prod('A','S')]);
});
