// Leaflet-summary, equivalence and heading wording (owner, 8 Dec 2026): 25 languages, brand kept, placeholders kept.
const test=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');
const ui=require('../app/i18n/atlas-leaflet-ui.json');const membership=l=>require('../app/i18n/membership/'+l+'.json');
test('every language has every string with the brand and placeholders',()=>{
 assert.equal(Object.keys(ui).length,25);
 const holes=s=>[...s.matchAll(/\{\w+\}/g)].map(m=>m[0]).sort().join(',');
 for(const [l,c] of Object.entries(ui)){
  for(const [k,v] of Object.entries(ui.en)){if(k==='headings')continue;assert.ok(c[k],l+' '+k);assert.equal(holes(c[k]),holes(v),l+' '+k);}
  for(const k of ['leafletButton','leafletConfirmTitle','leafletShow','leafletClose'])assert.match(c[k],/medicéa®/,l+' '+k);
  assert.deepEqual(Object.keys(c.headings).sort(),Object.keys(ui.en.headings).sort(),l);
 }
 assert.equal(ui.it.fullMatch,'Equivalenza completa');
});
test('Account stays "Account" in all 25 languages; equivalents capped at 50, closest first, no arrow',()=>{
 for(const l of Object.keys(ui))assert.equal(membership(l).account,'Account',l);
 const code=fs.readFileSync('app/components/AtlasSearch.tsx','utf8');assert.match(code,/SHOW_LIMIT=50/);assert.match(code,/rankMatches\(shownMatches\(matches\)\)\.slice\(0,SHOW_LIMIT\)/);assert.match(code,/FULL_ENOUGH=5/);
 assert.match(fs.readFileSync('app/api/atlas/equivalents/route.ts','utf8'),/marketing_status!=='not marketed'/);
 assert.doesNotMatch(fs.readFileSync('app/riviera.css','utf8'),/content:"↓ "/);
});
