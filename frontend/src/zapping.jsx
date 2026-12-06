import React,{useCallback,useEffect,useLayoutEffect,useRef,useState} from 'react';
import {useText} from './ui-language-context.jsx';
import {contractLabelKey} from './ui-language.mjs';
import {zappingGesture,appendUniqueCards,cardPatch,quickInfo,nextCardDecision} from './zapping-model.mjs';

// Session-local outbox: no job text, tokens or cross-account storage.
export function useZappingOutbox(owner,token,send){
 const state=useRef({owner:null,items:new Map(),running:false,controller:null});
 const [status,setStatus]=useState({pending:0,error:false});
 useLayoutEffect(()=>{if(state.current.owner!==owner){state.current.controller?.abort();state.current={owner,items:new Map(),running:false,controller:null};setStatus({pending:0,error:false});}},[owner]);
 const flush=useCallback(async()=>{
  const queue=state.current;if(!owner||queue.owner!==owner||queue.running||navigator.onLine===false)return;
  queue.running=true;queue.controller=new AbortController();
  try{
   while(queue===state.current&&queue.items.size){
    const [id,patch]=queue.items.entries().next().value;
    try{await send('/me/jobs/'+encodeURIComponent(id)+'/state',token,{method:'PUT',body:JSON.stringify(patch),signal:queue.controller.signal});}
    catch(error){if(queue===state.current)setStatus({pending:queue.items.size,error:true});return;}
    if(queue!==state.current)return;
    if(queue.items.get(id)===patch)queue.items.delete(id);
    setStatus({pending:queue.items.size,error:false});
   }
  }finally{queue.running=false;queue.controller=null;}
 },[owner,token,send]);
 const enqueue=useCallback((id,patch)=>{
  const queue=state.current;if(!owner||queue.owner!==owner)return;
  queue.items.set(id,{...queue.items.get(id),...patch});
  setStatus({pending:queue.items.size,error:false});void flush();
 },[owner,flush]);
 useEffect(()=>{if(!owner)return;const retry=()=>void flush();window.addEventListener('online',retry);const timer=window.setInterval(retry,2500);return()=>{window.removeEventListener('online',retry);clearInterval(timer);};},[owner,flush]);
 return {...status,enqueue};
}

