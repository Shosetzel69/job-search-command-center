import assert from 'node:assert/strict';
import test from 'node:test';
import {executeSchedulerTick,runSchedulerTick,verifySchedulerCaller,handleSchedulerTick,SCHEDULER_TICK_PATH} from '../src/scheduler-control.js';
import {scheduledRefresh} from '../src/admin-refresh.js';
import {dispatchWorkflow} from '../src/runtime-gcp.js';
import {saveSchedulerConfig} from '../src/multiuser-repository.js';
import {SCHEDULER_AUDIENCE} from '../src/scheduler-calendar.js';
const schedulerEnv={APP_ENV:'dev',JSCC_RUNTIME_BACKEND:'gcp',GCP_PROJECT_ID:'jscc-dev',
 GCP_REGION:'europe-west1',GCP_RUNTIME_BUCKET:'jscc-dev-runtime-828902654738',
 GCP_SEARCH_JOB:'jscc-search-dev',SEARCH_MODE:'disabled',JSCC_DEV_SCHEDULER_ENABLED:'true',
 JSCC_DEV_SCHEDULER_CALLER_SUB:'123456789012345678901'};


test('OFF and not-due ticks never invoke Refresh or finish',async()=>{
 for(const reason of ['OFF','NOT_DUE','ACTIVATION_BLOCKED']) {
   const result=await executeSchedulerTick({claim:async()=>({outcome:'NO_OP',reason}),refresh:async()=>{throw Error('unexpected refresh');},finish:async()=>{throw Error('unexpected finish');}});
   assert.equal(result.reason,reason);
 }
});
test('one committed slot invokes shared refresh once; repeat does not dispatch',async()=>{
 let claimed=false, refreshes=0, finishes=0;
 const slot='2026-12-08T16:00:00.000Z';
 const deps={claim:async()=>{if(claimed)return {outcome:'NO_OP',reason:'NOT_DUE'};claimed=true;return {outcome:'DUE',slot};},
  refresh:async()=>{refreshes++;return {outcome:'STARTED_RUN',run_id:'run-fixture'};},
  finish:async(s,r)=>{finishes++;assert.equal(s,slot);assert.equal(r.run_id,'run-fixture');}};
 const results=await Promise.all([executeSchedulerTick(deps),executeSchedulerTick(deps)]);
 assert.equal(refreshes,1);assert.equal(finishes,1);
 assert.deepEqual(results.map(r=>r.outcome).sort(),['NO_OP','STARTED_RUN']);
});
test('unknown dispatch is recorded without retry',async()=>{
 let finished;
 const result=await executeSchedulerTick({claim:async()=>({outcome:'DUE',slot:'slot'}),refresh:async markDispatchStarted=>{markDispatchStarted();throw Error('ambiguous dispatch');},finish:async(_,r)=>{finished=r;}});
 assert.equal(result.outcome,'DISPATCH_UNKNOWN');
 assert.equal(finished.reason,'RECONCILIATION_REQUIRED');
});
test('scheduled control remains disabled and PROD is rejected before database access',async()=>{
 const bomb=()=>{throw Error('unexpected dependency call');};
 assert.equal((await runSchedulerTick({APP_ENV:'prod',JSCC_RUNTIME_BACKEND:'gcp'},{db:{query:bomb,connect:bomb}})).reason,'ENVIRONMENT_NOT_AUTHORIZED');
 assert.equal((await scheduledRefresh({APP_ENV:'dev',JSCC_RUNTIME_BACKEND:'gcp'},{aggregateScopes:bomb,dispatch:bomb})).reason,'SCHEDULER_NOT_AUTHORIZED');
 await assert.rejects(dispatchWorkflow({APP_ENV:'dev'},{appEnv:'dev'},'scheduled',true,'policy',null),{status:403});
});


test('F03: an atomically recorded stale skip never refreshes or finishes a second time',async()=>{
 const decision={outcome:'SKIPPED_STALE',reason:'GRACE_EXPIRED',slot:'2026-12-07T06:00:00.000Z'};
 const result=await executeSchedulerTick({claim:async()=>decision,refresh:async()=>{throw Error('must not dispatch');},finish:async()=>{throw Error('already recorded');}});
 assert.deepEqual(result,decision);
});
test('F04: planning failure is distinct from uncertain dispatch and consumes the slot',async()=>{
 let finished;
 const result=await executeSchedulerTick({claim:async()=>({outcome:'DUE',slot:'slot'}),refresh:async()=>{throw Error('planning failed');},finish:async(_,r)=>{finished=r;}});
 assert.equal(result.outcome,'FAILED_PRE_DISPATCH');
 assert.equal(finished.reason,'REFRESH_PREPARATION_FAILED');
});
test('F05: OFF tick reads without row locks or maintenance network access',async()=>{
 const db={query:async sql=>{assert.doesNotMatch(sql,/FOR UPDATE/i);return {rows:[{enabled:false}]};},connect:async()=>{throw Error('must not lock rows');}};
 const result=await runSchedulerTick(schedulerEnv,{db});
 assert.deepEqual(result,{outcome:'NO_OP',reason:'OFF'});
});

