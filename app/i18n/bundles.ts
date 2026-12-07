// Search-bundle and searches-left wording (English approved by the owner 7 Dec 2026; 25 languages).
import table from './bundles.json';
export type BundlesCopy=typeof table.en;
export const bundlesCopy=(lang:string):BundlesCopy=>({...table.en,...((table as Record<string,Partial<BundlesCopy>>)[lang]||{})});
export const fillText=(text:string,params:Record<string,string|number>)=>text.replace(/\{(\w+)\}/g,(m,k)=>k in params?String(params[k]):m);
export const BUNDLE_OFFER=[{bundle:'bundle10',searches:10,months:3,save:0},{bundle:'bundle50',searches:50,months:6,save:10},{bundle:'bundle100',searches:100,months:12,save:20}] as const;
