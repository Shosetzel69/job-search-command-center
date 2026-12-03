import test from 'node:test';
import assert from 'node:assert/strict';
import {admit659,ledger659} from '../scripts/db-evaluation-migrate-014-016.mjs';
import {loadMigrations} from '../src/db/migrations.js';
const source='a'.repeat(40),identity={sourceSha:source,runtimeDataSha:source};
const env={APP_ENV:'dev',CLOUD_RUN_JOB:'jscc-db-migrate-dev',SOURCE_SHA:source,P659_MIGRATION_MODE:'inspect'};
test('659 migration admission is DEV exact SHA and exact gate only',()=>{
 assert.equal(admit659(env,identity).mode,'inspect');
 for(const bad of [{APP_ENV:'test'},{APP_ENV:'prod'},{CLOUD_RUN_JOB:'other'},{SOURCE_SHA:'b'.repeat(40)},{P659_MIGRATION_MODE:'apply'},{P659_MIGRATION_OWNER_GATE:'unexpected'}])
  assert.throws(()=>admit659({...env,...bad},identity),/P659_MIGRATION_/);
 assert.equal(admit659({...env,P659_MIGRATION_MODE:'apply',P659_MIGRATION_OWNER_GATE:'APPROVE_659_DEV_NILE_014_016_'+source},identity).mode,'apply');
});
test('659 migration rejects incomplete, wrong name or checksum ledgers and extra files',async()=>{
 const files=await loadMigrations(),rows=files.map(({version,name,checksum})=>({version,name,checksum}));
 assert.equal(ledger659(files,rows.slice(0,13)),'PENDING_014_016');
 assert.equal(ledger659(files,rows.slice(0,16)),'ALREADY_APPLIED');
 assert.equal(ledger659(files.slice(0,16),rows.slice(0,16)),'ALREADY_APPLIED');
 assert.equal(files[16].name,'017_email_auth.sql');
 assert.throws(()=>ledger659(files,rows),/LEDGER_MISMATCH/);
 const future=[...files,{version:String(files.length+1).padStart(3,'0'),name:String(files.length+1).padStart(3,'0')+'_future.sql',checksum:'future'}];
 assert.equal(ledger659(future,rows.slice(0,16)),'ALREADY_APPLIED');
 assert.equal(ledger659(future,rows.slice(0,13)),'PENDING_014_016');
 assert.throws(()=>ledger659(future,[...rows,future.at(-1)]),/LEDGER_MISMATCH/);
 for(const n of [12,14,15])assert.throws(()=>ledger659(files,rows.slice(0,n)),/LEDGER_MISMATCH/);
 assert.throws(()=>ledger659(files,[{...rows[0],name:'wrong'},...rows.slice(1,13)]),/LEDGER_MISMATCH/);
 assert.throws(()=>ledger659(files,[{...rows[0],checksum:'wrong'},...rows.slice(1,13)]),/LEDGER_MISMATCH/);
 assert.throws(()=>ledger659([...files,files.at(-1)],rows),/INVENTORY_DENIED/);
});
