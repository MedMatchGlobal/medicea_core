const sysText=r=>typeof r.system==='string'?r.system:[].concat(r.system).map(b=>b.text).join('');
const approvedGates=require('./fixtures/approved-matching-gates.json');
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path'),ts=require('typescript'),cp=require('node:child_process');
function loader(env={},overrides={},fetch=()=>{throw Error('Unexpected network');}){
 const cache={};return function read(file){if(cache[file])return cache[file];const module={exports:{}};const code=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 vm.runInNewContext(code,{module,exports:module.exports,process:{env},fetch,Response,Request,Headers,AbortController,URL,Buffer,Date,Error,SyntaxError,TypeError,setTimeout,clearTimeout,console,require:name=>overrides[name]||(name.startsWith('.')?read(path.join(path.dirname(file),name+'.ts')):require(name))});return cache[file]=module.exports;};
}
const env={MEDICEA_EQUIVALENCE_SWEEP:'off',MEDICEA_EQUIVALENCE_RETRY:'off',VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'design/riviera-one-page',ANTHROPIC_API_KEY:'test-key'};
const source='https://regulator.example/product';
const product=(strength='30 mg',name='Example')=>({name,country:'Italy',form:'tablet',route:'oral',release:'immediate-release',species:[],complete:true,generic:false,ingredients:[{name:'Paracetamol',strength:'500 mg'},{name:'Codeine phosphate hemihydrate',strength}],sources:[source],lookup:'original'});
test('historical research and matching instructions remain intact except owner-approved human leaflet formatting and compact pricing',()=>{
 for(const [file,names] of [['app/lib/claude-preview.ts',['researchInstruction','claudeResearch','claudeCompletion','readClaudeResearch']],['app/lib/sonnet-research-matches.ts',['shape','valid','sameProductComposition','comparisonProfile','formKey','releaseKey']]]){
  let old=cp.execFileSync('git',['show','origin/experiment/claude-sonnet-preview:'+file.replace('sonnet-research-matches','production-strength-matches')],{encoding:'utf8'})
   .replace('Label each price with its pack, currency, product variant and source URL; it is a listed quote, not a measured average or guaranteed checkout price.','For price requests, provide only a concise indicative selling price for the exact variant and pack, with currency. Never mix pack sizes, variants, reimbursement, wholesale or retail amounts. Do not enumerate retailers or price quotes. If reliable comparable retail evidence is unavailable, say unavailable.')
   .replace('Under Average Selling Price distinguish each listed quote and its price type; never combine reimbursement, wholesale and retail amounts into an average or range.','Under Average Selling Price return at most one short line giving an approximate typical retail price or narrow supported range, currency and exact pack size for the selected variant. Do not list stores, individual quotes or long URLs in this section. Do not infer a typical price from incompatible packs or price types; if not established, write Not available.');
  const current=fs.readFileSync(file,'utf8').replace(/\r\n/g,'\n');
  const extract=(text,name)=>{const ast=ts.createSourceFile(file,text,ts.ScriptTarget.Latest,true);const node=ast.statements.find(n=>n.name?.getText(ast)===name||ts.isVariableStatement(n)&&n.declarationList.declarations.some(d=>d.name.getText(ast)===name));return node?.getText(ast);};
  for(const name of names){
   // Only the owner-approved diagnostic classification changes parser code;
   // prompt text, successful parsing and source acceptance remain protected.
   // Prices were removed from every AI instruction with the owner's approval on 7 December 2026
   // (commit 21fb6b7, which also updated tests/fixtures/protected-prompts.json). This comparison
   // still held the earlier price wording, so it is brought in line with that approved change.
   // Everything else in researchInstruction stays protected word for word.
   if(name==='researchInstruction')old=old.replace('Support medicine identities, compositions and any prices with retrieved evidence. Never invent products, sources or prices. For price requests, provide only a concise indicative selling price for the exact variant and pack, with currency. Never mix pack sizes, variants, reimbursement, wholesale or retail amounts. Do not enumerate retailers or price quotes. If reliable comparable retail evidence is unavailable, say unavailable.','Support medicine identities and compositions with retrieved evidence. Never invent products or sources. Do not search for or report prices.');
   let expected=name==='readClaudeResearch'?extract(old,name).replace('const reply=JSON.parse(text);',"let reply:any;\n try{reply=JSON.parse(text);}catch{throw Error('CLAUDE_RESEARCH_JSON_INVALID');}\n if(!reply||typeof reply!=='object'||Array.isArray(reply))throw Error('CLAUDE_RESEARCH_SHAPE_INVALID');"):extract(old,name);
   if(name==='claudeResearch')expected=expected.replace('deadline:number){','deadline:number,options?:{standaloneInstruction?:boolean}){').replace('const payload=await claudeMessage(instruction+researchInstruction+','const instructionToSend=options?.standaloneInstruction?instruction:instruction+researchInstruction+').replace("No prices or treatment advice.',[{role:'user'", "No prices or treatment advice.';\n const payload=await claudeMessage(instructionToSend,[{role:'user'");
   if(name==='comparisonProfile')expected=expected.replace('function comparisonProfile(p:Product):Product {','function comparisonProfile(p:Product):Product {\n p=reviewedComparisonProfile(p);');
   // Explicit owner request: readable origin AND equivalent leaflets, with
   // proper strengths, collapsed references and a concise price field. Only
   // this presentation addition changes; transport and clinical gates do not.
   if(name==='claudeCompletion')expected=expected.replace(/const leafletFormat=[^\r\n]*/,"const leafletFormat=/leaflet_text/.test(original)&&!/precise medical translator/i.test(original)?humanLeafletFormat:'';").replace("const system=original+(research?researchInstruction:'')+leafletFormat+","const system=(leafletFormat||original)+(research&&!leafletFormat?researchInstruction:'')+");
   // Owner-approved full-document retrieval for the international/leaflet
   // trial. Preserve all product validation and historical matching gates.
   if(name==='readClaudeResearch')expected=expected.replace(/ const retrieved=new Set<string>\(\);let searched=false;let lastResult=-1;[\s\S]*? if\(!searched\|\|!retrieved.size\)throw Error\('CLAUDE_NO_RESEARCH'\);/," const {retrieved,lastResult}=researchEvidence(payload);\n if(!retrieved.size)throw Error('CLAUDE_NO_RESEARCH');").replace('// URLs have search provenance;','// URLs have retrieval provenance;');
   if(name==='claudeResearch')expected=expected.replace('],true,deadline);','],true,deadline,8000,undefined,!!options?.standaloneInstruction);');
   if(name==='claudeCompletion')expected=expected.replace('8000,init.signal);','8000,init.signal,!!leafletFormat);').replace(/const sources=payload.content.filter[^\n]+/,"const sources=Array.from(researchEvidence(payload).retrieved,url=>({url}));");
   // The four matching gates were rewritten rather than edited, so they cannot be expressed here as
   // transforms of the Sonnet source. The owner reviewed each one on 8 December 2026 and approved it
   // (claude/medicea-release-handling-findings-2026-12-08.md), so they are compared against that
   // approved snapshot instead. Any further change to a gate fails this test and needs the owner.
   if(approvedGates.gates[name]){assert.equal(extract(current,name),approvedGates.gates[name],name+' changed since the owner approved it. '+approvedGates.approval);continue;}
   // The three research-call transport functions were reviewed one by one with the owner on
   // 8 December 2026 and approved, so they are compared against that approved snapshot too.
   if(approvedGates.transport[name]){assert.equal(extract(current,name),approvedGates.transport[name],name+' changed since the owner approved it. '+approvedGates.transportApproval);continue;}
   assert.equal(extract(current,name),expected,name);
  }
 }
});
test('Sonnet medium researches the web and joins citation-separated answer blocks',async()=>{
 let calls=0;
 const read=loader(env,{},async(url,init)=>{calls++;assert.equal(url,'https://api.anthropic.com/v1/messages');const body=JSON.parse(init.body);assert.equal(body.model,'claude-sonnet-5-5');assert.equal(body.output_config.effort,'medium');assert.equal(body.tools[0].name,'web_search');assert.match(sysText(body),/Search the web before answering/);assert.match(sysText(body),/exact HTTPS URLs returned by web search/);assert.deepEqual(body.messages,[{role:'user',content:'Original input'}]);return Response.json({stop_reason:'end_turn',content:[{type:'web_search_tool_result',content:[{type:'web_search_result',url:source}]},{type:'text',text:'{"products":['},{type:'text',text:JSON.stringify(product())+']}'}]});});
 const reply=await read('app/lib/claude-preview.ts').claudeResearch('Original instruction','Original input',Date.now()+100_000);assert.equal(calls,1);assert.equal(reply.products[0].sources[0],source);
});
test('unsupported source URLs cannot qualify a medicine as sourced',()=>{
 const read=loader(env),research=read('app/lib/claude-preview.ts').readClaudeResearch;
 assert.throws(()=>research({stop_reason:'end_turn',content:[{type:'text',text:JSON.stringify({products:[product()]})}]}),/CLAUDE_NO_RESEARCH/);
 assert.throws(()=>research({stop_reason:'end_turn',content:[{type:'web_search_tool_result',content:[{type:'web_search_result',url:source}]},{type:'text',text:JSON.stringify({products:[{...product(),sources:['https://invented.example/product']}]})}]}),/CLAUDE_UNSUPPORTED_PRODUCT/);
});
test('an incomplete origin catalogue still requires a choice, with no destination lookup',async()=>{
 let calls=0;const read=loader(env,{'./openaiClient':{openaiFetch:()=>{throw Error('OpenAI fallback');}},'./claude-preview':{claudePreviewEnabled:()=>true,claudeResearch:async()=>{calls++;return {variants_complete:false,products:[product()]};}}});
 const response=await read('app/lib/sonnet-research-matches.ts').productionStrengthSearch({drugName:'Example',originCountry:'Italy',targetCountry:'Italy'},true);
 const body=await response.json();assert.equal(response.status,200);assert.equal(body.requiresChoice,true);assert.equal(body.variants.length,1);assert.ok(body.variants[0].token);assert.equal(calls,1);
});
test('selected strength is retained and a sourced match survives an unresolved other brand',async()=>{
 let calls=0;const read=loader(env,{'./openaiClient':{openaiFetch:()=>{throw Error('OpenAI fallback');}},'./claude-preview':{claudePreviewEnabled:()=>true,claudeResearch:async()=>{calls++;return calls===1?{candidates:[product(),product('8 mg','Unknown')]}:{catalogues:[{query_name:'Example',variants_complete:true,products:[product(),product('8 mg')]},{query_name:'Unknown',variants_complete:false,products:[]}]};}}});
 const token=read('app/lib/sonnet-research-support.ts').issueOriginSelection(product(),'Example');
 const response=await read('app/lib/sonnet-research-matches.ts').productionStrengthSearch({drugName:'Example',originCountry:'Italy',targetCountry:'Italy',originSelection:token});
 const body=await response.json();assert.equal(response.status,200);assert.equal(calls,2);assert.equal(body.matches.length,1);assert.equal(body.matches[0].ingredients[1].strength,'30 mg');assert.equal(body.equivalentResults.verification,'source_cited_full_composition');
});
test('Anthropic key is mandatory and production cannot activate the restored workflow',async()=>{
 const noKey=loader({...env,ANTHROPIC_API_KEY:undefined})('app/lib/claude-preview.ts');await assert.rejects(()=>noKey.claudeMessage('Test',[{role:'user',content:'Test'}],false,Date.now()+1000),/CLAUDE_KEY_MISSING/);
 assert.equal(loader({...env,VERCEL_ENV:'production'})('app/lib/claude-preview.ts').claudePreviewEnabled(),false);
});

