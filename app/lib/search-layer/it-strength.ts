// Reads the strength written at the start of an Italian (AIFA) pack description.
// Fixed written patterns only. Anything that does not fit exactly is returned as "not readable"
// with a reason; nothing is guessed. Every number returned appears literally in `matched`.
export type Amount={amount:string;unit:string;per_amount:string|null;per_unit:string|null};
export type Parsed={status:string;pattern:string|null;amounts:Amount[];matched:string|null};

const UNIT_ALIASES:Record<string,string>={DOSE:'dose',EROGAZIONE:'dose',SPRUZZO:'dose',INALAZIONE:'dose',ORA:'hour',ORE:'hour',H:'hour',MG:'mg',G:'g',MCG:'mcg',MICROGRAMMI:'mcg',MICROGRAMMO:'mcg',NANOGRAMMI:'ng',NG:'ng',ML:'ml',L:'l',UI:'IU','U.I.':'IU',IU:'IU',U:'units',MEQ:'mEq',MMOL:'mmol','%':'%'};
const UNIT_RE='(?:MICROGRAMMI|MICROGRAMMO|NANOGRAMMI|EROGAZIONE|INALAZIONE|SPRUZZO|U\\.I\\.|MMOL|DOSE|MCG|MEQ|ORA|ORE|MG|ML|NG|UI|IU|G|L|U|H|%)';
const NUM_RE='[0-9]+(?:[.,][0-9]+)?';
const TOKEN=new RegExp(`^\\s*(${NUM_RE})?\\s*(${UNIT_RE})?`);
const VOLUME=new Set(['ml','l']);
// Words that can only be the "per" part of a strength (per dose, per hour), never an amount.
const PER_ONLY=new Set(['dose','hour']);

// "12,5" -> "12.5"; "0.5" -> "0.5"; "8.000" is ambiguous in Italian (eight thousand or eight) -> null.
export function readNumber(raw:string):string|null{
 if(raw.includes(','))return raw.replace(',','.');
 const m=raw.match(/^([0-9]+)\.([0-9]+)$/);
 if(m&&m[2].length===3&&m[1]!=='0')return null;
 return raw;
}

function fail(status:string):Parsed{return {status,pattern:null,amounts:[],matched:null};}

function parseLeading(description:string):Parsed{
 const text=String(description||'').toUpperCase().replace(/^[^0-9A-Z]+/,'');
 if(!/^[0-9]/.test(text))return fail('no amount at the start');
 // Take tokens separated by "/" or "+" for as long as they are number/unit tokens.
 type Tok={num:string|null;unit:string|null;sep:string|null};
 const toks:Tok[]=[];let rest=text,consumed=0,sep:string|null=null,dangling=false;
 for(let i=0;i<12;i++){
  const m=rest.match(TOKEN);
  if(!m||(!m[1]&&!m[2]))break;
  const after=rest.slice(m[0].length);
  // A unit must end at a word boundary ("MG" yes, "MGX" or "G" inside "GOCCE" no).
  if(m[2]&&/^[A-Z0-9]/.test(after)&&m[2]!=='%')break;
  if(!m[2]&&!/^\s*[\/]/.test(after))break; // a bare number is only allowed in "32/12,5 MG"
  toks.push({num:m[1]||null,unit:m[2]||null,sep});
  consumed+=m[0].length;rest=after;
  const s=rest.match(/^\s*([\/+])/);
  if(!s){sep=null;break;}
  sep=s[1];consumed+=s[0].length;rest=rest.slice(s[0].length);
  dangling=true;
  const peek=rest.match(TOKEN);
  if(!peek||(!peek[1]&&!peek[2]))break;
  dangling=false;
 }
 if(!toks.length||!toks[0].num)return fail('no amount at the start');
 if(dangling)return fail('what follows "/" or "+" is not a recognised amount or unit');
 const matched=text.slice(0,consumed).replace(/\s*[\/+]\s*$/,'').trim();
 // Shared unit: "32/12,5 MG" - numbers without a unit take the unit of the next token that has one.
 let pattern='amount and unit';
 for(let i=toks.length-1;i>=0;i--)if(toks[i].num&&!toks[i].unit){
  const next=toks.slice(i+1).find(t=>t.unit&&t.num);
  if(!next||toks[i+1]?.sep!=='/')return fail('a number has no unit');
  toks[i].unit=next.unit;pattern='shared unit';
 }
 // Groups are separated by "+"; inside a group "/" separates amounts, and a final volume or bare unit is the "per".
 const groups:Tok[][]=[[]];
 for(const t of toks){if(t.sep==='+')groups.push([]);groups[groups.length-1].push(t);}
 const amounts:Amount[]=[];
 for(const g of groups){
  let per:Tok|null=null;
  const last=g[g.length-1],lastUnit=UNIT_ALIASES[last.unit||''];
  if(g.length>1&&(!last.num||VOLUME.has(lastUnit)||PER_ONLY.has(lastUnit))){per=last;g.pop();}
  if(!g.length)return fail('no amount before the "per" quantity');
  for(const t of g){
   if(!t.num||!t.unit)return fail('a unit has no number');
   const unit=UNIT_ALIASES[t.unit];
   if(PER_ONLY.has(unit))return fail('no amount at the start');
   if(VOLUME.has(unit))return fail('a volume, not a strength');
   const amount=readNumber(t.num);
   if(amount===null)return fail('number format is ambiguous (thousands or decimal)');
   let per_amount:string|null=null,per_unit:string|null=null;
   if(per){per_unit=UNIT_ALIASES[per.unit||''];per_amount=per.num?readNumber(per.num):'1';
    if(per_amount===null)return fail('number format is ambiguous (thousands or decimal)');
    pattern=pattern==='shared unit'?pattern:'amount per quantity';}
   amounts.push({amount,unit,per_amount,per_unit});
  }
 }
 if(/^\s*\(/.test(rest))return fail('a second amount follows in brackets');
 return {status:'ok',pattern,amounts,matched};
}

// When no strength is written at the start, accept ONE amount in mg or micrograms stated later in the description
// (for example "60 COMPRESSE IN BLISTER PVC/AL DA 7.5 MG"). Two or more such amounts, or an amount that is part of a
// concentration ("/"), are refused. Grams are not accepted here because they are usually the weight of the pack.
function parseLater(description:string):Parsed|null{
 const text=String(description||'').toUpperCase();
 const re=/(^|[^0-9A-Z.,\/])([0-9]+(?:[.,][0-9]+)?)\s*(MG|MCG|MICROGRAMMI|MICROGRAMMO)(?![A-Z0-9])(?!\s*\/)/g;
 const found:RegExpExecArray[]=[];let m:RegExpExecArray|null;
 while((m=re.exec(text)))found.push(m);
 if(found.length!==1)return null;
 const amount=readNumber(found[0][2]);
 if(amount===null)return {status:'number format is ambiguous (thousands or decimal)',pattern:null,amounts:[],matched:null};
 return {status:'ok',pattern:'amount stated later in the description',amounts:[{amount,unit:UNIT_ALIASES[found[0][3]],per_amount:null,per_unit:null}],matched:(found[0][2]+' '+found[0][3])};
}
export function parseItalianStrength(description:string):Parsed{
 const first=parseLeading(description);
 if(first.status!=='no amount at the start')return first;
 return parseLater(description)||first;
}
