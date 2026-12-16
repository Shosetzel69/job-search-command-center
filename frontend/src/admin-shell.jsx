import React, { useEffect, useMemo, useRef, useState } from 'react';
import portalInventory from '../../data/dq01-wp6-candidates.json';
import { portalDirectoryRows } from './portal-directory.mjs';
import {useText,LanguageContext} from './ui-language-context.jsx';
import {runStatusKey,sourcePage,sourceCategoryLabel,roleFamilyLabel} from './ui-language.mjs';
import { sourceCollectionMethod } from '../../shared/source-connectors.mjs';
import NomenclaturesAdmin from './nomenclatures-admin.jsx';
import ActionDialog from './action-dialog.jsx';
import { createSingleFireGuard } from './action-dialog-guard.mjs';
import { outcomeLabel, exclusionLabel, exclusionGroupRows, failureGroupRows, runSummaryLabel, sourceAccountingLabel, sourceResultDetail, sourceResultRows, sortSourceResultRows, sourceSummaryRows } from './admin-log-model.mjs';
import {
  ADMIN_SECTIONS,
  SOURCE_SECTIONS,
  adminSourceSummary,
  approvalSourceRows,
  categoryDuplicate,
  sortCategories,
  sortSources,
  sourceQuickFilterRows,
  sourceApprovalLabel,
  sourceGovernanceActions,
  sourcePolicyExcluded,
  sourceValidationLabel,
} from './admin-model.mjs';

const cx = (...values) => values.filter(Boolean).join(' ');

async function api(path, token, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (options.body && !headers['Content-Type']) headers['Content-Type'] = 'application/json';
  const response = await fetch(path, { ...options, headers, cache:'no-store' });
  let payload = null;
  try { payload = await response.json(); } catch { payload = null; }
  if (!response.ok) {
    const error = new Error(payload?.error || `HTTP ${response.status}`);
    error.status = response.status;
    throw error;
  }
  return payload;
}

function normalizeSource(source) {
  const method = source.collection_method || source.collectionMethod || sourceCollectionMethod(source.url) || null;
  const policyExcluded = sourcePolicyExcluded(source);
  return {
    id: source.id,
    category: source.category || 'Altele',
    name: source.name || 'Sursa',
    url: source.url || '#',
    active: policyExcluded ? false : source.active === true,
    collectionMethod: method,
    connectorAvailable: source.connector_available ?? source.connectorAvailable ?? Boolean(method),
    validationStatus: source.validation_status || source.validationStatus || (source.active ? 'validated' : 'pending'),
    approvalStatus: source.approval_status || source.approvalStatus || (source.active ? 'approved' : 'pending'),
    lastValidatedAt: source.last_validated_at || source.lastValidatedAt || null,
    validationReason: policyExcluded ? 'Exclus operational conform politicii curente.' : (source.validation_reason || source.validationReason || null),
    policyExcluded,
  };
}

function formatTime(value) {
  if (!value) return '—';
  try {
    return new Intl.DateTimeFormat('ro-RO', {
      day:'2-digit', month:'2-digit', year:'numeric', hour:'2-digit', minute:'2-digit', timeZone:'Europe/Bucharest',
    }).format(new Date(value));
  } catch { return value; }
}

function Pill({ children, tone='slate' }) {
  const tones = {
    slate:'bg-slate-100 text-slate-600',
    green:'bg-emerald-50 text-emerald-700',
    blue:'bg-blue-50 text-blue-700',
    amber:'bg-amber-50 text-amber-700',
    red:'bg-red-50 text-red-700',
  };
  return <span className={cx('rb-status-chip inline-flex rounded-full px-2 py-1 text-[11px] font-semibold', tones[tone])} data-tone={tone} title={typeof children==='string'?children:undefined}>{children}</span>;
}

function Panel({ title, note, children, className='' }) {
  return <section className={cx('rounded-2xl border border-slate-200 bg-white p-5 shadow-sm', className)}>
    <h2 className="font-display text-base font-bold text-slate-900">{title}</h2>
    {note && <p className="mt-1 text-sm text-slate-500">{note}</p>}
    <div className="mt-4">{children}</div>
  </section>;
}

function Tabs({ value, onChange, items }) {
  return <nav aria-label={useText()('rbAdminSections')} className="b-admin-tabs flex gap-2 overflow-x-auto rounded-2xl border border-slate-200 bg-white p-2 shadow-sm">
    {items.map(([key,label]) => <button key={key} aria-pressed={value===key} onClick={() => onChange(key)} className={cx(
      'shrink-0 whitespace-nowrap rounded-xl px-3 py-2 text-base font-semibold transition',
      value === key ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100',
    )}>{label}</button>)}
  </nav>;
}

