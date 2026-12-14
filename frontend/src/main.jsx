import { FIT_CRITERIA, normalizeFitConfig } from '../../shared/fit-v2.mjs';
import { sourceCollectionMethod } from '../../shared/source-connectors.mjs';
import { ROLE_FAMILIES } from '../../shared/role-taxonomy-runtime.mjs';
import { selectRoleFamily } from './role-family-selection.mjs';
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { boundedFitWeight, contractLabelKey, localizeLocation, roleFamilyLabel, displayJobFact, displayEvaluationText } from './ui-language.mjs';
import { LanguageContext,LanguageProvider,LanguageSelector,useText } from './ui-language-context.jsx';
import PrivateFeed from './private-feed.jsx';
import AdminShell from './admin-shell.jsx';
import LandingPage from './landing-page.jsx';
import {EmailSignIn} from './email-sign-in.jsx';
import ActionDialog from './action-dialog.jsx';
import DataQualityReview from './data-quality-review.jsx';
import { PromotionStatusPanel } from './promotion-status.jsx';
import { CONTRACT_TYPE_OPTIONS, COUNTRY_NAMES, COUNTRY_OPTIONS, REGION_COUNTRIES, REGION_OPTIONS, WORK_MODE_OPTIONS, normalizedCountryNames } from './nomenclature-runtime.mjs';
import './index.css';
import {Brand} from './brand.jsx';
import ApplicationsPage from './applications-page.jsx';
import ShortlistRows from './shortlist-rows.jsx';
import {outboxOwner,purgeOutbox} from './zapping-outbox.mjs';
import ZappingDeck,{useZappingOutbox} from './zapping.jsx';
import { completionNotice, isActiveRunStatus, pollingDelayMs, terminalForBaseline, statusForTrackedRun, initialTrackedRun } from './run-polling.mjs';
import { runProgressModel } from './run-progress.mjs';
import { evaluationPollTransition } from './evaluation-polling.mjs';
import { JOBS_PAGE_SIZE, JOBS_PAGE_SIZES, jobPageSize, buildJobsPath, archivedBadgePath, exactArchivedBadge, ignorePageResponse, isSearchProfileConfigured, navigateJobPage, needsPageReload, pageRequestKey, scanResultCount, refreshOutcomeNotice, validateJobsPage } from './job-page-model.mjs';
import { clearUiState, readUiState, sanitizeUiState, writeUiState } from './ui-state.mjs';
import {normalizeDisplayPreferences} from '../../shared/display-preferences.mjs';
import {createDisplayPreferenceWriter} from './display-preference-writer.mjs';
import { registerPwa } from './pwa.mjs';
import { COOKIE_SESSION_BEARER, googleIdentityOptions, readGoogleLoginHint, rememberGoogleLoginHint } from './auth-session.mjs';
import { environmentBadge, releaseVersionLabel } from './environment-marker.mjs';
import { mobileNavState, formatBuildDate } from './rb09-ui-model.mjs';
import { jobCountScopeLabel, jobViewCounts, jobViewPopulation } from './job-count-model.mjs';
import { filterAndSortJobRows } from './job-row-filters.mjs';

const DATA_SCHEMA = '1.0';
const APP_VERSION = releaseVersionLabel(__APP_VERSION__);
const modeDisplayValue = code => code === 'hybrid' ? 'Hybrid' : code === 'remote' ? 'Remote' : code === 'onsite' ? 'Onsite' : code;
const ALL_WORK_MODES = WORK_MODE_OPTIONS.map(([code]) => modeDisplayValue(code));
const ALL_CONTRACT_TYPES = CONTRACT_TYPE_OPTIONS.map(([code]) => code);
const EXCLUSION_SUGGESTIONS = [];

const cx = (...classes) => classes.filter(Boolean).join(' ');

function Icon({ name, className='h-4 w-4' }) {
  const common = { className, viewBox:'0 0 24 24', fill:'none', stroke:'currentColor', strokeWidth:1.8, strokeLinecap:'round', strokeLinejoin:'round', 'aria-hidden':true };
  const paths = {
    flux:<><rect x="4" y="3" width="16" height="12" rx="3"/><path d="M6 19h12M8 22h8"/></>,
    more:<><circle cx="5" cy="12" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="19" cy="12" r="1.5"/></>,
    bookmark:<path d="M6 3h12v18l-6-4-6 4z"/>,
    send:<path d="M4 12l16-8-6 16-2-6z"/>,
    eyeOff:<path d="M3 3l18 18M10.6 10.6a2 2 0 002.8 2.8M9.9 5.1A9.8 9.8 0 0112 5c5 0 9 4.5 10 7-.4 1-1.2 2.3-2.4 3.6M6.1 6.1C4.2 7.4 2.7 9.4 2 12c1 2.5 5 7 10 7 1.7 0 3.3-.5 4.6-1.3"/>,
    search:<><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></>,
    refresh:<><path d="M20 6v5h-5"/><path d="M4 18v-5h5"/><path d="M18.5 9a7 7 0 0 0-12-2.5L4 11"/><path d="M5.5 15A7 7 0 0 0 18 17.5L20 13"/></>,
    jobs:<><rect x="4" y="7" width="16" height="12" rx="2"/><path d="M9 7V5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2"/><path d="M4 12h16"/></>,
    review:<><circle cx="12" cy="12" r="9"/><path d="M9 12l2 2 4-4"/></>,
    applications:<><path d="M5 4h14v16H5z"/><path d="M8 8h8M8 12h8M8 16h5"/></>,
    criteria:<><path d="M4 6h16M7 12h10M9 18h6"/><circle cx="8" cy="6" r="1.6"/><circle cx="15" cy="12" r="1.6"/><circle cx="12" cy="18" r="1.6"/></>,
    admin:<><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1-2.8 2.8-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.6V21h-4v-.1a1.7 1.7 0 0 0-1-1.6 1.7 1.7 0 0 0-1.9.3l-.1.1L4.2 17l.1-.1a1.7 1.7 0 0 0 .3-1.9A1.7 1.7 0 0 0 3 14H3v-4h.1a1.7 1.7 0 0 0 1.6-1 1.7 1.7 0 0 0-.3-1.9L4.2 7 7 4.2l.1.1a1.7 1.7 0 0 0 1.9.3 1.7 1.7 0 0 0 1-1.6V3h4v.1a1.7 1.7 0 0 0 1 1.6 1.7 1.7 0 0 0 1.9-.3l.1-.1L19.8 7l-.1.1a1.7 1.7 0 0 0-.3 1.9 1.7 1.7 0 0 0 1.6 1h.1v4H21a1.7 1.7 0 0 0-1.6 1Z"/></>,
    chevronDown:<path d="m7 10 5 5 5-5"/>,
    external:<><path d="M14 5h5v5"/><path d="m10 14 9-9"/><path d="M19 13v6H5V5h6"/></>,
    archive:<><path d="M4 7h16"/><path d="M6 7v12h12V7"/><path d="M9 11h6"/><path d="M5 4h14v3H5z"/></>,
    eye:<><path d="M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6Z"/><circle cx="12" cy="12" r="2.5"/></>,
    reset:<><path d="M4 4v6h6"/><path d="M5.5 14A7 7 0 1 0 7 7l-3 3"/></>,
    logout:<><path d="M10 17l5-5-5-5"/><path d="M15 12H3"/><path d="M15 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4"/></>,
    trash:<><path d="M4 7h16"/><path d="M9 7V4h6v3"/><path d="M7 7l1 13h8l1-13"/><path d="M10 11v5M14 11v5"/></>,
    retry:<><path d="M20 6v5h-5"/><path d="M18.5 9a7 7 0 1 0 .5 7"/></>,
    close:<><path d="m6 6 12 12M18 6 6 18"/></>,
    alert:<><path d="M12 3 2.5 20h19L12 3Z"/><path d="M12 9v4M12 17h.01"/></>,
    globe:<><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18"/></>,
  };
  return <svg {...common}>{paths[name] || paths.jobs}</svg>;
}

function validateContract(payload,name) {
  if (payload?.schema_version !== DATA_SCHEMA) throw new Error(`${name}: versiune contract ${payload?.schema_version || 'lipsa'}; asteptat ${DATA_SCHEMA}`);
}

async function fetchJson(path,token,signal) {
  const bearer = token && token !== COOKIE_SESSION_BEARER ? { Authorization:`Bearer ${token}` } : {};
  const response = await fetch(path,{ headers:bearer, cache:'no-store', credentials:'same-origin', signal });
  let payload=null; try { payload=await response.json(); } catch { payload=null; }
  if (!response.ok) { const error=new Error(payload?.error || `${path}: HTTP ${response.status}`); error.status=response.status; throw error; }
  return payload;
}

async function commandApi(path,token,options={}) {
  const headers={...(options.headers||{})};
  if(token && token !== COOKIE_SESSION_BEARER) headers.Authorization=`Bearer ${token}`;
  if(options.body&&!headers['Content-Type']) headers['Content-Type']='application/json';
  const response=await fetch(path,{...options,headers,cache:'no-store',credentials:'same-origin'});
  let payload=null; try{payload=await response.json();}catch{payload=null;}
  if(!response.ok){const error=new Error(payload?.error||`HTTP ${response.status}`);error.status=response.status;throw error;}
  return payload;
}

function ageHours(value,fallback=null) {
  // API age is relative to the immutable first-page/cursor anchor.
  if(fallback != null && Number.isFinite(Number(fallback))) return Number(fallback);
  if(!value) return null;
  const ms=Date.now()-new Date(value).getTime();
  return Number.isFinite(ms) && ms>=0 ? Math.floor(ms/3600000) : null;
}

function normalizeMode(value) {
  const raw=String(value||'').trim().toLowerCase();
  if(raw==='remote')return'Remote'; if(raw==='hybrid')return'Hybrid';
  if(['onsite','on-site','office','in-office'].includes(raw))return'Onsite';
  return'N/A';
}

