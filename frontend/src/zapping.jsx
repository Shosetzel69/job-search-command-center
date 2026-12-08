import React,{useCallback,useEffect,useLayoutEffect,useRef,useState} from 'react';
import {useText} from './ui-language-context.jsx';
import {BrandMark} from './brand.jsx';
function useGestureHelp(){const [show,setShow]=useState(true);useEffect(()=>{try{const key='jscc.gestureHelp.v1';let seen=sessionStorage.getItem(key);if(seen===null){seen=String(Number(localStorage.getItem(key)||0)+1);sessionStorage.setItem(key,seen);localStorage.setItem(key,seen);}setShow(Number(seen)<=3);}catch{}},[]);return show;}
import {contractLabelKey} from './ui-language.mjs';
import {zappingGesture,appendUniqueCards,cardPatch,quickInfo,nextCardDecision,fitReasons,sessionCounts,formattedPublication} from './zapping-model.mjs';
import {readOutbox,queueOutboxPatch,ackOutboxPatch,ownerBinding,excludedOutboxIds} from './zapping-outbox.mjs';
import {fitCardDescription} from './rb09-ui-model.mjs';

// Durable account-scoped outbox; server checks expected identity on every replay.
export function useZappingOutbox(owner,token,send){
 const state=useRef({owner:null,items:[],running:false,controller:null});
 const [status,setStatus]=useState({owner:null,items:[],ready:false,error:false});
 const publish=useCallback((queue,items,error=false)=>{if(queue!==state.current)return;queue.items=items;setStatus({owner:queue.owner,items,ready:true,error});},[]);
 const flush=useCallback(async()=>{
  const queue=state.current;if(!owner||queue.owner!==owner||queue.running||navigator.onLine===false)return;
  queue.running=true;queue.controller=new AbortController();
  const work=async()=>{
   if(queue!==state.current)return;
   let items=await readOutbox(owner);publish(queue,items);
   for(const item of items){
    if(queue!==state.current||queue.controller.signal.aborted)return;
    try{await send('/me/jobs/'+encodeURIComponent(item.jobId)+'/state',token,{method:'PUT',body:JSON.stringify({...item.patch,...ownerBinding(owner)}),signal:queue.controller.signal});}
    catch(error){publish(queue,await readOutbox(owner),true);return;}
    await ackOutboxPatch(owner,item.jobId,item.revision);
    publish(queue,await readOutbox(owner));
   }
  };
  try{if(navigator.locks?.request)await navigator.locks.request('jscc-outbox:'+owner,{mode:'exclusive',ifAvailable:true},lock=>lock?work():undefined);else await work();}
  catch{if(queue===state.current)setStatus(s=>({...s,owner,error:true}));}
  finally{queue.running=false;queue.controller=null;}
 },[owner,token,send,publish]);
 useLayoutEffect(()=>{
  state.current.controller?.abort();const queue={owner,items:[],running:false,controller:null};state.current=queue;
  setStatus({owner,items:[],ready:!owner,error:false});
  if(owner)readOutbox(owner).then(items=>publish(queue,items)).catch(()=>{if(queue===state.current)setStatus({owner,items:[],ready:false,error:true});});
  return()=>{queue.controller?.abort();if(state.current===queue)state.current={owner:null,items:[],running:false,controller:null};};
 },[owner,publish]);
 const enqueue=useCallback(async(id,patch)=>{
  const queue=state.current;if(!owner||queue.owner!==owner)return false;
  try{await queueOutboxPatch(owner,id,patch);if(queue!==state.current)return false;publish(queue,await readOutbox(owner));void flush();return queue===state.current;}
  catch{if(queue===state.current)setStatus(s=>({...s,error:true}));return false;}
 },[owner,flush,publish]);
 useEffect(()=>{if(!owner)return;const retry=()=>void flush();retry();window.addEventListener('online',retry);const timer=window.setInterval(retry,2500);return()=>{window.removeEventListener('online',retry);clearInterval(timer);};},[owner,flush]);
 const current=status.owner===owner;
 return {pending:current?status.items.length:0,items:current?status.items:[],ready:current&&status.ready,error:current&&status.error,enqueue};
}

