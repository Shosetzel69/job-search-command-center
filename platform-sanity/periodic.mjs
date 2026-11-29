import {registry} from './registry.mjs';
import {createEngine} from './engine.mjs';
import {createGitHubAdapter} from './github.mjs';
const engine=createEngine(registry), DAY=86400000;
const controls=registry.filter(c=>['daily','weekly','monthly','quarterly'].includes(c.cadence));
const resource={S16:'github-dev',S17:'jscc-dev',S18:'jscc-dev',S19:'jscc-dev',S20:'jscc-search-dev',S21:'github-dev',S22:'github-dev',S23:'jscc-dev',S24:'jscc-dev-workspace-manager',S25:'jscc-dev',S26:'jscc-dev',S27:'jscc-dev',S28:'github-dev',S29:'jscc-dev',S30:'jscc-dev',S31:'jscc-dev',S32:'jscc-dev'};
const trends=new Set(['reliability_trend','cost_anomaly','workflow_fanout','utilization','metered_cost_period','unit_cost_denominator','comparable_effort','gate_preservation']);
const unavailable=new Set(['MISSING','EXPIRED','FORBIDDEN','NOT_FOUND','TIMEOUT','TRUNCATED','SKIPPED','CANCELLED','INCOMPLETE','MISMATCH']);
const stateOrder=['BLOCKED','UNKNOWN','WARN','PASS'];
const obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const only=(x,ks)=>obj(x)&&Object.keys(x).every(k=>ks.includes(k));
const iso=t=>new Date(t).toISOString();
export function windows(asOf){
 const now=engine.time(asOf);if(!Number.isFinite(now))throw Error('INVALID_AS_OF');
 const d=new Date(now),y=d.getUTCFullYear(),m=d.getUTCMonth(),day=Date.UTC(y,m,d.getUTCDate()),week=day-((d.getUTCDay()+6)%7)*DAY;
 const th=new Date(week+3*DAY),wy=th.getUTCFullYear(),wn=Math.ceil(((th-Date.UTC(wy,0,1))/DAY+1)/7);
 const def=(period,start,trendStart)=>({period,window_start:iso(start),window_end:iso(now),trend_start:iso(trendStart),trend_end:iso(day),scope:'DEV'});
 return {daily:def(iso(day).slice(0,10),now-DAY,day-DAY),weekly:def(`${wy}-W${String(wn).padStart(2,'0')}`,now-7*DAY,week),monthly:def(`${y}-${String(m+1).padStart(2,'0')}`,Date.UTC(y,m,1),Date.UTC(y,m,1)),quarterly:def(`${y}-Q${Math.floor(m/3)+1}`,Date.UTC(y,Math.floor(m/3)*3,1),Date.UTC(y,Math.floor(m/3)*3,1))};
}
export function collectPeriodic(input){
 if(!only(input,['scope','evaluated_at','main_sha','records','history','chat_snapshot'])||input.scope!=='DEV'||typeof input.main_sha!=='string'||!(/^[0-9a-f]{40}$/).test(input.main_sha)||!Array.isArray(input.records)||input.records.length>1024||!Array.isArray(input.history)||input.history.length>256)throw Error('INVALID_PERIODIC_INPUT');
 const w=windows(input.evaluated_at),now=engine.time(input.evaluated_at),targets={},evidence=[],diagnostics=[],history=[];
 for(const c of controls)targets[c.control_id]={scope:'DEV',resource:resource[c.control_id],period:w[c.cadence].period,...(c.control_id==='S16'?{sha:input.main_sha}:{})};
 const index=new Map(controls.map(c=>[c.control_id,c]));
 function inspect(r){
  if(!only(r,['scope','control_id','predicate','resource','observed_at','outcome','complete','refs','reason','coverage_start','coverage_end'])||r.scope!=='DEV'||!index.has(r.control_id)||r.control_id==='S16'||!index.get(r.control_id).predicates.includes(r.predicate)||r.resource!==resource[r.control_id]||!Array.isArray(r.refs)||!r.refs.length||r.refs.length>12||!r.refs.every(engine.safeRef)||typeof r.complete!=='boolean'||!['PASS','WARN','FAIL','UNAVAILABLE'].includes(r.outcome))throw Error('INVALID_SOURCE_RECORD');
  const c=index.get(r.control_id),window=w[c.cadence],at=engine.time(r.observed_at),isTrend=trends.has(r.predicate),a=engine.time(r.coverage_start),b=engine.time(r.coverage_end);
  const refs=[...new Set(r.refs)].sort(),t=targets[r.control_id];
  const record={control_id:r.control_id,predicate:r.predicate,scope:'DEV',resource:r.resource,period:window.period,observed_at:Number.isFinite(at)?iso(at):null,refs,disposition:'UNAVAILABLE',reason:'INCOMPLETE'};
  if(!Number.isFinite(at)||at>now){record.reason='INVALID_OR_FUTURE_TIME';}
  else if(at<engine.time(window.window_start)){record.reason='STALE';}
  else if(r.outcome==='UNAVAILABLE'){record.reason=unavailable.has(r.reason)?r.reason:'INCOMPLETE';}
  else if(!r.complete){record.reason='TRUNCATED';}
  else if(r.reason!==undefined){record.reason='INVALID_OUTCOME_REASON';}
  else if(isTrend&&(!Number.isFinite(a)||!Number.isFinite(b)||a>=b||b>at||engine.time(window.trend_start)>=engine.time(window.trend_end)||a!==engine.time(window.trend_start)||b!==engine.time(window.trend_end))){record.reason='INCOMPLETE_WINDOW';}
  else if(!isTrend&&(r.coverage_start!==undefined||r.coverage_end!==undefined)){record.reason='UNEXPECTED_WINDOW';}
  else {record.disposition='ADMITTED';record.reason=null;record.coverage_start=isTrend?iso(a):null;record.coverage_end=isTrend?iso(b):null;evidence.push({control_id:r.control_id,predicate:r.predicate,target:t,observed_at:iso(at),outcome:r.outcome,source:'operator-attestation',refs});}
  diagnostics.push(record);
 }
 for(const r of input.records)inspect(r);
 // Incomplete or contradictory exports for the same predicate must not be silently hidden by a PASS.
 const gaps=new Set(diagnostics.filter(d=>d.disposition!=='ADMITTED').map(d=>d.control_id+':'+d.predicate));
 for(const d of diagnostics.filter(d=>d.disposition==='ADMITTED'&&gaps.has(d.control_id+':'+d.predicate))){
  evidence.push({control_id:d.control_id,predicate:d.predicate,target:targets[d.control_id],observed_at:d.observed_at,outcome:'UNAVAILABLE',source:'operator-attestation',refs:d.refs,reason:'INCOMPLETE'});
 }
 if(input.chat_snapshot!==undefined){
  const es=createGitHubAdapter(engine).adapt(targets,{scope:'DEV',evaluated_at:input.evaluated_at,chat_snapshot:input.chat_snapshot});
  if(es.length){
   const at=engine.time(es[0].observed_at),reason=at>now?'INVALID_OR_FUTURE_TIME':at<engine.time(w.daily.window_start)?'STALE':null;
   if(!reason)evidence.push(...es);
   diagnostics.push({control_id:'S16',predicate:'snapshot_freshness',scope:'DEV',resource:resource.S16,period:w.daily.period,observed_at:es[0].observed_at,refs:es[0].refs,disposition:reason?'UNAVAILABLE':'ADMITTED',reason});
  }
  else diagnostics.push({control_id:'S16',predicate:'snapshot_freshness',scope:'DEV',resource:resource.S16,period:w.daily.period,observed_at:null,refs:[],disposition:'UNAVAILABLE',reason:'SNAPSHOT_UNVERIFIED_OR_EXPIRED'});
 }
 // Historical finding references are context, never converted to observations or current verdicts.
 for(const h of input.history){
  if(!only(h,['scope','control_id','finding','recorded_at','ref'])||h.scope!=='DEV'||!index.has(h.control_id)||typeof h.finding!=='string'||!/^F\d{2}(?:\/F\d{2})*$/.test(h.finding)||!Number.isFinite(engine.time(h.recorded_at))||engine.time(h.recorded_at)>now||!engine.safeRef(h.ref))throw Error('INVALID_HISTORY');
  history.push({...h,disposition:'HISTORICAL_CONTEXT_ONLY'});
 }
 const result=engine.evaluate({scope:'DEV',action:'observe',evaluated_at:input.evaluated_at,targets,evidence});
 const periodic=result.controls.filter(c=>index.has(c.control_id));
 const summaries=Object.entries(w).map(([cadence,window])=>{const cs=periodic.filter(c=>c.cadence===cadence);return {cadence,...window,status:stateOrder.find(s=>cs.some(c=>c.status===s))??'UNKNOWN',counts:Object.fromEntries(stateOrder.map(s=>[s,cs.filter(c=>c.status===s).length])),control_ids:cs.map(c=>c.control_id),evidence_refs:[...new Set(cs.flatMap(c=>c.evidence_refs))].sort()};});
 return {contract_version:'1.0',scope:'DEV',mode:'ON_DEMAND_SHADOW',main_sha:input.main_sha,evaluated_at:input.evaluated_at,periodic_status:stateOrder.find(s=>periodic.some(c=>c.status===s))??'UNKNOWN',counts:Object.fromEntries(stateOrder.map(s=>[s,periodic.filter(c=>c.status===s).length])),windows:summaries,controls:periodic,source_diagnostics:diagnostics,history,platform:result,cost_incremental:'UNKNOWN',automation_enabled:false};
}
