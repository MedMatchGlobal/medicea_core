/*
===============================================================================
Fixed banner logic for "Generics" label + country, and removed banner from Leaflet
+ Added basic free-usage limits + Premium paywall
+ Local search branch for Pharmacy/Hospital/GP/Doctor → Google Maps
+ Geolocation wiring (Use device location)
+ Feature flag: NEXT_PUBLIC_ENABLE_USAGE_LIMITS
+ Brand replacer handles ™ → ® everywhere
+ (UPDATE) Single-button Maps: pin if GPS, otherwise address search
+ (UPDATE) Slogan uses small/lighter ® via <sup class="rmark">®</sup>
+ (UPDATE 25-Nov) Address flow now drops a **pin** for typed addresses (not a list)
+ (UPDATE 25-Nov) Added .brand1 / .brand2 classes so slogan word shows colored like logo
===============================================================================
*/

'use client';

import MedicineNextSteps from './components/MedicineNextSteps';
import ExcipientComparison from './components/ExcipientComparison';
import HumanMedicineLeaflet from './components/HumanMedicineLeaflet';
import type {LeafletProfile} from './lib/readable-leaflet';
import {readSearchProgress} from './lib/search-progress';
import {ACCESS_EVENT} from './lib/membership-client';
import {leafletIdentity} from './lib/leaflet-identity';
import {parseEquivalentCandidates} from './lib/equivalent-results';
import type {OriginVariant} from './lib/origin-variants';
import {originChoiceCopy} from './i18n/origin-choice';
import {originVerifyCopy} from './i18n/origin-verify';
import {nearMatchCopy} from './i18n/near-match';

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {useRouter} from 'next/navigation';
import DOMPurify from 'dompurify';
import SavedSearches from './components/SavedSearches';
import {SAVED_SEARCH_KEY, readSavedSearches, addSavedSearch, isSavedMode, type SavedSearch} from './lib/saved-searches';
import {savedSearchCopy} from './i18n/saved-searches';
import type {VeterinarySection} from './lib/veterinary-sections';
import { ArrowRight, Search, FileText, CircleDot, Building2, HeartPulse, UserRound, Cross, ShieldCheck, ArrowLeftRight, MapPin, PawPrint, FlaskConical, ScanLine, Activity, PersonStanding, MessageCircle } from 'lucide-react';
import countriesByRegion from '../data/countries';
import { useLanguage } from './LanguageProvider';
import LanguageButton from './components/LanguageButton';
import CountryPicker from './components/CountryPicker';
import {defaultSourceCountry} from '@/lib/membership/home-country';
import ConditionPicker from './components/ConditionPicker';
import VeterinaryCare from './components/VeterinaryCare';
import PharmacyTripPanel from './components/PharmacyTripPanel';
import {pharmacyReminder, pharmacyHistoryEntry, isPharmacyTripEntry, type PharmacyTrip} from './lib/pharmacy-trip';
import PetMedicineInformation from './components/PetMedicineInformation';
import {veterinaryIngredients, type VeterinaryIngredient} from './lib/veterinary-details';
import {officialMedicineLeafletSearch} from './lib/veterinary-details';
import {petGenericsLabel} from './i18n/pet-generics';
import {leafletActions} from './i18n/leaflet-actions';
import { conditionAdditions } from '../data/condition-additions';
import { searchFeedback } from './i18n/search-feedback';
import { careSearchUrl, careLaunchUrl, isCareMode } from './lib/care-search';
import {useCareLocation} from './components/useCareLocation';
import CareLocationStatus,{careLocationCopy} from './components/CareLocationStatus';
import SpecialtyPicker from './components/SpecialtyPicker';
import SymptomTriage from './components/SymptomTriage';
import {useMembershipPreview,useAccountHref} from './components/MembershipAccess';
import MembershipFooter from './components/MembershipFooter';
import {SITE_FEATURES,modeVisible} from './lib/site-features';
import AtlasSearch from './components/AtlasSearch';
import {coreSiteCopy} from './i18n/core-site';
import {legalCore} from './i18n/legal-core';
import {useMembershipCopy} from './i18n/membership';
import {membershipFetch,checkMembershipAccess,MembershipAccessError,SAVE_DRAFT_EVENT,storeSearchDraft,takeSearchDraft,rememberSearchReturn} from './lib/membership-client';

import PremiumPaywall from './components/PremiumPaywall';
import enStrings from './i18n/en.json';
import { isRTL, loadStrings, SUPPORTED_LANGS } from './i18n/i18n';
import { registerUsage } from './lib/subscriptionClient';
import { hasFreeQuota, incrementUsage } from './lib/usageTracker';
// English only until the owner approves it (7 Dec 2026), then 25 languages.
const SEARCHES_LEFT_EN='searches left';

// The Atlas country list, tried up to three times: a failed first call must not send an Atlas search to the web.
const atlasCountriesFetch=async():Promise<Response>=>{let last:Response|null=null;for(let i=0;i<3;i++){try{const r=await fetch('/api/atlas/countries');if(r.ok)return r;last=r;}catch{}await new Promise(w=>setTimeout(w,1500));}return last||new Response(null,{status:503});};


/** Feature flag: turn free-usage limits on/off from env */
const BETA_TESTING = process.env.NEXT_PUBLIC_BETA_TESTING === 'true';
const LIMITS_ON = !BETA_TESTING && process.env.NEXT_PUBLIC_ENABLE_USAGE_LIMITS === 'true';

/* -------------------------- WRAPPER -------------------------- */

function BrandedText({text}:{text:string}){return <>{text.split(/(medicéa®)/g).map((part,i)=>part==='medicéa®'?<bdi key={i} dir="ltr"><span className="brand1">medi</span><span className="brand2">céa</span>®</bdi>:part)}</>;}
function BrandMark(){return <bdi dir="ltr"><span className="brand1">medi</span><span className="brand2">céa</span>®</bdi>;}
export function MedicineWorkspace({ petMode = false, originVariantSelectionEnabled=false }: { petMode?: boolean; originVariantSelectionEnabled?:boolean }) {
  return <Home petMode={petMode} originVariantSelectionEnabled={originVariantSelectionEnabled} />;
}

/* -------------------------- HELPERS -------------------------- */

type UIStrings = typeof enStrings;

/** Fill missing groups from English so we never deref undefined. */
function ensureDefaults(input: Partial<UIStrings> | undefined, fallback: UIStrings): UIStrings {
  const i = (input ?? {}) as any;
  const f = fallback as any;
  const out: any = { ...f, ...i };
  out.ui = { ...(f.ui ?? {}), ...(i.ui ?? {}) };
  out.leafletHeadings = { ...(f.leafletHeadings ?? {}), ...(i.leafletHeadings ?? {}) };
  return out as UIStrings;
}

/** Strict UI: use current language only if value is non-empty; otherwise use English. */
function safeUI(t: any) {
  const fallback = (enStrings as any).ui || (enStrings as any);
  const local = (t && (t.ui || t)) || {};
  return new Proxy(
    {},
    {
      get(_, prop) {
        const k = String(prop);
        const v = (local as any)[k];
        if (v !== undefined && String(v).trim() !== '') return v;
        const fv = (fallback as any)[k];
        return fv ?? '';
      },
    }
  ) as UIStrings['ui'];
}

/** Interpolate with {placeholders} and safe defaults */
function F(
  ui: any,
  key: string,
  def: string,
  vars?: Record<string, string | number | undefined | null>
) {
  const raw = ui?.[key];
  let text =
    typeof raw === 'string' && raw.trim().length > 0
      ? raw
      : def;

  if (vars && typeof text === 'string' && text) {
    for (const [k, v] of Object.entries(vars)) {
      text = text.replace(new RegExp(`\\{${k}\\}`, 'g'), String(v ?? ''));
    }
  }
  return text;
}

function pickText(x: any): string {
  if (!x) return '';
  if (typeof x === 'string') return x;
  const candidates = [
    x.result,
    x.response,
    x.text,
    x.content,
    x.leaflet,
    x.leaflet_text,
    x.originNarrative,
    x?.choices?.[0]?.message?.content,
    x?.data?.choices?.[0]?.message?.content,
  ].filter(Boolean);
  if (typeof candidates[0] === 'string') return candidates[0] as string;
  try {
    return JSON.stringify(x, null, 2);
  } catch {
    return '';
  }
}

function stripFences(s: string) {
  if (!s) return s;
  const m = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  return m ? m[1] : s;
}