test('opt-in diagnostics explain rejections without changing results or exposing selection secrets',async()=>{
 async function run(debug){let calls=0;const candidate={...product(),ingredients:[{name:'Paracetamol',strength:'500 mg'},{name:'Codeine phosphate',strength:'30 mg'}]};
  const read=loader(env,{'./openaiClient':{openaiFetch:()=>{throw Error('OpenAI fallback');}},'./claude-preview':{claudePreviewEnabled:()=>true,claudeResearch:async()=>++calls===1?{candidates:[candidate]}:{catalogues:[{query_name:'Example',variants_complete:true,products:[candidate]}]}}});
  const token=read('app/lib/sonnet-research-support.ts').issueOriginSelection({...product(),private_extra:'never-log-this'},'Example');
  return (await read('app/lib/sonnet-research-matches.ts').productionStrengthSearch({drugName:'Example',originCountry:'Italy',targetCountry:'Italy',originSelection:token},false,debug)).json();
 }
 const ordinary=await run(false),debug=await run(true);
 assert.deepEqual(debug.matches,ordinary.matches);assert.equal(debug.matches.length,0);assert.equal(ordinary.equivalentDebug,undefined);
 assert.equal(debug.equivalentDebug.stage,'complete');assert.equal(debug.equivalentDebug.discoveryCount,1);
 assert.deepEqual(debug.equivalentDebug.decisions[0].reasons,['INGREDIENT_NAMES_MISMATCH']);
 assert.equal(debug.equivalentDebug.decisions[0].profile.ingredients[1].name,'Codeine phosphate');
 assert.equal(debug.equivalentDebug.origin.ingredients[1].name,'Codeine phosphate hemihydrate');
 assert.doesNotMatch(JSON.stringify(debug.equivalentDebug),/test-key|token|never-log-this/);
});
test('diagnostic decisions distinguish strength and form mismatches and successful acceptance',()=>{
 const read=loader(env,{'./openaiClient':{},'./claude-preview':{claudePreviewEnabled:()=>true}});
 const {explainCandidate}=read('app/lib/sonnet-research-matches.ts');
 assert.ok(explainCandidate(product(),product('8 mg'),'Italy').reasons.includes('STRENGTH_OR_UNIT_TEXT_DIFFERS'));
 assert.ok(explainCandidate(product(),{...product(),form:'effervescent tablet'},'Italy').reasons.includes('FORM_MISMATCH'));
 assert.equal(explainCandidate(product('500mg'),product('500 mg'),'Italy').reasons.includes('STRENGTH_OR_UNIT_TEXT_DIFFERS'),false);
 const mel=(name,form)=>({...product(),form,ingredients:[{name,strength:'5 mg per tablet'}]});
 assert.equal(explainCandidate(mel('melatonine','tabletten (Farmaline: Comprimé(s))'),mel('melatonin','tablet'),'Italy').reasons.length,0,'Dutch melatonine tabletten equals English melatonin tablet');
 assert.equal(explainCandidate(mel('mélatonine','comprimé'),mel('Melatonina','compressa'),'Italy').reasons.length,0,'French and Italian wording equal');
 assert.ok(explainCandidate(mel('melatonine','tabletten'),mel('melatonin','sublingual tablet'),'Italy').reasons.includes('FORM_MISMATCH'));
 assert.ok(explainCandidate(mel('melatonine','tabletten'),mel('melatonin','bruistablet'),'Italy').reasons.includes('FORM_MISMATCH'));
 assert.ok(explainCandidate(mel('melatonine','tabletten'),mel('paracetamol','tablet'),'Italy').reasons.includes('INGREDIENT_NAMES_MISMATCH'));

 // Standard fields: cross-language pairs compare on English standard fields only.
 const std=(inn,salt,amount,form,route,per='unit')=>({form,route,release:'immediate',ingredients:[].concat(inn).map((n,i)=>({inn:n,salt:salt[i]||null,amount:amount[i],unit:'mg',per}))});
 const it={...product(),form:'compresse effervescenti',route:'Uso orale',ingredients:[{name:'paracetamolo',strength:'500 mg'},{name:'codeina fosfato',strength:'30 mg'}],std:std(['paracetamol','codeine'],[null,'phosphate'],['500','30'],'effervescent tablet','oral')};
 const uk={...product(),form:'effervescent tablet',route:'oral',ingredients:[{name:'Codeine phosphate hemihydrate',strength:'30 mg per tablet'},{name:'Paracetamol',strength:'500 mg per tablet'}],std:std(['codeine','paracetamol'],['phosphate hemihydrate',null],['30','500'],'effervescent tablet','oral')};
 assert.equal(explainCandidate(it,uk,'Italy').reasons.length,0,'Italian origin equals UK 30/500 effervescent via standard fields');
 assert.ok(explainCandidate(it,{...uk,std:std(['codeine','paracetamol'],['phosphate',null],['8','500'],'effervescent tablet','oral'),ingredients:[{name:'Codeine phosphate',strength:'8 mg per tablet'},{name:'Paracetamol',strength:'500 mg per tablet'}]},'Italy').reasons.includes('STRENGTH_OR_UNIT_TEXT_DIFFERS'));
 assert.ok(explainCandidate(it,{...uk,std:std(['codeine','paracetamol'],['phosphate',null],['30','500'],'tablet','oral')},'Italy').reasons.includes('FORM_MISMATCH'));
 const clean=read('app/lib/sonnet-research-matches.ts').cleanStd;
 assert.equal(clean({form:'made-up form',ingredients:[{inn:'x',amount:'1',unit:'mg'}]}),undefined,'unknown form is dropped, never guessed');
 assert.equal(clean({form:'tablet',ingredients:[{inn:'x',amount:'abc',unit:'mg'}]}),undefined,'bad amount is dropped');
 assert.equal(clean({form:'tablet',ingredients:[{inn:'Codeine',salt:'Phosphate hemihydrate',amount:'30',unit:'mg'}]}).ingredients[0].salt,'phosphate','hydration is not part of the salt');
 assert.equal(explainCandidate(product(),product(),'Italy').accepted,true);
 assert.equal(explainCandidate(product(),product(),'Italy').reasons.length,0);
});
test('diagnostics retain the stage and discovery data when catalogue validation fails',async()=>{
 let calls=0;const read=loader(env,{'./openaiClient':{},'./claude-preview':{claudePreviewEnabled:()=>true,claudeResearch:async()=>++calls===1?{candidates:[product()]}:{catalogues:[]}}});
 const token=read('app/lib/sonnet-research-support.ts').issueOriginSelection(product(),'Example');
 const response=await read('app/lib/sonnet-research-matches.ts').productionStrengthSearch({drugName:'Example',originCountry:'Italy',targetCountry:'Italy',originSelection:token},false,true);
 const body=await response.json();assert.equal(response.status,503);assert.equal(body.diagnostic,'INCOMPLETE_CATALOGUES');assert.equal(body.equivalentDebug.stage,'destination_catalogues');assert.equal(body.equivalentDebug.discoveryCount,1);
});

