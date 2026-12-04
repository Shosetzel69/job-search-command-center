// #738: bounded DEV-only migration. No generic apply authorization.
import {pathToFileURL} from 'node:url';
import {loadMigrations} from '../src/db/migrations.js';
import {getMigrationPool,closeMigrationPool} from '../src/db/pool.js';
import {migrationDatabaseConfig} from '../src/db/config.js';
const TARGET='017_email_auth.sql';
const fail=code=>{throw Object.assign(new Error(code),{code});};
export function admitEmail017(env,identity){
 const source=identity?.sourceSha,mode=env.EMAIL017_MODE;
 if(env.APP_ENV!=='dev'||env.CLOUD_RUN_JOB!=='jscc-db-migrate-dev'||!/^[a-f0-9]{40}$/.test(source||'')||env.SOURCE_SHA!==source||identity.runtimeDataSha!==source)fail('EMAIL017_SCOPE_DENIED');
 if(mode==='inspect'){if(env.EMAIL017_OWNER_GATE)fail('EMAIL017_GATE_UNEXPECTED');}
 else if(mode==='apply'){if(env.EMAIL017_OWNER_GATE!=='APPROVE_EMAIL_DEV_NILE_017_'+source)fail('EMAIL017_GATE_DENIED');}
 else fail('EMAIL017_MODE_DENIED');
 return {source,mode};
}
export function ledgerEmail017(files,rows){
 if(files.length<17||files[16].name!==TARGET||files.some((m,i)=>m.version!==String(i+1).padStart(3,'0')))fail('EMAIL017_INVENTORY_DENIED');
 if(![16,17].includes(rows.length)||rows.some((r,i)=>String(r.version)!==files[i].version||r.name!==files[i].name||r.checksum!==files[i].checksum))fail('EMAIL017_LEDGER_MISMATCH');
 return rows.length===16?'PENDING_017':'ALREADY_APPLIED';
}
async function inspect(client,files){
 const rows=(await client.query('SELECT version,name,checksum FROM schema_migrations ORDER BY version')).rows;
 const state=ledgerEmail017(files,rows);
 for(const name of ['email_password_credential','email_auth_challenge','email_auth_rate_limit']){
  const found=(await client.query('SELECT to_regclass($1) IS NOT NULL AS present',['public.'+name])).rows[0]?.present;
  if(found!==(state==='ALREADY_APPLIED'))fail('EMAIL017_SCHEMA_DRIFT');
 }
 return state;
}
export async function prepareOrApplyEmail017({env=process.env,buildIdentity,db,migrations}={}){
 const {mode,source}=admitEmail017(env,buildIdentity);
 migrationDatabaseConfig(env);
 const files=migrations||await loadMigrations();
 const client=await (db||getMigrationPool(env)).connect();
 let committed=false,discard=false;
 try{
  await client.query(mode==='inspect'?'BEGIN READ ONLY':'BEGIN');
  if((await client.query('SELECT current_database() AS db')).rows[0]?.db!=='jobsearch_dev')fail('EMAIL017_DATABASE_DENIED');
  if(mode==='apply'){
   const lock=await client.query("SELECT version FROM schema_migrations WHERE version='016' FOR UPDATE");
   if(lock.rows.length!==1||String(lock.rows[0].version)!=='016')fail('EMAIL017_LOCK_DENIED');
  }
  const before=await inspect(client,files);
  let applied=false;
  if(mode==='apply'&&before==='PENDING_017'){
   const m=files[16];
   await client.query(m.sql);
   await client.query('INSERT INTO schema_migrations(version,name,checksum) VALUES ($1,$2,$3)',[m.version,m.name,m.checksum]);
   applied=true;
  }
  await client.query('COMMIT');committed=true;
  const after=applied?await inspect(client,files):before;
  if(applied&&after!=='ALREADY_APPLIED')fail('EMAIL017_POSTCHECK_FAILED');
  return {status:'ok',environment:'dev',source_sha:source,mode,before,after,applied,migration:TARGET};
 }catch(e){if(!committed){try{await client.query('ROLLBACK');}catch{discard=true;}}throw e;}
 finally{if(discard)client.release(true);else client.release();}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{
  const {BUILD_IDENTITY}=await import('../src/build-identity.generated.js');
  console.log(JSON.stringify(await prepareOrApplyEmail017({buildIdentity:BUILD_IDENTITY})));
 }catch(e){console.error(/^EMAIL017_[A-Z_0-9]+$/.test(e?.code||'')?e.code:'EMAIL017_EXECUTION_FAILED');process.exitCode=86;}
 finally{await closeMigrationPool();}
}