function jsonUnescapeMaybe(s: string) {
  if (!s) return s;
  const looks = /\\n|\\t|\\"|\\\\/.test(s);
  if (!looks) return s;
  try {
    if (!(s.startsWith('"') && s.endsWith('"'))) return JSON.parse('"' + s.replace(/"/g, '\\"') + '"');
    return JSON.parse(s);
  } catch {
    return s.replace(/\\n/g, '\n').replace(/\\"/g, '"').replace(/\\t/g, '\t').replace(/\\\\/g, '\\');
  }
}

function cleanArtifacts(s: string) {
  if (!s) return s;
  let out = s.replace(/\r/g, '').trim();
  out = out.replace(/\*\*(\s*)/g, '$1');
  out = out.replace(/\\{2,}/g, '\\');
  out = out.replace(/\\\s*$/gm, '');
  out = out.replace(/^[“”"']\s*/gm, '').replace(/\s*[“”"']$/gm, '');
  out = out.replace(/^[\\]([-*•])\s+/gm, '$1 ');
  out = out.replace(/^(?:[-•*]|\d+\.)\s*$/gm, '');
  out = out.replace(/\n{3,}/g, '\n\n');
  out = out.replace(/[\]}]+$/g, '');
  return out.trim();
}

function stripMarkdownBasic(s: string) {
  if (!s) return s;
  let out = s;

  out = out.replace(/^#{1,6}\s*/gm, '');
  out = out.replace(/\*\*(.*?)\*\*/g, '$1').replace(/__(.*?)__/g, '$1');
  out = out.replace(/`+/g, '');
  out = out.replace(/^[\-\*]\s+/gm, '• ');
  out = out.replace(/"/g, '');
  out = out.replace(/\n{3,}/g, '\n\n');

  // Make lines ending with ":" bold (headings)
  out = out.replace(/^(.+?):$/gm, '<strong>$1:</strong>');

  return out.trim();
}

function extractLeafletText(rawInput: string): string {
  if (!rawInput) return '';
  let raw = stripFences(rawInput).trim();

  const tryParse = (txt: string) => {
    try {
      return JSON.parse(txt);
    } catch {
      return null;
    }
  };
  const pickFrom = (obj: any): string | null => {
    if (!obj || typeof obj !== 'object') return null;
    if (typeof obj.leaflet_text === 'string') return obj.leaflet_text;
    if (obj.data && typeof obj.data.leaflet_text === 'string') return obj.data.leaflet_text;
    for (const k of Object.keys(obj)) {
      const v = (obj as any)[k];
      if (v && typeof v === 'object') {
        const inner = pickFrom(v);
        if (inner) return inner;
      }
    }
    return null;
  };

  const j1 = tryParse(raw);
  if (j1) {
    const lf = pickFrom(j1);
    if (lf) return cleanArtifacts(jsonUnescapeMaybe(lf));
  }

  const un1 = jsonUnescapeMaybe(raw).trim();
  const j2 = tryParse(un1);
  if (j2) {
    const lf = pickFrom(j2);
    if (lf) return cleanArtifacts(jsonUnescapeMaybe(lf));
  }

  const a = raw.indexOf('{');
  const b = raw.lastIndexOf('}');
  if (a !== -1 && b > a) {
    const cand = raw.slice(a, b + 1);
    const j3 = tryParse(cand);
    if (j3) {
      const lf = pickFrom(j3);
      if (lf) return cleanArtifacts(jsonUnescapeMaybe(lf));
    }
  }

  const rx = /"leaflet_text"\s*:\s*"([\s\S]*?)"(?:\s*,|\s*})/i;
  const m = raw.match(rx);
  if (m) {
    const captured = jsonUnescapeMaybe('"' + m[1] + '"');
    return cleanArtifacts(captured);
  }

  raw = raw.replace(/^_?hint"\s*:\s*null,?\s*$/gim, '').replace(/^"_?hint"\s*:\s*null,?\s*$/gim, '');

  return cleanArtifacts(jsonUnescapeMaybe(raw));
}

// Detect trivial connectors in many languages
function isTrivialConnector(s: string) {
  const w = (s || '').trim().toLowerCase().replace(/[.:;,\-–—]+$/g, '');
  const connectors = [
    'and', 'et', 'y', 'e', 'und', 'og', 'och', 'ja', 'i', 'a', 'és', 've',
    'و', 'и', 'και', 'এবং', 'અને', '및', '及', 'と', 'dan', 'veya', 'en', 'også',
  ];
  return connectors.includes(w);
}

function bulletifyBlock(text: string) {
  const rawLines = text.split('\n').map((s) => s.replace(/^[“”"']\s*/, '').trim());
  const normalized = rawLines.map((line) => line.replace(/^[\u2013\u2014\u2212]\s+/, '- '));

  const lines = normalized.filter((l) => {
    if (!l) return false;
    if (isTrivialConnector(l)) return false;
    const m = l.match(/^(-|•|\*|\d+\.)\s*(.*)$/);
    return m ? m[2].trim().length > 0 : true;
  });

  const isBullet = (r: string) => /^(-|•|\*|\d+\.)\s+/.test(r);
  const bulletLines = lines.filter(isBullet);

  if (bulletLines.length >= 1) {
    return (
      <ul style={styles.ul}>
        {bulletLines.map((r, i) => (
          <li key={i} style={styles.li}>
            {r.replace(/^(-|•|\*|\d+\.)\s+/, '').trim()}
          </li>
        ))}
      </ul>
    );
  }

  if (lines.length === 0) return null;

  const joined = lines.join(' ').trim();
  const capitalized = joined ? joined.charAt(0).toUpperCase() + joined.slice(1) : '';
  return <p style={styles.p}>{capitalized}</p>;
}

// Date the official document behind a leaflet was last checked, when the server reports one.
const pickChecked=(payload:any):string|null=>{const v=payload?.leaflet?.checked_at;return typeof v==='string'&&!Number.isNaN(Date.parse(v))?v:null;};
// Language of the current page, kept for helpers outside the component (set on every render).
let pageLang='en';
function renderLeafletPretty(leafletText: string, t: UIStrings, profile?:LeafletProfile, officialSearchUrl?:string) {
  if (!leafletText) return null;

  return <HumanMedicineLeaflet text={leafletText} profile={profile} officialSearchUrl={officialSearchUrl} headings={t.leafletHeadings as Record<string,string>||{}} notConfirmedNote={nearMatchCopy(pageLang).routeNotConfirmed} />;
}

const parseMatchesFromRawText = parseEquivalentCandidates;

/** Brand replacer for body content (not used for slogan) */
function stylizeBrand(html: string) {
  if (!html) return html;
  const logo = `<strong><span class="brand1">medi</span><span class="brand2">céa</span>®</strong>`;
  let out = html;
  out = out.replace(/<strong>\s*medicéa[™®]?\s*<\/strong>/gi, 'medicéa®');
  out = out.replace(/<b>\s*medicéa[™®]?\s*<\/b>/gi, 'medicéa®');
  out = out.replace(/medicéa[™®]?/gi, logo);
  out = out.replace(/medicea[™®]?/gi, logo);
  return out;
}

function boldConditionHeadings(raw: string) {
  if (!raw) return '';
  let out = raw;
  out = out.replace(/^(\s*\d+\)\s+.*)$/gm, '<strong>$1</strong>');
  out = out.replace(/^(?!\s*[-•*]\s)(.+?:)\s*$/gm, '<strong>$1</strong>');
  out = out.replace(/\r?\n/g, '<br>');
  out = out.replace(/&lt;(\/?strong)&gt;/g, '<$1>');
  return out;
}

/* -------------------------- MAIN -------------------------- */

// English labels first; translated on approval. The value is what the research matches against product labels.
const VET_SPECIES=[{value:'dog',label:'Dog'},{value:'cat',label:'Cat'},{value:'horse',label:'Horse'},{value:'rabbit',label:'Rabbit'},{value:'guinea pig',label:'Guinea pig'},{value:'ferret',label:'Ferret'},{value:'cattle',label:'Cattle'},{value:'sheep',label:'Sheep'},{value:'goat',label:'Goat'},{value:'pig',label:'Pig'}];
function Home({ petMode = false, originVariantSelectionEnabled=false }: { petMode?: boolean; originVariantSelectionEnabled?:boolean }) {
  const membershipEnabled=useMembershipPreview();
  const accountHref=useAccountHref();
  const {copy:membershipCopy}=useMembershipCopy();
  // localized group labels for condition groups
  const [groupLabels, setGroupLabels] = useState<Record<string, string>>({});

  // Hydration control for HTML-injected sections
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => setHydrated(true), []);

  const [t, setT] = useState<UIStrings>(enStrings as UIStrings);
  const [translating, setTranslating] = useState(false);

  // Conditions: translated map, options for datalist, and groups for browsing
  const [conditionMap, setConditionMap] = useState<Record<string, string>>({});
  const [conditionOptions, setConditionOptions] = useState<string[]>([]);
  const [conditionGroups, setConditionGroups] = useState<Array<{ id: string; label: string; items: string[] }> | undefined>(undefined);

  const { lang, setLang } = useLanguage();
  pageLang=lang;
  const [leafletChecked,setLeafletChecked]=useState<string|null>(null);
  const router = useRouter();
  const pendingSavedSearch = useRef<SavedSearch | null>(null);

  // Load translated conditions + groups
  useEffect(() => {
    let cancelled = false;

    (async () => {
      try {
        const transMod = await import(`../data/i18n/conditions/${(lang || 'en').toLowerCase()}.ts`).catch(() => null);
        const translations = (transMod && (transMod as any).default) || {};

        const groupMod = await import('../data/conditions').catch(() => null);
        let groupsArr: Array<{ id: string; label: string; items: string[] }> | undefined;
        if (groupMod) {
          const g1 =
            (groupMod as any).CONDITION_GROUPS ||
            (groupMod as any).groups ||
            (groupMod as any).default ||
            (groupMod as any);
          if (Array.isArray(g1)) {
            groupsArr = g1.map((g) => ({
              id: g.id || g.label || 'group',
              label: String(g.label || g.id || ''),
              items: Array.isArray(g.items) ? g.items : [],
            }));
          } else if (g1 && typeof g1 === 'object') {
            groupsArr = Object.entries(g1).map(([id, g]: any) => ({
              id: id,
              label: String(g?.label || id),
              items: Array.isArray(g?.items) ? g.items : [],
            }));
          }
        }

        const flat: Record<string, string> = {};
        const isGroupedTranslations =
          !!translations &&
          typeof translations === 'object' &&
          !Array.isArray(translations) &&
          Object.values(translations).some((v: any) => v && typeof v === 'object' && !Array.isArray(v));

        if (isGroupedTranslations) {
          for (const [_group, obj] of Object.entries(translations as Record<string, Record<string, string>>)) {
            if (!obj || typeof obj !== 'object') continue;
            for (const [key, label] of Object.entries(obj)) {
              if (typeof label === 'string' && label.trim()) flat[key] = label.trim();
            }
          }
        } else {
          for (const [key, label] of Object.entries(translations as Record<string, string>)) {
            if (typeof label === 'string' && label.trim()) flat[key] = label.trim();
          }
        }

        Object.assign(flat, conditionAdditions(lang).labels);
        groupsArr = [...(groupsArr || []), {id: 'additional', label: '', items: Object.keys(conditionAdditions(lang).labels)}];
        const labels = Object.values(flat).filter(Boolean).sort((a, b) => a.localeCompare(b));

        if (!cancelled) {
          setConditionMap(flat);
          setConditionOptions(labels);

          if (groupsArr && groupsArr.length > 0) {
            const norm = groupsArr
              .map((g) => ({
                id: g.id,
                label: g.label,
                items: (g.items || []).filter((k) => !!flat[k]),
              }))
              .filter((g) => g.items.length > 0);

            setConditionGroups(norm.length ? norm : undefined);
          } else {
            setConditionGroups(undefined);
          }
        }
      } catch {
        if (!cancelled) {
          setConditionMap({});
          setConditionOptions([]);
          setConditionGroups(undefined);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [lang]);

  // Load localized labels for group headings
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const get = async (code: string) => {
          try {
            const mod = await import(`../data/condition-groups/${code}.ts`);
            return (mod as any).default || {};
          } catch {
            return {};
          }
        };
        const code = (lang || 'en').toLowerCase();
        const cur = await get(code);
        const en = await get('en');
        const map = { ...en, ...cur };
        if (!cancelled) setGroupLabels(map);
      } catch {
        if (!cancelled) setGroupLabels({});
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [lang]);

  const langLabel: Record<string, string> = {
    en: 'English', it: 'Italiano', fr: 'Français', de: 'Deutsch', es: 'Español', pt: 'Português',
    nl: 'Nederlands', af: 'Afrikaans', ru: 'Русский', pl: 'Polski', tr: 'Türkçe', el: 'Ελληνικά',
    sv: 'Svenska', no: 'Norsk', da: 'Dansk', fi: 'Suomi', cs: 'Čeština', hu: 'Magyar', ro: 'Română',
    he: 'עברית', ar: 'العربية', zh: '中文', hi: 'हिन्दी', ja: '日本語', ko: '한국어',
  };

  useEffect(() => {
    document.documentElement.dir = isRTL(lang) ? 'rtl' : 'ltr';
  }, [lang]);

  useEffect(() => {
    let cancelled = false;
    setTranslating(true);
    (async () => {
      const strings = await loadStrings(lang as any);
      if (!cancelled) {
        setT(ensureDefaults(strings, enStrings as UIStrings));
        setTranslating(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [lang]);

  const ui = useMemo(() => safeUI(t), [t]);
  const core = useMemo(() => coreSiteCopy(lang), [lang]);
  const legal = useMemo(() => legalCore(lang), [lang]);

  type Mode =
    | 'international'
    | 'condition'
    | 'generic'
    | 'leaflet'
    | 'pets'
    | 'pet-generic'
    | 'pharmacy'
    | 'gp'
    | 'hospital'
    | 'laboratory'
    | 'imaging'
    | 'physiotherapy'
    | 'doctor'
    | 'triage';

  type PaywallReason = 'equivalentSearch' | 'leaflet' | 'pets' | 'generics' | 'triage';

  const [originCode, setOriginCode] = useState('');
  const savedHomeCountry = useRef('');
  useEffect(() => {
    if (!membershipEnabled) return;
    const controller = new AbortController();
    fetch('/api/membership/preferences', {cache:'no-store',signal:controller.signal})
      .then(response => response.ok ? response.json() : null)
      .then(data => {
        if (controller.signal.aborted) return;
        savedHomeCountry.current = defaultSourceCountry('',data?.homeCountry);
        setOriginCode(current => defaultSourceCountry(current,data?.homeCountry));
      }).catch(() => {/* A preference failure must not prevent a search. */});
    return () => controller.abort();
  }, [membershipEnabled]);
  const [targetCode, setTargetCode] = useState('');
  const [selectedDrug, setSelectedDrug] = useState('');
  const [selectedDosage, setSelectedDosage] = useState('');
  // Animal species for veterinary searches (preview research mode). Never inferred; the patient picks it.
  const [species, setSpecies] = useState('');
  const [selectedCondition, setSelectedCondition] = useState('');
  const [conditionDetails, setConditionDetails] = useState('');
  const [userNotes, setUserNotes] = useState('');
  const [mode, setMode] = useState<Mode>(petMode ? 'pets' : 'international');
  const [result, setResult] = useState<string>('');
  const [loading, setLoading] = useState(false);
  const [checkingAccess,setCheckingAccess]=useState(false);
  const [screen, setScreen] = useState<'search' | 'tools' | 'care' | 'results'>('search');
  const [activeSection, setActiveSection] = useState<'search' | 'tools' | 'care'>('search');
  const [pharmacistHint,setPharmacistHint]=useState(false);
  // medicéa Atlas (hybrid model): countries the Atlas answers for are read from it; every other country uses the web search.
  const [atlas,setAtlas]=useState<{names:string[];attribution:Record<string,string>}>({names:[],attribution:{}});
  const [atlasQuery,setAtlasQuery]=useState<{mode:'international'|'generic'|'leaflet';origin:string;target:string;name:string;dosage:string;key:number}|null>(null);
  // Warm the two Atlas search functions as soon as the page opens, so the first search does not wait for them to start.
  useEffect(()=>{for(const path of ['/api/atlas/variants','/api/atlas/equivalents'])fetch(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({warm:true})}).catch(()=>{});},[]);
  useEffect(()=>{let live=true;atlasCountriesFetch().then(r=>r.ok?r.json():null).then(d=>{if(!live||!Array.isArray(d?.countries))return;const on=d.countries.filter((c:any)=>c.enabled);setAtlas({names:on.map((c:any)=>String(c.name)),attribution:Object.fromEntries(on.map((c:any)=>[String(c.name),String(c.attribution_text||'')]))});}).catch(()=>{});return()=>{live=false;};},[]);
  const DATABASE_COUNTRIES=atlas.names;
  // Whether someone is signed in: decides the header label (Log in / Account). null until known.
  const [signedIn,setSignedIn]=useState<boolean|null>(null);
  // Searches left, shown on the Account button (owner, 7 Dec 2026). Atlas searches are free and never change it.
  const [searchesLeft,setSearchesLeft]=useState<string>('');
  const refreshSearchesLeft=useCallback(()=>{if(!membershipEnabled)return;fetch('/api/membership/status',{cache:'no-store'}).then(r=>r.ok?r.json():null).then(d=>{if(!d?.signedIn){setSearchesLeft('');return;}
   if(d.complimentary||d.premium){setSearchesLeft('∞');return;}
   const free=Math.max(0,Number(d.limit||0)-Number(d.used||0)-Number(d.freeReserved||0));const trial=d.trialAvailable?Math.max(0,Number(d.trialLimit||0)-Number(d.trialUsed||0)):0;
   setSearchesLeft(String(free+trial+Math.max(0,Number(d.bundleRemaining||0))));}).catch(()=>{});},[membershipEnabled]);
  useEffect(()=>{if(signedIn)refreshSearchesLeft();},[signedIn,refreshSearchesLeft,result]);
  useEffect(()=>{const on=()=>refreshSearchesLeft();window.addEventListener('focus',on);window.addEventListener('medicea:search-used',on);return()=>{window.removeEventListener('focus',on);window.removeEventListener('medicea:search-used',on);};},[refreshSearchesLeft]);
  useEffect(()=>{if(!membershipEnabled)return;let live=true;fetch('/api/membership/access',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({module:'medicine'})}).then(r=>{if(live)setSignedIn(r.status!==401);}).catch(()=>{});return()=>{live=false;};},[membershipEnabled]);
  const [searched, setSearched] = useState(false);
  const searchVersion = useRef(0);
  const [searchFailed, setSearchFailed] = useState(false);
  const [pharmacyTrip, setPharmacyTrip] = useState<PharmacyTrip | null>(null);
  const [pharmacyOpen, setPharmacyOpen] = useState(false);
  const [selectedMedicine, setSelectedMedicine] = useState<string | null>(null);
  const pharmacyTripRef = useRef<PharmacyTrip | null>(null);
  const pharmacyOpenRef = useRef(false);

  useLayoutEffect(() => {
    if(new URLSearchParams(window.location.search).get('resume')==='1'&&restorePendingSearch())return;
    if (pendingSavedSearch.current) {
      const saved = pendingSavedSearch.current;
      if ((saved.mode === 'pets' || saved.mode === 'pet-generic') === petMode) {pendingSavedSearch.current = null; applySavedSearch(saved);}
      return;
    }
    if (isPharmacyTripEntry(window.history.state, pharmacyTripRef.current)) return;
    resetFieldsForMode(petMode ? 'pets' : 'international');
    if (petMode) {setActiveSection('search'); return;}
    const navigation = new URLSearchParams(window.location.search);
    if (navigation.get('service') === 'pharmacy') {
      resetFieldsForMode('pharmacy'); setActiveSection('care'); setUserAddress(navigation.get('location') || ''); return;
    }
    const section = navigation.get('section');
    if (section === 'tools' || section === 'care') {
      setScreen(section); setActiveSection(section);
    }
  }, [petMode]);

  function restoreMedicineResults() {
    pharmacyOpenRef.current = false; setPharmacyOpen(false);
    const scrollY = pharmacyTripRef.current?.scrollY ?? 0;
    requestAnimationFrame(() => requestAnimationFrame(() => window.scrollTo({top:scrollY,behavior:'instant'})));
  }
  function backFromPharmacy() {
    if (isPharmacyTripEntry(window.history.state, pharmacyTripRef.current)) window.history.back();
    else restoreMedicineResults();
  }
  function abandonPharmacyTrip() {
    const trip = pharmacyTripRef.current;
    if (trip && isPharmacyTripEntry(window.history.state, trip)) {
      const {mediceaPharmacyTrip, ...state} = window.history.state;
      window.history.replaceState(state, '', trip.returnUrl);
    }
    pharmacyTripRef.current = null; pharmacyOpenRef.current = false;
    setPharmacyTrip(null); setPharmacyOpen(false);
  }
  function openPharmacyTrip(country: string, medicine?: string, service: 'pharmacy' | 'gp' = 'pharmacy') {
    const trip: PharmacyTrip = {id:crypto.randomUUID(), country, service,
      medicines:medicine ? [medicine] : pharmacyReminder(selectedDrug,matches),
      returnUrl:window.location.pathname + window.location.search + window.location.hash,
      scrollY:window.scrollY};
    pharmacyTripRef.current = trip; pharmacyOpenRef.current = true;
    setPharmacyTrip(trip); setPharmacyOpen(true);
    const destination = new URL(window.location.href);
    destination.searchParams.set('service',service); destination.searchParams.set('location',country);
    destination.hash = '';
    window.history.pushState(pharmacyHistoryEntry(window.history.state,trip.id), '', destination);
    requestAnimationFrame(() => window.scrollTo({top:0,behavior:'instant'}));
  }
  useEffect(() => {
    const onHistory = (event: PopStateEvent) => {
      if (isPharmacyTripEntry(event.state, pharmacyTripRef.current)) {
        pharmacyOpenRef.current = true; setPharmacyOpen(true);
        requestAnimationFrame(() => window.scrollTo({top:0,behavior:'instant'}));
      } else if (pharmacyOpenRef.current) restoreMedicineResults();
    };
    window.addEventListener('popstate',onHistory);
    return () => window.removeEventListener('popstate',onHistory);
  }, []);

  function revealWorkspace() {
    requestAnimationFrame(() => {
      const nav = document.getElementById('workspace-start');
      if (!nav) return;
      const headerBottom = document.querySelector('.site-header')?.getBoundingClientRect().bottom ?? 0;
      const rect = nav.getBoundingClientRect();
      // Switching visible tabs must not move the page. Reveal navigation only
      // when returning from results or a tool further down the page.
      if (rect.top < headerBottom || rect.bottom > window.innerHeight) {
        window.scrollTo({ top: Math.max(0, window.scrollY + rect.top - headerBottom - 12), behavior: 'instant' });
      }
    });
  }
  function showScreen(next: 'search' | 'tools' | 'care' | 'results') {
    if (pharmacyOpenRef.current) abandonPharmacyTrip();
    const returningFromResults = screen === 'results' && next !== 'results';
    setScreen(next);
    if (next === 'tools' || next === 'care') setActiveSection(next);
    if (returningFromResults) {
      requestAnimationFrame(() => window.scrollTo({ top: 0, behavior: 'instant' }));
    } else revealWorkspace();
  }
  function clearSearch() {
    setOriginVariants([]);setOriginProduct(null);setOriginIdentificationStopped(false);setOriginUnconfirmedCount(0);setOriginPartialProfiles([]);setOriginCoverageComplete(true);originChoiceHistory.current=[];
    resetFieldsForMode(mode);setSpecies('');
    setOriginCode(savedHomeCountry.current); setTargetCode(''); setSearched(false);
    showScreen('search');
  }
  const [visits, setVisits] = useState<number | null>(null);
  const [leafletRaw, setLeafletRaw] = useState('');
  const [originLeafletPending,setOriginLeafletPending]=useState(false);
  const [searchProgress,setSearchProgress]=useState('');
  const [originLeafletError,setOriginLeafletError]=useState(false);
  const [originUnconfirmedCount,setOriginUnconfirmedCount]=useState(0);
  const [originVerifying,setOriginVerifying]=useState(false);
  const [originVerifyError,setOriginVerifyError]=useState('');
  const [originVerifyToken,setOriginVerifyToken]=useState('');
  const [originPartialProfiles,setOriginPartialProfiles]=useState<any[]>([]);
  const [originCoverageComplete,setOriginCoverageComplete]=useState(true);
  const [originUnchecked,setOriginUnchecked]=useState<string[]>([]);
  const [originIdentificationStopped,setOriginIdentificationStopped]=useState(false);
  const [originLeafletVisible, setOriginLeafletVisible] = useState(true);
  const [matches, setMatches] = useState<any[]>([]);
  const [similar, setSimilar] = useState<any[]>([]);
  const [partial, setPartial] = useState<any[]>([]);
  const [pharmacistCardOpen,setPharmacistCardOpen]=useState(false);
  const [pharmacistTranslation,setPharmacistTranslation]=useState<{key:string;status:'loading'|'ready'|'failed';cards:{code:string;language:string;intro:string;form:string;usual:string;ask:string}[]}|null>(null);
  useEffect(()=>{
    if(!pharmacistCardOpen||!targetCode)return;
    const key=targetCode+'|'+lang;
    if(pharmacistTranslation&&pharmacistTranslation.key===key&&pharmacistTranslation.status!=='failed')return;
    let cancelled=false;
    setPharmacistTranslation({key,status:'loading',cards:[]});
    fetch('/api/openai/pharmacist-card',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({country:targetCode,lang})})
      .then(r=>r.ok?r.json():Promise.reject(new Error('status')))
      .then(d=>{if(!cancelled)setPharmacistTranslation({key,status:Array.isArray(d?.cards)&&d.cards.length?'ready':'failed',cards:Array.isArray(d?.cards)?d.cards:[]});})
      .catch(()=>{if(!cancelled)setPharmacistTranslation({key,status:'failed',cards:[]});});
    return ()=>{cancelled=true;};
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[pharmacistCardOpen,targetCode,lang]);
  const [originVariants,setOriginVariants]=useState<OriginVariant[]>([]);
  const [originProduct,setOriginProduct]=useState<OriginVariant|null>(null);
  const originChoiceHistory=useRef<OriginVariant[]>([]);
  const [petOriginIngredients, setPetOriginIngredients] = useState<VeterinaryIngredient[]>([]);
  const [searchAccess,setSearchAccess]=useState<string|undefined>();
  const [leafletLoading, setLeafletLoading] = useState<Record<string, boolean>>({});
  const [leaflets, setLeaflets] = useState<Record<string, string>>({});
  const [viewLeaflet, setViewLeaflet] = useState<Record<string, boolean>>({});
  const [savedSearches, setSavedSearches] = useState<SavedSearch[]>([]);
  const [saveMessage, setSaveMessage] = useState('');
  const [restoredSearch, setRestoredSearch] = useState<SavedSearch | null>(null);
  const completedSearchContext = useRef<{lang:string;mode:Mode;originCode:string;targetCode:string;selectedDrug:string;selectedDosage:string} | null>(null);
  const [petInformation, setPetInformation] = useState<Record<string,VeterinarySection[]>>({});
  useEffect(() => {
    try {setSavedSearches(readSavedSearches(localStorage.getItem(SAVED_SEARCH_KEY)));} catch {}
    const sync=(event:StorageEvent)=>{if(event.key===SAVED_SEARCH_KEY || event.key===null) setSavedSearches(readSavedSearches(event.newValue));};
    window.addEventListener('storage',sync);return ()=>window.removeEventListener('storage',sync);
  }, []);
  function saveCurrentSearch() {
    if(originVariants.length)return;
    if (!isSavedMode(mode) || loading || searchFailed || !searched) return;
    try {
      const existing=readSavedSearches(localStorage.getItem(SAVED_SEARCH_KEY));
      const context=completedSearchContext.current;
      if (!context || !isSavedMode(context.mode)) return;
      const next=addSavedSearch(existing,{...context,id:crypto.randomUUID(),savedAt:new Date().toISOString(),mode:context.mode,
        result,leafletRaw,matches,petOriginIngredients,leaflets,petInformation,searchAccess});
      localStorage.setItem(SAVED_SEARCH_KEY,JSON.stringify(next));setSavedSearches(next);
      setSaveMessage(`${savedSearchCopy(lang).save} ✓ · ${savedSearchCopy(lang).notice}`);
    } catch {setSaveMessage(savedSearchCopy(lang).error);}
  }
  function removeSavedSearch(id:string) {
    try {const next=readSavedSearches(localStorage.getItem(SAVED_SEARCH_KEY)).filter(s=>s.id!==id);
      localStorage.setItem(SAVED_SEARCH_KEY,JSON.stringify(next));setSavedSearches(next);setSaveMessage('');
    } catch {setSaveMessage(savedSearchCopy(lang).error);}
  }
  function applySavedSearch(saved:SavedSearch) {
    if(!modeVisible(saved.mode))return;
    setOriginVariants([]);setOriginProduct(null);setOriginIdentificationStopped(false);setOriginUnconfirmedCount(0);setOriginCoverageComplete(true);originChoiceHistory.current=[];
    resetFieldsForMode(saved.mode);
    completedSearchContext.current=saved;
    setOriginCode(saved.originCode);setTargetCode(saved.targetCode);setSelectedDrug(saved.selectedDrug);setSelectedDosage(saved.selectedDosage);
    setResult(DOMPurify.sanitize(saved.result));setLeafletRaw(saved.leafletRaw);setMatches(saved.matches);setSelectedMedicine(null);
    setPetOriginIngredients(saved.petOriginIngredients);setLeaflets(saved.leaflets);setPetInformation(saved.petInformation);
    setSearchAccess(saved.searchAccess);
    setSearchFailed(false);setSearched(true);setScreen('results');setActiveSection(saved.mode==='generic'||saved.mode==='leaflet'?'tools':'search');
    setRestoredSearch(saved);setSaveMessage('');
    if (SUPPORTED_LANGS.includes(saved.lang as any)) setLang(saved.lang as typeof lang);
    requestAnimationFrame(()=>window.scrollTo({top:0,behavior:'instant'}));
  }
  function openSavedSearch(saved:SavedSearch) {
    abandonPharmacyTrip();
    const isPet=saved.mode==='pets'||saved.mode==='pet-generic';
    if (isPet !== petMode) {pendingSavedSearch.current=saved;router.push(isPet?'/pets':'/');}
    else {window.history.replaceState(window.history.state,'',isPet?'/pets':'/');applySavedSearch(saved);}
  }
  const [userAddress, setUserAddress] = useState('');
  const [useGeo, setUseGeo] = useState(false);
  const geo=useCareLocation(useGeo);
  const [paywallVisible, setPaywallVisible] = useState(false);
  const [paywallReason, setPaywallReason] = useState<PaywallReason | null>(null);

  const [doctorSpec, setDoctorSpec] = useState('');

  useEffect(() => {
    fetch('https://counterapi.dev/api/hit/medicea.vercel.app/visits')
      .then((res) => res.json())
      .then((d) => setVisits(d.value))
      .catch(() => setVisits(null));
  }, []);

  function resetFieldsForMode(m: Mode) {
    setOriginVariants([]);setOriginProduct(null);setOriginIdentificationStopped(false);setOriginUnconfirmedCount(0);setOriginCoverageComplete(true);originChoiceHistory.current=[];
    setSearchAccess(undefined);setPharmacistHint(false);
    abandonPharmacyTrip();
    searchVersion.current += 1;
    setLoading(false);
    setMode(m);
    setRestoredSearch(null);setSaveMessage('');setPetInformation({});completedSearchContext.current=null;
    setScreen('search');
    setSearched(false);
    setResult('');
    setSelectedDrug('');
    setSelectedDosage('');
    setSelectedCondition('');
    setConditionDetails('');
    setUserNotes('');
    setMatches([]); setSimilar([]); setPartial([]); setPharmacistCardOpen(false); setSelectedMedicine(null);
    setPetOriginIngredients([]);
    setLeafletRaw('');
    setOriginLeafletPending(false);setOriginLeafletError(false);
    setOriginLeafletVisible(true);
    setLeaflets({});
    setLeafletLoading({});
    setViewLeaflet({});
    setUserAddress('');
    setDoctorSpec('');
    setUseGeo(false);
    if (screen === 'results') requestAnimationFrame(() => window.scrollTo({ top: 0, behavior: 'instant' }));
    else revealWorkspace();
  }

  const plainText = useMemo(() => (typeof result === 'string' ? result : ''), [result]);

  const formattedHTML = useMemo(() => {
    if (!plainText) return '';
    return mode === 'condition' ? boldConditionHeadings(plainText) : plainText;
  }, [plainText, mode]);

  function restorePendingSearch() {
    const draft=takeSearchDraft('medicea.pending-search');
    if(!draft||!['international','generic','leaflet','condition','pets','pet-generic','triage'].includes(draft.mode)||!modeVisible(draft.mode)||
      (draft.mode==='pets'||draft.mode==='pet-generic')!==petMode)return false;
    resetFieldsForMode(draft.mode);
    const text=(value:unknown,max=10000)=>typeof value==='string'?value.slice(0,max):'';
    setOriginCode(text(draft.originCode,100));setTargetCode(text(draft.targetCode,100));
    setSelectedDrug(text(draft.selectedDrug,300));setSelectedDosage(text(draft.selectedDosage,300));
    setSelectedCondition(text(draft.selectedCondition,300));setConditionDetails(text(draft.conditionDetails));setUserNotes(text(draft.userNotes));
    if(SUPPORTED_LANGS.includes(draft.lang))setLang(draft.lang);
    setActiveSection(draft.mode==='generic'||draft.mode==='leaflet'||draft.mode==='condition'||draft.mode==='triage'?'tools':'search');
    if(draft.searched&&isSavedMode(draft.mode)) {
      // Reuse the explicit saved-result validator before restoring generated content.
      const [saved]=readSavedSearches(JSON.stringify([{...draft,id:'pending',savedAt:new Date().toISOString()}]));
      if(saved)applySavedSearch(saved);
    }
    window.history.replaceState(window.history.state,'',petMode?'/pets':'/');
    return true;
  }
  useEffect(()=>{
    if(!membershipEnabled)return;
    const save=()=>storeSearchDraft('medicea.pending-search',{mode,lang,originCode,targetCode,selectedDrug,selectedDosage,selectedCondition,conditionDetails,userNotes,
      searched:searched&&!loading&&!searchFailed&&!originVariants.length,result,leafletRaw,matches,petOriginIngredients,leaflets,petInformation,searchAccess});
    window.addEventListener(SAVE_DRAFT_EVENT,save);return()=>window.removeEventListener(SAVE_DRAFT_EVENT,save);
  },[membershipEnabled,mode,lang,originCode,targetCode,selectedDrug,selectedDosage,selectedCondition,conditionDetails,userNotes,searched,loading,searchFailed,result,leafletRaw,matches,petOriginIngredients,leaflets,petInformation,searchAccess]);

  const handleSearch = async (selection?:OriginVariant) => {
    if(loading||checkingAccess)return;
    const version = ++searchVersion.current;
    // Two-tier origin: a "to be confirmed" candidate is verified from its official
    // documents first. Only a fully verified record continues to leaflet and equivalence.
    if(selection?.pending){
      const verifyCopy=originVerifyCopy(lang);
      setOriginVerifyError('');setOriginVerifyToken(selection.token);setOriginVerifying(true);setCheckingAccess(true);
      try{
        const response=await membershipFetch('/api/openai/verify-origin',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({drugName:selectedDrug,originCountry:originCode,originSelection:selection.token})});
        const verified=await response.json().catch(()=>null);
        if(version!==searchVersion.current)return;
        if(!response.ok||!verified?.variant?.token){setOriginVerifyError(verified?.error==='ORIGIN_VERIFICATION_MISMATCH'?verifyCopy.mismatch:verified?.error==='ORIGIN_VERIFICATION_INCOMPLETE'?verifyCopy.incomplete:verifyCopy.unavailable);return;}
        setCheckingAccess(false);setOriginVerifying(false);
        await handleSearch(verified.variant as OriginVariant);return;
      }catch(error){
        if(error instanceof MembershipAccessError)return;
        setOriginVerifyError(verifyCopy.unavailable);return;
      }finally{setCheckingAccess(false);setOriginVerifying(false);}
    }
    setOriginIdentificationStopped(false);setOriginUnconfirmedCount(0);setOriginCoverageComplete(true);setOriginVerifyError('');
    if (mode === 'triage') return;

    /* ---------------- LOCAL SEARCH BRANCH: open Google Maps ---------------- */
    if (isCareMode(mode)) {
      const href=careLaunchUrl(mode,useGeo ? geo.coordinates : userAddress.trim(),doctorSpec,typeof navigator!=='undefined'?navigator.userAgent:'');
      if (!href) return;
      if (typeof window !== 'undefined') {
        if(href.startsWith('geo:'))window.location.assign(href);
        else window.open(href, '_blank', 'noopener,noreferrer');
      }
      return; // prevent falling into AI path
    }
    /* ---------------------------------------------------------------------- */
    // Atlas countries: answered from the official registers, with no AI call, no sign-in and no usage count.
    // If the Atlas country list has not loaded (database briefly unreachable), ask again before choosing the web search.
    let atlasNames=atlas.names;
    if(!atlasNames.length&&!selection&&!petMode){try{const r=await atlasCountriesFetch();const d=r.ok?await r.json():null;if(Array.isArray(d?.countries)){const on=d.countries.filter((c:any)=>c.enabled);atlasNames=on.map((c:any)=>String(c.name));setAtlas({names:atlasNames,attribution:Object.fromEntries(on.map((c:any)=>[String(c.name),String(c.attribution_text||'')]))});}}catch{/* web search as before */}}
    if(!selection&&!petMode&&(mode==='international'||mode==='generic'||mode==='leaflet')&&selectedDrug.trim().length>=3&&atlasNames.includes(originCode)&&(mode!=='international'||atlasNames.includes(targetCode))){
      // Results need a signed-in account (owner, 6 December 2026). Atlas searches are not counted against the allowance.
      if(membershipEnabled){
        setCheckingAccess(true);
        try{const r=await fetch('/api/membership/access',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({module:'medicine'})});
          if(r.status===401){setSignedIn(false);window.dispatchEvent(new CustomEvent(ACCESS_EVENT,{detail:{reason:'SIGN_IN_REQUIRED'}}));return;}
        }catch{/* the Atlas routes check again */}finally{setCheckingAccess(false);}
      }
      setOriginVariants([]);setOriginProduct(null);setLeafletRaw('');setMatches([]);setSearchFailed(false);setResult('');
      setAtlasQuery({mode,origin:originCode,target:targetCode,name:selectedDrug.trim(),dosage:selectedDosage||'',key:Date.now()});
      setSearched(true);showScreen('results');return;
    }
    setAtlasQuery(null);
    setCheckingAccess(true);
    try {await checkMembershipAccess(membershipEnabled,mode==='condition'?'health':'medicine');}catch{return;}finally{setCheckingAccess(false);}

    // PREMIUM-ONLY MODES: Pets, Generics, Triage (search button)
type PremiumMode = Extract<Mode, 'pets' | 'pet-generic' | 'generic' | 'triage'>;
const isPremiumMode = (m: Mode): m is PremiumMode =>
  m === 'pets' || m === 'pet-generic' || m === 'generic' || m === 'triage';

if (!membershipEnabled && !BETA_TESTING && isPremiumMode(mode)) {
  const reason: PaywallReason = (mode === 'pets' || mode === 'pet-generic') ? 'pets' : mode === 'generic' ? 'generics' : 'triage';
  setPaywallReason(reason);
  setPaywallVisible(true);
  return;
}

    // FREE-TIER LIMITS (client/local)
    if (!membershipEnabled && LIMITS_ON) {
      if (mode === 'international' && !hasFreeQuota('equivalentSearch')) {
        setPaywallReason('equivalentSearch');
        setPaywallVisible(true);
        return;
      }
      if (mode === 'leaflet' && !hasFreeQuota('leaflet')) {
        setPaywallReason('leaflet');
        setPaywallVisible(true);
        return;
      }
    }

    // Identify the origin before any destination search, leaflet or usage charge.
    if(originVariantSelectionEnabled&&(mode==='international'||mode==='generic'||mode==='leaflet'||mode==='pets'||mode==='pet-generic')&&!selection){
      if((mode==='pets'||mode==='pet-generic')&&!species){setResult('Please select the animal species before searching.');setSearched(true);showScreen('results');return;}
      setCheckingAccess(true);setSearchProgress(mode==='pets'||mode==='pet-generic'?'We are identifying your pet medicine in the official veterinary sources…':'We are identifying your medicine in the official sources…');
      try {
        const response=await membershipFetch('/api/openai/origin-variants',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({drugName:selectedDrug,originCountry:originCode,drugDosage:selectedDosage||'',...((mode==='pets'||mode==='pet-generic')&&species?{species}:{})})});
        if(!response.ok){
          const failure=await response.json().catch(()=>null);
          if(version!==searchVersion.current)return;
          if(failure?.error==='ORIGIN_STRENGTH_MISMATCH'){
            setOriginIdentificationStopped(true);
            setOriginVariants([]);setOriginProduct(null);setLeafletRaw('');setMatches([]);setSearchFailed(false);
            setResult('The entered strength was not found for this medicine in the checked sources. Check the strength and units, or leave strength blank to choose a product.');setSearched(true);showScreen('results');return;
          }
          if(failure?.error==='ORIGIN_DETAILS_UNCONFIRMED'){
            setOriginIdentificationStopped(true);
            setOriginVariants([]);setOriginProduct(null);setLeafletRaw('');setMatches([]);setSearchFailed(false);
            setResult(mode==='pets'||mode==='pet-generic'?'We found this product, but could not confirm its full ingredients, strength, form and route for the selected animal species in the official sources. No matching search was started. You can try again with the strength shown on the pack, or show the exact product leaflet to a veterinarian or pharmacist.':'We found product information, but could not confirm the full ingredients, strength, form, route and release. No matching search was started. Check the exact product leaflet with a pharmacist.');setSearched(true);showScreen('results');return;
          }
          throw Error('Origin identification unavailable');
        }
        const payload=await response.json();
        if(version!==searchVersion.current)return;
        if(!Array.isArray(payload.variants)||!payload.variants.length)throw Error('Origin identification unavailable');
        setOriginIdentificationStopped(false);
        originChoiceHistory.current=payload.variants;
        setOriginUnconfirmedCount(Array.isArray(payload.unconfirmedVariants)?payload.unconfirmedVariants.length:0);
        setOriginPartialProfiles(Array.isArray(payload.unconfirmedVariants)?payload.unconfirmedVariants:[]);
        setOriginCoverageComplete(payload.coverageComplete!==false);setOriginUnchecked(Array.isArray(payload.unchecked)?payload.unchecked.filter((item:any)=>typeof item==='string'):[]);
        { // Always ask for confirmation, even for one source-confirmed product.
          setOriginVariants(payload.variants);setOriginProduct(null);setLeafletRaw('');setMatches([]);setResult('');setSearchFailed(false);setRestoredSearch(null);setSaveMessage('');completedSearchContext.current=null;
          setSearched(true);showScreen('results');return;
        }

      } catch(error){
        if(version!==searchVersion.current)return;
        if(error instanceof MembershipAccessError)return;
        setOriginVariants([]);setLeafletRaw('');setMatches([]);setSearchFailed(true);setResult(F(ui,'medicineServiceError','Medicine information is temporarily unavailable. Please try again shortly.'));setSearched(true);showScreen('results');return;
      } finally {setCheckingAccess(false);setSearchProgress('');}
    }

    // SERVER-SIDE LIMITS
    if (!membershipEnabled && LIMITS_ON && mode === 'international') {
      const { allowed } = await registerUsage('equivalentSearch');
      if (!allowed) {
        setPaywallReason('equivalentSearch');
        setPaywallVisible(true);
        return;
      }
    }

    if (!membershipEnabled && LIMITS_ON && mode === 'leaflet') {
      const { allowed } = await registerUsage('leaflet');
      if (!allowed) {
        setPaywallReason('leaflet');
        setPaywallVisible(true);
        return;
      }
    }

    if (version !== searchVersion.current) return;
    setSearchFailed(false);
    setRestoredSearch(null);setSaveMessage('');setPetInformation({});
    completedSearchContext.current={lang,mode,originCode,targetCode,selectedDrug,selectedDosage};
    setSearched(true);
    showScreen('results');
    setLoading(true);
    setResult(F(ui, 'searching', 'Searching…'));
    setSearchProgress((mode==='international'||mode==='generic'||mode==='pets'||mode==='pet-generic')&&selection?'We are checking the official sources for your medicine…':'');
    setMatches([]); setSimilar([]); setPartial([]); setPharmacistCardOpen(false); setSelectedMedicine(null);
    setOriginVariants([]);setOriginProduct(selection||null);
    setPetOriginIngredients([]);
    setSearchAccess(undefined);
    setLeafletRaw('');setLeafletChecked(null);
    setOriginLeafletVisible(true);
    setLeaflets({});
    setLeafletLoading({});
    setViewLeaflet({});

    const originCountry = originCode || '';
    const targetCountry = targetCode || '';
    const drugName = selectedDrug || '';
    const drugDosage = selectedDosage || '';
    const progressive=membershipEnabled&&originVariantSelectionEnabled&&mode==='international';
    let acceptOriginLeaflet=true;
    setOriginLeafletPending(progressive);setOriginLeafletError(false);

    try {
      // Count usage locally only after all checks passed
      if (!membershipEnabled && LIMITS_ON && mode === 'international') {
        incrementUsage('equivalentSearch');
      }

      if (!membershipEnabled && LIMITS_ON && mode === 'leaflet') {
        incrementUsage('leaflet');
      }

      if (mode === 'leaflet') {
        const res = await membershipFetch('/api/openai/leaflet', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          // The patient's chosen and confirmed variant goes with the request, so the leaflet is written from that
          // product's own official document (the same method as in the equivalents search).
          body: JSON.stringify({ originCountry, drugName:selection?.name||drugName, drugDosage:selection?selection.ingredients.map(i=>i.strength).join(' + '):drugDosage, lang, ...(selection?{selectedProduct:leafletIdentity(selection,selection.name,originCountry)}:{}) }),
        });
        if (res.status===503) { if (version !== searchVersion.current) return; setResult(nearMatchCopy(lang).summaryUnavailable); setLoading(false); return; }
        if (!res.ok) throw new Error('Medicine service unavailable');
        const payload = await res.json();
      if (version !== searchVersion.current) return;
        setLeafletRaw(pickText(payload));setLeafletChecked(pickChecked(payload));
        setResult('');
        setLoading(false);
        return;
      }

      if (mode === 'condition') {
        const country = targetCountry || originCountry;

        const query = `
You are a careful medical information assistant. Write in ${lang}. Audience: layperson.
**Do NOT diagnose. Do NOT give specific doses.** Use metric units. If something is unknown, say "Not available".

Condition: "${selectedCondition}"
Country focus: ${country || 'Not specified'}
User context (optional): ${conditionDetails || 'None'}
Allergies / other conditions (optional): ${userNotes || 'None'}

Return **clear, concise Markdown** with these sections and short bullet points where natural. Use localized headings if obvious in ${lang}:

1) Quick summary — 100 words max.
2) What it usually is & common causes — bullets.
3) What you can do now (self-care & lifestyle) — bullets; safe, generic, no dosing.
4) Medicines in ${country || "the user's country"} — split into **OTC vs Rx**; generic examples only; note if access requires a prescription or pharmacist consultation.
5) How to navigate the healthcare system in ${country || "the user's country"} — step-by-step (e.g., pharmacist → GP/primary care → specialist; how referrals/urgent care typically work). Include useful links on the healthcare system in ${country || "the user's country"}.
6) What to say to a pharmacist/doctor — 1–2 short example phrases the user can read out **in ${lang}**.
7) Red flags — bullet list of symptoms that require urgent care **now**.
8) Special populations — pregnancy, children, older adults, chronic conditions (concise bullets).
9) Trusted authorities to search — name national services/regulator (e.g., NHS, Ministry of Health, medicines regulator). **Names only; no links.**
10) Recommendations

