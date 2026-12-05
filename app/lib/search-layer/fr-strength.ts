// Reads a French register strength that is given in two separate fields: the amount ("1,00 mg") and the
// reference quantity it applies to ("un comprimé", "100 ml de solution", "une ampoule de 2 ml").
// Fixed patterns only, no AI, nothing guessed: anything that is not plainly "number + unit" is reported as not readable.
export type FrStrength={status:string;amount?:number;unit?:string;per_amount?:number|null;per_unit?:string|null;reference_kind?:string};

const UNITS:Record<string,string>={mg:'mg',g:'g',kg:'kg',microgrammes:'microgram',microgramme:'microgram','µg':'microgram','μg':'microgram',mcg:'microgram',ng:'ng',nanogrammes:'ng',
 ml:'ml',l:'l',ui:'IU','u.i.':'IU','unités':'unit','unité':'unit','%':'%','pour cent':'%'};
const MEASURES:Record<string,string>={ml:'ml',l:'l',g:'g',mg:'mg',kg:'kg'};

// "1 000 000" (space as thousands separator) and "0,5" (decimal comma) are the French conventions. A full stop followed by
// exactly three digits could be a thousands separator or a decimal point, so it is refused.
export function readFrenchNumber(text:string):number|null{
 const t=text.replace(/[  ]/g,' ').trim();
 if(!/^[0-9]+( [0-9]{3})*([.,][0-9]+)?$/.test(t))return null;
 if(/\.[0-9]{3}$/.test(t)&&!t.includes(','))return null;
 const n=Number(t.replace(/ /g,'').replace(',','.'));
 return Number.isFinite(n)&&n>0?n:null;
}
const firstWord=(t:string)=>t.normalize('NFD').replace(/[̀-ͯ]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim().split(' ')[0]||'';

export function parseFrenchStrength(strengthRaw:string|null,referenceRaw:string|null,element:string|null,form:string|null):FrStrength{
 const s=(strengthRaw||'').replace(/[  ]/g,' ').replace(/\s+/g,' ').trim();
 const r=(referenceRaw||'').replace(/[  ]/g,' ').replace(/\s+/g,' ').trim().toLowerCase();
 if(!s)return {status:'no amount stated'};
 const m=s.toLowerCase().match(/^([0-9][0-9 .,]*?) ?(mg|g|kg|microgrammes?|µg|μg|mcg|ng|nanogrammes|ml|l|ui|u\.i\.|unités?|%|pour cent)$/);
 if(!m)return {status:'amount is not a plain number and unit'};
 const amount=readFrenchNumber(m[1]);
 if(amount===null)return {status:'number not readable without doubt'};
 const unit=UNITS[m[2]];
 if(unit==='%')return {status:'ok',amount,unit,per_amount:null,per_unit:null,reference_kind:'percentage'};
 if(!r)return {status:'no reference quantity stated'};
 // "100 g de pommade", "1 ml", "5 ml de solution buvable": the amount is in a measured quantity.
 let q=r.match(/^([0-9][0-9 .,]*?) ?(ml|l|g|mg|kg)( (de |d')?[^0-9]*)?$/);
 if(q){const n=readFrenchNumber(q[1]);if(n===null)return {status:'reference number not readable without doubt'};
  return {status:'ok',amount,unit,per_amount:n,per_unit:MEASURES[q[2]],reference_kind:'measured quantity'};}
 // "une ampoule de 2 ml", "un flacon de 5 ml de solution": one container holding a stated volume.
 q=r.match(/^(un|une|1) ([^0-9]+?) (de )?([0-9][0-9 .,]*?) ?(ml|l)( (de |d')?[^0-9]*)?$/);
 if(q){const n=readFrenchNumber(q[4]);if(n===null)return {status:'reference number not readable without doubt'};
  return {status:'ok',amount,unit,per_amount:n,per_unit:MEASURES[q[5]],reference_kind:'container of a stated volume'};}
 // "un comprimé", "une gélule", "un flacon", "une dose": one of something, no number.
 q=r.match(/^(un|une|1) ([^0-9]+)$/);
 if(q){const noun=q[2].trim(),w=firstWord(noun);
  if(w&&(w===firstWord(element||'')||w===firstWord(form||'')))return {status:'ok',amount,unit,per_amount:null,per_unit:null,reference_kind:'one unit of the form'};
  return {status:'ok',amount,unit,per_amount:1,per_unit:noun,reference_kind:'one of a named item'};}
 return {status:'reference quantity not in a readable pattern'};
}