test('research diagnostics distinguish malformed JSON and invalid root shape without leaking raw text',()=>{
 const research=loader(env)('app/lib/claude-preview.ts').readClaudeResearch;
 const payload=text=>({stop_reason:'end_turn',content:[{type:'web_search_tool_result',content:[{type:'web_search_result',url:source}]},{type:'text',text}]});
 assert.throws(()=>research(payload('private-source-text {broken')),e=>e.message==='CLAUDE_RESEARCH_JSON_INVALID');
 for(const text of ['null','[]','42'])assert.throws(()=>research(payload(text)),e=>e.message==='CLAUDE_RESEARCH_SHAPE_INVALID');
 assert.equal(research(payload('{"candidates":[]}')).candidates.length,0);
});

test('provider diagnostics distinguish transport, HTTP and invalid JSON responses',async()=>{
 const run=fetch=>loader(env,{},fetch)('app/lib/claude-preview.ts').claudeMessage('Test',[{role:'user',content:'Test'}],false,Date.now()+1000);
 await assert.rejects(()=>run(async()=>{throw new TypeError('private-network-detail');}),e=>e.message==='CLAUDE_NETWORK_ERROR');
 await assert.rejects(()=>run(async()=>new Response('private-upstream-body')),e=>e.message==='CLAUDE_PROVIDER_JSON_INVALID');
 await assert.rejects(()=>run(async()=>Response.json({error:{message:'private detail'}},{status:429})),e=>e.message==='CLAUDE_HTTP_429');
});

