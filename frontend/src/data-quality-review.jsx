import React, {useEffect,useRef,useState} from 'react';
import {useText} from './ui-language-context.jsx';
import {buildDataQualityPath,validateJobsPage} from './job-page-model.mjs';

export default function DataQualityReview({loadPage,onClose}){
 const t=useText(),panel=useRef(null),closeRef=useRef(null);
 const [history,setHistory]=useState([null]),[attempt,setAttempt]=useState(0);
 const [state,setState]=useState({loading:true,data:null,error:false});
 const cursor=history.at(-1),page=history.length;
 useEffect(()=>{
  const previous=document.activeElement;
  closeRef.current?.focus();
  const keydown=e=>{
   if(e.key==='Escape'){e.preventDefault();onClose();}
   if(e.key==='Tab'&&panel.current){
    const focusable=[...panel.current.querySelectorAll('button:not(:disabled),a[href]')];
    if(!focusable.length)return;
    if(e.shiftKey&&document.activeElement===focusable[0]){e.preventDefault();focusable.at(-1)?.focus();}
    else if(!e.shiftKey&&document.activeElement===focusable.at(-1)){e.preventDefault();focusable[0]?.focus();}
   }
  };
  document.addEventListener('keydown',keydown);
  return()=>{document.removeEventListener('keydown',keydown);if(previous?.isConnected)previous.focus();};
 },[onClose]);
 useEffect(()=>{
  const controller=new AbortController();let alive=true;
  setState({loading:true,data:null,error:false});
  loadPage(buildDataQualityPath(cursor),controller.signal).then(validateJobsPage).then(data=>{
   if(alive)setState({loading:false,data,error:false});
  }).catch(()=>{if(alive&&!controller.signal.aborted)setState({loading:false,data:null,error:true});});
  return()=>{alive=false;controller.abort();};
 },[cursor,attempt,loadPage]);
 const data=state.data;
 const next=data?.next_cursor||null;
 const exact=data?.count_status==='EXACT'&&Number.isSafeInteger(data?.totals?.all)?data.totals.all:null;
 const restart=()=>{setHistory([null]);setAttempt(value=>value+1);};
 return <>
  <button type="button" aria-label={t('close')} className="fixed inset-0 z-[80] bg-slate-950/30" onClick={onClose}/>
  <section ref={panel} role="dialog" aria-modal="true" aria-labelledby="data-quality-title" data-testid="data-quality-review"
    className="safe-top safe-bottom fixed inset-0 z-[90] overflow-y-auto bg-white p-4 shadow-2xl md:left-1/2 md:top-1/2 md:inset-auto md:max-h-[85vh] md:w-[calc(100%-2rem)] md:max-w-2xl md:-translate-x-1/2 md:-translate-y-1/2 md:rounded-2xl md:border md:border-slate-200 md:p-5">
   <div className="flex items-start justify-between gap-3"><h2 id="data-quality-title" className="font-display text-lg font-bold text-slate-900">{t('dataQualityReview')}</h2><button ref={closeRef} type="button" onClick={onClose} className="min-h-11 rounded-xl border px-3 text-sm">{t('close')}</button></div>
   <p className="mt-2 text-sm text-slate-600">{t('dataQualityNote')}</p>
   <div className="mt-3 flex items-center justify-between gap-2 text-sm text-slate-600">
    <span aria-live="polite">{state.loading?t('loadingJobs'):state.error?t('loadDataFailed'):exact===null?t('dataQualityTotalPending'):exact+' '+t('results')}</span>
    <button type="button" disabled={state.loading} onClick={restart} className="min-h-11 rounded-xl border px-3 text-xs disabled:opacity-50">{t('dataQualityRestart')}</button>
   </div>
   {state.error&&<p role="alert" className="mt-2 text-sm text-red-700">{t('loadDataFailed')}</p>}
   {!state.loading&&!state.error&&data?.jobs.length===0&&<p className="p-4 text-sm text-slate-600">{t('noResults')}</p>}
   <div className="mt-3 divide-y divide-slate-100">{data?.jobs.map(job=><article key={job.id} className="space-y-1 py-3">
    <h3 className="text-sm font-semibold text-slate-900">{job.title}</h3>
    <p className="text-xs text-slate-600">{job.company} · {job.location}</p>
    <p className="text-xs text-slate-600">{t('dataQualitySource')}: {job.source}</p>
    <p className="font-mono text-xs text-amber-800">{job.eligibility_reason||'GEOGRAPHY_UNKNOWN'} · {job.remote_scope||'unknown'}</p>
    {typeof job.url==='string'&&/^https?:\/\//i.test(job.url)&&<a href={job.url} target="_blank" rel="noopener noreferrer" className="inline-block py-1 text-xs text-blue-700 underline">{t('dataQualitySource')} ↗</a>}
   </article>)}</div>
   <nav aria-label={t('pageNavigation')} className="mt-4 flex items-center justify-between gap-2 border-t pt-3 text-sm">
    <button type="button" disabled={state.loading||page===1} onClick={()=>{setState({loading:true,data:null,error:false});setHistory(values=>values.slice(0,-1));}} className="min-h-11 rounded-xl border px-3 disabled:opacity-50">{t('previous')}</button>
    <span>{page}</span>
    <button type="button" disabled={state.loading||!next||history.includes(next)} onClick={()=>{setState({loading:true,data:null,error:false});setHistory(values=>[...values,next]);}} className="min-h-11 rounded-xl border px-3 disabled:opacity-50">{t('next')}</button>
   </nav>
  </section>
 </>;
}
