import { getPool, withTransaction } from './db/pool.js';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { evaluateSchedulerTick, schedulerActivationAllowed, SCHEDULER_AUDIENCE } from './scheduler-calendar.js';
import { scheduledRefresh } from './admin-refresh.js';
import { devPurgeActive } from './runtime-gcp.js';
import {runPrivateRetention} from './private-retention.js';

function devGcp(env) {
  return env.APP_ENV==='dev' && env.JSCC_RUNTIME_BACKEND==='gcp';
}
async function claimSlot(env, now, db) {
  // Read without row locks first. OFF/not-due and stale slots need no GCS read.
  const snapshot=(await db.query(
    `SELECT c.enabled,c.schedule_expression,c.timezone,c.updated_at,s.state
       FROM scheduler_config c JOIN scheduler_state s ON s.singleton=true
      WHERE c.singleton=true`
  )).rows?.[0];
  if(!snapshot) return {outcome:'NO_OP',reason:'SCHEDULER_STATE_MISSING'};
  const preliminary=evaluateSchedulerTick(snapshot,now,schedulerActivationAllowed(env));
  if(!['DUE','SKIPPED_STALE'].includes(preliminary.outcome)) return preliminary;
  if(preliminary.outcome==='DUE'&&await devPurgeActive(env)) {
    return {outcome:'NO_OP',reason:'MAINTENANCE_ACTIVE'};
  }
  // Re-evaluate the exact candidate under locks; GCP dispatch still owns
  // the shared heavy-search generation lock if maintenance starts meanwhile.
  return withTransaction(async tx=>{
    const config=(await tx.query(
      'SELECT enabled,schedule_expression,timezone,updated_at FROM scheduler_config WHERE singleton=true FOR UPDATE'
    )).rows?.[0];
    const state=(await tx.query('SELECT state FROM scheduler_state WHERE singleton=true FOR UPDATE')).rows?.[0];
    if(!config||!state) return {outcome:'NO_OP',reason:'SCHEDULER_STATE_MISSING'};
    const decision=evaluateSchedulerTick({...config,state:state.state},now,schedulerActivationAllowed(env));
    if(!['DUE','SKIPPED_STALE'].includes(decision.outcome)) return decision;
    if(decision.outcome!==preliminary.outcome||decision.slot!==preliminary.slot) {
      return {outcome:'NO_OP',reason:'SLOT_CHANGED'};
    }
    const control={...state.state?.scheduler_control,last_claimed_slot:decision.slot,
      last_outcome:decision.outcome==='DUE'?'CLAIMED':'SKIPPED_STALE'};
    if(decision.outcome==='SKIPPED_STALE') {
      control.last_skipped_at=decision.slot;
      control.last_reason=decision.reason;
    }
    await tx.query(
      "UPDATE scheduler_state SET state=jsonb_set(state,'{scheduler_control}',$1::jsonb,true),updated_at=now() WHERE singleton=true",
      [JSON.stringify(control)]
    );
    return decision;
  },{env,db});
}
async function finishSlot(env, slot, result, now, db) {
  const patch={last_outcome:result.outcome,last_reason:result.reason??null};
  if(result.outcome==='STARTED_RUN') {
    patch.last_started_at=now.toISOString();
    patch.last_run_id=result.run_id??null;
  } else if(result.outcome!=='DISPATCH_UNKNOWN') {
    patch.last_skipped_at=slot;
  }
  await db.query(
    `UPDATE scheduler_state
        SET state=jsonb_set(state,'{scheduler_control}',
          COALESCE(state->'scheduler_control','{}'::jsonb) || $2::jsonb,true),updated_at=now()
      WHERE singleton=true AND state->'scheduler_control'->>'last_claimed_slot'=$1`,
    [slot,JSON.stringify(patch)]
  );
}
// Claim must durably commit before any dispatch; a failed/unknown outcome never
// releases the slot for retry. The shared planner owns heavy-run admission.
export async function executeSchedulerTick({claim,refresh,finish}) {
  const decision=await claim();
  if(decision.outcome!=='DUE') return decision;
  let result;
  let dispatchStarted=false;
  try {
    result=await refresh(()=>{dispatchStarted=true;});
  } catch {
    result=dispatchStarted
      ? {outcome:'DISPATCH_UNKNOWN',reason:'RECONCILIATION_REQUIRED'}
      : {outcome:'FAILED_PRE_DISPATCH',reason:'REFRESH_PREPARATION_FAILED'};
  }
  if(result?.outcome==='STARTED_RUN'&&!result.run_id) {
    result={outcome:'DISPATCH_UNKNOWN',reason:'RUN_ID_MISSING'};
  }
  if(!['STARTED_RUN','JOINED_EXISTING_RUN','REUSED_CORPUS','BLOCKED_BY_POLICY','DISPATCH_UNKNOWN','FAILED_PRE_DISPATCH'].includes(result?.outcome)) {
    result={outcome:'DISPATCH_UNKNOWN',reason:'INVALID_REFRESH_OUTCOME'};
  }
  await finish(decision.slot,result);
  return {...result,slot:decision.slot};
}

