import React,{useEffect,useRef,useState} from 'react';
import {useText} from './ui-language-context.jsx';
import {APPLICATION_STAGES,applicationClosed,applicationStageIndex,applicationStatusKey,applicationOptions} from './application-lifecycle.mjs';
function dateOnly(v){return typeof v==='string'&&/^\d{4}-\d{2}-\d{2}/.test(v)?v.slice(0,10):'';}
export default function ApplicationsPage({rows,readStatuses,onUpdate,onDetails}){
 const t=useText(),[closed,setClosed]=useState(false),[values,setValues]=useState([]),[statusError,setStatusError]=useState(false),[editing,setEditing]=useState(null),[draft,setDraft]=useState({}),[busy,setBusy]=useState(false),[error,setError]=useState(false);
 const dialog=useRef(null),trigger=useRef(null),inFlight=useRef(false);
 useEffect(()=>{const controller=new AbortController();let alive=true;readStatuses(controller.signal).then(result=>{if(alive){setValues(result.values||[]);setStatusError(false);}}).catch(()=>{if(alive)setStatusError(true);});return()=>{alive=false;controller.abort();};},[readStatuses]);
 useEffect(()=>{if(!editing)return;dialog.current?.querySelector('select,textarea,input')?.focus();return()=>trigger.current?.focus?.();},[editing]);
 const label=(status,fallback)=>{const key=applicationStatusKey(status);return key?t(key):fallback||values.find(x=>x.code===status)?.label||t('unknown');};
 const open=(job,mode,event)=>{trigger.current=event.currentTarget;setError(false);setDraft({status:job.status,next_status_check:dateOnly(job.nextStatusCheck),notes:job.notes||''});setEditing({job,mode});};
 const save=async()=>{if(inFlight.current||!editing)return;inFlight.current=true;setBusy(true);setError(false);try{const patch=editing.mode==='notes'?{notes:draft.notes}:{status:draft.status,next_status_check:draft.next_status_check||null};if(await onUpdate(editing.job,patch))setEditing(null);else setError(true);}catch{setError(true);}finally{inFlight.current=false;setBusy(false);}};
 const visible=rows.filter(row=>applicationClosed(row.status)===closed);
 return <section className="rb-applications" aria-label={t('applications')}><div className="rb-quick-tabs">{[false,true].map(value=><button key={String(value)} type="button" aria-pressed={closed===value} onClick={()=>setClosed(value)}>{t(value?'rbClosed':'rbActive')}</button>)}</div>
 {statusError&&<p role="status">{t('rbStatusesUnavailable')}</p>}
 {visible.length===0&&<p className="rb-empty">{t('noResults')}</p>}
 <div className="rb-app-grid">{visible.map(job=>{const step=applicationStageIndex(job.status);return <article className="rb-app-card" key={job.id}><button className="rb-app-title" type="button" onClick={()=>onDetails(job)}>{job.title}</button><p className="rb-meta">{job.company} · {job.location}</p>
 <ol className="rb-stages">{APPLICATION_STAGES.map((stage,index)=><li key={stage} aria-current={index===step?'step':undefined} data-done={step>=index}><span className="rb-stage-dot">{step>index?'✓':index+1}</span><span>{label(stage)}</span></li>)}</ol>
 {closed||step<0?<p className="rb-status-label">{label(job.status)}</p>:null}
 <p className="rb-next-step">{t('rbNextStep')}: {dateOnly(job.nextStatusCheck)?dateOnly(job.nextStatusCheck).split('-').reverse().join('.'):t('unspecified')}</p>
 <div className="rb-row-actions"><button type="button" onClick={e=>open(job,'notes',e)}>{t('rbNotes')}</button><button type="button" disabled={statusError||!values.length} onClick={e=>open(job,'stage',e)}>{t('rbChangeStage')}</button></div></article>})}</div>
 {editing&&<div className="rb-dialog-backdrop" onClick={()=>{if(!busy)setEditing(null);}}><section role="dialog" aria-modal="true" aria-label={t(editing.mode==='notes'?'rbNotes':'rbChangeStage')} className="rb-edit-dialog" ref={dialog} onClick={e=>e.stopPropagation()} onKeyDown={e=>{if(e.key==='Escape'&&!busy)setEditing(null);if(e.key==='Tab'){const nodes=[...e.currentTarget.querySelectorAll('button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled)')];if(e.shiftKey&&document.activeElement===nodes[0]){e.preventDefault();nodes.at(-1)?.focus();}else if(!e.shiftKey&&document.activeElement===nodes.at(-1)){e.preventDefault();nodes[0]?.focus();}}}}>
 <h2>{t(editing.mode==='notes'?'rbNotes':'rbChangeStage')}</h2>{editing.mode==='notes'?<label>{t('rbNotes')}<textarea maxLength={4000} rows={6} value={draft.notes} onChange={e=>setDraft(d=>({...d,notes:e.target.value}))}/></label>:<><label>{t('rbChangeStage')}<select value={draft.status} onChange={e=>setDraft(d=>({...d,status:e.target.value}))}>{applicationOptions(values,editing.job.status).map(item=><option key={item.code} value={item.code}>{label(item.code,item.label)}</option>)}</select></label><label>{t('rbNextStep')}<input type="date" value={draft.next_status_check} onChange={e=>setDraft(d=>({...d,next_status_check:e.target.value}))}/></label></>}
 {error&&<p role="alert">{t('rbUpdateFailed')}</p>}<div className="rb-row-actions"><button type="button" disabled={busy} onClick={()=>setEditing(null)}>{t('cancel')}</button><button type="button" disabled={busy} onClick={save}>{t('zSave')}</button></div></section></div>}
 </section>;
}
