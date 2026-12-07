'use client';
import {useState} from 'react';
import {useLanguage} from '../LanguageProvider';
import LanguageButton from '../components/LanguageButton';
import {contactCopyEn,CONTACT_TO_DEFAULT} from '../i18n/contact';
import styles from '../membership/information/information.module.css';
export default function ContactForm(){
 const {dir,lang}=useLanguage();const c=contactCopyEn;
 const [form,setForm]=useState({name:'',email:'',topic:'general',medicine:'',message:'',website:''});
 const [state,setState]=useState<'idle'|'sending'|'sent'|'error'|'tooMany'>('idle');
 const set=(k:string)=>(e:any)=>setForm(f=>({...f,[k]:e.target.value}));
 async function submit(e:React.FormEvent){e.preventDefault();setState('sending');
  try{const r=await fetch('/api/contact',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...form,lang})});
   setState(r.ok?'sent':r.status===429?'tooMany':'error');}catch{setState('error');}}
 const field={display:'block',width:'100%',padding:'10px 12px',border:'1px solid #b9c9d6',borderRadius:10,font:'inherit',background:'#fff',marginTop:4} as const;
 return <main className={styles.page} dir={dir}>
  <header><a href="/" aria-label={c.back}><img src="/brand/medicea-logo.svg" alt="medicéa®" width="160"/></a><div className={styles.headerActions}><a href="/">← {c.back}</a><LanguageButton/></div></header>
  <h1>{c.title}</h1><p>{c.intro}</p>
  {state==='sent'?<p className={styles.notice} role="status"><strong>{c.sent.replace('{email}',form.email)}</strong></p>:
  <form onSubmit={submit} style={{display:'grid',gap:16,marginTop:20}}>
   <label>{c.name}<input style={field} value={form.name} onChange={set('name')} maxLength={120} autoComplete="name"/></label>
   <label>{c.email}<input style={field} type="email" required value={form.email} onChange={set('email')} maxLength={254} autoComplete="email"/></label>
   <label>{c.topic}<select style={field} value={form.topic} onChange={set('topic')}>{Object.entries(c.topics).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
   {(form.topic==='search'||form.topic==='info')&&<label>{c.medicine}<input style={field} value={form.medicine} onChange={set('medicine')} maxLength={300} placeholder={c.medicineHint}/></label>}
   <label>{c.message}<textarea style={{...field,minHeight:160}} required minLength={10} maxLength={5000} value={form.message} onChange={set('message')}/></label>
   <input type="text" name="website" value={form.website} onChange={set('website')} tabIndex={-1} autoComplete="off" aria-hidden="true" style={{position:'absolute',left:'-9999px',width:1,height:1,opacity:0}}/>
   <p style={{fontSize:14,margin:0}}>{c.health}<br/>{c.privacy}</p>
   <div><button type="submit" disabled={state==='sending'} style={{padding:'12px 22px',borderRadius:999,border:0,background:'#1f4e6b',color:'#fff',font:'inherit',fontWeight:700,cursor:'pointer'}}>{state==='sending'?c.sending:c.send}</button></div>
   {state==='error'&&<p role="alert">{c.error.replace('{to}',CONTACT_TO_DEFAULT)}</p>}
   {state==='tooMany'&&<p role="alert">{c.tooMany}</p>}
  </form>}
 </main>;
}
