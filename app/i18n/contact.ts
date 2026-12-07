// Contact page and auto-reply wording. English approved by the owner on 7 Dec 2026 (reply time: 5 working days);
// translated into all 25 languages in contact.json.
import table from './contact.json';
export type ContactCopy=typeof table.en;
export const CONTACT_TO_DEFAULT='support@medicea.global';
export const CONTACT_LIMITS={name:50,medicine:100,message:2000} as const;
export const contactLanguages=Object.keys(table);
export const contactCopy=(lang:string):ContactCopy=>{const l=(table as Record<string,ContactCopy>)[lang];return l?{...table.en,...l,topics:{...table.en.topics,...l.topics}}:table.en;};
export const contactCopyEn=table.en;
export const fillContact=(text:string,params:Record<string,string|number>)=>text.replace(/\{(\w+)\}/g,(m,k)=>k in params?String(params[k]):m);
