import {BILLING_BUSINESS} from './business';
import {PERSONAL_PLANS,isPersonalPlan,isBillingCurrency,SEARCH_BUNDLES,isSearchBundle,type PersonalPlan,type BillingCurrency,type SearchBundle} from './config';
import {confirmationCopy} from './confirmation-copy';
export type Confirmation={version:'2026-11-23';kind:'purchase'|'renewal'|'scheduled_upgrade';reference:string;plan:PersonalPlan;currency:BillingCurrency;amountMinor:number;taxMinor:number|null;renewalAmountMinor?:number;startsAt:string;endsAt?:string;issuedAt:string};
export function confirmationText(value:Confirmation){
 if(value.version!=='2026-11-23'||!isPersonalPlan(value.plan)||!isBillingCurrency(value.currency)||!Number.isSafeInteger(value.amountMinor)||value.amountMinor<0||value.taxMinor!==null&&(!Number.isSafeInteger(value.taxMinor)||value.taxMinor<0||value.taxMinor>value.amountMinor)||![value.startsAt,value.issuedAt,...(value.endsAt?[value.endsAt]:[])].every(date=>Number.isFinite(Date.parse(date)))||!/^(cs_test_|in_)[A-Za-z0-9]+$/.test(value.reference))throw Error('INVALID_CONFIRMATION');
 const london=(date:string)=>new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/London',day:'numeric',month:'long',year:'numeric',hour:'2-digit',minute:'2-digit',second:'2-digit',timeZoneName:'short'}).format(new Date(date))+' (London time)';
 const scheduled=value.kind==='scheduled_upgrade',plan=PERSONAL_PLANS[value.plan],money=(amount:number)=>new Intl.NumberFormat('en-GB',{style:'currency',currency:value.currency}).format(amount/100);
 if(plan.kind==='subscription'&&(!Number.isSafeInteger(value.renewalAmountMinor)||value.renewalAmountMinor!<0))throw Error('INVALID_RENEWAL_CONFIRMATION');
 return [
 'medicéa® — '+(scheduled?'Scheduled upgrade confirmation':value.kind==='renewal'?'Subscription renewal confirmation':'Purchase confirmation'),
 `Confirmation version ${value.version} (English)`, `Reference: ${value.reference}`,`Issued: ${london(value.issuedAt)}`,'',
 BILLING_BUSINESS.legalName,`Company ${BILLING_BUSINESS.companyNumber}; VAT ${BILLING_BUSINESS.vatNumber}`,BILLING_BUSINESS.address.join(', '),'Billing: billing@medicea.global','Support, cancellation and refund requests: support@medicea.global','',
 `Plan: ${plan.label}`,`Starts: ${london(value.startsAt)}`,...(value.endsAt?[`Current paid period ends: ${london(value.endsAt)}`]:[]),
 scheduled?'Charge now: '+money(0):'Total payment: '+money(value.amountMinor),
 scheduled?'Authorised charge on or after the start date: '+money(value.amountMinor):value.taxMinor===null?'Price includes applicable tax; refer to your Stripe invoice for the breakdown.':`Tax included in total: ${money(value.taxMinor)}`,
 plan.kind==='pass'?`One payment for ${plan.days} days. Ends automatically; no renewal or trial.`:`Renews every ${plan.interval==='year'?'year':'month'} at ${money(value.renewalAmountMinor!)} including applicable tax until cancelled. Your billing account shows the next renewal date. Any future price change requires the applicable advance notice.`,
 scheduled?'Your current paid access and saved searches stay in place. You can cancel the scheduled upgrade in your account before it starts.':plan.kind==='subscription'?'Manage subscription renewal in your account through Billing · Stripe. Cancelling renewal preserves paid access until the end of its paid period.':'Your pass ends automatically. Your saved searches stay in place.',
 '', 'Voluntary refund policy: Request a full refund within 14 days of an initial pass or subscription payment through support@medicea.global. Renewal refunds are considered individually. Statutory rights remain unchanged.',
 'A refund does not by itself cancel subscription renewal. Tell support if you want both.',
 '', 'Personal use only. Educational medicine information; not a diagnosis, prescription or substitute for a qualified healthcare professional. Do not change treatment without professional advice. For an emergency use local emergency services.',
 'Keep this confirmation. It records the commercial terms captured for this transaction. It is not a VAT invoice. Any separate payment receipt or invoice remains available through Billing · Stripe.'
 ].join('\n');
}

