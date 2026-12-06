'use client';
import {useEffect,useRef,useState} from 'react';
import {conversationLanguages,conversationLanguageName} from '../lib/conversation-languages';
import {conversationCopy,hasConversationCopy,PROFESSIONAL_KEYS,type ConversationCopy} from '../i18n/conversation';

function LanguageOptions() {
  return <>{conversationLanguages.map(language=><option key={language.code} value={language.code}>{language.name}</option>)}</>;
}

export default function MedicineNextSteps({medicine,country,dosage,onFind,lang='en',defaultLanguage}: {
  medicine:string;country:string;dosage:string;onFind:(service:'pharmacy'|'gp')=>void;lang?:string;defaultLanguage?:string;
}) {
  // The patient's side is written in the app language; the professional's side in the conversation language.
  const copy=conversationCopy(lang);
  const [recipient,setRecipient]=useState('pharmacist');
  const [text,setText]=useState(copy.defaultMessage.replace('{medicine}',medicine+(dosage?(lang==='en'?` (my entered dosage: ${dosage})`:` (${dosage})`):'')));
  const [patientLanguage,setPatientLanguage]=useState(conversationLanguageName(lang)?lang:'en');
  // Preselected only when the caller knows the country's single official language; the person can still change it.
  const [language,setLanguage]=useState(defaultLanguage&&conversationLanguageName(defaultLanguage)?defaultLanguage:'');
  const [translated,setTranslated]=useState('');
  const [reply,setReply]=useState('');
  const [translatedReply,setTranslatedReply]=useState('');
  const [error,setError]=useState('');
  const [busy,setBusy]=useState<'patient'|'professional'|null>(null);
  const [facing,setFacing]=useState(false);
  // A phone's keyboard cannot be turned round. While the professional types, their half is shown upright and alone,
  // so the phone is simply turned towards them; it returns to the two-way view once their reply is translated.
  const [turn,setTurn]=useState<'both'|'professional'>('both');
  const [labels,setLabels]=useState<Record<string,ConversationCopy>>({});
  const dialog=useRef<HTMLDialogElement>(null);
  const request=useRef<AbortController|null>(null);
  useEffect(()=>()=>request.current?.abort(),[]);
  useEffect(()=>{if(facing)dialog.current?.showModal();else if(dialog.current?.open)dialog.current.close();},[facing]);
  // Labels for a conversation language outside the app's own languages are translated once, when the view opens.
  useEffect(()=>{
    if(!facing||!language||hasConversationCopy(language)||labels[language])return;
    const english=conversationCopy('en');let active=true;
    fetch('/api/translate',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({text:PROFESSIONAL_KEYS.map(key=>english[key]).join('\n'),target:conversationLanguageName(language)})})
      .then(response=>response.ok?response.json():null).then(body=>{
        const lines=typeof body?.result==='string'?body.result.split('\n').map((line:string)=>line.trim()).filter(Boolean):[];
        if(!active||lines.length!==PROFESSIONAL_KEYS.length)return;   // anything unexpected: keep English labels
        setLabels(current=>({...current,[language]:{...english,...Object.fromEntries(PROFESSIONAL_KEYS.map((key,index)=>[key,lines[index]]))}}));
      }).catch(()=>{});
    return()=>{active=false;};
  },[facing,language,labels]);
  function resetLanguages() {setTranslated('');setTranslatedReply('');setError('');}
  async function translate(side:'patient'|'professional') {
    if(busy)return;
    const message=side==='patient'?text:reply;
    const target=conversationLanguageName(side==='patient'?language:patientLanguage);
    if(!message.trim()||!target)return;
    const controller=new AbortController();request.current=controller;
    setBusy(side);setError('');
    if(side==='patient')setTranslated('');else setTranslatedReply('');
    try {
      const response=await fetch('/api/translate',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({text:message,target}),signal:controller.signal});
      const body=await response.json();
      if(!response.ok || typeof body.result!=='string' || !body.result.trim()) throw new Error();
      if(side==='patient')setTranslated(body.result);else{setTranslatedReply(body.result);setTurn('both');}
    } catch {if(!controller.signal.aborted)setError(copy.unavailable);}
    finally {if(request.current===controller){request.current=null;setBusy(null);}}
  }
  const pro=language?(hasConversationCopy(language)?conversationCopy(language):labels[language]||conversationCopy('en')):copy;
  const role=(c:ConversationCopy)=>recipient==='GP'?c.doctor:c.pharmacist;
  return <section className="medicine-next-steps" aria-label={`${copy.nextSteps} · ${medicine}`}>
    <h3>{copy.nextSteps} · {medicine}</h3>
    <p>{country} · {copy.candidate}</p>
    <div className="medicine-next-actions">
      <button type="button" className="pill pill--blue" onClick={()=>onFind('pharmacy')}>1. {copy.findPharmacy}</button>
      <button type="button" className="clear-search" onClick={()=>onFind('gp')}>2. {copy.findDoctor}</button>
    </div>
    <p className="search-note">{copy.stockNote}</p>
    <details>
      <summary>3. {copy.prepare}</summary>
      <label>{copy.speakWith}<select disabled={!!busy} value={recipient} onChange={e=>setRecipient(e.target.value)}><option value="pharmacist">{copy.pharmacist}</option><option value="GP">{copy.doctor}</option></select></label>
      <div className="conversation-languages">
        <label>{copy.yourLanguage}<select disabled={!!busy} value={patientLanguage} onChange={e=>{setPatientLanguage(e.target.value);resetLanguages();}}><LanguageOptions /></select></label>
        <label>{copy.translateInto}<select disabled={!!busy} value={language} onChange={e=>{setLanguage(e.target.value);resetLanguages();}}><option value="" disabled>{copy.chooseLanguage}</option><LanguageOptions /></select></label>
      </div>
      <label>{copy.yourMessage}<textarea dir="auto" disabled={!!busy} maxLength={2000} value={text} onChange={e=>{setText(e.target.value);setTranslated('');}} /></label>
      <div className="medicine-next-actions">
        <button type="button" className="pill pill--blue" disabled={!!busy||!text.trim()||!language} onClick={()=>translate('patient')}>{busy==='patient'?copy.translating:copy.translateMessage}</button>
        <button type="button" className="clear-search" disabled={!language} onClick={()=>setFacing(true)}>{copy.openFacing}</button>
      </div>
      <p className="search-note">{copy.facingNote}</p>
      {error&&!facing&&<p role="alert">{error}</p>}
      {translated&&<div className="conversation-translation" aria-live="polite"><strong>{role(copy)} · {conversationLanguageName(language)}</strong><p dir="auto">{translated}</p></div>}
      <p className="search-note">{copy.note}</p>
    </details>
    <dialog ref={dialog} className="conversation-dialog" aria-label={copy.openFacing} onCancel={()=>{setTurn('both');setFacing(false);}} onClose={()=>{setTurn('both');setFacing(false);}}>
      <div className={`conversation-facing${turn==='professional'?' conversation-turn-professional':''}`}>
        <section className="conversation-half conversation-professional" aria-label={role(pro)} lang={language||undefined} dir="auto">
          <h2>{role(pro)} · {conversationLanguageName(language)}</h2>
          <div className="conversation-message" aria-live="polite" dir="auto">{translated||pro.translatedHere}</div>
          <label>{pro.yourReply}<textarea dir="auto" disabled={!!busy} maxLength={2000} value={reply} onFocus={()=>setTurn('professional')} onChange={e=>{setReply(e.target.value);setTranslatedReply('');}} /></label>
          <button type="button" className="pill pill--blue" disabled={!!busy||!reply.trim()} onClick={()=>translate('professional')}>{busy==='professional'?pro.translating:pro.translateReply}</button>
          <small>{pro.note}</small>
        </section>
        <div className="conversation-divider"><span>{role(copy)} ↑ · ↓ {copy.you}</span>{turn==='professional'&&<button type="button" className="clear-search" onClick={()=>setTurn('both')}>↓ {copy.you}</button>}<button autoFocus type="button" className="clear-search" onClick={()=>{setTurn('both');setFacing(false);}}>{copy.close}</button></div>
        <section className="conversation-half conversation-patient" aria-label={copy.you}>
          <h2>{copy.you} · {conversationLanguageName(patientLanguage)}</h2>
          <small className="conversation-from">{role(copy)}</small>
          <div className="conversation-message" aria-live="polite" dir="auto">{translatedReply||copy.translatedHere}</div>
          <label>{copy.yourMessage}<textarea dir="auto" disabled={!!busy} maxLength={2000} value={text} onChange={e=>{setText(e.target.value);setTranslated('');}} /></label>
          <button type="button" className="pill pill--blue" disabled={!!busy||!text.trim()||!language} onClick={()=>translate('patient')}>{busy==='patient'?copy.translating:copy.translateMessage}</button>
          {error&&<p role="alert">{error}</p>}
          <small>{copy.note}</small>
        </section>
      </div>
    </dialog>
    <p><strong>4. {copy.complete}</strong><br/>{copy.completeNote}</p>
  </section>;
}
