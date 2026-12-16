import test from 'node:test';
import assert from 'node:assert/strict';
import {privateFeed} from '../src/private-feed.js';
const auth={status:'ACTIVE',user_id:'11111111-1111-4111-8111-111111111111',profile_id:'22222222-2222-4222-8222-222222222222'};
const env={APP_ENV:'dev',JSCC_PRIVATE_FEED_ENABLED:'true',JSCC_PRIVATE_SCHEMA_LIFECYCLE_ENABLED:'true',JSCC_PRIVATE_FEED_OWNER_USER_ID:auth.user_id,JSCC_PRIVATE_FEED_OWNER_PROFILE_ID:auth.profile_id};
test('private Feed default off, exact owner only, no database access on denial',async()=>{
 const transaction=async()=>{assert.fail('unexpected transaction');};
 for(const [a,e] of [[auth,{}],[auth,{...env,APP_ENV:'prod'}],[auth,{...env,JSCC_PRIVATE_FEED_ENABLED:'false'}],[auth,{...env,JSCC_PRIVATE_SCHEMA_LIFECYCLE_ENABLED:'false'}],[{...auth,status:'DISABLED'},env],[{...auth,profile_id:auth.user_id},env],[{...auth,user_id:auth.profile_id},env]])assert.deepEqual(await privateFeed(a,e,{transaction}),{enabled:false,items:[]});
});
test('enabled private Feed uses authenticated tenant transaction and server clock',async()=>{
 const result=await privateFeed(auth,env,{now:()=>new Date('2026-12-14T08:00:00Z'),transaction:async(a,fn,options)=>{
  assert.deepEqual(a,auth);assert.equal(options.env,env);
  return fn({tenantId:auth.profile_id,authContext:auth,query:async(sql,params)=>{assert.match(sql,/tenant_id=\$1/);assert.deepEqual(params,[auth.profile_id,'2026-12-14T08:00:00.000Z',30]);return {rows:[]};}});
 }});
 assert.deepEqual(result,{enabled:true,items:[],scope:'PRIVATE_OWNER_ONLY'});
});
