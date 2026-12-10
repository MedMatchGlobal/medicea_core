// The buyer's language reaches Stripe (owner decision, 8 December 2026: the confirmation is written in the
// language the buyer was reading when they agreed). Every other link in that chain is covered by
// tests/purchase-confirmations.cjs; this is the first one — the checkout route itself — which was not.
//
// Why it matters: the three sandbox bundle purchases of 8 December carry no language in their metadata and
// would have fallen back to English. Those purchases were made at 10:32–10:36 UTC and the language was added
// at 14:11 UTC the same day, so they simply predate it. This test is what stops that being a real fault later.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path'),ts=require('typescript');

// The route builds a URLSearchParams body for Stripe. Rather than run the whole route, which needs a signed-in
// member, a billing database and a Stripe account, read the two steps that decide the language.
const source=fs.readFileSync('app/api/membership/bundle-checkout/route.ts','utf8');

test('the route accepts a language, narrows it to two letters, and falls back to English',()=>{
 const line=source.split('\n').find(l=>l.includes('const lang='));
 assert.ok(line,'the route no longer reads a language from the request');
 // Run the route's own expression, so this test follows the code rather than a copy of it.
 const decide=new Function('body','const lang='+line.split('const lang=')[1].replace(/;\s*$/,'')+';return lang;');
 assert.equal(decide({lang:'it'}),'it');
 assert.equal(decide({lang:'NL'}),'nl','case is normalised');
 assert.equal(decide({lang:'pt-BR'}),'pt','a region is dropped, as the site has one Portuguese');
 for(const bad of [undefined,null,'','e','eng','klingon','12','en;drop',{},[],42])
  assert.equal(decide({lang:bad}),'en','an unusable language must fall back to English, not fail the purchase: '+JSON.stringify(bad));
 assert.equal(decide({}),'en');
});

test('the language is sent to Stripe as metadata on the session',()=>{
 assert.match(source,/'metadata\[lang\]':lang/,'the checkout must put the buyer language on the Stripe session');
 // It must be metadata, never a field Stripe interprets: a locale would change Stripe's own page, which is a
 // different decision and was not taken.
 assert.doesNotMatch(source,/'locale':/,'setting Stripe locale is a separate decision and has not been approved');
});

test('the confirmation reads the same key back',()=>{
 const confirmations=fs.readFileSync('lib/membership/confirmations.ts','utf8');
 assert.match(confirmations,/metadata\?\.lang|metadata\.lang/,'confirmations must read metadata.lang');
});
