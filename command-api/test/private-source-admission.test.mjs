import test from 'node:test';
import assert from 'node:assert/strict';
import {privateSourceAdmission as admit} from '../src/private-source-admission.js';
const profile='11111111-1111-4111-8111-111111111111';
const user='22222222-2222-4222-8222-222222222222';
const grant={source_id:61,scope:'PRIVATE_OWNER_ONLY',review_status:'APPROVED',evidence:'synthetic fixture only',method:'PUBLIC_HTML'};
const input={environment:'dev',auth:{status:'ACTIVE',profile_id:profile,user_id:user},policy:{enabled:true,owner_profile_id:profile,owner_user_id:user,grants:[grant]},source:{id:61,enabled:true,method:'PUBLIC_HTML'}};
test('private admission defaults closed and binds server-authenticated owner',()=>{
 assert.equal(admit().allowed,false);
 assert.equal(admit(input).tenant_id,profile);
 assert.equal(admit({...input,environment:'prod'}).allowed,false);
 assert.equal(admit({...input,auth:{...input.auth,profile_id:user}}).allowed,false);
 assert.equal(admit({...input,source:{...input.source,enabled:false}}).allowed,false);
 assert.equal(admit({...input,source:{...input.source,permission:'RESTRICTED'}}).allowed,false);
 assert.equal(admit({...input,policy:{...input.policy,grants:[grant,grant]}}).allowed,false);
 assert.equal(admit({...input,source:{...input.source,method:'BROWSER'}}).allowed,false);
 assert.equal(admit({...input,policy:{...input.policy,grants:[{...grant,scope:'SHARED'}]}}).allowed,false);
});
