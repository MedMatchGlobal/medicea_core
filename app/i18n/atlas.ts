// Wording of the medicéa Atlas results. English approved by the owner on 6 December 2026, then translated into the
// other 24 app languages (not reviewed by native speakers). A missing key or language falls back to English.
import labels from './atlas-labels.json';
import reasons from './atlas-reasons.json';

const en=labels.en;
export type AtlasCopy=Record<keyof typeof en,string>;
export const atlasCopy=(lang:string):AtlasCopy=>({...en,...((labels as Record<string,Partial<AtlasCopy>>)[lang]||{})});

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
  let out=template;slots.forEach((slot,i)=>{const value=slot==='c'?countryName(m[i+1],lang):m[i+1];out=out.replace('{'+slot+'}',value);});
  return out;
 }
 return text;
}
