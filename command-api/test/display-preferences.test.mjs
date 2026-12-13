import test from 'node:test';
import assert from 'node:assert/strict';
import {handleAuthenticatedRoute} from '../src/multiuser-api.js';
import {normalizeDisplayPreferences} from '../../shared/display-preferences.mjs';
const origin='https://example.test';
const env={APP_ENV:'dev',FRONTEND_ORIGIN:origin};
const context={user_id:'11111111-1111-4111-8111-111111111111',profile_id:'22222222-2222-4222-8222-222222222222',role:'USER',status:'ACTIVE'};
const payload={expected_user_id:context.user_id,expected_profile_id:context.profile_id,expected_search_profile_id:'33333333-3333-4333-8333-333333333333',display:normalizeDisplayPreferences()};
const request=(body,requestOrigin=origin)=>new Request(origin+'/me/ui-preferences',{method:'PUT',headers:{origin:requestOrigin,'content-type':'application/json'},body:JSON.stringify(body)});
test('515 mutation is same-origin, owner-bound and rejects invalid input before DB',async()=>{
 await assert.rejects(handleAuthenticatedRoute(request(payload,'https://foreign.test'),env,context),e=>e.status===403);
 await assert.rejects(handleAuthenticatedRoute(request({...payload,expected_user_id:'another'}),env,context),e=>e.status===409);
 await assert.rejects(handleAuthenticatedRoute(request({...payload,expected_profile_id:'another'}),env,context),e=>e.status===409);
 await assert.rejects(handleAuthenticatedRoute(request({...payload,display:{...payload.display,tenant_id:'another'}}),env,context),e=>e.status===400);
 await assert.rejects(handleAuthenticatedRoute(request({...payload,tenant_id:'another'}),env,context),e=>e.status===400);
});
test('515 endpoint does not execute outside DEV',async()=>{
 for(const appEnv of ['test','prod']){
  const result=await handleAuthenticatedRoute(request(payload),{...env,APP_ENV:appEnv},context);
  assert.equal(result,null);
 }
});