// Shared scheduler control; the only HTTP entry point is the scoped OIDC handler below.
export async function runSchedulerTick(env=process.env,{now=new Date(),db,retention=runPrivateRetention}={}) {
  if(!devGcp(env)) return {outcome:'NO_OP',reason:'ENVIRONMENT_NOT_AUTHORIZED'};
  if(!schedulerActivationAllowed(env)) return {outcome:'NO_OP',reason:'ACTIVATION_BLOCKED'};
  const pool=db??getPool(env);
  // Retention is independently gated and idempotent; never block shared dispatch.
  try { await retention(env,{now,db:pool}); } catch { console.error(JSON.stringify({event:'private_retention',status:'FAILED'})); }
  return executeSchedulerTick({
    claim:()=>claimSlot(env,now,pool),
    refresh:onDispatchStart=>scheduledRefresh(env,{onDispatchStart}),
    finish:(slot,result)=>finishSlot(env,slot,result,new Date(),pool),
  });
}

// The service can serve a public SPA. Authenticate the machine caller here,
// independently of browser sessions; never treat Scheduler headers as identity.
export const SCHEDULER_TICK_PATH='/admin/dev/scheduler/tick';
const schedulerJwks=createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'));
const tickReply=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{
  'content-type':'application/json','cache-control':'no-store'
}});
export async function verifySchedulerCaller(request,env,verify=jwtVerify) {
  if(!schedulerActivationAllowed(env)||request.headers.has('Origin')||request.headers.has('Cookie'))return false;
  const token=request.headers.get('Authorization')?.match(/^Bearer ([^\s]+)$/)?.[1];
  if(!token||token.length>8192)return false;
  try {
    const {payload}=await verify(token,schedulerJwks,{
      issuer:['https://accounts.google.com','accounts.google.com'],
      audience:SCHEDULER_AUDIENCE,algorithms:['RS256'],requiredClaims:['sub','iat','exp'],maxTokenAge:'1h'
    });
    return payload.sub===env.JSCC_DEV_SCHEDULER_CALLER_SUB&&payload.aud===SCHEDULER_AUDIENCE;
  }catch{return false;}
}
export async function handleSchedulerTick(request,env,{authorize=verifySchedulerCaller,tick=runSchedulerTick}={}) {
  if(!schedulerActivationAllowed(env))return tickReply({error:'not_found'},404);
  if(request.method!=='POST')return tickReply({error:'method_denied'},405);
  if(!(await authorize(request,env)))return tickReply({error:'forbidden'},403);
  const url=new URL(request.url);
  if(url.pathname!==SCHEDULER_TICK_PATH||url.search)return tickReply({error:'invalid_tick'},400);
  // No request-provided time, scope, profile, source or execution mode.
  try {
    const result=await tick(env);
    const receipt={outcome:result.outcome,reason:result.reason??null,slot:result.slot??null,run_id:result.run_id??null};
    console.log(JSON.stringify({event:'scheduler_tick',...receipt}));
    return tickReply(receipt);
  }catch {
    console.error(JSON.stringify({event:'scheduler_tick',outcome:'ERROR'}));
    return tickReply({error:'scheduler_tick_failed'},503);
  }
}
