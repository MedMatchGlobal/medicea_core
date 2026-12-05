// Disclaimer and Terms for the core-first site. English approved by the owner on 5 December 2026;
// the other languages are translations of that text. Company details are facts and are not translated.
import data from './legal-core.json';
export type LegalCore={d:string[];accept:string;details:string;t:[string,string][];p:string[]};
const all=data as unknown as Record<string,LegalCore>;
export const LEGAL_CORE_LANGUAGES=Object.keys(all);
export const legalCore=(lang:string):LegalCore=>all[lang]||all[(lang||'en').split('-')[0]]||all.en;
import {BILLING_BUSINESS} from '@/lib/membership/business';
// One source for the company details (lib/membership/business.ts), shown under the Terms.
export const OPERATOR_DETAILS=[BILLING_BUSINESS.legalName,BILLING_BUSINESS.address.join(', '),'Company no. '+BILLING_BUSINESS.companyNumber+' (England and Wales)','VAT no. '+BILLING_BUSINESS.vatNumber,'support@medicea.global'];
export const TERMS_UPDATED='2026-12-05';
