import assert from 'node:assert/strict';
import test from 'node:test';
import {executeSchedulerTick,runSchedulerTick} from '../src/scheduler-control.js';
import {scheduledRefresh} from '../src/admin-refresh.js';
import {dispatchWorkflow} from '../src/runtime-gcp.js';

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
 const result=await runSchedulerTick({APP_ENV:'dev',JSCC_RUNTIME_BACKEND:'gcp'},{db});
 assert.deepEqual(result,{outcome:'NO_OP',reason:'OFF'});
});
