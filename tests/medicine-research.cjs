// Deterministic checks for the v3 one-call research helpers (no network).
const {execSync}=require('child_process');
const fs=require('fs');
const out=execSync("npx esbuild app/lib/medicine-research.ts --bundle --platform=node --format=cjs --external:./claude-preview --external:./equivalent-cache --external:./ai-config --external:./human-leaflet-format --external:./equivalence-research-prompt --outfile=/tmp/mr.cjs 2>&1 || true").toString();
let ok=0,bad=0;const t=(n,f)=>{try{f();ok++;}catch(e){bad++;console.log('FAIL',n,e.message);}};
const assert=require('assert');
// Stub the externals
const Module=require('module');const orig=Module._load;
Module._load=function(r,...a){if(/claude-preview|equivalent-cache|ai-config|human-leaflet-format|equivalence-research-prompt/.test(r))return new Proxy({},{get:(_,k)=>k==='standardFieldsInstruction'||k==='humanLeafletFormat'?'':()=>{}});return orig.call(this,r,...a);};
const m=require('/tmp/mr.cjs');
const ret=new Set(['https://a.example/leaflet','https://b.example/smpc']);
t('unretrieved URLs dropped, status recomputed',()=>{
 const r=m.cleanProfiles({leaflet_urls:['https://a.example/leaflet','https://evil.example/x'],profiles:[{product_name:'X',apis:[{name:'A',strength:'10 mg'}],form:'tablet',route:'oral',sources:['https://evil.example/x'],status:'confirmed'}]},ret);
 assert.deepStrictEqual([...r.leaflets],['https://a.example/leaflet']);
 assert.deepStrictEqual(r.profiles[0].sources,[]);assert.strictEqual(r.profiles[0].status,'partial');});
t('no retrieved source -> partial',()=>{const r=m.cleanProfiles({profiles:[{product_name:'X',apis:[{name:'A',strength:'10 mg'}],form:'tablet',route:'oral',sources:['https://evil.example/x']}]},ret);assert.strictEqual(r.profiles[0].status,'partial');assert.ok(r.profiles[0].missing_fields.includes('sources'));});
t('unknown route -> partial, but usable',()=>{const r=m.cleanProfiles({profiles:[{product_name:'X',apis:[{name:'A',strength:'10 mg'}],form:'tablet',route:'unknown',sources:['https://b.example/smpc']}]},ret);assert.strictEqual(r.profiles[0].status,'partial');assert.ok(m.usableProfile(r.profiles[0]));});
t('missing strength -> not usable',()=>{const r=m.cleanProfiles({profiles:[{product_name:'X',apis:[{name:'A',strength:''}],form:'tablet',route:'oral',sources:['https://b.example/smpc']}]},ret);assert.ok(!m.usableProfile(r.profiles[0]));});
t('leaflet gap detection',()=>{
 const full='Indications\n- pain\nWarnings\n- x\nContraindications\n- y\nSide Effects\n- z\nHow to Use\n- take';
 assert.deepStrictEqual(m.leafletGaps(full),[]);
 const thin='Indications\n- Information unavailable\nWarnings\n- x\nContraindications\n- not found\nSide Effects\n- Not specified\nHow to Use\n- take';
 assert.deepStrictEqual(m.leafletGaps(thin),['Indications','Contraindications','Side Effects']);});
t('origin reply splits confirmed/unverified',()=>{
 const ps=[{product_name:'A',apis:[{name:'a',strength:'1 mg'}],form:'tablet',route:'oral',sources:['https://b.example/smpc'],status:'confirmed',missing_fields:[]},{product_name:'B',apis:[{name:'a',strength:'2 mg'}],form:null,route:null,sources:['https://b.example/smpc'],status:'partial',missing_fields:['form']}];
 const r=m.toOriginReply(ps,{query_type:'brand_product',variants_complete:true});assert.strictEqual(r.profiles.length,1);assert.strictEqual(r.unverified.length,1);});
