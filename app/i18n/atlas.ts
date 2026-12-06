// Wording of the medicéa Atlas results. English approved by the owner on 6 December 2026, then translated into the
// other 24 app languages (not reviewed by native speakers). A missing key or language falls back to English.
import labels from './atlas-labels.json';
import reasons from './atlas-reasons.json';
import terms1 from './atlas-terms-1.json';
import terms2 from './atlas-terms-2.json';
import terms3 from './atlas-terms-3.json';
import terms4 from './atlas-terms-4.json';

const en=labels.en;
export type AtlasCopy=Record<keyof typeof en,string>;
// Leaflet-summary wording, English only until the owner approves it (sent 6 December 2026); then all 25 languages.
export const ATLAS_LEAFLET_PENDING={
 leafletButton:'medicéa leaflet summary in your language',
 leafletConfirmTitle:'medicéa leaflet summary',
 leafletConfirmBody:'We will read the official leaflet and write a summary in your language. This uses 1 of your 30 free searches this month. Once written, the summary is saved and free for everyone until the official leaflet changes.',
 leafletConfirm:'Write the summary (1 search)',
 cancel:'Cancel',
 leafletWriting:'Reading the official leaflet and writing the summary. This can take up to a minute…',
 leafletSavedNote:'Saved summary: free, no search used.',
 leafletLimit:'You have used your free searches for this month.',
};
export const atlasCopy=(lang:string):AtlasCopy&typeof ATLAS_LEAFLET_PENDING=>({...ATLAS_LEAFLET_PENDING,...en,...((labels as Record<string,Partial<AtlasCopy>>)[lang]||{})});

// The Atlas sends its "cannot be compared" reasons and its "what differs" notes in fixed English wording
// (medicea_search build, read 6 December 2026). Each known wording is shown in the reader's language.
// {c} is a country code, shown as that country's name in the reader's language; {x} and {y} are words quoted
// from a register and are kept exactly as the register wrote them. Any wording not listed here (for example one the
// Atlas adds later) is shown in English, unchanged: nothing is guessed.
const C='([A-Z]{2})';
const PHRASES:[RegExp,string,('c'|'x'|'y')[]][]=[
 [/^homeopathic: the register gives a dilution, not an amount$/,'homeopathic',[]],
 [/^authorisation not active in the source \((.+)\)$/,'authNotActive',['x']],
 [/^no ingredient data in the NHS source$/,'nhsNoIngredientData',[]],
 [/^no ingredient data( in the source)?$/,'noIngredientData',[]],
 [/^more than one pharmaceutical element in the product \(for example two different tablets\); not yet compared$/,'multiElement',[]],
 [/^ingredient rows are not linked one-to-one in the source$/,'rowsNotLinked',[]],
 [/^the source gives the amount only as a different substance \((.+)\); not yet compared$/,'otherSubstance',['x']],
 [/^strength not readable: (.+)$/,'strengthNotReadable',['x']],
 [/^no form in the NHS source$/,'nhsNoForm',[]],
 [/^no form in the source$/,'noForm',[]],
 [/^marked invalid in the NHS source$/,'nhsInvalid',[]],
 [/^an ingredient has no amount or unit$/,'ingredientNoAmount',[]],
 [/^substance not declared in the register$/,'substanceNotDeclared',[]],
 [/^form not declared in the register$/,'formNotDeclared',[]],
 [/^substance text needs review \(contains a comma, plus sign or "E"\)$/,'substanceTextReview',[]],
 [/^strength not read$/,'strengthNotRead',[]],
 [/^number of amounts differs from number of substances$/,'amountsCountDiffers',[]],
 [/^not assessed$/,'notAssessed',[]],
 [/^a substance name is not yet standardised$/,'substanceNotStandardised',[]],
 [/^the form is not yet standardised$/,'formNotStandardised',[]],
 [/^the form is outside the standard list$/,'formOutsideList',[]],
 [/^an amount or unit is missing$/,'amountMissing',[]],
 [new RegExp('^pairing of amounts to substances not stated by the '+C+' source$'),'pairing',['c']],
 [/^a different salt is named by each source; both amounts refer to the same base$/,'saltDiffSameBase',[]],
 [/^the two sources express the amount on different bases \(salt or base\)$/,'differentBases',[]],
 [/^the salts named differ, and neither source states whether the amount is of the salt or the base$/,'saltsDifferNeither',[]],
 [new RegExp('^the salts named differ, and the '+C+' source does not state whether the amount is of the salt or the base$'),'saltsDiffer',['c']],
 [/^release wording differs: (.+) and (.+)$/,'releaseDiffers',['x','y']],
 [/^the unit is named differently by the two sources \(unit and IU\)$/,'unitNamed',[]],
 [/^one source gives the strength as a percentage; compared on the basis 1% = 10 mg per gram or per ml$/,'percentage',[]],
 [/^the form as supplied differs \((.+) and (.+)\): one is supplied to be made up before use$/,'madeUp',['x','y']],
 [new RegExp('^strength read from the end of the pack description in the '+C+' source$'),'strengthEnd',['c']],
 [new RegExp('^the '+C+' source writes the amount with a full stop that can mean thousands or a decimal; it was read with computer assistance$'),'fullStop',['c']],
 [/^route not stated by either source$/,'routeNeither',[]],
 [new RegExp('^route not stated by the '+C+' source$'),'routeNot',['c']],
 [/^same salt named by both; neither source states whether the amount is of the salt or the base$/,'sameSaltNeither',[]],
 [new RegExp('^same salt named by both; the '+C+' source does not state whether the amount is of the salt or the base$'),'sameSalt',['c']],
];
function countryName(code:string,lang:string){try{return new Intl.DisplayNames([lang],{type:'region'}).of(code)||code;}catch{return code;}}
export function atlasPhrase(text:string,lang:string):string{
 const table=(reasons as Record<string,Record<string,string>>)[lang];
 if(!table)return text;
 for(const [pattern,key,slots] of PHRASES){
  const m=text.match(pattern);if(!m)continue;
  const template=table[key];if(!template)return text;
  let out=template;slots.forEach((slot,i)=>{const value=slot==='c'?countryName(m[i+1],lang):key==='releaseDiffers'?atlasRelease(m[i+1],lang):m[i+1];out=out.replace('{'+slot+'}',value);});
  return out;
 }
 return text;
}

