import { getPool, withTransaction } from './db/pool.js';
import { evaluateSchedulerTick } from './scheduler-calendar.js';
import { scheduledRefresh } from './admin-refresh.js';
import { devPurgeActive } from './runtime-gcp.js';

function devGcp(env) {
  return env.APP_ENV==='dev' && env.JSCC_RUNTIME_BACKEND==='gcp';
}
async function claimSlot(env, now, db) {
  return withTransaction(async tx=>{
    const config=(await tx.query(
      'SELECT enabled,schedule_expression,timezone,updated_at FROM scheduler_config WHERE singleton=true FOR UPDATE'
    )).rows?.[0];
    const state=(await tx.query('SELECT state FROM scheduler_state WHERE singleton=true FOR UPDATE')).rows?.[0];
    if(!config||!state) return {outcome:'NO_OP',reason:'SCHEDULER_STATE_MISSING'};
    const decision=evaluateSchedulerTick({...config,state:state.state},now);
    if(decision.outcome!=='DUE') return decision;
    if(await devPurgeActive(env)) return {outcome:'NO_OP',reason:'MAINTENANCE_ACTIVE'};
    const control={...state.state?.scheduler_control,last_claimed_slot:decision.slot,last_outcome:'CLAIMED'};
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
  try {
    result=await refresh();
  } catch {
    result={outcome:'DISPATCH_UNKNOWN',reason:'RECONCILIATION_REQUIRED'};
  }
  if(result?.outcome==='STARTED_RUN'&&!result.run_id) {
    result={outcome:'DISPATCH_UNKNOWN',reason:'RUN_ID_MISSING'};
  }
  if(!['STARTED_RUN','JOINED_EXISTING_RUN','REUSED_CORPUS','BLOCKED_BY_POLICY','DISPATCH_UNKNOWN'].includes(result?.outcome)) {
    result={outcome:'DISPATCH_UNKNOWN',reason:'INVALID_REFRESH_OUTCOME'};
  }
  await finish(decision.slot,result);
  return {...result,slot:decision.slot};
}

// Internal only. No HTTP, Cloud Scheduler or service account wiring in this slice.
export async function runSchedulerTick(env=process.env,{now=new Date(),db}={}) {
  if(!devGcp(env)) return {outcome:'NO_OP',reason:'ENVIRONMENT_NOT_AUTHORIZED'};
  const pool=db??getPool(env);
  return executeSchedulerTick({
    claim:()=>claimSlot(env,now,pool),
    refresh:()=>scheduledRefresh(env),
    finish:(slot,result)=>finishSlot(env,slot,result,new Date(),pool),
  });
}