// Search bundles (owner decision 6 December 2026; wording approved 8 December 2026). A bundle is digital content
// supplied immediately, so this record must repeat the consent given at checkout: the buyer asked for immediate
// supply and acknowledged losing the 14-day right to cancel. That is what makes it a confirmation and not a receipt.
export type BundleConfirmation={
 version:'2026-12-08';kind:'bundle';reference:string;bundle:SearchBundle;currency:BillingCurrency;
 amountMinor:number;taxMinor:number|null;boughtAt:string;validUntil:string;issuedAt:string;
 consentAt:string;consentText:string;lang?:string;
};
export function bundleConfirmationText(value:BundleConfirmation){
 if(value.version!=='2026-12-08'||value.kind!=='bundle'||!isSearchBundle(value.bundle)||!isBillingCurrency(value.currency)
  ||!Number.isSafeInteger(value.amountMinor)||value.amountMinor<=0
  ||(value.taxMinor!==null&&(!Number.isSafeInteger(value.taxMinor)||value.taxMinor<0||value.taxMinor>value.amountMinor))
  ||![value.boughtAt,value.validUntil,value.issuedAt,value.consentAt].every(date=>Number.isFinite(Date.parse(date)))
  ||Date.parse(value.consentAt)>Date.parse(value.issuedAt)
  ||Date.parse(value.validUntil)<=Date.parse(value.boughtAt)
  ||!/^cs_test_[A-Za-z0-9]+$/.test(value.reference)
  ||typeof value.consentText!=='string'||!/^[a-z0-9-]{4,40}$/.test(value.consentText))throw Error('INVALID_BUNDLE_CONFIRMATION');
 const t=confirmationCopy(value.lang);
 const searches=SEARCH_BUNDLES[value.bundle].searches;
 // Dates and amounts are written the way the reader's language writes them, but always in London time, because that
 // is the clock the agreement was made on. The locale travels with the wording, so a fallback to English is complete.
 const stamp=(date:string,withTime:boolean)=>new Intl.DateTimeFormat(t.locale,{timeZone:'Europe/London',day:'numeric',month:'long',year:'numeric',...(withTime?{hour:'2-digit',minute:'2-digit',second:'2-digit',timeZoneName:'short'}:{})}).format(new Date(date))+(withTime?' '+t.londonTime:'');
 const money=(amount:number)=>new Intl.NumberFormat(t.locale,{style:'currency',currency:value.currency}).format(amount/100);
 const fill=(text:string,values:Record<string,string>)=>text.replace(/\{(\w+)\}/g,(whole,key)=>key in values?values[key]:whole);
 return [
 t.title,
 `${t.reference}: ${value.reference}`,
 `${t.issued}: ${stamp(value.issuedAt,true)}`,'',
 BILLING_BUSINESS.legalName,
 fill(t.company,{number:BILLING_BUSINESS.companyNumber,vat:BILLING_BUSINESS.vatNumber}),
 BILLING_BUSINESS.address.join(', '),
 `${t.billing}: billing@medicea.global`,
 `${t.support}: support@medicea.global`,'',
 `${t.bought}: ${fill(t.searches,{n:String(searches)})}`,
 `${t.total}: ${money(value.amountMinor)}`,
 ...(value.taxMinor===null?[]:[`${t.tax}: ${money(value.taxMinor)}`]),
 `${t.boughtOn}: ${stamp(value.boughtAt,false)}`,
 `${t.validUntil}: ${stamp(value.validUntil,false)}`,'',
 t.onePayment,'',
 t.usage,'',
 t.agreedTitle,'',
 fill(t.agreedBody,{when:stamp(value.consentAt,true)}),'',
 t.medical,'',
 t.keep,
 ].join('\n');
}
// The subject line of the email. A bundle confirmation is written in the language the buyer was reading at checkout,
// so its subject is too; everything else keeps the English line it has always had. Read from the stored snapshot, so
// the subject can never describe a different purchase from the document attached to it. A line break in a subject
// would let a header be injected, so anything unexpected falls back to English rather than being sent.
export const CONFIRMATION_SUBJECT='Your medicéa® confirmation';
export function confirmationSubject(snapshot:unknown){
 try{
  const value=typeof snapshot==='string'?JSON.parse(snapshot):snapshot as any;
  if(value?.kind!=='bundle'||!isSearchBundle(value.bundle))return CONFIRMATION_SUBJECT;
  const line=confirmationCopy(value.lang).subject.replace('{n}',String(SEARCH_BUNDLES[value.bundle as SearchBundle].searches));
  return line&&!/[\r\n]/.test(line)?line:CONFIRMATION_SUBJECT;
 }catch{return CONFIRMATION_SUBJECT;}
}
// The exact wording the buyer accepted, kept with the record so a later change of the checkout text cannot rewrite
// what an earlier buyer agreed to.
export const bundleConsentVersion=(value:BundleConfirmation)=>value.consentText;
