import test from 'node:test';
import assert from 'node:assert/strict';
import {admitPrivate018,ledgerPrivate018,assertPrivate018Indexes} from '../scripts/db-private-migrate-018.mjs';
import {loadPrivate018Inventory,loadMigrations} from '../src/db/migrations.js';
import {personalTablesForEnvironment,PERSONAL_TABLES} from '../src/db/personal-table-registry.js';
import {runPrivateRetention} from '../src/private-retention.js';
const sha='a'.repeat(40),identity={sourceSha:sha,runtimeDataSha:sha};
test('018 stays outside generic migration and requires exact DEV approval',async()=>{
 const env={APP_ENV:'dev',CLOUD_RUN_JOB:'jscc-db-migrate-dev',SOURCE_SHA:sha,PRIVATE018_MODE:'inspect'};
 assert.equal(admitPrivate018(env,identity).mode,'inspect');
 assert.throws(()=>admitPrivate018({...env,PRIVATE018_MODE:'apply'},identity),/GATE_DENIED/);
 assert.throws(()=>admitPrivate018({...env,APP_ENV:'prod'},identity),/SCOPE_DENIED/);
 assert.equal(admitPrivate018({...env,PRIVATE018_MODE:'apply',PRIVATE018_OWNER_GATE:'APPROVE_PRIVATE_DEV_NILE_018_'+sha},identity).mode,'apply');
 const files=await loadPrivate018Inventory();
 assert.equal((await loadMigrations()).length,17);
 assert.equal(ledgerPrivate018(files,files.slice(0,17)),'PENDING_018');
 assert.equal(ledgerPrivate018(files,files),'ALREADY_APPLIED');
 assert.throws(()=>ledgerPrivate018(files,files.slice(0,16)),/LEDGER_MISMATCH/);
 assert.deepEqual(personalTablesForEnvironment({APP_ENV:'prod',JSCC_PRIVATE_SCHEMA_LIFECYCLE_ENABLED:'true'}),PERSONAL_TABLES);
 assert.ok(personalTablesForEnvironment({APP_ENV:'dev',JSCC_PRIVATE_SCHEMA_LIFECYCLE_ENABLED:'true'}).includes('private_source_posting'));
});
test('retention defaults off, exact owner and daily marker, no shared query',async()=>{
 const user='11111111-1111-4111-8111-111111111111',profile='22222222-2222-4222-8222-222222222222';
 let day=null,calls=0;
 const db={query:async(sql,params)=>{calls++;assert.doesNotMatch(sql,/canonical_jobs|source_postings/);if(sql.startsWith('SELECT'))return {rows:[{day}]};day=params[0];return {rowCount:1};}};
 const env={APP_ENV:'dev',GCP_PROJECT_ID:'jscc-dev',JSCC_RUNTIME_BACKEND:'gcp',JSCC_PRIVATE_SCHEMA_LIFECYCLE_ENABLED:'true',JSCC_PRIVATE_RETENTION_ENABLED:'true',JSCC_PRIVATE_FEED_OWNER_USER_ID:user,JSCC_PRIVATE_FEED_OWNER_PROFILE_ID:profile};
 let runs=0;
 const deps={db,now:new Date('2026-12-14T08:00:00Z'),purge:async()=>false,resolve:async()=>({result:'FOUND',user_id:user,profile_id:profile,status:'ACTIVE'}),transaction:async(auth,fn)=>fn({tenantId:auth.profile_id}),guard:async()=>{},expire:async(_tx,input)=>{runs++;assert.equal(input.auth.profile_id,profile);return {deleted:2};}};
 assert.equal((await runPrivateRetention({},deps)).reason,'DISABLED');assert.equal(calls,0);
 assert.deepEqual(await runPrivateRetention(env,deps),{outcome:'COMPLETED',deleted:2});
 assert.equal((await runPrivateRetention(env,deps)).reason,'ALREADY_COMPLETED');assert.equal(runs,1);
});

test('018 native catalog requires exact ready valid index definitions',()=>{
 const indexes=[
 {indexname:'private_source_posting_feed_idx',indexdef:'CREATE INDEX private_source_posting_feed_idx ON public.private_source_posting USING btree (tenant_id, publication_at DESC, source_id, provider_posting_id)',indisready:true,indisvalid:true},
 {indexname:'private_source_posting_retention_idx',indexdef:'CREATE INDEX private_source_posting_retention_idx ON public.private_source_posting USING btree (tenant_id, retention_until)',indisready:true,indisvalid:true}];
 assert.doesNotThrow(()=>assertPrivate018Indexes(indexes));
 for(const bad of [indexes.slice(0,1),[indexes[0],{...indexes[1],indisvalid:false}],[indexes[0],{...indexes[1],indexdef:indexes[1].indexdef.replace('retention_until','title')}],[indexes[0],indexes[0]]])assert.throws(()=>assertPrivate018Indexes(bad),/INDEX_DRIFT/);
});
