import test from 'node:test';
import assert from 'node:assert/strict';
import {privateWorkerPlan,runPrivateWorker,reservePrivateWorkerBudget} from '../src/private-worker.js';
import inventory from '../../data/dq01-wp6-candidates.json' with {type:'json'};
const ready=async()=>({status:'ok',tenant_tables:[{table:'private_source_posting',present:true,tenant_id_ready:true}]});
const notPurging=async()=>false;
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
 resolve:async()=>({result:'FOUND',user_id:user,profile_id:profile,status:'ACTIVE'}),readiness:ready,purge:notPurging,
 reserve:async()=>{calls.push('reserve');return true;},collect:async request=>{calls.push('collect');assert.equal(request.source_id,24);
 assert.equal('owner_user_id' in request,false);return {source_id:24,storage:'PRIVATE_OWNER_ONLY',records:[]};},
 acquire:async(input,{collect})=>{assert.equal(input.auth.profile_id,profile);return collect({sourceId:24,method:'PUBLIC_HTML'});}});
 assert.deepEqual(calls,['reserve','collect']);assert.equal(result.storage,'PRIVATE_OWNER_ONLY');
});
test('budget refusal prevents collection',async()=>{
 await assert.rejects(runPrivateWorker(env,fixture,{db:{query:async()=>({rows:[{database:'jobsearch_dev'}]})},
 resolve:async()=>({result:'FOUND',user_id:user,profile_id:profile,status:'ACTIVE'}),readiness:ready,purge:notPurging,reserve:async()=>false,
 collect:()=>assert.fail('network'),acquire:async(input,{collect})=>collect({sourceId:24,method:'PUBLIC_HTML'})}),/PRIVATE_BUDGET_NOT_AVAILABLE/);
});
test('durable budget is conditional and fail closed',async()=>{
 assert.equal(await reservePrivateWorkerBudget({query:async sql=>{assert.match(sql,/3600000/);assert.match(sql,/ELSE false/);return {rowCount:0};}}),false);
});

test('schema or maintenance blocks before budget and network',async()=>{
 const deps={db:{query:async()=>({rows:[{database:'jobsearch_dev'}]})},
 resolve:async()=>({result:'FOUND',user_id:user,profile_id:profile,status:'ACTIVE'}),
 readiness:ready,purge:notPurging,reserve:()=>assert.fail('budget'),collect:()=>assert.fail('network')};
 assert.equal((await runPrivateWorker(env,fixture,{...deps,readiness:async()=>({status:'unsafe'})})).reason,'PRIVATE_SCHEMA_NOT_READY');
 assert.equal((await runPrivateWorker(env,fixture,{...deps,readiness:async()=>({status:'ok',tenant_tables:[]})})).reason,'PRIVATE_SCHEMA_NOT_READY');
 assert.equal((await runPrivateWorker(env,fixture,{...deps,purge:async()=>true})).reason,'MAINTENANCE_ACTIVE');
});
test('worker exercises real private acquisition and tenant writer with bounded fixture transport',async()=>{
 const calls=[],db={query:async()=>({rows:[{database:'jobsearch_dev'}]})};
 const result=await runPrivateWorker(env,fixture,{db,
 resolve:async()=>({result:'FOUND',user_id:user,profile_id:profile,status:'ACTIVE'}),
 readiness:ready,purge:notPurging,reserve:async()=>{calls.push('budget');return true;},
 collect:async()=>{calls.push('transport');return {source_id:24,storage:'PRIVATE_OWNER_ONLY',records:[
 {provider_posting_id:'fixture',title:'Project Manager',source_url:'https://www.mund-consulting.de/projekt/1',
 posting_status:'OPEN',eligibility_state:'ELIGIBLE',publication_at:'2026-01-01T00:00:00Z'}]};},
 guard:async()=>{calls.push('guard');},transaction:async(auth,fn,options)=>{
 assert.equal(options.db,db);assert.equal(auth.profile_id,profile);
 return fn({tenantId:profile,authContext:auth,query:async(sql,params)=>{
 assert.match(sql,/INSERT INTO private_source_posting/);assert.deepEqual(params.slice(0,3),[profile,24,'fixture']);
 assert.equal(params[5],null);assert.deepEqual(params.slice(-2),['UNKNOWN','UNKNOWN']);
 calls.push('private_insert');return {rowCount:1};}});}});
 assert.deepEqual(result,{outcome:'COLLECTED',accepted:1,coverage_verified:false});
 assert.deepEqual(calls,['budget','transport','guard','private_insert']);
});
