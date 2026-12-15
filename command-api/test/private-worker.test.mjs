import test from 'node:test';
import assert from 'node:assert/strict';
import {privateWorkerPlan,runPrivateWorker,reservePrivateWorkerBudget} from '../src/private-worker.js';
import inventory from '../../data/dq01-wp6-candidates.json' with {type:'json'};
const user='11111111-1111-4111-8111-111111111111',profile='22222222-2222-4222-8222-222222222222';
const grant={source_id:24,scope:'PRIVATE_OWNER_ONLY',review_status:'APPROVED',method:'PUBLIC_HTML',evidence:'synthetic only',retention_days:7};
const env={APP_ENV:'dev',GCP_PROJECT_ID:'jscc-dev',JSCC_RUNTIME_BACKEND:'gcp',RUN_TRIGGER:'scheduled',
 JSCC_PRIVATE_SCHEMA_LIFECYCLE_ENABLED:'true',JSCC_PRIVATE_ACQUISITION_ENABLED:'true',
 JSCC_PRIVATE_FEED_OWNER_USER_ID:user,JSCC_PRIVATE_FEED_OWNER_PROFILE_ID:profile,
 JSCC_PRIVATE_SOURCE_POLICY_JSON:JSON.stringify({enabled:true,owner_user_id:user,owner_profile_id:profile,grants:[grant]})};
const fixture={candidates:[{id:24,name:'Mund Consulting',method:'PUBLIC_HTML',enabled:true,permission:'APPROVED_PRIVATE',
 adapter_status:'VERIFIED_RUNTIME',operational_readiness:{live_verified:true,activation_authorized:true}}]};
test('real inventory cannot activate even with a synthetic grant',async()=>{
 assert.equal(privateWorkerPlan(env,inventory),null);
 assert.equal((await runPrivateWorker(env,inventory,{db:{query:()=>assert.fail('DB')}})).reason,'NOT_AUTHORIZED');
 assert.equal(privateWorkerPlan({...env,APP_ENV:'prod'},fixture),null);
 assert.equal(privateWorkerPlan({...env,RUN_TRIGGER:'manual-ui'},fixture),null);
});
test('worker forwards only private batch after exact owner and durable reservation',async()=>{
 const calls=[];
 const result=await runPrivateWorker(env,fixture,{db:{query:async()=>({rows:[{database:'jobsearch_dev'}]})},
 resolve:async()=>({result:'FOUND',user_id:user,profile_id:profile,status:'ACTIVE'}),
 reserve:async()=>{calls.push('reserve');return true;},collect:async request=>{calls.push('collect');assert.equal(request.source_id,24);
 assert.equal('owner_user_id' in request,false);return {source_id:24,storage:'PRIVATE_OWNER_ONLY',records:[]};},
 acquire:async(input,{collect})=>{assert.equal(input.auth.profile_id,profile);return collect({sourceId:24,method:'PUBLIC_HTML'});}});
 assert.deepEqual(calls,['reserve','collect']);assert.equal(result.storage,'PRIVATE_OWNER_ONLY');
});
test('budget refusal prevents collection',async()=>{
 await assert.rejects(runPrivateWorker(env,fixture,{db:{query:async()=>({rows:[{database:'jobsearch_dev'}]})},
 resolve:async()=>({result:'FOUND',user_id:user,profile_id:profile,status:'ACTIVE'}),reserve:async()=>false,
 collect:()=>assert.fail('network'),acquire:async(input,{collect})=>collect({sourceId:24,method:'PUBLIC_HTML'})}),/PRIVATE_BUDGET_NOT_AVAILABLE/);
});
test('durable budget is conditional and fail closed',async()=>{
 assert.equal(await reservePrivateWorkerBudget({query:async sql=>{assert.match(sql,/3600000/);assert.match(sql,/ELSE false/);return {rowCount:0};}}),false);
});
