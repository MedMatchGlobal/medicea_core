import {parseReadableLeaflet,type LeafletProfile} from '../lib/readable-leaflet';
import {atlasLeafletUi} from '../i18n/atlas';
function Body({text}:{text:string}) {
 // Preserve both prose and bullet lines. The previous formatter dropped prose
 // whenever a section contained even one bullet.
 return <>{text.split(/\n\s*\n/).filter(Boolean).map((block,index)=>{
  const lines=block.split('\n').map(s=>s.trim()).filter(Boolean);
  return <div key={index}>{lines.map((line,i)=>/^[-•*]\s+|^\d+[.)]\s+/.test(line)?<ul key={i}><li>{line.replace(/^(?:[-•*]|\d+[.)])\s+/,'')}</li></ul>:<p key={i}>{line}</p>)}</div>;
 })}</>;
}
// registerLegal: the supply classification the official register states, with the line naming where it came
// from. Owner approved 8 December 2026: an Italian patient leaflet rarely carries the classification, so a
// summary written only from that document said "not stated" while the product card showed the register's
// answer. The register's own wording is now shown inside Legal Classification, as its own line, whether or
// not the document said anything. It is never merged into the document's text and never replaces it.
export default function HumanMedicineLeaflet({text,profile,headings={},officialSearchUrl,notConfirmedNote,lang='en',registerLegal}:{text:string;profile?:LeafletProfile;headings?:Record<string,string>;officialSearchUrl?:string;notConfirmedNote?:string;lang?:string;registerLegal?:{status:string;source:string}}) {
 const leaflet=parseReadableLeaflet(text,profile);
 // A value that official sources did not confirm is never shown as the word "unknown".
 const known=(v:unknown)=>!!v&&!['unknown','not confirmed','unspecified','not stated'].includes(String(v).trim().toLowerCase());
 // Headings in the reader's language (owner, 8 Dec 2026): the page's own list first, then the leaflet wording file.
 const ui=atlasLeafletUi(lang);const label=(key:string)=>headings[key]||(ui.headings as Record<string,string>)[key]||key;
 const LEGAL='Legal Classification';
 const registerLine=registerLegal&&registerLegal.status?<p className="leaflet-register-legal"><strong>{registerLegal.status}</strong><br/><span className="search-note">{registerLegal.source}</span></p>:null;
 // When the document carried no Legal Classification at all, the register's answer becomes the section.
 const legalSectionMissing=!!registerLine&&!leaflet.sections.some(s=>s.key===LEGAL);
 return <div className="human-leaflet-content readable-leaflet">
  {leaflet.profile&&<section className="leaflet-product-facts" aria-label="Selected medicine composition">
   <h3>{label('Active Ingredients')} · {label('Strength')}</h3>
   <ul>{leaflet.profile.ingredients!.map(i=><li key={i.name}><strong>{i.name}:</strong> {i.strength}</li>)}</ul>
   <p>{[leaflet.profile.form,leaflet.profile.route,leaflet.profile.release].filter(known).join(' · ')}{!known(leaflet.profile.route)&&!known(leaflet.profile.release)&&notConfirmedNote?` (${notConfirmedNote})`:''}</p>
  </section>}
  {leaflet.sections.map((s,i)=><section key={i}><h3>{label(s.key)}</h3><Body text={s.text}/>{s.key===LEGAL?registerLine:null}</section>)}
  {legalSectionMissing&&<section><h3>{label(LEGAL)}</h3>{registerLine}</section>}
  {/* Price no longer shown (owner, 7 Dec 2026). */}
  {(leaflet.sources.length>0||leaflet.notes.length>0||officialSearchUrl)&&<details className="leaflet-sources"><summary>{ui.sourcesDetails}</summary>
   {!!leaflet.sources.length&&<ol>{leaflet.sources.map((s,i)=><li key={s.url}><a href={s.url} target="_blank" rel="noopener noreferrer">{s.label||ui.sourceN.replace('{n}',String(i+1))}</a></li>)}</ol>}
   {leaflet.notes.map((s,i)=><section key={i}><h4>{label(s.key)}</h4><Body text={s.text}/></section>)}
   {officialSearchUrl&&<p><a href={officialSearchUrl} target="_blank" rel="noopener noreferrer">{ui.findOfficial}</a></p>}
  </details>}
 </div>;
}