test('unexpected destination errors retain safe codes, stage and elapsed time',async()=>{
 for(const [failure,expected] of [[new SyntaxError('private-json-fragment'),'CLAUDE_RESPONSE_JSON_INVALID'],[new TypeError('private-profile'),'CLAUDE_RESPONSE_SHAPE_INVALID'],[new Error('private-secret'),'CLAUDE_UNEXPECTED_ERROR'],[new Error('CLAUDE_PRIVATE_SECRET'),'CLAUDE_UNEXPECTED_ERROR'],[new Error('CLAUDE_RESEARCH_JSON_INVALID'),'CLAUDE_RESEARCH_JSON_INVALID']]){
  const read=loader(env,{'./openaiClient':{},'./claude-preview':{claudePreviewEnabled:()=>true,claudeResearch:async()=>{throw failure;}}});
  const token=read('app/lib/sonnet-research-support.ts').issueOriginSelection(product(),'Example');
  const response=await read('app/lib/sonnet-research-matches.ts').productionStrengthSearch({drugName:'Example',originCountry:'Italy',targetCountry:'Italy',originSelection:token},false,true);
  const body=await response.json();assert.equal(response.status,503);assert.equal(body.diagnostic,expected);assert.equal(body.equivalentDebug.stage,'destination_discovery');assert.ok(body.equivalentDebug.elapsedMs>=0);assert.doesNotMatch(JSON.stringify(body),/private-|test-key/);
 }
});

const coEfferalgan=()=>({...product(),name:'Co-Efferalgan 500 mg + 30 mg compresse rivestite con film',form:'film-coated tablet',sources:['https://www.gazzettaufficiale.it/atto/parte_seconda/caricaDettaglioAtto/originario?atto.codiceRedazionale=TX22ADD12567&atto.dataPubblicazioneGazzetta=2022-11-24'],ingredients:[{name:'Paracetamol',strength:'500 mg per tablet'},{name:'Codeine phosphate',strength:'30 mg per tablet'}]});
test('reviewed label enrichment is specific, preserves label text and never converts strengths',()=>{
 const {reviewedComparisonProfile,reviewedCompositionEvidence}=loader(env)('app/lib/reviewed-composition.ts');
 const origin=coEfferalgan(),before=JSON.stringify(origin),normal=reviewedComparisonProfile(origin);
 assert.equal(normal.ingredients[1].name,'Codeine phosphate hemihydrate');assert.equal(normal.ingredients[1].strength,'30 mg per tablet');assert.equal(JSON.stringify(origin),before);assert.ok(reviewedCompositionEvidence(origin)[0].startsWith('https://www.gazzettaufficiale.it/'));
 const eff={...origin,form:'effervescent tablet',sources:['https://www.bbfarma.it/pdf/stampati/038123028.pdf']};assert.equal(reviewedCompositionEvidence(eff).length,2);
 for(const p of [
  {...origin,name:'Another brand'}, {...origin,country:'United Kingdom'}, {...origin,form:'capsule'}, {...origin,form:'tablet'}, {...origin,release:'modified-release'}, {...origin,route:'rectal'}, {...origin,sources:[]}, {...origin,sources:['https://unverified.example/brand']}, {...origin,species:['dog']}, {...origin,complete:false},
  {...origin,ingredients:[origin.ingredients[0],{name:'Codeine phosphate',strength:'8 mg per tablet'}]},
  {...origin,ingredients:[origin.ingredients[0],{name:'Codeine phosphate',strength:'30 mg per ml'}]},
  {...origin,ingredients:[origin.ingredients[0],{name:'Codeine phosphate sesquihydrate',strength:'30 mg per tablet'}]},
  {...origin,ingredients:[...origin.ingredients,{name:'Caffeine',strength:'30 mg per tablet'}]},
 ])assert.equal(reviewedComparisonProfile(p),p,'unsupported profile must not be enriched');
});

