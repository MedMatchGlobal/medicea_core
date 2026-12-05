// Disclaimer and Terms for the core-first site. English approved by the owner on 5 December 2026;
// the other languages are translations of that text. Company details are facts and are not translated.
import data from './legal-core.json';
export type LegalCore={d:string[];accept:string;details:string;t:[string,string][]};
const all=data as unknown as Record<string,LegalCore>;
export const LEGAL_CORE_LANGUAGES=Object.keys(all);
export const legalCore=(lang:string):LegalCore=>all[lang]||all[(lang||'en').split('-')[0]]||all.en;
export const OPERATOR_DETAILS=['GES Consultancy Ltd','87 Arlington Gardens, Romford, RM3 0EB, United Kingdom','Company no. 07467951 (England and Wales)','VAT no. GB104912052','support@medicea.global'];
export const TERMS_UPDATED='2026-12-05';
