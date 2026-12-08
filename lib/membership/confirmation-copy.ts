// Fixed wording for the search-bundle purchase confirmation. English approved by the owner on 8 December 2026.
// Everything variable (reference, amounts, dates, bundle size) is inserted by confirmation-text.ts, so a translation
// only ever carries sentences, never figures. {n} is the number of searches, {when} a formatted London time.
//
// The confirmation is a legal record of what was agreed at checkout, so the "agreed" paragraph must keep its meaning
// exactly: the buyer asked for immediate supply, and acknowledged losing the 14-day right to cancel.
export type ConfirmationCopy={
 subject:string;title:string;reference:string;issued:string;billing:string;support:string;
 bought:string;searches:string;total:string;tax:string;boughtOn:string;validUntil:string;
 onePayment:string;usage:string;agreedTitle:string;agreedBody:string;medical:string;keep:string;
 company:string;londonTime:string;
};
const en:ConfirmationCopy={
 subject:'medicéa® — your {n} searches',
 title:'medicéa® — Purchase confirmation',
 reference:'Reference',
 issued:'Issued',
 billing:'Billing',
 support:'Support',
 bought:'What you bought',
 searches:'{n} searches',
 total:'Total payment',
 tax:'Tax included in total',
 boughtOn:'Bought',
 validUntil:'Valid until',
 onePayment:'One payment. Not a subscription — nothing renews and nothing is taken again.',
 usage:'Your bundle searches are used only after the 30 free searches in a month are gone. Unused searches expire on the date above. If you buy another bundle before then, these searches move to the later expiry date. That can happen once per bundle.',
 agreedTitle:'What you agreed at checkout',
 agreedBody:'You asked us to make your searches available immediately, and you confirmed that you therefore lose your 14-day right to cancel and that bundles are not refundable. You ticked this box before paying, on {when}. Your statutory rights where a bundle is faulty or not as described are unaffected.',
 medical:'Personal use only. medicéa® gives information about medicines; it is not a diagnosis or a prescription, and it is not a substitute for a pharmacist or doctor. Do not change your treatment without professional advice. In an emergency, call your local emergency number.',
 keep:'Keep this confirmation. It records what was agreed for this purchase. It is not a VAT invoice — your receipt is in Billing · Stripe.',
 company:'Company {number}; VAT {vat}',
 londonTime:'(London time)',
};
// Translations are added one language at a time; anything missing falls back to English, so a half-translated
// confirmation is never sent in a mixture of languages.
const CONFIRMATION_COPY:Record<string,Partial<ConfirmationCopy>>={en};
export const CONFIRMATION_LANGUAGES=Object.keys(CONFIRMATION_COPY);
export function confirmationCopy(lang:unknown):ConfirmationCopy{
 const code=typeof lang==='string'?lang.toLowerCase().split('-')[0]:'en';
 const found=CONFIRMATION_COPY[code];
 return found&&Object.keys(found).length===Object.keys(en).length?found as ConfirmationCopy:en;
}