test('Co Efferalgan lookup uses reviewed chemical name and retains independently researched exact matches',async()=>{
 const origin=coEfferalgan();let calls=0;
 const correct={...product(),name:'Co-codamol 30/500 Tablets',country:'United Kingdom',ingredients:[{name:'Codeine phosphate hemihydrate',strength:'30 mg per tablet'},{name:'Paracetamol',strength:'500 mg per tablet'}]};
 const wrongStrength={...correct,name:'Co-codamol 8/500 Tablets',ingredients:[correct.ingredients[1],{name:'Codeine phosphate hemihydrate',strength:'8 mg per tablet'}]};
 const wrongForm={...correct,name:'Co-codamol 30/500 Effervescent Tablets',form:'effervescent tablet'};
 const wrongOpioid={...correct,name:'Co-codamol 30/500 Tablets',ingredients:[correct.ingredients[1],{name:'Dihydrocodeine tartrate',strength:'30 mg per tablet'}]};
 const read=loader(env,{'./openaiClient':{},'./claude-preview':{claudePreviewEnabled:()=>true,claudeResearch:async(instruction,data)=>{
  calls++;
  if(calls===1){assert.equal(data.source_product.actives_and_strengths[1].name,'Codeine phosphate');assert.equal(data.source_product.route,'oral');return {candidates:[correct]};}
  assert.deepEqual(data.query_names,['Co-codamol']);assert.equal(data.query_leads[0].product_name,correct.name);
  return {catalogues:[{query_name:'Co-codamol',variants_complete:false,products:[correct,wrongStrength,wrongForm,wrongOpioid]}]};
 }}});
 const token=read('app/lib/sonnet-research-support.ts').issueOriginSelection(origin,'Co Efferalgan');
 const response=await read('app/lib/sonnet-research-matches.ts').productionStrengthSearch({drugName:'Co Efferalgan',originCountry:'Italy',targetCountry:'United Kingdom',originSelection:token},false,true);
 const body=await response.json();assert.equal(response.status,200);assert.equal(calls,2);assert.equal(body.matches.length,1);assert.equal(body.originProfile.active_ingredients[1].name,'Codeine phosphate');assert.equal(body.comparisonEvidence.length,1);assert.equal(body.equivalentDebug.acceptedCount,1);
 assert.ok(body.equivalentDebug.decisions.some(d=>d.reasons.includes('STRENGTH_OR_UNIT_TEXT_DIFFERS')));assert.ok(body.equivalentDebug.decisions.some(d=>d.reasons.includes('FORM_MISMATCH')));assert.ok(body.equivalentDebug.decisions.some(d=>d.reasons.includes('INGREDIENT_NAMES_MISMATCH')));
});

test('supplier queries retain product identity without copying the proposed strength or form',()=>{
 const {presentationQuery}=loader(env)('app/lib/product-presentations.ts');
 const {candidateIdentity}=loader(env,{'./openaiClient':{}})('app/lib/sonnet-research-matches.ts');
 const p={...product(),name:'Co-codamol 30/500 Effervescent Tablets',supplier:'Zentiva'};
 assert.equal(presentationQuery(p,candidateIdentity),'Co-codamol (Zentiva)');
 assert.equal(presentationQuery({...p,supplier:'Cipla EU Ltd'},candidateIdentity),'Co-codamol (Cipla EU Ltd)');
 assert.equal(presentationQuery({...p,supplier:undefined},candidateIdentity),'Co-codamol');
});

test('four sourced presentations survive the independent catalogue lookup while duplicates and mismatches do not',async()=>{
 const origin={...coEfferalgan(),name:'Co-Efferalgan 500 mg + 30 mg compresse effervescenti',form:'effervescent tablet',sources:['https://www.bbfarma.it/pdf/stampati/038123028.pdf']};
 const ingredients=[{name:'Paracetamol',strength:'500 mg per tablet'},{name:'Codeine phosphate hemihydrate',strength:'30 mg per tablet'}];
 const make=(name,supplier,url,id)=>({...product(),name,supplier,country:'United Kingdom',generic:name.startsWith('Co-'),form:'effervescent tablet',ingredients,sources:[url],...(id?{product_identifier:{system:'MHRA PL',value:id}}:{})});
 const zentiva=make('Co-codamol 30/500 Effervescent Tablets','Zentiva','https://www.medicines.org.uk/emc/product/464/smpc','17780/0046');
 const cipla=make('Co-codamol 30mg/500mg effervescent tablets','Cipla EU Ltd','https://www.medicines.org.uk/emc/product/10158/smpc');
 const accord=make('Co-codamol 30mg/500mg effervescent tablets','Accord-UK Ltd','https://www.accord-healthcare-products.co.uk/products/c/co-codamol-tablets');
 const solpadol=make('Solpadol 30mg/500mg effervescent tablets','Phoenix Labs Ltd','https://openprescribing.net/dmd/vmp/42009711000001109/');
 const duplicate={...zentiva,name:'Co-codamol 30mg/500mg effervescent tablets',sources:['https://www.medicines.org.uk/emc/medicine/22736']};
 const group={...zentiva,supplier:undefined,product_identifier:undefined};
 const wrongStrength={...zentiva,name:'Co-codamol 8/500 Effervescent Tablets',ingredients:[ingredients[0],{...ingredients[1],strength:'8 mg per tablet'}]};
 const wrongForm={...zentiva,name:'Co-codamol 30/500 Tablets',form:'tablet'};
 const wrongOpioid={...zentiva,ingredients:[ingredients[0],{name:'Dihydrocodeine tartrate',strength:'30 mg per tablet'}]};
 const candidates=[group,zentiva,cipla,accord,solpadol];let calls=0;const asked=[];
 const read=loader(env,{'./openaiClient':{},'./claude-preview':{claudePreviewEnabled:()=>true,claudeResearch:async(instruction,data)=>{
  calls++;
  const prompts=read('app/lib/equivalence-research-prompt.ts');
  assert.equal(instruction,calls===1?prompts.equivalenceDiscoveryInstruction('Italy','United Kingdom',false,undefined):prompts.equivalenceCatalogueInstruction,'stage '+calls); // The catalogue stage may be asked in more than one batch.
  if(calls===1)return {candidates};
  // The catalogue lookup is now asked in batches (approved 8 Dec 2026), so the names are collected
  // across the calls and checked as a set once the search has finished.
  assert.equal(data.country,'United Kingdom');asked.push(...data.query_names);
  assert.deepEqual(data.query_leads.map(p=>p.product_name),candidates.map(p=>p.name));
  // Generic catalogue deliberately returns the independently researched branded
  // alternative too. Supplier-specific rows must still match that supplier.
  return {catalogues:data.query_names.map(query=>({query_name:query,variants_complete:false,products:query==='Co-codamol'?[group,solpadol]:query==='Co-codamol (Zentiva)'?[zentiva,duplicate,wrongStrength,wrongForm,wrongOpioid,cipla]:query==='Co-codamol (Cipla EU Ltd)'?[cipla]:query==='Co-codamol (Accord-UK Ltd)'?[accord]:[solpadol]}))};
 }}});
 const token=read('app/lib/sonnet-research-support.ts').issueOriginSelection(origin,'Co Efferalgan');
 const response=await read('app/lib/sonnet-research-matches.ts').productionStrengthSearch({drugName:'Co Efferalgan',originCountry:'Italy',targetCountry:'United Kingdom',originSelection:token},false,true);
 const body=await response.json();assert.equal(response.status,200);assert.ok(calls>=2,'discovery and at least one catalogue batch');
 assert.deepEqual([...new Set(asked)].sort(),['Co-codamol','Co-codamol (Accord-UK Ltd)','Co-codamol (Cipla EU Ltd)','Co-codamol (Zentiva)','Solpadol (Phoenix Labs Ltd)']);
 assert.equal(body.matches.length,4);
 assert.deepEqual(body.matches.map(p=>p.supplier).sort(),['Accord-UK Ltd','Cipla EU Ltd','Phoenix Labs Ltd','Zentiva']);
 const z=body.matches.find(p=>p.supplier==='Zentiva');assert.equal(z.product_identifier.value,'17780/0046');assert.equal(z.sources.length,2);assert.match(z.medicine_name,/Zentiva/);
 assert.equal(z.medicineIdentity.productName,z.name||'Co-codamol 30/500 Effervescent Tablets');assert.equal(z.medicineIdentity.productIdentifier.value,'17780/0046');assert.equal(z.medicineIdentity.country,'United Kingdom');assert.equal(z.medicineIdentity.ingredients.length,2);assert.equal(z.medicineIdentity.sources.length,2);
 assert.ok(body.matches.some(p=>p.medicine_name.startsWith('Solpadol')));
 for(const reason of ['SUPPLIER_IDENTITY_MISMATCH','STRENGTH_OR_UNIT_TEXT_DIFFERS','FORM_MISMATCH','INGREDIENT_NAMES_MISMATCH'])assert.ok(body.equivalentDebug.decisions.some(d=>d.reasons.includes(reason)),reason);
});