function RoundIcon({name}){if(name==='info')return <i aria-hidden="true">i</i>;const paths={hide:'M3 3l18 18M10.6 10.6a2 2 0 002.8 2.8M9.9 5.1A9.8 9.8 0 0112 5c5 0 9 4.5 10 7-.4 1-1.2 2.3-2.4 3.6M6.1 6.1C4.2 7.4 2.7 9.4 2 12c1 2.5 5 7 10 7 1.7 0 3.3-.5 4.6-1.3',details:'M7 17L17 7M8 7h9v9',save:'M6 3h12v18l-6-4-6 4z'};return <svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={paths[name]}/></svg>;}
function Ring({fit,threshold}){const valid=fit!=null&&Number.isFinite(Number(fit)),ratio=valid?Math.max(0,Math.min(100,Number(fit))):0;return <div className="rb-fit-ring" role="img" aria-label={'FIT '+(valid?fit+'%':'—')}><svg viewBox="0 0 60 60" aria-hidden="true"><circle cx="30" cy="30" r="26" fill="none" stroke="#1E293B" strokeWidth="5"/><circle cx="30" cy="30" r="26" fill="none" stroke={valid&&ratio>=threshold?'#FACC15':'#3B82F6'} strokeWidth="5" strokeLinecap="round" strokeDasharray={ratio*1.63363+' 163.363'} transform="rotate(-90 30 30)"/></svg><strong>{valid?fit:'—'}</strong></div>;}
export default function ZappingDeck({rows,seedCursor,seedReady,seedPending,loadPage,enqueue,syncPending,syncError,outboxReady,pendingItems=[],seedTotal=null,onDetails,onExit,onShortlist,onSeen,threshold}){
 const t=useText();
 const showHelp=useGestureHelp();
 const [help,setHelp]=useState(false);
 const [cards,setCards]=useState([]),[index,setIndex]=useState(0),[states,setStates]=useState({}),[message,setMessage]=useState(null),[info,setInfo]=useState(false),[drag,setDrag]=useState(0),[motion,setMotion]=useState(''),[loading,setLoading]=useState(false),[failed,setFailed]=useState(false),[end,setEnd]=useState(false),[summary,setSummary]=useState(false),[sessionTotal,setSessionTotal]=useState(null);
 // The ref prevents duplicate scheduling; only committed render state authorizes refill.
 const [seedCommitted,setSeedCommitted]=useState(false);
 const [online,setOnline]=useState(()=>navigator.onLine!==false);
 const seeded=useRef(false),cursor=useRef(null),fetching=useRef(false),live=useRef(true),pointer=useRef(null),lock=useRef(false),motionTimer=useRef(null),noticeTimer=useRef(null),infoStart=useRef(null),waiting=useRef(null),cardRef=useRef(null),infoRef=useRef(null),previousFocus=useRef(null),infoTrigger=useRef(null),gridRef=useRef(null);
 const cardsRef=useRef(cards);cardsRef.current=cards;
 const indexRef=useRef(index);indexRef.current=index;
 const stateRef=useRef(states);stateRef.current=states;
 const job=cards[index];
 const local=job?states[job.id]||{}:{};
 const pendingRef=useRef(pendingItems);pendingRef.current=pendingItems;
 useEffect(()=>{if(sessionTotal==null&&Number.isSafeInteger(seedTotal))setSessionTotal(seedTotal);},[sessionTotal,seedTotal]);
 useEffect(()=>{live.current=true;return()=>{live.current=false;clearTimeout(motionTimer.current);clearTimeout(noticeTimer.current);};},[]);
 useEffect(()=>{if(!seedReady||!outboxReady||seeded.current)return;seeded.current=true;cursor.current=seedCursor;setCards(appendUniqueCards([],rows,excludedOutboxIds(pendingRef.current)));setSessionTotal(Number.isSafeInteger(seedTotal)?seedTotal:null);setEnd(!seedCursor&&!seedPending);setSeedCommitted(true);},[rows,seedReady,seedPending,seedCursor,outboxReady,seedTotal]);
 const notify=useCallback((key,undo=null)=>{clearTimeout(noticeTimer.current);setMessage({key,undo});noticeTimer.current=setTimeout(()=>setMessage(null),6000);},[]);
 const refill=useCallback(async()=>{
  if(!seedCommitted||fetching.current||end)return;if(navigator.onLine===false){setFailed(true);return;}
  fetching.current=true;setLoading(true);setFailed(false);
  try{
   let result;
   try{result=await loadPage(cursor.current);}
   catch(error){if(error?.status!==400&&error?.status!==409)throw error;result=await loadPage(null);}
   if(!live.current)return;
   cursor.current=result.nextCursor;
   const existing=cardsRef.current;
   const combined=appendUniqueCards(existing,result.rows,excludedOutboxIds(pendingRef.current));
   setCards(combined);
   // A provisional empty page is not proof of end of list.
   setEnd(!result.nextCursor&&!result.provisional);
   const request=waiting.current,current=existing[indexRef.current];
   if(request&&current?.id===request.id&&combined.length>indexRef.current+1){
    if(request.markSeen){lock.current=true;try{if(!await enqueue(current.id,{seen:true})){waiting.current=null;notify('zStorageError');return;}if(!live.current||waiting.current!==request)return;setStates(s=>({...s,[current.id]:{...s[current.id],seen:true}}));}finally{lock.current=false;}}waiting.current=null;setIndex(i=>i+1);
   }else if(request&&!result.nextCursor&&!result.provisional){waiting.current=null;if(current&&request.markSeen){lock.current=true;try{if(await enqueue(current.id,{seen:true})&&live.current){setStates(s=>({...s,[current.id]:{...s[current.id],seen:true}}));setSummary(true);}}finally{lock.current=false;}}else if(current)setSummary(true);notify('zEnd');setMotion('bounce-left');clearTimeout(motionTimer.current);motionTimer.current=setTimeout(()=>setMotion(''),200);}
   if(combined.length===existing.length&&(result.nextCursor||result.provisional))setFailed(true);
  }catch{if(live.current)setFailed(true);}
  finally{fetching.current=false;if(live.current)setLoading(false);}
 },[loadPage,end,enqueue,notify,seedCommitted]);
 useEffect(()=>{if(seedReady&&seedCommitted&&!end&&cards.length-index<=20&&!loading&&!failed&&online)void refill();},[cards.length,index,seedReady,seedCommitted,end,loading,failed,online,refill]);
 useEffect(()=>{
  const update=()=>setOnline(navigator.onLine!==false);
  update();window.addEventListener('online',update);window.addEventListener('offline',update);
  return()=>{window.removeEventListener('online',update);window.removeEventListener('offline',update);};
 },[]);
 useEffect(()=>{if(!failed)return;const retry=()=>{if(navigator.onLine!==false){setFailed(false);void refill();}};window.addEventListener('online',retry);const timer=setTimeout(retry,3500);return()=>{window.removeEventListener('online',retry);clearTimeout(timer);};},[failed,refill,syncPending]);
 useLayoutEffect(()=>{
  const grid=gridRef.current;if(!grid)return;
  const desktop=window.matchMedia('(min-width:1200px)');
  const measure=()=>{
   if(!desktop.matches){grid.style.removeProperty('--rb-grid-available');return;}
   const top=grid.getBoundingClientRect().top+window.scrollY;
   const available=Math.max(0,Math.floor(window.innerHeight-top-16))+'px';
   if(grid.style.getPropertyValue('--rb-grid-available')!==available)grid.style.setProperty('--rb-grid-available',available);
  };
  measure();window.addEventListener('resize',measure);
  const observer=typeof ResizeObserver==='function'?new ResizeObserver(measure):null;
  if(observer){
   const main=grid.closest('main');
   if(main)observer.observe(main);
   for(const node of main?.querySelectorAll('.rb-page-heading,.b-filter-bar,.b-run-progress,.zapping-top,.rb-progress')||[])observer.observe(node);
  }
  return()=>{window.removeEventListener('resize',measure);observer?.disconnect();};
 },[]);
 useLayoutEffect(()=>{
  const card=cardRef.current;if(!card||summary)return;
  let active=true;
  const measure=()=>{if(active)fitCardDescription(card);};
  measure();
  const observer=typeof ResizeObserver==='function'?new ResizeObserver(measure):null;
  observer?.observe(card);
  for(const node of card.children)if(!node.classList.contains('z-description'))observer?.observe(node);
  window.addEventListener('resize',measure);
  document.fonts?.ready.then(measure);
  return()=>{active=false;observer?.disconnect();window.removeEventListener('resize',measure);};
 },[job,summary,local.archived,local.review_required,local.seen,t('zWhy')]);
 const openInfo=()=>{waiting.current=null;previousFocus.current=infoTrigger.current||document.activeElement;setInfo(true);};
 useLayoutEffect(()=>{if(info){infoRef.current?.focus();}else if(previousFocus.current){if(previousFocus.current.isConnected)previousFocus.current.focus();previousFocus.current=null;}},[info]);
 const apply=async(item,patch)=>{if(!await enqueue(item.id,patch)){if(live.current)notify('zStorageError');return false;}if(!live.current)return false;setStates(current=>({...current,[item.id]:{...current[item.id],...patch}}));return true;};
 const vibrate=()=>{try{navigator.vibrate?.(10);}catch{}};
 const animate=(direction,done)=>{if(lock.current)return;lock.current=true;setDrag(0);setMotion(direction);vibrate();motionTimer.current=setTimeout(async()=>{if(!live.current)return;try{await done();}finally{if(live.current)setMotion('');lock.current=false;}},window.matchMedia('(prefers-reduced-motion: reduce)').matches?0:direction.startsWith('bounce')?200:150);};
 const navigate=direction=>{
  if(!job||lock.current||info||summary)return;
  const decision=nextCardDecision(direction,index,cards.length,end);
  if(direction==='previous')waiting.current=null;
  if(decision==='start'){animate('bounce-right',()=>notify('zStart'));return;}
  if(decision==='end'){animate('bounce-left',async()=>{if(!local.seen&&!await apply(job,{seen:true}))return;notify('zEnd');setSummary(true);});return;}
  if(decision==='refill'){waiting.current={id:job.id,markSeen:true};void refill();notify('zLoading');return;}
  waiting.current=null;animate(direction,async()=>{if(direction==='next'&&!await apply(job,{seen:true}))return;if(live.current)setIndex(i=>i+(direction==='next'?1:-1));});
 };
 const mutate=action=>{
  if(!job||lock.current||summary)return;
  waiting.current=null;
  const before={archived:!!local.archived,review_required:!!local.review_required,seen:!!local.seen};
  const patch=cardPatch(action,before);
  animate(action==='hide'?'next':'previous',async()=>{
   if(!await apply(job,patch))return;
   notify(action==='hide'&&patch.archived?'zHidden':action==='save'&&patch.review_required?'zSaved':'zRestored',{job,before});
   if(index<cards.length-1)setIndex(i=>i+1);else if(!end){waiting.current={id:job.id,markSeen:false};void refill();}else setSummary(true);
  });
 };
 useEffect(()=>{
  const handler=e=>{
   if(e.repeat||e.ctrlKey||e.altKey||e.metaKey||info||summary||document.querySelector('[aria-modal=true]')||e.target.closest?.('input,select,textarea,[contenteditable=true],[role=dialog]'))return;
   const key=e.key.toLowerCase();
   if(!['arrowleft','arrowright','i','s','h','/','?'].includes(key))return;
   if(key==='/'){e.preventDefault();document.querySelector('[data-testid="rb-job-search"]')?.focus();return;}
   if(key==='?'){e.preventDefault();setHelp(v=>!v);return;}
   e.preventDefault();if(key==='arrowleft')navigate('previous');if(key==='arrowright')navigate('next');if(key==='i'&&job)openInfo();if(key==='s')mutate('save');if(key==='h')mutate('hide');
  };window.addEventListener('keydown',handler);return()=>window.removeEventListener('keydown',handler);
 });
 const titleLink=job&&/^https?:\/\//i.test(job.url||'');
 const currentCount=sessionCounts(states),completed=currentCount.saved+currentCount.hidden+currentCount.seen;
 const total=sessionTotal??(end?cards.length:null);
 const why=job?fitReasons(job,t):[];
 const showDetails=()=>{if(!job||lock.current)return;waiting.current=null;setInfo(false);onDetails({...job,archivedAt:local.archived?'local':null,reviewRequired:!!local.review_required,zappingChange:async action=>{if(lock.current||!live.current)return false;lock.current=true;try{const before={archived:!!local.archived,review_required:!!local.review_required,seen:!!local.seen};const patch=cardPatch(action,before);if(!await apply(job,patch))return false;notify(action==='hide'&&patch.archived?'zHidden':action==='save'&&patch.review_required?'zSaved':'zRestored',{job,before});if(index<cards.length-1)setIndex(i=>i+1);else if(end)setSummary(true);return true;}finally{lock.current=false;}}});};
 const infoRows=job?quickInfo({...job,contractLabel:t(contractLabelKey(job.contractType)||'unknown')},t):[];
 const label=local.archived?t('zHidden'):local.review_required?t('zSaved'):local.seen?t('zSeen'):null;
 const syncLabel=!outboxReady?t('loadingJobs'):syncError?t('zStorageError'):syncPending?t('zSync')+' ('+syncPending+')':!online?t('zOffline'):failed?t('zNetwork'):t('rbSynced');
 const compactStatus=!outboxReady?t('loadingJobs'):syncError?t('zSyncShort')+' !':syncPending?t('zSyncShort')+' ('+syncPending+')':!online?t('zOffline'):failed?t('zNetwork'):t('rbSynced');
 return <section className="zapping-deck" aria-label={t('triage')}>
 <div className="zapping-top"><button type="button" className="z-list" onClick={onExit}>{t('list')}</button><span>{t('rbNewCount').replace('{n}',String(summary?completed:job?index+1:0)).replace('{total}',String(total??'—'))}</span><div className="z-connectivity"><span role="status" aria-label={syncLabel} title={syncLabel} data-state={!online?'offline':failed||syncError?'error':syncPending?'pending':'ready'}>{!online&&syncPending?t('zOffline')+' · ':''}{compactStatus}</span>{failed&&online&&!end&&<button type="button" className="z-retry" aria-label={t('zRetry')} title={t('zNetwork')} onClick={()=>{setFailed(false);void refill();}}>{t('zRetry')}</button>}</div></div>
 <div className="rb-progress" role="progressbar" aria-label={t('cardProgress')} aria-valuemin={0} aria-valuemax={100} aria-valuenow={total?Math.min(100,Math.round(completed*100/total)):undefined}><span style={{width:total?Math.min(100,completed*100/total)+'%':'0%'}}/></div>
 <div ref={gridRef} className="zapping-grid">
 <aside className="z-queue"><h3>{t('upNext')}</h3>{cards.slice(index+1,index+6).map((item,n)=><button type="button" key={item.id} className="z-queue-row" onClick={()=>{if(!lock.current){waiting.current=null;setSummary(false);setIndex(index+n+1);}}}><div><strong>{item.title}</strong><small>{item.company}</small></div><b data-high={item.fit!=null&&item.fit>=threshold}>{item.fit??'—'}</b></button>)}</aside>
 <div className="zapping-center">
 {summary||(seedCommitted&&!job&&end)?<div className="z-card z-end"><div className="z-end-art"><BrandMark className="h-16 w-16"/></div><h2>{end&&completed>=cards.length?t('zDoneTitle'):t('zSummary')}</h2><p>{t('zDoneBody')}</p><div className="z-end-counts">{[['saved','zSavedCount'],['hidden','zHiddenCount'],['seen','zSeenCount']].map(([key,label])=><div key={key}><strong>{currentCount[key]}</strong><small>{t(label)}</small></div>)}</div><button type="button" onClick={onShortlist} className="z-end-primary">{t('zOpenShortlist')}</button><button type="button" onClick={onSeen} className="z-end-secondary">{t('zReviewSeen')}</button>{job&&<button type="button" onClick={()=>setSummary(false)} className="z-end-secondary">{t('back')}</button>}</div>:job?<article ref={cardRef} data-testid="triage-card" tabIndex={0} className="z-card" data-motion={motion||undefined} style={drag?{transform:'translateX('+Math.max(-90,Math.min(90,drag))+'px) rotate('+Math.max(-6,Math.min(6,drag/15))+'deg)',transition:'none'}:undefined}
 onPointerDown={e=>{if(!e.isPrimary||e.button!==0||lock.current||e.target.closest('a,button'))return;pointer.current={id:e.pointerId,x:e.clientX,y:e.clientY,time:e.timeStamp};e.currentTarget.setPointerCapture?.(e.pointerId);}}
 onPointerMove={e=>{const p=pointer.current;if(p?.id===e.pointerId&&Math.abs(e.clientX-p.x)>Math.abs(e.clientY-p.y)*1.5)setDrag(e.clientX-p.x);}}
 onPointerCancel={()=>{pointer.current=null;setDrag(0);}} onLostPointerCapture={()=>{pointer.current=null;setDrag(0);}}
 onPointerUp={e=>{const p=pointer.current;pointer.current=null;setDrag(0);if(p?.id!==e.pointerId)return;const direction=zappingGesture(e.clientX-p.x,e.clientY-p.y,e.timeStamp-p.time);if(direction)navigate(direction);}}>
 <div className="z-card-head"><div className="z-company-block"><span className="b-company-mark">{job.initial||'?'}</span><div><p>{job.company}</p><small>{job.age!=null&&Number.isFinite(Number(job.age))?Number(job.age)<24?t('rbHoursAgo').replace('{n}',Math.floor(Number(job.age))):t('rbDaysAgo').replace('{n}',Math.floor(Number(job.age)/24)):t('unspecified')}</small></div></div><Ring fit={job.fit} threshold={threshold}/></div>
 {label&&<span className="z-state" data-saved={!!local.review_required}>{label}</span>}
 <h2>{titleLink?<a href={job.url} target="_blank" rel="noopener noreferrer">{job.title}</a>:job.title}</h2><div className="z-chips"><span>{job.location||t('unspecified')}</span><span>{t(({Remote:'remote',Hybrid:'hybrid',Onsite:'onsite'})[job.mode]||'unknown')}</span><span>{contractLabelKey(job.contractType)?t(contractLabelKey(job.contractType)):t('unspecified')}</span></div>
 <p className="z-eligibility">{t('eligibility')}: {t(job.eligibilityState==='ELIGIBLE'?'eligible':job.eligibilityState==='INELIGIBLE'?'ineligible':'unknown')}</p>
 <div className="z-why"><span>{t('zWhy').replace('{n}',job.fit??'—')}</span><div className="z-why-reasons">{why.length?why.map((reason,i)=><p key={i}>{reason}</p>):<p>{t('fitUnavailable')}</p>}</div></div><p className="z-description" data-lines="0">{job.description}</p><small className="z-source">{t('source')}: {job.source||t('unspecified')} · {t('published')} {formattedPublication(job.publicationDate)}</small></article>:<div role="status" className="z-card">{end?t('triageDone'):t('loadingJobs')}</div>}
 {!summary&&job&&<>
 <div className="z-actions"><button type="button" disabled={!job} onClick={()=>mutate('hide')} className="z-hide" aria-label={t(local.archived?'zRestore':'zHide')} title={t(local.archived?'zRestore':'zHide')+' (H)'}><RoundIcon name="hide"/><span className="sr-only">{t(local.archived?'zRestore':'zHide')}</span></button><button type="button" disabled={!job} ref={infoTrigger} onClick={openInfo} className="z-info" aria-label={t('zInfo')} title={t('zInfo')+' (I)'}><RoundIcon name="info"/><span className="sr-only">{t('zInfo')}</span></button><button type="button" disabled={!job} onClick={showDetails} className="z-details" aria-label={t('rbFullDetails')} title={t('rbFullDetails')}><RoundIcon name="details"/><span className="sr-only">{t('rbFullDetails')}</span></button><button type="button" disabled={!job} onClick={()=>mutate('save')} className="z-save" data-saved={!!local.review_required} aria-label={t(local.review_required?'zUnsave':'zSave')} title={t(local.review_required?'zUnsave':'zSave')+' (S)'}><RoundIcon name="save"/><span className="sr-only">{t(local.review_required?'zUnsave':'zSave')}</span></button></div>
 <div className="z-arrows" data-help={showHelp}><button type="button" disabled={!job} onClick={()=>navigate('previous')} aria-label={t('zPrevious')}>← {t('zPrevious')}</button><button type="button" disabled={!job} onClick={()=>navigate('next')} aria-label={t('zNext')}>{t('zNext')} →</button></div>
 {end&&index===cards.length-1&&<button type="button" className="z-summary-link" onClick={async()=>{if(lock.current)return;lock.current=true;try{if(local.seen||await apply(job,{seen:true}))setSummary(true);}finally{lock.current=false;}}}>{t('zSummary')}</button>}</>}
 </div><aside className="z-facts"><h3>{t('quickDetails')}</h3>{infoRows.slice(0,5).map(([name,value])=><p key={name}><strong>{name}</strong><span>{value}</span></p>)}{job&&<div className="rb-fact-matrix"><h3>{t('fitMatrix')}</h3>{(job.fitMatrix||[]).filter(row=>Number(row.weight)>0).map(row=><div key={row.criterion}><span>{t(({compensation:'compensation',work_mode:'workMode',contract_type:'contract',industry:'industry',career:'career',company:'companyEnvironment'})[row.criterion]||'unknown')}</span><span>{row.grade}/5 · {row.weight}%</span><i><b style={{width:Math.max(0,Math.min(100,Number(row.grade)*20||0))+'%'}}/></i></div>)}</div>}{titleLink&&<a href={job.url} className="rb-fact-link" target="_blank" rel="noopener noreferrer">{t('openJob')} ↗</a>}</aside>
 </div>
 {help&&<div className="z-network" role="status">← / → {t('zPrevious')} / {t('zNext')} · I {t('zInfo')} · S {t('zSave')} · H {t('zHide')} · / {t('rbSearchTab')} <button type="button" onClick={()=>setHelp(false)}>{t('close')}</button></div>}
 {message&&<div className="z-snackbar" role="status">{t(message.key)} {message.undo&&<button type="button" onClick={async()=>{if(lock.current)return;lock.current=true;try{if(await apply(message.undo.job,message.undo.before)){setSummary(false);setMessage(null);}}finally{lock.current=false;}}}>{t('undo')}</button>}</div>}
 {info&&job&&<div className="z-sheet-overlay" onClick={()=>setInfo(false)}><section ref={infoRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label={t('zInfo')} className="z-sheet" onClick={e=>e.stopPropagation()} onKeyDown={e=>{if(e.key==='Escape')setInfo(false);if(e.key==='Tab'){const nodes=[...e.currentTarget.querySelectorAll('button:not(:disabled)')];if(e.shiftKey&&document.activeElement===nodes[0]){e.preventDefault();nodes.at(-1)?.focus();}else if(!e.shiftKey&&document.activeElement===nodes.at(-1)){e.preventDefault();nodes[0]?.focus();}}}} onTouchStart={e=>{infoStart.current=e.currentTarget.scrollTop===0?e.touches[0].clientY:null;}} onTouchEnd={e=>{if(infoStart.current!==null&&e.changedTouches[0].clientY-infoStart.current>65)setInfo(false);infoStart.current=null;}}><div className="z-sheet-handle"/><header><h2>{t('quickDetails')}</h2><button type="button" aria-label={t('close')} onClick={()=>setInfo(false)}>×</button></header><dl>{infoRows.slice(0,4).map(([name,value])=><div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>{infoRows.slice(4).map(([name,value])=><p key={name}><strong>{name}:</strong> {value}</p>)}<button type="button" className="z-sheet-details" onClick={showDetails}>{t('rbFullDetails')}</button></section></div>}
 </section>;
}
