// The membership system in Production (owner approved, 9 December 2026).
//
// Until that date lib/membership/config.ts tested the NAME of the environment, so accounts, the
// search limit, bundles and checkout could never run in Production whatever was configured. Launching
// needs them there, so the test became a deliberate switch. These checks hold the two halves of that
// bargain: Production stays off unless the switch is set, and Preview behaves exactly as before.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path'),ts=require('typescript');
function load(env){
 const file='lib/membership/config.ts';const module={exports:{}};
 const code=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 vm.runInNewContext(code,{module,exports:module.exports,process:{env},console,Object,JSON,Error,Number,Math,Date,require});
 return module.exports;
}
const PROD=env=>load({VERCEL_ENV:'production',...env});
const PREVIEW=env=>load({VERCEL_ENV:'preview',...env});
const LOCAL=env=>load({NODE_ENV:'development',...env});

test('Production is off unless the switch is exactly true',()=>{
 for(const env of [{},{MEDICEA_MEMBERSHIP_PREVIEW:'true'},{MEDICEA_MEMBERSHIP_LIVE:'false'},{MEDICEA_MEMBERSHIP_LIVE:'TRUE'},
   {MEDICEA_MEMBERSHIP_LIVE:'1'},{MEDICEA_MEMBERSHIP_LIVE:'yes'},{MEDICEA_MEMBERSHIP_LIVE:' true'},{MEDICEA_MEMBERSHIP_LIVE:''},
   {MEDICEA_MEMBERSHIP_LIVE:'true ',MEDICEA_MEMBERSHIP_PREVIEW:'true'}]){
  const m=PROD(env);
  assert.equal(m.membershipPageEnabled(),false,'page on for '+JSON.stringify(env));
  assert.equal(m.membershipPreviewEnabled(),false,'metering on for '+JSON.stringify(env));
  assert.equal(m.membershipAccountEnabled(),false,'accounts on for '+JSON.stringify(env));
 }
});

test('the switch turns the whole membership system on in Production',()=>{
 const m=PROD({MEDICEA_MEMBERSHIP_LIVE:'true'});
 assert.equal(m.membershipPageEnabled(),true);
 assert.equal(m.membershipPreviewEnabled(),true,'the search limit and bundles must be on, not only the page');
 assert.equal(m.membershipAccountEnabled(),true);
 // The preview switch is not needed in Production and must not be able to hold it back.
 assert.equal(PROD({MEDICEA_MEMBERSHIP_LIVE:'true',MEDICEA_MEMBERSHIP_PREVIEW:'false'}).membershipPreviewEnabled(),true);
});

test('live-mode payments are NOT opened by the switch',()=>{
 const m=PROD({MEDICEA_MEMBERSHIP_LIVE:'true',MEDICEA_STRIPE_TAX_PREVIEW:'true'});
 // Tax follows its own setting, as before.
 assert.equal(m.stripeTaxPreviewEnabled(),true);
 assert.equal(PROD({MEDICEA_MEMBERSHIP_LIVE:'true'}).stripeTaxPreviewEnabled(),false);
 // And the Stripe guards elsewhere still refuse live mode outright.
 const stripe=fs.readFileSync('lib/membership/stripe.ts','utf8');
 assert.match(stripe,/livemode===false/,'the live-mode guard must still be in place');
 const confirmations=fs.readFileSync('lib/membership/confirmations.ts','utf8');
 assert.match(confirmations,/livemode!==false/,'the confirmation live-mode guard must still be in place');
});

test('Preview and local development behave exactly as before',()=>{
 assert.equal(PREVIEW({}).membershipPageEnabled(),true);
 assert.equal(PREVIEW({}).membershipPreviewEnabled(),false,'preview still needs its own switch');
 assert.equal(PREVIEW({MEDICEA_MEMBERSHIP_PREVIEW:'true'}).membershipPreviewEnabled(),true);
 assert.equal(PREVIEW({MEDICEA_MEMBERSHIP_PREVIEW:'true'}).membershipAccountEnabled(),true);
 assert.equal(PREVIEW({MEDICEA_ACCOUNT_PREVIEW:'true'}).membershipAccountEnabled(),true);
 assert.equal(LOCAL({}).membershipPageEnabled(),true);
 assert.equal(LOCAL({MEDICEA_MEMBERSHIP_PREVIEW:'true'}).membershipPreviewEnabled(),true);
 // The Production switch does nothing outside Production.
 assert.equal(PREVIEW({MEDICEA_MEMBERSHIP_LIVE:'true'}).membershipPreviewEnabled(),false);
 assert.equal(LOCAL({MEDICEA_MEMBERSHIP_LIVE:'true'}).membershipPreviewEnabled(),false);
});

test('an unknown environment stays off',()=>{
 for(const env of [{VERCEL_ENV:'staging'},{VERCEL_ENV:''},{NODE_ENV:'production'},{VERCEL_ENV:'staging',MEDICEA_MEMBERSHIP_LIVE:'true'}]){
  const m=load(env);
  assert.equal(m.membershipPageEnabled(),false,JSON.stringify(env));
  assert.equal(m.membershipPreviewEnabled(),false,JSON.stringify(env));
 }
});