test('a supplier-less row naming the supplier of an identical row is merged; other suppliers are kept',()=>{
 const {deduplicatePresentations}=loader(env)('app/lib/product-presentations.ts');
 const base={...product(),generic:false,sources:['https://example.com/a']};
 const zent={...base,name:'Co-codamol 30/500 Effervescent Tablets (Zentiva (Zentiva Pharma UK Limited))',supplier:'Zentiva Pharma UK Limited'};
 const zentBare={...base,name:'Co-codamol 30/500 Effervescent Tablets (Zentiva)'};
 const cipla={...base,name:'Co-codamol 30mg/500mg effervescent tablets (Cipla EU Ltd)'};
 const rows=deduplicatePresentations([zent,zentBare,cipla],r=>/Cipla/.test(r.name)?'cipla profile':'zentiva profile',()=> 'Co-codamol');
 assert.equal(rows.length,2,'bare Zentiva merged; Cipla (supplier only in name, no row naming it) is kept');
 assert.ok(rows.some(r=>/Cipla/.test(r.name)));
});
test('product deduplication never merges different suppliers or distinct known national identifiers',()=>{
 const {deduplicatePresentations,productIdentifierOf,supplierOf}=loader(env)('app/lib/product-presentations.ts');
 const row={...product(),supplier:'Supplier A',product_identifier:{system:'dm+d AMP',value:'123'}};
 const rows=[row,{...row,product_identifier:{system:'dm+d AMP',value:'456'}},{...row,supplier:'Supplier B'}];
 assert.equal(deduplicatePresentations(rows,()=> 'same clinical profile',()=> 'Example').length,3);
 assert.equal(productIdentifierOf({product_identifier:{system:'dm+d',value:'<invalid>'}}),undefined);assert.equal(supplierOf({supplier:'bad\nmetadata'}),undefined);
 assert.equal(productIdentifierOf({product_identifier:{system:'dm+d VMP',value:'42009711000001109'}}),undefined);
});

test('registered presentation identity supports reviewed enrichment without broad salt aliases',()=>{
 const {reviewedComparisonProfile:review}=loader(env)('app/lib/reviewed-composition.ts');
 const origin={...coEfferalgan(),sources:[source],product_identifier:{system:'AIC',value:'027989033'}};
 assert.equal(review(origin).ingredients[1].name,'Codeine phosphate hemihydrate');
 const zapain={...origin,name:'Zapain 30mg/500mg Tablets',country:'United Kingdom',product_identifier:undefined,sources:['https://www.medicines.org.uk/emc/product/431/smpc']};
 assert.equal(review(zapain).ingredients[1].name,'Codeine phosphate hemihydrate');
 for(const p of [
  {...origin,product_identifier:{system:'AIC',value:'wrong'}},
  {...origin,country:'United Kingdom'}, {...origin,form:'tablet'}, {...origin,sources:[]},
  {...zapain,name:'Another brand'}, {...zapain,country:'Ireland'}, {...zapain,sources:[source]}, {...zapain,form:'capsule'},
  {...zapain,ingredients:[zapain.ingredients[0],{name:'Codeine phosphate',strength:'8 mg per tablet'}]},
  {...zapain,ingredients:[zapain.ingredients[0],{name:'Codeine phosphate sesquihydrate',strength:'30 mg per tablet'}]},
  {...origin,ingredients:[...origin.ingredients,{name:'Caffeine',strength:'30 mg per tablet'}]},
 ])assert.equal(review(p),p);
 assert.equal(origin.ingredients[1].name,'Codeine phosphate');
});