// Standard form, route and release words of the Atlas (medicea_search vocabulary, read 6 December 2026: 84 forms,
// 67 routes, 4 release words), shown in the reader's language. The Atlas may add values at any time: a value not
// in these lists is shown as the Atlas sent it. "other" is never shown: the register's own wording is shown instead.
const FORMS='tablet|effervescent tablet|dispersible tablet|orodispersible tablet|chewable tablet|sublingual tablet|buccal tablet|capsule|chewable capsule|powder|effervescent powder|granules|oral solution|oral suspension|oral drops|syrup|oral spray|solution for injection|powder for injection|concentrate for infusion|cream|ointment|gel|lotion|eye drops|ear drops|nasal spray|inhaler|suppository|transdermal patch|lozenge|suspension for injection|emulsion for injection|dispersion for injection|emulsion for infusion|implant|intrauterine delivery system|vaginal ring|pessary|shampoo|cutaneous solution|cutaneous suspension|cutaneous emulsion|cutaneous spray|cutaneous powder|cutaneous stick|foam|paste|medicated plaster|impregnated dressing|medicated nail lacquer|collodion|bath additive|nasal drops|nebuliser solution|nebuliser suspension|inhalation vapour|medicinal gas|mouthwash|gargle|oromucosal solution|medicated chewing gum|orodispersible film|buccal film|toothpaste|enema|irrigation solution|intravesical solution|solution for haemodialysis or haemofiltration|solution for peritoneal dialysis|solution for organ preservation|radiopharmaceutical kit|radionuclide generator|ophthalmic insert|medicated sponge|tissue sealant|herbal tea|oral gel|oral paste|oral emulsion|dental solution|eye ointment|eye gel|oral or injectable solution'.split('|');
const ROUTES='oral|sublingual|buccal|topical|transdermal|ophthalmic|otic|nasal|inhalation|rectal|vaginal|intravenous|intramuscular|subcutaneous|intradermal|intrathecal|epidural|intravitreal|intraocular|intracameral|subconjunctival|intravesical|intraarticular|periarticular|intraarterial|intracardiac|intracoronary|intraosseous|intraperitoneal|intrapleural|intralesional|intratumoral|peritumoral|intracavernous|intrauterine|endocervical|intracerebroventricular|intracisternal|intradiscal|intralymphatic|intraglandular|perineural|infiltration|submucosal|dental|gingival|periodontal|oromucosal|oropharyngeal|laryngopharyngeal|endotracheopulmonary|gastroenteral|intestinal|urethral|haemodialysis|extracorporeal|implantation|iontophoresis|epilesional|intraserosal|intradural|intrasternal|intraventricular cardiac|intrabursal|intraepidermal|scalp|nail'.split('|');
const RELEASES=['immediate','prolonged','delayed','modified'];
const TERMS:Record<string,string[]>={...terms1,...terms2,...terms3,...terms4};
function term(list:string[],offset:number,value:string,lang:string){const i=list.indexOf(value);const t=TERMS[lang];return i>=0&&t?.[offset+i]||value;}
export const atlasForm=(value:string,lang:string)=>term(FORMS,0,value,lang);
export const atlasRoute=(value:string,lang:string)=>term(ROUTES,FORMS.length,value,lang);
export const atlasRelease=(value:string,lang:string)=>term(RELEASES,FORMS.length+ROUTES.length,value,lang);
export const ATLAS_TERM_COUNT=FORMS.length+ROUTES.length+RELEASES.length;
