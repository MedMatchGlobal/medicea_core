'use client';
import {useEffect} from 'react';
import {LanguageProvider,useLanguage} from '../LanguageProvider';
import {isRTL} from '../i18n/i18n';
import {legalCore,OPERATOR_DETAILS,TERMS_UPDATED} from '../i18n/legal-core';
function Inner(){
 const {lang,t}=useLanguage() as any;
 const code=(lang||'en').toLowerCase(),copy=legalCore(code);
 useEffect(()=>{document.documentElement.dir=isRTL(code)?'rtl':'ltr';},[code]);
 return <main style={{maxWidth:820,margin:'0 auto',padding:'28px 20px 80px',lineHeight:1.6}}>
  <p><a href="/">medicéa®</a></p>
  <h1>{t?.ui?.termsLink||'Terms & Conditions'}</h1>
  <p style={{color:'#6b7280'}}>{new Date(TERMS_UPDATED+'T00:00:00Z').toLocaleDateString(code,{year:'numeric',month:'long',day:'numeric',timeZone:'UTC'})}</p>
  {copy.t.map(([title,body],index)=><section key={index}><h2 style={{fontSize:'1.1rem',margin:'22px 0 6px'}}>{index+1}. {title}</h2><p style={{margin:0}}>{body}</p></section>)}
  <section><h2 style={{fontSize:'1.1rem',margin:'26px 0 6px'}}>{copy.details}</h2><p style={{margin:0}} dir="ltr">{OPERATOR_DETAILS.map((line,index)=><span key={index}>{line}<br/></span>)}</p></section>
 </main>;
}
export default function CoreTerms(){return <LanguageProvider><Inner/></LanguageProvider>;}
