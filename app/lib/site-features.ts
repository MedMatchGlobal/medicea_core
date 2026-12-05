// Core-first site (owner brief and decisions, 4 December 2026).
// Sections are switched off here, never deleted: set a value back to true to restore one.
// coreLegal: the disclaimer and Terms written for the database-first site (app/i18n/legal-core.json).
export const SITE_FEATURES={pets:false,triage:false,condition:false,pricing:false,coreLegal:true} as const;
// Countries whose medicines are served today. Names as in data/countries. The picker for medicine
// searches offers only these; add a country here when the database chat reports it ready.
export const COVERED_COUNTRIES:readonly string[]=['United Kingdom','Italy'];
export const modeVisible=(mode:string)=>
 (mode==='pets'||mode==='pet-generic')?SITE_FEATURES.pets:mode==='triage'?SITE_FEATURES.triage:mode==='condition'?SITE_FEATURES.condition:true;
