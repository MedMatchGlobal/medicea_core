// Search bundles (owner decision 6 Dec 2026): prices as agreed; a completed checkout is accepted only for one paid line
// of the bundle's own test product; anything else is refused. The balance rules themselves are tested in the billing
// database (billing/migrations/20261206180000_search_bundles.sql, scenario run on medicea-billing-test).
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path'),ts=require('typescript');
function load(file,cache={}){if(cache[file])return cache[file];const module={exports:{}};const code=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 vm.runInNewContext(code,{module,exports:module.exports,process:{env:{}},fetch:()=>{throw Error('no network');},URLSearchParams,URL,Buffer,Date,Error,console,require:n=>n.startsWith('.')?load(path.join(path.dirname(file),n+'.ts'),cache):require(n)});return cache[file]=module.exports;}
const config=load('lib/membership/config.ts'),stripe=load('lib/membership/stripe.ts');
test('agreed prices, VAT included (6 Dec 2026, 18:07)',()=>{
 assert.deepEqual(JSON.parse(JSON.stringify(config.BUNDLE_AMOUNTS)),{GBP:{bundle10:250,bundle50:1125,bundle100:2000},USD:{bundle10:369,bundle50:1639,bundle100:2899},EUR:{bundle10:329,bundle50:1449,bundle100:2579}});
 assert.equal(config.SEARCH_BUNDLES.bundle50.searches,50);assert.deepEqual(JSON.parse(JSON.stringify(config.BUNDLE_VALID_MONTHS)),{bundle10:3,bundle50:6,bundle100:12});assert.equal(config.BUNDLE_CARRY_FORWARDS,1);
 assert.equal(stripe.bundleLookupKey('bundle100','EUR'),'medicea_bundle100_eur');
});
const now=Date.UTC(2026,11,6,18),t=Math.floor(now/1000);
const session=(o={})=>({livemode:false,mode:'payment',status:'complete',payment_status:'paid',currency:'eur',amount_total:1449,metadata:{plan:'bundle50',currency:'EUR'},...o});
const items=(o={})=>({has_more:false,data:[{quantity:1,price:{livemode:false,currency:'eur',recurring:null,product:{metadata:{medicea_bundle:'bundle50'}},...o}}]});
test('a paid bundle checkout is accepted',()=>{
 const p=stripe.bundlePurchase(session(),items(),t,now);
 assert.equal(p.searches,50);assert.equal(p.currency,'EUR');assert.equal(p.amountMinor,1449);
});
test('anything else is refused',()=>{
 assert.throws(()=>stripe.bundlePurchase(session({payment_status:'unpaid'}),items(),t,now));
 assert.throws(()=>stripe.bundlePurchase(session({livemode:true}),items(),t,now));
 assert.throws(()=>stripe.bundlePurchase(session(),items({product:{metadata:{medicea_bundle:'bundle100'}}}),t,now));
 assert.throws(()=>stripe.bundlePurchase(session(),items({currency:'gbp'}),t,now));
 assert.throws(()=>stripe.bundlePurchase(session({metadata:{plan:'monthly',currency:'EUR'}}),items(),t,now));
 assert.throws(()=>stripe.bundlePurchase(session(),{has_more:false,data:[{...items().data[0],quantity:2}]},t,now));
 assert.throws(()=>stripe.bundlePurchase(session(),items(),t+3600,now));
});
test('the price must be the current bundle price under its lookup key',()=>{
 const price={livemode:false,active:true,currency:'gbp',unit_amount:250,recurring:null,lookup_key:'medicea_bundle10_gbp'};
 assert.equal(stripe.bundlePriceMatches('bundle10',price,'GBP'),true);
 assert.equal(stripe.bundlePriceMatches('bundle10',{...price,unit_amount:249},'GBP'),false);
 assert.equal(stripe.bundlePriceMatches('bundle10',{...price,lookup_key:'x'},'GBP'),false);
});
