'use client';
import {useState} from 'react';
import {useLanguage} from '../LanguageProvider';
import LanguageButton from '../components/LanguageButton';
import {contactCopy,CONTACT_TO_DEFAULT,CONTACT_LIMITS,fillContact} from '../i18n/contact';
import styles from '../membership/information/information.module.css';
export default function ContactForm(){
 const {dir,lang}=useLanguage();const c=contactCopy(lang);
 const [form,setForm]=useState({name:'',email:'',topic:'general',medicine:'',message:'',website:''});
 const [state,setState]=useState<'idle'|'sending'|'sent'|'error'|'tooMany'>('idle');
 const [ref,setRef]=useState('');
 const set=(k:string)=>(e:any)=>setForm(f=>({...f,[k]:e.target.value}));
 async function submit(e:React.FormEvent){e.preventDefault();setState('sending');
  try{const r=await fetch('/api/contact',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...form,lang})});
   const d=await r.json().catch(()=>({}));if(r.ok)setRef(typeof d?.ref==='string'?d.ref:'');
   setState(r.ok?'sent':r.status===429?'tooMany':'error');}catch{setState('error');}}
 const field={display:'block',width:'100%',padding:'10px 12px',border:'1px solid #b9c9d6',borderRadius:10,font:'inherit',background:'#fff',marginTop:4} as const;
 const used=form.message.length,max=CONTACT_LIMITS.message;
 return <main className={styles.page} dir={dir}>
  <header><a href="/" aria-label={c.back}><img src="/brand/medicea-logo.svg" alt="medicéa®" width="160"/></a><div className={styles.headerActions}><a href="/">← {c.back}</a><LanguageButton/></div></header>
  <h1>{c.title}</h1><p>{c.intro}</p>
  {state==='sent'?<p className={styles.notice} role="status"><strong>{fillContact(c.sent,{email:form.email})}</strong>{ref&&<><br/>{fillContact(c.reference,{ref})}</>}</p>:
  <form onSubmit={submit} style={{display:'grid',gap:16,marginTop:20}}>
   <label>{c.name}<input style={field} required minLength={2} value={form.name} onChange={set('name')} maxLength={CONTACT_LIMITS.name} autoComplete="name"/></label>
   <label>{c.email}<input style={field} type="email" required value={form.email} onChange={set('email')} maxLength={254} autoComplete="email"/></label>
   <label>{c.topic}<select style={field} value={form.topic} onChange={set('topic')}>{Object.entries(c.topics).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
   {(form.topic==='search'||form.topic==='info')&&<label>{c.medicine}<input style={field} required minLength={2} value={form.medicine} onChange={set('medicine')} maxLength={CONTACT_LIMITS.medicine} placeholder={c.medicineHint}/></label>}
   <label>{c.message}<textarea style={{...field,minHeight:160}} required minLength={10} maxLength={max} value={form.message} onChange={set('message')} aria-describedby="contact-counter"/>
    <span id="contact-counter" aria-live="polite" style={{display:'block',textAlign:'end',fontSize:13,marginTop:4,color:used>=max?'#b3261e':'#5b6b78'}}>{fillContact(c.counter,{n:used.toLocaleString(lang),max:max.toLocaleString(lang)})}</span></label>
   <input type="text" name="website" value={form.website} onChange={set('website')} tabIndex={-1} autoComplete="off" aria-hidden="true" style={{position:'absolute',left:'-9999px',width:1,height:1,opacity:0}}/>
   <p style={{fontSize:14,margin:0}}>{c.health}<br/>{c.privacy}</p>
   <div><button type="submit" disabled={state==='sending'} style={{padding:'12px 22px',borderRadius:999,border:0,background:'#1f4e6b',color:'#fff',font:'inherit',fontWeight:700,cursor:'pointer'}}>{state==='sending'?c.sending:c.send}</button></div>
   {state==='error'&&<p role="alert">{fillContact(c.error,{to:CONTACT_TO_DEFAULT})}</p>}
   {state==='tooMany'&&<p role="alert">{c.tooMany}</p>}
  </form>}
 </main>;
}
