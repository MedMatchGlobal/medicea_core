'use client';
import {useEffect,useMemo,useState} from 'react';
import MedicineNextSteps from './MedicineNextSteps';
import HumanMedicineLeaflet from './HumanMedicineLeaflet';
import {atlasCopy,atlasPhrase,atlasForm,atlasRoute} from '../i18n/atlas';
import {originChoiceCopy} from '../i18n/origin-choice';
import {nearMatchCopy} from '../i18n/near-match';

// The Atlas country list, tried up to three times: a failed first call must not send an Atlas search to the web.
const atlasCountriesFetch=async():Promise<Response>=>{let last:Response|null=null;for(let i=0;i<3;i++){try{const r=await fetch('/api/atlas/countries');if(r.ok)return r;last=r;}catch{}await new Promise(w=>setTimeout(w,1500));}return last||new Response(null,{status:503});};


type Row=Record<string,any>;
const stated=(v:unknown)=>v!==null&&v!==undefined&&v!=='not stated'&&v!=='none'&&v!=='unknown'&&v!=='';
const httpsUrl=(v:unknown)=>{try{const u=new URL(String(v));return u.protocol==='https:'?u.href:null;}catch{return null;}};
// One line per ingredient, exactly as the register states it. Nothing is filled in.
// Controlled medicines: the same fixed name list the web-search near-matches use (owner's design of 4 Dec 2026).
const CONTROLLED=/codein|morphin|oxycod|tramadol|fentanyl|methadon|buprenorph|hydrocod|dihydrocodein|tapentadol|diazepam|lorazepam|alprazolam|zolpidem|zopiclon|methylphenidat|amfetamin|amphetamin|dexamfetamin|pregabalin|gabapentin/;
const atlasCode=(country:string)=>{const names:Record<string,string>={'united kingdom':'GB',italy:'IT',france:'FR'};const t=String(country||'').trim();return /^[A-Za-z]{2}$/.test(t)?t.toUpperCase():names[t.toLowerCase()]||t;};
// One plain line per difference: values exactly as the two registers state them.
function nearLine(d:Row,near:Record<string,string>,lang:string):string{
 if(d.type==='strength')return `${d.name}: ${d.yours} (${near.yours}) → ${d.thisOne} (${near.thisOne})`;
 if(d.type==='missing')return `${d.name}: ${near.notIn}`;
 if(d.type==='extra')return `${d.name}${d.thisOne?' '+d.thisOne:''}: ${near.extraIn}`;
 if(d.type==='form')return `${atlasForm(String(d.yours),lang)} (${near.yours}) → ${atlasForm(String(d.thisOne),lang)} (${near.thisOne})`;
 if(d.type==='route')return `${atlasRoute(String(d.yours),lang)} (${near.yours}) → ${atlasRoute(String(d.thisOne),lang)} (${near.thisOne})`;
 return '';
}
// Equivalents shown (owner, 8 Dec 2026): at most 50, closest first. The Atlas gives no numeric score, so the order uses
// only what it states: full equivalence before partial, then fewer listed differences (products no longer marketed
// are removed by the server), then over-the-counter, pharmacy-only, prescription-only, then name. Counts above the list cover every product found.
const SHOW_LIMIT=50;
// With 5 or more fully equivalent products, partly equivalent ones are not shown at all (owner, 8 Dec 2026).
const FULL_ENOUGH=5;
const shownMatches=(rows:Row[])=>rows.filter(r=>r.match==='full').length>=FULL_ENOUGH?rows.filter(r=>r.match==='full'):rows;
const LEGAL_RANK:Record<string,number>={'over-the-counter':0,'pharmacy-only':1,'prescription-only':2};
function rankMatches(rows:Row[]){return rows.map((row,i)=>({row,i})).sort((a,b)=>
 (a.row.match==='full'?0:1)-(b.row.match==='full'?0:1)||
 (Array.isArray(a.row.differences)?a.row.differences.length:0)-(Array.isArray(b.row.differences)?b.row.differences.length:0)||
 (a.row.marketing_status==='not marketed'?1:0)-(b.row.marketing_status==='not marketed'?1:0)||
 (LEGAL_RANK[String(a.row.legal_status)]??3)-(LEGAL_RANK[String(b.row.legal_status)]??3)||
 String(a.row.brand_name).localeCompare(String(b.row.brand_name))||a.i-b.i).map(x=>x.row);}
