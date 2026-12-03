// #659: exact additive 014–016 release; existing DEV migration Job only.
import {pathToFileURL} from 'node:url';
import {loadMigrations} from '../src/db/migrations.js';
import {getMigrationPool,closeMigrationPool} from '../src/db/pool.js';
import {migrationDatabaseConfig} from '../src/db/config.js';
const TARGET=['014_shared_evaluation_basis.sql','015_profile_job_read_model.sql','016_shared_basis_temporal_validity.sql'];
const TABLES=['job_evaluation_generation','job_change_journal','job_evaluation_basis','job_evaluation_basis_state','profile_job_model_build','profile_job_read_model','profile_job_model_pointer'];
const TEMPORAL=['temporal_certified','valid_until','delta_epoch_anchor'];
const fail=code=>{throw Object.assign(new Error(code),{code});};
export function admit659(env,identity){
 const source=identity?.sourceSha,mode=env.P659_MIGRATION_MODE;
 if(env.APP_ENV!=='dev'||env.CLOUD_RUN_JOB!=='jscc-db-migrate-dev'||!(/^[a-f0-9]{40}$/).test(source||'')||
    env.SOURCE_SHA!==source||identity.runtimeDataSha!==source)fail('P659_MIGRATION_SCOPE_DENIED');
 if(mode==='inspect'){if(env.P659_MIGRATION_OWNER_GATE)fail('P659_MIGRATION_GATE_UNEXPECTED');}
 else if(mode==='apply'){if(env.P659_MIGRATION_OWNER_GATE!=='APPROVE_659_DEV_NILE_014_016_'+source)fail('P659_MIGRATION_GATE_DENIED');}
 else fail('P659_MIGRATION_MODE_DENIED');
 return {source,mode};
}
export function ledger659(files,rows){
 if(![16,17].includes(files.length)||(files.length===17&&files[16].name!=='017_email_auth.sql')||files.some((m,i)=>m.version!==String(i+1).padStart(3,'0'))||
    TARGET.some((name,i)=>files[i+13].name!==name))fail('P659_MIGRATION_INVENTORY_DENIED');
 if(![13,16].includes(rows.length)||rows.some((row,i)=>String(row.version)!==files[i].version||
    row.name!==files[i].name||row.checksum!==files[i].checksum))fail('P659_MIGRATION_LEDGER_MISMATCH');
 return rows.length===13?'PENDING_014_016':'ALREADY_APPLIED';
}
async function inspect(client,files){
 const rows=(await client.query('SELECT version,name,checksum FROM schema_migrations ORDER BY version')).rows;
 const state=ledger659(files,rows);
 for(const name of TABLES){
  const found=(await client.query('SELECT to_regclass($1) IS NOT NULL AS present',['public.'+name])).rows[0]?.present;
  if(found!==(state==='ALREADY_APPLIED'))fail('P659_MIGRATION_OBJECT_DRIFT');
 }
 if(state==='ALREADY_APPLIED'){
  const cols=(await client.query("SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name='job_evaluation_basis_state' AND column_name=ANY($1::text[])",[TEMPORAL])).rows;
  if(cols.length!==TEMPORAL.length||TEMPORAL.some(c=>!cols.some(x=>x.column_name===c)))fail('P659_MIGRATION_TEMPORAL_DRIFT');
  const g=(await client.query('SELECT generation,journal_complete FROM job_evaluation_generation WHERE singleton=true')).rows;
  if(g.length!==1||!/^\d+$/.test(String(g[0].generation))||typeof g[0].journal_complete!=='boolean')fail('P659_MIGRATION_GENERATION_DRIFT');
 }
 return state;
}
export async function prepareOrApply659({env=process.env,buildIdentity,db,migrations}={}){
 const {mode,source}=admit659(env,buildIdentity);
 migrationDatabaseConfig(env);
 const files=migrations||await loadMigrations();
 const client=await (db||getMigrationPool(env)).connect();
 let committed=false,discard=false;
 try{
  await client.query(mode==='inspect'?'BEGIN READ ONLY':'BEGIN');
  if((await client.query('SELECT current_database() AS db')).rows[0]?.db!=='jobsearch_dev')fail('P659_MIGRATION_DB_DENIED');
  if(mode==='apply'){
   const lock=await client.query("SELECT version FROM schema_migrations WHERE version='013' FOR UPDATE");
   if(lock.rows.length!==1||String(lock.rows[0].version)!=='013')fail('P659_MIGRATION_LOCK_DENIED');
  }
  const before=await inspect(client,files);
  const applied=[];
  if(mode==='apply'&&before==='PENDING_014_016'){
   for(const m of files.slice(13,16)){
    await client.query(m.sql);
    await client.query('INSERT INTO schema_migrations(version,name,checksum) VALUES ($1,$2,$3)',[m.version,m.name,m.checksum]);
    applied.push(m.name);
   }
  }
  await client.query('COMMIT');committed=true;
  const after=applied.length?await inspect(client,files):before;
  if(applied.length&&after!=='ALREADY_APPLIED')fail('P659_MIGRATION_POSTCHECK_FAILED');
  return {status:'ok',environment:'dev',source_sha:source,mode,before,after,applied};
 }catch(e){if(!committed){try{await client.query('ROLLBACK');}catch{discard=true;}}throw e;}
 finally{if(discard)client.release(true);else client.release();}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{
  const {BUILD_IDENTITY}=await import('../src/build-identity.generated.js');
  console.log(JSON.stringify(await prepareOrApply659({buildIdentity:BUILD_IDENTITY})));
 }catch(e){
  console.error(/^P659_MIGRATION_[A-Z_0-9]+$/.test(e?.code||'')?e.code:'P659_MIGRATION_FAILED');
  process.exitCode=86;
 }finally{await closeMigrationPool();}
}