function countryName(code){return COUNTRY_NAMES[String(code||'').toUpperCase()]||String(code||'').toUpperCase();}
function normalizedCountries(job){return normalizedCountryNames(job);}
function localizedCountry(value,language){const raw=String(value||'').trim();const code=Object.keys(COUNTRY_NAMES).find(key=>key===raw.toUpperCase()||COUNTRY_NAMES[key]===raw);if(!code||!/^[A-Z]{2}$/.test(code))return raw;try{return new Intl.DisplayNames([language],{type:'region'}).of(code).normalize('NFD').replace(/[\u0300-\u036f]/g,'');}catch{return raw;}}
function countryCompact(job,language='en'){const list=(job.countries||[]).map(value=>localizedCountry(value,language));if(!list.length)return '—';return list.length===1?list[0]:`${list[0]} +${list.length-1}`;}
function displayLocation(value){const parts=String(value||'').split(',').map(p=>p.trim()).filter(Boolean);if(parts.length>1&&parts.length%2===0&&parts.slice(0,parts.length/2).every((p,i)=>p.toLowerCase()===parts[i+parts.length/2].toLowerCase()))return parts.slice(0,parts.length/2).join(', ');return String(value||'').trim();}
function normalizeJob(job){const countries=normalizedCountries(job);return{
  id:job.id||null,title:job.title||'Titlu indisponibil',company:job.company||'Companie nespecificata',initial:job.initial||((job.company||'?').split(/\s+/).slice(0,2).map(x=>x[0]).join('').toUpperCase()||'?'),
  quality:job.job_quality||null,fitMatrix:Array.isArray(job.fit_matrix)?job.fit_matrix:[],eligibilityState:job.eligibility_state||null,eligibilityReason:job.eligibility_reason||null,
  fit:job.fit!=null&&Number.isFinite(Number(job.fit))?Number(job.fit):null,location:job.location||'Nespecificat',countries,countryCodes:Array.isArray(job.country_codes)?job.country_codes:[],remoteScope:job.remote_scope||'Unknown',mode:normalizeMode(job.mode),type:job.type||'Nespecificat',contractType:job.contract_type||'unknown',employmentTypeRaw:job.employment_type_raw||null,age:ageHours(job.date_posted,job.age),
  remote:Boolean(job.remote),b2b:Boolean(job.b2b),repost:Boolean(job.repost),status:job.status||'review',pros:Array.isArray(job.pros)?job.pros:[],risks:Array.isArray(job.risks)?job.risks:[],url:job.url||null,
  description:String(job.description||'').trim(),date_posted:job.date_posted||null,retrieveDate:job.retrieve_date||null,publicationDate:job.publication_date||null,source:job.source||'Nespecificata',verified_at:job.verified_at||null,archivedAt:job.archived_at||null,reviewRequired:Boolean(job.review_required_at),seenAt:job.seen_at||null,seniority:job.seniority||null,compensation:job.compensation||null,isApplication:false,
};}
function inferApplicationCountry(){return[];}
function normalizeApplication(application){const ref=application.reference?`Referinta: ${application.reference}`:'Referinta nespecificata';const next=application.next_status_check?`Urmatorul status check: ${application.next_status_check}`:'Status check nespecificat';const countries=Array.isArray(application.countries)?application.countries:inferApplicationCountry(application.location);return{
  id:application.id||`application-${application.company||''}-${application.title||''}-${application.applied_at||''}`,jobId:application.job_id||null,title:application.title||'Rol nespecificat',company:application.company||'Companie nespecificata',initial:(application.company||'?').split(/\s+/).slice(0,2).map(x=>x[0]).join('').toUpperCase()||'?',fit:null,location:application.location||'Nespecificat',countries,countryCodes:[],remoteScope:'Unknown',mode:'N/A',type:'Aplicat',contractType:'unknown',employmentTypeRaw:null,age:0,remote:false,b2b:false,repost:false,status:application.status||'applied',notes:application.notes||'',nextStatusCheck:application.next_status_check||null,pros:[`Aplicat: ${application.applied_at||'data nespecificata'}`,ref],risks:[next],url:application.url||null,description:`Status: ${application.status||'applied'}. ${ref}. ${next}.`,source:'Istoric aplicari',date_posted:application.applied_at||null,isApplication:true,
};}
function criteriaFromConfig(config){
  const modes=config?.work_modes||{};
  return{
    roleFamilies:Array.isArray(config?.target_role_families)?[...config.target_role_families]:[],
    roleSubfamilies:Array.isArray(config?.target_role_subfamilies)?[...config.target_role_subfamilies]:[],
    workRemote:modes.remote===true,
    workHybrid:modes.hybrid===true,
    workOnsite:modes.onsite===true,
    contractTypes:Array.isArray(config?.contract_types)?[...config.contract_types]:[],
    freshness:Number(config?.freshness_hours??24),
    fitThreshold:Number(config?.fit_threshold??80),
    fitConfig:config?.fit_config??null,
    keepReposts:config?.keep_reposts!==false,
    rateMin:Number(config?.rate_min_eur_day??0),
    rateMax:Number(config?.rate_max_eur_day??10000),
    immediateStart:config?.immediate_start===true,
    exclusions:Array.isArray(config?.exclusions)?[...config.exclusions]:[],
    targetRegions:Array.isArray(config?.target_regions)?[...config.target_regions]:[],
    targetCountries:Array.isArray(config?.target_country_codes)?[...config.target_country_codes]:Array.isArray(config?.search_country_codes)?[...config.search_country_codes]:[],
    excludedRegions:Array.isArray(config?.excluded_regions)?[...config.excluded_regions]:[],
    excludedCountries:Array.isArray(config?.excluded_country_codes)?[...config.excluded_country_codes]:[],
  };
}
function normalizeSource(source){const method=source.collection_method||sourceCollectionMethod(source.url)||null;return{
  id:source.id||null,category:source.category||'Altele',name:source.name||'Sursa',url:source.url||'#',active:source.active===true,collectionMethod:method,connectorAvailable:source.connector_available??Boolean(method),validationStatus:source.validation_status||(source.active?'validated':'pending'),approvalStatus:source.approval_status||(source.active?'approved':'pending'),lastValidatedAt:source.last_validated_at||null,validationReason:source.validation_reason||null,
};}
const jobKey=job=>String(job.id||`${job.title}|${job.company}|${job.date_posted||''}`);
function publishedLabel(job){if(job.isApplication)return job.date_posted?`aplicat ${job.date_posted}`:'aplicat';const age=ageHours(job.date_posted,job.age);if(age===null)return'data publicării necunoscută';if(age<1)return'sub 1h';if(age<24)return`${age}h`;const days=Math.floor(age/24),hours=age%24;return hours?`${days}z ${hours}h`:`${days}z`;}
function formatRunTime(value){if(!value)return'—';try{return new Intl.DateTimeFormat('ro-RO',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit',timeZone:'Europe/Bucharest'}).format(new Date(value));}catch{return value;}}
function geographyConflicts(criteria){const targetR=new Set(criteria.targetRegions||[]),excludedR=new Set(criteria.excludedRegions||[]),targetC=new Set(criteria.targetCountries||[]),excludedC=new Set(criteria.excludedCountries||[]);for(const x of targetR)if(excludedR.has(x))return true;for(const x of targetC)if(excludedC.has(x))return true;for(const r of targetR)for(const c of targetC)if(REGION_COUNTRIES[r]?.has(c))return true;for(const r of excludedR)for(const c of excludedC)if(REGION_COUNTRIES[r]?.has(c))return true;for(const r of targetR)for(const c of excludedC)if(REGION_COUNTRIES[r]?.has(c))return true;for(const r of excludedR)for(const c of targetC)if(REGION_COUNTRIES[r]?.has(c))return true;return false;}
function hasTargetGeography(criteria){return Boolean(criteria?.targetRegions?.length||criteria?.targetCountries?.length);}
function hasSelectedRole(criteria){
  const families=Array.isArray(criteria?.roleFamilies)?criteria.roleFamilies:[];
  const subfamilies=new Set(Array.isArray(criteria?.roleSubfamilies)?criteria.roleSubfamilies:[]);
  return families.length>0&&families.every(code=>{
    const family=ROLE_FAMILIES.find(item=>item.code===code);
    return Boolean(family?.subfamilies?.some(item=>subfamilies.has(item.code)));
  });
}
function hasSelectedWorkMode(criteria){return Boolean(criteria?.workRemote||criteria?.workHybrid||criteria?.workOnsite);}
function hasSelectedContractType(criteria){return Array.isArray(criteria?.contractTypes)&&criteria.contractTypes.length>0;}
function preferencePatchFromCriteria(criteria){return{
  roleFamilies:[...(criteria.roleFamilies||[])],
  roleSubfamilies:[...(criteria.roleSubfamilies||[])],
  workRemote:criteria.workRemote===true,
  workHybrid:criteria.workHybrid===true,
  workOnsite:criteria.workOnsite===true,
  contractTypes:[...(criteria.contractTypes||[])],
  freshness:Number(criteria.freshness),
  fitThreshold:Number(criteria.fitThreshold),
  fitConfig:normalizeFitConfig(criteria.fitConfig??null),
  keepReposts:criteria.keepReposts!==false,
  immediateStart:criteria.immediateStart===true,
  exclusions:[...(criteria.exclusions||[])],
  targetRegions:[...(criteria.targetRegions||[])],
  targetCountries:[...(criteria.targetCountries||[])],
  excludedRegions:[...(criteria.excludedRegions||[])],
  excludedCountries:[...(criteria.excludedCountries||[])],
};}

function loadGoogleIdentityScript(){if(window.google?.accounts?.id)return Promise.resolve();return new Promise((resolve,reject)=>{const existing=document.querySelector('script[data-google-identity]');if(existing){existing.addEventListener('load',resolve,{once:true});existing.addEventListener('error',reject,{once:true});return;}const script=document.createElement('script');script.src='https://accounts.google.com/gsi/client';script.async=true;script.defer=true;script.dataset.googleIdentity='true';script.onload=resolve;script.onerror=()=>reject(new Error('Google Identity Services nu a putut fi incarcat.'));document.head.appendChild(script);});}
function GoogleSignIn({clientId,loginHint,allowAutoRestore,onCredential,disabled}){const {language}=React.useContext(LanguageContext);const ref=useRef(null);useEffect(()=>{let active=true;if(!clientId||disabled)return undefined;loadGoogleIdentityScript().then(()=>{if(!active||!ref.current)return;const options=googleIdentityOptions({clientId,loginHint,allowAutoRestore,onCredential});window.google.accounts.id.initialize(options);ref.current.innerHTML='';window.google.accounts.id.renderButton(ref.current,{theme:'outline',size:'large',shape:'rectangular',text:'signin_with',locale:language,width:Math.max(200,Math.min(300,Math.floor(ref.current.parentElement?.clientWidth||300)))});if(options.auto_select)window.google.accounts.id.prompt();}).catch(()=>{});return()=>{active=false;};},[clientId,loginHint,allowAutoRestore,disabled,onCredential,language]);return<div ref={ref} className={disabled?'pointer-events-none opacity-60':''}/>;}
function Toast({toast}){const t=useText();if(!toast)return null;return<div className={cx('fixed bottom-5 right-5 z-[90] max-w-sm rounded-xl border bg-white px-4 py-3 text-sm text-slate-800 shadow-lg',toast.type==='success'?'border-emerald-200':toast.type==='error'?'border-red-200':'border-slate-200')} role="status"><div className="flex items-start gap-3"><span className={cx('mt-0.5 h-2.5 w-2.5 shrink-0 rounded-full',toast.type==='success'?'bg-emerald-500':toast.type==='error'?'bg-red-500':'bg-slate-400')}/><span>{typeof toast.message==='object'&&toast.message?.key?t(toast.message.key)+(toast.message.detail??''):toast.message}</span>{toast.undo&&<button type="button" className="min-h-11 font-bold text-blue-700" onClick={toast.undo}>{t('undo')}</button>}</div></div>;}
function SignedOutScreen({clientId,loginHint,allowAutoRestore,authError,authStatus,onCredential,environment,emailEnabled}){
  const t=useText();
  const {language}=React.useContext(LanguageContext);
  const signIn=clientId?<GoogleSignIn clientId={clientId} loginHint={loginHint} allowAutoRestore={allowAutoRestore} onCredential={onCredential} disabled={authStatus==='authenticating'}/>:authError?null:<div role="status" className="text-sm text-slate-600">{t('loadingAuth')}</div>;
  return <LandingPage signIn={<div className="w-full"><div className="flex justify-center">{signIn}</div>{emailEnabled&&<><div className="my-2 flex items-center gap-2 text-xs font-normal text-slate-500 xl:text-slate-300"><span aria-hidden="true" className="h-px flex-1 bg-current opacity-30"/><span>{t('authOr')}</span><span aria-hidden="true" className="h-px flex-1 bg-current opacity-30"/></div><EmailSignIn disabled={authStatus==='authenticating'} onAuthenticated={()=>onCredential(COOKIE_SESSION_BEARER,true)}/></>}</div>} language={language} languageSelector={<LanguageSelector/>} environmentMarker={<EnvironmentMarker environment={environment}/>} authError={authError} authStatus={authStatus}/>;
}

function SidebarBadge({value,active}){return<span className={cx('ml-auto min-w-6 rounded-full px-2 py-0.5 text-center text-xs font-semibold text-white',active?'bg-blue-500':'bg-slate-700')}>{value}</span>;}
function Sidebar({view,onView,counts,runStatus,role,filters,setFilters,defaultFreshness,onResetKpi}) {
  const t=useText();
  const items=[['jobs',t('jobs'),'jobs',counts.jobs],['analysis',t('analysis'),'review',null],['applications',t('applications'),'applications',counts.applications],['archived',t('archived'),'archive',null],['criteria',t('criteria'),'criteria',null],...(role==='ADMIN'?[['admin',t('admin'),'admin',null]]:[])];
  const progress=runProgressModel(runStatus);
  const statusTone=runStatus?.status==='completed'?'bg-emerald-500':isActiveRunStatus(runStatus?.status)?'bg-blue-500':runStatus?.status==='completed_with_errors'?'bg-amber-500':'bg-slate-500';
  return <aside className="b-legacy-sidebar hidden bg-slate-950 text-slate-300 md:sticky md:top-14 md:flex md:h-[calc(100vh-3.5rem)] md:w-64 md:shrink-0 md:flex-col md:overflow-y-auto">
    <nav className="space-y-1 px-3 py-4">{items.map(([key,label,icon,count])=><button key={key} onClick={()=>onView(key)} className={cx('flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm font-medium transition',view===key?'bg-slate-800 text-white':'hover:bg-slate-900 hover:text-white')}><Icon name={icon}/><span>{label}</span>{count!==null&&<SidebarBadge value={count} active={view===key}/>}</button>)}</nav>
    {['jobs','analysis','archived'].includes(view)&&<div className="border-t border-slate-800 px-3 py-3"><h3 className="mb-3 text-xs font-semibold uppercase tracking-wide">{t('filters')}</h3><ListingFilters filters={filters} setFilters={setFilters} defaultFreshness={defaultFreshness} onReset={onResetKpi}/></div>}
    {role==='ADMIN'&&view==='admin'&&<div className="mt-auto border-t border-slate-800 p-4"><div className="flex items-center gap-2 text-xs text-slate-400"><span className={cx('h-2 w-2 rounded-full',statusTone)}/><span>{isActiveRunStatus(runStatus?.status)?'Rulare in curs':'Ultima rulare'}</span></div><div className="mt-1 text-xs text-slate-500">{formatRunTime(runStatus?.completed_at||runStatus?.started_at)} · {progress.active?`${progress.processed}/${progress.total} surse · ${progress.percent}%`:`${progress.processed} surse`}</div></div>}
  </aside>;
}

function BottomNav({view,onView,counts,role,onLogout,email,onDeleteAccount,freshness,syncPending,syncError}) {
  const t=useText();
  const {language}=React.useContext(LanguageContext);
  const date=displayHeaderDate(language);
  const[moreOpen,setMoreOpen]=useState(false);
  const morePanel=useRef(null),moreTrigger=useRef(null);
  useEffect(()=>{if(!moreOpen)return;morePanel.current?.focus();return()=>moreTrigger.current?.focus?.();},[moreOpen]);
  const primary=[['jobs',t('triage'),'flux',null],['analysis',t('analysis'),'bookmark',counts.analysis],['applications',t('applications'),'send',null]];
  const choose=key=>{setMoreOpen(false);onView(key);};
  const navState=mobileNavState(view,moreOpen);
  return <>
    {moreOpen&&<button type="button" aria-label={t('closeMenu')} onClick={()=>setMoreOpen(false)} className="fixed inset-0 z-40 bg-slate-950/20 md:hidden"/>}
    {moreOpen&&<section ref={morePanel} tabIndex={-1} role="dialog" aria-modal="true" aria-label={t('moreOptions')} onKeyDown={e=>{if(e.key==='Escape')setMoreOpen(false);if(e.key==='Tab'){const nodes=[...e.currentTarget.querySelectorAll('button:not(:disabled),select')];if(e.shiftKey&&document.activeElement===nodes[0]){e.preventDefault();nodes.at(-1)?.focus();}else if(!e.shiftKey&&document.activeElement===nodes.at(-1)){e.preventDefault();nodes[0]?.focus();}}}} className="rb-more-panel safe-bottom fixed inset-x-0 z-50 md:hidden"><header><span className="rb-account-avatar">{(email||'?').slice(0,1).toUpperCase()}</span><div><h2>{t('more')}</h2><p>{email||t('signedIn')}</p><p>{t('adminRole')}: {t(role==='ADMIN'?'rbAdministrator':'adminUser')}</p></div><button type="button" aria-label={t('closeMenu')} onClick={()=>setMoreOpen(false)}><Icon name="close"/></button></header><nav aria-label={t('moreOptions')} className="rb-more-links">
      <button type="button" onClick={()=>choose('archived')} className="flex min-h-12 w-full items-center gap-3 rounded-xl px-3 text-left text-sm font-semibold text-slate-700"><Icon name="eyeOff"/> {t('archived')}{counts.archived!=null&&<span className="ml-auto">{counts.archived}</span>}</button>
      <button type="button" onClick={()=>choose('criteria')} className="flex min-h-12 w-full items-center gap-3 rounded-xl px-3 text-left text-sm font-semibold text-slate-700 hover:bg-slate-50"><Icon name="criteria"/> {t('criteria')}</button>
      {role==='ADMIN'&&<button type="button" onClick={()=>choose('admin')} className="flex min-h-12 w-full items-center gap-3 rounded-xl px-3 text-left text-sm font-semibold text-slate-700 hover:bg-slate-50"><Icon name="admin"/> {t('admin')}</button>}
      </nav><div className="rb-more-status"><div><span>{t('language')}</span><LanguageSelector/></div><div><span>{t('rbDataUpdated')}</span><FreshnessIndicator value={freshness}/></div><div><span>{t('rbSync')}</span><span>{syncError?t('zStorageError'):syncPending?t('zSync')+' '+syncPending:t('rbSynced')}</span></div><div><span>{t('rbVersion')}</span><span title={t('rbBuildDate')}>{date} · {APP_VERSION}</span></div></div><button type="button" onClick={onLogout} className="rb-more-logout"><Icon name="logout"/> {t('logout')}</button><button type="button" onClick={()=>{setMoreOpen(false);onDeleteAccount();}} className="rb-more-delete">{t('deleteAccount')}</button>
    </section>}
    <nav aria-label={t('mainNav')} className="b-bottom-nav safe-bottom fixed inset-x-0 bottom-0 z-50 border-t border-slate-200 bg-white/95 px-1 pt-1 shadow-[0_-8px_24px_rgba(15,23,42,0.08)] backdrop-blur md:hidden">
      <div className="grid grid-cols-4 gap-1">
        {primary.map(([key,label,icon,count])=><button key={key} type="button" onClick={()=>choose(key)} aria-current={navState.page===key?'page':undefined} data-active={navState.active===key} className={cx('relative flex min-h-14 flex-col items-center justify-center gap-1 rounded-xl px-1 text-[10px] font-semibold',navState.active===key?'bg-blue-50 text-blue-700':'text-slate-500')}><Icon name={icon} className="h-5 w-5"/><span className="max-w-full truncate">{label}</span>{count!=null&&<span className="absolute right-1 top-1 min-w-4 rounded-full bg-slate-100 px-1 text-xs text-slate-600">{count}</span>}</button>)}
        <button ref={moreTrigger} type="button" onClick={()=>setMoreOpen(v=>!v)} aria-expanded={moreOpen} title={t('moreOptions')} aria-label={t('moreOptions')} aria-haspopup="true" aria-current={navState.page==='more'?'page':undefined} data-active={navState.active==='more'} className={cx('flex min-h-14 flex-col items-center justify-center gap-1 rounded-xl px-1 text-[10px] font-semibold',navState.active==='more'?'bg-blue-50 text-blue-700':'text-slate-500')}><Icon name="more" className="h-5 w-5"/><span>{t('more')}</span></button>
      </div>
    </nav>
  </>;
}
function ProfileMenu({email,onLogout,onDeleteAccount}){const t=useText();const[open,setOpen]=useState(false),ref=useRef(null),triggerRef=useRef(null);const initial=(email||'G').slice(0,1).toUpperCase();useEffect(()=>{const handler=e=>{if(ref.current&&!ref.current.contains(e.target))setOpen(false)};document.addEventListener('mousedown',handler);return()=>document.removeEventListener('mousedown',handler);},[]);return<div className="relative" ref={ref} onKeyDown={event=>{if(event.key==='Escape'&&open){setOpen(false);triggerRef.current?.focus();}}}><button ref={triggerRef} type="button" aria-label={t('account')} title={t('account')} aria-haspopup="dialog" aria-controls="jscc-account-popover" aria-expanded={open} onClick={()=>setOpen(v=>!v)} className="flex h-10 items-center gap-2 rounded-xl border border-slate-200 bg-white px-2.5 text-sm text-slate-700 shadow-sm transition hover:bg-slate-50"><span className="grid h-7 w-7 place-items-center rounded-full bg-slate-100 text-xs font-bold text-slate-700">{initial}</span><span className="hidden max-w-40 truncate lg:block">{email||'Google conectat'}</span><Icon name="chevronDown" className="h-4 w-4 text-slate-400"/></button>{open&&<div id="jscc-account-popover" role="dialog" aria-label={t('accountOptions')} className="b-account-panel absolute right-0 z-50 mt-2 w-64 rounded-xl border border-slate-200 bg-white p-2 shadow-lg"><div className="px-3 py-2"><div className="text-xs font-medium uppercase tracking-wide text-slate-400">{t('signedIn')}</div><div className="mt-1 truncate text-sm font-medium text-slate-800">{email||'Google'}</div></div><div className="px-3"><LanguageSelector/></div><div className="my-1 border-t border-slate-100"/><button onClick={onLogout} className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm text-slate-600 hover:bg-slate-50 hover:text-slate-900"><Icon name="logout"/> {t('logout')}</button><button onClick={()=>{setOpen(false);onDeleteAccount();}} className="mt-1 flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm font-semibold text-red-600 hover:bg-red-50"><Icon name="trash"/> {t('deleteAccount')}</button></div>}</div>;}
function EnvironmentMarker({environment,className=''}){const label=environmentBadge(environment);if(!label)return null;return<span className={cx('rb-environment-marker inline-flex rounded-md border border-amber-300 bg-amber-50 px-2 py-1 text-xs font-bold tracking-wide text-amber-800',className)}>{`[${label}]`}</span>;}

function FreshnessIndicator({value}){const t=useText();const {language}=React.useContext(LanguageContext);const date=value?new Date(value):null;const valid=date&&Number.isFinite(date.getTime());const hours=valid?Math.max(0,(Date.now()-date.getTime())/3600000):null;const formatted=valid?date.toLocaleString(language==='ro'?'ro-RO':'en-GB',{timeZone:'Europe/Bucharest',dateStyle:'short',timeStyle:'short'}):t('unspecified');return <span className="rb-freshness" title={hours==null?t('unspecified'):t('rbUpdatedHours').replace('{n}',String(Math.floor(hours)))}><i data-stale={hours==null||hours>24} aria-hidden="true"/>{formatted}</span>;}
function displayHeaderDate(language){return formatBuildDate(__APP_BUILD_DATE__,language);}
function ApplicationHeader({email,onLogout,onDeleteAccount,environment,view,onView,counts,role,freshness}) {
  const t=useText();
  const {language}=React.useContext(LanguageContext);
  const date=displayHeaderDate(language);
  const navItems=[['jobs','triage','flux',null],['analysis','analysis','bookmark',counts.analysis],['applications','applications','send',null],['archived','archived','eyeOff',null],['criteria','criteria','criteria',null],...(role==='ADMIN'?[['admin','admin','admin',null]]:[])];
  return <header className="b-app-header safe-top sticky top-0 z-50 h-14 border-b border-slate-200 bg-white/95 backdrop-blur">
    <div className="mx-auto flex h-full w-full max-w-[1660px] items-center justify-between px-3 sm:px-6">
      <div className="flex min-w-0 items-center gap-2.5"><Brand className="text-xl"/><EnvironmentMarker environment={environment}/></div>
      <nav className="b-desktop-nav" aria-label={t('mainNav')}>{navItems.map(([key,label,icon,count])=><button type="button" key={key} aria-current={view===key?'page':undefined} onClick={()=>onView(key)}><Icon name={icon}/><span>{t(label)}</span>{count!=null&&<span className="b-nav-count">{count}</span>}</button>)}</nav><div className="flex items-center gap-2"><span title={t('rbBuildDate')} className="b-version-date whitespace-nowrap text-xs text-slate-400">{date} · {APP_VERSION}</span><div className="rb-header-freshness"><FreshnessIndicator value={freshness}/></div><ProfileMenu email={email} onLogout={onLogout} onDeleteAccount={onDeleteAccount}/></div>
    </div>
  </header>;
}

function Header({view,running,onRun,refreshDisabled=false,metrics}) {
  const t=useText();
  const titles=Object.fromEntries(['jobs','analysis','archived','applications','criteria','admin'].map(key=>[key,t(key==='jobs'?'triage':key)]));
  const {language}=React.useContext(LanguageContext);
  
  
  return <header className="b-page-header flex items-center justify-between gap-3">
    <div className="min-w-0"><h1 className="truncate font-display text-xl font-bold tracking-tight text-slate-950 sm:mt-1 sm:text-2xl">{titles[view]}</h1></div>
    {(view==='jobs'||view==='review'||view==='admin')&&<button onClick={onRun} disabled={running||refreshDisabled} className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-xl bg-blue-600 px-3 text-xs font-semibold text-white shadow-sm transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-11 sm:px-4 sm:text-sm"><Icon name="refresh" className={cx('h-4 w-4',running&&'animate-spin')}/><span className="hidden sm:inline" >{t(running?'refreshing':'refreshJobs')}</span><span className="sr-only sm:hidden">{t(running?'refreshing':'refreshJobs')}</span></button>}
  </header>;
}


function RunProgressPanel({status}) {const t=useText();
  if(!status)return null;
  const progress=runProgressModel(status);
  if(status?.status==='maintenance')return <section className="rounded-2xl border border-amber-200 bg-white p-4 text-sm text-slate-700" role="status">{t('maintenance')}</section>;
  if(status?.status==='unavailable')return <section className="rounded-2xl border border-amber-200 bg-white p-4 text-sm text-slate-700" role="status">{t('unconfirmedRefresh')}</section>;
  if(!progress.active&&!progress.terminal)return null;
  const title=t(progress.active?'refreshActive':status?.status==='completed'?'refreshComplete':status?.status==='completed_with_errors'?'refreshWithErrors':'refreshFailed');
  return <section className="b-run-progress rounded-2xl border border-slate-200 bg-white p-4 shadow-sm" aria-label={t('sourceProgress')}>
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><div className="text-sm font-semibold text-slate-900">{title}</div><div className="mt-1 text-xs text-slate-500">{progress.active&&progress.total===0?t('preparingRun'):<>{progress.processed} {t('of')} {progress.total} {t('sourcesProcessed')}</>}</div></div>
      {progress.active&&<div className="text-lg font-bold tabular-nums text-slate-950">{progress.percent}%</div>}
    </div>
    {progress.active&&<div className="mt-2 h-2 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-blue-600 transition-[width] duration-500" style={{width:`${progress.percent}%`}}/></div>}
    <div className="mt-3 flex flex-wrap gap-2 text-xs font-semibold">
      <span className="rounded-full bg-emerald-50 px-2.5 py-1 text-emerald-700">{t('runGood')} {progress.good}</span>
      <span className="rounded-full bg-red-50 px-2.5 py-1 text-red-700">{t('runFailed')} {progress.failed}</span>
      {progress.skipped>0&&<span className="rounded-full bg-slate-100 px-2.5 py-1 text-slate-600">{t('runSkipped')} {progress.skipped}</span>}
      {progress.blocked>0&&<span className="rounded-full bg-amber-50 px-2.5 py-1 text-amber-700">{t('runBlocked')} {progress.blocked}</span>}
      {progress.terminal&&<span className="rounded-full bg-blue-50 px-2.5 py-1 text-blue-700">{t('runPublished')} {progress.jobsPublished}</span>}
    </div>
    {(progress.partial>0||progress.noExtractable>0)&&<div className="mt-3 border-t border-slate-200 pt-2 text-xs"><strong>{t('runOutcomeDetails')}</strong><div className="mt-1 flex flex-wrap gap-2">
      {progress.partial>0&&<span className="rounded-full bg-amber-50 px-2.5 py-1 text-amber-700">{t('runPartial')} {progress.partial}</span>}
      {progress.noExtractable>0&&<span className="rounded-full bg-slate-100 px-2.5 py-1 text-slate-600">{t('runNoExtract')} {progress.noExtractable}</span>}
    </div></div>}
    {progress.preflightSkipped>0&&<div className="mt-3 border-t border-slate-200 pt-2 text-xs"><strong>{t('runOutsidePlan')}</strong><div className="mt-1">
      {progress.preflightSkipped>0&&<span className="rounded-full bg-slate-100 px-2.5 py-1 text-slate-600">{t('runPreflight')} {progress.preflightSkipped}</span>}
    </div></div>}
  </section>;
}

function KPIGrid({metrics,selected,onSelect}){const t=useText();const scope=`${t('scopeCurrent')}: ${metrics.freshness}h + ${t('scopeWorkMode')}`;const items=[['new',metrics.jobs,t('newJobs'),'jobs',t('last24h')],['high',metrics.high,t('highFit'),'review',`>= ${metrics.threshold}% · ${scope}`],['remote',metrics.remote,t('remote'),'globe',scope],['repost',metrics.reposts,t('reposts'),'refresh',scope]];return <section aria-label={t('jobSummary')} className="b-kpi-grid grid grid-cols-4 gap-1 sm:gap-2">{items.map(([key,value,label,icon,note])=><button type="button" key={key} aria-label={label+': '+(value??'—')+' · '+note} title={label+' · '+note} aria-pressed={selected===key} onClick={()=>onSelect(selected===key?'all':key)} className={cx('flex min-h-11 min-w-0 items-center justify-center gap-1 rounded-xl border px-1 py-2 text-sm font-bold tabular-nums sm:gap-2',selected===key?'border-sky-400 bg-blue-50':'border-slate-200 bg-white')}><Icon name={icon} className="h-4 w-4 shrink-0"/><span className="b-kpi-label">{label}</span><span>{value??'—'}</span></button>)}</section>;}
function ListingFilters({filters,setFilters,defaultFreshness,onReset}) {const t=useText();
  const roles=ROLE_FAMILIES.flatMap(f=>f.subfamilies.map(s=>[s.code,s.label]));
  const update=(key,value)=>setFilters(v=>({...v,[key]:value}));
  const multi=(label,key,options,noneFlag)=>{
    const stored=filters[key]||[];
    const all=options.map(([code])=>code);
    const selected=filters[noneFlag]||(key==='roleSubfamilies'&&filters.unknownFamily)?[]:stored.length===0?all:stored;
    const allSelected=selected.length===all.length&&all.every(code=>selected.includes(code));
    const choose=next=>{const full=next.length===all.length&&all.every(code=>next.includes(code));setFilters(current=>({...current,[key]:full?[]:next,[noneFlag]:next.length===0,...(key==='roleSubfamilies'?{unknownFamily:false}:{})}));};
    return <fieldset className="min-w-0"><legend className="text-xs font-semibold">{label}</legend><details className="mt-1 rounded border border-slate-400/40 p-2 text-xs"><summary className="cursor-pointer">{allSelected?t('all'):selected.length?selected.length+' '+t('selected'):t('none')}</summary><div className="mt-2 max-h-40 space-y-1 overflow-y-auto">{options.map(([code,name])=><label key={code} className="flex min-h-11 items-center gap-2"><input type="checkbox" checked={selected.includes(code)} onChange={e=>choose(e.target.checked?[...selected,code]:selected.filter(v=>v!==code))}/>{name}</label>)}</div><button type="button" className="mt-2 underline" onClick={()=>choose(allSelected?[]:all)}>{allSelected?t('deselectAll'):t('selectAll')}</button></details></fieldset>;
  };
  return <div className="space-y-3 text-sm">
    {multi(t('roleFilters'),'roleSubfamilies',roles,'roleSubfamiliesNone')}
    <label className="flex min-h-11 items-center gap-2 text-xs"><input type="checkbox" checked={filters.unknownFamily===true} onChange={event=>setFilters(current=>({...current,unknownFamily:event.target.checked,roleSubfamilies:[],roleSubfamiliesNone:false}))}/>{t('unknownFamily')}</label>
    <fieldset><legend className="text-sm font-semibold">{t('workMode')}</legend><div className="rb-chip-options">{ALL_WORK_MODES.map(mode=><button type="button" key={mode} aria-pressed={filters.workModes.includes(mode)} onClick={()=>update('workModes',filters.workModes.includes(mode)?filters.workModes.filter(v=>v!==mode):[...filters.workModes,mode])}>{t(mode.toLowerCase())}</button>)}</div><div className="rb-filter-links"><button type="button" onClick={()=>update('workModes',[...ALL_WORK_MODES])}>{t('all')}</button><button type="button" onClick={()=>update('workModes',[])}>{t('none')}</button></div></fieldset>
    <fieldset><legend className="text-sm font-semibold">{t('contract')}</legend><div className="rb-chip-options">{CONTRACT_TYPE_OPTIONS.map(([code,label])=>{const all=CONTRACT_TYPE_OPTIONS.map(([key])=>key),selected=filters.contractTypesNone?[]:filters.contractTypes?.length?filters.contractTypes:all;return <button key={code} type="button" aria-pressed={selected.includes(code)} onClick={()=>{const next=selected.includes(code)?selected.filter(v=>v!==code):[...selected,code];setFilters(v=>({...v,contractTypes:next.length===all.length?[]:next,contractTypesNone:next.length===0}));}}>{contractLabelKey(code)?t(contractLabelKey(code)):label}</button>})}</div></fieldset>
    <fieldset><legend className="text-sm font-semibold">{t('minFit')}</legend><div role="radiogroup" aria-label={t('minFit')} className="rb-chip-options rb-radio-options">{[...new Set(['','40','60','70','80',String(filters.minFit??'')])].map(n=><button type="button" key={n} role="radio" aria-checked={String(filters.minFit??'')===n} onClick={()=>update('minFit',n)}>{n||t('all')}</button>)}</div></fieldset>
    <fieldset><legend className="text-sm font-semibold">{t('jobAge')}</legend><div role="radiogroup" aria-label={t('jobAge')} className="rb-chip-options rb-radio-options">{[[24,'24h'],[36,'36h'],[48,'48h'],[120,'5 '+t('days')],[720,'30 '+t('days')]].map(([n,label])=><button key={n} type="button" role="radio" aria-checked={Number(filters.freshness)===n} onClick={()=>update('freshness',n)}>{label}</button>)}</div></fieldset>
    <button type="button" onClick={()=>{setFilters(v=>({...v,unknownFamily:false,roleSubfamilies:[],roleSubfamiliesNone:false,contractTypes:[],contractTypesNone:false,minFit:'',workModes:[...ALL_WORK_MODES],freshness:defaultFreshness||24,seenOnly:false,search:'',quick:'all'}));onReset?.();}} className="text-xs underline">{t('resetFilters')}</button>
  </div>;
}
function Filters({filters,setFilters,defaultFreshness,onResetKpi,onRun,running,refreshDisabled,previewCount,toolbar}) {const t=useText();
  const[mobileOpen,setMobileOpen]=useState(false),[draftFilters,setDraftFilters]=useState(null),[resetKpi,setResetKpi]=useState(false);
  const filterTriggerRef=useRef(null),filterCloseRef=useRef(null);
  const [preview,setPreview]=useState(null);
  useEffect(()=>{setPreview(null);if(!mobileOpen||!draftFilters||!previewCount)return;const controller=new AbortController();let alive=true;const timer=setTimeout(()=>previewCount(draftFilters,resetKpi,controller.signal).then(count=>{if(alive)setPreview(Number.isSafeInteger(count)?count:null);}).catch(()=>{}),350);return()=>{alive=false;clearTimeout(timer);controller.abort();};},[mobileOpen,draftFilters,resetKpi,previewCount]);
  useLayoutEffect(()=>{
    if(!mobileOpen)return;
    const trigger=filterTriggerRef.current;
    filterCloseRef.current?.focus();
    return()=>{if(trigger?.isConnected)trigger.focus();};
  },[mobileOpen]);
  const open=()=>{setDraftFilters({...filters});setResetKpi(false);setMobileOpen(true);};
  const close=()=>{setMobileOpen(false);setDraftFilters(null);setResetKpi(false);};
  const reset=()=>{setDraftFilters({triageOnly:filters.triageOnly,seenOnly:false,search:'',quick:'all',unknownFamily:false,freshness:defaultFreshness||24,workModes:[...ALL_WORK_MODES],roleSubfamilies:[],roleSubfamiliesNone:false,contractTypes:[],contractTypesNone:false,minFit:'',sort:'fit-desc',pageSize:jobPageSize(filters.pageSize)});setResetKpi(true);};
  const apply=()=>{if(draftFilters){setFilters(draftFilters);if(resetKpi)onResetKpi?.();}close();};
  const secondaryCount=(filters.freshness!==(defaultFreshness||24)?1:0)+(filters.workModes.length!==ALL_WORK_MODES.length?1:0)+(filters.sort!=='fit-desc'?1:0)+(filters.unknownFamily||filters.roleSubfamilies?.length||filters.roleSubfamiliesNone?1:0)+(filters.contractTypes?.length||filters.contractTypesNone?1:0)+(filters.minFit!==''&&filters.minFit!=null?1:0);
  return <>
    <div className="b-filter-bar sticky top-14 z-30 -mx-3 border-y border-slate-200 bg-slate-50/95 px-3 py-2 backdrop-blur md:static md:mx-0 md:rounded-2xl md:border md:bg-white md:p-0 md:shadow-sm">
      <div className="rb-toolbar flex gap-2 md:border-b md:border-slate-100 md:p-4">
        {toolbar?.view==='jobs'&&filters.triageOnly&&<h1 className="rb-mobile-flux-heading hidden">{t('triage')}</h1>}
        {toolbar?.view==='jobs'&&<div className="rb-toolbar-layout"><button type="button" aria-pressed={filters.triageOnly===true} onClick={()=>toolbar.onLayout('triage')}>{t('rbCards')}</button><button type="button" aria-pressed={filters.triageOnly!==true} onClick={()=>toolbar.onLayout('list')}>{t('list')}</button></div>}
        <label className="relative min-w-0 flex-1"><Icon name="search" className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"/><input data-testid="rb-job-search" value={filters.search} onChange={e=>setFilters(v=>({...v,search:e.target.value}))} type="search" placeholder={t('search')} className="h-10 w-full rounded-xl border border-slate-200 bg-white pl-10 pr-3 text-sm text-slate-800 outline-none md:h-11 md:bg-slate-50"/></label>
        <button ref={filterTriggerRef} type="button" aria-haspopup="dialog" aria-expanded={mobileOpen} aria-controls="jscc-mobile-filters" onClick={open} className="inline-flex min-h-10 shrink-0 items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700">{t('filters')}{secondaryCount>0&&<span className="rounded-full bg-blue-100 px-1.5 py-0.5 text-xs text-blue-700">{secondaryCount}</span>}</button>
        {toolbar&&<div className="rb-toolbar-desktop"><label>{t('sortGlobal')}<select aria-label={t('sortGlobal')} value={filters.sort} onChange={e=>toolbar.onSort(e.target.value)}>{[['title',t('title')],['country',t('country')],['fit','FIT'],['work_mode',t('workMode')],['publication',t('publication')],['retrieve',t('retrieve')]].flatMap(([key,label])=>['asc','desc'].map(dir=><option key={key+'-'+dir} value={key+'-'+dir}>{label} {dir==='asc'?'↑':'↓'}</option>))}</select></label><div className="rb-toolbar-pages"><button type="button" disabled={toolbar.busy||toolbar.page===1} onClick={toolbar.previous} aria-label={t('previous')}>‹</button><span>{toolbar.page}/{toolbar.totalPages??'?'}</span><button type="button" disabled={toolbar.busy||!toolbar.hasMore} onClick={toolbar.next} aria-label={t('next')}>›</button></div><label><select aria-label={t('pageSize')} value={jobPageSize(filters.pageSize)} onChange={e=>toolbar.onSize(Number(e.target.value))}>{JOBS_PAGE_SIZES.map(n=><option key={n} value={n}>{n}</option>)}</select>{t('rbPerPage')}</label></div>}
        {onRun&&<button type="button" className="b-mobile-refresh hidden min-h-11 min-w-11 items-center justify-center rounded-xl bg-blue-600" aria-label={t(running?'refreshing':'refreshJobs')} title={t(running?'refreshing':'refreshJobs')} disabled={running||refreshDisabled} onClick={onRun}><Icon name="refresh" className={cx("h-4 w-4",running&&"animate-spin")}/></button>}
      </div>
      
    </div>
    {mobileOpen&&<><button type="button" aria-label={t('closeFilters')} className="fixed inset-0 z-[70] bg-slate-950/60" onClick={close}/><section id="jscc-mobile-filters" role="dialog" aria-modal="true" aria-label={t('displayFilters')} onKeyDown={event=>{if(event.key==='Escape'){event.preventDefault();close();}}} className="b-filter-dialog safe-bottom fixed inset-x-0 bottom-0 z-[80] rounded-t-3xl bg-white p-4 shadow-2xl">
      <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-slate-200"/>
      <div className="flex items-center justify-between"><div><div className="flex items-center gap-2"><h2 className="font-display text-lg font-bold text-slate-950">{t('filters')}</h2></div><p className="mt-0.5 text-xs text-slate-400" title={t('displayFiltersNote')}>{t('displayFiltersNote')}</p><p className="mt-1 text-xs text-slate-400">{t('workModeFilterNote')}</p></div><button ref={filterCloseRef} type="button" aria-label={t('closeFilters')} title={t('closeFilters')} onClick={close} className="grid min-h-11 min-w-11 place-items-center rounded-xl text-slate-500"><Icon name="close"/></button></div>
      <div className="mt-4 max-h-[60vh] overflow-y-auto"><ListingFilters filters={draftFilters} setFilters={setDraftFilters} defaultFreshness={defaultFreshness} onReset={()=>setResetKpi(true)}/></div>
      <div className="mt-5 grid grid-cols-2 gap-2"><button type="button" onClick={reset} className="min-h-11 rounded-xl border border-slate-200 font-semibold text-slate-600">{t('reset')}</button><button type="button" onClick={apply} className="min-h-11 rounded-xl bg-blue-600 font-semibold text-white">{preview==null?t('applyFilters'):t('rbShowJobs').replace('{n}',preview)}</button></div>
    </section></>}
  </>;
}
function FitBadge({fit,threshold}){if(fit===null||fit===undefined)return<span className="text-sm text-slate-400">—</span>;return<span className={cx('inline-flex min-w-12 justify-center rounded-full px-2 py-1 text-xs font-semibold',fit>=threshold?'bg-blue-50 text-blue-700':'bg-slate-100 text-slate-600')}>{fit}%</span>;}
function ModeBadge({mode}){const t=useText();const tone=mode==='Remote'?'bg-violet-50 text-violet-700':mode==='Hybrid'?'bg-amber-50 text-amber-700':'bg-slate-100 text-slate-600';return<span className={cx('inline-flex rounded-full px-2 py-1 text-xs font-medium',tone)}>{t(({Remote:'remote',Hybrid:'hybrid',Onsite:'onsite',Unknown:'unknown','N/A':'na'})[mode]||'unknown')}</span>;}
function knownCompact(value){const text=String(value||'').trim();return text&&!['n/a','nespecificat','unknown','companie nespecificata'].includes(text.toLowerCase())?text:null;}
function MobileOverflow({job,onDetails}) {const t=useText();
  const [open,setOpen]=useState(false);
  const trigger=useRef(null),close=useRef(null);
  useEffect(()=>{if(!open)return;close.current?.focus();return()=>trigger.current?.focus();},[open]);
  const act=fn=>{setOpen(false);fn(job);};
  return <><button ref={trigger} type="button" aria-label={t('moreActions')} title={t('moreActions')} aria-expanded={open} onClick={()=>setOpen(true)} className="flex min-h-11 min-w-11 items-center justify-center rounded-xl border border-slate-200 bg-white text-lg font-bold text-slate-500">•••</button>
    {open&&<><button type="button" tabIndex={-1} aria-label={t('closeMenu')} onClick={()=>setOpen(false)} className="fixed inset-0 z-[70] bg-slate-950/40"/><section role="dialog" aria-modal="true" aria-label={t('jobActions')} onKeyDown={e=>{if(e.key==='Escape')setOpen(false);}} className="safe-bottom fixed inset-x-0 bottom-0 z-[71] space-y-1 rounded-t-2xl bg-white p-4 shadow-xl">
    <div className="flex items-center justify-between gap-3"><strong className="min-w-0 text-sm">{job.title}</strong><button ref={close} type="button" onClick={()=>setOpen(false)} className="min-h-11 min-w-11 shrink-0 rounded-lg text-sm font-semibold" aria-label={t('close')}>×</button></div>
    <button type="button" onClick={()=>act(onDetails)} className="min-h-11 w-full rounded-lg border px-3 text-left">{t('details')}</button>
    </section></>}
  </>;
}
function displayJobDate(value){
  if(!value)return '—';
  if(/^\d{4}-\d{2}-\d{2}$/.test(value))return value.split('-').reverse().join('.');
  const date=new Date(value);
  return Number.isFinite(date.getTime())?date.toLocaleString('ro-RO',{dateStyle:'short',timeStyle:'short'}):'—';
}
function JobTable({view,scopeKey,rows,threshold,onDetails,onArchive,onRestore,onToggleAnalysis,onConfirmApplied,onApply,hasMore=false,loadingMore=false,loading=false,paginate=false,page=1,onPrevious=null,onNext=null,pageSize=20,onPageSize=null,totalPages=null,sort='fit-desc',onSort=null,orderStatus=null,pending=null,scopePending=false,layout='triage',onLayout,zapping,seenOnly,onSeenOnly,onBatch}) {
  const t=useText();
  const {language}=React.useContext(LanguageContext);
  const triage=view==='jobs'&&layout==='triage';
  const shortlist=view==='analysis'||view==='archived';
  if(!rows.length&&!loading&&!paginate)return<div className="rounded-2xl border border-slate-200 bg-white px-6 py-14 text-center text-sm text-slate-500 shadow-sm">{t('noResults')}</div>;
  const controls=(position)=><nav aria-label={t('pageNavigation')+' '+position} className="flex flex-wrap items-center justify-between gap-2 border-y border-slate-100 bg-slate-50 px-4 py-2 text-xs text-slate-600">
    <label>{t('pageSize')} <select aria-label={t('pageSize')+' '+position} value={pageSize} disabled={loading||loadingMore} onChange={e=>onPageSize?.(Number(e.target.value))} className="ml-1 rounded-md border border-slate-200 bg-white p-2">{JOBS_PAGE_SIZES.map(n=><option key={n} value={n}>{n}</option>)}</select></label>
    <div className="flex items-center gap-2"><button type="button" disabled={loading||loadingMore||page===1} onClick={onPrevious} aria-label={t('previous')} title={t('previous')} className="min-h-11 min-w-11 rounded-xl border border-slate-200 bg-white px-3 text-lg font-semibold disabled:opacity-50">‹</button>
    <span title={totalPages==null?t('totalUnavailable'):undefined}>{page}/{totalPages??'?'}</span>
    <button type="button" disabled={loading||loadingMore||!hasMore} onClick={onNext} aria-label={t('next')} title={t('next')} className="min-h-11 min-w-11 rounded-xl border border-slate-200 bg-white px-3 text-lg font-semibold disabled:opacity-50">›</button></div>
  </nav>;
  return <div data-testid="job-table" data-view={view} className={cx("overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm",triage&&"b-triage-table")}>
    {view==='jobs'&&<div className="b-layout-switch flex gap-2 border-b p-2"><button type="button" aria-pressed={triage} onClick={()=>onLayout('triage')} className={cx("min-h-11 rounded-lg px-3 text-sm font-semibold",triage?"bg-slate-900 text-white":"bg-slate-100")}>{t('triage')}</button><button type="button" aria-pressed={!triage} onClick={()=>onLayout('list')} className={cx("min-h-11 rounded-lg px-3 text-sm font-semibold",!triage?"bg-slate-900 text-white":"bg-slate-100")}>{t('list')}</button>{!triage&&<button type="button" aria-pressed={seenOnly===true} onClick={()=>onSeenOnly(!seenOnly)}>{t('zSeenOnly')}</button>}</div>}
    {paginate&&<div className="hidden md:block">{controls(t("pageTop"))}</div>}
    {!triage&&!shortlist&&<div className="hidden xl:grid-cols-[minmax(10rem,1fr)_90px_55px_75px_112px_112px_180px] 2xl:grid-cols-[minmax(10rem,1fr)_90px_56px_80px_112px_112px_400px] gap-3 border-b border-slate-100 bg-slate-50 px-5 py-2 text-[11px] font-semibold uppercase tracking-wide text-slate-400 xl:grid">{[['title',t('title')],['country',t('country')],['fit','Fit'],['work_mode',t('workMode')],['publication',t('publication')],['retrieve',t('retrieve')]].map(([key,label])=><div key={key} role="columnheader" aria-sort={sort===key+'-asc'?'ascending':sort===key+'-desc'?'descending':'none'}><button type="button" disabled={!paginate} onClick={()=>onSort?.(key+(sort===key+'-asc'?'-desc':'-asc'))} className="text-left">{label}{sort===key+'-asc'?' ↑':sort===key+'-desc'?' ↓':''}</button></div>)}<span className="text-right">{t('actions')}</span></div>}
    {paginate&&<div className="b-sort-controls border-b border-slate-100 bg-slate-50 px-4 py-2 text-xs text-slate-600"><label className={triage?"block":"xl:hidden block"}>{t('sortGlobal')} <select value={sort} onChange={e=>onSort?.(e.target.value)}>{[['title',t('title')],['country',t('country')],['fit','FIT'],['work_mode',t('workMode')],['publication',t('publication')],['retrieve',t('retrieve')]].flatMap(([key,label])=>['asc','desc'].map(dir=><option key={key+'-'+dir} value={key+'-'+dir}>{label} {dir==='asc'?'↑':'↓'}</option>))}</select></label><p>{t('globalFilters')}</p>{orderStatus==='PROVISIONAL'&&<p role="status">{t('updatingSort')} {pending??'—'} {t('pendingEvaluations')}</p>}</div>}
    {!triage&&scopePending&&<div role="status" className="px-4 py-4 text-center text-sm text-slate-600">{t('pendingResults')}</div>}
    {!triage&&!scopePending&&!rows.length&&!loading&&<div role="status" className="px-4 py-10 text-center text-sm text-slate-600">{t('emptyPage')}</div>}
    {triage?<ZappingDeck key={scopeKey+':'+page} rows={rows} seedReady={!scopePending&&!loading} seedPending={orderStatus==='PROVISIONAL'} threshold={threshold} onDetails={onDetails} onExit={()=>onLayout('list')} {...zapping}/>:shortlist?<ShortlistRows key={scopeKey+':'+page} rows={rows} view={view} threshold={threshold} onDetails={onDetails} onConfirmApplied={onConfirmApplied} onRestore={onRestore} onBatch={onBatch} sort={sort} onSort={onSort} countryLabel={job=>countryCompact(job,language)}/>:<div>{rows.map((job,index)=><article data-testid="job-row" key={jobKey(job)} className={cx('border-b border-slate-100 px-3 py-3 transition last:border-b-0 xl:grid xl:grid-cols-[minmax(10rem,1fr)_90px_55px_75px_112px_112px_180px] 2xl:grid-cols-[minmax(10rem,1fr)_90px_56px_80px_112px_112px_400px] xl:items-center xl:gap-3 xl:px-5 xl:py-3',index%2===0?'bg-white':'bg-slate-100','hover:bg-blue-50')}>
      <button data-testid="job-role" type="button" onClick={()=>onDetails(job)} className="block w-full min-w-0 overflow-hidden text-left xl:flex xl:items-start xl:gap-3">
        <span className="hidden h-10 w-10 shrink-0 place-items-center rounded-xl bg-slate-100 text-xs font-bold text-slate-600 xl:grid">{job.initial}</span>
        <span className="block min-w-0">
          <span className="flex items-start justify-between gap-3"><span className="line-clamp-2 text-[15px] font-semibold leading-5 text-slate-950 xl:block xl:truncate xl:text-sm">{job.title}{job.quality&&job.quality.verdict!=='VALID'&&job.quality.issues?.length>0&&<span className="ml-1 text-amber-700" title={job.quality.issues.join(", ")} aria-label={"Atentie: "+job.quality.issues.join(", ")}> ⚠</span>}</span><span className="shrink-0 xl:hidden"> <FitBadge fit={job.fit} threshold={threshold}/></span></span>
          <span className="mt-1 flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 overflow-hidden text-xs text-slate-600"><span className="truncate">{knownCompact(job.company)||t('company')}</span>{knownCompact(job.location)&&<><span>·</span><span className="truncate">{localizeLocation(displayLocation(job.location),COUNTRY_NAMES,language)||t('unspecified')}</span></>}{knownCompact(job.mode)&&<><span>·</span><span>{t(({Remote:'remote',Hybrid:'hybrid',Onsite:'onsite',Unknown:'unknown','N/A':'na'})[job.mode]||'unknown')}</span></>}<span>·</span><span>{job.isApplication?displayJobDate(job.date_posted):t('published')+": "+displayJobDate(job.publicationDate)}</span>{!job.isApplication&&<span>{t('retrieve')}: {displayJobDate(job.retrieveDate)}</span>}{job.repost&&<span className="rounded-full bg-amber-50 px-1.5 py-0.5 text-amber-700">Repost</span>}{job.seenAt&&<span className="rounded-full bg-blue-50 px-1.5 py-0.5 text-blue-700">{t('zSeen')}</span>}</span>
        </span>
      </button>
      <div className="hidden min-w-0 text-xs xl:contents"><div className="min-w-0 truncate font-medium text-slate-600" title={countryCompact(job,language)}>{countryCompact(job,language)}</div><div><FitBadge fit={job.fit} threshold={threshold}/></div><div>{knownCompact(job.mode)?<ModeBadge mode={job.mode}/>:<span className="text-slate-300">—</span>}</div><div data-testid="job-published" className="min-w-0 truncate font-medium text-slate-600" title={publishedLabel(job)}>{job.isApplication?displayJobDate(job.date_posted):displayJobDate(job.publicationDate)}</div><div data-testid="job-retrieved" className="min-w-0 truncate text-slate-600" title={displayJobDate(job.retrieveDate)}>{displayJobDate(job.retrieveDate)}</div></div>
      <div data-testid="job-card-actions" className="mt-1 flex min-w-0 items-center gap-2 xl:hidden" onClick={event=>event.stopPropagation()}>
        

        {!job.isApplication&&!job.archivedAt&&<button type="button" aria-label={t(job.reviewRequired?'removeReview':'addReview')} title={t(job.reviewRequired?'removeReview':'addReview')} onClick={()=>onToggleAnalysis(job)} className="min-h-11 flex-1 rounded-xl border border-slate-200 px-2 text-xs font-semibold">{t(job.reviewRequired?'removeReview':'review')}</button>}{!job.isApplication&&<button type="button" aria-label={t(job.archivedAt?'restore':'archive')} title={t(job.archivedAt?'restore':'archive')} onClick={()=>job.archivedAt?onRestore(job):onArchive(job)} className="min-h-11 flex-1 rounded-xl border border-slate-200 px-2 text-xs font-semibold">{t(job.archivedAt?'restore':'archive')}</button>}{!job.isApplication&&<MobileOverflow job={job} onDetails={onDetails}/>}
      </div>
      <div data-testid="job-actions" className="hidden min-w-0 items-center justify-end gap-1 xl:flex 2xl:gap-2" onClick={event=>event.stopPropagation()}>
        <button type="button" title={t('details')} aria-label={t('details')} onClick={()=>onDetails(job)} className="inline-flex min-h-10 min-w-10 shrink-0 items-center justify-center gap-1.5 rounded-xl border border-slate-200 px-2 text-xs font-semibold text-slate-600 2xl:px-3"><Icon name="eye"/><span className="hidden 2xl:inline">{t('details')}</span></button>
        

        {!job.isApplication&&<>{!job.archivedAt&&<button type="button" title={t(job.reviewRequired?'removeReview':'addReview')} aria-label={t(job.reviewRequired?'removeReview':'addReview')} onClick={()=>onToggleAnalysis(job)} className="inline-flex min-h-10 min-w-10 shrink-0 items-center justify-center rounded-xl border border-slate-200 px-2 text-xs font-semibold text-slate-600"><Icon name="review"/></button>}{job.archivedAt?<button type="button" title={t('restore')} aria-label={t('restore')} onClick={()=>onRestore(job)} className="inline-flex min-h-10 min-w-10 shrink-0 items-center justify-center gap-2 rounded-xl border border-slate-200 px-2 text-xs font-semibold text-slate-600"><Icon name="reset"/>{t('restore')}</button>:<button type="button" title={t('archive')} aria-label={t('archive')} onClick={()=>onArchive(job)} className="inline-flex min-h-10 min-w-10 shrink-0 items-center justify-center rounded-xl border border-slate-200 px-2 text-xs font-semibold text-slate-600"><Icon name="archive"/></button>}</>}
      </div>
    </article>)}</div>}
    <div className="flex flex-col gap-2 border-t border-slate-100 bg-slate-50 px-4 py-3 text-xs text-slate-500 sm:flex-row sm:items-center sm:justify-between">
      <span aria-live="polite">{loading?t('loadingJobs'):rows.length+' '+t('results')+(paginate?' '+t('onPage')+' '+page:'')}</span>

    </div>
    {paginate&&controls(t('pageBottom'))}
  </div>;
}
function ErrorPanel({error,onRetry}){const t=useText();return<div className="rounded-2xl border border-red-200 bg-white p-6 shadow-sm"><div className="flex items-start gap-4"><span className="grid h-10 w-10 place-items-center rounded-xl bg-red-50 text-red-600"><Icon name="alert"/></span><div><h2 className="font-display font-bold text-slate-900">{t('loadDataFailed')}</h2><p className="mt-1 text-sm text-slate-600">{error?.message||'Eroare necunoscuta'}</p><button onClick={onRetry} className="mt-4 inline-flex h-9 items-center gap-2 rounded-xl border border-slate-200 px-3 text-sm font-semibold"><Icon name="retry"/> {t('retry')}</button></div></div></div>;}
function LoadingPanel(){const t=useText();return<div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm"><div className="flex items-center gap-3 text-sm text-slate-500"><span className="h-4 w-4 animate-spin rounded-full border-2 border-slate-200 border-t-blue-600"/> {t('loadingProtected')}</div></div>;}
function DetailDrawer({job,threshold,onClose,onApply,onArchive,onRestore,onToggleAnalysis,onConfirmApplied,zapping=false}) {const t=useText();
  const {language}=React.useContext(LanguageContext);
  const panel=useRef(null),closeRef=useRef(null);
  const [detailBusy,setDetailBusy]=useState(false);
  const zAction=async action=>{if(detailBusy||!job?.zappingChange)return;setDetailBusy(true);try{if(await job.zappingChange(action))onClose();}finally{setDetailBusy(false);}};
  const opened=Boolean(job);
  useEffect(()=>{if(!opened)return;const previous=document.activeElement;closeRef.current?.focus();const handle=e=>{if(e.key==='Escape'){e.preventDefault();onClose();}if(e.key==='Tab'&&panel.current){const nodes=[...panel.current.querySelectorAll('button:not(:disabled),a[href],input:not(:disabled),select:not(:disabled),[tabindex="0"]')].filter(n=>n.getClientRects().length);if(!nodes.length)return;const first=nodes[0],last=nodes[nodes.length-1];if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus();}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus();}}};document.addEventListener('keydown',handle);return()=>{document.removeEventListener('keydown',handle);if(previous?.isConnected)previous.focus();};},[opened,onClose]);
  if(!job)return null;
  return <><button className="fixed inset-0 z-50 bg-slate-950/25" onClick={onClose} aria-label={t('close')}/><aside ref={panel} role="dialog" aria-modal="true" aria-label={t('details')} className="b-detail-drawer fixed inset-0 z-[60] overflow-y-auto bg-white shadow-2xl md:inset-y-0 md:left-auto md:right-0 md:w-full md:max-w-xl md:border-l md:border-slate-200">
    <div className="safe-top sticky top-0 flex items-center justify-between border-b border-slate-100 bg-white px-3 py-2 sm:px-6 sm:py-3"><button ref={closeRef} type="button" onClick={onClose} className="inline-flex min-h-11 items-center gap-2 rounded-lg px-2 text-sm font-semibold text-slate-700 hover:bg-slate-100"><span aria-hidden="true">←</span><span className="md:hidden">{t('back')}</span><span className="hidden text-xs uppercase tracking-wide text-slate-400 md:inline">{t('details')}</span></button><button onClick={onClose} aria-label={t('close')} className="hidden min-h-11 min-w-11 place-items-center rounded-lg hover:bg-slate-100 md:grid"><Icon name="close"/></button></div>
    <div className="space-y-6 p-4 pb-24 sm:p-6"><div><h2 className="font-display text-2xl font-bold text-slate-950">{job.url?<a href={job.url} target="_blank" rel="noopener noreferrer" className="text-blue-700 underline">{job.title} ↗</a>:job.title}</h2>{!job.isApplication&&<FitMatrix matrix={job.fitMatrix} fit={job.fit}/>}<p className="mt-1 text-sm text-slate-500">{job.company}</p></div><div className="grid grid-cols-1 gap-3 sm:grid-cols-2"><div className="rounded-xl bg-slate-50 p-3"><div className="text-xs text-slate-400">{t('workMode')}</div><div className="mt-1"><ModeBadge mode={job.mode}/></div></div><div className="rounded-xl bg-slate-50 p-3"><div className="text-xs text-slate-400">{t('location')}</div><div className="mt-1 text-sm font-medium text-slate-700">{localizeLocation(displayLocation(job.location),COUNTRY_NAMES,language)||t('unspecified')}</div></div><div className="rounded-xl bg-slate-50 p-3"><div className="text-xs text-slate-400">{t('countries')}</div><div className="mt-1 text-sm font-medium text-slate-700">{job.countries?.length?job.countries.map(value=>localizedCountry(value,language)).join(', '):t('unspecified')}</div></div><div className="rounded-xl bg-slate-50 p-3"><div className="text-xs text-slate-400">{t('contract')}</div><div className="mt-1 text-sm font-medium text-slate-700">{displayJobFact(job.contractType||job.type,t,'contract')}</div></div><div className="rounded-xl bg-slate-50 p-3"><div className="text-xs text-slate-400">{t('source')}</div><div className="mt-1 text-sm font-medium text-slate-700">{job.source}</div></div>{!job.isApplication&&<><div className="rounded-xl bg-slate-50 p-3"><div className="text-xs text-slate-400">{t('publication')}</div><div>{displayJobDate(job.publicationDate)}</div></div><div className="rounded-xl bg-slate-50 p-3"><div className="text-xs text-slate-400">{t('retrieve')}</div><div>{displayJobDate(job.retrieveDate)}</div></div></>}{job.remote&&<div className="rounded-xl bg-slate-50 p-3"><div className="text-xs text-slate-400">{t('remoteScope')}</div><div className="mt-1 text-sm font-medium text-slate-700">{displayJobFact(job.remoteScope,t,'remoteScope')}</div></div>}</div>{!job.isApplication&&job.eligibilityState&&<p className="rounded border p-3 text-sm text-slate-600">{t('eligibility')}: {t(job.eligibilityState==='ELIGIBLE'?'eligible':job.eligibilityState==='INELIGIBLE'?'ineligible':'unknown')} ({t('informative')})</p>} {job.pros?.length>0&&<div><h3 className="text-sm font-semibold text-slate-900">{t('strengths')}</h3><ul className="mt-2 space-y-2 text-sm text-slate-600">{job.pros.map((x,i)=><li key={i}>• {displayEvaluationText(x,t)}</li>)}</ul></div>}{job.risks?.length>0&&<div><h3 className="text-sm font-semibold text-slate-900">{t('risks')}</h3><ul className="mt-2 space-y-2 text-sm text-slate-600">{job.risks.map((x,i)=><li key={i}>• {displayEvaluationText(x,t)}</li>)}</ul></div>}{!job.isApplication&&(job.eligibilityReason||job.pros?.length||job.risks?.length)?<details className="rb-admin-technical"><summary>{t('rbTechnicalDetails')}</summary><ul className="mt-2 space-y-2 break-words text-xs">{[job.eligibilityReason,...(job.pros||[]),...(job.risks||[])].filter(Boolean).map((value,i)=><li key={i}>{value}</li>)}</ul></details>:null}<div><h3 className="text-sm font-semibold text-slate-900">{t('description')}</h3><div className="mt-2 whitespace-pre-wrap text-sm leading-6 text-slate-600">{job.description||t('noDescription')}</div></div></div><div className={cx('b-detail-actions safe-bottom sticky bottom-0 z-10 flex flex-wrap gap-2 border-t border-slate-200 bg-white p-3',zapping&&'zapping-detail-actions')}>{zapping&&job.zappingChange&&<><button type="button" disabled={detailBusy} onClick={()=>zAction('hide')} aria-label={t(job.archivedAt?'zRestore':'zHide')} className="z-detail-hide"><Icon name="eyeOff"/></button>{job.url&&/^https?:\/\//i.test(job.url)&&<a role="button" href={job.url} target="_blank" rel="noopener noreferrer" className="z-detail-open">{t('openJob')} <Icon name="external"/></a>}<button type="button" disabled={detailBusy} onClick={()=>zAction('save')} className="z-detail-save"><Icon name="bookmark"/>{t(job.reviewRequired?'zUnsave':'zSave')}</button></>}{!zapping&&!job.isApplication&&<div className="flex flex-wrap gap-2">{!job.archivedAt&&<button type="button" onClick={()=>onToggleAnalysis(job)} className="min-h-11 rounded-xl border border-slate-300 px-3 text-sm font-semibold">{t(job.reviewRequired?'removeReview':'addReview')}</button>}{job.archivedAt?<button type="button" onClick={()=>onRestore(job)} className="min-h-11 rounded-xl border border-slate-300 px-3 text-sm font-semibold">{t('restore')}</button>:<button type="button" onClick={()=>onArchive(job)} className="min-h-11 rounded-xl border border-slate-300 px-3 text-sm font-semibold">{t('archive')}</button>}<button type="button" onClick={()=>onConfirmApplied(job)} className="min-h-11 rounded-xl border border-slate-300 px-3 text-sm font-semibold">{t('confirmApplied')}</button></div>}{!zapping&&!job.isApplication&&!job.archivedAt&&job.url&&<a role="button" href={job.url} target="_blank" rel="noopener noreferrer" onClick={()=>onApply?.(job)} className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-blue-600 px-4 text-sm font-semibold text-white">{t('openJob')} <Icon name="external"/></a>}</div>
  </aside></>;
}


function ScopeBadge({scope}){const t=useText();const gui=scope==='GUI'||scope==='GUI ONLY';return<span className={cx('inline-flex rounded-full border px-2 py-0.5 text-xs font-bold tracking-wide',gui?'border-violet-200 bg-violet-50 text-violet-700':'border-blue-200 bg-blue-50 text-blue-700')}>{t(gui?'scopeDisplayLabel':scope==='PROFIL'?'scopeProfileLabel':'scopeRetrieveLabel')}</span>;}
function CriteriaCard({title,note,children,className,scope}) {
  return <details open className={cx('group rounded-2xl border border-slate-200 bg-white p-4 shadow-sm',className)}>
    <summary className="flex cursor-pointer list-none items-center justify-between gap-3"><span className="font-display text-base font-bold text-slate-900">{title}</span><span className="flex items-center gap-2">{scope&&<ScopeBadge scope={scope}/>}<span className="text-slate-400 transition group-open:rotate-180 md:hidden">⌄</span></span></summary>
    {note&&<p className="mt-1 text-sm text-slate-500">{note}</p>}
    <div className="mt-3 space-y-3">{children}</div>
  </details>;
}
function CheckRow({checked,onChange,children,disabled=false}){return<label className={cx('flex min-h-11 items-center gap-3 text-sm text-slate-700',disabled?'cursor-not-allowed opacity-60':'cursor-pointer')}><input type="checkbox" checked={checked} onChange={e=>onChange(e.target.checked)} disabled={disabled} className="mt-0.5 h-5 w-5 shrink-0 rounded border-slate-300"/><span>{children}</span></label>;}
function ChipsSelector({label,values,onChange,options,placeholder}){const {language}=React.useContext(LanguageContext);const available=options.filter(([value])=>!values.includes(value));return<div><div className="text-sm text-slate-700">{label}</div><select defaultValue="" onChange={e=>{if(e.target.value)onChange([...values,e.target.value]);e.target.value='';}} className="mt-1.5 h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-700"><option value="">{placeholder}</option>{available.map(([value,text])=><option key={value} value={value}>{localizedCountry(value,language)||text}</option>)}</select><div className="mt-2 flex flex-wrap gap-2">{values.map(value=><button type="button" key={value} onClick={()=>onChange(values.filter(x=>x!==value))} className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-600">{localizedCountry(value,language)||value}<Icon name="close" className="h-3 w-3"/></button>)}</div></div>;}
function RegionSelector({label,values,onChange}){return<div><div className="text-sm text-slate-700">{label}</div><div className="mt-2 flex flex-wrap gap-2">{REGION_OPTIONS.map(region=><button type="button" key={region} onClick={()=>onChange(values.includes(region)?values.filter(x=>x!==region):[...values,region])} className={cx('rounded-full border px-3 py-1.5 text-xs font-semibold',values.includes(region)?'border-blue-200 bg-blue-50 text-blue-700':'border-slate-200 bg-white text-slate-600')}>{region==='ASIA'?'Asia':region}</button>)}</div></div>;}
function ContractTypeSelector({values,onChange}){const t=useText();return<div><div className="text-sm text-slate-700">{t('contractTypeLabel')}</div><div className="mt-2 grid gap-2 sm:grid-cols-2">{CONTRACT_TYPE_OPTIONS.map(([code,label])=><CheckRow key={code} checked={values.includes(code)} onChange={checked=>onChange(checked?[...values,code]:values.filter(value=>value!==code))}>{contractLabelKey(code)?t(contractLabelKey(code)):label}</CheckRow>)}</div></div>;}
const FIT_LABELS={compensation:'Compensatie',work_mode:'Mod de lucru',contract_type:'Tip contract',industry:'Industrie',career:'Oportunitati de cariera',company:'Companie / mediu'};
function FitProfileEditor({value,onChange}){const t=useText();
  const update=(key,patch)=>onChange({...value,[key]:{...value[key],...patch}});
  const total=value?FIT_CRITERIA.reduce((n,key)=>n+(value[key]?.weight||0),0):0;
  const setWeight=(key,n)=>update(key,{weight:boundedFitWeight(value,key,n)});
  return <CriteriaCard title={t('professionalFit')} scope="PROFIL" note={t('fitConfigNote')}>
    {!value?<button type="button" className="rounded-xl border px-3 py-2" onClick={()=>onChange(Object.fromEntries(FIT_CRITERIA.map(key=>[key,{weight:0}])))}>{t('configureFit')}</button>:<>
      <p role="status" className={total===100?'text-green-700':'text-red-700'}>{t('totalWeights')}: {total}% · {t('remainingWeight')}: {Math.max(0,100-total)}%</p>
      {FIT_CRITERIA.map(key=><div key={key} className="rounded-xl border p-3 space-y-2"><label className="flex items-center justify-between gap-2"><span>{t(({compensation:'compensation',work_mode:'workMode',contract_type:'contract',industry:'industry',career:'career',company:'companyEnvironment'})[key]||'unknown')}</span><span className="inline-flex shrink-0 items-center gap-1"><button type="button" className="min-h-11 min-w-11 rounded border" aria-label={t('weight')+' −'} disabled={(value[key]?.weight??0)<=0} onClick={()=>setWeight(key,(value[key]?.weight??0)-5)}>−</button><button type="button" className="min-h-11 min-w-11 rounded border" aria-label={t('weight')+' +'} disabled={boundedFitWeight(value,key,(value[key]?.weight??0)+5)<=(value[key]?.weight??0)} onClick={()=>setWeight(key,(value[key]?.weight??0)+5)}>+</button></span><output className="w-12 text-right">{value[key]?.weight??0}%</output></label>{(value[key]?.weight??0)%5!==0&&<p className="text-xs text-amber-700">{value[key].weight}% — {t('multipleFive')}</p>}
      {key==='compensation'?<p className="text-xs text-slate-500">{t('compensationRule')}</p>:value[key]?.weight>0&&<FitRatingsEditor ratings={value[key]?.ratings||{}} onChange={ratings=>update(key,{ratings})} criterion={key}/>}</div>)}
      <button type="button" className="rounded border px-3 py-2" onClick={()=>onChange(null)}>{t('disableFit')}</button>
    </>}
  </CriteriaCard>;
}
function FitRatingsEditor({ratings,onChange,criterion}){const t=useText();
  const [label,setLabel]=useState(''),[grade,setGrade]=useState(5);
  const choices=criterion==='work_mode'?['remote','hybrid','onsite']:criterion==='contract_type'?['permanent','temporary','contract','freelance']:null;
  return <div className="space-y-2">{Object.entries(ratings).map(([key,score])=><div key={key} className="flex items-center gap-2"><span className="flex-1 break-all">{contractLabelKey(key)?t(contractLabelKey(key)):key}</span><div className="rb-fit-grades flex flex-wrap gap-1" role="radiogroup" aria-label={t('grade')+' '+key}>{[0,1,2,3,4,5].map(n=><button type="button" key={n} role="radio" aria-checked={score===n} className={cx('min-h-11 min-w-11 rounded border',score===n&&'border-sky-400 bg-blue-50')} onClick={()=>onChange({...ratings,[key]:n})}>{n}</button>)}</div><button type="button" aria-label={t('remove')+' '+key} onClick={()=>onChange(Object.fromEntries(Object.entries(ratings).filter(([k])=>k!==key)))}>×</button></div>)}
  <div className="flex flex-wrap gap-2">{choices?<select aria-label={t('preference')} value={label} onChange={e=>setLabel(e.target.value)}><option value="">{t('select')}</option>{choices.map(x=><option key={x} value={x}>{contractLabelKey(x)?t(contractLabelKey(x)):x}</option>)}</select>:<input aria-label={t('preference')} value={label} maxLength={160} placeholder={t('exactValue')} onChange={e=>setLabel(e.target.value)} className="min-w-0 flex-1 rounded border p-2"/>}<select aria-label={t('preferenceGrade')} value={grade} onChange={e=>setGrade(Number(e.target.value))}>{[0,1,2,3,4,5].map(n=><option key={n}>{n}</option>)}</select><button type="button" disabled={!label.trim()} onClick={()=>{onChange({...ratings,[label.normalize('NFKC').trim().toLowerCase()]:grade});setLabel('');}} className="rounded border px-2">{t('add')}</button></div></div>;
}
function FitMatrix({matrix,fit}){const t=useText();
  const [expanded,setExpanded]=useState(false);
  if(!Array.isArray(matrix)||matrix.length===0)return <p className="text-xs text-slate-600">{t('fitUnavailable')}</p>;
  const rows=FIT_CRITERIA.map(key=>matrix.find(row=>row.criterion===key)).filter(Boolean);
  const reasonLabel={MISSING_DATA:t('missingData'),NO_MATCH:t('noMatch'),MATCH:t('preferenceConfirmed'),DISABLED:t('criterionDisabled')};
  return <section className="min-w-0 space-y-3 rounded-xl border border-slate-200 p-3 text-xs" aria-label={t('fitMatrix')}>
    <div className="flex items-center justify-between"><strong className="text-2xl tabular-nums">{fit==null?'FIT —':'FIT '+fit+'%'}</strong><button type="button" aria-expanded={expanded} onClick={()=>setExpanded(value=>!value)} className="min-h-11 text-blue-700 underline">{t(expanded?'hideDetails':'fitDetails')}</button></div>
    {rows.filter(row=>Number(row.weight)>0).map(row=><div key={row.criterion}><div className="flex justify-between gap-2"><span>{t(({compensation:'compensation',work_mode:'workMode',contract_type:'contract',industry:'industry',career:'career',company:'companyEnvironment'})[row.criterion]||'unknown')}</span><span className="tabular-nums">{row.weight}% · {row.grade}/5</span></div><div className="mt-1 h-2 overflow-hidden rounded-full bg-slate-200" aria-hidden="true"><div className="h-full rounded-full bg-blue-600" style={{width:Math.max(0,Math.min(100,Number(row.grade)*20||0))+'%'}}/></div></div>)}
    {expanded&&<div className="space-y-1 py-1 text-slate-600">{rows.map(row=><p key={row.criterion}><strong>{t(({compensation:'compensation',work_mode:'workMode',contract_type:'contract',industry:'industry',career:'career',company:'companyEnvironment'})[row.criterion]||'unknown')}</strong>{' · '+t('weight')+' '}{row.weight}%{' · '+t('grade')+' '}{row.grade}/5{' · '+t('points')+' '}{row.points}{' · '}{reasonLabel[row.reason]||t('unknown')}</p>)}<p>{t('totalWeights')}: {rows.reduce((sum,row)=>sum+(Number(row.weight)||0),0)}% · {t('evaluation')}: {t(fit==null?'fitUnavailable':'calculated')}</p></div>}
  </section>;
}

function CriteriaPage({draft,setDraft,saved,onSave,onReset,saving}){const t=useText();const {language}=React.useContext(LanguageContext);
  const [criteriaStep,setCriteriaStep]=useState(0);
  const dirty=JSON.stringify(draft)!==JSON.stringify(saved);
  const update=(key,value)=>setDraft(v=>({...v,[key]:value}));
  const addExclusion=value=>{if(value&&!draft.exclusions.includes(value))update('exclusions',[...draft.exclusions,value])};
  const removeExclusion=value=>update('exclusions',draft.exclusions.filter(x=>x!==value));
  const conflict=geographyConflicts(draft);
  const missingTarget=!hasTargetGeography(draft);
  const missingRole=!hasSelectedRole(draft);
  const tooManyRoleFamilies=(draft.roleFamilies||[]).length>2;
  let invalidFit=false;try{normalizeFitConfig(draft.fitConfig??null);}catch{invalidFit=true;}
  const invalidRetrieve=conflict||missingTarget||missingRole||tooManyRoleFamilies;
  return <div className="b-criteria space-y-5" data-tab={criteriaStep}>
    <div className="rb-criteria-save sticky bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-20 flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white/95 px-4 py-3 shadow-lg backdrop-blur sm:flex-row sm:items-center sm:justify-between md:static md:bg-white md:px-5 md:py-4 md:shadow-sm"><span className={cx('text-sm font-medium',dirty?'text-amber-600':'text-slate-500')}>{t(dirty?'unsaved':'saved')}</span><div className="flex gap-2"><button type="button" onClick={onReset} disabled={!dirty||saving} className="min-h-11 flex-1 rounded-xl border border-slate-200 px-4 text-sm font-semibold text-slate-600 disabled:opacity-50 sm:flex-none">{t('cancel')}</button><button onClick={onSave} disabled={!dirty||saving||invalidRetrieve||invalidFit} className="min-h-11 flex-1 rounded-xl border border-slate-300 bg-white px-4 text-sm font-semibold disabled:opacity-50 sm:flex-none">{t(saving?'saving':'savePreferences')}</button></div></div>
    <section className="rounded-2xl border border-blue-200 bg-blue-50 p-4">
      <div className="flex flex-wrap items-center gap-2"><h2 className="font-display text-base font-bold text-slate-900">{t("retrieveCriteria")}</h2><ScopeBadge scope="RETRIEVE"/></div>
      <p className="mt-1 text-sm text-slate-600">{t("retrieveCriteriaNote")}</p>
    </section>
    <div className="b-criteria-steps" role="tablist" aria-label={t('criteria')}>{[t('rbSearchTab'),'FIT',t('rbDisplayTab')].map((label,index)=><button type="button" role="tab" key={index} aria-selected={criteriaStep===index} aria-controls={'rb-criteria-panel-'+index} onClick={()=>setCriteriaStep(index)}>{label}</button>)}</div><div className="b-criteria-grid" data-tab={criteriaStep}><div className="b-criteria-search grid grid-cols-1 gap-5" id="rb-criteria-panel-0">
      <CriteriaCard title={t("jobFamilies")} scope="RETRIEVE" note={t("jobFamiliesNote")}>
        {ROLE_FAMILIES.map(family=>{
          const familySelected=draft.roleFamilies.includes(family.code);
          const selectedSubs=new Set(draft.roleSubfamilies);
          const toggleFamily=checked=>setDraft(current=>selectRoleFamily(current,family,checked));
          const toggleSubfamily=(code,checked)=>{
            const next=checked?[...new Set([...draft.roleSubfamilies,code])]:draft.roleSubfamilies.filter(item=>item!==code);
            update('roleSubfamilies',next);
          };
          return <div key={family.code} className="rounded-xl border border-slate-200 bg-slate-50/60 p-3">
            <CheckRow checked={familySelected} onChange={toggleFamily}><span className="font-semibold text-slate-800">{roleFamilyLabel(family.code,language)}</span></CheckRow>
            {familySelected&&<div className="ml-7 mt-2 space-y-2 border-l border-slate-200 pl-3">
              {family.subfamilies.map(sub=><CheckRow key={sub.code} checked={selectedSubs.has(sub.code)} onChange={checked=>toggleSubfamily(sub.code,checked)}>{sub.label}</CheckRow>)}
              {!family.subfamilies.some(sub=>selectedSubs.has(sub.code))&&<div className="text-xs text-red-600">{t('selectSubfamily')}</div>}
            </div>}
          </div>;
        })}
        {missingRole&&<div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{t('requireRole')}</div>}
        {!missingRole&&draft.roleFamilies.length>=2&&<div className="text-xs text-slate-500">{t('limitFamilies')}</div>}
        {tooManyRoleFamilies&&<div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{t('keepFamilies')}</div>}
      </CriteriaCard>
      <CriteriaCard title={t('countryRegion')} scope="RETRIEVE">
        <RegionSelector label={t('includedRegions')} values={draft.targetRegions} onChange={v=>update('targetRegions',v)}/>
        <ChipsSelector label={t('includedCountries')} values={draft.targetCountries} onChange={v=>update('targetCountries',v)} options={COUNTRY_OPTIONS} placeholder={t('addCountry')}/>
        {missingTarget&&<div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{t('targetRequired')}</div>}
        {conflict&&<div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{t('geographyConflict')}</div>}
      </CriteriaCard>
      <CriteriaCard title={t('ageReposts')} scope="RETRIEVE">
        <label className="block text-sm text-slate-700">{t("maxAge")}<select value={draft.freshness} onChange={e=>update('freshness',Number(e.target.value))} className="mt-1.5 h-10 w-full rounded-xl border border-slate-200 bg-white px-3"><option value={24}>24h</option><option value={36}>36h</option><option value={48}>48h</option><option value={120}>5 {t("days")}</option><option value={720}>30 {t("days")}</option></select></label>
        <CheckRow checked={draft.keepReposts} onChange={v=>update('keepReposts',v)}>{t('keepReposts')}</CheckRow>
      </CriteriaCard>
      <CriteriaCard title={t('exclusions')} scope="RETRIEVE">
        <select defaultValue="" onChange={e=>{addExclusion(e.target.value);e.target.value='';}} className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm"><option value="">{t('addExclusion')}</option>{EXCLUSION_SUGGESTIONS.map(x=><option key={x}>{x}</option>)}</select>
        <div className="flex flex-wrap gap-2">{draft.exclusions.map(x=><button key={x} onClick={()=>removeExclusion(x)} className="rounded-full bg-slate-100 px-2.5 py-1 text-xs">{x} ×</button>)}</div>
        <RegionSelector label={t('excludedRegions')} values={draft.excludedRegions} onChange={v=>update('excludedRegions',v)}/>
        <ChipsSelector label={t('excludedCountries')} values={draft.excludedCountries} onChange={v=>update('excludedCountries',v)} options={COUNTRY_OPTIONS} placeholder={t('addExcludedCountry')}/>
      </CriteriaCard>
    </div><div className="b-criteria-fit" id="rb-criteria-panel-1"><FitProfileEditor value={draft.fitConfig} onChange={v=>update('fitConfig',v)}/></div></div>
    {invalidFit&&<p role="alert" className="text-red-700">{t('invalidFit')}</p>}
    <section id="rb-criteria-panel-2" className="rb-criteria-display rounded-2xl border border-slate-200 bg-white p-4">
      <div className="flex flex-wrap items-center gap-2"><h2 className="font-display text-base font-bold text-slate-900">{t('displayPreferences')}</h2><ScopeBadge scope="GUI"/></div>
      <p className="mt-1 text-sm text-slate-600">{t("displayPreferencesNote")}</p>
      <div className="mt-4 max-w-sm"><label className="block text-sm text-slate-700">{t("highThreshold")}<input type="number" min="50" max="100" value={draft.fitThreshold} onChange={e=>update('fitThreshold',Number(e.target.value))} className="mt-1.5 h-10 w-full rounded-xl border border-slate-200 bg-white px-3"/></label></div>
    </section>
    <section className="rb-criteria-display rounded-2xl border border-slate-200 bg-white p-4 text-sm text-slate-600 shadow-sm">
      <strong className="text-slate-800">{t('removedControls')}</strong> {t("removedControlsNote")}</section>

  </div>;
}

function OnboardingPanel({onStart}) {const t=useText();
  return <section className="rounded-2xl border border-blue-200 bg-white p-6 shadow-sm"><div className="max-w-2xl"><span className="inline-flex rounded-full bg-blue-50 px-2.5 py-1 text-xs font-bold text-blue-700">{t('initialSetup')}</span><h2 className="mt-3 font-display text-xl font-bold text-slate-950">{t("defineProfile")}</h2><p className="mt-2 text-sm leading-6 text-slate-600">{t("onboardingNote")}</p><button type="button" onClick={onStart} className="mt-5 min-h-11 rounded-xl bg-blue-600 px-4 text-sm font-semibold text-white">{t('configureCriteria')}</button></div></section>;
}

function App(){
  const t=useText();
  const [emailEnabled,setEmailEnabled]=useState(false);
  const [freshness,setFreshness]=useState(null);
  const initialUiRef=useRef(readUiState()),initialUi=initialUiRef.current;
  const[clientId,setClientId]=useState(null),[environment,setEnvironment]=useState(null),[auth,setAuth]=useState({status:'signed-out',token:null,email:null,role:null,error:null}),[dataState,setDataState]=useState({status:'idle',error:null});
  const ownerScope=auth.status==='authenticated'?outboxOwner(auth.userId,auth.profileId):null;
  const [qualityOwner,setQualityOwner]=useState(null);
  useEffect(()=>{setQualityOwner(null);},[ownerScope]);
  const loadQualityPage=useCallback((path,signal)=>fetchJson(path,auth.token,signal),[auth.token,ownerScope]);
  const closeQualityReview=useCallback(()=>setQualityOwner(null),[]);
  const outbox=useZappingOutbox(ownerScope,auth.token,commandApi);
  useEffect(()=>{setFreshness(null);if(auth.status!=='authenticated')return;const controller=new AbortController();let alive=true;const load=()=>fetchJson('/me/collection-freshness',auth.token,controller.signal).then(result=>{if(alive)setFreshness(result.updated_at||null);}).catch(()=>{});load();const timer=setInterval(load,300000);return()=>{alive=false;controller.abort();clearInterval(timer);};},[auth.status,auth.token,ownerScope]);
  const[loginHint,setLoginHint]=useState(()=>readGoogleLoginHint()),[allowAutoRestore,setAllowAutoRestore]=useState(true);
  const[jobs,setJobs]=useState([]),[applications,setApplications]=useState([]),[sources,setSources]=useState([]),[sourceCategories,setSourceCategories]=useState([]),[runStatus,setRunStatus]=useState(null),[runHistory,setRunHistory]=useState([]),[promotionStatus,setPromotionStatus]=useState(null),[canonicalConfig,setCanonicalConfig]=useState(null);
  const[savedCriteria,setSavedCriteria]=useState(criteriaFromConfig({})),[draftCriteria,setDraftCriteria]=useState(criteriaFromConfig({})),[view,setView]=useState(initialUi.view||'jobs');
  const[filters,setFilters]=useState(()=>({...initialUi.filters,triageOnly:true,quick:'all',workModes:[...(initialUi.filters?.workModes||ALL_WORK_MODES)]})),[kpiFilter,setKpiFilter]=useState('all'),[detailJob,setDetailJob]=useState(null),[running,setRunning]=useState(false),[saving,setSaving]=useState(false),[toast,setToast]=useState(null);
  const[confirmAppliedJob,setConfirmAppliedJob]=useState(null);const[deleteAccountOpen,setDeleteAccountOpen]=useState(false),[deleteAccountConfirmation,setDeleteAccountConfirmation]=useState(''),[deletingAccount,setDeletingAccount]=useState(false);
  const[jobPage,setJobPage]=useState({nextCursor:null,loading:false,loadingMore:false,results:0});
  const[pageNumber,setPageNumber]=useState(1),[resultTotal,setResultTotal]=useState(null);
  const pageCursorHistory=useRef([null]),pageRequestSerialRef=useRef(0),pageNavigationPendingRef=useRef(false),countAbortRef=useRef(null);
  const activeViewRef=useRef(view),activeKpiRef=useRef(kpiFilter);
  const[archivedKeys,setArchivedKeys]=useState([]);
  const displayOwnerRef=useRef(null),displayWriterRef=useRef(null);
  const[displaySaveStatus,setDisplaySaveStatus]=useState('idle');
  const sessionGenerationRef=useRef(0),pollGenerationRef=useRef(0),filtersRef=useRef(filters),jobQueryRef=useRef(''),serverQueryRef=useRef(''),restoredScrollRef=useRef(false),restoredJobRef=useRef(false),detailScrollRef=useRef(0);
  const notify=useCallback((message,type='info',undo=null)=>{const id=Date.now();setToast({id,message,type,undo});window.setTimeout(()=>setToast(current=>current?.id===id?null:current),undo?6000:3500);},[]);

  useLayoutEffect(()=>{filtersRef.current=filters;activeViewRef.current=view;activeKpiRef.current=kpiFilter;},[filters,view,kpiFilter]);
  useEffect(()=>{registerPwa().catch(error=>{console.warn('[JSCC PWA] Service Worker registration failed:', error);});},[]);
  useEffect(()=>{Promise.all([commandApi('/auth/config',null),commandApi('/health',null)]).then(([config,health])=>{if(!config?.configured||!config?.client_id)throw new Error('Autentificarea Google nu este configurata complet.');setEmailEnabled(config.email_enabled===true);setClientId(config.client_id);setEnvironment(health?.environment||null);}).catch(error=>setAuth(current=>({...current,error:error.message})));},[]);
  useEffect(()=>()=>{pollGenerationRef.current+=1;},[]);

  useEffect(()=>{
    if(auth.status!=='authenticated'||auth.role!=='ADMIN')return undefined;
    let active=true,timer=null;
    const poll=async()=>{try{const payload=await fetchJson('/data/promotion-status.json',auth.token);if(!active)return;validateContract(payload,'promotion-status.json');setPromotionStatus(payload);if(payload?.status==='QUEUED'||payload?.status==='IN_PROGRESS')timer=setTimeout(poll,5000);}catch(error){if(active&&error?.status!==404)console.warn('promotion status poll failed');}};
    poll();
    return()=>{active=false;if(timer)clearTimeout(timer);};
  },[auth.status,auth.role,auth.token]);

  useEffect(()=>{if(auth.status==='authenticated'&&auth.role!=='ADMIN'&&view==='admin')setView('jobs');},[auth.status,auth.role,view]);

  const rememberUi=useCallback((selected=detailJob)=>{
    const owner=displayOwnerRef.current;
    if(owner&&dataState.status!=='ready')return false;
    return writeUiState({view,...(owner?{owner:owner.userId+':'+owner.profileId}:{filters}),selectedJobId:selected?.id||null,scrollY:window.scrollY});
  },[view,filters,detailJob,dataState.status]);
  useEffect(()=>{if(auth.status==='authenticated')rememberUi();},[auth.status,rememberUi]);
  useEffect(()=>{if(auth.status!=='authenticated')return undefined;const save=()=>rememberUi();window.addEventListener('pagehide',save);return()=>window.removeEventListener('pagehide',save);},[auth.status,rememberUi]);

  useEffect(()=>{
    if(auth.status==='authenticated'&&dataState.status==='ready'&&displayWriterRef.current){
      void displayWriterRef.current.offer(normalizeDisplayPreferences({filters,kpiFilter},savedCriteria.freshness));
    }
  },[auth.status,dataState.status,filters,kpiFilter,savedCriteria.freshness]);

  const clearData=useCallback(()=>{
    displayOwnerRef.current=null;displayWriterRef.current=null;setDisplaySaveStatus('idle');
    sessionGenerationRef.current+=1; // invalidate every older account's async work immediately
    countAbortRef.current?.abort();
    // Also used by account deletion: do not leak this tab's GUI context to another login.
    clearUiState();
    const defaultUi=sanitizeUiState();
    defaultUi.filters.triageOnly=true;
    initialUiRef.current=defaultUi;
    filtersRef.current=defaultUi.filters;
    activeViewRef.current=defaultUi.view;activeKpiRef.current='all';
    setView(defaultUi.view);
    setFilters(defaultUi.filters);
    setKpiFilter('all');
    setDetailJob(null);setConfirmAppliedJob(null);setToast(null);
    restoredScrollRef.current=true;
    restoredJobRef.current=true;
    detailScrollRef.current=0;
    setResultTotal(null);
    setSaving(false);
    setSavedCriteria(criteriaFromConfig({}));
    setDraftCriteria(criteriaFromConfig({}));
    pageRequestSerialRef.current++;pageCursorHistory.current=[null];pageNavigationPendingRef.current=false;setPageNumber(1);setJobs([]);setArchivedKeys([]);setApplications([]);setSources([]);setSourceCategories([]);setRunStatus(null);setRunHistory([]);setPromotionStatus(null);setCanonicalConfig(null);setJobPage({nextCursor:null,loading:false,loadingMore:false,results:0});jobQueryRef.current='';serverQueryRef.current='';
  },[]);

  const loadJobsPage=useCallback(async(token,criteria,filterState,{cursor=null,append=false,generation=sessionGenerationRef.current}={})=>{
    if(generation!==sessionGenerationRef.current)return {ignored:true};
    if(!isSearchProfileConfigured(criteria)){
      pageRequestSerialRef.current++;pageCursorHistory.current=[null];setPageNumber(1);
      setJobs([]);setJobPage({nextCursor:null,loading:false,loadingMore:false,results:0});jobQueryRef.current='';return null;
    }
    const requestSerial=++pageRequestSerialRef.current;
    if(!append){countAbortRef.current?.abort();setResultTotal(null);}
    const size=jobPageSize(filterState.pageSize);
    const viewScope=activeViewRef.current,kpiScope=activeKpiRef.current;
    const pathFor=(nextCursor,limit,prefetch)=>buildJobsPath({filters:filterState,cursor:nextCursor,limit,prefetch,view:viewScope,kpiFilter:kpiScope});
    const navigationContext=pageRequestKey({filters:filterState,view:viewScope,kpiFilter:kpiScope});
    setJobPage(current=>({...current,loading:!append,loadingMore:append}));
    try{
      const payload=validateJobsPage(await fetchJson(pathFor(cursor,size,0),token));
      if(generation!==sessionGenerationRef.current)return {ignored:true};
      let batch=payload,next=payload.next_cursor;const collected=[...payload.jobs];
      for(let i=1;payload.schema_version==='2.0'&&collected.length<size&&next&&i<32;i++){
        if(requestSerial!==pageRequestSerialRef.current)return {ignored:true};
        const previous=next;
        batch=validateJobsPage(await fetchJson(pathFor(next,size-collected.length,0),token));
        if(generation!==sessionGenerationRef.current)return {ignored:true};
        if(batch.generated_at!==payload.generated_at||batch.profile_version!==payload.profile_version||batch.count_basis!==payload.count_basis||batch.next_cursor===previous)throw Object.assign(new Error('STALE_CURSOR: result scope changed'),{status:400});
        collected.push(...batch.jobs);next=batch.next_cursor;
      }
      if(payload.schema_version==='2.0'&&collected.length<size&&next)throw new Error('Limita de scanare a paginii a fost atinsa. Restrange filtrele.');
      payload.jobs=collected;payload.next_cursor=next;payload.results=collected.length;
      if(generation!==sessionGenerationRef.current)return {ignored:true};
      if(ignorePageResponse({requestSerial,currentSerial:pageRequestSerialRef.current,append,navigationContext,currentContext:pageRequestKey({filters:filtersRef.current,view:activeViewRef.current,kpiFilter:activeKpiRef.current})},setJobPage))return {ignored:true};
      const normalized=(payload.jobs||[]).map(normalizeJob);
      if(!append){pageCursorHistory.current=[null];setPageNumber(1);}
      // Navigation replaces the visible page; append would exceed the 20-row UI contract.
      setJobs(normalized);
      setArchivedKeys(current=>[...new Set([...current,...normalized.filter(job=>job.archivedAt).map(jobKey)])]);
      setJobPage({nextCursor:payload.next_cursor||null,loading:false,loadingMore:false,results:Number(payload.results??normalized.length),orderStatus:payload.order_status||null,pending:payload.pending??null,totals:payload.count_status==='EXACT'?payload.totals:null,countBasis:payload.count_basis||null,generatedAt:payload.generated_at,scope:pageRequestKey({filters:filterState,view:viewScope,kpiFilter:kpiScope})});
      if(!append){jobQueryRef.current=navigationContext;serverQueryRef.current=buildJobsPath({filters:filterState,view:viewScope,kpiFilter:kpiScope});}
      return payload;
    }catch(error){
      if(generation!==sessionGenerationRef.current)return {ignored:true};
      if(ignorePageResponse({requestSerial,currentSerial:pageRequestSerialRef.current,append,navigationContext,currentContext:pageRequestKey({filters:filtersRef.current,view:activeViewRef.current,kpiFilter:activeKpiRef.current})},setJobPage))return {ignored:true};
      if(append && error.status===400 && /^STALE_CURSOR/.test(error.message||'')){
        // One restart on stale cursor; never attempt another continuation with that cursor.
        const restarted=await loadJobsPage(token,criteria,filterState,{cursor:null,append:false});
        return {...restarted,restarted:true};
      }
      setJobPage(current=>({...current,loading:false,loadingMore:false}));
      throw error;
    }
  },[]);

  // Epoch is client-session identity; the cookie bearer is intentionally the same for all accounts.
  const loadData=useCallback(async(token,role,generation=sessionGenerationRef.current)=>{
    if(generation!==sessionGenerationRef.current)return null;
    setDataState({status:'loading',error:null});
    try{
      const displayOwner=displayOwnerRef.current?.generation===generation?displayOwnerRef.current:null;
      const[applicationPayload,configPayload,displayPayload]=await Promise.all([fetchJson('/applications',token),fetchJson('/me/preferences',token),displayOwner&&!displayWriterRef.current?fetchJson('/me/ui-preferences',token):Promise.resolve(null)]);
      if(generation!==sessionGenerationRef.current)return null;
      for(const [payload,name] of [[applicationPayload,'applications'],[configPayload,'me/preferences']])validateContract(payload,name);
      const criteria=criteriaFromConfig(configPayload);
      let currentFilters=filtersRef.current;
      if(displayOwner&&!displayWriterRef.current){
        validateContract(displayPayload,'me/ui-preferences');
        if(displayPayload.user_id!==displayOwner.userId||displayPayload.profile_id!==displayOwner.profileId||typeof displayPayload.search_profile_id!=='string'||!displayPayload.search_profile_id)
          throw Error('Display preferences account changed');
        const hydrated=normalizeDisplayPreferences(displayPayload.display??{},criteria.freshness??24);
        currentFilters=hydrated.filters;
        filtersRef.current=currentFilters;setFilters(currentFilters);
        activeKpiRef.current=hydrated.kpiFilter;setKpiFilter(hydrated.kpiFilter);
        const searchProfileId=displayPayload.search_profile_id;
        const isCurrent=()=>generation===sessionGenerationRef.current&&displayOwnerRef.current===displayOwner;
        displayWriterRef.current=createDisplayPreferenceWriter({initial:hydrated,isCurrent,
          onStatus:status=>{if(isCurrent())setDisplaySaveStatus(status);},
          send:async display=>{
            const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),8000);
            try{
              const response=await commandApi('/me/ui-preferences',token,{method:'PUT',signal:controller.signal,body:JSON.stringify({expected_user_id:displayOwner.userId,expected_profile_id:displayOwner.profileId,expected_search_profile_id:searchProfileId,display})});
              validateContract(response,'me/ui-preferences');
              if(response.user_id!==displayOwner.userId||response.profile_id!==displayOwner.profileId||response.search_profile_id!==searchProfileId)throw Error('Display preferences account changed');
            }finally{clearTimeout(timeout);}
          }});
      }
      const nextFilters={...currentFilters,freshness:currentFilters.freshness??criteria.freshness??24,workModes:Array.isArray(currentFilters.workModes)?currentFilters.workModes:[...ALL_WORK_MODES]};
      let statusPayload=null,historyPayload={runs:[]},sourcePayload={sources:[]},categoryPayload={categories:[]};
      if(role==='ADMIN'){
        [statusPayload,historyPayload,sourcePayload,categoryPayload]=await Promise.all([fetchJson('/data/run-status.json',token),fetchJson('/data/run-history.json',token),fetchJson('/data/sources.json',token),fetchJson('/data/source-categories.json',token)]);
        if(generation!==sessionGenerationRef.current)return null;
        for(const [payload,name] of [[statusPayload,'run-status.json'],[historyPayload,'run-history.json'],[sourcePayload,'sources.json'],[categoryPayload,'source-categories.json']])validateContract(payload,name);
      }
      if(generation!==sessionGenerationRef.current)return null;
      setApplications((applicationPayload.applications||[]).map(normalizeApplication));
      setSources((sourcePayload.sources||[]).map(normalizeSource));setSourceCategories(categoryPayload.categories||[]);
      setRunStatus(statusPayload);setRunHistory(historyPayload.runs||[]);
      setCanonicalConfig(configPayload);setSavedCriteria(criteria);setDraftCriteria(criteria);filtersRef.current=nextFilters;setFilters(nextFilters);
      await loadJobsPage(token,criteria,nextFilters,{generation});
      if(generation!==sessionGenerationRef.current)return null;
      setDataState({status:'ready',error:null});return statusPayload;
    }catch(error){
      if(generation!==sessionGenerationRef.current)return null;
      setDataState({status:'error',error});throw error;
    }
  },[loadJobsPage]);

  const handleCredential=useCallback(async (credential,emailLogin=false)=>{
    const durableDisplay=environmentBadge(environment)==='DEV';
    const returnContext=durableDisplay?readUiState():null;
    if(durableDisplay)clearData();
    const generation=++sessionGenerationRef.current;
    pollGenerationRef.current+=1;
    setAuth({status:'authenticating',token:null,email:null,role:null,error:null});
    try{
      const session=await commandApi('/auth/session',credential,{method:'POST'});
      if(generation!==sessionGenerationRef.current)return;
      const email=session?.email||null,role=session?.role||'USER';
      if(email&&!emailLogin){const remembered=rememberGoogleLoginHint(email);if(remembered)setLoginHint(remembered);}
      if(emailLogin){try{localStorage.removeItem('jobSearchGoogleAutoRestoreDisabled');localStorage.removeItem('jobSearchGoogleLoginHint');}catch{}setLoginHint(null);}
      setAllowAutoRestore(true);
      if(durableDisplay){
        const owner={generation,userId:String(session.user_id||'').toLowerCase(),profileId:String(session.profile_id||'').toLowerCase()};
        displayOwnerRef.current=owner;
        if(returnContext?.owner===owner.userId+':'+owner.profileId){
          const restoredView=returnContext.view==='admin'&&role!=='ADMIN'?'jobs':returnContext.view;
          initialUiRef.current={...returnContext,view:restoredView};
          restoredScrollRef.current=false;restoredJobRef.current=false;
          activeViewRef.current=restoredView;setView(restoredView);
        }
        setDataState({status:'loading',error:null});
      }
      setAuth({status:'authenticated',token:COOKIE_SESSION_BEARER,email,role,userId:session.user_id,profileId:session.profile_id,error:null});
      try{
        await loadData(COOKIE_SESSION_BEARER,role,generation);
        if(generation===sessionGenerationRef.current)notify({key:'noticeGoogleOK'},'success');
      }catch(error){
        if(generation===sessionGenerationRef.current)notify({key:'noticeGoogleLoad',detail:error.message},'error');
      }
    }catch(error){
      if(generation!==sessionGenerationRef.current)return;
      const message=error.status===403?'Contul este dezactivat sau nu are acces.':'Autentificare esuata: '+error.message;
      setAuth({status:'signed-out',token:null,email:null,role:null,error:message});
    }
  },[loadData,notify,environment,clearData]);

  const logout=useCallback(async()=>{
    pollGenerationRef.current+=1;
    setAllowAutoRestore(false);
    const epoch=sessionGenerationRef.current;
    const writer=displayWriterRef.current;
    let displaySaved=true;
    if(writer){
      setAuth({status:'authenticating',token:null,email:null,role:null,error:null});
      void writer.offer(normalizeDisplayPreferences({filters:filtersRef.current,kpiFilter:activeKpiRef.current}));
      displaySaved=await writer.flush();
      if(epoch!==sessionGenerationRef.current)return;
    }
    clearData(); // synchronous invalidation before network logout
    const generation=sessionGenerationRef.current;
    setAuth({status:'authenticating',token:null,email:null,role:null,error:null});
    setDataState({status:'idle',error:null});
    try{await commandApi('/auth/logout',COOKIE_SESSION_BEARER,{method:'POST'});}catch{}
    if(generation!==sessionGenerationRef.current)return;
    try{window.google?.accounts?.id?.disableAutoSelect();}catch{}
    setAuth({status:'signed-out',token:null,email:null,role:null,error:null});
    setRunning(false);
    if(displaySaved)notify({key:'noticeLogout'},'info');
    else notify({key:'noticePreferencesFailed'},'error');
  },[clearData,notify]);

  const deleteCurrentAccount=useCallback(async()=>{
    if(deletingAccount||deleteAccountConfirmation!=='STERGE')return;
    const generation=++sessionGenerationRef.current;
    const priorDisplayOwner=displayOwnerRef.current;
    displayOwnerRef.current=null;displayWriterRef.current=null;setDisplaySaveStatus('idle');
    setDeletingAccount(true);
    try{
      await commandApi('/me/account',auth.token,{method:'DELETE'});
      if(ownerScope)try{await purgeOutbox(ownerScope);}catch{/* deleted identity cannot replay */}
      if(generation!==sessionGenerationRef.current)return;
      pollGenerationRef.current+=1;setAllowAutoRestore(false);
      try{window.google?.accounts?.id?.disableAutoSelect();}catch{}
      clearData();
      setAuth({status:'signed-out',token:null,email:null,role:null,error:null});
      setDataState({status:'idle',error:null});setRunning(false);
      setDeleteAccountOpen(false);setDeleteAccountConfirmation('');
      notify({key:'noticeDeleted'},'success');
    }catch(error){
      if(generation===sessionGenerationRef.current){
        if(priorDisplayOwner){displayOwnerRef.current={...priorDisplayOwner,generation};try{await loadData(auth.token,auth.role,generation);}catch{/* loadData exposes the retry panel */}}
        notify({key:'noticeDeleteFailed',detail:error.message},'error');
      }
    }finally{
      setDeletingAccount(false);
    }
  },[auth.token,auth.role,deletingAccount,deleteAccountConfirmation,clearData,notify,ownerScope,loadData]);

  const retryData=useCallback(()=>{if(!auth.token)return;const generation=sessionGenerationRef.current;loadData(auth.token,auth.role,generation).then(()=>{if(generation===sessionGenerationRef.current)notify({key:'noticeReloaded'},'success');}).catch(error=>{if(generation===sessionGenerationRef.current)notify({key:'noticeLoadFailed',detail:error.message},'error');});},[auth.token,auth.role,loadData,notify]);

  const profileConfigured=isSearchProfileConfigured(savedCriteria);
  useEffect(()=>{
    if(auth.status!=='authenticated'||dataState.status!=='ready'||!profileConfigured||!['jobs','analysis','archived'].includes(view))return undefined;
    const key=pageRequestKey({filters,view,kpiFilter});
    if(key===jobQueryRef.current)return undefined;
    // Don't trigger another lazy/cached evaluation for GUI-only filter changes on page 1.
    const serverPath=buildJobsPath({filters,view,kpiFilter});
    if(!needsPageReload({page:pageNumber,loadedServerPath:serverQueryRef.current,nextServerPath:serverPath})){
      jobQueryRef.current=key;setJobPage(current=>({...current,scope:key}));return undefined;
    }
    const timer=setTimeout(()=>loadJobsPage(auth.token,savedCriteria,filters).catch(error=>notify({key:'noticeJobsFailed',detail:error.message},'error')),250);
    return()=>clearTimeout(timer);
  },[auth.status,auth.token,dataState.status,profileConfigured,view,filters.search,filters.freshness,filters.unknownFamily,filters.workModes.join('|'),(filters.roleSubfamilies||[]).join('|'),(filters.contractTypes||[]).join('|'),filters.roleSubfamiliesNone,filters.contractTypesNone,filters.minFit,filters.pageSize,filters.quick,filters.sort,filters.triageOnly,filters.seenOnly,kpiFilter,pageNumber,savedCriteria,loadJobsPage,notify]);

  useEffect(()=>{
    setResultTotal(null);
    if(dataState.status!=='ready'||!['jobs','analysis','archived'].includes(view)||!auth.token||!jobPage.countBasis||jobPage.loading||jobPage.loadingMore)return;
    const scope=pageRequestKey({filters,view,kpiFilter});
    if(scope!==jobPage.scope)return;
    // Global listing already returns exact totals; do not duplicate the aggregate query.
    if(jobPage.orderStatus)return;
    let current=true;
    const controller=new AbortController();countAbortRef.current=controller;
    const basis=jobPage.countBasis,anchor=jobPage.generatedAt;
    // Keep the first render off the count-scan critical path; cancel stale scans immediately.
    const timer=setTimeout(()=>scanResultCount({basis,anchor,isCurrent:()=>current&&!controller.signal.aborted,load:cursor=>fetchJson(buildJobsPath({filters,view,kpiFilter,cursor,countOnly:true,asOf:anchor,countBasis:basis,prefetch:0}),auth.token,controller.signal)})
      .then(total=>{if(current&&!controller.signal.aborted&&total!==null)setResultTotal({scope,basis,anchor,total});}).catch(()=>{}),300);
    return()=>{current=false;clearTimeout(timer);controller.abort();if(countAbortRef.current===controller)countAbortRef.current=null;};
  },[dataState.status,view,auth.token,jobPage.countBasis,jobPage.generatedAt,jobPage.scope,jobPage.orderStatus,filters.search,filters.freshness,filters.unknownFamily,filters.workModes.join('|'),(filters.roleSubfamilies||[]).join('|'),(filters.contractTypes||[]).join('|'),filters.roleSubfamiliesNone,filters.contractTypesNone,filters.minFit,filters.pageSize,filters.quick,filters.sort,filters.triageOnly,filters.seenOnly,kpiFilter]);

  useEffect(()=>{
    if(auth.status!=='authenticated'||!auth.token||dataState.status!=='ready'||jobPage.orderStatus!=='PROVISIONAL'||!['jobs','analysis','archived'].includes(view))return;
    let active=true;let timer=null,state={cursor:null,stalls:0};const controller=new AbortController();
    const generation=sessionGenerationRef.current;
    const isCurrent=()=>active&&generation===sessionGenerationRef.current;
    const step=async()=>{try{
      const path='/me/evaluation/advance'+(state.cursor?'?scan_cursor='+encodeURIComponent(state.cursor):'');
      const result=await commandApi(path,auth.token,{method:'POST',signal:controller.signal});
      if(!isCurrent())return;
      const next=evaluationPollTransition(state,result);state=next.state;
      if(result.status==='INCOMPLETE')setJobPage(current=>({...current,pending:result.pending}));
      if(next.action==='refresh'){
        // A fresh GLOBAL/EXACT listing is authoritative. Never infer COMPLETE
        // from a timeout, retry or a client cursor.
        const page=await loadJobsPage(auth.token,savedCriteria,filtersRef.current,{generation});
        if(!isCurrent())return;
        if(page?.order_status==='GLOBAL'&&page.count_status==='EXACT'&&page.pending===0)return;
        if(page?.ignored)return;
        notify({key:'noticeFitStalled'},'error');
        return;
      }
      timer=setTimeout(step,next.delay);
    }catch(error){if(isCurrent())notify({key:'noticeFitInterrupted',detail:error.message},'error');}};
    timer=setTimeout(step,150);return()=>{active=false;clearTimeout(timer);controller.abort();};
  },[auth.status,auth.token,dataState.status,jobPage.orderStatus,view,savedCriteria,loadJobsPage,notify]);
  // Model checkpoints survive page reload; only the authenticated tenant advances.
  useEffect(()=>{
    if(auth.status!=='authenticated'||!auth.token||dataState.status!=='ready')return;
    let active=true,timer=null,worked=false;
    const controller=new AbortController(),generation=sessionGenerationRef.current;
    const current=()=>active&&generation===sessionGenerationRef.current;
    const step=async()=>{
      try{
        const result=await commandApi('/me/evaluation/model/advance',auth.token,{method:'POST',signal:controller.signal});
        if(!current())return;
        if(result.status==='DISABLED'||result.status==='UNAVAILABLE')return;
        if(result.status==='BUILDING'){
          worked=true;
          timer=setTimeout(step,250);
          return;
        }
        if(result.status==='READY'&&worked){
          if(['jobs','analysis','archived'].includes(activeViewRef.current))await loadJobsPage(auth.token,savedCriteria,filtersRef.current,{generation});
          if(current())notify({key:'noticeFitUpdated'},'success');
        }
      }catch(error){
        if(current())notify({key:'noticeFitModelInterrupted'},'error');
      }
    };
    timer=setTimeout(step,500);
    return()=>{active=false;clearTimeout(timer);controller.abort();};
  },[auth.status,auth.token,dataState.status,savedCriteria,loadJobsPage,notify]);
  useEffect(()=>{if(dataState.status!=='ready'||restoredScrollRef.current)return;restoredScrollRef.current=true;requestAnimationFrame(()=>window.scrollTo({top:initialUi.scrollY||0,behavior:'auto'}));},[dataState.status,initialUi.scrollY]);
  useEffect(()=>{if(restoredJobRef.current||!initialUi.selectedJobId||!jobs.length)return;const found=jobs.find(job=>String(job.id)===String(initialUi.selectedJobId));if(found)setDetailJob(found);restoredJobRef.current=true;},[jobs,initialUi.selectedJobId]);

  const activeJobs=useMemo(()=>view==='archived'?jobs:jobs.filter(job=>!archivedKeys.includes(jobKey(job))),[jobs,archivedKeys,view]);
  const threshold=savedCriteria.fitThreshold??80;
  const jobPopulation=useMemo(()=>jobViewPopulation(activeJobs,filters,ageHours),[activeJobs,filters.freshness,filters.workModes]);
  const baseRows=useMemo(()=>view==='applications'?applications:activeJobs,[view,applications,activeJobs]);
  const listingScope=pageRequestKey({filters,view,kpiFilter});
  const listingScopeMatches=jobPage.scope===listingScope;
  const filteredRows=useMemo(()=>view==='applications'?filterAndSortJobRows(baseRows,{view,filters:{...filters,quick:'all',search:''},threshold,kpiFilter:'all',ageHours}):listingScopeMatches?baseRows:[],[view,baseRows,filters.quick,filters.search,filters.sort,threshold,kpiFilter,listingScopeMatches]);
  const canonicalCounts=useMemo(()=>!listingScopeMatches?{all:null,high:null,b2b:null,new24h:null,reposts:null,remote:null}:jobPage.orderStatus?{all:jobPage.totals?.all??null,high:jobPage.totals?.high??null,b2b:jobPage.totals?.b2b??null,new24h:jobPage.totals?.new24h??null,reposts:jobPage.totals?.repost??null,remote:jobPage.totals?.remote??null}:jobViewCounts(jobPopulation,threshold,ageHours),[listingScopeMatches,jobPage.orderStatus,jobPage.totals,jobPopulation,threshold]);
  const metrics=useMemo(()=>({jobs:canonicalCounts.new24h,high:canonicalCounts.high,reposts:canonicalCounts.reposts,remote:canonicalCounts.remote,threshold,scope:jobCountScopeLabel(filters.freshness),freshness:filters.freshness}),[canonicalCounts,threshold,filters.freshness]);
  const [navigation,setNavigation]=useState(null);
  useEffect(()=>{if(!ownerScope){setNavigation(null);return;}const controller=new AbortController();let alive=true;const load=()=>fetchJson('/me/navigation-counts',auth.token,controller.signal).then(result=>{if(alive&&Number.isSafeInteger(result.analysis)&&result.analysis>=0&&Number.isSafeInteger(result.archived)&&result.archived>=0)setNavigation({owner:ownerScope,analysis:result.analysis,archived:result.archived});}).catch(()=>{if(alive)setNavigation(null);});const debounce=setTimeout(load,250);const timer=setInterval(load,30000);window.addEventListener('online',load);return()=>{alive=false;controller.abort();clearTimeout(debounce);clearInterval(timer);window.removeEventListener('online',load);};},[ownerScope,auth.token,jobPage.generatedAt,applications.length,outbox.pending]);
  const [hiddenBadge,setHiddenBadge]=useState(null);
  const [hiddenRevision,setHiddenRevision]=useState(0);
  const viewingArchived=view==='archived';
  const hiddenPath=archivedBadgePath(filters,view);
  useEffect(()=>{
    if(!ownerScope||viewingArchived){setHiddenBadge(null);return;}
    const controller=new AbortController();let alive=true,inFlight=false;
    setHiddenBadge(null);
    const load=async()=>{
      if(!alive||inFlight||navigator.onLine===false||document.visibilityState==='hidden')return;
      inFlight=true;
      try{const result=await fetchJson(hiddenPath,auth.token,controller.signal);if(alive)setHiddenBadge({owner:ownerScope,path:hiddenPath,value:exactArchivedBadge(result)});}
      catch{if(alive)setHiddenBadge(null);}
      finally{inFlight=false;}
    };
    const debounce=setTimeout(load,250),timer=setInterval(load,60000);
    window.addEventListener('online',load);document.addEventListener('visibilitychange',load);
    return()=>{alive=false;controller.abort();clearTimeout(debounce);clearInterval(timer);window.removeEventListener('online',load);document.removeEventListener('visibilitychange',load);};
  },[ownerScope,auth.token,hiddenPath,viewingArchived,hiddenRevision,savedCriteria,freshness,applications.length,outbox.pending]);
  const archivedCount=view==='archived'?(listingScopeMatches?jobPage.totals?.all??null:null):hiddenBadge?.owner===ownerScope&&hiddenBadge?.path===hiddenPath?hiddenBadge.value:null;
  const counts=useMemo(()=>({jobs:view==='jobs'?canonicalCounts.all:null,analysis:navigation?.owner===ownerScope?navigation.analysis:null,archived:archivedCount,applications:applications.length}),[canonicalCounts,applications.length,view,navigation,ownerScope,archivedCount]);

  const archiveJob=useCallback(async job=>{const generation=sessionGenerationRef.current;try{await commandApi('/me/jobs/'+job.id+'/state',auth.token,{method:'PUT',body:JSON.stringify({archived:true})});if(generation!==sessionGenerationRef.current)return;setArchivedKeys(current=>[...new Set([...current,jobKey(job)])]);setHiddenRevision(v=>v+1);if(detailJob?.id===job.id)setDetailJob(null);setResultTotal(null);try{await loadJobsPage(auth.token,savedCriteria,filtersRef.current,{generation});}catch(error){if(generation===sessionGenerationRef.current)notify({key:'noticeJobsFailed',detail:error.message},'error');return generation===sessionGenerationRef.current;}if(generation!==sessionGenerationRef.current)return false;notify({key:'noticeArchived'},'success');return true;}catch(error){if(generation===sessionGenerationRef.current)notify({key:'noticeArchiveFailed',detail:error.message},'error');return false;}},[auth.token,detailJob,notify,loadJobsPage,savedCriteria]);

  const restoreJob=useCallback(async job=>{const generation=sessionGenerationRef.current;try{const result=await commandApi('/me/jobs/'+job.id+'/state',auth.token,{method:'PUT',body:JSON.stringify({archived:false,seen:false,review_required:false,return_previous:true})});if(generation!==sessionGenerationRef.current)return false;setArchivedKeys(current=>current.filter(key=>key!==jobKey(job)));setHiddenRevision(v=>v+1);if(detailJob?.id===job.id)setDetailJob(null);setResultTotal(null);try{await loadJobsPage(auth.token,savedCriteria,filtersRef.current,{generation});}catch(error){if(generation===sessionGenerationRef.current)notify({key:'noticeJobsFailed',detail:error.message},'error');}if(generation!==sessionGenerationRef.current)return false;let used=false;notify({key:'rbBackInFeed'},'success',async()=>{if(used||generation!==sessionGenerationRef.current)return;used=true;setToast(null);try{await commandApi('/me/jobs/'+job.id+'/state',auth.token,{method:'PUT',body:JSON.stringify(result.previous)});if(generation!==sessionGenerationRef.current)return;setHiddenRevision(v=>v+1);setResultTotal(null);await loadJobsPage(auth.token,savedCriteria,filtersRef.current,{generation});}catch(error){if(generation===sessionGenerationRef.current)notify({key:'rbUpdateFailed'},'error');}});return true;}catch(error){if(generation===sessionGenerationRef.current)notify({key:'noticeRestoreFailed',detail:error.message},'error');return false;}},[auth.token,detailJob,notify,loadJobsPage,savedCriteria]);
  const toggleAnalysis=useCallback(async job=>{const generation=sessionGenerationRef.current;try{await commandApi('/me/jobs/'+job.id+'/state',auth.token,{method:'PUT',body:JSON.stringify({review_required:!job.reviewRequired})});if(generation!==sessionGenerationRef.current)return;setDetailJob(current=>current?.id===job.id?{...current,reviewRequired:!job.reviewRequired}:current);setResultTotal(null);try{await loadJobsPage(auth.token,savedCriteria,filtersRef.current,{generation});}catch(error){if(generation===sessionGenerationRef.current)notify({key:'noticeJobsFailed',detail:error.message},'error');return generation===sessionGenerationRef.current;}if(generation!==sessionGenerationRef.current)return false;notify({key:job.reviewRequired?'noticeReviewRemoved':'noticeReviewAdded'},'success');return true;}catch(error){if(generation===sessionGenerationRef.current)notify({key:'noticeReviewFailed',detail:error.message},'error');return false;}},[auth.token,notify,loadJobsPage,savedCriteria]);
  const confirmApplication=useCallback(async()=>{const job=confirmAppliedJob;if(!job)return;const generation=sessionGenerationRef.current;if(applications.some(item=>item.jobId===job.id)){setConfirmAppliedJob(null);notify({key:'noticeAlreadyApplied'},'info');return;}try{const saved=await commandApi('/applications',auth.token,{method:'POST',body:JSON.stringify({company:job.company,title:job.title,location:job.location,countries:job.countries||[],job_id:job.id,status:'applied',applied_at:new Date().toISOString().slice(0,10),url:job.url})});if(generation!==sessionGenerationRef.current)return;setApplications(current=>[normalizeApplication(saved),...current]);setConfirmAppliedJob(null);if(activeViewRef.current==='analysis'||(activeViewRef.current==='jobs'&&filtersRef.current.triageOnly)){try{await loadJobsPage(auth.token,savedCriteria,filtersRef.current,{generation});}catch(error){if(generation===sessionGenerationRef.current)notify({key:'noticeJobsFailed',detail:error.message},'error');}}if(generation!==sessionGenerationRef.current)return;notify({key:'noticeApplied'},'success');}catch(error){if(generation===sessionGenerationRef.current)notify({key:'noticeApplyFailed',detail:error.message},'error');}},[auth.token,applications,confirmAppliedJob,notify,loadJobsPage,savedCriteria]);
  const batchShortlist=useCallback(async(action,items)=>{const generation=sessionGenerationRef.current;const succeeded=[];for(const job of items){if(generation!==sessionGenerationRef.current)break;try{if(action==='apply'){const saved=await commandApi('/applications',auth.token,{method:'POST',body:JSON.stringify({company:job.company,title:job.title,location:job.location,countries:job.countries||[],job_id:job.id,status:'applied',applied_at:new Date().toISOString().slice(0,10),url:job.url})});if(generation!==sessionGenerationRef.current)break;setApplications(current=>[normalizeApplication(saved),...current.filter(a=>a.id!==saved.id)]);}else if(action==='hide'){await commandApi('/me/jobs/'+job.id+'/state',auth.token,{method:'PUT',body:JSON.stringify({archived:true})});}else break;if(generation!==sessionGenerationRef.current)break;succeeded.push(job.id);}catch{/* per-item failure, leave item selectable */}}if(generation===sessionGenerationRef.current){if(action==='hide'&&succeeded.length)setHiddenRevision(v=>v+1);setResultTotal(null);try{await loadJobsPage(auth.token,savedCriteria,filtersRef.current,{generation});}catch(error){if(generation===sessionGenerationRef.current)notify({key:'noticeJobsFailed',detail:error.message},'error');}if(generation===sessionGenerationRef.current)notify({key:'rbBatchResult',detail:' '+succeeded.length+'/'+items.length},succeeded.length===items.length?'success':'error');}return {succeeded};},[auth.token,loadJobsPage,savedCriteria,notify]);
  const previewFilterCount=useCallback(async(draft,reset,signal)=>{const generation=sessionGenerationRef.current,scope=activeViewRef.current,kpi=reset?'all':activeKpiRef.current;const load=(cursor,basis,anchor)=>fetchJson(buildJobsPath({filters:draft,view:scope,kpiFilter:kpi,cursor,countOnly:true,countBasis:basis,asOf:anchor,prefetch:0,limit:40}),auth.token,signal);const first=await load(null,null,null);if(signal.aborted||generation!==sessionGenerationRef.current||first.count_only!==true||!first.count_basis||!first.generated_at)return null;return scanResultCount({basis:first.count_basis,anchor:first.generated_at,isCurrent:()=>!signal.aborted&&generation===sessionGenerationRef.current&&scope===activeViewRef.current,load:cursor=>cursor?load(cursor,first.count_basis,first.generated_at):Promise.resolve(first)});},[auth.token,ownerScope]);
  const readApplicationStatuses=useCallback(signal=>fetchJson('/me/application-statuses',auth.token,signal),[auth.token,ownerScope]);
  const updateApplication=useCallback(async(job,patch)=>{const generation=sessionGenerationRef.current;try{const saved=await commandApi('/applications/'+encodeURIComponent(job.id),auth.token,{method:'PUT',body:JSON.stringify(patch)});if(generation!==sessionGenerationRef.current)return false;setApplications(current=>current.map(item=>item.id===job.id?normalizeApplication(saved):item));return true;}catch(error){if(generation===sessionGenerationRef.current)notify({key:'rbUpdateFailed'},'error');return false;}},[auth.token,notify]);
  const applyJob=useCallback(job=>{writeUiState({view,filters,selectedJobId:job?.id||null,scrollY:window.scrollY});},[view,filters]);

  const pollRun=useCallback(async(previousRunId,previousCompletedAt,targetRunId=null)=>{const generation=++pollGenerationRef.current,sessionEpoch=sessionGenerationRef.current;const baseline={runId:previousRunId??null,completedAt:previousCompletedAt??null};const deadline=Date.now()+60*60*1000;for(let attempt=0;generation===pollGenerationRef.current&&Date.now()<deadline;attempt+=1){await new Promise(resolve=>setTimeout(resolve,pollingDelayMs(attempt)));if(generation!==pollGenerationRef.current)return null;try{const status=await fetchJson('/data/run-status.json?t='+Date.now(),auth.token);if(generation!==pollGenerationRef.current)return null;if(['idle','unavailable'].includes(status?.status)){setRunStatus(status);notify({key:'noticeRunUnconfirmed'},'info');return null;}if(targetRunId&&!statusForTrackedRun(status,targetRunId))continue;setRunStatus(status);if(!terminalForBaseline(status,baseline))continue;await loadData(auth.token,auth.role,sessionEpoch);if(generation!==pollGenerationRef.current||sessionEpoch!==sessionGenerationRef.current)return null;const notice=completionNotice(status);notify(notice.message,notice.type);return status;}catch(error){if(error?.status===401||error?.status===403){if(generation===pollGenerationRef.current)setRunStatus({status:'unavailable'});notify({key:'noticeRunUnauthorized'},'error');return null;}}}if(generation===pollGenerationRef.current){setRunStatus({status:'unavailable'});notify({key:'noticeRunUnconfirmed'},'error');}return null;},[auth.token,auth.role,loadData,notify]);
  useEffect(()=>{if(auth.status!=='authenticated'||auth.role!=='ADMIN'||!auth.token||dataState.status!=='ready'||running||!isActiveRunStatus(runStatus?.status))return undefined;const sessionEpoch=sessionGenerationRef.current;setRunning(true);pollRun(runStatus?.run_id??null,runStatus?.completed_at??null,runStatus?.run_id??null).finally(()=>{if(sessionEpoch===sessionGenerationRef.current)setRunning(false);});return undefined;},[auth.status,auth.role,auth.token,dataState.status,runStatus?.status,runStatus?.run_id,runStatus?.completed_at,running,pollRun]);

  const pollOwnRefresh=useCallback(async(id)=>{
    const generation=++pollGenerationRef.current,sessionEpoch=sessionGenerationRef.current;
    const deadline=Date.now()+60*60*1000;
    for(let attempt=0;generation===pollGenerationRef.current&&Date.now()<deadline;attempt+=1){
      await new Promise(resolve=>setTimeout(resolve,pollingDelayMs(attempt)));
      if(generation!==pollGenerationRef.current)return;
      try{
        const status=await commandApi('/me/refresh/'+encodeURIComponent(id),auth.token);
        if(generation!==pollGenerationRef.current)return;
        if(!status.terminal)continue;
        if(status.status==='completed'||status.status==='completed_with_errors'){
          setHiddenRevision(v=>v+1);
          await loadJobsPage(auth.token,savedCriteria,filtersRef.current,{generation:sessionEpoch});
          if(generation!==pollGenerationRef.current||sessionEpoch!==sessionGenerationRef.current)return;
          notify({key:status.status==='completed'?'noticeRefreshDone':'noticeRefreshPartial'},status.status==='completed'?'success':'info');
        }else notify({key:'noticeRefreshUnconfirmed'},'error');
        return;
      }catch(error){
        if([401,403,404].includes(error?.status)){notify({key:'noticeTrackingUnavailable'},'error');return;}
      }
    }
    if(generation===pollGenerationRef.current)notify({key:'noticeRequestUnconfirmed'},'info');
  },[auth.token,savedCriteria,loadJobsPage,notify]);

  const runSearch=useCallback(async()=>{
    if(!auth.token||running||runStatus?.status==='maintenance')return;
    const sessionEpoch=sessionGenerationRef.current;
    if(!isSearchProfileConfigured(savedCriteria)){setView('criteria');notify({key:'noticeConfigureProfile'},'error');return;}
    setRunning(true);
    const previousRunId=runStatus?.run_id||null,previousCompletedAt=runStatus?.completed_at||null;
    try{
      const result=await commandApi(auth.role==='ADMIN'?'/admin/refresh?intent=manual':'/me/refresh?intent=manual',auth.token,{method:'POST'});
      if(sessionEpoch!==sessionGenerationRef.current)return;
      const notice=refreshOutcomeNotice(result);notify(notice.message,notice.type);
      if(result.outcome==='REUSED_CORPUS'){setHiddenRevision(v=>v+1);await loadJobsPage(auth.token,savedCriteria,filtersRef.current,{generation:sessionEpoch});}
      else if(auth.role==='ADMIN'&&['STARTED_RUN','JOINED_EXISTING_RUN'].includes(result.outcome)){
        const target=result.run_id;
        if(target)setRunStatus(initialTrackedRun(target));
        try{const currentStatus=await fetchJson('/data/run-status.json?t='+Date.now(),auth.token);if(sessionEpoch!==sessionGenerationRef.current)return;if(target?statusForTrackedRun(currentStatus,target):isActiveRunStatus(currentStatus?.status))setRunStatus(currentStatus);}catch(statusError){notify({key:'noticeRefreshAccepted'},'info');}
        await pollRun(previousRunId,previousCompletedAt,target||null);
      }else if(auth.role==='USER'&&result.request_id&&['STARTED_RUN','JOINED_EXISTING_RUN'].includes(result.outcome)){
        await pollOwnRefresh(result.request_id);
      }
    }catch(error){if(sessionEpoch===sessionGenerationRef.current)notify({key:'noticeRefreshFailed',detail:error.message},'error');}
    finally{if(sessionEpoch===sessionGenerationRef.current)setRunning(false);}
  },[auth.token,auth.role,running,savedCriteria,runStatus,notify,loadJobsPage,pollRun,pollOwnRefresh]);

  const saveCriteria=useCallback(async()=>{if(!auth.token||saving)return;if(geographyConflicts(draftCriteria)){notify({key:'noticeGeoConflict'},'error');return;}if(!hasTargetGeography(draftCriteria)){notify({key:'requireGeography'},'error');return;}if(!hasSelectedRole(draftCriteria)){notify({key:'requireRole'},'error');return;}if(!hasSelectedWorkMode(draftCriteria)){notify({key:'noticeWorkModeRequired'},'error');return;}if(!hasSelectedContractType(draftCriteria)){notify({key:'noticeContractRequired'},'error');return;}const generation=sessionGenerationRef.current;setSaving(true);try{const result=await commandApi('/me/preferences',auth.token,{method:'PUT',body:JSON.stringify(preferencePatchFromCriteria(draftCriteria))});if(generation!==sessionGenerationRef.current)return;setSavedCriteria(draftCriteria);setCanonicalConfig(result?.preferences||canonicalConfig);const nextFilters={...filtersRef.current,freshness:filtersRef.current.freshness??draftCriteria.freshness};filtersRef.current=nextFilters;setFilters(nextFilters);await loadJobsPage(auth.token,draftCriteria,nextFilters,{generation});if(generation!==sessionGenerationRef.current)return;notify({key:'noticePreferencesSaved'},'success');}catch(error){if(generation===sessionGenerationRef.current)notify({key:'noticePreferencesFailed',detail:error.message},'error');}finally{if(generation===sessionGenerationRef.current)setSaving(false);}},[auth.token,saving,draftCriteria,notify,loadJobsPage,canonicalConfig]);

  const loadMoreJobs=useCallback(async()=>{
    if(!auth.token||!listingScopeMatches||!jobPage.nextCursor||jobPage.loading||jobPage.loadingMore||pageNavigationPendingRef.current)return;
    const generation=sessionGenerationRef.current;
    pageNavigationPendingRef.current=true;
    try{
      const transition=await navigateJobPage({
        direction:'next',page:pageNumber,history:pageCursorHistory.current,nextCursor:jobPage.nextCursor,
        load:cursor=>loadJobsPage(auth.token,savedCriteria,filtersRef.current,{cursor,append:true,generation}),
      });
      if(generation!==sessionGenerationRef.current)return;
      if(transition.outcome==='restarted'){notify({key:'noticeCursorRestarted'},'info');return;}
      if(transition.outcome!=='loaded')return;
      pageCursorHistory.current=transition.history;
      setPageNumber(transition.page);
      document.querySelector('[data-testid="job-table"]')?.scrollIntoView({block:'start',behavior:'auto'});
    }catch(error){if(generation===sessionGenerationRef.current)notify({key:'noticeNextFailed',detail:error.message},'error');}
    finally{if(generation===sessionGenerationRef.current)pageNavigationPendingRef.current=false;}
  },[auth.token,listingScopeMatches,jobPage.nextCursor,jobPage.loading,jobPage.loadingMore,pageNumber,savedCriteria,loadJobsPage,notify]);
  const previousJobsPage=useCallback(async()=>{
    if(!auth.token||!listingScopeMatches||pageNumber<=1||jobPage.loading||jobPage.loadingMore||pageNavigationPendingRef.current)return;
    const generation=sessionGenerationRef.current;
    pageNavigationPendingRef.current=true;
    try{
      const transition=await navigateJobPage({
        direction:'previous',page:pageNumber,history:pageCursorHistory.current,
        load:cursor=>loadJobsPage(auth.token,savedCriteria,filtersRef.current,{cursor,append:true,generation}),
      });
      if(generation!==sessionGenerationRef.current)return;
      if(transition.outcome==='restarted'){notify({key:'noticeCursorRestarted'},'info');return;}
      if(transition.outcome!=='loaded')return;
      pageCursorHistory.current=transition.history;
      setPageNumber(transition.page);
      document.querySelector('[data-testid="job-table"]')?.scrollIntoView({block:'start',behavior:'auto'});
    }catch(error){if(generation===sessionGenerationRef.current)notify({key:'noticePreviousFailed',detail:error.message},'error');}
    finally{if(generation===sessionGenerationRef.current)pageNavigationPendingRef.current=false;}
  },[auth.token,listingScopeMatches,jobPage.loading,jobPage.loadingMore,pageNumber,savedCriteria,loadJobsPage,notify]);
  const loadZappingPage=useCallback(async cursor=>{const generation=sessionGenerationRef.current;const payload=validateJobsPage(await fetchJson(buildJobsPath({filters:filtersRef.current,view:'jobs',kpiFilter:activeKpiRef.current,cursor,limit:20,prefetch:0}),auth.token));if(generation!==sessionGenerationRef.current)throw Error('Session changed');return {rows:payload.jobs.map(normalizeJob),nextCursor:payload.next_cursor||null,provisional:payload.order_status==='PROVISIONAL'};},[auth.token,listingScope]);
  const changeView=useCallback(next=>{setDetailJob(null);if(!displayOwnerRef.current&&next!==activeViewRef.current){setFilters(current=>({...current,minFit:'',quick:'all',seenOnly:false,...(next==='jobs'?{triageOnly:true}:{})}));setKpiFilter('all');}setView(next);},[]);
  const openDetails=useCallback(job=>{detailScrollRef.current=window.scrollY;setDetailJob(job);},[]);
  const closeDetails=useCallback(()=>{setDetailJob(null);requestAnimationFrame(()=>window.scrollTo({top:detailScrollRef.current,behavior:'auto'}));},[]);

  if(auth.status!=='authenticated')return<><SignedOutScreen clientId={clientId} loginHint={loginHint} allowAutoRestore={allowAutoRestore} authError={auth.error} authStatus={auth.status} onCredential={handleCredential} environment={environment} emailEnabled={emailEnabled}/><Toast toast={toast}/></>;
  const onboarding=!profileConfigured&&['jobs','analysis','archived'].includes(view);
  const countMatches=resultTotal?.scope===pageRequestKey({filters,view,kpiFilter})&&resultTotal?.basis===jobPage.countBasis&&resultTotal?.anchor===jobPage.generatedAt;
  const exactTotal=jobPage.scope===pageRequestKey({filters,view,kpiFilter})?jobPage.totals?.all:null;
  const totalPages=Number.isSafeInteger(exactTotal)?Math.max(1,Math.ceil(exactTotal/jobPageSize(filters.pageSize))):countMatches?Math.max(1,Math.ceil(resultTotal.total/jobPageSize(filters.pageSize))):null;
  return<div className="jscc-version-b min-h-screen bg-slate-50"><ApplicationHeader email={auth.email} freshness={freshness} view={view} onView={changeView} counts={counts} role={auth.role} onLogout={logout} onDeleteAccount={()=>{setDeleteAccountConfirmation('');setDeleteAccountOpen(true);}} environment={environment}/><div className="md:flex"><Sidebar view={view} onView={changeView} counts={counts} runStatus={runStatus} role={auth.role} filters={filters} setFilters={setFilters} defaultFreshness={savedCriteria.freshness} onResetKpi={()=>setKpiFilter('all')}/><main className="min-w-0 flex-1 pb-[calc(5rem+env(safe-area-inset-bottom))] md:pb-0"><div className="mx-auto w-full max-w-[1400px] space-y-3 px-3 py-3 sm:space-y-5 sm:px-6 lg:px-8 lg:py-6"><div className="rb-page-heading"><Header view={view} running={running} onRun={runSearch} refreshDisabled={!profileConfigured||runStatus?.status==='maintenance'} metrics={metrics}/>{dataState.status==='ready'&&!onboarding&&view==='jobs'&&<KPIGrid metrics={metrics} selected={kpiFilter} onSelect={setKpiFilter}/>}
    {dataState.status==='ready'&&!onboarding&&view==='jobs'&&ownerScope&&environmentBadge(environment)==='DEV'&&<button type="button" className="min-h-11 rounded-xl border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-700" onClick={()=>setQualityOwner(ownerScope)}>{t('dataQualityReview')}</button>}
    {ownerScope&&qualityOwner===ownerScope&&environmentBadge(environment)==='DEV'&&<DataQualityReview key={ownerScope} loadPage={loadQualityPage} onClose={closeQualityReview}/>}</div>{view!=='admin'&&(runStatus?.status==='maintenance'||runStatus?.status==='unavailable'||(auth.role==='ADMIN'&&isActiveRunStatus(runStatus?.status)))&&<RunProgressPanel status={runStatus}/>} {dataState.status==='loading'&&<LoadingPanel/>}{dataState.status==='error'&&<ErrorPanel error={dataState.error} onRetry={retryData}/>} {displaySaveStatus==='error'&&<div role="alert" className="rounded-xl border border-red-300 bg-white p-3 text-sm text-red-800">{t('noticePreferencesFailed')} <button type="button" className="underline" onClick={()=>void displayWriterRef.current?.flush()}>{t('retry')}</button></div>} {dataState.status==='ready'&&<>{onboarding&&<OnboardingPanel onStart={()=>changeView('criteria')}/>} {!onboarding&&['jobs','analysis','archived'].includes(view)&&<Filters filters={filters} setFilters={setFilters} defaultFreshness={savedCriteria.freshness} previewCount={previewFilterCount} toolbar={{view,page:listingScopeMatches?pageNumber:1,totalPages,hasMore:listingScopeMatches&&Boolean(jobPage.nextCursor)&&(totalPages==null||pageNumber<totalPages),busy:jobPage.loading||jobPage.loadingMore||!listingScopeMatches,previous:previousJobsPage,next:loadMoreJobs,onLayout:layout=>setFilters(current=>({...current,triageOnly:layout==='triage'})),onSort:sort=>{pageRequestSerialRef.current++;setFilters(current=>({...current,sort}));},onSize:value=>{pageRequestSerialRef.current++;pageCursorHistory.current=[null];setPageNumber(1);setResultTotal(null);setJobPage(current=>({...current,nextCursor:null,loading:true}));setFilters(current=>({...current,pageSize:jobPageSize(value)}));}}} onResetKpi={()=>setKpiFilter('all')} onRun={view==='jobs'&&filters.triageOnly?runSearch:null} running={running} refreshDisabled={!profileConfigured||runStatus?.status==='maintenance'}/>} {view==='applications'&&<ApplicationsPage key={ownerScope} rows={applications} readStatuses={readApplicationStatuses} onUpdate={updateApplication} onDetails={openDetails}/>} {!onboarding&&view==='analysis'&&<div className="rb-quick-tabs">{[['all',null,t('all')],['fit',String(threshold),'FIT ≥ '+threshold],['remote',null,t('remote')]].map(([key,minFit,label])=>{const active=key==='fit'?String(filters.minFit)===String(threshold):key==='remote'?filters.workModes.length===1&&filters.workModes[0]==='Remote':!filters.minFit&&filters.workModes.length===ALL_WORK_MODES.length;return <button key={key} type="button" aria-pressed={active} onClick={()=>setFilters(current=>({...current,minFit:minFit||'',workModes:key==='remote'?['Remote']:[...ALL_WORK_MODES]}))}>{label}</button>})}</div>} {!onboarding&&view==='jobs'&&ownerScope&&environmentBadge(environment)==='DEV'&&<PrivateFeed key={ownerScope} token={auth.token} request={commandApi}/>} {(!onboarding&&['jobs','analysis','archived'].includes(view))&&<JobTable rows={filteredRows} view={view} seenOnly={filters.seenOnly} onSeenOnly={seenOnly=>setFilters(current=>({...current,seenOnly}))} zapping={{seedCursor:jobPage.nextCursor,seedTotal:Number.isSafeInteger(exactTotal)?exactTotal:countMatches?resultTotal.total:null,onShortlist:()=>changeView('analysis'),onSeen:()=>{changeView('jobs');setFilters(current=>({...current,triageOnly:false,seenOnly:true}));},loadPage:loadZappingPage,enqueue:outbox.enqueue,syncPending:outbox.pending,syncError:outbox.error,outboxReady:outbox.ready,pendingItems:outbox.items}} layout={filters.triageOnly?'triage':'list'} onLayout={layout=>setFilters(current=>({...current,triageOnly:layout==='triage'}))} scopeKey={listingScope} threshold={threshold} onDetails={openDetails} onArchive={archiveJob} onRestore={restoreJob} onToggleAnalysis={toggleAnalysis} onConfirmApplied={setConfirmAppliedJob} onBatch={batchShortlist} onApply={applyJob} hasMore={view!=='applications'&&listingScopeMatches&&Boolean(jobPage.nextCursor)&&(totalPages==null||pageNumber<totalPages)} loadingMore={jobPage.loadingMore} loading={jobPage.loading} scopePending={view!=='applications'&&!listingScopeMatches} paginate={view!=='applications'} page={listingScopeMatches?pageNumber:1} onNext={loadMoreJobs} onPrevious={previousJobsPage} pageSize={jobPageSize(filters.pageSize)} onPageSize={value=>{pageRequestSerialRef.current++;pageCursorHistory.current=[null];setPageNumber(1);setResultTotal(null);setJobPage(current=>({...current,nextCursor:null,loading:true}));setFilters(current=>({...current,pageSize:jobPageSize(value)}));}} totalPages={totalPages} sort={filters.sort} orderStatus={listingScopeMatches?jobPage.orderStatus:null} pending={listingScopeMatches?jobPage.pending:null} onSort={sort=>{pageRequestSerialRef.current++;setFilters(current=>({...current,sort}));}}/>} {view==='criteria'&&<CriteriaPage draft={draftCriteria} setDraft={setDraftCriteria} saved={savedCriteria} onSave={saveCriteria} onReset={()=>setDraftCriteria(savedCriteria)} saving={saving}/>} {view==='admin'&&auth.role==='ADMIN'&&<AdminShell statusPanels={<>{auth.role==='ADMIN'&&view==='admin'&&<PromotionStatusPanel status={promotionStatus}/>}<RunProgressPanel status={runStatus}/></>} currentEmail={auth.email} sources={sources} setSources={setSources} sourceCategories={sourceCategories} setSourceCategories={setSourceCategories} runStatus={runStatus} runHistory={runHistory} running={running} onRun={runSearch} notify={notify} token={auth.token} environment={environment} onPurged={async()=>{setDetailJob(null);setArchivedKeys([]);await loadData(auth.token,auth.role);}}/>}</>}</div></main></div><BottomNav view={view} onView={changeView} counts={counts} role={auth.role} onLogout={logout} email={auth.email} freshness={freshness} syncPending={outbox.pending} syncError={outbox.error} onDeleteAccount={()=>{setDeleteAccountConfirmation('');setDeleteAccountOpen(true);}}/><DetailDrawer job={detailJob} zapping={view==='jobs'&&filters.triageOnly===true} threshold={threshold} onClose={closeDetails} onApply={applyJob} onArchive={archiveJob} onRestore={restoreJob} onToggleAnalysis={toggleAnalysis} onConfirmApplied={setConfirmAppliedJob}/>{confirmAppliedJob&&<ActionDialog title={t('confirmApplicationTitle')} description={'Inregistram aplicarea la '+confirmAppliedJob.company+' pentru '+confirmAppliedJob.title+'. Simplul click pe linkul extern nu reprezinta aplicare.'} onCancel={()=>setConfirmAppliedJob(null)} onConfirm={confirmApplication} confirmLabel="Da, am aplicat"/>}{deleteAccountOpen&&<ActionDialog title={t('adminDeletePermanent')} description={t('deleteAccountWarning')} fields={[{name:'confirmation',label:'Scrie STERGE pentru confirmare',autoFocus:true}]} values={{confirmation:deleteAccountConfirmation}} onChange={(name,value)=>{if(name==='confirmation')setDeleteAccountConfirmation(value);}} confirmLabel={t('adminDeleteConfirm')} danger busy={deletingAccount} confirmDisabled={deleteAccountConfirmation!=='STERGE'} onCancel={()=>{setDeleteAccountOpen(false);setDeleteAccountConfirmation('');}} onConfirm={deleteCurrentAccount}/>}<Toast toast={toast}/></div>;
}

export {ApplicationHeader,Header,KPIGrid,Filters,Sidebar,JobTable,BottomNav};
// Production index supplies #root. Isolated component fixtures use a separate mount.
if(document.getElementById('root'))createRoot(document.getElementById('root')).render(<React.StrictMode><LanguageProvider><App/></LanguageProvider></React.StrictMode>);