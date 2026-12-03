// #531 W02-5: explicit CI admission before loading any database module.
import {admitNileCi,attestNativeDatabase} from './nile-ci-local-admission.mjs';
// Never accept a local, non-CI, or incomplete runner invocation: fail before importing pg.
admitNileCi();
const [{default:pg},{migrate,loadMigrations},{prepareOrApplyRetrieve012},{mkdtemp,writeFile,rm},{tmpdir},{join}]=await Promise.all([
  import('pg'), import('../src/db/migrations.js'), import('./db-retrieve-migrate-012.mjs'),
  import('node:fs/promises'), import('node:os'), import('node:path'),
]);
const {prepareOrApplyEvaluation013}=await import('./db-evaluation-migrate-013.mjs');
const url=String(process.env.NILE_TEST_DATABASE_URL||'').trim();
if(!url)throw new Error('NILE_TEST_DATABASE_URL is required');
const db=new pg.Pool({connectionString:url,max:2,connectionTimeoutMillis:10000,idleTimeoutMillis:30000});
try {
  await attestNativeDatabase(db);
  const items=await loadMigrations();
  const expected=Array.from({length:items.length},(_,i)=>String(i+1).padStart(3,'0'));
  if(items.length<17||items[16].name!=='017_email_auth.sql'||items.some((m,i)=>m.version!==expected[i]))throw new Error('W025_M01 invalid migration inventory');
  // Exercise the real 011 -> 012 DEV release path on the attested disposable
  // native Nile instance, not against managed DEV. Retain the complete
  // ledger, cardinality, schema and idempotence oracles below.
  const prefix=await mkdtemp(join(tmpdir(),'jscc-nile-011-'));
  let first;
  try {
    for (const item of items.slice(0,11)) await writeFile(join(prefix,item.name),item.sql,{flag:'wx'});
    first=await migrate({db,dir:prefix});
  } finally { await rm(prefix,{recursive:true,force:true}); }
  if(first.applied.length!==11||first.current!=='011')throw new Error('W025_M01 prefix migration mismatch');
  const source='a'.repeat(40);
  const buildIdentity={sourceSha:source,runtimeDataSha:source};
  const releaseEnv={APP_ENV:'dev',CLOUD_RUN_JOB:'jscc-db-migrate-dev',SOURCE_SHA:source,
    NILE_MIGRATION_DATABASE_URL:url,RETRIEVE012_MODE:'inspect'};
  const inspected=await prepareOrApplyRetrieve012({env:releaseEnv,buildIdentity,db,migrations:items.slice(0,12)});
  if(inspected.before!=='PENDING_012'||inspected.applied)throw new Error('W025_M01 012 precheck mismatch');
  const applyEnv={...releaseEnv,RETRIEVE012_MODE:'apply',RETRIEVE012_OWNER_GATE:'APPROVE_RETRIEVE_DEV_NILE_012_'+source};
  // Two independent clients must serialize before the ledger/schema read.
  // Exactly one writes; the other sees the committed ledger and is idempotent.
  const attempts=await Promise.all([0,1].map(()=>prepareOrApplyRetrieve012({env:applyEnv,buildIdentity,db,migrations:items.slice(0,12)})));
  const applied=attempts.filter(x=>x.applied), skipped=attempts.filter(x=>!x.applied);
  if(applied.length!==1||applied[0].before!=='PENDING_012'||applied[0].after!=='ALREADY_APPLIED'||
     skipped.length!==1||skipped[0].before!=='ALREADY_APPLIED'||skipped[0].after!=='ALREADY_APPLIED')
    throw new Error('W025_M01 012 concurrent apply mismatch');
  console.log('RETRIEVE012_NATIVE_CONCURRENT_ROW_LOCK=PASS');
  const retry=await prepareOrApplyRetrieve012({env:applyEnv,buildIdentity,db,migrations:items.slice(0,12)});
  if(retry.applied||retry.after!=='ALREADY_APPLIED')throw new Error('W025_M02 012 retry mismatch');
  console.log('RETRIEVE012_NATIVE_PREFIX_APPLY_RETRY=PASS');
  const evaluationEnv={APP_ENV:'dev',CLOUD_RUN_JOB:'jscc-db-migrate-dev',SOURCE_SHA:source,
    NILE_MIGRATION_DATABASE_URL:url,EVALUATION013_MODE:'inspect'};
  const inspected013=await prepareOrApplyEvaluation013({env:evaluationEnv,buildIdentity,db,migrations:items.slice(0,13)});
  if(inspected013.before!=='PENDING_013'||inspected013.applied)throw new Error('W025_M01 013 precheck mismatch');
  const apply013={...evaluationEnv,EVALUATION013_MODE:'apply',EVALUATION013_OWNER_GATE:'APPROVE_EVALUATION_DEV_NILE_013_'+source};
  const applied013=await prepareOrApplyEvaluation013({env:apply013,buildIdentity,db,migrations:items.slice(0,13)});
  if(!applied013.applied||applied013.after!=='ALREADY_APPLIED')throw new Error('W025_M01 013 apply mismatch');
  const retry013=await prepareOrApplyEvaluation013({env:apply013,buildIdentity,db,migrations:items.slice(0,13)});
  if(retry013.applied||retry013.after!=='ALREADY_APPLIED')throw new Error('W025_M02 013 retry mismatch');
  console.log('EVALUATION013_NATIVE_PREFIX_APPLY_RETRY=PASS');
  // Destructive schema rollback is exercised only on this admitted ephemeral
  // native CI database, before any product fixture or application data exists.
  // CI is exclusive and admitted as disposable, with no application clients yet.
  // Release the distributed ACCESS SHARE lock from COUNT before distributed DDL:
  // coordinator logs on both previous attempts identify remote SQLSTATE 55P03.
  const count=await db.query('SELECT count(*)::integer AS count FROM profile_job_evaluation');
  if(Number(count.rows[0]?.count)!==0)throw Error('EVALUATION013_ROLLBACK_NONEMPTY_DENIED');
  const rollbackClient=await db.connect();
  let discardRollbackClient=false;
  try{
    await rollbackClient.query('BEGIN');
    const lock=await rollbackClient.query("SELECT version FROM schema_migrations WHERE version='012' FOR UPDATE");
    if(lock.rows.length!==1)throw Error('EVALUATION013_ROLLBACK_LOCK_DENIED');
    const {COLUMNS,INDEXES}=await import('./db-evaluation-migrate-013.mjs');
    for(const index of Object.keys(INDEXES))await rollbackClient.query('DROP INDEX '+index);
    await rollbackClient.query('ALTER TABLE profile_job_evaluation '+Object.keys(COLUMNS).map(c=>'DROP COLUMN '+c).join(', '));
    const removed=await rollbackClient.query("DELETE FROM schema_migrations WHERE version='013' AND checksum=$1 RETURNING version",[items[12].checksum]);
    if(removed.rows.length!==1)throw Error('EVALUATION013_ROLLBACK_LEDGER_DENIED');
    await rollbackClient.query('COMMIT');
  }catch(e){try{await rollbackClient.query('ROLLBACK');}catch{discardRollbackClient=true;}throw e;}
  finally{if(discardRollbackClient)rollbackClient.release(true);else rollbackClient.release();}
  const rolledBack=await prepareOrApplyEvaluation013({env:evaluationEnv,buildIdentity,db,migrations:items.slice(0,13)});
  if(rolledBack.before!=='PENDING_013')throw Error('EVALUATION013_ROLLBACK_POSTCHECK_FAILED');
  const restored013=await prepareOrApplyEvaluation013({env:apply013,buildIdentity,db,migrations:items.slice(0,13)});
  if(!restored013.applied||restored013.after!=='ALREADY_APPLIED')throw Error('EVALUATION013_ROLLBACK_REAPPLY_FAILED');
  console.log('EVALUATION013_NATIVE_EMPTY_ROLLBACK_REAPPLY=PASS');

  // Exercise the exact DEV release entrypoint on the admitted disposable native DB.
  const {prepareOrApply659}=await import('./db-evaluation-migrate-014-016.mjs');
  const p659Env={...evaluationEnv,P659_MIGRATION_MODE:'inspect'};
  const before659=await prepareOrApply659({env:p659Env,buildIdentity,db,migrations:items.slice(0,16)});
  if(before659.before!=='PENDING_014_016'||before659.applied.length)throw Error('P659_MIGRATION_NATIVE_INSPECT');
  const env659={...p659Env,P659_MIGRATION_MODE:'apply',P659_MIGRATION_OWNER_GATE:'APPROVE_659_DEV_NILE_014_016_'+source};
  const next=await prepareOrApply659({env:env659,buildIdentity,db,migrations:items.slice(0,16)});
  if(next.after!=='ALREADY_APPLIED'||next.applied.length!==3||next.applied[0]!=='014_shared_evaluation_basis.sql'||next.applied[1]!=='015_profile_job_read_model.sql'||next.applied[2]!=='016_shared_basis_temporal_validity.sql')
    throw Error('W025_M01 014 apply mismatch');
  const retry659=await prepareOrApply659({env:env659,buildIdentity,db,migrations:items.slice(0,16)});
  if(retry659.before!=='ALREADY_APPLIED'||retry659.applied.length)throw Error('P659_MIGRATION_NATIVE_RETRY');
  console.log('P659_MIGRATION_NATIVE_INSPECT_APPLY_RETRY=PASS');
  const initial=await db.query('SELECT generation,journal_complete FROM job_evaluation_generation WHERE singleton=true');
  if(initial.rows.length!==1||String(initial.rows[0].generation)!=='0'||initial.rows[0].journal_complete!==false)
    throw Error('W025_M01 014 initial generation mismatch');
  for(const name of ['job_change_journal','job_evaluation_basis','job_evaluation_basis_state']){
    const exists=await db.query('SELECT to_regclass($1) IS NOT NULL AS present',['public.'+name]);
    if(exists.rows[0]?.present!==true)throw Error('W025_M01 014 missing '+name);
  }
  console.log('EVALUATION014_NATIVE_ADDITIVE_SCHEMA=PASS');
  for(const name of ['profile_job_model_build','profile_job_read_model','profile_job_model_pointer']){
    const exists=await db.query('SELECT to_regclass($1) IS NOT NULL AS present',['public.'+name]);
    if(exists.rows[0]?.present!==true)throw Error('W025_M01 015 missing '+name);
  }
  console.log('EVALUATION015_NATIVE_ADDITIVE_SCHEMA=PASS');
  const {rebuildSharedBasisTx,beginCatalogWriterTx,invalidateSharedBasisTx,refreshSharedBasisDeltaTx}=await import('../src/shared-evaluation-basis.js');
  const {randomUUID}=await import('node:crypto');
  const client=await db.connect();
  try{
    await client.query('BEGIN');
    const anchor=new Date('2026-01-01T00:00:00Z'),future=new Date('2026-01-02T00:00:00Z');
    const job=randomUUID(),posting=randomUUID();
    await client.query(`INSERT INTO canonical_jobs(job_id,title,company,country_codes,work_mode,role_family,lifecycle_status,first_seen_at,last_seen_at,payload)
      VALUES($1,'Technical Project Manager','P659 native',ARRAY['RO']::text[],'remote','PROJECT_DELIVERY_MANAGEMENT','ACTIVE',$2,$2,'{}'::jsonb)`,[job,anchor]);
    await client.query(`INSERT INTO source_postings(posting_id,job_id,source_id,source_name,identity_kind,identity_value,external_job_id,posted_at,lifecycle_status,first_seen_at,last_seen_at,seen_run_id,payload)
      VALUES($1,$2,'p659-native','P659 native','EXTERNAL_ID',$3,$3,$4,'ACTIVE',$5,$5,'p659-native','{}'::jsonb)`,[posting,job,posting,future,anchor]);
    const tx={query:(sql,params)=>client.query(sql,params)};
    const built=await rebuildSharedBasisTx(tx,anchor);
    if(built.complete||built.proof.validUntil!==future.toISOString()||built.proof.expected!==built.written)throw Error('P659 native temporal proof mismatch');
    const captureEnv={APP_ENV:'dev',JSCC_659_JOURNAL:'1'};
    const certified=await rebuildSharedBasisTx(tx,anchor,{env:captureEnv});
    if(!certified.complete)throw Error('P659 native baseline not certified');
    await beginCatalogWriterTx(tx,captureEnv);
    await client.query('DELETE FROM source_postings WHERE posting_id=$1',[posting]);
    await client.query('DELETE FROM canonical_jobs WHERE job_id=$1',[job]);
    await invalidateSharedBasisTx(tx,[job],{kind:'DELETE'});
    const delta=await refreshSharedBasisDeltaTx(tx,{from:certified.generation,anchor});
    if(!delta.complete||delta.removed!==1||delta.proof.expected!==built.proof.expected-1)throw Error('P659 native delete delta mismatch');
    const repeated=await rebuildSharedBasisTx(tx,anchor);
    if(repeated.proof.expected!==built.proof.expected-1)throw Error('P659 repeated rebuild left stale identity');
    await beginCatalogWriterTx(tx,{APP_ENV:'dev'});
    await invalidateSharedBasisTx(tx,[job],{capture:false});
    const dirty=await client.query('SELECT journal_complete FROM job_evaluation_generation WHERE singleton=true');
    if(dirty.rows[0]?.journal_complete!==false)throw Error('P659 unjournaled writer did not invalidate baseline');
    await client.query('ROLLBACK');
    console.log('EVALUATION016_NATIVE_TEMPORAL_PROOF=PASS');
  }catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
  // Certify the same bounded entrypoint used by the DEV release, on disposable CI only.
  const {prepareOrApplyEmail017}=await import('./db-email-migrate-017.mjs');
  const emailEnv={...evaluationEnv,EMAIL017_MODE:'inspect'};
  const before017=await prepareOrApplyEmail017({env:emailEnv,buildIdentity,db,migrations:items});
  if(before017.before!=='PENDING_017'||before017.applied)throw Error('EMAIL017_NATIVE_INSPECT_MISMATCH');
  const apply017={...emailEnv,EMAIL017_MODE:'apply',EMAIL017_OWNER_GATE:'APPROVE_EMAIL_DEV_NILE_017_'+source};
  const applied017=await prepareOrApplyEmail017({env:apply017,buildIdentity,db,migrations:items});
  if(!applied017.applied||applied017.after!=='ALREADY_APPLIED')throw Error('EMAIL017_NATIVE_APPLY_MISMATCH');
  const retry017=await prepareOrApplyEmail017({env:apply017,buildIdentity,db,migrations:items});
  if(retry017.applied||retry017.after!=='ALREADY_APPLIED')throw Error('EMAIL017_NATIVE_RETRY_MISMATCH');
  console.log('EMAIL017_NATIVE_ENTRYPOINT_INSPECT_APPLY_RETRY=PASS');
  // Future migrations are executed generically only on this disposable CI instance.
  const futureMigration=await migrate({db});
  if(JSON.stringify(futureMigration.applied)!==JSON.stringify(items.slice(17).map(m=>m.name))||futureMigration.current!==items.at(-1).version)throw Error('W025_FUTURE_MIGRATION_MISMATCH');
  for(const name of ['email_password_credential','email_auth_challenge','email_auth_rate_limit']){
    const present=await db.query('SELECT to_regclass($1) IS NOT NULL AS present',['public.'+name]);
    if(present.rows[0]?.present!==true)throw Error('EMAIL017_NATIVE_SCHEMA_MISSING');
  }
  console.log('EMAIL017_NATIVE_APPLY=PASS');
  const stored=await db.query('SELECT version,checksum FROM schema_migrations ORDER BY version');
  if(stored.rows.length!==items.length||stored.rows.some((r,i)=>r.version!==items[i].version||r.checksum!==items[i].checksum))
    throw new Error('W025_M01 checksum mismatch');
  const schema=await db.query("SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='coverage_scope_state' AND column_name='role_subfamilies'");
  if(schema.rowCount!==1)throw new Error('W025_M01 role family schema absent');
  const requestTable=await db.query("SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='refresh_requests' AND column_name='tenant_id'");
  if(requestTable.rowCount!==1)throw new Error('Retrieve request tenant schema absent');
  console.log('W025_MIGRATIONS_FIRST=PASS');
  const second=await migrate({db});
  if(second.applied.length!==0||second.current!==items.at(-1).version)throw new Error('W025_M02 not idempotent');
  const again=await db.query('SELECT version,checksum FROM schema_migrations ORDER BY version');
  if(JSON.stringify(stored.rows)!==JSON.stringify(again.rows))throw new Error('W025_M02 migration ledger changed');
  console.log('W025_MIGRATIONS_IDEMPOTENCE=PASS');
}finally{await db.end();}
