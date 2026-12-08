const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),ts=require('typescript');
const {PGlite}=require('@electric-sql/pglite');
function load(file,imports={},env={}){const module={exports:{}};vm.runInNewContext(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,{module,exports:module.exports,require:name=>imports[name],process:{env},Response,Request,URL,Date,Intl});return module.exports;}
const business=load('lib/membership/business.ts'),config=load('lib/membership/config.ts'),copy=load('lib/membership/confirmation-copy.ts'),text=load('lib/membership/confirmation-text.ts',{'./business':business,'./config':config,'./confirmation-copy':copy});
const A='11111111-1111-4111-8111-111111111111';
const sample={version:'2026-11-23',kind:'scheduled_upgrade',reference:'cs_test_qa',plan:'monthly',currency:'GBP',amountMinor:299,renewalAmountMinor:299,taxMinor:null,startsAt:'2026-11-30T07:36:14Z',issuedAt:'2026-11-23T21:00:00Z'};
test('retained confirmation captures seller, exact commercial terms, refund policy, support and future charge without claiming payment',()=>{
 const result=text.confirmationText(sample);for(const expected of ['G.E.S. Consultancy Limited','07467951','GB104912052','billing@medicea.global','support@medicea.global','Charge now: £0.00','£2.99','14 days','scheduled upgrade','Renews every month','not a VAT invoice','GMT (London time)'])assert.ok(result.includes(expected),expected);
 assert.match(text.confirmationText({...sample,startsAt:'2027-06-30T07:36:14Z'}),/BST \(London time\)/);
 for(const changed of [{amountMinor:1.2},{currency:'XYZ'},{reference:'foreign'},{taxMinor:300},{startsAt:'bad'},{renewalAmountMinor:undefined}])assert.throws(()=>text.confirmationText({...sample,...changed}));
});
test('duplicate provider delivery creates one immutable confirmation; browser roles cannot read it',async()=>{
 const db=new PGlite();try{await db.exec('CREATE ROLE anon;CREATE ROLE authenticated;CREATE SCHEMA medicea_billing;');await db.exec(fs.readFileSync('billing/migrations/20261123212511_purchase_confirmation_outbox.sql','utf8'));
 for(let n=0;n<2;n++)await db.query("INSERT INTO medicea_billing.purchase_confirmation(provider_key,member_id,recipient,snapshot,body) VALUES('stripe:qa',$1,'qa@example.test','{}','original terms') ON CONFLICT(provider_key) DO NOTHING",[A]);assert.equal((await db.query('SELECT count(*) FROM medicea_billing.purchase_confirmation')).rows[0].count,1);
 await assert.rejects(()=>db.query("UPDATE medicea_billing.purchase_confirmation SET body='replacement terms'"));await db.query("UPDATE medicea_billing.purchase_confirmation SET state='sent',accepted_at=now()");
 for(const role of ['anon','authenticated']){await db.exec('SET ROLE '+role);await assert.rejects(()=>db.query('SELECT * FROM medicea_billing.purchase_confirmation'));await db.exec('RESET ROLE');}
 }finally{await db.close();}
});
test('mail connection requires Preview opt-in, uses verified TLS and never enables file or URL access',()=>{
 let options;const mail=load('lib/membership/confirmation-mail.ts',{'./config':{membershipPreviewEnabled:()=>true},nodemailer:{createTransport:o=>{options=o;return {verify:async()=>true};}}},{MEDICEA_CONFIRMATIONS_PREVIEW:'true',MEDICEA_BILLING_SMTP_PASSWORD:'fixture-only-not-a-credential'});mail.confirmationMailTransport();assert.equal(options.host,'mail.privateemail.com');assert.equal(options.auth.user,'billing@medicea.global');assert.equal(options.secure,true);assert.equal(options.tls.rejectUnauthorized,true);assert.equal(options.disableFileAccess,true);assert.equal(options.disableUrlAccess,true);assert.equal(options.logger,false);
 const disabled=load('lib/membership/confirmation-mail.ts',{'./config':{membershipPreviewEnabled:()=>false}},{MEDICEA_CONFIRMATIONS_PREVIEW:'true'});assert.throws(()=>disabled.confirmationMailTransport());
});
test('unknown SMTP outcome is held for review; connection failures leave queue unclaimed; accepted messages use stable IDs',async()=>{
 let verified=true,claimed=0,updates=[],sends=[],queue=[{id:A,recipient:'qa@example.test',body:'Retain these terms'}],fail=true;
 const transport={verify:async()=>{if(!verified)throw Error('AUTH_FAILED');},sendMail:async message=>{sends.push(message);if(fail)throw Error('DATA_TIMEOUT');return {accepted:['qa@example.test']};},close:()=>{}};
 const database={$executeRaw:async(parts,...values)=>{updates.push({sql:parts.join('?'),values});return 1;},$queryRaw:async()=>{claimed++;return queue.splice(0,1);}};
 const module=load('lib/membership/confirmations.ts',{'./store':{billingDb:()=>database},'./config':{membershipPreviewEnabled:()=>true},'./stripe':{},'./confirmation-text':text,'./confirmation-mail':{confirmationMailTransport:()=>transport}},{MEDICEA_CONFIRMATIONS_PREVIEW:'true'});
 verified=false;await assert.rejects(()=>module.deliverConfirmations());assert.equal(claimed,0);verified=true;await module.deliverConfirmations();assert.ok(updates.some(u=>u.sql.includes('SMTP_OUTCOME_REQUIRES_REVIEW')));assert.equal(sends.length,1);assert.equal(sends[0].messageId,`<medicea-confirmation-${A}@medicea.global>`);assert.equal(sends[0].attachments[0].content,'Retain these terms');
 queue=[{id:A,recipient:'qa@example.test',body:'Retain these terms',snapshot:{kind:'bundle',bundle:'bundle50',lang:'nl'}}];fail=false;await module.deliverConfirmations();assert.ok(updates.some(u=>u.sql.includes("state='sent'")));
 assert.equal(sends[1].subject,'medicéa® — uw 50 zoekopdrachten'); // The stored record, not the request, decides the subject.
 assert.equal(sends[0].subject,'Your medicéa® confirmation'); // A record without a language keeps the English subject.
});
test('confirmation download requires authentication and binds its SQL query to the signed-in account',async()=>{
 let user=null,queries=[];const route=load('app/api/membership/confirmations/route.ts',{'@/lib/membership/config':{membershipPreviewEnabled:()=>true},'@/lib/membership/auth':{membershipUser:async()=>user},'@/lib/membership/store':{billingDb:()=>({$queryRaw:async(parts,...values)=>{queries.push({sql:parts.join('?'),values});return [];}})}});
 assert.equal((await route.GET(new Request('https://preview.test/api/membership/confirmations?id='+A))).status,401);assert.equal(queries.length,0);user={id:A};assert.equal((await route.GET(new Request('https://preview.test/api/membership/confirmations?id='+A))).status,404);assert.equal(queries[0].values[1],A);assert.ok(queries[0].sql.includes('member_id='));
});
test('verified pass, renewal and scheduled-upgrade events capture actual amounts; old and console events do not send confirmations',async()=>{
 let inserts=[],allowOwner=true,calls=0,mode='pass';
 const pass={id:'cs_test_pass',livemode:false,status:'complete',mode:'payment',payment_status:'paid',client_reference_id:A,customer:'cus_qa',metadata:{member_id:A,plan:'pass7'},currency:'gbp',amount_total:149,total_details:{amount_tax:25}};
 const invoice={id:'in_qa',livemode:false,status:'paid',customer:'cus_qa',currency:'gbp',total:299,total_taxes:[{amount:50}],billing_reason:'subscription_cycle',parent:{subscription_details:{subscription:'sub_qa'}},lines:{data:[{price:{id:'price_monthly'},period:{start:1795468500,end:1798060500}}],has_more:false}};
 const setup={...pass,id:'cs_test_setup',mode:'setup',metadata:{member_id:A,plan:'monthly',currency:'GBP',reservation_policy:'medicea-next-access-v1',reservation_processed:'true',reservation_start:'1796024174'}};
 const database={$queryRaw:async(parts)=>parts.join('').includes('valid_until')?[{valid_until:'2026-11-30T07:36:14Z'}]:allowOwner?[{email:'qa@example.test'}]:[],$executeRaw:async(parts,...values)=>{inserts.push(values);return 1;}};
 const api=load('lib/membership/confirmations.ts',{'./store':{billingDb:()=>database},'./config':{...config,membershipPreviewEnabled:()=>true},'./stripe':{planPriceId:plan=>'price_'+plan,stripeRequest:async path=>{calls++;if(path==='/invoices/in_qa')return invoice;if(path==='/subscriptions/sub_qa')return {livemode:false,customer:'cus_qa',metadata:{member_id:A}};if(path==='/prices/price_monthly')return {livemode:false,currency:'gbp',unit_amount:299,recurring:{interval:'month'}};return mode==='setup'?setup:pass;}},'./confirmation-text':text,'./confirmation-mail':{}},{MEDICEA_CONFIRMATIONS_PREVIEW:'true',MEDICEA_CONFIRMATIONS_FROM_EPOCH:'1795468000'});
 const event={livemode:false,created:1795468500,type:'checkout.session.completed',data:{object:{id:'cs_test_pass'}}};
 await api.queueStripeConfirmation({...event,created:1795467000});await api.queueStripeConfirmation({...event,data:{object:{metadata:{console_policy:'customer-approved-payment-request-v1'}}}});assert.equal(calls,0);
 await api.queueStripeConfirmation(event);assert.equal(JSON.parse(inserts[0][3]).amountMinor,149);assert.equal(JSON.parse(inserts[0][3]).taxMinor,25);
 await api.queueStripeConfirmation({...event,type:'invoice.paid',data:{object:{id:'in_qa'}}});assert.equal(JSON.parse(inserts[1][3]).kind,'renewal');assert.equal(JSON.parse(inserts[1][3]).renewalAmountMinor,299);
 mode='setup';await api.queueStripeConfirmation({...event,data:{object:{id:'cs_test_setup'}}});assert.equal(JSON.parse(inserts[2][3]).kind,'scheduled_upgrade');assert.match(inserts[2][4],/Charge now: £0.00/);
 allowOwner=false;await assert.rejects(()=>api.queueStripeConfirmation(event));assert.equal(inserts.length,3);
});
test('bundle purchase confirmation records the agreed terms, the database expiry and the buyer language; unverified bundles are refused',async()=>{
 let inserts=[],rows=[{purchased_at:'2026-12-08T14:05:00Z',searches:50,valid_until:'2027-06-08T14:05:00Z'}];
 const session={id:'cs_test_bundle',livemode:false,status:'complete',mode:'payment',payment_status:'paid',client_reference_id:A,customer:'cus_qa',currency:'gbp',amount_total:1125,total_details:{amount_tax:188},
  metadata:{member_id:A,plan:'bundle50',currency:'GBP',purchase_kind:'search-bundle-v1',consent_immediate_supply:'2026-12-08T14:04:10Z',consent_text:'bundles-2026-12-07',lang:'nl'}};
 const database={$queryRaw:async parts=>parts.join('').includes('search_bundle')?rows:[{email:'qa@example.test'}],$executeRaw:async(parts,...values)=>{inserts.push(values);return 1;}};
 const api=load('lib/membership/confirmations.ts',{'./store':{billingDb:()=>database},'./config':{...config,membershipPreviewEnabled:()=>true},'./stripe':{planPriceId:plan=>'price_'+plan,stripeRequest:async()=>session},'./confirmation-text':text,'./confirmation-mail':{}},{MEDICEA_CONFIRMATIONS_PREVIEW:'true',MEDICEA_CONFIRMATIONS_FROM_EPOCH:'1795468000'});
 const event={livemode:false,created:1796825130,type:'checkout.session.completed',data:{object:{id:'cs_test_bundle'}}};
 await api.queueStripeConfirmation(event);
 const snapshot=JSON.parse(inserts[0][3]);
 assert.equal(snapshot.kind,'bundle');assert.equal(snapshot.version,'2026-12-08');assert.equal(snapshot.bundle,'bundle50');
 assert.equal(snapshot.amountMinor,1125);assert.equal(snapshot.taxMinor,188);assert.equal(snapshot.lang,'nl');
 assert.equal(snapshot.validUntil,'2027-06-08T14:05:00.000Z'); // Expiry comes from the billing database, not from this code.
 assert.equal(snapshot.consentText,'bundles-2026-12-07');assert.equal(snapshot.consentAt,'2026-12-08T14:04:10.000Z');
 assert.equal(inserts[0][0],'stripe:bundle:cs_test_bundle'); // One document per checkout session, whatever the replays.
 // The buyer read Dutch at checkout, so the document is Dutch, with the amount and dates written the Dutch way.
 for(const expected of ['50 zoekopdrachten','£ 11,25','Geldig tot: 8 juni 2027','herroepingsrecht van 14 dagen verliest','geen btw-factuur'])assert.ok(inserts[0][4].includes(expected),expected);
 assert.ok(!inserts[0][4].includes('Valid until'),'the Dutch document still carries an English line');
 // A bundle the database does not confirm, a size that disagrees with it, unreadable consent, or an unpaid session is refused.
 rows=[];await assert.rejects(()=>api.queueStripeConfirmation(event));
 rows=[{purchased_at:'2026-12-08T14:05:00Z',searches:10,valid_until:'2027-06-08T14:05:00Z'}];await assert.rejects(()=>api.queueStripeConfirmation(event));
 rows=[{purchased_at:'2026-12-08T14:05:00Z',searches:50,valid_until:'2027-06-08T14:05:00Z'}];
 for(const changed of [{consent_text:''},{consent_text:'no spaces allowed here'},{consent_immediate_supply:'not a date'},{plan:'monthly'}]){
  const broken={...session,metadata:{...session.metadata,...changed}};
  const guard=load('lib/membership/confirmations.ts',{'./store':{billingDb:()=>database},'./config':{...config,membershipPreviewEnabled:()=>true},'./stripe':{planPriceId:plan=>'price_'+plan,stripeRequest:async()=>broken},'./confirmation-text':text,'./confirmation-mail':{}},{MEDICEA_CONFIRMATIONS_PREVIEW:'true',MEDICEA_CONFIRMATIONS_FROM_EPOCH:'1795468000'});
  await assert.rejects(()=>guard.queueStripeConfirmation(event));
 }
 const unpaid=load('lib/membership/confirmations.ts',{'./store':{billingDb:()=>database},'./config':{...config,membershipPreviewEnabled:()=>true},'./stripe':{planPriceId:plan=>'price_'+plan,stripeRequest:async()=>({...session,payment_status:'unpaid'})},'./confirmation-text':text,'./confirmation-mail':{}},{MEDICEA_CONFIRMATIONS_PREVIEW:'true',MEDICEA_CONFIRMATIONS_FROM_EPOCH:'1795468000'});
 await assert.rejects(()=>unpaid.queueStripeConfirmation(event));
 // A language the checkout could not read falls back to English rather than failing the purchase.
 const odd=load('lib/membership/confirmations.ts',{'./store':{billingDb:()=>database},'./config':{...config,membershipPreviewEnabled:()=>true},'./stripe':{planPriceId:plan=>'price_'+plan,stripeRequest:async()=>({...session,metadata:{...session.metadata,lang:'klingon'}})},'./confirmation-text':text,'./confirmation-mail':{}},{MEDICEA_CONFIRMATIONS_PREVIEW:'true',MEDICEA_CONFIRMATIONS_FROM_EPOCH:'1795468000'});
 inserts=[];await odd.queueStripeConfirmation(event);assert.equal(JSON.parse(inserts[0][3]).lang,'en');
 assert.equal(inserts.length,1);
});
test('every confirmation language is complete, keeps the brand and the agreed terms, and never mixes languages',()=>{
 const copy=load('lib/membership/confirmation-copy.ts');
 const expected=['en','af','ar','cs','da','de','el','es','fi','fr','he','hi','hu','it','ja','ko','nl','no','pl','pt','ro','ru','sv','tr','zh'];
 assert.deepEqual([...copy.CONFIRMATION_LANGUAGES].sort(),[...expected].sort()); // The site's 25 languages, no more and no fewer.
 const english=copy.confirmationCopy('en'),keys=Object.keys(english);
 const sample={version:'2026-12-08',kind:'bundle',reference:'cs_test_lang',bundle:'bundle100',currency:'EUR',amountMinor:2579,taxMinor:430,
  boughtAt:'2026-12-08T14:05:00Z',validUntil:'2027-12-08T14:05:00Z',issuedAt:'2026-12-08T14:05:30Z',consentAt:'2026-12-08T14:04:10Z',consentText:'bundles-2026-12-07'};
 for(const lang of expected){
  const t=copy.confirmationCopy(lang);
  assert.deepEqual(Object.keys(t).sort(),[...keys].sort(),lang+' is missing a line');
  if(lang!=='en')assert.notEqual(t.title,english.title,lang+' was never translated'); // A fallback here would be silent.
  for(const key of keys)assert.ok(String(t[key]).trim(),lang+'.'+key+' is empty');
  for(const key of ['subject','title','medical'])assert.ok(t[key].includes('medicéa®'),lang+'.'+key+' lost the brand');
  assert.ok(t.agreedBody.includes('14'),lang+' lost the 14-day point');
  const body=text.bundleConfirmationText({...sample,lang});
  assert.ok(!/\{\w+\}/.test(body),lang+' left a placeholder unfilled');
  assert.ok(body.startsWith(t.title)&&body.includes(t.keep)&&body.includes('100'),lang+' did not render its own wording');
  assert.ok(body.includes('Billing · Stripe')&&body.includes('G.E.S. Consultancy Limited'),lang+' lost the seller or the receipt location');
  if(lang!=='en')assert.ok(!body.includes('Valid until')&&!body.includes('Keep this confirmation'),lang+' still carries English lines');
 }
 // A language that is not translated, and a missing or malformed one, read in English rather than failing.
 for(const lang of ['kl','',undefined,42,'EN-GB'])assert.ok(text.bundleConfirmationText({...sample,lang}).includes('Keep this confirmation'),String(lang));
});
test('the email subject is written in the buyer language for a bundle and stays English for everything else',()=>{
 assert.equal(text.confirmationSubject({kind:'bundle',bundle:'bundle50',lang:'nl'}),'medicéa® — uw 50 zoekopdrachten');
 assert.equal(text.confirmationSubject(JSON.stringify({kind:'bundle',bundle:'bundle100',lang:'fr'})),'medicéa® — vos 100 recherches'); // jsonb may arrive as text.
 assert.equal(text.confirmationSubject({kind:'bundle',bundle:'bundle10',lang:'en'}),'medicéa® — your 10 searches');
 for(const bad of [{kind:'purchase',plan:'pass7'},{kind:'bundle',bundle:'bundle999',lang:'nl'},{kind:'bundle',lang:'nl'},'not json',null,undefined,42])
  assert.equal(text.confirmationSubject(bad),text.CONFIRMATION_SUBJECT,JSON.stringify(bad)); // Never guess a subject from an unknown record.
 for(const lang of ['en','af','ar','cs','da','de','el','es','fi','fr','he','hi','hu','it','ja','ko','nl','no','pl','pt','ro','ru','sv','tr','zh']){
  const subject=text.confirmationSubject({kind:'bundle',bundle:'bundle50',lang});
  assert.ok(!/[\r\n]/.test(subject),lang+' subject could inject a header'); // A line break in a subject is an injection.
  assert.ok(subject.includes('medicéa®')&&subject.includes('50'),lang+' subject lost the brand or the count);');
  if(lang!=='en')assert.notEqual(subject,text.confirmationSubject({kind:'bundle',bundle:'bundle50',lang:'en'}),lang+' subject was never translated');
 }
});