Tone: calm, supportive, non-alarming. Be country-aware about access rules and pathways. Keep it compact.
`.trim();

        const res = await membershipFetch('/api/ai-search', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            query,
            mode,
            originCountry,
            targetCountry,
            selectedDrug,
            selectedDosage,
            selectedCondition: selectedCondition.trim(),
            conditionDetails,
            userNotes,
            lang,
          }),
        });

        if (!res.ok) throw new Error('Medicine service unavailable');
        const txt = pickText(await res.json());
      if (version !== searchVersion.current) return;
        const cleaned = stripMarkdownBasic(cleanArtifacts(txt));
        setResult(cleaned || F(ui, 'noResult', 'No results.'));
        setLoading(false);
        return;
      }

      if (!membershipEnabled && mode !== 'pets' && mode !== 'pet-generic') {
      void fetch('/api/openai/leaflet', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ originCountry, drugName:selection?.name||drugName, drugDosage:selection?selection.ingredients.map(i=>i.strength).join(' + '):drugDosage, lang, ...(selection?{selectedProduct:leafletIdentity(selection,selection.name,originCountry)}:{}) }),
      }).then(async leafletResp=>{
        if(!leafletResp.ok)return;
        const leafletPayload=await leafletResp.json();
        if(acceptOriginLeaflet&&version===searchVersion.current){setLeafletRaw(pickText(leafletPayload));setLeafletChecked(pickChecked(leafletPayload));}
      }).catch(()=>{});
      }

      const endpoint =
        mode === 'international'
          ? '/api/openai/equivalent-search'
          : mode === 'generic'
          ? '/api/openai/generics'
          : mode === 'pet-generic'
          ? '/api/openai/pet-generics'
          : '/api/openai/pets';

      const applyMatches=(payload2:any)=>{
      setSearchAccess(payload2.searchAccess);
      setSimilar(mode==='international'&&Array.isArray(payload2?.similar)?payload2.similar:[]);
      setPartial(mode==='international'&&Array.isArray(payload2?.partial)?payload2.partial:[]);
      if(membershipEnabled&&payload2.originLeaflet){setLeafletRaw(pickText(payload2.originLeaflet));setLeafletChecked(pickChecked(payload2.originLeaflet));}
      if (mode === 'pets' || mode === 'pet-generic') setPetOriginIngredients(veterinaryIngredients(payload2.originProfile));

      if (Array.isArray(payload2?.matches) && (payload2.matches.length || mode === 'international' || ((mode === 'generic' || mode === 'pets' || mode === 'pet-generic') && originVariantSelectionEnabled))) {
        setMatches(payload2.matches);
        if (!payload2.matches.length && (mode === 'pets' || mode === 'pet-generic')) setResult('We could not confirm a veterinary medicine for this species with exactly the same active ingredients, strength and form. This does not establish that none exists. Please ask a veterinarian or local pharmacist to check.');
        else if (!payload2.matches.length && mode === 'generic') setResult('We could not confirm a non-branded generic with exactly the same active ingredients, strength and form in this country. This does not establish that none exists. Please ask a local pharmacist to check.');
        else if (!payload2.matches.length) setResult((Array.isArray(payload2?.similar)&&payload2.similar.length)||(Array.isArray(payload2?.partial)&&payload2.partial.length)?'No medicine with exactly the same active ingredients, strength and form was found in the destination country. Similar products are listed below; they are NOT equivalents. Show your medicine or its leaflet to a local pharmacist.':'We could not confirm a matching medicine. This does not establish that no equivalent exists. Please ask a local pharmacist to check the ingredients and strength.');
      } else if (payload2?.equivalentResults?.raw_text) {
        const parsed = parseMatchesFromRawText(payload2.equivalentResults.raw_text);
        setMatches(parsed);
        if (!parsed.length) setResult(pickText(payload2) || F(ui, 'noResult', 'No results.'));
      } else {
        const raw = pickText(payload2) || '';
        setResult(raw || F(ui, 'noResult', 'No results.'));
      }

        setLoading(false);
      };
      const res2 = await membershipFetch(membershipEnabled?'/api/membership/search':endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(mode === 'international' && new URLSearchParams(window.location.search).get('debug-equivalents') === '1' ? {'x-medicea-equivalent-debug':'1'} : {}) },
        body: JSON.stringify({ originCountry, targetCountry, drugName, drugDosage, lang, ...((mode==='pets'||mode==='pet-generic')&&species?{species}:{}), ...(selection?{originSelection:selection.token}:{}), ...(membershipEnabled?{mode}:{}),...(progressive?{stream:true}:{}),...(!membershipEnabled&&(mode==='international'||mode==='generic'||mode==='pets'||mode==='pet-generic')?{progress:true}:{}) }),
      });
      if (!res2.ok) {
        const failure=await res2.json().catch(()=>null);
        if(failure?.equivalentDebug)console.info('[Equivalent preview diagnostics]',JSON.stringify({error:failure.diagnostic||failure.error,...failure.equivalentDebug}));
        throw new Error('Medicine service unavailable');
      }
      if((progressive||(!membershipEnabled&&(mode==='international'||mode==='generic'||mode==='pets'||mode==='pet-generic')))&&res2.headers.get('content-type')?.includes('application/x-ndjson')){
        const final=await readSearchProgress(res2,event=>{
          if(version!==searchVersion.current)return;
          if(event.type==='progress'){
            const n=typeof event.count==='number'?event.count:0;
            {
              const what=mode==='generic'?{one:'generic',many:'generics',look:'generics'}:mode==='pets'?{one:'pet medicine',many:'pet medicines',look:'equivalent pet medicines'}:mode==='pet-generic'?{one:'pet generic',many:'pet generics',look:'generics for your pet'}:{one:'equivalent',many:'equivalents',look:'equivalent medicines'};
              setSearchProgress(event.stage==='discovering'?`We are now looking for ${what.look}…`
              :event.stage==='found'?(n>0?`We found ${n} possible ${n===1?what.one:what.many}. They still need to be checked.`:`We are checking the official sources for ${what.many}…`)
              :event.stage==='verifying'?'We are now verifying each one against its official product information…'
              :event.stage==='rechecking'?`${n} product${n===1?' needs':'s need'} a closer look. We are checking ${n===1?'it':'them'} one by one…`
              :'We will give you the result shortly…');}
            return;
          }
          if(event.type==='leaflet'){
            setOriginLeafletPending(false);setOriginLeafletError(event.status>=400);
            if(event.status<400){setLeafletRaw(pickText(event.data));setLeafletChecked(pickChecked(event.data));}
          }else if(event.status<400){applyMatches(event.data);}
          else{setSearchFailed(true);setLoading(false);setResult(F(ui,'medicineServiceError','Medicine information is temporarily unavailable. Please try again shortly.'));}
        });
        if(version!==searchVersion.current)return;
        setSearchProgress('');setOriginLeafletPending(false);
        if(final.status>=400&&final.data?.membershipAccess){window.dispatchEvent(new CustomEvent(ACCESS_EVENT,{detail:{reason:final.data.error}}));throw new MembershipAccessError(final.data.error);}
        return;
      }
      const payload2 = await res2.json();
      if (version !== searchVersion.current) return;
      if (payload2.equivalentDebug) console.info('[Equivalent preview diagnostics]', JSON.stringify(payload2.equivalentDebug));
      applyMatches(payload2);
      setLoading(false);
    } catch (error) {
      acceptOriginLeaflet=false;
      if (version !== searchVersion.current) return;
      if(progressive){setOriginLeafletPending(false);setOriginLeafletError(true);}
      if(error instanceof MembershipAccessError){setSearched(false);setScreen('search');setLoading(false);return;}
      setSearchFailed(true);
      if(!progressive)setLeafletRaw('');
    setOriginLeafletVisible(true);
      setResult(F(ui, 'medicineServiceError', 'Medicine information is temporarily unavailable. Please try again shortly.'));
      setLoading(false);
    }
  };

  async function handleFetchLeafletForMatch(medicineName: string, profile?:LeafletProfile) {
    const version = searchVersion.current;
    setLeafletLoading((p) => ({ ...p, [medicineName]: true }));
    try {
      const country =
        mode === 'international' || mode === 'pets' ? targetCode || originCode || '' : originCode || '';

      const res = await membershipFetch('/api/openai/leaflet', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          originCountry: country,
          targetCountry: country,
          country,
          drugName: medicineName,
          medicineName,
          drugDosage: profile?.ingredients?.map(i=>i.strength).join(' + ') || '',
          selectedProduct:leafletIdentity(profile,medicineName,country),
          lang,
          searchAccess,
        }),
      });
      if(!res.ok)throw new Error('Leaflet unavailable');
      const data = await res.json();
      if (version !== searchVersion.current) return;
      setLeaflets((p) => ({ ...p, [medicineName]: pickText(data) }));
      setViewLeaflet((p) => ({ ...p, [medicineName]: true }));
    } catch (error) {
      if(error instanceof MembershipAccessError)return;
      setLeaflets((p) => ({ ...p, [medicineName]: nearMatchCopy(lang).summaryUnavailable }));
      setViewLeaflet((p) => ({ ...p, [medicineName]: true }));
    } finally {
      setLeafletLoading((p) => ({ ...p, [medicineName]: false }));
    }
  }

  /* -------------------------- UI styles -------------------------- */


  const input: React.CSSProperties = {};
  const select: React.CSSProperties = {};

  /* -------------------------- RENDER -------------------------- */

  return (
    <main key={lang} className={`medicea-shell flow-${screen}${accountHref ? " membership-preview" : ""}${petMode ? " pet-theme" : ""}${pharmacyOpen ? " pharmacy-trip-active" : ""}`} dir={isRTL(lang) ? 'rtl' : 'ltr'}>
      <header className="site-header">
        <Link className="brand-link" href="/" aria-label="medicea® home"><img src="/brand/medicea-logo.svg" alt="medicéa®" /></Link>
        {accountHref&&<Link className="header-account" href={accountHref} onClick={()=>rememberSearchReturn()}>{signedIn===false?core.logIn:membershipCopy.account}{signedIn&&searchesLeft&&<span className="header-searches-left" title={SEARCHES_LEFT_EN}> · {searchesLeft} {SEARCHES_LEFT_EN}</span>}</Link>}
        <nav className="header-nav" aria-label="Main navigation">
          {([['international','navSearch'],['generic','navGenerics'],['leaflet','navLeaflets']] as const).map(([value,key])=>
            <Link key={value} href="/" aria-current={!pharmacyOpen && !petMode && screen!=='care' && mode===value && !pharmacistHint ? 'page' : undefined} onClick={petMode ? undefined : (event) => {event.preventDefault(); setPharmacistHint(false); setActiveSection('search'); resetFieldsForMode(value);}}>{core[key]}</Link>)}
          <Link href="/" aria-current={!petMode && pharmacistHint && screen!=='care' ? 'page' : undefined} onClick={petMode ? undefined : (event) => {event.preventDefault(); setActiveSection('search'); resetFieldsForMode('international'); setPharmacistHint(true);}}>{core.navPharmacist}</Link>
          <Link href="/?section=care" aria-current={pharmacyOpen || !petMode && (screen==='care'||isCareMode(mode)) ? 'page' : undefined} onClick={petMode ? undefined : (event) => {event.preventDefault(); setPharmacistHint(false); showScreen('care');}}>{F(ui, 'findCare', 'Find care')}</Link>
          {SITE_FEATURES.pets&&<Link href="/pets" aria-current={petMode && !pharmacyOpen ? 'page' : undefined}>{F(ui, 'btnPets', 'Meds 4 Pets')}</Link>}
        </nav>
        <div className="language-control"><LanguageButton /></div>
      </header>
      <section className="welcome-hero">
        <div className="hero-copy">
          <span className="hero-eyebrow">{F(ui, 'travelCompanion', 'Your medicine companion')}</span>
          <h1>{petMode ? F(ui, 'btnPets', 'Meds 4 Pets') : F(ui, 'modernHeadline', 'Your medicine, wherever you are.')}</h1>
          <p>{petMode ? searchFeedback(lang).petNotice : core.promise}</p>
        </div>
      </section>
      <SavedSearches lang={lang} entries={savedSearches.filter(saved=>modeVisible(saved.mode))} modeLabel={saved=>saved.mode==='pets'?F(ui,'petEquivHeader','Equivalent pet medicines'):saved.mode==='pet-generic'?petGenericsLabel(lang):saved.mode==='generic'?F(ui,'genHeader','Generics'):saved.mode==='leaflet'?F(ui,'btnLeaflet','Medicine leaflet'):F(ui,'equivHeader','Equivalent medicines')} onOpen={openSavedSearch} onRemove={removeSavedSearch} />
      {saveMessage && <p className="saved-search-status" role="status">{saveMessage}</p>}
      <div id="workspace-start" />
      {petMode && <nav className="workspace-nav" aria-label={F(ui, 'btnPets', 'Meds 4 Pets')}>
        <button type="button" aria-pressed={mode === 'pets'} disabled={loading} onClick={() => resetFieldsForMode('pets')}>{F(ui, 'petEquivHeader', 'Equivalent pet medicines')}</button>
        <button type="button" aria-pressed={mode === 'pet-generic'} disabled={loading} onClick={() => resetFieldsForMode('pet-generic')}>{petGenericsLabel(lang)}</button>
      </nav>}
      {pharmacyTrip && <div hidden={!pharmacyOpen}>
        <PharmacyTripPanel key={pharmacyTrip.id} trip={pharmacyTrip} lang={lang} onBack={backFromPharmacy}
          onSave={saveCurrentSearch} saveLabel={savedSearchCopy(lang).save}
          title={pharmacyTrip.service === 'gp' ? 'Find a GP' : F(ui, 'btnPharmacy', 'Search pharmacy')} addressLabel={F(ui, 'addressPrompt', 'Enter an address (or use device location)')}
          addressPlaceholder={F(ui, 'addressPH', 'Street, City, Country…')} useLocationLabel={F(ui, 'useDeviceLocation', 'Use device location')}
          openLabel={F(ui, 'openMaps', 'Open in Google Maps')} notice={searchFeedback(lang).careNotice} />
      </div>}
      <div className="workspace-panels">

      <div className="workspace-grid">
      <section className="search-area" id="medicine-search" tabIndex={-1} aria-labelledby="search-title">
      <div className="section-heading"><span className="section-icon" aria-hidden="true">{mode === 'leaflet' ? <FileText size={22}/> : mode === 'generic' || mode === 'pet-generic' ? <CircleDot size={22}/> : mode === 'pets' ? <PawPrint size={22}/> : mode === 'international' ? <ArrowLeftRight size={22}/> : mode === 'triage' || mode === 'condition' ? <HeartPulse size={22}/> : <MapPin size={22}/>}</span><div>
        <h2 id="search-title">{mode === 'international' ? F(ui, 'findMedicine', 'Find a medicine') :
          mode === 'generic' ? F(ui, 'btnGen', 'Search Generic') :
          mode === 'leaflet' ? F(ui, 'btnLeaflet', 'Medicine Leaflet') :
          mode === 'condition' ? F(ui, 'btnCond', 'Search by Medical Condition') :
          mode === 'triage' ? F(ui, 'btnTriage', 'Symptoms Triage') :
          mode === 'pet-generic' ? petGenericsLabel(lang) :
          mode === 'pets' ? F(ui, 'btnPets', 'Meds 4 Pets') :
          mode === 'laboratory' ? F(ui, 'btnLaboratory', 'Blood tests & medical labs') :
          mode === 'imaging' ? F(ui, 'btnImaging', 'Diagnostic imaging') :
          mode === 'physiotherapy' ? F(ui, 'btnPhysiotherapy', 'Physiotherapy') :
          mode === 'pharmacy' ? F(ui, 'btnPharmacy', 'Search Pharmacy') :
          mode === 'doctor' ? F(ui, 'btnDoctor', 'Search Doctor') :
          mode === 'hospital' ? F(ui, 'btnHospital', 'Search Hospital') : F(ui, 'btnGP', 'Search GP')}</h2>
        <p>{mode==='international'&&!petMode?core.promise:F(ui, 'searchIntro', 'Choose your details to get started.')}</p>
      </div></div>
      {pharmacistHint&&!petMode&&<p className="search-note" role="status">{core.pharmacistHint}</p>}
      {searched && !loading && <button className="return-results" onClick={() => showScreen('results')}>{F(ui, 'viewResults', 'View results')} <ArrowRight size={16}/></button>}
      {/* FORM */}
      {mode !== 'triage' && (
        <div className="medicine-form">
          {/* Home country */}
          {mode !== 'condition' && !isCareMode(mode) && (
            <div>
              <div style={{ fontWeight: 600, marginBottom: 4 }}>{F(ui, 'phHome', 'Please select your Home Country')}</div>
              <CountryPicker rememberHome label={F(ui, 'phHome', 'Home country')} value={originCode} onChange={setOriginCode} searchLabel={F(ui, 'searchCountry', 'Search countries')} regionLabel={F(ui, 'allRegions', 'All continents')} emptyLabel={F(ui, 'noCountries', 'No countries found')} />
            </div>
          )}

          {/* Target country */}
          {(mode === 'international' || mode === 'condition' || mode === 'pets') && (
            <div>
              <div style={{ fontWeight: 600, marginBottom: 4 }}>{F(ui, 'phTarget', 'Please select the Country to search')}</div>
              <CountryPicker label={F(ui, 'phTarget', 'Destination country')} value={targetCode} onChange={setTargetCode} searchLabel={F(ui, 'searchCountry', 'Search countries')} regionLabel={F(ui, 'allRegions', 'All continents')} emptyLabel={F(ui, 'noCountries', 'No countries found')} />
            </div>
          )}


          {/* Condition mode */}
          {mode === 'condition' && (
            <>
              <div>
                <div style={{ fontWeight: 600, marginBottom: 4 }}>{F(ui, 'condSelect', 'Select or type a condition')}</div>
                <ConditionPicker label={F(ui, 'condSelect', 'Select or type a condition')}
                  value={selectedCondition} onChange={setSelectedCondition} hint={conditionAdditions(lang).hint}
                  groups={(conditionGroups ?? []).map(g => ({label: groupLabels[g.id] || g.label,
                    items: g.items.map(key => conditionMap[key] || key)}))} />
              </div>

              <div>
                <div style={{ fontWeight: 600, marginBottom: 4 }}>{F(ui, 'condContext', 'Add helpful context (optional)')}</div>
                <textarea
                  placeholder={F(ui, 'condContextPH', 'Symptoms, duration, prior meds, past issues…')}
                  value={conditionDetails}
                  onChange={(e) => setConditionDetails(e.target.value)}
                  style={{ ...input, minHeight: 80 }}
                />
              </div>

              <div>
                <div style={{ fontWeight: 600, marginBottom: 4 }}>{F(ui, 'condAllergies', 'Allergies / Pathologies (optional)')}</div>
                <textarea
                  placeholder={F(ui, 'condAllergiesPH', 'e.g., penicillin allergy, kidney disease…')}
                  value={userNotes}
                  onChange={(e) => setUserNotes(e.target.value)}
                  style={{ ...input, minHeight: 60 }}
                />
              </div>
            </>
          )}

          {/* Drug + dose */}
          {mode !== 'condition' && !isCareMode(mode) && (
            <>
              <div>
                <div style={{ fontWeight: 600, marginBottom: 4 }}>{F(ui, 'phMed', 'Please select/enter medicine name')}</div>
                <input
                  type="text"
                  required aria-label={F(ui, 'phMed', 'Medicine name')} placeholder={F(ui, 'phMedPH', 'Please select/enter medicine name')}
                  value={selectedDrug}
                  onChange={(e) => setSelectedDrug(e.target.value)}
                  style={input}
                />
              </div>
              <div>
                <div style={{ fontWeight: 600, marginBottom: 4 }}>{F(ui, 'phDose', 'Dosage (optional)')}</div>
                <input
                  type="text"
                  aria-label={F(ui, 'phDose', 'Dosage (optional)')} placeholder={F(ui, 'phDose', 'Dosage (optional)')}
                  value={selectedDosage}
                  onChange={(e) => setSelectedDosage(e.target.value)}
                  style={input}
                />
              </div>
              {(mode === 'pets' || mode === 'pet-generic') && originVariantSelectionEnabled && (
                <div>
                  <div style={{ fontWeight: 600, marginBottom: 4 }}>{F(ui, 'phSpecies', 'Animal species')}</div>
                  <select required aria-label={F(ui, 'phSpecies', 'Animal species')} value={species} onChange={(e) => setSpecies(e.target.value)} style={input}>
                    <option value="">{F(ui, 'phSpeciesPH', 'Select the animal species')}</option>
                    {VET_SPECIES.map(sp => <option key={sp.value} value={sp.value}>{F(ui, 'species_' + sp.value.replace(/\s+/g, '_'), sp.label)}</option>)}
                  </select>
                </div>
              )}
            </>
          )}

          {/* Location flows */}
          {(isCareMode(mode)) && (
            <>
              <div>
                <div style={{ fontWeight: 600, marginBottom: 4 }}>{F(ui, 'addressPrompt', 'Enter an address (or use device location')}</div>
                <input
                  type="text"
                  required={!useGeo} aria-label={F(ui, 'addressPrompt', 'Enter an address (or use device location)')} placeholder={F(ui, 'addressPH', 'Street, City, Country…')}
                  value={userAddress} disabled={useGeo&&!geo.error}
                  onChange={(e) => {setUserAddress(e.target.value);setUseGeo(false);}}
                  style={input}
                />
              </div>

              {mode === 'doctor' && (
                <div>
                  <div style={{ fontWeight: 600, marginBottom: 4 }}>{F(ui, 'doctorSpec', 'Doctor specialty')}</div>
                  <SpecialtyPicker value={doctorSpec} onChange={setDoctorSpec} labels={(t as any).specialties||{}} lang={lang} placeholder={F(ui,'doctorSpec','Doctor specialty')} />
                </div>
              )}

              <label style={{ display: 'flex', gap: 8, alignItems: 'center', userSelect: 'none' }}>
                <input type="checkbox" checked={useGeo} onChange={(e) => setUseGeo(e.target.checked)} />
                {F(ui, 'useDeviceLocation', 'Use device location')}
              </label>
              <CareLocationStatus enabled={useGeo} {...geo} lang={lang} onRetry={geo.retry}/>
            </>
          )}

          <button type="button" className="clear-search" disabled={loading} onClick={clearSearch}>{F(ui, 'clearSearch', 'Clear search')}</button>
          {checkingAccess&&searchProgress&&<p role="status" aria-live="polite" style={{gridColumn:'1 / -1',width:'100%',boxSizing:'border-box',fontSize:'1rem',fontWeight:600,margin:'12px 0 0',padding:'14px 18px',borderRadius:14,background:'#e6f4ef',color:'#0f5f4a',border:'1px solid #b7e0d3',display:'block'}}>{searchProgress}</p>}
          {/* Submit */}
          <button
            onClick={()=>handleSearch()}
            disabled={
              loading || checkingAccess ||
              (mode === 'international' && !(originCode && selectedDrug && targetCode)) ||
              (mode === 'generic' && !(originCode && selectedDrug)) ||
              (mode === 'leaflet' && !(originCode && selectedDrug)) ||
              (mode === 'condition' && !(selectedCondition.trim() && targetCode)) ||
              (mode === 'pets' && !(originCode && selectedDrug && targetCode)) ||
              (mode === 'pet-generic' && !(originCode && selectedDrug)) ||
              (isCareMode(mode) && !careSearchUrl(mode,useGeo ? geo.coordinates : userAddress.trim(),doctorSpec))
            }
            className={`pill pill--blue search-submit${loading ? ' pill--disabled' : ''}`}
            aria-busy={loading || (isCareMode(mode) && useGeo && geo.pending)}
          >
            <Search size={19} aria-hidden="true" />
            {isCareMode(mode) && useGeo && geo.pending
              ? careLocationCopy(lang).pending
              : loading
              ? '…'
              : mode === 'international'
              ? F(ui, 'searchIntl', 'Search International Equivalents')
              : mode === 'condition'
              ? F(ui, 'searchCond', 'Search by Condition')
              : mode === 'generic'
              ? F(ui, 'searchGen', 'Search Generics')
              : mode === 'leaflet'
              ? F(ui, 'searchLeaflet', 'Search Leaflet')
              : mode === 'pet-generic'
              ? petGenericsLabel(lang)
              : mode === 'pets'
              ? F(ui, 'searchPets', 'Search Pet Medicines')
              : F(ui, 'openMaps', 'Open in Google Maps')}
          <ArrowRight size={19} aria-hidden="true" />
          </button>
          {isCareMode(mode)&&useGeo&&geo.coordinates&&<p className="search-note"><a href={careSearchUrl(mode,geo.coordinates,doctorSpec)||undefined} target="_blank" rel="noopener noreferrer">{lang==='it'?'Apri la mappa nel browser':'Open browser map'}</a></p>}
          <p className="search-note"><ShieldCheck size={17} />{(mode === 'pets' || mode === 'pet-generic') ? searchFeedback(lang).petNotice : isCareMode(mode) ? searchFeedback(lang).careNotice : F(ui, 'educationalNote', 'Medicine information is educational. Confirm suitability with a pharmacist.')}</p>
        </div>
      )}
      {SITE_FEATURES.coreLegal&&!petMode&&!isCareMode(mode)&&<p className="search-note"><a href="/terms" style={{color:'inherit'}}>{legal.accept}</a></p>}
      {!petMode&&!isCareMode(mode)&&<p className="coverage-note">{DATABASE_COUNTRIES.length>0&&core.inDatabase.replace('{countries}',DATABASE_COUNTRIES.join(', '))+' '}{core.webSearched}</p>}
      {SITE_FEATURES.triage && mode === 'triage' && <SymptomTriage />}
      </section>
      {!petMode && screen==='search' && !isCareMode(mode) && <section className="how-it-works" aria-labelledby="how-title">
        <h2 id="how-title">{core.stepsTitle}</h2>
        <ol>{[core.step1,core.step2,core.step3].map((step,index)=><li key={index}><span aria-hidden="true">{index+1}</span>{step}</li>)}</ol>
      </section>}
      {!petMode && <aside className="medicine-tools" id="medicine-tools">
        <h2>{F(ui, 'exploreTools', 'Explore medicine tools')}</h2>
        <div className="tool-grid">
          {([
            ['generic', core.navGenerics, CircleDot],
            ['leaflet', core.navLeaflets, FileText],
            ['pharmacist', core.navPharmacist, MessageCircle],
            ...(SITE_FEATURES.condition?[['condition', F(ui,'btnCond','Search by Medical Condition'), HeartPulse] as const]:[]),
            ...(SITE_FEATURES.triage?[['triage', F(ui,'btnTriage','Symptoms Triage'), Activity] as const]:[]),
          ] as const).map(([value, label, Icon]) => (
            <button type="button" key={value} className={`tool-card ${value==='pharmacist'?(pharmacistHint?'is-active':''):mode === value&&!pharmacistHint ? 'is-active' : ''}`}
              aria-pressed={value==='pharmacist'?pharmacistHint:mode === value&&!pharmacistHint} onClick={() => {if(value==='pharmacist'){resetFieldsForMode('international');setPharmacistHint(true);}else{setPharmacistHint(false);resetFieldsForMode(value);}}}>
              <span className="tool-icon"><Icon size={25} aria-hidden="true" /></span>
              <span className="tool-label">{label}</span><ArrowRight size={16} className="tool-arrow" aria-hidden="true" />
            </button>
          ))}
        </div>
      </aside>}
      </div>
      {petMode && screen === 'search' && <VeterinaryCare lang={lang}
        locationLabel={F(ui, 'addressPH', 'Street, City, Country…')}
        placeholder={F(ui, 'addressPH', 'Street, City, Country…')}
        openLabel={F(ui, 'openMaps', 'Open in Google Maps')}
        notice={searchFeedback(lang).careNotice} />}
      {!petMode && <section className="care-section" id="find-care">
        <h2>{core.careAtDestination}</h2>
        <p>{F(ui, 'careIntro', 'Locate healthcare services at your destination.')}</p>
        <div className="care-grid">
          {([
            ['pharmacy', 'btnPharmacy', 'Search Pharmacy', Cross],
            ['doctor', 'btnDoctor', 'Search Doctor', UserRound],
            ['hospital', 'btnHospital', 'Search Hospital', Building2],
            ['gp', 'btnGP', 'Search GP', UserRound],
            ['laboratory', 'btnLaboratory', 'Blood tests & medical labs', FlaskConical],
            ['imaging', 'btnImaging', 'Diagnostic imaging', ScanLine],
            ['physiotherapy', 'btnPhysiotherapy', 'Physiotherapy', PersonStanding],
          ] as const).map(([value, key, fallback, Icon]) => (
            <button type="button" key={value} className={`care-card ${mode === value ? 'is-active' : ''}`}
              aria-pressed={mode === value} onClick={() => resetFieldsForMode(value)}>
              <span className="tool-icon"><Icon size={24} aria-hidden="true" /></span>
              <span>{F(ui, key, fallback)}</span><ArrowRight size={18} aria-hidden="true" />
            </button>
          ))}
        </div>
      </section>}

      {/* RESULTS */}
      {mode !== 'triage' && searched && (
        <section id="search-results" className="results-view" tabIndex={-1} aria-label={F(ui, 'searchResults', 'Search results')}>
          <div className="results-heading">
            <div><p className="results-kicker" style={{margin:'0 0 2px',fontWeight:700,color:'#0f5f4a',fontSize:'0.95rem'}}>{(mode==='generic'?F(ui,'genHeader','Generics'):mode==='leaflet'?F(ui,'btnLeaflet','Medicine Leaflet'):mode==='pets'?F(ui,'petEquivHeader','Equivalent pet medicines'):mode==='pet-generic'?petGenericsLabel(lang):mode==='international'?F(ui,'equivHeader','Equivalent medicines'):'')}{selectedDrug?' — '+selectedDrug+(selectedDosage?' '+selectedDosage:''):''}{mode==='pets'||mode==='pet-generic'?(species?' ('+species+')':''):''}{originCode?' · '+originCode+(mode==='international'||mode==='pets'?' → '+targetCode:''):''}</p><h2>{F(ui, 'searchResults', 'Search results')}</h2><p role="status" aria-live="polite" style={loading&&searchProgress&&!originVariants.length?{fontWeight:600,color:'#0f5f4a'}:undefined}>{originVariants.length ? originChoiceCopy(lang).title : originIdentificationStopped ? 'Product identification needs review' : loading ? ((mode==='international'||mode==='generic'||mode==='pets'||mode==='pet-generic') && searchProgress ? '' : F(ui, 'searching', 'Searching…')) : searchFailed ? F(ui, 'medicineServiceError', 'Medicine information is temporarily unavailable. Please try again shortly.') : F(ui, 'searchComplete', 'Search complete')}</p></div>
            <div className="results-actions">{isSavedMode(mode) && <button disabled={loading || searchFailed || originVariants.length>0} onClick={saveCurrentSearch}>{savedSearchCopy(lang).save}</button>}<button disabled={loading} onClick={() => showScreen('search')}>{F(ui, 'editSearch', 'Edit search')}</button><button disabled={loading} onClick={clearSearch}>{F(ui, 'newSearch', 'New search')}</button></div>
          </div>
          {restoredSearch && <p className="search-note">{savedSearchCopy(lang).historical} · {new Date(restoredSearch.savedAt).toLocaleString(lang)}</p>}
          {!loading&&originVariants.length>0&&<section aria-labelledby="origin-choice-title">
            <h3 id="origin-choice-title">{originChoiceCopy(lang).title}</h3><p>{originChoiceCopy(lang).body}</p>
            {!originCoverageComplete&&<p>{originVerifyCopy(lang).listIncomplete}</p>}
            {originUnchecked.length>0&&<details className="search-note"><summary>{originVerifyCopy(lang).details}</summary><ul>{originUnchecked.map((item,index)=><li key={index}>{item}</li>)}</ul></details>}

            {originUnconfirmedCount>0&&<p>Some source-backed profiles are shown below as unconfirmed because one or more of the four selection details are missing.</p>}
            {originVariants.map(variant=><article className="medicine-result-card" key={variant.token}>
              <h4>{variant.name}</h4><p>{[variant.form,variant.route?.toLowerCase()==='unknown'?'':variant.route].filter(Boolean).join(' · ')}</p>
              <ul>{variant.ingredients.map(i=><li key={i.name}>{i.name}: <strong>{i.strength}</strong></li>)}</ul>
              {variant.pending&&<p className="search-note">{originVerifyCopy(lang).pending}</p>}
              {originVerifying&&originVerifyToken===variant.token&&<p role="status" aria-live="polite"><strong>{originVerifyCopy(lang).checking}</strong></p>}
              {originVerifyError&&originVerifyToken===variant.token&&<p role="alert"><strong>{originVerifyError}</strong></p>}
              <button className="pill pill--blue" disabled={checkingAccess} onClick={()=>handleSearch(variant)}>{variant.pending?originVerifyCopy(lang).choose:originChoiceCopy(lang).choose}</button>
            </article>)}
            {originPartialProfiles.map((profile,index)=><article className="medicine-result-card" key={profile.sources?.[0]||index}>
              <h4>{profile.name}</h4>
              <p>{[profile.form,['not confirmed','unknown'].includes(profile.route?.toLowerCase())?'':profile.route].filter(Boolean).join(' · ')}</p>
              {profile.ingredients?.length>0&&<ul>{profile.ingredients.map((ingredient:any,i:number)=><li key={ingredient.name+i}>{ingredient.name}: <strong>{ingredient.strength}</strong></li>)}</ul>}
              {profile.missingFields?.length>0&&<p>Not confirmed: {profile.missingFields.join(', ')}</p>}
            </article>)}
          </section>}
          {atlasQuery&&<AtlasSearch key={atlasQuery.key} mode={atlasQuery.mode} origin={atlasQuery.origin} target={atlasQuery.target} name={atlasQuery.name} dosage={atlasQuery.dosage} lang={lang} attribution={atlas.attribution} onFind={(country,medicine,service)=>openPharmacyTrip(country,medicine,service)}/>}
          {!atlasQuery&&!originVariants.length&&<>
          {(mode === 'pets' || mode === 'pet-generic') && !loading && !searchFailed && <div className="leaflet-block">
            <h2 className="medicine-section-title">{F(ui, 'medicineDetails', 'Medicine details')} — {selectedDrug}</h2>
            <PetMedicineInformation searchAccess={searchAccess} key={selectedDrug + originCode + lang + (restoredSearch?.id || "")} medicineName={selectedDrug} country={originCode} lang={lang}
              initiallyExpanded initialInformation={petInformation[selectedDrug + originCode + lang]}
              onInformation={sections=>setPetInformation(previous=>({...previous,[selectedDrug + originCode + lang]:sections}))}
              headings={(t as any).leafletHeadings || {}}
              ingredients={petOriginIngredients} ingredientLabel={(t as any).leafletHeadings?.['Active Ingredients'] || 'Active ingredients'}
              loadingLabel={F(ui, 'searching', 'Searching…')} errorLabel={F(ui, 'medicineServiceError', 'Medicine information is temporarily unavailable. Please try again shortly.')} />
          </div>}
          {(mode==='international'||mode==='leaflet')&&originProduct&&<section className="medicine-result-card" aria-label="Confirmed source product">
            <h3>Confirmed source product</h3><p><strong>{originProduct.name}</strong></p>
            <p>{[originProduct.form,originProduct.route,originProduct.release].filter(v=>v&&!['unknown','not confirmed','unspecified'].includes(String(v).trim().toLowerCase())).join(' · ')}</p>
            {originProduct.supplier&&<p>Manufacturer / supplier: {originProduct.supplier}</p>}
            <ul>{originProduct.ingredients.map(i=><li key={i.name}>{i.name}: <strong>{i.strength}</strong></li>)}</ul>
            {originLeafletPending&&<p role="status">Preparing the <BrandMark /> leaflet…</p>}
            {originLeafletError&&!leafletRaw&&<p role="status">The leaflet is unavailable. Matching results can still be used for pharmacist confirmation.</p>}
          </section>}
          {/* Leaflet content */}
          {(mode === 'leaflet' || mode === 'international' || mode === 'generic') && leafletRaw && (
            <div className="leaflet-block" style={{marginTop:32}}>
              <h2 className="medicine-section-title"><BrandMark /> leaflet — {originProduct?.name||selectedDrug}</h2>
              <div className="leaflet-actions">
                <button type="button" className="pill pill--blue pill-sm" aria-expanded={originLeafletVisible} onClick={() => setOriginLeafletVisible(!originLeafletVisible)}>{<BrandedText text={originLeafletVisible ? leafletActions(lang).hide : leafletActions(lang).view} />}</button>
                <a className="pill pill--blue pill-sm" href={officialMedicineLeafletSearch(originProduct?.name||selectedDrug,originCode)} target="_blank" rel="noopener noreferrer">{leafletActions(lang).official}</a>
              </div>
              <p>Summary of the selected product information. Check the official leaflet and confirm suitability with a pharmacist.</p>
              {leafletChecked&&<p className="search-note">{nearMatchCopy(lang).checkedOn.replace('{date}',new Date(leafletChecked).toLocaleDateString(lang,{day:'numeric',month:'long',year:'numeric'}))}</p>}
              {originLeafletVisible && renderLeafletPretty(extractLeafletText(leafletRaw), t, originProduct||undefined,officialMedicineLeafletSearch(originProduct?.name||selectedDrug,originCode))}
            </div>
          )}

          {/* >>> Banner ONLY for international/generic/pets (NOT leaflet) <<< */}
          {((mode === 'international' || mode === 'generic') && (leafletRaw||originProduct) || (mode === 'pets' || mode === 'pet-generic') && !loading && !searchFailed) && (
            <div
              style={{
                marginTop: 8,
                padding: '10px 12px',
                background: 'transparent',
                border: '1px solid transparent',
                borderRadius: 8,
                fontSize: '1.50rem',
              }}
            >
              {(() => {
                const bannerDrug = (selectedDrug || '').trim();

                // Country choice depends on mode:
                // - generic  → originCode (home country)
                // - intl/pets → targetCode (fallback to origin)
                const countryCode =
                  (mode === 'generic' || mode === 'pet-generic')
                    ? (originCode || '')
                    : (targetCode || originCode || '');

                // Human label for the country, if present
                const bannerCountry = (() => {
                  const c = (countryCode || '').trim();
                  if (!c) return '';
                  try {
                    return new Intl.DisplayNames([lang], { type: 'region' }).of(c) || c;
                  } catch {
                    return c;
                  }
                })();

                // Dynamic header + intro per mode
                const header =
                  mode === 'pet-generic' ? petGenericsLabel(lang) :
                  mode === 'generic'
                    ? F(ui, 'genHeader', 'Generics')
                    : mode === 'pets'
                    ? F(ui, 'petEquivHeader', 'Equivalent pet medicines')
                    : (mode==='international'&&matches.length===0&&(similar.length>0||partial.length>0||(!!originProduct&&!loading&&!searchFailed)))?'No exact equivalent found':F(ui, 'equivHeader', 'Equivalent medicines');

                // Build default intro text with graceful country handling
                const baseName = bannerDrug || F(ui, 'thisMedicine', 'this medicine');
                let introDefault = '';

                if (mode === 'generic' || mode === 'pet-generic') {
                  introDefault = bannerCountry
                    ? `Below is the list of generics for ${baseName} available in ${bannerCountry}.`
                    : `Below is the list of generics for ${baseName}.`;
                } else if (mode === 'pets') {
                  introDefault = bannerCountry
                    ? `Below is the list of equivalent pet medicines for ${baseName} available in ${bannerCountry}.`
                    : `Below is the list of equivalent pet medicines for ${baseName}.`;
                } else {
                  introDefault = bannerCountry
                    ? `Below is the list of equivalent medicines for ${baseName} available in ${bannerCountry}.`
                    : `Below is the list of equivalent medicines for ${baseName}.`;
                }

                const introKey =
                  (mode === 'generic' || mode === 'pet-generic') ? 'genIntro' : mode === 'pets' ? 'petEquivIntro' : 'equivIntro';

                return (
                  <>
                    <div className="equivalent-section-heading">
                      <h2 className="medicine-section-title">{header}</h2>
                      <Link className="official-leaflet-link" href={`/?section=care&service=pharmacy&location=${encodeURIComponent(countryCode)}`}
                        onClick={event => {if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return; event.preventDefault(); openPharmacyTrip(countryCode);}}>{F(ui, 'btnPharmacy', 'Search pharmacy')}</Link>
                    </div>
                    {loading&&searchProgress&&(mode==='international'||mode==='generic'||mode==='pets'||mode==='pet-generic')&&<p role="status" aria-live="polite" style={{width:'100%',boxSizing:'border-box',fontSize:'1rem',fontWeight:600,margin:'12px 0 0',padding:'20px 22px',borderRadius:14,background:'#e6f4ef',color:'#0f5f4a',border:'1px solid #b7e0d3',display:'block'}}>{searchProgress}</p>}
                    {matches.length > 0 && <div style={{ fontSize: '0.85rem', marginTop: 4 }}>
                      {F(ui, introKey, introDefault, {
                        drugName: baseName,
                        targetCountry: bannerCountry,
                      })}
                    </div>}
                  </>
                );
              })()}
            </div>
          )}

          {/* Matches list */}
          {Array.isArray(matches) && matches.length > 0 && (
            <div style={{ marginTop: 12 }}>
              {!petMode&&!(DATABASE_COUNTRIES.includes(originCode)&&(mode!=='international'||DATABASE_COUNTRIES.includes(targetCode)))&&<p className="web-search-note" role="note">{core.webResult}</p>}
              {mode==='international'&&<p>Matching candidates for pharmacist confirmation. Excipients are compared separately and do not determine inclusion.</p>}
              {matches.map((m: any, idx: number) => {
                const medname = m?.medicine_name ?? m?.Medicine_name ?? `Medicine ${idx + 1}`;
                if (mode === 'pets' || mode === 'pet-generic') return <div key={medname + lang + (restoredSearch?.id || "")}>{Array.isArray(m?.species) && m.species.length > 0 && <p style={{fontSize:'.85rem',color:'#475569',margin:'8px 0 4px'}}>Labelled for: {m.species.join(', ')}. Always confirm suitability and dosing with a veterinarian.</p>}<PetMedicineInformation searchAccess={searchAccess}
                  initialInformation={petInformation[medname + (mode === 'pets' ? targetCode || originCode : originCode) + lang]}
                  onInformation={sections=>setPetInformation(previous=>({...previous,[medname + (mode === 'pets' ? targetCode || originCode : originCode) + lang]:sections}))}
                  headings={(t as any).leafletHeadings || {}}
                  medicineName={medname} country={mode === 'pets' ? targetCode || originCode : originCode} lang={lang}
                  ingredientLabel={(t as any).leafletHeadings?.['Active Ingredients'] || 'Active ingredients'}
                  loadingLabel={F(ui, 'searching', 'Searching…')} errorLabel={F(ui, 'medicineServiceError', 'Medicine information is temporarily unavailable. Please try again shortly.')} /></div>;
                const isLeafletLoading = !!leafletLoading[medname];
                const leafletText = leaflets[medname];
                const showLF = !!viewLeaflet[medname];
                return (
                  <div
                    key={idx}
                    className="medicine-result-card"
                    style={{
                      background: '#fff',
                      border: '1px solid #d6d3cc',
                      borderLeft: '5px solid #2f5d50',
                      borderRadius: 12,
                      padding: '12px 16px',
                      margin: '18px 0',
                      boxShadow: '0 2px 6px rgba(15,23,42,.10)',
                    }}
                  >
                    <div className="medicine-result-header">
                      <div style={{ fontWeight: 700, fontSize: '1.05rem', color: '#0f172a' }}>{String(medname).split(' — ')[0]}</div>
                      {String(medname).includes(' — ')&&<div style={{ fontSize: '.88rem', color: '#475569', marginTop: 2 }}>{String(medname).split(' — ').slice(1).join(' — ').replace(/;\s*(?:unknown|not confirmed)\)\s*$/i,')')}</div>}
                    </div>
                      <div className="leaflet-actions">
                        <button
                          type="button"
                          aria-expanded={showLF}
                          aria-controls={`equivalent-leaflet-${idx}`}
                          onClick={() => {
                            if (!leafletText) {
                              handleFetchLeafletForMatch(medname,m);
                            } else {
                              setViewLeaflet((p) => ({ ...p, [medname]: !p[medname] }));
                            }
                          }}
                          disabled={isLeafletLoading}
                          className={`pill pill--blue pill-sm${isLeafletLoading ? ' pill--disabled' : ''}`}
                        >
                          <span className="leaflet-toggle-label">
                            <span aria-hidden="true" className="leaflet-toggle-size"><BrandedText text={leafletActions(lang).view} /></span>
                            <span aria-hidden="true" className="leaflet-toggle-size"><BrandedText text={leafletActions(lang).hide} /></span>
                            <span aria-hidden="true" className="leaflet-toggle-size">{F(ui, 'loadingLeaflet', 'Loading leaflet…')}</span>
                            <span>{isLeafletLoading
                            ? F(ui, 'loadingLeaflet', 'Loading leaflet…')
                            : <BrandedText text={showLF
                            ? leafletActions(lang).hide
                            : leafletActions(lang).view} />}</span>
                          </span>
                        </button>
                        <a className="pill pill--blue pill-sm" href={officialMedicineLeafletSearch(medname,mode==='international'?targetCode||originCode:originCode)} target="_blank" rel="noopener noreferrer">{leafletActions(lang).official}</a>
                      <button type="button" className="pill pill-sm" style={{background:'#fff',color:'#0f172a',border:'1px solid #94a3b8'}} aria-expanded={selectedMedicine === medname} onClick={() => setSelectedMedicine(selectedMedicine === medname ? null : medname)}>{selectedMedicine === medname ? nearMatchCopy(lang).hide : nearMatchCopy(lang).ask}</button>
                      </div>
                    {Array.isArray(m.otherPacks)&&m.otherPacks.length>0&&<div style={{fontSize:'.88rem',color:'#334155',margin:'8px 0 0'}}>
                      <span style={{fontWeight:600}}>{nearMatchCopy(lang).otherPacks}:</span>
                      <ul style={{margin:'4px 0 0 18px',padding:0}}>{m.otherPacks.map((o:any,k:number)=><li key={k}>{String(o.name)}{o.product_identifier?.value?` (${String(o.product_identifier.value)})`:''}</li>)}</ul>
                    </div>}
                    {(mode==='international'||mode==='generic')&&m.marketStatus&&<p style={{fontSize:'.85rem',color:'#475569',margin:'8px 0 4px'}}>
                      {nearMatchCopy(lang).listing}: {m.marketStatus==='listed_as_marketed'?nearMatchCopy(lang).marketed:m.marketStatus==='discontinued'?nearMatchCopy(lang).discontinued:nearMatchCopy(lang).unverified} · {nearMatchCopy(lang).supply}: {m.legalStatus==='prescription-only'?nearMatchCopy(lang).rx:m.legalStatus==='pharmacy-only'?nearMatchCopy(lang).pharmacy:m.legalStatus==='general-sale'?nearMatchCopy(lang).gsl:nearMatchCopy(lang).unverified}. {nearMatchCopy(lang).stockNote}
                    </p>}
                    {mode==='international'&&<details style={{marginTop:6,fontSize:'.9rem'}}><summary style={{cursor:'pointer'}}>{nearMatchCopy(lang).more}</summary>
                    {mode==='international'&&Array.isArray(m.labellingDifferences)&&m.labellingDifferences.length>0&&<details><summary>Labelling differences reported by sources</summary><ul>{m.labellingDifferences.map((text:string,index:number)=><li key={index}>{text}</li>)}</ul></details>}
                    {mode==='international'&&<ExcipientComparison comparison={m.excipientComparison} />}
                    </details>}
                    {showLF && leafletText && (
                      <div
                        id={`equivalent-leaflet-${idx}`}
                        className="human-leaflet-content"
                        style={{
                          background: 'transparent',
                          border: '1px solid #e5e7eb',
                          borderRadius: 10,
                          padding: '10px 12px',
                          marginTop: 10,
                          whiteSpace: 'pre-wrap',
                          overflowWrap: 'anywhere',
                        }}
                      >
                        {renderLeafletPretty(extractLeafletText(leafletText), t,m,officialMedicineLeafletSearch(medname,mode==='international'?targetCode||originCode:originCode))}
                      </div>
                    )}
                    {selectedMedicine === medname && <MedicineNextSteps key={medname} medicine={medname} lang={lang} country={mode === 'international' ? targetCode || originCode : originCode} dosage={selectedDosage} onFind={service => openPharmacyTrip(mode === 'international' ? targetCode || originCode : originCode, medname, service)} />}
                  </div>
                );
              })}
            </div>
          )}

          {mode==='international'&&similar.length>0&&(
            <div className="similar-products" style={{marginTop:12}}>
              {matches.length===0&&<div role="alert" style={{background:'#fdecea',border:'2px solid #c0392b',borderRadius:10,padding:'12px 14px',marginBottom:12}}>
                <strong style={{display:'block',color:'#9b1c1c',fontSize:'1.05rem'}}>{nearMatchCopy(lang).noExactIn.replace('{country}',(()=>{const c=(targetCode||'').trim();try{return c?new Intl.DisplayNames([lang],{type:'region'}).of(c)||c:c;}catch{return c;}})())}</strong>
                <span style={{fontSize:'0.92rem'}}>{nearMatchCopy(lang).noExactBody}</span>
              </div>}
              {matches.length>0&&<p style={{fontSize:'0.92rem',margin:'0 0 8px'}}>{nearMatchCopy(lang).differHint}</p>}
              <h3 style={{fontSize:'1.05rem',margin:'0 0 8px'}}>{matches.length>0?nearMatchCopy(lang).sameNotIdentical:nearMatchCopy(lang).closest}</h3>
              {similar.map((item:any,index:number)=>{
                const medname=item?.medicine_name||`Medicine ${index+1}`;
                const shortName=String(medname).split(' — ')[0];
                const diffs:any[]=Array.isArray(item.differenceDetail)?item.differenceDetail:[];
                const strengthOnlyControlled=item.controlled&&diffs.some(d=>d.kind==='strength');
                const differing=new Set(diffs.filter(d=>d.kind==='strength').map(d=>String(d.label).toLowerCase()));
                const leafletText=leaflets[medname];const showLF=!!viewLeaflet[medname];const isLeafletLoading=!!leafletLoading[medname];
                return (
                  <div key={medname+index} style={{border:'2px solid #d9a21b',background:'#fff8e1',borderRadius:10,padding:'12px 14px',marginBottom:10}}>
                    <span style={{display:'inline-block',background:'#9b1c1c',color:'#fff',fontSize:'0.72rem',fontWeight:700,borderRadius:4,padding:'2px 6px',marginBottom:6}}>{nearMatchCopy(lang).tag}</span>
                    <div style={{fontWeight:700}}>{shortName}</div>
                    <div style={{fontSize:'0.88rem',marginTop:4}}>{item.form}</div>
                    <ul style={{margin:'4px 0',paddingLeft:18,fontSize:'0.9rem'}}>
                      {(item.ingredients||[]).map((i:any,k:number)=>{
                        const isDiff=differing.has(String(i.name).toLowerCase());
                        return <li key={k} style={isDiff?{color:'#9b1c1c',fontWeight:700}:undefined}>{i.name}: {String(i.strength).replace(/\s*per\s+\w+\s*$/i,'')}</li>;
                      })}
                    </ul>
                    <div style={{fontSize:'0.88rem',background:'#fff',border:'1px solid #e0c36a',borderRadius:6,padding:'6px 8px'}}>
                      <strong>{nearMatchCopy(lang).howDiffers}</strong>
                      <ul style={{margin:'4px 0 0',paddingLeft:18}}>
                        {diffs.map((d,k)=><li key={k}>{d.label}: {nearMatchCopy(lang).yours} <strong>{d.yours}</strong>, {nearMatchCopy(lang).thisOne} <strong style={{color:'#9b1c1c'}}>{d.theirs}</strong></li>)}
                      </ul>
                    </div>
                    {strengthOnlyControlled&&<div style={{fontSize:'0.85rem',marginTop:6}}>{nearMatchCopy(lang).strengthControlled}</div>}
                    <div className="leaflet-actions" style={{marginTop:8}}>
                      <button type="button" aria-expanded={showLF} disabled={isLeafletLoading} className={`pill pill--blue pill-sm${isLeafletLoading?' pill--disabled':''}`}
                        onClick={()=>{if(!leafletText)handleFetchLeafletForMatch(medname,item);else setViewLeaflet(p=>({...p,[medname]:!p[medname]}));}}>
                        {isLeafletLoading?F(ui,'loadingLeaflet','Loading leaflet…'):showLF?<BrandedText text={leafletActions(lang).hide} />:<BrandedText text={leafletActions(lang).view} />}
                      </button>
                    </div>
                    {showLF&&leafletText&&(
                      <div className="human-leaflet-content" style={{background:'transparent',border:'1px solid #e5e7eb',borderRadius:10,padding:'10px 12px',marginTop:10,whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>
                        {renderLeafletPretty(extractLeafletText(leafletText),t,item,officialMedicineLeafletSearch(medname,targetCode||originCode))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {mode==='international'&&partial.length>0&&(
            <div className="partial-products" style={{marginTop:12}}>
              <h3 style={{fontSize:'1.05rem',margin:'0 0 8px'}}>{nearMatchCopy(lang).sameExcept}</h3>
              <p style={{fontSize:'0.92rem',margin:'0 0 8px'}}>These products share some of your medicine's active ingredients at the same strength but are missing one or have an extra one. They are <strong>not equivalents</strong>. Ask a pharmacist before choosing.</p>
              {partial.map((item:any,index:number)=>{
                const medname=item?.medicine_name||`Medicine ${index+1}`;
                const shortName=String(medname).split(' — ')[0];
                const diffs:any[]=Array.isArray(item.differenceDetail)?item.differenceDetail:[];
                return (
                  <div key={'partial-'+medname+index} style={{border:'2px solid #d9a21b',background:'#fff8e1',borderRadius:10,padding:'12px 14px',marginBottom:10}}>
                    <span style={{display:'inline-block',background:'#9b1c1c',color:'#fff',fontSize:'0.72rem',fontWeight:700,borderRadius:4,padding:'2px 6px',marginBottom:6}}>{nearMatchCopy(lang).tag}</span>
                    <div style={{fontWeight:700}}>{shortName}</div>
                    <div style={{fontSize:'0.88rem',marginTop:4}}>{item.form}</div>
                    <ul style={{margin:'4px 0',paddingLeft:18,fontSize:'0.9rem'}}>
                      {(item.ingredients||[]).map((i:any,k:number)=><li key={k}>{i.name}: {String(i.strength).replace(/\s*per\s+\w+\s*$/i,'')}</li>)}
                    </ul>
                    <div style={{fontSize:'0.88rem',background:'#fff',border:'1px solid #e0c36a',borderRadius:6,padding:'6px 8px'}}>
                      <strong>{nearMatchCopy(lang).howDiffers}</strong>
                      <ul style={{margin:'4px 0 0',paddingLeft:18}}>
                        {diffs.map((d,k)=>d.kind==='missing'?<li key={k}>{nearMatchCopy(lang).notIn}: <strong style={{color:'#9b1c1c'}}>{d.yours}</strong></li>:d.kind==='extra'?<li key={k}>{nearMatchCopy(lang).extraIn}: <strong style={{color:'#9b1c1c'}}>{d.theirs}</strong></li>:<li key={k}>{d.label}: {nearMatchCopy(lang).yours} <strong>{d.yours}</strong>, {nearMatchCopy(lang).thisOne} <strong style={{color:'#9b1c1c'}}>{d.theirs}</strong></li>)}
                      </ul>
                    </div>
                    {item.controlled&&<div style={{fontSize:'0.85rem',marginTop:6}}>{nearMatchCopy(lang).controlled}</div>}
                  </div>
                );
              })}
            </div>
          )}

          {mode==='international'&&originProduct&&!loading&&!searchFailed&&matches.length===0&&(()=>{
            const countryLabel=(()=>{const c=(targetCode||'').trim();try{return c?new Intl.DisplayNames([lang],{type:'region'}).of(c)||c:'the destination country';}catch{return c||'the destination country';}})();
            const names=originProduct.ingredients.map(i=>i.name);
            const others=(originChoiceHistory.current||[]).filter((v:OriginVariant)=>v.token!==originProduct.token);
            const englishCard={code:'en',language:'English',intro:'I am looking for a medicine with these active ingredients and strengths',usual:'My usual medicine',form:'Form',ask:'Could you tell me whether you have this exact product, or advise me on a suitable alternative?'};
            const translated=pharmacistTranslation&&pharmacistTranslation.key===(targetCode+'|'+lang)?pharmacistTranslation:null;
            const cardLangs=[...(lang==='en'||!translated||translated.status!=='ready'?[englishCard]:[]),...(translated?.status==='ready'?translated.cards:[])];
            const dbQuery=encodeURIComponent(`${originProduct.ingredients.map(i=>i.name+' '+i.strength).join(' ')} ${originProduct.form} ${countryLabel} official medicines database`);
            return (
              <div className="no-match-help" style={{marginTop:16}}>
                {similar.length===0&&partial.length===0&&<div role="alert" style={{background:'#fdecea',border:'2px solid #c0392b',borderRadius:10,padding:'12px 14px',marginBottom:12}}>
                  <strong style={{display:'block',color:'#9b1c1c',fontSize:'1.05rem'}}>We didn't find a product in {countryLabel} with all {names.length} of your medicine's active ingredients</strong>
                  <span style={{fontSize:'0.92rem'}}>({names.join(', ')}). This only means we couldn't confirm one in the sources we checked; it doesn't prove that none exists. Here is what you can do next.</span>
                </div>}
                <h3 style={{fontSize:'1.05rem',margin:'0 0 8px'}}>What you can do next</h3>
                <div style={{border:'1px solid #cbd5e1',borderRadius:10,padding:'12px 14px',marginBottom:10}}>
                  <strong>1. Show this to a pharmacist</strong>
                  <p style={{fontSize:'0.9rem',margin:'4px 0 8px'}}>A pharmacist can recognise your medicine from its ingredients, even if the brand differs.</p>
                  <button type="button" className="pill pill--blue pill-sm next-step-card" aria-expanded={pharmacistCardOpen} onClick={()=>setPharmacistCardOpen(open=>!open)}>{pharmacistCardOpen?'Hide the pharmacist card':'Show the pharmacist card'}</button>
                  {pharmacistCardOpen&&<div style={{marginTop:10,border:'2px solid #0f172a',borderRadius:10,padding:'12px 14px',background:'#fff'}}>
                    {translated?.status==='loading'&&<p role="status" style={{margin:'0 0 8px',fontSize:'0.85rem',color:'#475569'}}>Preparing the translation for the pharmacist…</p>}
                    {cardLangs.map(text=>{const code=text.code;return (
                      <div key={code} lang={code} style={{marginBottom:12}}>
                        <p style={{margin:'0 0 4px',fontWeight:700}}>{text.intro}:</p>
                        <ul style={{margin:'0 0 4px',paddingLeft:18}}>{originProduct.ingredients.map(i=><li key={i.name}>{i.name}: <strong>{i.strength}</strong></li>)}</ul>
                        <p style={{margin:'0 0 4px'}}>{text.form}: <strong>{originProduct.form}</strong></p>
                        <p style={{margin:'0 0 4px'}}>{text.usual}: <strong>{originProduct.name}</strong></p>
                        <p style={{margin:0}}>{text.ask}</p>
                      </div>);})}
                    <p style={{fontSize:'0.8rem',margin:'6px 0 0',color:'#475569'}}>Prepared by medicéa® from the confirmed product details. Ingredient names are international names.</p>
                  </div>}
                </div>
                {others.length>0&&<div style={{border:'1px solid #cbd5e1',borderRadius:10,padding:'12px 14px',marginBottom:10}}>
                  <strong>2. Check another presentation of your medicine</strong>
                  <p style={{fontSize:'0.9rem',margin:'4px 0 8px'}}>Other versions can have different ingredients, and some may have products in {countryLabel}. You choose; nothing is switched for you.</p>
                  <div style={{display:'flex',flexWrap:'wrap',gap:8}}>
                    {others.slice(0,6).map((v:OriginVariant)=><button key={v.token} type="button" className="pill pill--blue pill-sm" disabled={checkingAccess} onClick={()=>handleSearch(v)}>{v.name} ({v.ingredients.length} ingredients)</button>)}
                  </div>
                </div>}
                <div style={{border:'1px solid #cbd5e1',borderRadius:10,padding:'12px 14px',marginBottom:10}}>
                  <strong>{others.length>0?'3':'2'}. Find a pharmacy nearby</strong>
                  <p style={{fontSize:'0.9rem',margin:'4px 0 8px'}}>Take the pharmacist card with you or show it on your phone.</p>
                  <button type="button" className="pill pill--blue pill-sm next-step-pharmacy" onClick={()=>openPharmacyTrip(targetCode||originCode)}>{F(ui,'btnPharmacy','Search pharmacy')}</button>
                </div>
                <div style={{border:'1px solid #cbd5e1',borderRadius:10,padding:'12px 14px',marginBottom:10}}>
                  <strong>{others.length>0?'4':'3'}. Look it up in the official medicines information for {countryLabel}</strong>
                  <p style={{fontSize:'0.9rem',margin:'4px 0 8px'}}>Opens a web search for these ingredients and strengths. Check the result against your medicine.</p>
                  <a className="pill pill--blue pill-sm next-step-official" href={`https://www.google.com/search?q=${dbQuery}`} target="_blank" rel="noopener noreferrer">Search official information</a>
                </div>
                <p style={{fontSize:'0.85rem'}}>Medicéa® does not suggest changing your dose or taking ingredients as separate products. That is a decision for a pharmacist or doctor.</p>
              </div>
            );
          })()}

          {/* Plain AI text (e.g., for condition mode) */}
          {!!plainText && !(loading&&!!searchProgress) && (!Array.isArray(matches) || matches.length === 0) && !(mode==='international'&&(similar.length>0||partial.length>0||(!!originProduct&&!loading&&!searchFailed))) && (
            <div className="ai-plain" dangerouslySetInnerHTML={{ __html: formattedHTML }} />
          )}
          {!loading&&originVariants.length===0&&(searchFailed||(mode==='international'&&!!originProduct&&Array.isArray(matches)&&matches.length===0&&similar.length===0&&partial.length===0))&&(
            <div role="status" style={{marginTop:18,padding:'14px 16px',borderRadius:12,background:'#e6f4ef',border:'1px solid #b7e0d3',color:'#0f5f4a'}}>
              <strong style={{display:'block',marginBottom:4}}>{F(ui,'retryTitle',"Let's try that once more")}</strong>
              <span>{F(ui,'retryBody','Sometimes official sources are slow to answer, and a second attempt often finds more. Your search is still here, so you can try again in one tap.')}</span>
              <div style={{marginTop:10}}><button type="button" className="pill pill-sm" style={{background:'#1f5a63',color:'#fff'}} onClick={() => showScreen('search')}>{F(ui,'retryButton','Try the search again')}</button></div>
            </div>
          )}
          </>}
        </section>
      )}

      </div>
      {/* DISCLAIMER */}
      <div className="medical-disclaimer">
        <p style={{ textAlign: 'justify' }}>
          <strong style={{ color: '#cc0000', textDecoration: 'underline' }}>{F(t as any, 'disclaimerTitle', 'DISCLAIMER')}</strong>
        </p>

        {SITE_FEATURES.coreLegal&&!petMode ? (hydrated && legal.d.map((text,index)=>
          <p key={index} style={{ textAlign: 'justify', fontWeight: index===2?700:undefined }} dangerouslySetInnerHTML={{ __html: stylizeBrand(text.replace(/&/g,'&amp;').replace(/</g,'&lt;')) }} suppressHydrationWarning />)) : <>
        {hydrated && (
          <p
            style={{ textAlign: 'justify' }}
            dangerouslySetInnerHTML={{ __html: stylizeBrand(((t as any).disclaimerP1HTML || (enStrings as any).disclaimerP1HTML || '')) }}
            suppressHydrationWarning
          />
        )}
        {hydrated && (
          <p
            style={{ textAlign: 'justify' }}
            dangerouslySetInnerHTML={{ __html: stylizeBrand(((t as any).disclaimerP2HTML || (enStrings as any).disclaimerP2HTML || '')) }}
            suppressHydrationWarning
          />
        )}
        {hydrated && (
          <p
            style={{ textAlign: 'justify' }}
            dangerouslySetInnerHTML={{ __html: stylizeBrand(((t as any).disclaimerP3HTML || (enStrings as any).disclaimerP3HTML || '')) }}
            suppressHydrationWarning
          />
        )}
        {hydrated && (
          <p
            style={{ textAlign: 'justify' }}
            dangerouslySetInnerHTML={{ __html: stylizeBrand(((t as any).disclaimerP4HTML || (enStrings as any).disclaimerP4HTML || '')) }}
            suppressHydrationWarning
          />
        )}
        </>}
      </div>

      {/* FOOTER */}
      <div style={{ textAlign: 'center', margin: '20px 0', color: '#6b7280', fontSize: '0.85rem' }}>
        {hydrated && visits !== null && <div>{F(ui, 'visitsLabel', 'Visits')}: {visits.toLocaleString()}</div>}
        <div style={{ marginTop: 6 }}>
          © {new Date().getFullYear()} <strong><span className="brand1">medi</span><span className="brand2">céa</span>®</strong> by G.E.S. Consultancy Limited. {F(t as any, 'footerAllRights', 'All rights reserved.')}
        </div>
        <div>
          {(!membershipEnabled||SITE_FEATURES.coreLegal)&&<a href="/terms" style={{ color: '#0b74de' }}>
            {F((t as any).ui, 'termsLink', 'Terms & Conditions')}
          </a>}
          {membershipEnabled&&<MembershipFooter/>}
        </div>
      </div>

      {/* PREMIUM PAYWALL */}
      <PremiumPaywall
        visible={paywallVisible}
        reason={paywallReason ?? undefined}
        onClose={() => setPaywallVisible(false)}
        onUpgrade={() => {
          setPaywallVisible(false);
          if (typeof window !== 'undefined') {
            // Replace this URL later with your real Google Play / Premium page
            window.open('https://medicea.global/premium', '_blank');
          }
        }}
      />

      {/* TRANSLATION OVERLAY */}
      {translating && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(255,255,255,0.8)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 9999,
          }}
          aria-live="polite"
          aria-busy="true"
          role="status"
        >
          <div
            style={{
              background: '#ffffff',
              border: '1px solid #e5e7eb',
              borderRadius: 12,
              padding: '16px 20px',
              boxShadow: '0 10px 25px rgba(0,0,0,0.08)',
              textAlign: 'center',
              minWidth: 280,
            }}
          >
            <div style={{ fontWeight: 700, marginBottom: 6 }}>
              {F(ui, 'translatingTo', 'Translating to')} {langLabel[lang] || lang}…
            </div>
            <div style={{ opacity: 0.75 }}>{F(ui, 'pleaseWait', 'Please wait.')}</div>
          </div>
        </div>
      )}
    </main>
  );
}

/* -------------------------- STYLES -------------------------- */

const styles: Record<string, React.CSSProperties> = {
  leafletCard: { background: 'transparent', border: '1px solid #e5e7eb', borderRadius: 12, padding: '14px 16px' },
  h4: { fontWeight: 700, marginBottom: 4 },
  p: { margin: '6px 0', lineHeight: 1.5 },
  ul: { margin: '6px 0 6px 16px', padding: 0 },
  li: { margin: '4px 0' },
};
