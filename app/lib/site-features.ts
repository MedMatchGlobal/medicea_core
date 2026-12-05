// Core-first site (owner brief and decisions, 4 December 2026).
// Sections are switched off here, never deleted: set a value back to true to restore one.
// coreLegal: the disclaimer and Terms written for the database-first site (app/i18n/legal-core.json).
export const SITE_FEATURES={pets:false,triage:false,condition:false,pricing:false,coreLegal:true} as const;
// Hybrid model (owner decision, 5 December 2026): a country is answered from the medicéa Atlas (the database of official registers) once the
// website is connected to its data; every other country is answered by the web search and labelled as such.
// Names as in data/countries. Add a country here on the day its database answers go live on the site.
export const DATABASE_COUNTRIES:readonly string[]=[];
export const modeVisible=(mode:string)=>
 (mode==='pets'||mode==='pet-generic')?SITE_FEATURES.pets:mode==='triage'?SITE_FEATURES.triage:mode==='condition'?SITE_FEATURES.condition:true;