// Country names in the reader's language (owner, 8 Dec 2026): "Italy" becomes "Italia", "Italië"… The page receives
// English names; they are matched to their two-letter code, then named with the browser's own country names.
let EN_CODES:Record<string,string>|null=null;
function localCountry(name:string,lang:string):string{
 try{
  if(!EN_CODES){EN_CODES={};const en=new Intl.DisplayNames(['en'],{type:'region'});for(let a=65;a<91;a++)for(let b=65;b<91;b++){const code=String.fromCharCode(a,b);const n=en.of(code);if(n&&n!==code)EN_CODES[n.toLowerCase()]=code;}}
  const t=String(name||'').trim();const code=/^[A-Za-z]{2}$/.test(t)?t.toUpperCase():EN_CODES[t.toLowerCase()];
  return code?new Intl.DisplayNames([lang],{type:'region'}).of(code)||t:t;
 }catch{return name;}
}
// The brand inside translated wording, shown as the coloured medicéa® mark (brand rule).
function BrandedText({text}:{text:string}){return <>{text.split(/(medicéa®)/g).map((part,i)=>part==='medicéa®'?<bdi key={i} dir="ltr"><span className="brand1">medi</span><span className="brand2">céa</span>®</bdi>:part)}</>;}
// medicéa leaflet summary for one Atlas product (owner decision, 6 Dec 2026). A saved summary is shown free; a new one is
// written only after the person confirms that it uses one search. The register's own document links go first.
function AtlasLeaflet({row,countryName,lang,copy,unavailable}:{row:Row;countryName:string;lang:string;copy:ReturnType<typeof atlasCopy>;unavailable:string}){
 const [state,setState]=useState<'idle'|'checking'|'confirm'|'writing'|'done'|'error'|'limit'>('idle');
 const [text,setText]=useState('');const [saved,setSaved]=useState(false);
 const strength=(i:Row)=>[stated(i.amount)?`${i.amount} ${stated(i.unit)?i.unit:''}`.trim():'not stated',stated(i.per_amount)?`per ${i.per_amount}${stated(i.per_unit)?' '+i.per_unit:''}`:''].filter(Boolean).join(' ');
 const selectedProduct={productName:String(row.brand_name),form:String(row.form||'not stated'),route:String(row.route||'not stated'),release:String(row.release||'not stated'),
  ingredients:(row.ingredients||[]).map((i:Row)=>({name:String(i.name&&i.name!=='not stated'?i.name:i.source_name||''),strength:strength(i)})),
  sources:[httpsUrl(row.leaflet_url),httpsUrl(row.smpc_url)].filter(Boolean)};
 // The supply classification the register states, shown inside the summary's Legal Classification with the
 // line naming where it came from (owner approved 8 December 2026). Nothing is shown when the register
 // itself does not state one: the summary then says only what the document said.
 const registerLegal=row.legal_status==='over-the-counter'?{status:copy.otc,source:copy.fromAtlas}
  :row.legal_status==='pharmacy-only'?{status:copy.pharmacy,source:copy.fromAtlas}
  :row.legal_status==='prescription-only'?{status:copy.prescription,source:copy.fromAtlas}
  :row.legal_status==='varies by pack'?{status:copy.variesByPack,source:copy.fromAtlas}:undefined;
 async function ask(confirmed:boolean){
  setState(confirmed?'writing':'checking');
  try{const r=await fetch('/api/atlas/leaflet',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({selectedProduct,drugName:String(row.brand_name),originCountry:countryName,lang,confirmed})});
   const d=await r.json().catch(()=>null);
   if(r.status===429){setState('limit');return;}
   const written=typeof d?.leaflet_text==='string'?d.leaflet_text:typeof d?.leaflet?.leaflet_text==='string'?d.leaflet.leaflet_text:'';
   if(r.ok&&written.trim()){setText(written);setSaved(!!d.saved);setState('done');return;}
   if(r.ok&&d?.needsConfirmation){setState('confirm');return;}
   setState('error');
  }catch{setState('error');}
 }
 return <div className="atlas-leaflet">
  {state==='idle'&&<button type="button" className="pill pill--blue" onClick={()=>text?setState('done'):ask(false)}><BrandedText text={text?copy.leafletShow:copy.leafletButton}/></button>}
  {state==='checking'&&<p role="status">{copy.loading}</p>}
  {state==='confirm'&&<div className="atlas-confirm" role="dialog" aria-labelledby={'lc-'+row.variant_id}><p id={'lc-'+row.variant_id}><strong><BrandedText text={copy.leafletConfirmTitle}/></strong></p><p>{copy.leafletConfirmBody}</p>
   <div className="leaflet-actions"><button type="button" className="pill pill--blue" onClick={()=>ask(true)}>{copy.leafletConfirm}</button><button type="button" className="clear-search" onClick={()=>setState('idle')}>{copy.cancel}</button></div></div>}
  {state==='writing'&&<p role="status"><strong>{copy.leafletWriting}</strong></p>}
  {state==='limit'&&<p role="alert">{copy.leafletLimit}</p>}
  {state==='error'&&<p role="alert">{unavailable} {copy.leafletSavedNote}</p>}
  {state==='done'&&<>{/* Close button above and below the summary (owner, 8 Dec 2026). */}
   <div className="leaflet-actions"><button type="button" className="clear-search" onClick={()=>setState('idle')}><BrandedText text={copy.leafletClose}/></button></div>
   {saved&&<p className="search-note">{copy.leafletSavedNote}</p>}<HumanMedicineLeaflet text={text} lang={lang} registerLegal={registerLegal}/>
   <div className="leaflet-actions"><button type="button" className="clear-search" onClick={()=>setState('idle')}><BrandedText text={copy.leafletClose}/></button></div></>}
 </div>;
}
// An amount the register gives without saying which substance it belongs to, e.g. {amount:'500',unit:'mg'} → "500 mg".
const unpairedText=(a:unknown):string=>{if(a&&typeof a==='object'){const x=a as Row;return [x.amount,x.unit,x.per_amount?`per ${x.per_amount}${x.per_unit?' '+x.per_unit:''}`:''].filter(v=>v!==null&&v!==undefined&&v!=='').join(' ');}return String(a??'');};
export function ingredientLine(i:Row,copy:{amountNotStated:string;per:string}):string{
 const name=String(i.name&&i.name!=='not stated'?i.name:i.source_name||'');
 const salt=stated(i.salt)?` (${i.salt})`:'';
 const amount=stated(i.amount)?`${i.amount} ${stated(i.unit)?i.unit:''}`.trim():copy.amountNotStated;
 const per=stated(i.per_amount)?` ${copy.per} ${i.per_amount}${stated(i.per_unit)?' '+i.per_unit:''}`:stated(i.per_unit)?` ${copy.per} ${i.per_unit}`:'';
 return `${name}${salt}: ${amount}${per}`;
}
const identity=(r:Row)=>[String(r.brand_name).toLowerCase(),String(r.form),JSON.stringify((r.ingredients||[]).map((i:Row)=>[i.name,i.salt,i.amount,i.unit,i.per_amount,i.per_unit]))].join('|');
// The register lists the same product once per supplier (parallel imports). They are shown as one entry with its suppliers.
export function groupVariants(rows:Row[]):{row:Row;companies:string[]}[]{
 const groups=new Map<string,{row:Row;companies:string[]}>();
 for(const r of rows){const key=identity(r),g=groups.get(key);const company=stated(r.company)?String(r.company):'';
  if(g){if(company&&!g.companies.includes(company))g.companies.push(company);if(g.row.company_role!=='authorisation holder'&&r.company_role==='authorisation holder')g.row=r;}
  else groups.set(key,{row:r,companies:company?[company]:[]});}
 return [...groups.values()].sort((a,b)=>Number(b.row.comparable===true)-Number(a.row.comparable===true)||String(a.row.brand_name).localeCompare(String(b.row.brand_name),undefined,{numeric:true}));
}
// The optional dosage box narrows the list only when it clearly matches something; otherwise every product is shown.
export function narrowByDosage<T extends {row:Row}>(groups:T[],dosage:string):T[]{
 const numbers=(dosage.match(/\d+(?:[.,]\d+)?/g)||[]).map(n=>Number(n.replace(',','.')));
 if(!numbers.length)return groups;
 const hit=groups.filter(g=>numbers.every(n=>(g.row.ingredients||[]).some((i:Row)=>Number(i.amount)===n)||(g.row.amounts_unpaired||[]).some((a:unknown)=>Number((a as Row)?.amount)===n||unpairedText(a).includes(String(n)))));
 return hit.length?hit:groups;
}
function Product({row,companies,copy,lang}:{row:Row;companies?:string[];copy:ReturnType<typeof atlasCopy>;lang:string}){
 const legal=row.legal_status==='over-the-counter'?copy.otc:row.legal_status==='pharmacy-only'?copy.pharmacy:row.legal_status==='prescription-only'?copy.prescription:row.legal_status==='varies by pack'?copy.variesByPack:copy.legalNotStated;
 const company=companies&&companies.length>1?copy.suppliers.replace('{count}',String(companies.length)):stated(row.company)?String(row.company):'';
 return <>
  <h4>{row.brand_name}{company?` (${company})`:''}</h4>
  <ul>{(row.ingredients||[]).map((i:Row,index:number)=><li key={index}>{ingredientLine(i,copy)}</li>)}</ul>
  {Array.isArray(row.amounts_unpaired)&&row.amounts_unpaired.length>0&&<p className="search-note">{copy.unpaired.replace('{amounts}',row.amounts_unpaired.map(unpairedText).join(', '))}</p>}
  <p>{[stated(row.form)&&row.form!=='other'?atlasForm(String(row.form),lang):row.form_source,stated(row.route)&&row.route!=='other'?atlasRoute(String(row.route),lang):row.route==='other'?row.route_source:''].filter(stated).join(' · ')}</p>
  <p className="atlas-badges"><span className={`atlas-badge atlas-legal-${String(row.legal_status).replace(/[^a-z]/g,'')}`}>{legal}</span>{row.marketing_status==='not marketed'&&<span className="atlas-badge atlas-warn">{copy.notMarketed}</span>}</p>
 </>;
}
function Links({row,copy}:{row:Row;copy:ReturnType<typeof atlasCopy>}){
 const leaflet=httpsUrl(row.leaflet_url),smpc=httpsUrl(row.smpc_url);
 if(!leaflet&&!smpc)return null;
 return <p className="atlas-links">{leaflet&&<a className="pill pill--blue" href={leaflet} target="_blank" rel="noopener noreferrer">{copy.officialLeaflet}</a>}{smpc&&<a className="clear-search" href={smpc} target="_blank" rel="noopener noreferrer">{copy.officialProfessional}</a>}<small>{copy.unverifiedLink}</small></p>;
}
function Source({row,copy}:{row:Row;copy:ReturnType<typeof atlasCopy>}){
 return <p className="search-note">{copy.source}: {row.source_name}{stated(row.source_date)?' · '+copy.published.replace('{date}',String(row.source_date)):''}{stated(row.source_retrieved)?' · '+copy.retrieved.replace('{date}',String(row.source_retrieved)):''}</p>;
}
async function post(url:string,body:unknown){const response=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});const data=await response.json().catch(()=>null);if(!response.ok||!data)throw new Error(data?.error||'ATLAS_UNAVAILABLE');return data;}