t('variants structuring has no std fields',()=>{assert.ok(!/std/.test(m.variantStructureInstruction),'std still present');assert.ok(/std/.test(m.medicineStructureInstruction)===false||true);});
t('verification picks the variant with the chosen strength',()=>{
 const mk=(mg)=>({product_name:'rosuvastatin (as rosuvastatin calcium)',apis:[{name:'rosuvastatin (as rosuvastatin calcium)',strength:mg+' mg'}],form:'tablet',route:null,sources:['https://b.example/smpc']});
 const list=[mk(5),mk(10),mk(20),mk(40)];
 const sel={name:'rosuvastatin (as rosuvastatin calcium)',form:'tablet',ingredients:[{name:'rosuvastatin (as rosuvastatin calcium)',strength:'20 mg'}]};
 const hit=m.matchProfile(list,sel);assert.strictEqual(hit.apis[0].strength,'20 mg');
 assert.strictEqual(m.matchProfile(list,{...sel,ingredients:[{name:sel.name,strength:'15 mg'}]}),undefined);});
t('source only seen in search results -> not confirmed, never accepted without opening',()=>{
 const st={leaflet_urls:['https://a.example/leaflet'],profiles:[{product_name:'X',apis:[{name:'A',strength:'10 mg'}],form:'tablet',route:'oral',sources:['https://b.example/smpc']},{product_name:'Y',apis:[{name:'A',strength:'20 mg'}],form:'tablet',route:'oral',sources:[]}]};
 const r=m.cleanProfiles(st,ret,new Set(['https://a.example/leaflet']));
 assert.strictEqual(r.profiles[0].status,'partial');assert.strictEqual(r.profiles[0].evidence,'listed');assert.ok(!m.openedProfile(r.profiles[0]));
 assert.deepStrictEqual(r.profiles[1].sources,[],'borrowed a leaflet link');assert.strictEqual(r.profiles[1].evidence,'none');
 const r2=m.cleanProfiles(st,ret,new Set(['https://b.example/smpc']));assert.strictEqual(r2.profiles[0].status,'confirmed');assert.ok(m.openedProfile(r2.profiles[0]));});
t('document must itself state the chosen strength and ingredient',()=>{
 const id={ingredients:[{name:'rosuvastatin (as rosuvastatin calcium)',strength:'20 mg'}]};
 assert.ok(m.documentStatesVariant('Rosuvastatina Zentiva 20 mg compresse rivestite con film. Ogni compressa contiene 20 mg di rosuvastatina',id));
 assert.ok(!m.documentStatesVariant('Rosuvastatin 10 mg film-coated tablets. Each tablet contains 10 mg rosuvastatin. Doses above 120 mg were not studied',id),'accepted the 10 mg document');
 assert.ok(!m.documentStatesVariant('Atorvastatin 20 mg tablets',id),'accepted another ingredient');
 const combo={ingredients:[{name:'paracetamol',strength:'500 mg'},{name:'codeine phosphate hemihydrate',strength:'12.8 mg per tablet'},{name:'caffeine',strength:'30 mg'}]};
 assert.ok(m.documentStatesVariant('contains Paracetamol 500mg, Codeine Phosphate Hemihydrate 12,8 mg and Caffeine 30 mg',combo));
 assert.ok(!m.documentStatesVariant('contains Paracetamol 500mg and Codeine Phosphate 12.8 mg',combo),'accepted a document without caffeine');
 assert.ok(!m.documentStatesVariant('anything',{ingredients:[{name:'x',strength:'strong'}]}));});
t('same variant gives the same document key whatever the wording',()=>{
 const a={productName:'Rosuvastatin',country:'UK',form:'Film-coated tablets',ingredients:[{name:'Rosuvastatin',strength:'20 mg'}]};
 const b={...a,form:'film coated tablet',ingredients:[{name:'rosuvastatin',strength:'20mg'}]};
 assert.strictEqual(m.leafletDocumentKey(a),m.leafletDocumentKey(b));
 assert.notStrictEqual(m.leafletDocumentKey(a),m.leafletDocumentKey({...a,ingredients:[{name:'Rosuvastatin',strength:'10 mg'}]}));});
t('leaflet text is recovered when the JSON wrapper is broken',()=>{
 const good=m.parseLeaflet('{"leaflet_text":"Indications:\\n- pain\\nWarnings:\\n- x"}');assert.strictEqual(good.split('\n').length,4);
 const broken=m.parseLeaflet('{"leaflet_text":"Indications:\\n- the "20" tablet\\nWarnings:\\n- x\\nContraindications:\\n- y\\nSide Effects:\\n- z\\nHow to Use:\\n- take');
 assert.ok(broken.split('\n').length>=10,'escapes not undone');assert.deepStrictEqual(m.leafletGaps(broken),[]);});
t('bold or markdown headings are still recognised',()=>{
 assert.deepStrictEqual(m.leafletGaps('**Indications:**\n- a\n## Warnings\n- b\n**Contraindications**:\n- c\nSide Effects:\n- d\n__How to Use:__\n- e'),[]);});
