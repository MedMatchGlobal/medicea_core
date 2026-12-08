// Bundle prices live in the billing database (owner approved, 8 December 2026) so a euro or dollar price can
// change without a deployment. The amounts in lib/membership/config.ts remain the fallback: a database that
// cannot be read, or that holds anything unusable, must never leave a customer without a price.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path'),ts=require('typescript');
function load(file,overrides={},cache={}){if(cache[file])return cache[file];const module={exports:{}};
 const code=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 vm.runInNewContext(code,{module,exports:module.exports,process:{env:{}},fetch:()=>{throw Error('no network');},URLSearchParams,URL,Buffer,Date,Error,Number,JSON,Object,console,
  require:n=>overrides[n]||(n.startsWith('.')?load(path.join(path.dirname(file),n+'.ts'),overrides,cache):require(n))});
 return cache[file]=module.exports;}
const CODE={GBP:{bundle10:250,bundle50:1125,bundle100:2000},USD:{bundle10:369,bundle50:1639,bundle100:2899},EUR:{bundle10:329,bundle50:1449,bundle100:2579}};
// The exact shape medicea_billing.bundle_prices() returns, confirmed against medicea-billing-test on 8 Dec 2026.
const DATABASE={EUR:{bundle10:300,bundle50:1400,bundle100:2500},GBP:{bundle10:250,bundle50:1125,bundle100:2000},USD:{bundle10:350,bundle50:1600,bundle100:2800}};
const withPrices=(prices,fail)=>load('lib/membership/bundle-prices.ts',{'./store':{billingDb:()=>({$queryRaw:async()=>{if(fail)throw Error('billing database unreachable');return [{prices}];}})}},{});

test('prices come from the billing database when it answers',async()=>{
 const m=withPrices(DATABASE);
 assert.deepEqual(JSON.parse(JSON.stringify(await m.bundleAmounts())),DATABASE);
 assert.equal(await m.currentBundleAmount('bundle50','EUR'),1400);
 assert.equal(await m.currentBundleAmount('bundle10'),250,'GBP is the default currency');
});

test('a price read is kept briefly and can be deliberately forgotten',async()=>{
 let reads=0;
 const m=load('lib/membership/bundle-prices.ts',{'./store':{billingDb:()=>({$queryRaw:async()=>{reads++;return [{prices:DATABASE}];}})}},{});
 await m.bundleAmounts();await m.bundleAmounts();await m.currentBundleAmount('bundle100','USD');
 assert.equal(reads,1,'the account page and the checkout route share one read');
 m.forgetBundleAmounts();await m.bundleAmounts();
 assert.equal(reads,2,'a deliberate refresh reads again');
});

test('the amounts in the code are used when the database cannot be read',async()=>{
 const m=withPrices(null,true);
 assert.deepEqual(JSON.parse(JSON.stringify(await m.bundleAmounts())),CODE);
 assert.equal(await m.currentBundleAmount('bundle100','USD'),2899);
});

test('anything that is not a complete set of real prices falls back rather than being charged',async()=>{
 const broken=[
  null,{},'not an object',
  {GBP:DATABASE.GBP,USD:DATABASE.USD},                                   // a currency missing
  {...DATABASE,EUR:{bundle10:300,bundle50:1400}},                        // a bundle missing
  {...DATABASE,EUR:{...DATABASE.EUR,bundle10:0}},                        // free
  {...DATABASE,EUR:{...DATABASE.EUR,bundle10:-100}},                     // negative
  {...DATABASE,EUR:{...DATABASE.EUR,bundle10:3.5}},                      // not whole minor units
  {...DATABASE,EUR:{...DATABASE.EUR,bundle10:'300'}},                    // text
  {...DATABASE,EUR:null},
 ];
 for(const prices of broken){
  const m=withPrices(prices);
  assert.deepEqual(JSON.parse(JSON.stringify(await m.bundleAmounts())),CODE,'fell through for '+JSON.stringify(prices));
 }
});

test('a Stripe price is only accepted for the amount the database holds',()=>{
 const stripe=load('lib/membership/stripe.ts',{},{});
 const price=(unit_amount)=>({livemode:false,active:true,currency:'eur',unit_amount,recurring:null,lookup_key:'medicea_bundle50_eur'});
 assert.equal(stripe.bundlePriceMatches('bundle50',price(1400),'EUR',1400),true);
 assert.equal(stripe.bundlePriceMatches('bundle50',price(1449),'EUR',1400),false,'the old amount is refused once the price has changed');
 assert.equal(stripe.bundlePriceMatches('bundle50',price(1449),'EUR'),true,'without a database amount the code amount still applies');
 assert.equal(stripe.bundlePriceMatches('bundle50',{...price(1400),livemode:true},'EUR',1400),false,'live prices are never accepted here');
});