test('supplier-only generic discovery also researches the neutral generic family in the same call',async()=>{
 const origin={...coEfferalgan(),sources:[source],product_identifier:{system:'AIC',value:'027989033'}};
 const generic={...product(),name:'Co-codamol 30/500 Tablets',country:'United Kingdom',generic:true,supplier:'Zentiva',form:'tablet'};
 const solpadol={...generic,name:'Solpadol 30mg/500mg Tablets',generic:false,supplier:'Phoenix Labs'};
 const zapain={...generic,name:'Zapain 30mg/500mg Tablets',generic:false,supplier:'ADVANZ',form:'film-coated tablet',ingredients:origin.ingredients,sources:['https://www.medicines.org.uk/emc/product/431/smpc']};
 const wrongStrength={...generic,ingredients:[generic.ingredients[0],{name:'Codeine phosphate hemihydrate',strength:'8 mg per tablet'}]};
 const wrongActive={...generic,ingredients:[generic.ingredients[0],{name:'Dihydrocodeine tartrate',strength:'30 mg per tablet'}]};
 let calls=0;
 const read=loader(env,{'./openaiClient':{},'./claude-preview':{claudePreviewEnabled:()=>true,claudeResearch:async(instruction,data)=>{
  if(++calls===1){assert.doesNotMatch(instruction,/For each generic-name query, explicitly search/);return {candidates:[generic]};}
  assert.match(instruction,/supported branded and supplier presentations/);
  assert.match(instruction,/Report source facts even when they contradict a lead/);
  assert.match(instruction,/fill a quota, claim exhaustive coverage/);
  assert.doesNotMatch(instruction,/Solpadol|Zapain|Co-Efferalgan/);
  assert.deepEqual(data.query_names,['Co-codamol (Zentiva)','Co-codamol']);
  return {catalogues:[{query_name:'Co-codamol (Zentiva)',variants_complete:false,products:[generic]},{query_name:'Co-codamol',variants_complete:false,products:[generic,solpadol,zapain,wrongStrength,wrongActive,{...generic,form:'effervescent tablet'},{...generic,form:'capsule'}]}]};
 }}});
 const token=read('app/lib/sonnet-research-support.ts').issueOriginSelection(origin,'Co Efferalgan');
 const response=await read('app/lib/sonnet-research-matches.ts').productionStrengthSearch({drugName:'Co Efferalgan',originCountry:'Italy',targetCountry:'United Kingdom',originSelection:token},false,true);
 const body=await response.json();assert.equal(response.status,200);assert.equal(calls,2);assert.equal(body.matches.length,3);
 for(const name of ['Co-codamol','Solpadol','Zapain'])assert.ok(body.matches.some(p=>p.medicine_name.startsWith(name)),name);
 for(const reason of ['STRENGTH_OR_UNIT_TEXT_DIFFERS','FORM_MISMATCH','INGREDIENT_NAMES_MISMATCH'])assert.ok(body.equivalentDebug.decisions.some(d=>d.reasons.includes(reason)),reason);
});

test('generic-to-brand expansion is absent from origin identification',async()=>{
 let calls=0;
 const read=loader(env,{'./openaiClient':{},'./claude-preview':{claudePreviewEnabled:()=>true,claudeResearch:async(instruction,data)=>{
  calls++;
  const prompts=read('app/lib/equivalence-research-prompt.ts');
  assert.equal(instruction,prompts.originIdentificationInstruction);
  assert.notEqual(instruction,prompts.equivalenceDiscoveryInstruction('Italy','United Kingdom',false,undefined));
  assert.equal(data.drugName,'Example');return {variants_complete:true,products:[product()]};
 }}});
 const response=await read('app/lib/sonnet-research-matches.ts').productionStrengthSearch({drugName:'Example',originCountry:'Italy',targetCountry:'United Kingdom'},true);
 const body=await response.json();assert.equal(response.status,200);assert.equal(calls,1);assert.equal(body.variants.length,1);
});

test('selected formulation and discovered product leads survive handoff without trusting their compositions',async()=>{
 const origin={...product(),name:'Origin 500 mg + 30 mg film-coated tablets',form:'film-coated tablet',private_extra:'secret-origin-field'};
 const make=name=>({...product(),name,country:'United Kingdom',form:'film-coated tablet',private_extra:'secret-candidate-field'});
 const generic={...make('Generic 30/500 tablets'),generic:true,supplier:'Supplier A'};
 const brand=make('Brand B 30/500 film-coated tablets');
 const falseLead=make('Brand C 30/500 film-coated tablets');
 const changedLabel={...falseLead,ingredients:[falseLead.ingredients[0],{...falseLead.ingredients[1],strength:'8 mg'}]};
 let calls=0;
 const read=loader(env,{'./openaiClient':{},'./claude-preview':{claudePreviewEnabled:()=>true,claudeResearch:async(instruction,data)=>{
  calls++;
  if(calls===1){
   assert.equal(data.source_product.name,origin.name);assert.equal(data.source_country,'Italy');assert.equal(data.target_country,'United Kingdom');
   assert.equal(data.source_product.form,'film-coated tablet');assert.equal(data.source_product.route,'oral');assert.equal(data.source_product.release,'immediate-release');
   assert.doesNotMatch(JSON.stringify(data),/secret-origin-field|selection_token/);
   return {candidates:[generic,brand,falseLead]};
  }
  assert.ok(data.query_names.length<=3,'catalogue lookups run in small concurrent groups');
  assert.match(instruction,/Leads are unverified names and URLs/);
  assert.deepEqual(data.query_leads.map(p=>p.product_name),[generic.name,brand.name,falseLead.name]);
  assert.deepEqual(data.query_leads[0].sources,[source]);
  assert.doesNotMatch(JSON.stringify(data),/secret-candidate-field|secret-origin-field|selection_token|"ingredients"/);
  return {catalogues:data.query_names.map(query=>({query_name:query,variants_complete:false,products:query.startsWith('Generic')?[generic]:query==='Brand B'?[brand]:[changedLabel]}))};
 }}});
 const token=read('app/lib/sonnet-research-support.ts').issueOriginSelection(origin,'Origin');
 const response=await read('app/lib/sonnet-research-matches.ts').productionStrengthSearch({drugName:'Origin',originCountry:'Italy',targetCountry:'United Kingdom',originSelection:token},false,true);
 const body=await response.json();assert.equal(response.status,200);assert.ok(calls>=2);
 assert.equal(body.matches.length,2);assert.ok(body.matches.some(p=>p.medicine_name.startsWith('Brand B')));
 assert.ok(!body.matches.some(p=>p.medicine_name.startsWith('Brand C')),'a plausible lead cannot override independently returned label facts');
 assert.ok(body.equivalentDebug.decisions.some(d=>d.reasons.includes('STRENGTH_OR_UNIT_TEXT_DIFFERS')));
});

