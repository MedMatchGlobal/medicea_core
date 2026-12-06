// medicéa Atlas wording: every language has every label with the same {placeholders} as the English;
// every fixed Atlas phrase is translated with its placeholders; unknown Atlas wording stays in English, unchanged.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),ts=require('typescript');
const labels=require('../app/i18n/atlas-labels.json'),reasons=require('../app/i18n/atlas-reasons.json');
function load(){const module={exports:{}};const code=ts.transpileModule(fs.readFileSync('app/i18n/atlas.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText;
 vm.runInNewContext(code,{module,exports:module.exports,Intl,require:n=>n==='./atlas-labels.json'?labels:n==='./atlas-reasons.json'?reasons:require(n)});return module.exports;}
const {atlasCopy,atlasPhrase}=load();
const LANGS=['af','ar','cs','da','de','el','en','es','fi','fr','he','hi','hu','it','ja','ko','nl','no','pl','pt','ro','ru','sv','tr','zh'];
const holes=s=>[...s.matchAll(/\{\w+\}/g)].map(m=>m[0]).sort().join(',');
test('25 languages, every label present with the English placeholders',()=>{
 assert.deepEqual(Object.keys(labels).sort(),LANGS);
 for(const l of LANGS)for(const [k,v] of Object.entries(labels.en)){assert.ok(labels[l][k],l+' '+k);assert.equal(holes(labels[l][k]),holes(v),l+' '+k);}
});
test('brand is never translated',()=>{for(const l of LANGS)for(const k of ['fromAtlas','loading','unavailable'])assert.match(labels[l][k],/medicéa® Atlas/,l+' '+k);});
test('pharmacy-only label (owner decision 6 Dec 2026)',()=>assert.equal(atlasCopy('en').pharmacy,'Pharmacy-only, no prescription needed'));
test('fixed Atlas phrases are translated; country codes become names; register words are kept',()=>{
 assert.equal(atlasPhrase('route not stated by the GB source','it'),'via di somministrazione non indicata dalla fonte di Regno Unito');
 assert.equal(atlasPhrase('release wording differs: prolonged and modified','fr'),'la libération est décrite différemment : prolonged et modified');
 assert.equal(atlasPhrase('authorisation not active in the source (Abrogée)','de'),'Zulassung laut Quelle nicht aktiv (Abrogée)');
 for(const l of LANGS.filter(l=>l!=='en'))assert.doesNotMatch(atlasPhrase('pairing of amounts to substances not stated by the IT source',l),/\{|pairing/,l);
});
test('unknown wording and English stay exactly as the Atlas sent them',()=>{
 assert.equal(atlasPhrase('a wording the Atlas adds later','de'),'a wording the Atlas adds later');
 assert.equal(atlasPhrase('route not stated by the GB source','en'),'route not stated by the GB source');
});
test('a missing language falls back to English',()=>assert.equal(atlasCopy('xx').choose,'Choose this product'));
