import nodemailer from 'nodemailer';
import {randomInt} from 'node:crypto';
import {contactCopy,contactCopyEn,contactLanguages,CONTACT_TO_DEFAULT,CONTACT_LIMITS,fillContact} from '@/app/i18n/contact';
export const dynamic='force-dynamic';export const maxDuration=30;
// Contact form (owner request, 7 Dec 2026). Sent from support@medicea.global when MEDICEA_SUPPORT_SMTP_USER and
// MEDICEA_SUPPORT_SMTP_PASSWORD are set (the info@ mailbox login; support@ is its alias), otherwise from billing@, to the contact
// address, with Reply-To set to the person and a reference (MC-XXXXXX) in the subject. The person then gets a fixed-text
// automatic reply in their language with the same reference; it never repeats their message, so the form cannot be used
// to send other people's text to any address. Nothing is stored. Limits: a hidden field for robots, at most 5 messages
// per hour from one address and 3 automatic replies per hour to one email address, per server instance.
const recent=new Map<string,number[]>(),replied=new Map<string,number[]>();
const clean=(v:unknown,max:number)=>String(v??'').replace(/\r/g,'').trim().slice(0,max);
const REF_CHARS='ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const newContactRef=()=>'MC-'+Array.from({length:6},()=>REF_CHARS[randomInt(REF_CHARS.length)]).join('');
// Only a plain personal name is repeated in the automatic reply (letters, spaces, hyphens, apostrophes).
const safeName=(name:string)=>/^[\p{L}\p{M}' -]{1,50}$/u.test(name)?name:'';
const within=(map:Map<string,number[]>,key:string,limit:number,now:number)=>{const t=(map.get(key)||[]).filter(x=>now-x<3_600_000);if(t.length>=limit)return false;t.push(now);map.set(key,t);return true;};
export async function POST(req:Request){
 let b:any;try{b=await req.json();}catch{return Response.json({error:'BAD_REQUEST'},{status:400});}
 if(clean(b?.website,200))return Response.json({ok:true});            // robot: pretend success
 const email=clean(b?.email,254),message=clean(b?.message,CONTACT_LIMITS.message),name=clean(b?.name,CONTACT_LIMITS.name).replace(/[\n<>"]/g,' ').trim();
 const topic=Object.prototype.hasOwnProperty.call(contactCopyEn.topics,b?.topic)?b.topic as keyof typeof contactCopyEn.topics:'other';
 const lang=contactLanguages.includes(String(b?.lang))?String(b.lang):'en';
 if(!/^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(email)||message.length<10||name.length<2)return Response.json({error:'INVALID'},{status:400});
 // Name and email are required (owner, 8 Dec 2026); so is the medicine field for the search and medicine topics.
 if((topic==='search'||topic==='info')&&clean(b?.medicine,CONTACT_LIMITS.medicine).length<2)return Response.json({error:'INVALID'},{status:400});
 const ip=(req.headers.get('x-forwarded-for')||'').split(',')[0].trim()||'unknown',now=Date.now();
 if(!within(recent,ip,5,now))return Response.json({error:'TOO_MANY'},{status:429});
 const supportUser=process.env.MEDICEA_SUPPORT_SMTP_USER,supportPass=process.env.MEDICEA_SUPPORT_SMTP_PASSWORD;
 const useSupport=!!(supportUser&&supportPass);
 const user=useSupport?supportUser!:'billing@medicea.global',pass=useSupport?supportPass:process.env.MEDICEA_BILLING_SMTP_PASSWORD;
 const fromAddress=useSupport?(process.env.MEDICEA_SUPPORT_FROM||CONTACT_TO_DEFAULT):'billing@medicea.global';
 if(!pass){console.warn('[Contact] mail not configured');return Response.json({error:'MAIL_NOT_CONFIGURED'},{status:503});}
 const to=process.env.MEDICEA_CONTACT_TO||CONTACT_TO_DEFAULT;
 const medicine=clean(b?.medicine,CONTACT_LIMITS.medicine),ref=newContactRef();
 const text=[`Reference: ${ref}`,`Topic: ${contactCopyEn.topics[topic]}`,`From: ${name} <${email}>`,`Language: ${lang}`,...(medicine?[`Medicine and countries: ${medicine}`]:[]),'',message].join('\n');
 const t=nodemailer.createTransport({host:'mail.privateemail.com',port:465,secure:true,auth:{user,pass},tls:{rejectUnauthorized:true,minVersion:'TLSv1.2'},connectionTimeout:10000,greetingTimeout:10000,socketTimeout:20000,disableFileAccess:true,disableUrlAccess:true});
 try{
  await t.sendMail({from:{name:'medicéa contact form',address:fromAddress},to,replyTo:name?{name,address:email}:email,subject:`[medicéa contact] ${contactCopyEn.topics[topic]} [${ref}]`,text});
  console.info('[Contact] sent',{topic,ref,via:useSupport?'support':'billing'});
 }catch(error:any){console.error('[Contact] failed',String(error?.code||error?.message||'').slice(0,80));return Response.json({error:'SEND_FAILED'},{status:502});}
 // Automatic reply: its failure never fails the request, because the message itself has arrived.
 if(within(replied,email.toLowerCase(),3,now)){
  const c=contactCopy(lang),who=safeName(name);
  const body=[who?fillContact(c.replyHello,{name:who}):c.replyHelloNoName,'',fillContact(c.replyBody,{topic:c.topics[topic]}),'',fillContact(c.replyRef,{ref}),'',c.replyAuto,'',c.replySign].join('\n');
  try{await t.sendMail({from:{name:'medicéa support',address:fromAddress},to:email,replyTo:to,subject:fillContact(c.replySubject,{ref}),text:body,headers:{'Auto-Submitted':'auto-replied','X-Auto-Response-Suppress':'All'}});console.info('[Contact] auto-reply sent',{ref,lang});}
  catch(error:any){console.error('[Contact] auto-reply failed',{ref,code:String(error?.code||error?.message||'').slice(0,80)});}
 }
 return Response.json({ok:true,ref});
}
