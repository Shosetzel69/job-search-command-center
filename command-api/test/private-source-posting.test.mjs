import test from 'node:test';
import assert from 'node:assert/strict';
import {savePrivatePostingsTx,readPrivateFeedTx,normalizePrivatePosting,expirePrivatePostingsTx} from '../src/private-source-posting.js';
const profile='11111111-1111-4111-8111-111111111111',user='22222222-2222-4222-8222-222222222222';
const auth={status:'ACTIVE',profile_id:profile,user_id:user};
const source={id:41,enabled:true,method:'PUBLIC_HTML',detail_hosts:['brainbridge-itstaffing.be']};
const policy={enabled:true,owner_profile_id:profile,owner_user_id:user,grants:[{source_id:41,scope:'PRIVATE_OWNER_ONLY',review_status:'APPROVED',evidence:'synthetic only',method:'PUBLIC_HTML',retention_days:7}]};
const observedAt='2026-12-14T08:00:00Z';
const record={provider_posting_id:'fixture-1',source_url:'https://brainbridge-itstaffing.be/job/1-example',title:'Example'};
const input={environment:'dev',auth,source,policy,records:[record],observedAt};
function transaction(tenantId=profile){const calls=[];return {tenantId,authContext:auth,calls,query:async(sql,params)=>{calls.push({sql,params});return {rows:[]};}};}
test('private writes use tenant composite identity and minimal metadata; unknown stays unknown',async()=>{
 const tx=transaction();
 assert.deepEqual(await savePrivatePostingsTx(tx,input),{accepted:1});
 assert.match(tx.calls[0].sql,/ON CONFLICT\(tenant_id,source_id,provider_posting_id\)/);
 assert.deepEqual(tx.calls[0].params.slice(0,3),[profile,41,'fixture-1']);
 assert.deepEqual(tx.calls[0].params.slice(-2),['UNKNOWN','UNKNOWN']);
 assert.equal(tx.calls[0].params[5],null);
 assert.doesNotMatch(tx.calls[0].sql,/canonical_jobs|source_postings\s/);
});
test('foreign tenant, denied policy, duplicates and invalid record fail before SQL',async()=>{
 for(const [tx,data] of [[transaction(user),input],[transaction(),{...input,environment:'prod'}],[transaction(),{...input,records:[record,record]}],[transaction(),{...input,records:[record,{...record,provider_posting_id:'bad',source_url:'https://evil.example/'}]}]]){await assert.rejects(()=>savePrivatePostingsTx(tx,data));assert.equal(tx.calls.length,0);}
 assert.throws(()=>normalizePrivatePosting({...record,publication_at:'2026-12-15T00:00:00Z'},source,observedAt,7));
});
test('private Feed only uses tenant-bound, verified recent open eligible rows',async()=>{
 const tx=transaction();
 assert.deepEqual(await readPrivateFeedTx(tx,{auth,environment:'dev',asOf:observedAt}),{items:[],scope:'PRIVATE_OWNER_ONLY'});
 const call=tx.calls[0];assert.deepEqual(call.params,[profile,'2026-12-14T08:00:00.000Z',30]);
 assert.match(call.sql,/tenant_id=\$1/);assert.match(call.sql,/posting_status='OPEN'/);assert.match(call.sql,/eligibility_state='ELIGIBLE'/);assert.match(call.sql,/interval '24 hours'/);assert.match(call.sql,/retention_until>/);
 const foreign=transaction(user);await assert.rejects(()=>readPrivateFeedTx(foreign,{auth,environment:'dev',asOf:observedAt}));assert.equal(foreign.calls.length,0);
});

test('retention cleanup is tenant-bound, server time and DEV only',async()=>{
 const tx=transaction();
 tx.query=async(sql,params)=>{assert.match(sql,/DELETE FROM private_source_posting WHERE tenant_id=\$1 AND retention_until<=\$2/);assert.deepEqual(params,[profile,'2026-12-14T08:00:00.000Z']);return {rowCount:2};};
 assert.deepEqual(await expirePrivatePostingsTx(tx,{auth,environment:'dev',asOf:observedAt}),{deleted:2});
 const foreign=transaction(user);
 await assert.rejects(()=>expirePrivatePostingsTx(foreign,{auth,environment:'dev',asOf:observedAt}));
 assert.equal(foreign.calls.length,0);
});
