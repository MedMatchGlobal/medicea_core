// Contact form wording, limits and automatic reply (owner approved, 7 Dec 2026).
const test=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');
const table=require('../app/i18n/contact.json');
test('contact wording exists in all 25 languages with placeholders and the brand untranslated',()=>{
 assert.equal(Object.keys(table).length,25);
 for(const [lang,c] of Object.entries(table)){
  assert.deepEqual(Object.keys(c.topics).sort(),Object.keys(table.en.topics).sort(),lang);
  for(const [k,ph] of [['sent','{email}'],['error','{to}'],['counter','{max}'],['reference','{ref}'],['replySubject','{ref}'],['replyRef','{ref}'],['replyBody','{topic}']])assert.ok(c[k].includes(ph),lang+' '+k);
  assert.match(c.replyBody,/medicéa®/);assert.match(c.replyBody,/5/);
 }
});
test('limits are 50 / 100 / 2,000 and the auto-reply never repeats the message',()=>{
 const ts=fs.readFileSync('app/i18n/contact.ts','utf8');assert.match(ts,/name:50,medicine:100,message:2000/);
 const route=fs.readFileSync('app/api/contact/route.ts','utf8');
 assert.match(route,/MC-/);assert.match(route,/Auto-Submitted/);
 const body=route.match(/const body=\[[^\n]*/)[0];assert.doesNotMatch(body,/\bmessage\b|medicine/);
});
