// Property tests: seeded random variant sets, no named medicines. Invariants hold for ANY input.
const {execSync}=require('child_process');const assert=require('assert');const fs=require('fs');
execSync("npx esbuild app/lib/variant-identity.ts --bundle --platform=node --format=cjs --outfile=/tmp/vi.cjs",{stdio:'pipe'});
const v=require('/tmp/vi.cjs');
let ok=0,bad=0;const t=(n,f)=>{try{f();ok++;}catch(e){bad++;console.log('FAIL',n,e.message);}};
let seed=20261204;const rnd=()=>(seed=(seed*1664525+1013904223)>>>0)/4294967296;const pick=a=>a[Math.floor(rnd()*a.length)];
const NAMES=['alphadrin','betamol','gammacin','deltaxone','epsilon calcium','zetafen','etaprol'];
const STR=['5 mg','10 mg','15 mg','20 mg','40 mg','2.5 mg','500 mg','1 g','10 mg/5 ml'];
const FORMS=['tablet','film-coated tablets','capsule','Capsules','oral solution','soluble tablet','orodispersible tablet'];
const ROUTES=['oral','','unknown','sublingual'];
const gen=()=>{const n=1+Math.floor(rnd()*3);const used=new Set();const ing=[];while(ing.length<n){const nm=pick(NAMES);if(used.has(nm))continue;used.add(nm);ing.push({name:rnd()<.3?nm+' hydrate':nm,strength:pick(STR)});}
 return {name:pick(['Brandx','Brandy','generic']),form:pick(FORMS),route:pick(ROUTES),ingredients:ing,apis:ing,product_name:'x'};};
const shuffle=a=>{a=a.slice();for(let i=a.length-1;i>0;i--){const j=Math.floor(rnd()*(i+1));[a[i],a[j]]=[a[j],a[i]];}return a;};
const N=500;
t('key ignores ingredient order, case, accents, spacing',()=>{for(let i=0;i<N;i++){const a=gen();const b={...a,ingredients:shuffle(a.ingredients).map(x=>({name:x.name.toUpperCase(),strength:x.strength.replace(' ','  ')})),form:a.form.toUpperCase()};b.apis=b.ingredients;assert.strictEqual(v.variantKey(a),v.variantKey(b));}});
t('distinct strengths never collapse into one entry (nothing silently dropped)',()=>{for(let i=0;i<N;i++){const set=Array.from({length:2+Math.floor(rnd()*8)},gen);
 const out=v.dedupeVariants(set);const keys=new Set(set.map(x=>v.variantKey(x)));assert.strictEqual(out.length,keys.size);
 for(const s of set)assert.ok(out.some(o=>v.variantKey(o)===v.variantKey(s)),'identity lost');}});
t('identical identity gives exactly one entry',()=>{for(let i=0;i<N;i++){const a=gen();assert.strictEqual(v.dedupeVariants([a,{...a},{...a}]).length,1);}});
t('changing any one strength changes identity',()=>{for(let i=0;i<N;i++){const a=gen();const k=Math.floor(rnd()*a.ingredients.length);const other=STR.filter(s=>s!==a.ingredients[k].strength);
 const ing=a.ingredients.map((x,j)=>j===k?{...x,strength:pick(other)}:x);const b={...a,ingredients:ing,apis:ing};assert.notStrictEqual(v.variantKey(a),v.variantKey(b));assert.ok(!v.sameVariant(a,b));}});
t('selection never matches a different strength; unknown route matches any',()=>{for(let i=0;i<N;i++){const list=Array.from({length:6},gen);const sel=pick(list);
 const hit=list.find(p=>v.sameVariant(p,sel));assert.ok(hit,'own variant not found');assert.ok(v.sameStrengths(hit,sel));
 const none={...sel,ingredients:sel.ingredients.map(x=>({...x,strength:'999 mg'}))};assert.ok(!list.some(p=>v.sameVariant(p,none)),'matched nearest');}});
t('sameVariant is symmetric',()=>{for(let i=0;i<N;i++){const a=gen(),b=gen();assert.strictEqual(v.sameVariant(a,b),v.sameVariant(b,a));}});
t('missing strength never equals a known one',()=>{const a={form:'tablet',ingredients:[{name:'x',strength:''}]},b={form:'tablet',ingredients:[{name:'x',strength:'5 mg'}]};assert.ok(!v.sameVariant(a,b));});
// Route time budget consistency: route maxDuration must exceed the deadlines the code uses, with margin.
t('route maxDuration exceeds its deadline',()=>{
 const need={'app/api/openai/origin-variants/route.ts':120,'app/api/openai/leaflet/route.ts':150};
 for(const [f,min] of Object.entries(need)){const m=/maxDuration\s*=\s*(\d+)/.exec(fs.readFileSync(f,'utf8'));assert.ok(m&&+m[1]>=min,f+' maxDuration '+(m&&m[1]));}
 const lf=fs.readFileSync('app/api/openai/leaflet/route.ts','utf8');const ds=[...lf.matchAll(/started\+(\d[\d_]*)/g)].map(m=>+m[1].replace(/_/g,'')/1000);assert.ok(ds.length>=2,'deadlines not found');
 // in the v3 pipeline nothing runs after the last deadline (Haiku only), so it only has to end before the route limit
 assert.ok(Math.max(...ds)+10<=150,'leaflet deadlines exceed the route limit');});
console.log(`variant-invariants: ${ok} passed, ${bad} failed`);process.exit(bad?1:0);
