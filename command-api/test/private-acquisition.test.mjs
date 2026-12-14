import test from 'node:test';
import assert from 'node:assert/strict';
import {acquirePrivateSource} from '../src/private-acquisition.js';
const user='11111111-1111-4111-8111-111111111111',profile='22222222-2222-4222-8222-222222222222';
const auth={status:'ACTIVE',user_id:user,profile_id:profile};
const env={APP_ENV:'dev',JSCC_PRIVATE_SCHEMA_LIFECYCLE_ENABLED:'true',JSCC_PRIVATE_ACQUISITION_ENABLED:'true',JSCC_PRIVATE_FEED_OWNER_USER_ID:user,JSCC_PRIVATE_FEED_OWNER_PROFILE_ID:profile};
const source={id:41,enabled:true,method:'PUBLIC_HTML',permission:'APPROVED_PRIVATE',adapter_status:'VERIFIED_RUNTIME',detail_hosts:['brainbridge-itstaffing.be']};
const policy={enabled:true,owner_user_id:user,owner_profile_id:profile,grants:[{source_id:41,scope:'PRIVATE_OWNER_ONLY',review_status:'APPROVED',method:'PUBLIC_HTML',evidence:'synthetic only',retention_days:7}]};
const input={env,auth,source,policy};
test('candidate acquisition denies directory-only providers and foreign owners before collect',async()=>{
 const deps={collect:async()=>assert.fail('unexpected collection'),transaction:async()=>assert.fail('unexpected database')};
 for(const value of [{...input,env:{}},{...input,source:{...source,enabled:false}},{...input,source:{...source,adapter_status:'OFFLINE_REFERENCE_ONLY'}},{...input,auth:{...auth,profile_id:user}}])assert.equal((await acquirePrivateSource(value,deps)).outcome,'BLOCKED');
});
test('synthetic acquisition writes only private rows and suppresses unsupported positive claims',async()=>{
 const calls=[];
 const result=await acquirePrivateSource(input,{now:()=>new Date('2026-12-14T08:00:00Z'),collect:async()=>({source_id:41,storage:'PRIVATE_OWNER_ONLY',records:[{provider_posting_id:'fixture',title:'Example',source_url:'https://brainbridge-itstaffing.be/job/1-example',publication_at:'2026-12-14T07:00:00Z',posting_status:'OPEN',eligibility_state:'ELIGIBLE'}]}),guard:async()=>{},transaction:async(a,fn)=>fn({tenantId:profile,authContext:a,query:async(sql,params)=>{calls.push({sql,params});return {rowCount:1};}})});
 assert.deepEqual(result,{outcome:'COLLECTED',accepted:1,coverage_verified:false});
 assert.match(calls[0].sql,/INSERT INTO private_source_posting/);
 assert.equal(calls[0].params[0],profile);
 assert.equal(calls[0].params[5],null);
 assert.deepEqual(calls[0].params.slice(-2),['UNKNOWN','UNKNOWN']);
});