function Overview({ sources, runStatus, onNavigate, token, environment }) {
  const t=useText();
  const [scheduler,setScheduler]=useState(null);
  const dev=String(environment||'').toLowerCase()==='dev';
  useEffect(()=>{
    let active=true;setScheduler(null);
    if(dev)api('/admin/scheduler',token).then(p=>{if(active)setScheduler(p.scheduler);}).catch(()=>{});
    return()=>{active=false;};
  },[token,dev]);
  const summary = adminSourceSummary(sources);
  const activeRun = ['queued','pending','running','in_progress'].includes(runStatus?.status);
  const cards = [
    [t('adminAutomation'),dev&&!scheduler?'—':scheduler?.activation_allowed&&scheduler?.enabled?'ON':'OFF',scheduler?.activation_allowed?`${t('adminNextRun')}: ${formatTime(scheduler.next_run_at)}`:t('adminSchedulerLater')],
    [t('adminCurrentRun'),activeRun ? t('promotionActive') : (runStatus?.status ? t(runStatusKey(runStatus.status)) : '—'),activeRun ? t('adminTrackingActive') : `${t('adminLast')}: ${formatTime(runStatus?.completed_at || runStatus?.started_at)}`],
    [t('adminActiveSources'),String(summary.active),`${sources.length} ${t('adminInRegistry')}`],
    [t('adminValidating'),String(summary.validating),`${summary.problems} ${t('adminWithIssues')}`],
  ];
  return <div className="space-y-5">
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{cards.map(([label,value,note]) => <div key={label} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"><div className="text-xs font-semibold uppercase tracking-wide text-slate-400">{label}</div><div className="mt-2 text-2xl font-bold text-slate-950">{value}</div><div className="mt-1 text-xs text-slate-500">{note}</div></div>)}</div>
  </div>;
}

function DevPurgePanel({token,running,notify,onPurged}) {
  const t=useText();
  const [open,setOpen]=useState(false),[confirmation,setConfirmation]=useState(''),[busy,setBusy]=useState(false);
  const guard=useRef(null);
  if(!guard.current)guard.current=createSingleFireGuard();
  async function purge(){
    if(running||confirmation!=='PURGE DEV'||!guard.current.tryStart())return;
    setBusy(true);
    try{
      const result=await api('/admin/db-purge',token,{method:'POST',body:JSON.stringify({confirmation})});
      if(result?.status!=='completed'||result.lock_released!==true)throw new Error('Resetarea nu a fost confirmata.');
      setOpen(false);setConfirmation('');
      notify({key:'adminPurgeDone'},'success');
      await onPurged?.();
    }catch(e){notify(e.message,'error');}
    finally{guard.current.finish();setBusy(false);}
  }
  return <Panel title="DB Purge — DEV" note={t('adminPurgeNote')}>
    <button type="button" disabled={running||busy} onClick={()=>{setConfirmation('');setOpen(true);}} className="min-h-11 rounded-xl bg-red-600 px-4 text-sm font-semibold text-white disabled:opacity-50">DB Purge</button>
    {open&&<ActionDialog title={t('adminPurgeTitle')} description={t('adminPurgeWarning')} fields={[{name:'confirmation',label:t('adminPurgeConfirm'),autoFocus:true}]} values={{confirmation}} onChange={(_,value)=>setConfirmation(value)} confirmLabel="DB Purge" danger busy={busy} confirmDisabled={confirmation!=='PURGE DEV'||running} onCancel={()=>setOpen(false)} onConfirm={purge}/>}
  </Panel>;
}

function SchedulerCalendar({token}) {
  const t=useText();
  const [snapshot,setSnapshot]=useState(null);
  const [enabled,setEnabled]=useState(false);
  const [days,setDays]=useState([]);
  const [times,setTimes]=useState([]);
  const [mode,setMode]=useState('fixed');
  const [intervalHours,setIntervalHours]=useState(1);
  const [startTime,setStartTime]=useState('08:00');
  const [endTime,setEndTime]=useState('22:00');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState(false);
  const [saved,setSaved]=useState(false);
  const apply=s=>{
    const calendar=s.calendar;
    setSnapshot(s);setEnabled(s.enabled===true);setDays(calendar?.days||[]);setTimes(calendar?.times||[calendar?.start_time||'08:00']);
    setMode(calendar?.mode==='interval'?'interval':'fixed');
    setIntervalHours(calendar?.interval_hours??1);
    setStartTime(calendar?.start_time??'08:00');setEndTime(calendar?.end_time??'22:00');
  };
  useEffect(()=>{
    let active=true;
    setSnapshot(null);setError(false);setSaved(false);
    api('/admin/scheduler',token).then(p=>{if(active)apply(p.scheduler);})
      .catch(()=>{if(active)setError(true);});
    return()=>{active=false;};
  },[token]);
  const intervalOptions=[1,2,3,4,6,8,12,24];
  const isTime=value=>/^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(value);
  const valid=days.length>0&&(mode==='interval'
    ? intervalOptions.includes(intervalHours)&&isTime(startTime)&&isTime(endTime)&&startTime<=endTime
    : times.length>0&&times.length<=24&&new Set(times).size===times.length&&times.every(isTime));
  const guard=useRef(false);
  const save=async()=>{
    if(!valid||!snapshot||guard.current)return;
    guard.current=true;setBusy(true);setError(false);setSaved(false);
    try {
      const calendar=mode==='interval'
        ? {mode:'interval',days,interval_hours:intervalHours,start_time:startTime,end_time:endTime}
        : {days,times};
      const result=await api('/admin/scheduler',token,{method:'PUT',body:JSON.stringify({enabled,timezone:'Europe/Bucharest',calendar})});
      apply(result.scheduler);setSaved(true);
    } catch {setError(true);}
    finally{guard.current=false;setBusy(false);}
  };
  const dayLabel=i=>t(['schedulerMon','schedulerTue','schedulerWed','schedulerThu','schedulerFri','schedulerSat','schedulerSun'][i]);
  const edit=fn=>{setSaved(false);fn();};
  const control='min-h-11 rounded-xl border border-slate-200 px-3 text-sm disabled:opacity-50';
  return <Panel className="rb-scheduler-calendar min-w-0" title={<span className="flex flex-wrap items-center justify-between gap-2"><span>{t('adminAutomation')}</span><span className="rounded-lg border border-slate-200 px-2 py-1 text-xs font-semibold text-slate-600">{t('adminStatus')}: {snapshot?.enabled===true?(snapshot.activation_allowed?'ON':t('schedulerUnexpectedEnabled')):'OFF'}</span></span>} note={<>{t(snapshot?.activation_allowed?'schedulerActiveNote':'schedulerDisabledNote')}<span className="block">Europe/Bucharest</span></>}>
    <div className="space-y-3 text-sm text-slate-600">
      {snapshot&&<>
        {snapshot.schedule_expression&&!snapshot.calendar&&<p role="alert">{t('schedulerLegacyNote')}</p>}
        <label className="flex min-h-11 items-center gap-2"><input type="checkbox" checked={enabled} disabled={busy||(!snapshot.activation_allowed&&!enabled)} onChange={e=>edit(()=>setEnabled(e.target.checked))}/>{t('schedulerEnable')}</label>
        <fieldset disabled={busy} className="min-w-0 space-y-1"><legend>{t('schedulerDays')}</legend>
          <div className="flex flex-wrap gap-1">{Array.from({length:7},(_,i)=><label key={i} className="relative min-w-0 cursor-pointer">
            <input className="peer absolute inset-0 z-10 m-0 h-full w-full cursor-pointer opacity-0" type="checkbox" checked={days.includes(i+1)} onChange={()=>edit(()=>setDays(old=>old.includes(i+1)?old.filter(d=>d!==i+1):[...old,i+1]))}/>
            <span className="flex min-h-11 items-center justify-center rounded-lg border border-slate-200 px-3 text-xs font-semibold peer-checked:border-sky-400 peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-sky-400 peer-disabled:opacity-50">{dayLabel(i)}</span>
          </label>)}</div>
        </fieldset>
        <fieldset disabled={busy} className="min-w-0 space-y-1">
          <legend>{t('schedulerMode')}</legend>
          <div className="grid grid-cols-2 gap-1 rounded-xl bg-slate-50 p-1">
            {[['fixed','schedulerFixed'],['interval','schedulerInterval']].map(([value,label])=><label key={value} className="relative min-w-0 cursor-pointer"><input className="peer absolute inset-0 z-10 m-0 h-full w-full cursor-pointer opacity-0" type="radio" name="scheduler-mode" checked={mode===value} onChange={()=>edit(()=>{if(value==='fixed'&&!times.length)setTimes([startTime]);setMode(value);})}/><span className="flex min-h-11 items-center justify-center rounded-lg px-2 text-center text-xs font-semibold peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-sky-400 peer-disabled:opacity-50">{t(label)}</span></label>)}
          </div>
        </fieldset>
        {mode==='fixed'?<fieldset disabled={busy} className="min-w-0 space-y-1"><legend>{t('schedulerTimes')}</legend>
          <div className="flex flex-wrap items-center gap-2">
            {times.map((time,i)=><div className="flex max-w-full flex-wrap items-center gap-1" key={i}>
              <input type="time" aria-label={t('schedulerTime')+' '+(i+1)} className={control} value={time} onChange={e=>edit(()=>setTimes(old=>old.map((v,j)=>j===i?e.target.value:v)))}/>
              <button type="button" className={control} onClick={()=>edit(()=>setTimes(old=>old.filter((_,j)=>j!==i)))}>{t('schedulerRemoveTime')}</button>
            </div>)}
            <button type="button" disabled={busy||times.length>=24} className={control} onClick={()=>edit(()=>setTimes(old=>[...old,'']))}>{t('schedulerAddTime')}</button>
          </div>
        </fieldset>:<fieldset disabled={busy} className="min-w-0 space-y-1">
          <legend>{t('schedulerInterval')}</legend>
          <div className="flex flex-wrap gap-2">
            <label className="flex min-w-[7rem] flex-1 flex-col gap-1">{t('schedulerRunEvery')}
              <select className={control+' w-full min-w-0'} value={intervalHours} onChange={e=>edit(()=>setIntervalHours(Number(e.target.value)))}>
                {intervalOptions.map(hours=><option key={hours} value={hours}>{hours} h</option>)}
              </select>
            </label>
            <label className="flex min-w-[8rem] flex-1 flex-col gap-1">{t('schedulerStartTime')}<input type="time" className={control+' w-full min-w-0'} value={startTime} onChange={e=>edit(()=>setStartTime(e.target.value))}/></label>
            <label className="flex min-w-[8rem] flex-1 flex-col gap-1">{t('schedulerEndTime')}<input type="time" className={control+' w-full min-w-0'} value={endTime} onChange={e=>edit(()=>setEndTime(e.target.value))}/></label>
          </div>
          <p className="text-xs text-slate-500">{t('schedulerIntervalHint')}</p>
        </fieldset>}
        <dl className="grid grid-cols-2 gap-x-3 gap-y-2 rounded-xl bg-slate-50 p-3 text-xs">
          {[[t('schedulerPreview'),formatTime(snapshot.next_calendar_slot_at)],[t('adminNextRun'),formatTime(snapshot.next_run_at)],[t('adminLastRun'),formatTime(snapshot.last_triggered_at)],[t('schedulerLastSkipped'),formatTime(snapshot.last_skipped_at)]].map(([label,value])=><div key={label} className="min-w-0 break-words"><dt className="text-slate-500">{label}</dt><dd className="mt-1 font-semibold text-slate-900">{value}</dd></div>)}
        </dl>
      </>}
      {!snapshot&&!error&&<p role="status">{t('schedulerLoading')}</p>}
      {snapshot&&<div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-200 pt-2">
        {error&&<p className="mr-auto" role="alert">{t('schedulerError')}</p>}
        {saved&&<p className="mr-auto" role="status">{t('schedulerSaved')}</p>}
        <button type="button" disabled={busy||!valid} onClick={save} className="min-h-11 rounded-xl bg-blue-600 px-4 font-semibold text-white disabled:opacity-50">{t(busy?'saving':'save')}</button>
      </div>}
      {!snapshot&&error&&<p role="alert">{t('schedulerError')}</p>}
    </div>
  </Panel>;
}

function UpdateData({ runStatus, running, onRun, environment, token, notify, onPurged }) {
  const t=useText();
  const isDev=String(environment||'').toLowerCase()==='dev';
  const runButton=<button disabled={running} onClick={onRun} className="mt-2 h-10 rounded-xl bg-blue-600 px-4 text-sm font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50">{t(running?'adminRunning':'adminRunNow')}</button>;
  return <div className={cx('grid gap-5 lg:grid-cols-2',isDev&&'items-start')}>
    <Panel title={t('adminManualRun')} note={t('adminManualRunNote')}>
      <div className={cx('text-sm text-slate-600',isDev?'space-y-2':'space-y-3')}>
        <div><span className="text-slate-400">{t('adminStatus')}:</span> {runStatus?.status ? t(runStatusKey(runStatus.status)) : '—'}</div>
        <div><span className="text-slate-400">{t('adminLastRun')}:</span> {formatTime(runStatus?.completed_at || runStatus?.started_at)}</div>
        <div><span className="text-slate-400">{t('adminSourcesProcessed')}:</span> {runStatus?.sources_processed ?? 0}</div>
        {isDev?<div className="flex justify-end border-t border-slate-200 pt-2">{runButton}</div>:runButton}
      </div>
    </Panel>
    {String(environment||'').toLowerCase()==='dev' ? <SchedulerCalendar token={token}/> : <Panel title={t('adminAutomation')} note={t('adminSchedulerNote')}>
      <div className="grid grid-cols-2 gap-3 text-sm">
        <div className="rounded-xl bg-slate-50 p-3"><div className="text-xs text-slate-400">{t('adminAutomation')}</div><div className="mt-1 font-bold text-slate-800">OFF</div></div>
        <div className="rounded-xl bg-slate-50 p-3"><div className="text-xs text-slate-400">{t('adminNextRun')}</div><div className="mt-1 font-bold text-slate-800">—</div></div>
      </div>
      <p className="mt-3 text-xs text-slate-500">{t('adminChangesNote')}</p>
    </Panel>}
    {String(environment||'').toLowerCase()==='dev'&&<DevPurgePanel token={token} running={running} notify={notify} onPurged={onPurged}/>}
  </div>;
}

function SourceDialog({ source, categories, saving, onClose, onSave, onCreateCategory }) {
  const t=useText();
  const {language}=React.useContext(LanguageContext);
  const ordered = sortCategories(categories).filter(category => category.active || category.label === source?.category);
  const [form,setForm] = useState(() => ({
    name:source?.name || '',
    url:source?.url || '',
    category:source?.category || '',
  }));
  const [newCategory,setNewCategory] = useState('');
  const [creatingCategory,setCreatingCategory] = useState(false);
  const [submitted,setSubmitted] = useState(false);
  const [submitting,setSubmitting] = useState(false);
  const submitGuard = useRef(null);
  if (!submitGuard.current) submitGuard.current = createSingleFireGuard();
  const categoryMissing = !creatingCategory && !form.category;
  const newCategoryInvalid = creatingCategory && (!newCategory.trim() || categoryDuplicate(categories,newCategory));
  const locked = saving || submitting;

  const submit = async () => {
    setSubmitted(true);
    if (!form.name.trim() || !form.url.trim() || categoryMissing || newCategoryInvalid || !submitGuard.current.tryStart()) return;
    setSubmitting(true);
    try {
      let category = form.category;
      if (creatingCategory) {
        const label = newCategory.trim().replace(/\s+/g,' ');
        const created = await onCreateCategory(label);
        if (!created) return;
        category = created.label;
      }
      await onSave({ ...form, category });
    } finally {
      submitGuard.current.finish();
      setSubmitting(false);
    }
  };

  return <>
    <button type="button" aria-label={t('closeDialog')} className="fixed inset-0 z-50 bg-slate-950/30" onClick={onClose} disabled={locked}/>
    <section role="dialog" aria-modal="true" aria-labelledby="source-dialog-title" className="safe-top safe-bottom fixed inset-0 z-[70] overflow-y-auto bg-white p-4 shadow-2xl md:left-1/2 md:top-1/2 md:inset-auto md:w-[calc(100%-2rem)] md:max-w-lg md:-translate-x-1/2 md:-translate-y-1/2 md:rounded-2xl md:border md:border-slate-200 md:p-5">
      <div className="flex items-center justify-between"><h2 id="source-dialog-title" className="font-display text-lg font-bold text-slate-900">{t(source?'adminEditSource':'adminAddSource')}</h2><button type="button" onClick={onClose} disabled={locked} className="grid min-h-11 min-w-11 place-items-center rounded-lg text-slate-500 hover:bg-slate-100 disabled:opacity-50">×</button></div>
      <div className="mt-4 space-y-4">
        <label className="block text-sm text-slate-700">{t('adminName')}<input value={form.name} onChange={event => setForm(value => ({...value,name:event.target.value}))} className="mt-1.5 min-h-11 w-full rounded-xl border border-slate-200 px-3" disabled={locked}/></label>
        <label className="block text-sm text-slate-700">URL<input value={form.url} onChange={event => setForm(value => ({...value,url:event.target.value}))} className="mt-1.5 min-h-11 w-full rounded-xl border border-slate-200 px-3" disabled={locked}/></label>
        <label className="block text-sm text-slate-700">{t('adminCategory')}
          <select
            value={creatingCategory ? '__new__' : form.category}
            aria-invalid={submitted && categoryMissing ? 'true' : undefined}
            aria-describedby={submitted && categoryMissing ? 'source-category-error' : undefined}
            onChange={event => {
              if (event.target.value === '__new__') { setCreatingCategory(true); setForm(value => ({...value,category:''})); }
              else { setCreatingCategory(false); setForm(value => ({...value,category:event.target.value})); }
            }}
            className={cx('mt-1.5 min-h-11 w-full rounded-xl border bg-white px-3',submitted&&categoryMissing?'border-red-400':'border-slate-200')}
            disabled={locked}
          >
            <option value="">{t('adminSelectCategory')}</option>
            {ordered.map(category => <option key={category.id} value={category.label}>{sourceCategoryLabel(category.label,language)}</option>)}
            <option value="__new__">+ {t('adminNewCategory')}</option>
          </select>
        </label>
        {submitted && categoryMissing && <div id="source-category-error" role="alert" className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{t('adminCategoryRequired')}</div>}
        {creatingCategory && <label className="block text-sm text-slate-700">{t('adminNewCategory')}<input value={newCategory} onChange={event => setNewCategory(event.target.value)} className="mt-1.5 min-h-11 w-full rounded-xl border border-slate-200 px-3" disabled={locked}/>{newCategory && categoryDuplicate(categories,newCategory) && <span role="alert" className="mt-1 block text-xs text-red-600">{t('adminCategoryExists')}</span>}</label>}
        {!source && <div className="rounded-xl bg-blue-50 px-3 py-2 text-xs text-blue-700">{t('adminSourceLifecycle')}</div>}
      </div>
      <div className="mt-6 flex gap-2 md:justify-end"><button type="button" onClick={onClose} disabled={locked} className="min-h-11 flex-1 rounded-xl border border-slate-200 px-3 text-sm font-medium text-slate-600 disabled:opacity-50 md:flex-none">{t('cancel')}</button><button type="button" disabled={locked || !form.name.trim() || !form.url.trim() || newCategoryInvalid} onClick={submit} className="min-h-11 flex-1 rounded-xl bg-blue-600 px-4 text-sm font-semibold text-white disabled:opacity-50 md:flex-none">{t(locked?'saving':'save')}</button></div>
    </section>
  </>;
}

function Registry({ sources, categories, token, notify, setSources, setCategories, quickFilter='total' }) {
  const t=useText();
  const {language}=React.useContext(LanguageContext);
  const [page,setPage]=useState(1);
  const [query,setQuery] = useState('');
  const [editing,setEditing] = useState(null);
  const [open,setOpen] = useState(false);
  const [saving,setSaving] = useState(false);
  const [deleteTarget,setDeleteTarget] = useState(null);
  const rows = useMemo(() => sourceQuickFilterRows(sources,{filter:quickFilter,query}), [sources,quickFilter,query]);
  const visible=sourcePage(rows,page);
  useEffect(()=>setPage(1),[quickFilter,query]);
  const applyCatalog = payload => setSources((payload?.catalog?.sources || []).map(normalizeSource));
  const createCategory = async label => {
    try {
      const payload = await api('/source-categories', token, { method:'POST', body:JSON.stringify({ label }) });
      const categoriesNext = payload.catalog?.categories || [];
      setCategories(categoriesNext);
      notify({key:'adminCategoryCreated'},'success');
      return categoriesNext.find(category => category.label === label) || { label };
    } catch (error) {
      notify({key:'adminCategoryCreateFailed',detail:error.message},'error');
      return null;
    }
  };
  const save = async form => {
    setSaving(true);
    try {
      const payload = await api(editing ? `/sources/${encodeURIComponent(editing.id)}` : '/sources', token, { method:editing ? 'PUT' : 'POST', body:JSON.stringify(form) });
      applyCatalog(payload);
      notify({key:editing?'adminSourceUpdated':'adminSourceAdded'},'success');
      setOpen(false); setEditing(null);
    } catch (error) { notify({key:'adminSourceSaveFailed',detail:error.message},'error'); }
    finally { setSaving(false); }
  };
  const remove = async source => {
    try {
      const payload = await api(`/sources/${encodeURIComponent(source.id)}`, token, { method:'DELETE' });
      applyCatalog(payload); notify({key:'adminSourceRemoved'},'success');
    } catch (error) { notify({key:'adminSourceRemoveFailed',detail:error.message},'error'); }
    finally { setDeleteTarget(null); }
  };
  return <div className="space-y-4">
    <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:flex-row"><input value={query} onChange={event => setQuery(event.target.value)} placeholder={t('adminSearchSource')} className="h-10 flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm"/><button onClick={() => { setEditing(null); setOpen(true); }} className="h-10 rounded-xl bg-blue-600 px-4 text-sm font-semibold text-white">{t('adminAddSource')}</button></div>
    <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm"><div className="hidden grid-cols-[minmax(0,1fr)_170px_120px_120px_105px] gap-3 border-b border-slate-100 bg-slate-50 px-5 py-2 text-[11px] font-semibold uppercase tracking-wide text-slate-400 md:grid"><span>{t('adminSource')}</span><span>{t('adminCategory')}</span><span>{t('adminValidation')}</span><span>{t('adminApproval')}</span><span>{t('adminActions')}</span></div><div className="divide-y divide-slate-100">{visible.rows.map(source => <div key={source.id} className="grid gap-3 px-5 py-3 text-sm md:grid-cols-[minmax(0,1fr)_170px_120px_120px_105px] md:items-center"><div className="min-w-0"><a href={source.url} target="_blank" rel="noreferrer" className="truncate font-semibold text-slate-800 hover:text-blue-700">{source.name}</a><div className="mt-1 flex flex-wrap gap-2 text-xs text-slate-400"><span>{source.collectionMethod || t('adminNoMethod')}</span>{source.policyExcluded ? <Pill tone="red">{t('adminExcluded')}</Pill> : source.active ? <Pill tone="green">{t('adminActive')}</Pill> : <Pill>{t('adminInactive')}</Pill>}</div></div><div className="text-xs text-slate-600">{sourceCategoryLabel(source.category,language)}</div><div><Pill tone={source.validationStatus === 'validated' ? 'green' : source.validationStatus === 'requires_connector' ? 'amber' : source.validationStatus === 'rejected' ? 'red' : 'blue'}>{sourceValidationLabel(source.validationStatus,language)}</Pill></div><div><Pill tone={source.approvalStatus === 'approved' ? 'green' : source.approvalStatus === 'rejected' ? 'red' : 'slate'}>{sourceApprovalLabel(source.approvalStatus,language)}</Pill></div><div className="flex gap-2"><button onClick={() => { setEditing(source); setOpen(true); }} className="text-xs font-semibold text-slate-600 hover:text-slate-900">{t('adminEdit')}</button><button onClick={() => setDeleteTarget(source)} className="text-xs font-semibold text-red-600">{t('adminRemove')}</button></div></div>)}</div></div>
    {rows.length>0&&<nav aria-label={t('sourcePageLabel')} className="flex items-center justify-between gap-2 text-sm"><button type="button" className="min-h-11 rounded-xl border px-3" disabled={visible.page<=1} onClick={()=>setPage(visible.page-1)}>{t('previous')}</button><span>{visible.page}/{visible.total} · {rows.length} {t('results')}</span><button type="button" className="min-h-11 rounded-xl border px-3" disabled={visible.page>=visible.total} onClick={()=>setPage(visible.page+1)}>{t('next')}</button></nav>}
    {!rows.length && <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">{t('adminNoSources')}</div>}
    {open && <SourceDialog source={editing} categories={categories} saving={saving} onClose={() => { setOpen(false); setEditing(null); }} onSave={save} onCreateCategory={createCategory}/>}
    {deleteTarget && <ActionDialog title={t('adminRemoveSource')} description={`${t('adminRemoveSourcePrompt')} "${deleteTarget.name}"?`} confirmLabel={t('adminRemove')} danger onCancel={() => setDeleteTarget(null)} onConfirm={() => remove(deleteTarget)}/>}
  </div>;
}

function Approval({ sources, token, notify, setSources }) {
  const t=useText();
  const {language}=React.useContext(LanguageContext);
  const [mode,setMode] = useState('attention');
  const [query,setQuery] = useState('');
  const rows = useMemo(() => approvalSourceRows(sources,{mode,query}), [sources,mode,query]);
  const attentionCount = useMemo(() => approvalSourceRows(sources).length, [sources]);
  const [reasonDialog,setReasonDialog] = useState(null);
  const apply = payload => setSources((payload?.catalog?.sources || []).map(normalizeSource));
  const action = async (source, actionName, reason = null) => {
    try {
      const body = reason ? { action:actionName, reason } : { action:actionName };
      const payload = await api(`/sources/${encodeURIComponent(source.id)}/actions`, token, { method:'POST', body:JSON.stringify(body) });
      apply(payload); notify({key:'adminActionApplied',detail:actionName+'.'},'success');
    } catch (error) { notify({key:'adminActionFailed',detail:error.message},'error'); }
  };
  const requestReason = (source, actionName, title) => setReasonDialog({ source, actionName, title, reason:'' });
  return <div className="space-y-3">
    <div className="rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-800">{t('adminApprovalNote')}</div>
    <div className="flex flex-col gap-2 rounded-2xl border border-slate-200 bg-white p-3 shadow-sm sm:flex-row sm:items-center">
      <div className="flex gap-2">
        <button onClick={() => setMode('attention')} className={cx('rounded-xl px-3 py-2 text-xs font-semibold',mode==='attention'?'bg-slate-900 text-white':'bg-slate-100 text-slate-600')}>Necesita atentie ({attentionCount})</button>
        <button onClick={() => setMode('all')} className={cx('rounded-xl px-3 py-2 text-xs font-semibold',mode==='all'?'bg-slate-900 text-white':'bg-slate-100 text-slate-600')}>Toate ({sources.length})</button>
      </div>
      <input value={query} onChange={event => setQuery(event.target.value)} placeholder={t('adminSearchSource')} className="h-9 flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm sm:ml-auto sm:max-w-xs"/>
    </div>
    {rows.map(source => {
      const actions = sourceGovernanceActions(source);
      return <section key={source.id} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"><div className="flex flex-col gap-3 lg:flex-row lg:items-center"><div className="min-w-0 flex-1"><div className="font-semibold text-slate-900">{source.name}</div><div className="mt-1 text-xs text-slate-500">{sourceCategoryLabel(source.category,language)} · {source.url}</div><div className="mt-2 flex flex-wrap gap-2"><Pill tone={source.validationStatus === 'validated' ? 'green' : source.validationStatus === 'requires_connector' ? 'amber' : source.validationStatus === 'rejected' ? 'red' : 'blue'}>{sourceValidationLabel(source.validationStatus,language)}</Pill><Pill tone={source.approvalStatus === 'approved' ? 'green' : source.approvalStatus === 'rejected' ? 'red' : 'slate'}>{sourceApprovalLabel(source.approvalStatus,language)}</Pill>{source.policyExcluded ? <Pill tone="red">{t('adminExcluded')}</Pill> : source.active ? <Pill tone="green">{t('adminActive')}</Pill> : <Pill>{t('adminInactive')}</Pill>}{source.validationReason && <span className="text-xs text-amber-700">{source.validationReason}</span>}</div></div><div className="flex flex-wrap gap-2">{actions.includes('submit_validation') && <button onClick={() => action(source,'submit_validation')} className="rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold">{t('adminSubmitValidation')}</button>}{actions.includes('mark_validated') && <button onClick={() => action(source,'mark_validated')} className="rounded-xl bg-blue-600 px-3 py-2 text-xs font-semibold text-white">{t('adminMarkValidated')}</button>}{actions.includes('mark_requires_connector') && <button onClick={() => requestReason(source,'mark_requires_connector','Necesita connector')} className="rounded-xl border border-amber-200 px-3 py-2 text-xs font-semibold text-amber-700">{t('adminNeedsConnector')}</button>}{actions.includes('revalidate') && <button onClick={() => action(source,'revalidate')} className="rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold">{t('adminResubmit')}</button>}{actions.includes('approve') && <button onClick={() => action(source,'approve')} className="rounded-xl bg-blue-600 px-3 py-2 text-xs font-semibold text-white">{t('adminApprove')}</button>}{actions.includes('activate') && <button onClick={() => action(source,'activate')} className="rounded-xl bg-emerald-600 px-3 py-2 text-xs font-semibold text-white">{t('adminActivate')}</button>}{actions.includes('disable') && <button onClick={() => action(source,'disable')} className="rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold">{t('adminDeactivate')}</button>}{actions.includes('reject') && <button onClick={() => requestReason(source,'reject','Respinge sursa')} className="rounded-xl border border-red-200 px-3 py-2 text-xs font-semibold text-red-700">{t('adminReject')}</button>}</div></div></section>;
    })}
    {!rows.length && <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">{t('adminEmptyRegistry')}</div>}
    {reasonDialog && <ActionDialog
      title={reasonDialog.title}
      description={t('adminReasonNote')}
      fields={[{name:'reason',label:t('adminReasonOptional'),autoFocus:true}]}
      values={{reason:reasonDialog.reason}}
      onChange={(_,value) => setReasonDialog(current => ({...current,reason:value}))}
      onCancel={() => setReasonDialog(null)}
      onConfirm={async () => { const current=reasonDialog; setReasonDialog(null); await action(current.source,current.actionName,current.reason.trim() || null); }}
    />}
  </div>;
}

function Categories({ categories, sources, token, notify, setCategories, setSources }) {
  const t=useText();
  const {language}=React.useContext(LanguageContext);
  const [newLabel,setNewLabel] = useState('');
  const [renameTarget,setRenameTarget] = useState(null);
  const [renameValue,setRenameValue] = useState('');
  const [deleteTarget,setDeleteTarget] = useState(null);
  const ordered = sortCategories(categories);
  const apply = payload => setCategories(payload?.catalog?.categories || []);
  const create = async () => {
    const label = newLabel.trim().replace(/\s+/g,' ');
    if (!label || categoryDuplicate(categories,label)) return;
    try { const payload = await api('/source-categories', token, { method:'POST', body:JSON.stringify({ label }) }); apply(payload); setNewLabel(''); notify({key:'adminCategoryCreated'},'success'); }
    catch (error) { notify({key:'adminCategoryCreateFailed',detail:error.message},'error'); }
  };
  const rename = async category => {
    const label = renameValue.trim().replace(/\s+/g,' ');
    if (!label || label === category.label || categoryDuplicate(categories,label,category.id)) return;
    try { const payload = await api(`/source-categories/${encodeURIComponent(category.id)}`, token, { method:'PUT', body:JSON.stringify({ label }) }); apply(payload); setSources(current => current.map(source => source.category === category.label ? {...source,category:label} : source)); notify({key:'adminCategoryRenamed'},'success'); }
    catch (error) { notify({key:'adminCategoryRenameFailed',detail:error.message},'error'); }
    finally { setRenameTarget(null); setRenameValue(''); }
  };
  const toggle = async category => {
    try { const payload = await api(`/source-categories/${encodeURIComponent(category.id)}`, token, { method:'PUT', body:JSON.stringify({ active:!category.active }) }); apply(payload); notify({key:'adminCategoryUpdated'},'success'); }
    catch (error) { notify({key:'adminCategoryUpdateFailed',detail:error.message},'error'); }
  };
  const remove = async category => {
    try { const payload = await api(`/source-categories/${encodeURIComponent(category.id)}`, token, { method:'DELETE' }); apply(payload); notify({key:'adminCategoryDeleted'},'success'); }
    catch (error) { notify({key:'adminCategoryDeleteFailed',detail:error.message},'error'); }
    finally { setDeleteTarget(null); }
  };
  const requestDelete = category => {
    if (sources.some(source => source.category === category.label)) { notify({key:'adminMoveSources'},'error'); return; }
    setDeleteTarget(category);
  };
  return <div className="space-y-4">
    <div className="flex gap-2 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"><input value={newLabel} onChange={event => setNewLabel(event.target.value)} placeholder={t('adminNewCategory')} className="h-10 flex-1 rounded-xl border border-slate-200 px-3 text-sm"/><button disabled={!newLabel.trim() || categoryDuplicate(categories,newLabel)} onClick={create} className="h-10 rounded-xl bg-blue-600 px-4 text-sm font-semibold text-white disabled:opacity-50">{t('adminAdd')}</button></div>
    <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm"><div className="divide-y divide-slate-100">{ordered.map(category => <div key={category.id} className="flex flex-col gap-3 px-5 py-3 sm:flex-row sm:items-center"><div className="flex-1"><div className="font-semibold text-slate-800">{sourceCategoryLabel(category.label,language)}</div><div className="text-xs text-slate-400">ID: {category.id} · {t('nomOrder')} {category.order} · {sources.filter(source => source.category === category.label).length} {t('adminSources')}</div></div><Pill tone={category.active ? 'green' : 'slate'}>{t(category.active?'adminActive':'adminInactive')}</Pill><button onClick={() => { setRenameTarget(category); setRenameValue(category.label); }} className="text-xs font-semibold text-slate-600">{t('adminRename')}</button><button onClick={() => toggle(category)} className="text-xs font-semibold text-slate-600">{t(category.active?'adminDeactivate':'adminActivate')}</button><button onClick={() => requestDelete(category)} className="text-xs font-semibold text-red-600">{t('adminDelete')}</button></div>)}</div></div>
    {renameTarget && <ActionDialog title={t('adminRenameCategory')} fields={[{name:'label',label:t('adminCategoryName'),autoFocus:true}]} values={{label:renameValue}} onChange={(_,value) => setRenameValue(value)} onCancel={() => { setRenameTarget(null); setRenameValue(''); }} onConfirm={() => rename(renameTarget)} confirmDisabled={!renameValue.trim() || renameValue.trim() === renameTarget.label || categoryDuplicate(categories,renameValue,renameTarget.id)}/>}
    {deleteTarget && <ActionDialog title={t('adminDeleteCategory')} description={`${t('adminDeleteCategoryPrompt')} "${deleteTarget.label}"?`} confirmLabel={t('adminDelete')} danger onCancel={() => setDeleteTarget(null)} onConfirm={() => remove(deleteTarget)}/>}
  </div>;
}

function PortalDirectory({sources}) {
  const {language}=React.useContext(LanguageContext);
  const ro=language==='ro';
  const [query,setQuery]=useState('');
  const [filter,setFilter]=useState('all');
  const labels={
    PUBLIC_HTML_CANDIDATE:ro?'Web / browser - candidat':'Web / browser candidate',
    OFFICIAL_API_CANDIDATE:ro?'API - candidat':'API candidate',
    PERSONAL_RSS_CANDIDATE:ro?'RSS personal':'Personal RSS',
    PERSONAL_ALERT_CANDIDATE:ro?'Alerte personale':'Personal alerts',
    ACCOUNT_FALLBACK:ro?'Necesita cont':'Account required',
    AGGREGATOR_DEDUP_REVIEW:ro?'Agregator - verificare':'Aggregator - review',
    EXISTING_REVALIDATE:ro?'Registru existent':'Existing registry',
    RESTRICTED:ro?'Colectare restrictionata':'Collection restricted',
    POLICY_EXCLUDED:ro?'Exclus operational':'Operationally excluded',
    LICENSE_REQUIRED:ro?'Licenta necesara':'License required',
    GEOGRAPHY_INCOMPATIBLE:ro?'Geografie incompatibila':'Geography incompatible',
    ROUTE_UNAVAILABLE:ro?'Ruta indisponibila':'Route unavailable',
  };
  const all=useMemo(()=>portalDirectoryRows(portalInventory,sources),[sources]);
  const rows=useMemo(()=>portalDirectoryRows(portalInventory,sources,{query,filter}),[sources,query,filter]);
  return <Panel title={ro?'Director portaluri WP6':'WP6 portal directory'} note={ro?'Catalog informativ. Vizibilitatea nu autorizeaza colectarea sau activarea.':'Reference directory. Visibility does not authorize collection or activation.'}>
    <div className="flex flex-wrap items-center gap-2">
      <input aria-label={ro?'Cauta portal':'Search portals'} value={query} onChange={e=>setQuery(e.target.value)} placeholder={ro?'Cauta portal':'Search portals'} className="min-w-0 flex-1 rounded-lg border border-slate-200 px-3 py-2 text-sm"/>
      <select aria-label={ro?'Tip portal':'Portal type'} value={filter} onChange={e=>setFilter(e.target.value)} className="max-w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"><option value="all">{ro?'Toate':'All'}</option>{[...new Set(all.map(x=>x.disposition))].sort().map(key=><option key={key} value={key}>{labels[key]||key}</option>)}</select>
      <span className="text-xs text-slate-500">{rows.length} / {all.length}</span>
    </div>
    <div className="mt-3 divide-y divide-slate-100">{rows.map(row=><div key={row.id} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center">
      <div className="min-w-0 flex-1"><div className="font-semibold text-slate-800">{row.name}</div>
        <div className="text-xs text-slate-500">{row.note}</div>
        <div className="text-xs text-slate-500">{ro?'WP6: colectare nevalidata':'WP6: collection not validated'} · {row.wp6Blocker.replaceAll('_',' ').toLowerCase()}</div>
        {row.url&&<a href={row.url} target="_blank" rel="noopener noreferrer" className="break-all text-xs text-blue-700 underline">{row.url}</a>}
      </div>
      <Pill>{labels[row.disposition]||row.disposition}</Pill>
      <Pill tone={row.registryActive?'blue':'slate'}>{row.registryActive?(ro?'Activ in registru':'Active in registry'):row.registryPresent?(ro?'Inactiv in registru':'Inactive in registry'):(ro?'Doar director':'Directory only')}</Pill>
    </div>)}</div>
  </Panel>;
}

function SourcesAdmin(props) {
  const t=useText();
  const [section,setSection] = useState('registry');
  const [quickFilter,setQuickFilter] = useState('total');
  const summary = adminSourceSummary(props.sources);
  const {language}=React.useContext(LanguageContext);
  const dev=String(props.environment||'').toLowerCase()==='dev';
  const sourceTabs=SOURCE_SECTIONS.map(key => [key, t(({registry:'adminSources',approval:'sourceApprovalTab',categories:'sourceCategoriesTab'})[key])]);
  if(dev)sourceTabs.push(['directory',language==='ro'?'Director portaluri':'Portal directory']);
  const counters = [
    ['total','Total',summary.total],
    ['active',t('adminActive'),summary.active],
    ['inactive',t('adminInactive'),summary.inactive],
    ['pendingApproval',t('sourcePending'),summary.pendingApproval],
    ['validated',t('sourceValidated'),summary.validated],
    ['problems',t('sourceProblems'),summary.problems],
  ];
  const selectQuickFilter = key => {
    setSection('registry');
    setQuickFilter(current => key === 'total' || current === key ? 'total' : key);
  };
  return <div className="space-y-4">
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">{counters.map(([key,label,value]) => <button type="button" key={key} aria-pressed={quickFilter===key} onClick={()=>selectQuickFilter(key)} className={cx('min-h-20 rounded-xl border bg-white px-3 py-3 text-left shadow-sm transition',quickFilter===key?'border-blue-400 ring-2 ring-blue-50':'border-slate-200 hover:border-slate-300')}><div className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">{label}</div><div className="mt-1 text-xl font-bold text-slate-900">{value}</div></button>)}</div>
    <Tabs value={section} onChange={setSection} items={sourceTabs}/>
    {section === 'directory' && dev && <PortalDirectory sources={props.sources}/>}
    {section === 'registry' && <Registry {...props} quickFilter={quickFilter}/>} 
    {section === 'approval' && <Approval {...props}/>} 
    {section === 'categories' && <Categories {...props}/>} 
  </div>;
}

function Nomenclatures() {
  const t=useText();
  const groups = [
    ['Regiuni','EU, US, ASIA'],
    ['Moduri de lucru','Remote, Hybrid, Onsite, N/A'],
    ['Statusuri aplicatii','applied (set curent)'],
    ['Tari','Coduri ISO alpha-2, controlate in configuratia geografica'],
  ];
  return <Panel title={t('adminNomenclatures')} note={t('adminReferenceNote')}><div className="grid gap-3 sm:grid-cols-2">{groups.map(([title,values]) => <div key={title} className="rounded-xl bg-slate-50 p-4"><div className="text-sm font-semibold text-slate-800">{title}</div><div className="mt-1 text-xs leading-5 text-slate-500">{values}</div></div>)}</div></Panel>;
}

function Logs({ runs }) {
  const t=useText();
  const {language}=React.useContext(LanguageContext);
  const [open,setOpen] = useState(null);
  const [sourceSort,setSourceSort] = useState({key:'source',direction:'asc'});
  const toggleSourceSort = key => setSourceSort(current => ({
    key,
    direction:current.key===key && current.direction==='asc' ? 'desc' : 'asc',
  }));
  const SortHeader = ({field,children}) => {
    const active=sourceSort.key===field;
    return <button type="button" onClick={()=>toggleSourceSort(field)} className="flex w-full items-center gap-1 text-left font-semibold uppercase tracking-wide text-slate-500 hover:text-slate-800">
      <span>{children}</span><span aria-hidden="true">{active?(sourceSort.direction==='asc'?'↑':'↓'):'↕'}</span>
    </button>;
  };
  if (!runs.length) return <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">{t('adminNoRuns')}</div>;
  return <div className="space-y-3">{runs.slice(0,10).map(run => {
    const summary = sourceSummaryRows(run);
    const failureGroups = failureGroupRows(run);
    const exclusionGroups = exclusionGroupRows(run);
    const sourceRows = sortSourceResultRows(sourceResultRows(run),sourceSort.key,sourceSort.direction);
    return <section key={run.run_id} className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
      <button onClick={() => setOpen(open === run.run_id ? null : run.run_id)} className="grid w-full gap-2 px-5 py-4 text-left sm:grid-cols-[160px_120px_120px_1fr]">
        <div><div className="font-semibold text-slate-900">{formatTime(run.completed_at || run.started_at)}</div><div className="text-xs text-slate-400">{run.run_id}</div></div>
        <Pill tone={run.status === 'completed' ? 'green' : run.status === 'completed_with_errors' ? 'amber' : 'red'}>{t(runStatusKey(run.status))}</Pill>
        <div className="text-xs text-slate-600">{t('runTriggerLabel')}: {run.trigger || '—'}</div>
        <div className="text-xs text-slate-500">{runSummaryLabel(run,language)}</div>
      </button>
      {open === run.run_id && <div className="border-t border-slate-100 bg-slate-50 p-4 text-xs text-slate-600">
        <div className="grid gap-2 md:grid-cols-3"><span>{t('runDurationLabel')}: {run.duration_seconds != null ? `${run.duration_seconds}s` : '—'}</span><span>{t('runRawLabel')}: {run.records_inspected ?? 0}</span><span>{t('runExcludedLabel')}: {run.excluded ?? 0}</span></div>

        {summary.length > 0 && <div className="mt-4">
          <div className="mb-2 font-semibold text-slate-700">{t('adminSourceResults')}</div>
          <div className="flex flex-wrap gap-2">{summary.map(item => <Pill key={item.outcome} tone={item.tone}>{outcomeLabel(item.outcome,language)}: {item.count}</Pill>)}</div>
        </div>}

        {(exclusionGroups.categories.length > 0 || exclusionGroups.reasons.length > 0) && <div className="mt-4 grid gap-3 md:grid-cols-2">
          <div className="rounded-xl border border-amber-100 bg-white p-3">
            <div className="font-semibold text-slate-700">{t('adminExclusionsCategory')}</div>
            <div className="mt-2 space-y-1">{exclusionGroups.categories.map(item => <div key={item.key} className="flex justify-between gap-3"><span>{exclusionLabel(item.key,language)}</span><span className="font-semibold">{item.count}</span></div>)}</div>
          </div>
          <div className="rounded-xl border border-amber-100 bg-white p-3">
            <div className="font-semibold text-slate-700">{t('adminExclusionsReason')}</div>
            <div className="mt-2 space-y-1">{exclusionGroups.reasons.map(item => <div key={item.key} className="flex justify-between gap-3"><span>{item.key}</span><span className="font-semibold">{item.count}</span></div>)}</div>
          </div>
        </div>}

        {(failureGroups.errorCodes.length > 0 || failureGroups.failureStages.length > 0) && <div className="mt-4 grid gap-3 md:grid-cols-2">
          <div className="rounded-xl border border-red-100 bg-white p-3">
            <div className="font-semibold text-red-700">{t('adminErrorsCode')}</div>
            <div className="mt-2 space-y-1">{failureGroups.errorCodes.map(item => <div key={item.key} className="flex justify-between gap-3"><span>{item.key}</span><span className="font-semibold">{item.count}</span></div>)}</div>
          </div>
          <div className="rounded-xl border border-red-100 bg-white p-3">
            <div className="font-semibold text-red-700">{t('adminErrorsStage')}</div>
            <div className="mt-2 space-y-1">{failureGroups.failureStages.map(item => <div key={item.key} className="flex justify-between gap-3"><span>{item.key}</span><span className="font-semibold">{item.count}</span></div>)}</div>
          </div>
        </div>}

        {sourceRows.length > 0 && <div className="mt-4">
          <div className="space-y-2 md:hidden">
            {sourceRows.map((item,index) => {
              const detail=sourceResultDetail(item,language);
              const warning=['partial','blocked','no_extractable_jobs'].includes(item.outcome);
              return <article key={`${item.source}-compact-${index}`} className="rounded-xl border border-slate-200 bg-white p-3">
                <div className="flex items-start justify-between gap-2"><div className="font-semibold text-slate-700">{item.source}</div><Pill tone={item.outcomeMeta.tone}>{outcomeLabel(item.outcome,language)}</Pill></div>
                <div className="mt-2 text-xs text-slate-500">{t('jobs')}: <strong className="text-slate-700">{item.recordsTrusted?String(item.records):'—'}</strong></div>{sourceAccountingLabel(item,language)&&<div className="text-xs text-slate-500 mt-1">{sourceAccountingLabel(item,language)}</div>}
                <div className={cx('mt-2 break-words text-xs',item.outcome === 'failed' ? 'text-red-700' : warning ? 'text-amber-700' : 'text-slate-500')}>{detail}</div>
              </article>;
            })}
          </div>
          <div className="hidden overflow-hidden rounded-xl border border-slate-200 bg-white md:block">
            <div className="grid grid-cols-[minmax(180px,1fr)_180px_80px_minmax(220px,1fr)] gap-3 border-b border-slate-200 bg-slate-50 px-3 py-2 text-[10px]">
              <SortHeader field="source">{t('adminSource')}</SortHeader><SortHeader field="status">{t('adminStatus')}</SortHeader><SortHeader field="jobs">{t('jobs')}</SortHeader><SortHeader field="detail">{t('adminDetail')}</SortHeader>
            </div>
            <div className="divide-y divide-slate-100">{sourceRows.map((item,index) => {
              const detail=sourceResultDetail(item,language);
              const warning=['partial','blocked','no_extractable_jobs'].includes(item.outcome);
              return <div key={`${item.source}-${index}`} className="grid grid-cols-[minmax(180px,1fr)_180px_80px_minmax(220px,1fr)] gap-3 px-3 py-2"><div className="font-medium text-slate-700">{item.source}</div><div><Pill tone={item.outcomeMeta.tone}>{outcomeLabel(item.outcome,language)}</Pill></div><div>{item.recordsTrusted?String(item.records):'—'}</div><div className={item.outcome === 'failed' ? 'text-red-700' : warning ? 'text-amber-700' : 'text-slate-500'} title={item.message || undefined}>{detail}{sourceAccountingLabel(item,language)&&<div className="text-xs text-slate-500 mt-1">{sourceAccountingLabel(item,language)}</div>}</div></div>;
            })}</div>
          </div>
        </div>}

        {run.limitations?.length > 0 && <div className="mt-3 text-amber-700">{run.limitations.join(' · ')}</div>}
      </div>}
    </section>;
  })}</div>;
}


function CoverageAdmin({ token, notify }) {
  const t=useText();const {language}=React.useContext(LanguageContext);
  const [snapshot,setSnapshot] = useState(null);
  const [loading,setLoading] = useState(true);

  useEffect(() => {
    let active=true;
    setLoading(true);
    api('/admin/coverage', token)
      .then(payload => { if(active)setSnapshot(payload); })
      .catch(error => { if(active)notify({key:'adminCoverageFailed',detail:error.message},'error'); })
      .finally(() => { if(active)setLoading(false); });
    return () => { active=false; };
  }, [token, notify]);

  if (loading) return <Panel title={t('adminCoverage')} note={t('adminCoverageNote')}><div className="text-sm text-slate-500">{t('adminLoadingCoverage')}</div></Panel>;
  const scopes=Array.isArray(snapshot?.scopes)?snapshot.scopes:[];
  const counts=snapshot?.state_counts||{};
  const policy=snapshot?.policy||{};
  const tone=state=>state==='SUFFICIENT'?'green':state==='STALE'?'amber':'red';
  const stateLabel=state=>t(({SUFFICIENT:'coverageSufficient',STALE:'coverageStale',INSUFFICIENT:'coverageInsufficient'})[state]||'unknown');
  const scopeLabel=item=>[(item.scope?.target_regions||[]).length?t('coverageRegions')+': '+item.scope.target_regions.join(', '):'',(item.scope?.target_country_codes||[]).length?t('coverageCountries')+': '+item.scope.target_country_codes.join(', '):''].filter(Boolean).join(' · ')||t('coverageGlobal');
  return <div className="space-y-4">
    <div className="grid gap-3 sm:grid-cols-3">
      {[['SUFFICIENT',counts.SUFFICIENT||0],['STALE',counts.STALE||0],['INSUFFICIENT',counts.INSUFFICIENT||0]].map(([label,value])=>
        <div key={label} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"><div className="text-xs font-semibold uppercase tracking-wide text-slate-400">{stateLabel(label)}</div><div className="mt-2 text-2xl font-bold text-slate-950">{value}</div></div>
      )}
    </div>
    <Panel title={t('adminCollectionPolicy')} note={t('adminPolicyNote')}>
      <div className="grid gap-3 text-sm sm:grid-cols-2 xl:grid-cols-4">
        <div><span className="text-slate-400">{t('adminFreshness')}:</span> {policy.collection_freshness_hours ?? '—'}h</div>
      <div><span className="text-slate-400">{t('adminPostingAge')}:</span> {policy.posting_max_age_hours ?? 24}h</div>
        <div><span className="text-slate-400">{t('adminCorpusMin')}:</span> {policy.coverage_min_corpus_volume ?? '—'}</div>
        <div><span className="text-slate-400">{t('adminDiversityMin')}:</span> {policy.coverage_min_source_diversity ?? '—'}</div>
        <div><span className="text-slate-400">{t('adminCooldown')}:</span> {policy.coverage_refresh_cooldown_hours ?? 0}h</div>
      </div>
    </Panel>
    <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
      <div className="hidden grid-cols-[minmax(170px,1fr)_120px_110px_110px_150px_minmax(220px,1.2fr)] gap-3 border-b border-slate-100 bg-slate-50 px-5 py-2 text-[11px] font-semibold uppercase tracking-wide text-slate-400 lg:grid">
        <span>{t('adminFamily')}</span><span>{t('adminStatus')}</span><span>{t('adminVolume')}</span><span>{t('adminSources')}</span><span>{t('adminLastUsable')}</span><span>{t('adminScope')}</span>
      </div>
      <div className="divide-y divide-slate-100">
        {scopes.map(item => <div key={item.scope_key} className="grid gap-3 px-5 py-4 text-sm lg:grid-cols-[minmax(170px,1fr)_120px_110px_110px_150px_minmax(220px,1.2fr)] lg:items-center">
          <div className="font-semibold text-slate-800">{roleFamilyLabel(item.scope?.role_family,language)}<div className="mt-1 text-xs font-normal text-slate-500">{scopeLabel(item)}</div></div>
          <div><Pill tone={tone(item.state)}>{stateLabel(item.state)}</Pill></div>
          <div className="tabular-nums text-slate-700">{item.corpus_volume ?? 0}</div>
          <div className="tabular-nums text-slate-700">{item.source_diversity ?? 0}</div>
          <div className="text-xs text-slate-600">{formatTime(item.last_usable_at)}</div>
          <div className="text-xs leading-5 text-slate-500">
            {scopeLabel(item)} · {(item.scope?.work_modes||[]).map(mode=>['remote','hybrid','onsite'].includes(mode)?t(mode):mode).join('/')}
          </div>
        </div>)}
      </div>
    </div>
    {!scopes.length&&<div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">{t('adminNoCoverage')}</div>}
  </div>;
}


function UsersAdmin({ token, notify, currentEmail }) {
  const t=useText();
  const [accounts,setAccounts] = useState([]);
  const [loading,setLoading] = useState(true);
  const [busyUserId,setBusyUserId] = useState(null);
  const [deleteTarget,setDeleteTarget] = useState(null);

  const reload = async () => {
    const payload = await api('/admin/accounts', token);
    setAccounts(Array.isArray(payload?.accounts) ? payload.accounts : []);
    return payload;
  };

  useEffect(() => {
    let active = true;
    setLoading(true);
    api('/admin/accounts', token)
      .then(payload => { if (active) setAccounts(Array.isArray(payload?.accounts) ? payload.accounts : []); })
      .catch(error => { if (active) notify({key:'adminUsersFailed',detail:error.message},'error'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [token, notify]);

  const isSelf = account => Boolean(currentEmail && account.email && currentEmail.toLowerCase()===account.email.toLowerCase());
  const changeStatus = async account => {
    if(isSelf(account))return;
    const action = account.status === 'ACTIVE' ? 'deactivate' : 'reactivate';
    setBusyUserId(account.user_id);
    try {
      await api(`/admin/accounts/${encodeURIComponent(account.user_id)}/${action}`, token, { method:'POST' });
      await reload();
      notify({key:account.status === 'ACTIVE'?'adminAccountDeactivated':'adminAccountReactivated'},'success');
    } catch (error) {
      notify({key:'adminAccountStatusFailed',detail:error.message},'error');
    } finally {
      setBusyUserId(null);
    }
  };

  const remove = async account => {
    if(isSelf(account))return;
    setBusyUserId(account.user_id);
    try {
      await api(`/admin/accounts/${encodeURIComponent(account.user_id)}`, token, { method:'DELETE' });
      await reload();
      notify({key:'adminAccountDeleted'},'success');
    } catch (error) {
      notify({key:'noticeDeleteFailed',detail:error.message},'error');
    } finally {
      setBusyUserId(null);
      setDeleteTarget(null);
    }
  };

  if (loading) return <Panel title={t('adminUsers')} note={t('adminAccountsNote')}><div className="text-sm text-slate-500">{t('adminLoadingUsers')}</div></Panel>;

  return <div className="space-y-4">
    <div className="rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-800">
      {t('adminUserBoundary')}
    </div>
    <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
      <div className="hidden grid-cols-[minmax(220px,1.4fr)_100px_120px_150px_150px_minmax(220px,1fr)] gap-3 border-b border-slate-100 bg-slate-50 px-5 py-2 text-[11px] font-semibold uppercase tracking-wide text-slate-400 lg:grid">
        <span>{t('adminUser')}</span><span>{t('adminRole')}</span><span>{t('adminStatus')}</span><span>{t('adminCreated')}</span><span>{t('adminLastLogin')}</span><span>{t('adminActions')}</span>
      </div>
      <div className="divide-y divide-slate-100">
        {accounts.map(account => <div key={account.user_id} className="grid gap-3 px-5 py-4 text-sm lg:grid-cols-[minmax(220px,1.4fr)_100px_120px_150px_150px_minmax(220px,1fr)] lg:items-center">
          <div className="min-w-0"><div className="truncate font-semibold text-slate-800">{account.email || t('adminEmailUnavailable')}</div></div>
          <div><Pill tone={account.role === 'ADMIN' ? 'blue' : 'slate'}>{account.role}</Pill></div>
          <div><Pill tone={account.status === 'ACTIVE' ? 'green' : 'amber'}>{t(account.status==='ACTIVE'?'accountActive':'accountInactive')}</Pill></div>
          <div className="text-xs text-slate-600"><span className="lg:hidden">{t('adminCreated')}: </span>{formatTime(account.created_at)}</div>
          <div className="text-xs text-slate-600"><span className="lg:hidden">{t('adminLastLogin')}: </span>{account.last_login_at ? formatTime(account.last_login_at) : '—'}</div>
          <div className="flex flex-wrap gap-2">
            <button disabled={isSelf(account)||busyUserId===account.user_id} onClick={() => changeStatus(account)} className="min-h-9 rounded-lg border border-slate-200 px-3 text-xs font-semibold text-slate-700 disabled:opacity-50">{t(account.status === 'ACTIVE'?'adminDeactivate':'adminReactivate')}</button>
            <button disabled={isSelf(account)||busyUserId===account.user_id} onClick={() => setDeleteTarget(account)} className="min-h-9 rounded-lg border border-red-200 px-3 text-xs font-semibold text-red-700 disabled:opacity-50">{t('adminDelete')}</button>
          </div>
        </div>)}
      </div>
    </div>
    {!accounts.length && <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">{t('adminNoAccounts')}</div>}
    {deleteTarget && <ActionDialog
      title={t('adminDeletePermanent')}
      description={`${t('adminAccountDeletePrefix')} ${deleteTarget.email || deleteTarget.user_id} ${t('adminAccountDeleteSuffix')}`}
      confirmLabel={t('adminDeleteConfirm')}
      danger
      busy={busyUserId===deleteTarget.user_id}
      onCancel={() => setDeleteTarget(null)}
      onConfirm={() => remove(deleteTarget)}
    />}
  </div>;
}

export default function AdminShell({
  sources,
  setSources,
  sourceCategories,
  setSourceCategories,
  runStatus,
  runHistory,
  running,
  onRun,
  notify,
  token,
  environment,
  onPurged,
  currentEmail,
  statusPanels,
}) {
  const t=useText();
  const [section,setSection] = useState('overview');
  const governedSources = useMemo(() => sources.map(normalizeSource), [sources]);
  const props = { sources:governedSources, setSources, categories:sourceCategories, setCategories:setSourceCategories, token, notify, environment };
  return <div className="space-y-5">
    <Tabs value={section} onChange={setSection} items={ADMIN_SECTIONS.map(key => [key, t(({overview:'adminOverview',update:'adminUpdate',sources:'adminSources',nomenclatures:'adminNomenclatures',coverage:'adminCoverage',users:'adminUsers',logs:'adminLogs'})[key])])}/>
    {runStatus&&<div className="rb-admin-band"><span>{t('adminLastRun')}</span><Pill tone={runStatus.status==='completed'?'green':runStatus.status==='failed'?'red':runStatus.status==='completed_with_errors'?'amber':'blue'}>{t(runStatusKey(runStatus.status))}</Pill><span>{formatTime(runStatus.completed_at||runStatus.started_at)}</span></div>}
    {section === 'overview' && <Overview sources={governedSources} runStatus={runStatus} onNavigate={setSection} token={token} environment={environment}/>} 
    {section === 'update' && <UpdateData runStatus={runStatus} running={running} onRun={onRun} environment={environment} token={token} notify={notify} onPurged={onPurged}/>} 
    {section === 'sources' && <SourcesAdmin {...props}/>} 
    {section === 'nomenclatures' && <NomenclaturesAdmin token={token} notify={notify}/>} 
    {section === 'coverage' && <CoverageAdmin token={token} notify={notify}/>} 
    {section === 'users' && <UsersAdmin token={token} notify={notify} currentEmail={currentEmail}/>} 
    {section === 'logs' && <Logs runs={runHistory}/>}
    <details className="rb-admin-technical"><summary>{t('rbTechnicalDetails')}</summary>{statusPanels}</details> 
  </div>;
}