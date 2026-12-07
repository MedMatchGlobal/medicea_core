import nodemailer from 'nodemailer';
import {contactCopyEn,CONTACT_TO_DEFAULT} from '@/app/i18n/contact';
export const dynamic='force-dynamic';export const maxDuration=30;
// Contact form (owner request, 7 Dec 2026). Sent from billing@medicea.global (the existing mailbox login) to the contact
// address, with Reply-To set to the person. Nothing is stored. Simple limits: a hidden field for robots, and at most
// 5 messages per hour from one address per server instance.
const recent=new Map<string,number[]>();
const clean=(v:unknown,max:number)=>String(v??'').replace(/\r/g,'').trim().slice(0,max);
export async function POST(req:Request){
 let b:any;try{b=await req.json();}catch{return Response.json({error:'BAD_REQUEST'},{status:400});}
 if(clean(b?.website,200))return Response.json({ok:true});            // robot: pretend success
 const email=clean(b?.email,254),message=clean(b?.message,5000),name=clean(b?.name,120).replace(/[\n<>]/g,' ');
 const topic=Object.prototype.hasOwnProperty.call(contactCopyEn.topics,b?.topic)?b.topic:'other';
 if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||message.length<10)return Response.json({error:'INVALID'},{status:400});
 const ip=(req.headers.get('x-forwarded-for')||'').split(',')[0].trim()||'unknown',now=Date.now();
 const times=(recent.get(ip)||[]).filter(t=>now-t<3_600_000);if(times.length>=5)return Response.json({error:'TOO_MANY'},{status:429});
 times.push(now);recent.set(ip,times);
 const pass=process.env.MEDICEA_BILLING_SMTP_PASSWORD;
 if(!pass){console.warn('[Contact] mail not configured');return Response.json({error:'MAIL_NOT_CONFIGURED'},{status:503});}
 const to=process.env.MEDICEA_CONTACT_TO||CONTACT_TO_DEFAULT;
 const medicine=clean(b?.medicine,300);
 const text=[`Topic: ${contactCopyEn.topics[topic]}`,`From: ${name||'(no name given)'} <${email}>`,`Language: ${clean(b?.lang,12)||'en'}`,...(medicine?[`Medicine and countries: ${medicine}`]:[]),'',message].join('\n');
 try{
  const t=nodemailer.createTransport({host:'mail.privateemail.com',port:465,secure:true,auth:{user:'billing@medicea.global',pass},tls:{rejectUnauthorized:true,minVersion:'TLSv1.2'},connectionTimeout:10000,greetingTimeout:10000,socketTimeout:20000,disableFileAccess:true,disableUrlAccess:true});
  await t.sendMail({from:'medicéa contact form <billing@medicea.global>',to,replyTo:name?`${name} <${email}>`:email,subject:`[medicéa contact] ${contactCopyEn.topics[topic]}`,text});
  console.info('[Contact] sent',{topic});return Response.json({ok:true});
 }catch(error:any){console.error('[Contact] failed',String(error?.code||error?.message||'').slice(0,80));return Response.json({error:'SEND_FAILED'},{status:502});}
}