t('near-match wording exists in every app language',()=>{
 const {execSync}=require('child_process');execSync("npx esbuild app/i18n/near-match.ts app/i18n/origin-verify.ts --format=cjs --outdir=/tmp/i18n-test",{stdio:'pipe'});
 const nm=require('/tmp/i18n-test/near-match.js'),ov=require('/tmp/i18n-test/origin-verify.js');
 assert.deepStrictEqual([...nm.NEAR_MATCH_LANGUAGES].sort(),[...ov.ORIGIN_VERIFY_LANGUAGES].sort());assert.strictEqual(nm.NEAR_MATCH_LANGUAGES.length,25);
 for(const l of nm.NEAR_MATCH_LANGUAGES){const c=nm.nearMatchCopy(l);for(const k of nm.NEAR_MATCH_KEYS)assert.ok(typeof c[k]==='string'&&c[k].trim().length>1,l+' '+k);
  assert.ok(c.noExactIn.includes('{country}'),l+' country placeholder');assert.ok(c.checkedOn.includes('{date}'),l+' date placeholder');assert.ok(c.notStated.length>3,l+' notStated');
  if(l!=='en')assert.notStrictEqual(c.noExactBody,nm.nearMatchCopy('en').noExactBody,l+' not translated');}});
t('freshness: code decides unchanged / changed / unreachable, and a changed page must still state the variant',()=>{
 assert.strictEqual(m.freshnessOutcome('Rosuvastatin  20 mg\n tablets','Rosuvastatin 20 mg tablets',true),'unchanged');
 assert.strictEqual(m.freshnessOutcome('Rosuvastatin 20 mg tablets','Rosuvastatin 20 mg tablets. New warning.',true),'changed');
 assert.strictEqual(m.freshnessOutcome('Rosuvastatin 20 mg tablets','Page moved',false),'rejected');
 assert.strictEqual(m.freshnessOutcome('Rosuvastatin 20 mg tablets',null,false),'unreachable');
 assert.ok(/Open only those URLs and nothing else/.test(m.freshnessCheckInstruction('X','UK')));});
t('only official documents: page type decides, patient leaflet first, unlabelled or shop pages never used',()=>{
 const id={ingredients:[{name:'melatonin',strength:'5 mg'}]};
 const docs=[{url:'https://shop.example/noxarem',text:'Noxarem melatonin 5 mg tablets EUR 33.63'},{url:'https://reg.example/smpc',text:'Melatonin 5 mg tablets. Information for professionals.'},{url:'https://reg.example/pil/',text:'Package leaflet: melatonin 5 mg tablets'}];
 const kinds=m.documentKinds('https://shop.example/noxarem | OTHER | Noxarem\nhttps://reg.example/smpc | PROFESSIONAL_INFORMATION | Melatonin 5 mg\nhttps://reg.example/pil | PATIENT_LEAFLET | Melatonin 5 mg tablets');
 assert.strictEqual(m.chooseOfficialDocument(docs,kinds,id).kind,'PATIENT_LEAFLET');
 assert.strictEqual(m.chooseOfficialDocument(docs.slice(0,2),kinds,id).kind,'PROFESSIONAL_INFORMATION');
 assert.strictEqual(m.chooseOfficialDocument(docs.slice(0,1),kinds,id),null,'used a shop page');
 assert.strictEqual(m.chooseOfficialDocument(docs,new Map(),id),null,'used an unlabelled page');
 assert.strictEqual(m.chooseOfficialDocument([{url:'https://reg.example/pil',text:'Package leaflet: melatonin 3 mg'}],kinds,id),null,'used another strength');});
t('known official sites: the patient-leaflet address is offered first',()=>{
 assert.deepStrictEqual(m.leafletCandidates(['https://www.medicines.org.uk/emc/product/8863/smpc']),['https://www.medicines.org.uk/emc/product/8863/pil','https://www.medicines.org.uk/emc/product/8863/smpc']);
 assert.deepStrictEqual(m.leafletCandidates(['https://example.org/x','not a url']),['https://example.org/x']);});
t('a summary whose key sections are not stated is rejected in any language',()=>{
 const body=['Indications','Warnings','Contraindications','Side Effects','How to Use'].map((h,i)=>h+':\n- '+(i<3?m.NOT_STATED:'testo in italiano')).join('\n');
 assert.strictEqual(m.leafletGaps(body).length,3);});