test('even one origin variant needs confirmation before the same selected-product equivalent query',async()=>{
 const origin={...product(),name:'Origin 500 mg + 30 mg film-coated tablets',form:'film-coated tablet'};
 const candidate={...origin,name:'Destination 30/500 tablets',country:'United Kingdom'};
 async function run(selected){
  let requests=0,query;
  const read=loader(env,{'./openaiClient':{},'./claude-preview':{claudePreviewEnabled:()=>true,claudeResearch:async(instruction,data)=>{
   requests++;
   // Each stage is recognised by the instruction the module exports, not by a phrase that
   // an approved rewording can remove.
   const prompts=read('app/lib/equivalence-research-prompt.ts');
   if(instruction===prompts.originIdentificationInstruction)return {variants_complete:true,products:[origin]};
   if(instruction===prompts.equivalenceDiscoveryInstruction('Italy','United Kingdom',false,undefined)){query=data;return {candidates:[candidate]};}
   assert.equal(instruction,prompts.equivalenceCatalogueInstruction);
   return {catalogues:[{query_name:'Destination',variants_complete:true,products:[candidate]}]};
  }}});
  const token=selected?read('app/lib/sonnet-research-support.ts').issueOriginSelection(origin,'Origin'):undefined;
  let response=await read('app/lib/sonnet-research-matches.ts').productionStrengthSearch({drugName:'Origin',originCountry:'Italy',targetCountry:'United Kingdom',originSelection:token});
  if(!selected){const choice=await response.json();assert.equal(response.status,409);assert.equal(requests,1);response=await read('app/lib/sonnet-research-matches.ts').productionStrengthSearch({drugName:'Origin',originCountry:'Italy',targetCountry:'United Kingdom',originSelection:choice.variants[0].token});}
  const body=await response.json();assert.equal(response.status,200);assert.equal(body.matches.length,1);
  assert.equal(requests,selected?2:3);return query;
 }
 // A pre-selected origin keeps its labelled name. One picked from the chooser is represented by its
 // composition, because a non-brand query offers one option per composition, form and route profile.
 // Everything else about the search must be identical, including the labelled form and the release
 // (owner-approved 8 Dec 2026, claude/medicea-release-handling-findings-2026-12-08.md).
 const chosen=await run(false),preselected=await run(true);
 const withoutName=(q)=>JSON.stringify({...q,source_product:{...q.source_product,name:null}});
 assert.equal(withoutName(chosen),withoutName(preselected));
 assert.equal(preselected.source_product.name,'Origin 500 mg + 30 mg film-coated tablets');
 assert.equal(chosen.source_product.name,'Paracetamol + Codeine phosphate hemihydrate');
 assert.equal(chosen.source_product.form,'film-coated tablet');
 assert.equal(chosen.source_product.release,'immediate-release');
});


test('full document results support research without accepting failed or empty fetches',()=>{
 const research=loader(env)('app/lib/claude-preview.ts').readClaudeResearch;
 const doc={type:'web_fetch_tool_result',content:{type:'web_fetch_result',url:source,content:{type:'document',source:{type:'text',data:'Product-specific full composition and pharmaceutical information.'}}}};
 const answer={type:'text',text:JSON.stringify({products:[product()]})};
 assert.equal(research({stop_reason:'end_turn',content:[{type:'text',text:'Opening the full product document'},doc,answer]}).products.length,1);
 for(const content of [{type:'web_fetch_tool_result_error',url:source,error_code:'url_not_accessible'},{...doc.content,content:{type:'document',source:{type:'text',data:' '}}}]){
  assert.throws(()=>research({stop_reason:'end_turn',content:[{type:'web_fetch_tool_result',content},answer]}),/CLAUDE_NO_RESEARCH/);
 }
 assert.throws(()=>research({stop_reason:'end_turn',content:[doc,{type:'text',text:JSON.stringify({products:[{...product(),sources:['https://invented.example/product']}]})}]}),/CLAUDE_UNSUPPORTED_PRODUCT/);
 const pdf={...doc,content:{...doc.content,content:{type:'document',source:{type:'base64',media_type:'application/pdf',data:'JVBERi0x'}}}};
 assert.equal(research({stop_reason:'end_turn',content:[pdf,answer]}).products.length,1);
});

test('document fetch is bounded and restricted to approved standalone medicine research and human leaflets',async()=>{
 const requests=[];
 const read=loader(env,{},async(url,init)=>{const request=JSON.parse(init.body);requests.push(request);return Response.json({stop_reason:'end_turn',content:[{type:'web_fetch_tool_result',content:{type:'web_fetch_result',url:source,content:{type:'document',source:{type:'text',data:'Public product information'}}}},{type:'text',text:JSON.stringify(sysText(request).includes('leaflet_text')?{leaflet_text:'Summary: Example'}:{products:[product()]})}]});});
 const transport=read('app/lib/claude-preview.ts');
 await transport.claudeResearch('Approved international product identification','Public product',Date.now()+5000,{standaloneInstruction:true});
 await transport.claudeResearch('Legacy research','Public product',Date.now()+5000);
 await transport.claudeCompletion('https://api.openai.com/v1/chat/completions',{body:JSON.stringify({messages:[{role:'system',content:'Create human medicine leaflet_text JSON'},{role:'user',content:'Public medicine'}]})});
 await transport.claudeMessage('Other route',[{role:'user',content:'Public fixture'}],true,Date.now()+5000);
 assert.deepEqual(requests.map(r=>r.tools.some(t=>t.name==='web_fetch')),[true,false,true,false]);
 for(const r of [requests[0],requests[2]]){const tool=r.tools.find(t=>t.name==='web_fetch');assert.equal(tool.max_uses,4);assert.equal(tool.max_content_tokens,24000);assert.equal(r.model,'claude-sonnet-5-5');assert.equal(r.output_config.effort,'medium');}
});

test('same company written with a shorter supplier name is merged into the fuller row',()=>{
 const {deduplicatePresentations}=loader(env)('app/lib/product-presentations.ts');
 const base={...product(),generic:false,sources:['https://example.com/a']};
 const full={...base,name:'Co-codamol 30/500 Effervescent Tablets (Zentiva Pharma UK Limited)',supplier:'Zentiva Pharma UK Limited'};
 const short={...base,name:'Co-codamol 30/500 Effervescent Tablets (Zentiva)',supplier:'Zentiva'};
 const other={...base,name:'Co-codamol 30/500 Effervescent Tablets (Cipla EU Ltd)',supplier:'Cipla EU Ltd'};
 const rows=deduplicatePresentations([full,short,other],()=> 'same profile',()=> 'Co-codamol');
 assert.equal(rows.length,2);
 assert.ok(rows.some(r=>r.supplier==='Zentiva Pharma UK Limited')&&!rows.some(r=>r.supplier==='Zentiva'));
});
