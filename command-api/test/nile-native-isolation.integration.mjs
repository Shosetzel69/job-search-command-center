import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {prepareOrApplyPrivate018} from '../scripts/db-private-migrate-018.mjs';
import {acquirePrivateSource} from '../src/private-acquisition.js';
import {savePrivatePostingsTx,readPrivateFeedTx,expirePrivatePostingsTx} from '../src/private-source-posting.js';
import {admitNileCi,attestNativeDatabase} from '../scripts/nile-ci-local-admission.mjs';
admitNileCi();
const {default:pg}=await import('pg');
const url=process.env.NILE_TEST_DATABASE_URL;
const A='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const B='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const table='w025_native_probe';
const refusal=e=>e?.code==='0A000' && /^Multiple tenant IDs specified/.test(String(e.message||''));
test('W025 Nile tenant-native T01-T05',async t=>{
 const c=new pg.Client({connectionString:url,connectionTimeoutMillis:10000});
 await c.connect();
 await attestNativeDatabase(c);
 const context=async()=>{
  const r=await c.query("SELECT current_setting('nile.tenant_id',true) AS t");
  assert.ok(!r.rows[0].t,'tenant context leaked beyond transaction');
 };
 const scoped=async(tenant,fn,commit=false)=>{
  await c.query('BEGIN');
  try{
   await c.query("SET LOCAL nile.tenant_id = '"+tenant+"'");
   const result=await fn();
   await c.query(commit?'COMMIT':'ROLLBACK');
   return result;
  }catch(error){
   await c.query('ROLLBACK').catch(()=>{});
   throw error;
  }
 };
 const current=async()=> (await c.query('SELECT tenant_id::text AS tenant,id,note FROM '+table+' ORDER BY tenant_id,id')).rows;
 try{
  await c.query('CREATE TABLE '+table+'(tenant_id uuid NOT NULL,id integer NOT NULL,note text NOT NULL,PRIMARY KEY(tenant_id,id))');
  for(const [id,label] of [[A,'A'],[B,'B']]){
   await c.query('INSERT INTO tenants(id,name) VALUES($1,$2)',[id,'w025-native-'+label]);
   await c.query('INSERT INTO '+table+'(tenant_id,id,note) VALUES($1,1,$2)',[id,label]);
  }
  const baseline=[{tenant:A,id:1,note:'A'},{tenant:B,id:1,note:'B'}];
  await t.test('W025-T01 own row read/write and other tenant invisibility',async()=>{
   for(const [tenant,other,label] of [[A,B,'A'],[B,A,'B']]){
    await scoped(tenant,async()=>{
     const r=await c.query('SELECT tenant_id::text AS tenant,note FROM '+table);
     assert.deepEqual(r.rows,[{tenant,note:label}]);
     assert.equal((await c.query('SELECT id FROM '+table+' WHERE tenant_id=$1',[other])).rowCount,0);
     assert.equal((await c.query('INSERT INTO '+table+'(tenant_id,id,note) VALUES($1,21,$2)',[tenant,'tmp'])).rowCount,1);
     assert.equal((await c.query('UPDATE '+table+' SET note=$1 WHERE tenant_id=$2 AND id=21',['updated',tenant])).rowCount,1);
     assert.equal((await c.query('DELETE FROM '+table+' WHERE tenant_id=$1 AND id=21',[tenant])).rowCount,1);
    });
    await context();
   }
   assert.deepEqual(await current(),baseline);
  });
  for(const [code,kind,query,params] of [
   ['T02','INSERT','INSERT INTO '+table+'(tenant_id,id,note) VALUES($1,22,$2)',other=>[other,'unsafe']],
   ['T03','UPDATE','UPDATE '+table+' SET note=$1 WHERE tenant_id=$2',['unsafe',null]],
   ['T04','DELETE','DELETE FROM '+table+' WHERE tenant_id=$1',[null]],
  ]){
   await t.test('W025-'+code+' cross-tenant '+kind+' denied and other row preserved',async()=>{
    for(const [tenant,other] of [[A,B],[B,A]]){
     await scoped(tenant,async()=>{
      const values=typeof params==='function'?params(other):params.map(v=>v===null?other:v);
      try{
       const r=await c.query(query,values);
       if(kind==='INSERT')assert.fail('cross-tenant INSERT accepted');
       assert.equal(r.rowCount,0,'other tenant '+kind+' affected rows');
      }catch(e){
       if(!refusal(e))throw e;
      }
     });
     await context();
     assert.deepEqual(await current(),baseline);
    }
   });
  }
  await t.test('W025-T05 commit + rollback clear context, rollback residue zero',async()=>{
   for(const tenant of [A,B]){
    await scoped(tenant,async()=>{
     assert.equal((await c.query('INSERT INTO '+table+'(tenant_id,id,note) VALUES($1,31,$2)',[tenant,'rolled-back'])).rowCount,1);
    });
    await context();
    assert.equal((await c.query('SELECT id FROM '+table+' WHERE tenant_id=$1 AND id=31',[tenant])).rowCount,0,'rollback residue');
    await scoped(tenant,async()=>{
     assert.equal((await c.query('INSERT INTO '+table+'(tenant_id,id,note) VALUES($1,32,$2)',[tenant,'committed'])).rowCount,1);
    },true);
    await context();
    assert.equal((await c.query('SELECT id FROM '+table+' WHERE tenant_id=$1 AND id=32',[tenant])).rowCount,1,'commit missing');
    await scoped(tenant,async()=>{
     assert.equal((await c.query('DELETE FROM '+table+' WHERE tenant_id=$1 AND id=32',[tenant])).rowCount,1);
    },true);
    await context();
   }
   assert.deepEqual(await current(),baseline);
  });
  await t.test('WP6 candidate schema and repository: tenant-private feed and stale/closed suppression',async()=>{
   const ddl=readFileSync(new URL('../migration-candidates/018_private_source_posting.sql',import.meta.url),'utf8');
   assert.ok(ddl.includes('CREATE TABLE private_source_posting'));
   const sourceSha='a'.repeat(40),identity={sourceSha,runtimeDataSha:sourceSha};
   const migrationEnv={...process.env,APP_ENV:'dev',CLOUD_RUN_JOB:'jscc-db-migrate-dev',SOURCE_SHA:sourceSha,PRIVATE018_MODE:'inspect'};
   const db={connect:async()=>({query:(sql,params)=>c.query(sql,params),release:()=>{}})};
   const before=await prepareOrApplyPrivate018({env:migrationEnv,buildIdentity:identity,db});
   assert.equal(before.before,'PENDING_018');
   const applyEnv={...migrationEnv,PRIVATE018_MODE:'apply',PRIVATE018_OWNER_GATE:'APPROVE_PRIVATE_DEV_NILE_018_'+sourceSha};
   assert.equal((await prepareOrApplyPrivate018({env:applyEnv,buildIdentity:identity,db})).applied,true);
   assert.equal((await prepareOrApplyPrivate018({env:applyEnv,buildIdentity:identity,db})).applied,false);
   const anchor='2026-12-14T08:00:00Z';
   const source={id:41,enabled:true,method:'PUBLIC_HTML',detail_hosts:['brainbridge-itstaffing.be']};
   const auth=tenant=>({status:'ACTIVE',profile_id:tenant,user_id:tenant});
   const policy=tenant=>({enabled:true,owner_profile_id:tenant,owner_user_id:tenant,grants:[{source_id:41,scope:'PRIVATE_OWNER_ONLY',review_status:'APPROVED',evidence:'synthetic native CI fixture',method:'PUBLIC_HTML',retention_days:7}]});
   const tx=tenant=>({tenantId:tenant,authContext:auth(tenant),query:(sql,params)=>c.query(sql,params)});
   const row=(id,title,overrides={})=>({provider_posting_id:id,source_url:'https://brainbridge-itstaffing.be/job/1-example',title,publication_at:'2026-12-14T07:00:00Z',posting_status:'OPEN',eligibility_state:'ELIGIBLE',...overrides});
   try{
    for(const tenant of [A,B])await scoped(tenant,async()=>{
     await savePrivatePostingsTx(tx(tenant),{environment:'dev',auth:auth(tenant),policy:policy(tenant),source,observedAt:anchor,records:[row('same',tenant===A?'owner A':'owner B'),row('closed','closed',{posting_status:'CLOSED'}),row('unknown','unknown',{publication_at:null}),row('stale','stale',{publication_at:'2026-12-10T07:00:00Z'}),row('foreign','unknown eligibility',{eligibility_state:'UNKNOWN'})]});
    },true);
    for(const [tenant,other,label] of [[A,B,'owner A'],[B,A,'owner B']])await scoped(tenant,async()=>{
     const out=await readPrivateFeedTx(tx(tenant),{auth:auth(tenant),environment:'dev',asOf:anchor});
     assert.deepEqual(out.items.map(x=>x.title),[label]);
     await assert.rejects(()=>readPrivateFeedTx(tx(tenant),{auth:auth(other),environment:'dev',asOf:anchor}),/tenant boundary/);
     assert.equal((await c.query('SELECT title FROM private_source_posting WHERE tenant_id=$1',[other])).rowCount,0);
    });
    // E2E synthetic acquisition -> repository -> actual Nile Feed; rollback fixture.
    await scoped(A,async()=>{
      const privateEnv={APP_ENV:'dev',JSCC_PRIVATE_SCHEMA_LIFECYCLE_ENABLED:'true',JSCC_PRIVATE_ACQUISITION_ENABLED:'true',JSCC_PRIVATE_FEED_OWNER_USER_ID:A,JSCC_PRIVATE_FEED_OWNER_PROFILE_ID:A};
      const verified={...source,permission:'APPROVED_PRIVATE',adapter_status:'VERIFIED_RUNTIME'};
      const outcome=await acquirePrivateSource({env:privateEnv,auth:auth(A),source:verified,policy:policy(A)},{
       collect:async()=>({source_id:41,storage:'PRIVATE_OWNER_ONLY',records:[row('acquired','synthetic acquisition',{evidence:{publication:'synthetic date',availability:'synthetic open',eligibility:'synthetic geography'}})]}),
       transaction:async(_a,fn)=>fn(tx(A)),guard:async()=>{},now:()=>new Date(anchor)});
      assert.equal(outcome.accepted,1);
      const feed=await readPrivateFeedTx(tx(A),{auth:auth(A),environment:'dev',asOf:anchor});
      assert.ok(feed.items.some(x=>x.title==='synthetic acquisition'));
    });
    await scoped(A,async()=>{
      const deleted=await expirePrivatePostingsTx(tx(A),{auth:auth(A),environment:'dev',asOf:'2026-12-22T08:00:00Z'});
      assert.equal(deleted.deleted,5);
    },true);
    await scoped(B,async()=>{
      const out=await readPrivateFeedTx(tx(B),{auth:auth(B),environment:'dev',asOf:anchor});
      assert.deepEqual(out.items.map(x=>x.title),['owner B']);
    });
    await context();
   }finally{await c.query('DROP TABLE private_source_posting');await c.query("DELETE FROM schema_migrations WHERE version='018'");}
  });
 }finally{await c.end();}
});
