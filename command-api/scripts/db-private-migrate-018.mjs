// Exact-source DEV-only staged migration. No generic apply authorization.
import {pathToFileURL} from 'node:url';
import {loadPrivate018Inventory} from '../src/db/migrations.js';
import {getMigrationPool,closeMigrationPool} from '../src/db/pool.js';
import {migrationDatabaseConfig} from '../src/db/config.js';
const TARGET='018_private_source_posting.sql';
const fail=code=>{throw Object.assign(new Error(code),{code});};
export function admitPrivate018(env,identity){
 const source=identity?.sourceSha,mode=env.PRIVATE018_MODE;
 if(env.APP_ENV!=='dev'||env.CLOUD_RUN_JOB!=='jscc-db-migrate-dev'||!/^[a-f0-9]{40}$/.test(source||'')||env.SOURCE_SHA!==source||identity.runtimeDataSha!==source)fail('PRIVATE018_SCOPE_DENIED');
 if(mode==='inspect'){if(env.PRIVATE018_OWNER_GATE)fail('PRIVATE018_GATE_UNEXPECTED');}
 else if(mode==='apply'){if(env.PRIVATE018_OWNER_GATE!=='APPROVE_PRIVATE_DEV_NILE_018_'+source)fail('PRIVATE018_GATE_DENIED');}
 else fail('PRIVATE018_MODE_DENIED');
 return {source,mode};
}
export function ledgerPrivate018(files,rows){
 if(files.length!==18||files[16].name!=='017_email_auth.sql'||files[17].name!==TARGET||files.some((m,i)=>m.version!==String(i+1).padStart(3,'0')))fail('PRIVATE018_INVENTORY_DENIED');
 if(![17,18].includes(rows.length)||rows.some((r,i)=>String(r.version)!==files[i].version||r.name!==files[i].name||r.checksum!==files[i].checksum))fail('PRIVATE018_LEDGER_MISMATCH');
 return rows.length===17?'PENDING_018':'ALREADY_APPLIED';
}
async function inspect(client,files){
 const rows=(await client.query('SELECT version,name,checksum FROM schema_migrations ORDER BY version')).rows;
 const state=ledgerPrivate018(files,rows);
 const present=(await client.query('SELECT to_regclass($1) IS NOT NULL AS present',['public.private_source_posting'])).rows[0]?.present;
 if(present!==(state==='ALREADY_APPLIED'))fail('PRIVATE018_SCHEMA_DRIFT');
 if(present){
  const cols=(await client.query("SELECT column_name,data_type,is_nullable FROM information_schema.columns WHERE table_schema='public' AND table_name='private_source_posting' ORDER BY column_name")).rows;
  const expected={tenant_id:'uuid',source_id:'integer',provider_posting_id:'text',source_url:'text',title:'text',publication_at:'timestamp with time zone',observed_at:'timestamp with time zone',retention_until:'timestamp with time zone',posting_status:'text',eligibility_state:'text'};
  if(cols.length!==Object.keys(expected).length||cols.some(c=>expected[c.column_name]!==c.data_type||c.is_nullable!==(c.column_name==='publication_at'?'YES':'NO')))fail('PRIVATE018_COLUMN_DRIFT');
  for(const name of ['private_source_posting_feed_idx','private_source_posting_retention_idx']){
   const found=(await client.query('SELECT to_regclass($1) IS NOT NULL AS present',['public.'+name])).rows[0]?.present;
   if(found!==true)fail('PRIVATE018_INDEX_DRIFT');
  }
 }
 return state;
}
export async function prepareOrApplyPrivate018({env=process.env,buildIdentity,db,migrations}={}){
 const {mode,source}=admitPrivate018(env,buildIdentity);
 migrationDatabaseConfig(env);
 const files=migrations||await loadPrivate018Inventory();
 const client=await (db||getMigrationPool(env)).connect();
 let committed=false,discard=false;
 try{
  await client.query(mode==='inspect'?'BEGIN READ ONLY':'BEGIN');
  if((await client.query('SELECT current_database() AS db')).rows[0]?.db!=='jobsearch_dev')fail('PRIVATE018_DATABASE_DENIED');
  if(mode==='apply'){
   const lock=await client.query("SELECT version FROM schema_migrations WHERE version='017' FOR UPDATE");
   if(lock.rows.length!==1||String(lock.rows[0].version)!=='017')fail('PRIVATE018_LOCK_DENIED');
  }
  const before=await inspect(client,files);
  let applied=false;
  if(mode==='apply'&&before==='PENDING_018'){
   const m=files[17];
   await client.query(m.sql);
   await client.query('INSERT INTO schema_migrations(version,name,checksum) VALUES ($1,$2,$3)',[m.version,m.name,m.checksum]);
   applied=true;
  }
  const after=applied?await inspect(client,files):before;
  if(applied&&after!=='ALREADY_APPLIED')fail('PRIVATE018_POSTCHECK_FAILED');
  await client.query('COMMIT');committed=true;
  return {status:'ok',environment:'dev',source_sha:source,mode,before,after,applied,migration:TARGET};
 }catch(e){if(!committed){try{await client.query('ROLLBACK');}catch{discard=true;}}throw e;}
 finally{if(discard)client.release(true);else client.release();}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{
  const {BUILD_IDENTITY}=await import('../src/build-identity.generated.js');
  console.log(JSON.stringify(await prepareOrApplyPrivate018({buildIdentity:BUILD_IDENTITY})));
 }catch(e){console.error(/^PRIVATE018_[A-Z_0-9]+$/.test(e?.code||'')?e.code:'PRIVATE018_EXECUTION_FAILED');process.exitCode=86;}
 finally{await closeMigrationPool();}
}
