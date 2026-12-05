import test from 'node:test';
import assert from 'node:assert/strict';
import {validateBinding,validateAccounts,validatePersonal,closureCheck,makeResetCredential,PERSONAL} from '../scripts/standalone-data-transfer.mjs';
import {verifyPassword} from '../src/email-auth-crypto.js';
const U='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',T='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',I='cccccccc-cccc-4ccc-8ccc-cccccccccccc',C='dddddddd-dddd-4ddd-8ddd-dddddddddddd',S='eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const cfg=()=>({source:{provider_database_id:'source-id-1',host:'old.example.com',port:5432,role:'reader',database:'jobsearch_dev'},target:{provider_database_id:'target-id-2',host:'new.example.com',port:5432,role:'writer',database:'jobsearch_dev'},source_sha:'a'.repeat(40),source_frozen:true,target_private:true,provider_identity_verified:true});
const src='postgresql://reader:dummy@old.example.com/jobsearch_dev?sslmode=verify-full',dst='postgresql://writer:dummy@new.example.com/jobsearch_dev?sslmode=verify-full';
test('identity guard rejects old/new confusion and downgraded TLS',()=>{
  assert.equal(validateBinding(cfg(),src,dst).dst.host,'new.example.com');
  assert.throws(()=>validateBinding({...cfg(),source_frozen:false},src,dst));
  const c=cfg();c.target.provider_database_id=c.source.provider_database_id;
  assert.throws(()=>validateBinding(c,src,dst));
  assert.throws(()=>validateBinding(cfg(),src,dst.replace('verify-full','disable')));
  assert.throws(()=>validateBinding(cfg(),src,dst.replace('jobsearch_dev','jobsearch_prod')));
});
test('account linkage and verified email reset admission',()=>{
  const data={app_user:[{user_id:U,status:'ACTIVE',role:'USER',deletion_started_at:null,deletion_initiated_by:null}],profile:[{profile_id:T,user_id:U,provisioned_at:'timestamp'}],user_identity:[{identity_id:I,user_id:U,provider:'EMAIL',provider_subject:'test@example.com',email:'test@example.com',email_verified:'true'}]};
  assert.equal(validateAccounts(data,[T]).email.length,1);
  assert.throws(()=>validateAccounts(data,[]));
  data.app_user[0].deletion_started_at='timestamp';
  assert.throws(()=>validateAccounts(data,[T]));
});
test('tenant and logical job closure guards',()=>{
  const d=Object.fromEntries(PERSONAL.map(t=>[t,[]]));
  d.candidate_profile=[{tenant_id:T,candidate_profile_id:C}];
  d.search_profile=[{tenant_id:T,search_profile_id:S,candidate_profile_id:C,status:'ACTIVE'}];
  d.search_profile_preferences=[{tenant_id:T,search_profile_id:S}];
  d.applications=[{tenant_id:T,job_id:I}];
  assert.deepEqual(validatePersonal(T,d),[I]);
  assert.throws(()=>closureCheck([I],[],[]));
  closureCheck([I],[{job_id:I}],[]);
  assert.throws(()=>closureCheck([I],[{job_id:I}],[{posting_id:C,job_id:I,repost_of_posting_id:S}]));
  d.applications[0].tenant_id=U;
  assert.throws(()=>validatePersonal(T,d));
});
test('fresh reset placeholder uses Argon2id and does not retain previous password',async()=>{
  const h=await makeResetCredential(),h2=await makeResetCredential();
  assert.match(h,/^\$argon2id\$/);
  assert.notEqual(h,h2);
  assert.equal(await verifyPassword(h,'old-password-example'),false);
});