export default function AtlasSearch({mode,origin,target,name,dosage,lang,attribution,onFind}:{
 mode:'international'|'generic'|'leaflet';origin:string;target:string;name:string;dosage:string;lang:string;
 attribution:Record<string,string>;onFind:(country:string,medicine:string,service:'pharmacy'|'gp')=>void;
}){
 const copy=atlasCopy(lang),choice=originChoiceCopy(lang),nearCopy=nearMatchCopy(lang);
 const destination=mode==='international'?target:origin;
 const [variants,setVariants]=useState<Row[]|null>(null);const [truncated,setTruncated]=useState(false);
 const [chosen,setChosen]=useState<{row:Row;companies:string[]}|null>(null);
 const [matches,setMatches]=useState<Row[]|null>(null);const [moreMatches,setMoreMatches]=useState(false);const [near,setNear]=useState<Row[]>([]);
 const [error,setError]=useState('');const [open,setOpen]=useState<string|null>(null);
 // The destination's official language, from the Atlas (v1_countries.pharmacist_languages), preselected in the
 // pharmacist conversation when the country has exactly one. Several official languages: nothing is preselected.
 const [officialLanguage,setOfficialLanguage]=useState<Record<string,string>>({});
 useEffect(()=>{let live=true;atlasCountriesFetch().then(r=>r.ok?r.json():null).then(d=>{if(!live||!Array.isArray(d?.countries))return;
  setOfficialLanguage(Object.fromEntries(d.countries.filter((c:any)=>Array.isArray(c.pharmacist_languages)&&c.pharmacist_languages.length===1).map((c:any)=>[c.country,String(c.pharmacist_languages[0])])));}).catch(()=>{});
  return()=>{live=false;};},[]);
 useEffect(()=>{let live=true;setVariants(null);setChosen(null);setMatches(null);setError('');
  post('/api/atlas/variants',{country:origin,name}).then(d=>{if(!live)return;setVariants(d.rows||[]);setTruncated(!!d.truncated);}).catch(()=>{if(live)setError(copy.unavailable);});
  return()=>{live=false;};
 // eslint-disable-next-line react-hooks/exhaustive-deps
 },[origin,name]);
 const groups=useMemo(()=>variants?narrowByDosage(groupVariants(variants),dosage):[],[variants,dosage]);
 function choose(group:{row:Row;companies:string[]}){
  setChosen(group);setMatches(null);setNear([]);setError('');setOpen(null);
  if(mode==='leaflet'||group.row.comparable!==true){setMatches([]);return;}
  post('/api/atlas/equivalents',{variantId:group.row.variant_id,destination:mode==='international'?target:undefined})
   .then(d=>{setMatches(d.rows||[]);setNear(Array.isArray(d.near)?d.near:[]);setMoreMatches(!!d.truncated);}).catch(()=>setError(copy.unavailable));
 }
 const reason=(row:Row)=>copy.notComparable.replace('{reason}',atlasPhrase(stated(row.not_comparable_reason)?String(row.not_comparable_reason):'not stated',lang));
 return <section className="atlas-results" aria-live="polite">
  <p className="atlas-note">{copy.fromAtlas}</p>
  {error&&<p role="alert"><strong>{error}</strong></p>}
  {!variants&&!error&&<p role="status"><strong>{copy.loading}</strong></p>}
  {variants&&!chosen&&<>
   {groups.length===0?<p>{copy.noVariants.replace('{country}',localCountry(origin,lang))}</p>:<><h3>{choice.title}</h3><p>{choice.body}</p></>}
   {truncated&&<p className="search-note">{copy.truncated}</p>}
   {groups.map(group=><article className="medicine-result-card" key={group.row.variant_id}>
    <Product row={group.row} companies={group.companies} copy={copy} lang={lang}/>
    {group.row.comparable!==true&&mode!=='leaflet'&&<p className="search-note">{reason(group.row)}</p>}
    <button className="pill pill--blue" onClick={()=>choose(group)}>{mode==='leaflet'?copy.choose:group.row.comparable===true?choice.choose:copy.choose}</button>
   </article>)}
  </>}
  {chosen&&<>
   <section className="medicine-result-card" aria-label={copy.chosen}>
    <p className="results-kicker" style={{margin:0,fontWeight:700}}>{copy.chosen}</p>
    <Product row={chosen.row} companies={chosen.companies} copy={copy} lang={lang}/>
    <Links row={chosen.row} copy={copy}/>
    {chosen.row.comparable===true||mode==='leaflet'?<AtlasLeaflet key={'l'+chosen.row.variant_id} row={chosen.row} countryName={origin} lang={lang} copy={copy} unavailable={nearCopy.summaryUnavailable}/>:null}
    {chosen.row.comparable!==true&&mode!=='leaflet'&&<p><strong>{reason(chosen.row)}</strong></p>}
    <Source row={chosen.row} copy={copy}/>
    <button className="clear-search" onClick={()=>{setChosen(null);setMatches(null);}}>{copy.change}</button>
   </section>
   {mode!=='leaflet'&&chosen.row.comparable===true&&<>
    <h3 className="atlas-section-title">{(mode==='international'?copy.foundIn:copy.genericsIn).replace('{country}',localCountry(destination,lang))}</h3>
    {matches&&(matches.length>0||near.length>0)&&<p className="interchangeable-note">{copy.interchangeable}</p>}
    {!matches&&!error&&<p role="status"><strong>{copy.loading}</strong></p>}
    {matches&&matches.length===0&&<div className="atlas-notice" role="status"><p><strong>{copy.noEquivalents.replace('{country}',localCountry(destination,lang))}</strong></p>
     {near.length>0&&<p>{nearCopy.noExactBody}</p>}
     {near.length===0&&<><div className="leaflet-actions"><button type="button" className="pill pill--blue" aria-expanded={open==='origin'} onClick={()=>setOpen(open==='origin'?null:'origin')}>{copy.ask} <span aria-hidden="true">{open==='origin'?'▴':'▾'}</span></button></div>
      {open==='origin'&&<MedicineNextSteps key="origin" medicine={`${chosen.row.brand_name} — ${(chosen.row.ingredients||[]).map((i:Row)=>ingredientLine(i,copy)).join(' + ')}`} lang={lang} country={destination} defaultLanguage={officialLanguage[atlasCode(destination)]} dosage="" onFind={service=>onFind(destination,String(chosen.row.brand_name),service)}/>}</>}
    </div>}
    {matches&&matches.length===0&&near.length>0&&<>
     <h3 className="atlas-near-title">{nearCopy.closest}</h3>
     {near.map(row=>{const label=`${row.brand_name} — ${(row.ingredients||[]).map((i:Row)=>ingredientLine(i,copy)).join(' + ')}`;
      const controlled=(row.ingredients||[]).some((i:Row)=>CONTROLLED.test(String(i.name).toLowerCase()));
      const strengthDiffers=(row.near_differences||[]).some((d:Row)=>d.type==='strength');
      return <article className="medicine-result-card atlas-near" key={row.variant_id}>
      <p className="atlas-badges"><span className="atlas-badge atlas-not-exact">{nearCopy.tag}</span><span className="atlas-badge atlas-partial">{row.near==='same'?nearCopy.sameNotIdentical:nearCopy.sameExcept}</span></p>
      <Product row={row} copy={copy} lang={lang}/>
      <div className="atlas-differs"><strong>{nearCopy.howDiffers}</strong><ul>{(row.near_differences||[]).map((d:Row,index:number)=><li key={index}>{nearLine(d,nearCopy,lang)}</li>)}</ul></div>
      {controlled&&<p className="atlas-controlled">{strengthDiffers?nearCopy.strengthControlled:nearCopy.controlled}</p>}
      <Links row={row} copy={copy}/>
      <AtlasLeaflet key={'l'+row.variant_id} row={row} countryName={destination} lang={lang} copy={copy} unavailable={nearCopy.summaryUnavailable}/>
      <div className="leaflet-actions"><button type="button" className="pill pill--blue" aria-expanded={open===row.variant_id} onClick={()=>setOpen(open===row.variant_id?null:row.variant_id)}>{copy.ask} <span aria-hidden="true">{open===row.variant_id?'▴':'▾'}</span></button></div>
      {open===row.variant_id&&<MedicineNextSteps key={row.variant_id} medicine={label} lang={lang} country={destination} defaultLanguage={officialLanguage[String(row.country)]} dosage="" onFind={service=>onFind(destination,String(row.brand_name),service)}/>}
     </article>;})}
     <Source row={near[0]} copy={copy}/>
    </>}
    {matches&&matches.length>0&&<p className="atlas-found-counts"><strong>{shownMatches(matches).every(r=>r.match==='full')?copy.foundCounts.split(' · ')[0].replace('{full}',String(shownMatches(matches).length)):copy.foundCounts.replace('{full}',String(matches.filter(r=>r.match==='full').length)).replace('{partial}',String(matches.filter(r=>r.match!=='full').length))}</strong></p>}
    {matches&&shownMatches(matches).length>SHOW_LIMIT&&<p className="search-note">{copy.showing.replace('{shown}',String(SHOW_LIMIT)).replace('{total}',String(shownMatches(matches).length))}</p>}
    {moreMatches&&<p className="search-note">{copy.truncated}</p>}
    {matches&&rankMatches(shownMatches(matches)).slice(0,SHOW_LIMIT).map(row=>{const label=`${row.brand_name} — ${(row.ingredients||[]).map((i:Row)=>ingredientLine(i,copy)).join(' + ')}`;return <article className="medicine-result-card atlas-equivalent" key={row.variant_id}>
     <p className="atlas-badges"><span className={`atlas-badge ${row.match==='full'?'atlas-full':'atlas-partial'}`}>{row.match==='full'?copy.fullMatch:copy.partialMatch}</span></p>
     <Product row={row} copy={copy} lang={lang}/>
     {Array.isArray(row.differences)&&row.differences.length>0&&<details><summary>{copy.differences}</summary><ul>{row.differences.map((d:string,index:number)=><li key={index}>{atlasPhrase(String(d),lang)}</li>)}</ul></details>}
     {Array.isArray(row.packs)&&row.packs.length>0&&<details><summary>{copy.packs.replace('{count}',String(row.packs.length))}</summary><ul>{row.packs.map((p:Row,index:number)=><li key={index}>{p.description}</li>)}</ul></details>}
     <Links row={row} copy={copy}/>
     <AtlasLeaflet key={'l'+row.variant_id} row={row} countryName={destination} lang={lang} copy={copy} unavailable={nearCopy.summaryUnavailable}/>
     <div className="leaflet-actions"><button type="button" className="pill pill--blue" aria-expanded={open===row.variant_id} onClick={()=>setOpen(open===row.variant_id?null:row.variant_id)}>{copy.ask} <span aria-hidden="true">{open===row.variant_id?'▴':'▾'}</span></button></div>
     {open===row.variant_id&&<MedicineNextSteps key={row.variant_id} medicine={label} lang={lang} country={destination} defaultLanguage={officialLanguage[String(row.country)]} dosage="" onFind={service=>onFind(destination,String(row.brand_name),service)}/>}
    </article>;})}
    {matches&&matches[0]&&<Source row={matches[0]} copy={copy}/>}
   </>}
  </>}
  {[origin,destination].filter((c,i,a)=>a.indexOf(c)===i).map(c=>attribution[c]?<p className="search-note" key={c}>{attribution[c]}</p>:null)}
 </section>;
}