export default function ZappingDeck({rows,seedCursor,seedReady,seedPending,loadPage,enqueue,syncPending,syncError,onDetails,onExit,threshold}){
 const t=useText();
 const [cards,setCards]=useState([]),[index,setIndex]=useState(0),[states,setStates]=useState({}),[message,setMessage]=useState(null),[info,setInfo]=useState(false),[drag,setDrag]=useState(0),[motion,setMotion]=useState(''),[loading,setLoading]=useState(false),[failed,setFailed]=useState(false),[end,setEnd]=useState(false);
 const seeded=useRef(false),cursor=useRef(null),fetching=useRef(false),live=useRef(true),pointer=useRef(null),lock=useRef(false),motionTimer=useRef(null),noticeTimer=useRef(null),infoStart=useRef(null),waiting=useRef(null),cardRef=useRef(null),infoRef=useRef(null),previousFocus=useRef(null);
 const cardsRef=useRef(cards);cardsRef.current=cards;
 const indexRef=useRef(index);indexRef.current=index;
 const stateRef=useRef(states);stateRef.current=states;
 const job=cards[index];
 const local=job?states[job.id]||{}:{};
 useEffect(()=>{live.current=true;return()=>{live.current=false;clearTimeout(motionTimer.current);clearTimeout(noticeTimer.current);};},[]);
 useEffect(()=>{if(!seedReady||seeded.current)return;if(!rows.length&&seedPending)return;seeded.current=true;cursor.current=seedCursor;setCards(appendUniqueCards([],rows));setEnd(!seedCursor&&!seedPending);},[rows,seedReady,seedPending,seedCursor]);
 const notify=useCallback((key,undo=null)=>{clearTimeout(noticeTimer.current);setMessage({key,undo});noticeTimer.current=setTimeout(()=>setMessage(null),7000);},[]);
 const refill=useCallback(async()=>{
  if(!seeded.current||fetching.current||end)return;if(navigator.onLine===false){setFailed(true);return;}
  fetching.current=true;setLoading(true);setFailed(false);
  try{
   let result;
   try{result=await loadPage(cursor.current);}
   catch(error){if(error?.status!==400&&error?.status!==409)throw error;result=await loadPage(null);}
   if(!live.current)return;
   cursor.current=result.nextCursor;
   const existing=cardsRef.current;
   const combined=appendUniqueCards(existing,result.rows);
   setCards(combined);
   // A provisional empty page is not proof of end of list.
   setEnd(!result.nextCursor&&!result.provisional);
   const request=waiting.current,current=existing[indexRef.current];
   if(request&&current?.id===request.id&&combined.length>indexRef.current+1){
    waiting.current=null;if(request.markSeen){setStates(s=>({...s,[current.id]:{...s[current.id],seen:true}}));enqueue(current.id,{seen:true});}setIndex(i=>i+1);
   }else if(request&&!result.nextCursor&&!result.provisional){waiting.current=null;notify('zEnd');setMotion('bounce-left');clearTimeout(motionTimer.current);motionTimer.current=setTimeout(()=>setMotion(''),150);}
   if(combined.length===existing.length&&(result.nextCursor||result.provisional))setFailed(true);
  }catch{if(live.current)setFailed(true);}
  finally{fetching.current=false;if(live.current)setLoading(false);}
 },[loadPage,end,enqueue,notify]);
 useEffect(()=>{if(seedReady&&seeded.current&&!end&&cards.length-index<=20&&!loading&&!failed)void refill();},[cards.length,index,seedReady,end,loading,failed,refill]);
 useEffect(()=>{if(!failed)return;const retry=()=>{if(navigator.onLine!==false){setFailed(false);void refill();}};window.addEventListener('online',retry);const timer=setTimeout(retry,3500);return()=>{window.removeEventListener('online',retry);clearTimeout(timer);};},[failed,refill,syncPending]);
 useEffect(()=>{if(!info)return;previousFocus.current=document.activeElement;infoRef.current?.focus();return()=>previousFocus.current?.focus?.();},[info]);
 const apply=(item,patch)=>{setStates(current=>({...current,[item.id]:{...current[item.id],...patch}}));enqueue(item.id,patch);};
 const vibrate=()=>{try{navigator.vibrate?.(10);}catch{}};
 const animate=(direction,done)=>{if(lock.current)return;lock.current=true;setDrag(0);setMotion(direction);vibrate();motionTimer.current=setTimeout(()=>{if(!live.current)return;done();setMotion('');lock.current=false;},window.matchMedia('(prefers-reduced-motion: reduce)').matches?0:150);};
 const navigate=direction=>{
  if(!job||lock.current||info)return;
  const decision=nextCardDecision(direction,index,cards.length,end);
  if(direction==='previous')waiting.current=null;
  if(decision==='start'){animate('bounce-right',()=>notify('zStart'));return;}
  if(decision==='end'){animate('bounce-left',()=>notify('zEnd'));return;}
  if(decision==='refill'){waiting.current={id:job.id,markSeen:true};void refill();notify('zLoading');return;}
  waiting.current=null;animate(direction,()=>{if(direction==='next')apply(job,{seen:true});setIndex(i=>i+(direction==='next'?1:-1));});
 };
 const mutate=action=>{
  if(!job||lock.current)return;
  waiting.current=null;
  const before={archived:!!local.archived,review_required:!!local.review_required,seen:!!local.seen};
  const patch=cardPatch(action,before);
  animate(action==='hide'?'next':'previous',()=>{
   apply(job,patch);
   notify(action==='hide'&&patch.archived?'zHidden':action==='save'&&patch.review_required?'zSaved':'zRestored',{job,before});
   if(index<cards.length-1)setIndex(i=>i+1);else if(!end){waiting.current={id:job.id,markSeen:false};void refill();}
  });
 };
 useEffect(()=>{
  const handler=e=>{
   if(e.repeat||e.ctrlKey||e.altKey||e.metaKey||info||document.querySelector('[aria-modal=true]')||e.target.closest?.('input,select,textarea,[contenteditable=true],[role=dialog]'))return;
   const key=e.key.toLowerCase();
   if(!['arrowleft','arrowright','i','s','h'].includes(key))return;
   e.preventDefault();if(key==='arrowleft')navigate('previous');if(key==='arrowright')navigate('next');if(key==='i'&&job){waiting.current=null;setInfo(true);}if(key==='s')mutate('save');if(key==='h')mutate('hide');
  };window.addEventListener('keydown',handler);return()=>window.removeEventListener('keydown',handler);
 });
 const titleLink=job&&/^https?:\/\//i.test(job.url||'');
 const infoRows=job?quickInfo({...job,contractLabel:contractLabelKey(job.contractType)?t(contractLabelKey(job.contractType)):job.contractType},t):[];
 const label=local.archived?t('zHidden'):local.review_required?t('zSaved'):local.seen?t('zSeen'):null;
 return <section className="zapping-deck" aria-label={t('triage')}>
 <div className="zapping-top"><button type="button" className="z-list" onClick={onExit}>{t('list')}</button><span>{t('cardProgress')} {job?index+1:0}/{cards.length}{!end?' +':''}</span><span role="status">{syncPending?t(syncError?'zSyncError':'zSync')+' '+syncPending:''}</span></div>
 <div className="zapping-grid">
 <aside className="z-queue"><h3>{t('upNext')}</h3>{cards.slice(index+1,index+6).map(item=><div key={item.id} className="z-queue-row"><div><strong>{item.title}</strong><small>{item.company}</small></div><b>{item.fit??'—'}%</b></div>)}</aside>
 <div className="zapping-center">
 {job?<article ref={cardRef} data-testid="triage-card" tabIndex={0} className="z-card" data-motion={motion||undefined} style={drag?{transform:'translateX('+Math.max(-90,Math.min(90,drag))+'px) rotate('+Math.max(-6,Math.min(6,drag/15))+'deg)',transition:'none'}:undefined}
 onPointerDown={e=>{if(!e.isPrimary||e.button!==0||lock.current||e.target.closest('a,button'))return;pointer.current={id:e.pointerId,x:e.clientX,y:e.clientY,time:e.timeStamp};e.currentTarget.setPointerCapture?.(e.pointerId);}}
 onPointerMove={e=>{const p=pointer.current;if(p?.id===e.pointerId)setDrag(e.clientX-p.x);}}
 onPointerCancel={()=>{pointer.current=null;setDrag(0);}} onLostPointerCapture={()=>{pointer.current=null;setDrag(0);}}
 onPointerUp={e=>{const p=pointer.current;pointer.current=null;setDrag(0);if(p?.id!==e.pointerId)return;const direction=zappingGesture(e.clientX-p.x,e.clientY-p.y,e.timeStamp-p.time);if(direction)navigate(direction);}}>
 <div className="z-card-head"><span className="b-company-mark">{job.initial||'?'}</span><div className="b-fit-ring" style={{'--fit-color':job.fit>=threshold?'#4ade80':'#fbbf24','--fit-progress':Math.max(0,Math.min(100,Number(job.fit)||0))+'%'}}><strong>{job.fit??'—'}</strong><small>FIT</small></div></div>
 {label&&<span className="z-state">{label}</span>}
 <h2>{titleLink?<a href={job.url} target="_blank" rel="noopener noreferrer">{job.title}</a>:job.title}</h2><p className="z-company">{job.company} · {job.location}</p>
 <p className="z-meta">{t(({Remote:'remote',Hybrid:'hybrid',Onsite:'onsite'})[job.mode]||'unknown')} · {contractLabelKey(job.contractType)?t(contractLabelKey(job.contractType)):t('unspecified')}</p>
 <p>{t('eligibility')}: {t(job.eligibilityState==='ELIGIBLE'?'eligible':job.eligibilityState==='INELIGIBLE'?'ineligible':'unknown')}</p>
 <p className="z-description">{job.description}</p><small>{t('zInstructions')}</small></article>:<div role="status" className="z-card">{end?t('triageDone'):t('loadingJobs')}</div>}
 <div className="z-arrows"><button type="button" disabled={!job} onClick={()=>navigate('previous')} aria-label={t('zPrevious')}>←</button><button type="button" disabled={!job} onClick={()=>navigate('next')} aria-label={t('zNext')}>→</button></div>
 <div className="z-actions"><button type="button" disabled={!job} onClick={()=>mutate('hide')} className="z-hide"><span>×</span>{t(local.archived?'zRestore':'zHide')}</button><button type="button" disabled={!job} onClick={()=>{waiting.current=null;setInfo(true);}} className="z-info"><span>ℹ</span>{t('zInfo')}</button><button type="button" disabled={!job} onClick={()=>{waiting.current=null;onDetails({...job,archivedAt:local.archived?'local':null,reviewRequired:!!local.review_required});}} className="z-details"><span>↑</span>{t('details')}</button><button type="button" disabled={!job} onClick={()=>mutate('save')} className="z-save"><span>✓</span>{t(local.review_required?'zUnsave':'zSave')}</button></div>
 </div><aside className="z-facts"><h3>{t('quickDetails')}</h3>{infoRows.map(([name,value])=><p key={name}><strong>{name}</strong><span>{value}</span></p>)}</aside>
 </div>
 {message&&<div className="z-snackbar" role="status">{t(message.key)} {message.undo&&<button type="button" onClick={()=>{apply(message.undo.job,message.undo.before);setMessage(null);}}>{t('undo')}</button>}</div>}
 {failed&&<div role="status" className="z-network">{t('zNetwork')} <button type="button" onClick={()=>{setFailed(false);void refill();}}>{t('next')}</button></div>}
 {info&&job&&<div className="z-sheet-overlay" onClick={()=>setInfo(false)}><section ref={infoRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label={t('zInfo')} className="z-sheet" onClick={e=>e.stopPropagation()} onKeyDown={e=>{if(e.key==='Escape')setInfo(false);if(e.key==='Tab'){e.preventDefault();e.currentTarget.querySelector('button')?.focus();}}} onTouchStart={e=>{infoStart.current=e.currentTarget.scrollTop===0?e.touches[0].clientY:null;}} onTouchEnd={e=>{if(infoStart.current!==null&&e.changedTouches[0].clientY-infoStart.current>65)setInfo(false);infoStart.current=null;}}><button type="button" onClick={()=>setInfo(false)}>{t('close')} ×</button>{infoRows.map(([name,value])=><p key={name}><strong>{name}:</strong> {value}</p>)}</section></div>}
 </section>;
}