const tickRequest=(init={},query='')=>new Request('https://fixture.invalid'+SCHEDULER_TICK_PATH+query,{method:'POST',headers:{Authorization:'Bearer fixture'},...init});
test('OIDC identity pinned independently of browser auth and scheduler headers',async()=>{
 const good={sub:schedulerEnv.JSCC_DEV_SCHEDULER_CALLER_SUB,aud:SCHEDULER_AUDIENCE};
 const verify=async(_token,_keys,options)=>{
   assert.equal(options.audience,SCHEDULER_AUDIENCE);assert.deepEqual(options.algorithms,['RS256']);
   assert.deepEqual(options.requiredClaims,['sub','iat','exp']);return {payload:good};
 };
 assert.equal(await verifySchedulerCaller(tickRequest(),schedulerEnv,verify),true);
 for(const headers of [{},{'X-CloudScheduler':'true'},{Authorization:'Bearer fixture',Cookie:'session=example'},{Authorization:'Bearer fixture',Origin:'https://fixture.invalid'}]){
   assert.equal(await verifySchedulerCaller(tickRequest({headers}),schedulerEnv,verify),false);
 }
 for(const payload of [{...good,sub:'999'},{...good,aud:'wrong'},{...good,aud:[SCHEDULER_AUDIENCE]}]){
   assert.equal(await verifySchedulerCaller(tickRequest(),schedulerEnv,async()=>({payload})),false);
 }
 assert.equal(await verifySchedulerCaller(tickRequest(),schedulerEnv,async()=>{throw Error('expired');}),false);
});
test('tick route denies wrong env/method/caller/query before DB, returns sanitized result',async()=>{
 let calls=0;
 const deps={authorize:async()=>true,tick:async()=>{calls++;return {outcome:'STARTED_RUN',run_id:'fixture',scopes:[{private:'never-return'}]};}};
 for(const [request,environment,dependencies,status] of [
   [tickRequest(),{},deps,404],
   [tickRequest({method:'GET'}),schedulerEnv,deps,405],
   [tickRequest(),schedulerEnv,{...deps,authorize:async()=>false},403],
   [tickRequest({},'?scope=all'),schedulerEnv,deps,400]
 ]){
   assert.equal((await handleSchedulerTick(request,environment,dependencies)).status,status);
 }
 assert.equal(calls,0);
 const result=await handleSchedulerTick(tickRequest(),schedulerEnv,deps);
 assert.equal(result.status,200);assert.deepEqual(await result.json(),{outcome:'STARTED_RUN',reason:null,slot:null,run_id:'fixture'});
 assert.equal(calls,1);
});
test('ADMIN save persists enabled and disabled without dispatch; other callers and unconfigured runtime cannot activate',async()=>{
 let row={enabled:false,schedule_expression:null,timezone:'Europe/Bucharest',state:{}},writes=0;
 const db={query:async()=>({rows:[row]}),connect:async()=>({release(){},query:async(sql,params)=>{
   if(sql.includes('INSERT INTO scheduler_config')){
     writes++;assert.match(sql,/enabled=EXCLUDED.enabled/);
     row={...row,schedule_expression:params[0],timezone:params[1],enabled:params[2]};
   }
   return {rows:[]};
 }})};
 const deps={db,maintenanceActive:async()=>false};
 const payload={enabled:true,timezone:'Europe/Bucharest',calendar:{days:[1],times:['08:00']}};
 await assert.rejects(saveSchedulerConfig({role:'USER'},payload,schedulerEnv,deps),{status:403});
 await assert.rejects(saveSchedulerConfig({role:'ADMIN'},payload,{...schedulerEnv,JSCC_DEV_SCHEDULER_ENABLED:'false'},deps),{status:409});
 await assert.rejects(saveSchedulerConfig({role:'ADMIN'},payload,{...schedulerEnv,APP_ENV:'prod'},deps),{status:403});
 assert.equal(writes,0);
 assert.equal((await saveSchedulerConfig({role:'ADMIN'},payload,schedulerEnv,deps)).enabled,true);
 const disabled=await saveSchedulerConfig({role:'ADMIN'},{...payload,enabled:false},schedulerEnv,deps);
 assert.equal(disabled.enabled,false);assert.equal(disabled.next_run_at,null);assert.equal(writes,2);
});