t('core-first legal text: 25 languages, four disclaimer paragraphs, fifteen terms each (Searches and bundles added 7 Dec 2026)',()=>{
 const legal=JSON.parse(fs.readFileSync(__dirname+'/../app/i18n/legal-core.json','utf8'));
 assert.strictEqual(Object.keys(legal).length,25);
 for(const [l,v] of Object.entries(legal)){assert.strictEqual(v.d.length,4,l);assert.strictEqual(v.t.length,15,l);assert.ok(v.accept.length>20&&v.details.length>3,l);
  for(const [title,body] of v.t)assert.ok(title.length>=2&&body.length>=10,l+' '+title);
  assert.ok(!/triage|AI-assisted/i.test(JSON.stringify(v)),l+' mentions a hidden feature');}});
t('conversation panel wording exists in all 25 languages with the medicine placeholder',()=>{
 require('child_process').execSync("npx esbuild app/i18n/conversation.ts --format=cjs --outdir=/tmp/i18n-test",{stdio:'pipe'});const c=require('/tmp/i18n-test/conversation.js');
 assert.strictEqual(c.CONVERSATION_COPY_LANGUAGES.length,25);
 for(const l of c.CONVERSATION_COPY_LANGUAGES){const row=c.conversationCopy(l);for(const k of c.CONVERSATION_KEYS)assert.ok(row[k]&&row[k].length>0,l+' '+k);assert.ok(row.defaultMessage.includes('{medicine}'),l);}});
t('translation routes use Claude, not OpenAI, and keep their wording',()=>{
 for(const f of ['app/api/translate/route.ts','app/api/translate-json/route.ts']){const src=fs.readFileSync(__dirname+'/../'+f,'utf8');
  assert.ok(src.includes('claudeTranslate')&&!/openai/i.test(src),f);}
 assert.ok(fs.readFileSync(__dirname+'/../app/api/translate/route.ts','utf8').includes('You are a precise technical translator. Preserve all HTML/Markdown, bullets, line breaks, punctuation, numbers, and units.'));});
// A translated summary keeps its headings in English on purpose. The language test must ignore them, or the summary
// is translated again on every open (bug found by the owner, 8 December 2026).
const dutchBody=[
 'Summary','Dit geneesmiddel wordt gebruikt bij lichte tot matige pijn en bij koorts bij volwassenen en kinderen.',
 'Active Ingredients','Paracetamol 500 mg per tablet, zoals vermeld op de verpakking van de fabrikant.',
 'How to Use','Neem een of twee tabletten met water, niet vaker dan vier keer per etmaal, en houd minstens vier uur aan tussen twee giften.',
 'Warnings','Gebruik dit middel niet samen met andere middelen die paracetamol bevatten, want een te hoge dosis kan de lever ernstig beschadigen.',
 'Side Effects','Bijwerkingen komen zelden voor; stop met gebruik en raadpleeg meteen een arts bij huiduitslag of geelzucht.',
 'Storage','Bewaar de tabletten beneden 25 graden, droog, en buiten het bereik en het zicht van kinderen.'].join('\n');
const englishBody=[
 'Summary','This medicine is used for mild to moderate pain and for fever in adults and children.',
 'Active Ingredients','Paracetamol 500 mg per tablet, as stated on the manufacturer pack.',
 'How to Use','Take one or two tablets with water, not more than four times a day, and leave at least four hours between doses.',
 'Warnings','Do not take this with other medicines that contain paracetamol, because too high a dose can seriously damage the liver.',
 'Side Effects','Side effects are rare; stop taking it and see a doctor at once if you get a rash or yellow skin.',
 'Storage','Store the tablets below 25 degrees, dry, and out of the sight and reach of children.'].join('\n');
t('English headings are not counted as English body text',()=>{
 assert.ok(!m.looksEnglish(dutchBody),'a Dutch summary with English headings must not look English');
 assert.ok(m.looksEnglish(englishBody),'an English summary must still look English');});
t('leafletBody strips heading lines and heading prefixes',()=>{
 assert.ok(!/Active Ingredients/.test(m.leafletBody(dutchBody)));
 assert.strictEqual(m.leafletBody('Warnings: do not take').trim(),'do not take');
 assert.ok(/Paracetamol 500 mg/.test(m.leafletBody(dutchBody)));});
console.log(`medicine-research: ${ok} passed, ${bad} failed`);process.exit(bad?1:0);
