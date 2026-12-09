// medicéa Atlas wording: every language has every label with the same {placeholders} as the English;
// every fixed Atlas phrase is translated with its placeholders; unknown Atlas wording stays in English, unchanged.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),ts=require('typescript');
const labels=require('../app/i18n/atlas-labels.json'),reasons=require('../app/i18n/atlas-reasons.json');
const terms={...require('../app/i18n/atlas-terms-1.json'),...require('../app/i18n/atlas-terms-2.json'),...require('../app/i18n/atlas-terms-3.json'),...require('../app/i18n/atlas-terms-4.json')};
function load(){const module={exports:{}};const code=ts.transpileModule(fs.readFileSync('app/i18n/atlas.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText;
 vm.runInNewContext(code,{module,exports:module.exports,Intl,require:n=>n==='./atlas-leaflet-ui.json'?require('../app/i18n/atlas-leaflet-ui.json'):n==='./atlas-labels.json'?labels:n==='./atlas-reasons.json'?reasons:n.startsWith('./atlas-terms-')?require('../app/i18n/'+n.slice(2)):require(n)});return module.exports;}
const {atlasCopy,atlasPhrase,atlasForm,atlasRoute,atlasRelease,ATLAS_TERM_COUNT}=load();
const LANGS=['af','ar','cs','da','de','el','en','es','fi','fr','he','hi','hu','it','ja','ko','nl','no','pl','pt','ro','ru','sv','tr','zh'];
const holes=s=>[...s.matchAll(/\{\w+\}/g)].map(m=>m[0]).sort().join(',');
test('25 languages, every label present with the English placeholders',()=>{
 assert.deepEqual(Object.keys(labels).sort(),LANGS);
 for(const l of LANGS)for(const [k,v] of Object.entries(labels.en)){assert.ok(labels[l][k],l+' '+k);assert.equal(holes(labels[l][k]),holes(v),l+' '+k);}
});
test('brand is never translated',()=>{for(const l of LANGS)for(const k of ['fromAtlas','loading','unavailable'])assert.match(labels[l][k],/medicéa® Atlas/,l+' '+k);});
// Owner decision, 9 December 2026: the label names the regulator's category and nothing more.
// "No prescription needed" was removed from all 25 languages because it is medicea's inference laid on
// top of the register's classification, not something the register states. Reporting the regulatory
// category as it stands is the rule; do not add a supply claim to any of these labels.
test('pharmacy-only label states the category only (owner decision 9 Dec 2026)',()=>assert.equal(atlasCopy('en').pharmacy,'Pharmacy only'));
test('no language adds a prescription claim to the pharmacy-only label',()=>{
 const j=require('../app/i18n/atlas-labels.json');
 assert.equal(Object.keys(j).length,25);
 for(const [l,v] of Object.entries(j)){
  const label=v.pharmacy;
  assert.ok(typeof label==='string'&&label.trim().length>3,l+' has no pharmacy label');
  assert.ok(!/[,\u060C\u3001\uFF0C]/.test(label),l+' adds a clause to the pharmacy-only label: '+label);
 }
});
test('fixed Atlas phrases are translated; country codes become names; register words are kept',()=>{
 assert.equal(atlasPhrase('route not stated by the GB source','it'),'via di somministrazione non indicata dalla fonte di Regno Unito');
 assert.equal(atlasPhrase('release wording differs: prolonged and modified','fr'),'la libération est décrite différemment : libération prolongée et libération modifiée');
 assert.equal(atlasPhrase('authorisation not active in the source (Abrogée)','de'),'Zulassung laut Quelle nicht aktiv (Abrogée)');
 for(const l of LANGS.filter(l=>l!=='en'))assert.doesNotMatch(atlasPhrase('pairing of amounts to substances not stated by the IT source',l),/\{|pairing/,l);
});
test('unknown wording and English stay exactly as the Atlas sent them',()=>{
 assert.equal(atlasPhrase('a wording the Atlas adds later','de'),'a wording the Atlas adds later');
 assert.equal(atlasPhrase('route not stated by the GB source','en'),'route not stated by the official source for United Kingdom');
});
test('a missing language falls back to English',()=>assert.equal(atlasCopy('xx').choose,'Choose this product'));
test('form, route and release words: every language has every word; unknown values stay as sent',()=>{
 assert.equal(ATLAS_TERM_COUNT,155);
 for(const l of LANGS.filter(l=>l!=='en')){assert.equal(terms[l].length,155,l);for(const t of terms[l])assert.ok(t&&t.trim(),l);}
 assert.equal(atlasForm('tablet','it'),'compressa');
 assert.equal(atlasForm('oral or injectable solution','fr'),'solution buvable ou injectable');
 assert.equal(atlasRoute('intrathecal','de'),'intrathekal');
 assert.equal(atlasRoute('nail','es'),'uña');
 assert.equal(atlasRelease('prolonged','it'),'rilascio prolungato');
 assert.equal(atlasForm('a form the Atlas adds later','de'),'a form the Atlas adds later');
 assert.equal(atlasForm('tablet','en'),'tablet');
 assert.equal(atlasPhrase('release wording differs: prolonged and modified','it'),'il rilascio è descritto in modo diverso: rilascio prolungato e rilascio modificato');
});
test('the interchangeability caution is the approved sentence, translated everywhere, and shown above every list of same-composition products',()=>{
 const approved='Products with the same composition are not always interchangeable. Ask a pharmacist before you switch.';
 assert.equal(labels.en.interchangeable,approved); // Owner decision, option B, 8 December 2026.
 const seen=new Set();
 for(const lang of LANGS){
  const line=atlasCopy(lang).interchangeable;
  assert.ok(line&&line.trim(),lang+' has no caution');
  if(lang!=='en')assert.notEqual(line,approved,lang+' was never translated');
  assert.ok(!seen.has(line),'two languages share the same caution: '+line);seen.add(line);
  assert.equal(holes(line),'','the caution takes no placeholder in '+lang);
 }
 // Both result lists carry it: the Atlas list and the web-search list, each from this one translated line.
 const atlas=fs.readFileSync('app/components/AtlasSearch.tsx','utf8'),web=fs.readFileSync('app/MedicineWorkspace.tsx','utf8');
 assert.match(atlas,/className="interchangeable-note">\{copy\.interchangeable\}/);
 assert.match(web,/className="interchangeable-note"[^>]*>\{atlasCopy\(lang\)\.interchangeable\}/);
 assert.match(fs.readFileSync('app/riviera.css','utf8'),/\.interchangeable-note\{/);
});
