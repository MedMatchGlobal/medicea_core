// Several Anthropic keys, tried in order (owner approved, 9 December 2026). One key is enough; the
// numbered ones exist so a key that is revoked, mistyped or rate-limited does not take the site down.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),ts=require('typescript');
function load(env,fetchImpl){
 const file='app/lib/claude-preview.ts';const module={exports:{}};
 const code=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 const stubs={'./ai-config':{aiProvider:()=>'anthropic',claudeModel:()=>'claude-haiku-5-5',previewToolsEnabled:()=>false},
  './spend':{noteSpend(){}},'./progress-stream':{},'./sonnet-research-support':{}};
 vm.runInNewContext(code,{module,exports:module.exports,process:{env:{MEDICEA_CLAUDE_PREVIEW:'true',...env}},
  fetch:fetchImpl,AbortController,setTimeout,clearTimeout,Date,Math,JSON,Object,Array,Number,Error,Set,Boolean,String,console,
  require:n=>stubs[n]||(n.startsWith('.')?new Proxy({},{get:()=>()=>0}):require(n))});
 return module.exports;
}
const ok={ok:true,status:200,json:async()=>({content:[{type:'text',text:'{}'}],stop_reason:'end_turn'})};
const refused=s=>({ok:false,status:s,json:async()=>({error:{message:'invalid x-api-key'}})});
const call=m=>m.claudeMessage('S',[{role:'user',content:'U'}],false,Date.now()+20_000);

test('keys are tried in order and duplicates are dropped',()=>{
 const m=load({ANTHROPIC_API_KEY_1:'k1',ANTHROPIC_API_KEY:'k0',ANTHROPIC_API_KEY_2:'k1',ANTHROPIC_API_KEY_3:' ',ANTHROPIC_API_KEY_4:'k4'},async()=>ok);
 assert.deepEqual([...m.anthropicKeys()],["k1","k0","k4"]);
 assert.deepEqual([...load({ANTHROPIC_API_KEY:"only"},async()=>ok).anthropicKeys()],["only"],'one key still works unchanged');
 assert.deepEqual([...load({},async()=>ok).anthropicKeys()],[]);
});

test('a refused key moves to the next one and the call still succeeds',async()=>{
 const used=[];
 const m=load({ANTHROPIC_API_KEY_1:'dead',ANTHROPIC_API_KEY_2:'alive'},async(_u,init)=>{
  const key=init.headers.Authorization.replace('Bearer ','');used.push(key);
  return key==='dead'?refused(401):ok;});
 await call(m);
 assert.deepEqual([...used],["dead","alive"]);
});

test('every refusal status that means the key, and no others, moves on',async()=>{
 for(const status of [401,403,429]){
  const used=[];
  const m=load({ANTHROPIC_API_KEY_1:'a',ANTHROPIC_API_KEY_2:'b'},async(_u,init)=>{
   used.push(init.headers.Authorization);return used.length===1?refused(status):ok;});
  await call(m);
  assert.equal(used.length,2,'status '+status+' should move to the next key');
 }
 for(const status of [400,404,500,529]){
  const used=[];
  const m=load({ANTHROPIC_API_KEY_1:'a',ANTHROPIC_API_KEY_2:'b'},async(_u,init)=>{used.push(init.headers.Authorization);return refused(status);});
  await assert.rejects(()=>call(m),new RegExp('CLAUDE_HTTP_'+status));
  assert.equal(used.length,1,'status '+status+' must not repeat a call that may already be charged');
 }
});

test('when every key is refused the original error is reported',async()=>{
 let n=0;
 const m=load({ANTHROPIC_API_KEY_1:'a',ANTHROPIC_API_KEY_2:'b',ANTHROPIC_API_KEY_3:'c'},async()=>{n++;return refused(401);});
 await assert.rejects(()=>call(m),/CLAUDE_HTTP_401/);
 assert.equal(n,3,'all three are tried before giving up');
});

test('no key at all still fails the way it always did',async()=>{
 await assert.rejects(()=>call(load({},async()=>ok)),/CLAUDE_KEY_MISSING/);
});
