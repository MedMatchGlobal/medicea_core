'use client';
import {createContext,useContext,useEffect,useRef,useState} from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import {ACCESS_EVENT,RETURN_KEY,membershipReturnHref,rememberSearchReturn} from '../lib/membership-client';
import styles from './MembershipAccess.module.css';
import {useMembershipCopy} from '../i18n/membership';
import {coreSiteCopy} from '../i18n/core-site';
import {SITE_FEATURES} from '../lib/site-features';
import {bundlesCopy,fillText} from '../i18n/bundles';
const MembershipContext=createContext(false);
const AccountContext=createContext<string|null>(null);
export const useAccountHref=()=>useContext(AccountContext);
export const useMembershipPreview=()=>useContext(MembershipContext);
export default function MembershipAccess({enabled,accountHref,children}:{enabled:boolean;accountHref?:string;children:React.ReactNode}) {
 const [reason,setReason]=useState<string|null>(null);
 const {copy,dir,lang}=useMembershipCopy();
 const lastFocus=useRef<HTMLElement|null>(null);
 useEffect(()=>{
  if(!enabled)return;
  const open=(event:Event)=>{lastFocus.current=document.activeElement as HTMLElement;setReason((event as CustomEvent).detail.reason);};
  window.addEventListener(ACCESS_EVENT,open);return()=>window.removeEventListener(ACCESS_EVENT,open);
 },[enabled]);
 const temporary=['TOO_MANY_CONCURRENT_REQUESTS','TRIAL_REQUESTS_PENDING','SEARCH_UNAVAILABLE','INVALID_ORIGIN','SEARCH_ACCESS_INVALID'].includes(reason||'');
 const title=reason==='SIGN_IN_REQUIRED'?copy.signInDialogTitle:reason==='MONTHLY_LIMIT'?copy.limitDialogTitle:reason==='SEARCH_ACCESS_INVALID'?copy.invalidDialogTitle:copy.temporaryDialogTitle;
 // While pricing is hidden, the sign-in and limit messages describe the free allowance only (owner, 6 December 2026).
 const core=coreSiteCopy(lang);
 const text=reason==='SIGN_IN_REQUIRED'?(SITE_FEATURES.pricing?copy.signInDialogText:core.signInPrompt):reason==='MONTHLY_LIMIT'?(SITE_FEATURES.pricing?copy.limitDialogText:core.limitReached):reason==='SEARCH_ACCESS_INVALID'?copy.invalidDialogText:reason==='SEARCH_UNAVAILABLE'?copy.unavailableDialogText:reason==='INVALID_ORIGIN'?copy.originDialogText:copy.pendingDialogText;
 // At the monthly limit the bundles are offered (owner, 7 Dec 2026).
 const b=bundlesCopy(lang),limit=reason==='MONTHLY_LIMIT';
 const now=new Date(),renews=new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth()+1,1)).toLocaleDateString(lang==='en'?'en-GB':lang);
 const shownTitle=limit?b.limitTitle:title,shownText=limit?fillText(b.limitText,{date:renews}):text;
 function account(){rememberSearchReturn();setReason(null);window.location.assign(limit?'/membership#buy':'/membership');}
 return <MembershipContext.Provider value={enabled}><AccountContext.Provider value={enabled?'/membership':accountHref||null}>{children}</AccountContext.Provider><Dialog.Root open={!!reason} onOpenChange={open=>{if(!open)setReason(null);}}><Dialog.Portal><Dialog.Overlay className={styles.overlay}/><Dialog.Content dir={dir} className={styles.dialog} onCloseAutoFocus={event=>{event.preventDefault();lastFocus.current?.focus();}}><Dialog.Title className={styles.title}>{shownTitle}</Dialog.Title><Dialog.Description className={styles.description}>{shownText}</Dialog.Description><div className={styles.actions}>{!temporary&&<button className={styles.primary} onClick={account}>{limit?b.seeBundles:copy.viewAccount}</button>}<Dialog.Close className={styles.secondary}>{temporary?copy.close:limit?b.notNow:copy.notNow}</Dialog.Close></div></Dialog.Content></Dialog.Portal></Dialog.Root></MembershipContext.Provider>;
}
export function useSearchReturn() {
 const [href,setHref]=useState<string|null>(null);
 useEffect(()=>{try{setHref(membershipReturnHref(sessionStorage.getItem(RETURN_KEY)));}catch{}},[]);
 return href;
}
