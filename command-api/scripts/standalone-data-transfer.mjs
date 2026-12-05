// Operator-only selective DEV migration. Not included in the product images.
import { createHash, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import pg from 'pg';
import { loadMigrations } from '../src/db/migrations.js';
import { hashPassword, normalizeEmail } from '../src/email-auth-crypto.js';
import { establishTenantContext, requireUuid } from '../src/db/tenant-gateway.js';

export const SHARED = Object.freeze(['app_user','user_identity','profile','canonical_jobs','source_postings']);
export const PERSONAL = Object.freeze(['candidate_profile','search_profile','search_profile_preferences','profile_preferences','applications','profile_notes','profile_ui_preferences','profile_job_state']);
export const CONFIG = Object.freeze(['collection_policy','account_capacity_policy','system_bootstrap']);
export const EXCLUDED = Object.freeze(['user_session','email_auth_challenge','email_auth_rate_limit','profile_job_evaluation','profile_job_count_snapshots','refresh_requests','profile_job_model_build','profile_job_read_model','profile_job_model_pointer','job_change_journal','job_evaluation_basis','job_evaluation_basis_state','coverage_scope_state','search_runs','source_run_results','account_deletion_audit']);
const PK = Object.freeze({app_user:['user_id'],user_identity:['identity_id'],profile:['profile_id'],canonical_jobs:['job_id'],source_postings:['posting_id'],candidate_profile:['tenant_id','candidate_profile_id'],search_profile:['tenant_id','search_profile_id'],search_profile_preferences:['tenant_id','search_profile_id'],profile_preferences:['tenant_id'],applications:['tenant_id','application_id'],profile_notes:['tenant_id','note_id'],profile_ui_preferences:['tenant_id'],profile_job_state:['tenant_id','job_id'],collection_policy:['singleton'],account_capacity_policy:['singleton'],system_bootstrap:['singleton']});
const TABLES = [...SHARED,...PERSONAL,...CONFIG];
const MAX_ROWS=25000, MAX_BYTES=32*1024*1024;
const sha=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const die=code=>{throw new Error(code);};
const need=(ok,code)=>{if(!ok)die(code);};
const ident=x=>{need(typeof x==='string'&&/^[a-z][a-z0-9_]*$/.test(x),'INVALID_IDENTIFIER');return '"'+x+'"';};
const relation=t=>{need(TABLES.includes(t),'TABLE_DENIED');return 'public.'+ident(t);};
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const sorted=(xs)=>[...new Set(xs)].sort();

export function validateBinding(cfg,sourceUrl,targetUrl) {
  need(cfg&&typeof cfg==='object'&&same(Object.keys(cfg).sort(),['source','target','source_sha','source_frozen','target_private','provider_identity_verified'].sort()),'MANIFEST_KEYS');
  need(cfg.source_frozen===true&&cfg.target_private===true&&cfg.provider_identity_verified===true,'OPERATOR_ATTESTATION_REQUIRED');
  need(/^[a-f0-9]{40}$/.test(cfg.source_sha),'SOURCE_SHA_REQUIRED');
  const parse=(side,raw)=>{
    const x=cfg[side];
    need(x&&same(Object.keys(x).sort(),['provider_database_id','host','port','role','database'].sort()),'ENDPOINT_KEYS');
    need(typeof x.provider_database_id==='string'&&/^[A-Za-z0-9_-]{8,128}$/.test(x.provider_database_id),'PROVIDER_ID_REQUIRED');
    need(typeof x.host==='string'&&/^[A-Za-z0-9.-]+$/.test(x.host)&&typeof x.role==='string'&&x.role.length>0&&x.role.length<=128&&Number.isInteger(x.port)&&x.port>0&&x.port<65536&&x.database==='jobsearch_dev','DEV_ENDPOINT_REQUIRED');
    let u;try{u=new URL(raw);}catch{die('INVALID_CONNECTION_URL');}
    need(['postgres:','postgresql:'].includes(u.protocol)&&u.hostname===x.host.toLowerCase()&&Number(u.port||5432)===x.port&&decodeURIComponent(u.pathname.slice(1))===x.database&&decodeURIComponent(u.username)===x.role&&u.password&&!u.hash,'CONNECTION_BINDING_MISMATCH');
    // Do not let URL options downgrade TLS or override database identity.
    need([...u.searchParams].every(([k,v])=>k==='sslmode'&&v==='verify-full')&&u.searchParams.getAll('sslmode').length<=1,'UNSUPPORTED_URL_OPTIONS');
    return {host:u.hostname,port:x.port,user:x.role,password:decodeURIComponent(u.password),database:x.database,ssl:{rejectUnauthorized:true},max:1,connectionTimeoutMillis:10000,idleTimeoutMillis:1000,allowExitOnIdle:true};
  };
  const src=parse('source',sourceUrl), dst=parse('target',targetUrl);
  need(cfg.source.provider_database_id!==cfg.target.provider_database_id,'SAME_PROVIDER_DATABASE');
  // Conservative: same gateway/port cannot be disambiguated by SQL database name alone.
  need(src.host!==dst.host||src.port!==dst.port,'ENDPOINT_NOT_DISTINGUISHABLE');
  return {src,dst};
}

async function tx(pool,readonly,tenant,fn) {
  const c=await pool.connect();let discard=false;
  try {
    await c.query(readonly?'BEGIN READ ONLY':'BEGIN');
    if(tenant)await establishTenantContext(c,tenant);
    const value=await fn(c);
    await c.query(readonly?'ROLLBACK':'COMMIT');return value;
  }catch(e){try{await c.query('ROLLBACK');}catch{discard=true;}throw e;}
  finally{c.release(discard);}
}
async function inspect(pool,binding) {
  return tx(pool,true,null,async c=>{
    const i=(await c.query("SELECT current_database() AS db,current_user AS role,current_setting('TimeZone') AS tz,current_setting('transaction_read_only') AS ro")).rows[0];
    need(i?.db===binding.database&&i.role===binding.role&&i.ro==='on','DATABASE_IDENTITY_MISMATCH');
    const actual=(await c.query('SELECT version,name,checksum FROM public.schema_migrations ORDER BY version')).rows;
    const expected=(await loadMigrations()).map(({version,name,checksum})=>({version,name,checksum}));
    need(same(actual,expected),'SCHEMA_LEDGER_MISMATCH');
    const cols=(await c.query("SELECT table_name,column_name,udt_name,data_type,is_generated FROM information_schema.columns WHERE table_schema='public' AND table_name=ANY($1::text[]) ORDER BY table_name,ordinal_position",[TABLES])).rows;
    const schema={};
    for(const t of TABLES){
      const rows=cols.filter(x=>x.table_name===t);
      need(rows.length>0&&rows.length<=100&&rows.every(x=>x.is_generated==='NEVER'),'UNSUPPORTED_COLUMN_SCHEMA');
      schema[t]=rows.map(x=>({name:x.column_name,type:x.udt_name,data_type:x.data_type}));
      for(const x of schema[t])ident(x.name);
      need(PK[t].every(k=>schema[t].some(x=>x.name===k)),'PRIMARY_KEY_COLUMN_MISSING');
    }
    return {schema,tz:i.tz,ledger:sha(expected)};
  });
}
function readSql(t,cols,where='') {
  return 'SELECT '+cols.map(x=>ident(x.name)+'::text AS '+ident(x.name)).join(',')+' FROM '+relation(t)+where+' ORDER BY '+PK[t].map(ident).join(',')+' LIMIT '+(MAX_ROWS+1);
}
function budget(){return {rows:0,bytes:0};}
async function readRows(c,t,schema,b,where='',args=[]){
  const result=await c.query(readSql(t,schema[t],where),args);
  need(result.rows.length<=MAX_ROWS,'ROW_LIMIT');
  for(const row of result.rows){
    need(Object.keys(row).length===schema[t].length&&Object.values(row).every(v=>v===null||typeof v==='string'),'ROW_ENCODING');
    b.rows++;b.bytes+=Buffer.byteLength(JSON.stringify(row));
    need(b.rows<=MAX_ROWS&&b.bytes<=MAX_BYTES,'SNAPSHOT_LIMIT');
  }
  return result.rows;
}
async function insertRows(c,t,schema,rows){
  const cols=schema[t].map(x=>x.name);
  const statement='INSERT INTO '+relation(t)+' ('+cols.map(ident).join(',')+') VALUES ('+cols.map((_,i)=>'$'+(i+1)).join(',')+')';
  for(const row of rows){
    need((await c.query(statement,cols.map(k=>row[k]))).rowCount===1,'INSERT_COUNT_MISMATCH');
  }
}
async function updateSingleton(c,t,schema,row){
  need(CONFIG.includes(t)&&row.singleton==='true','CONFIG_SINGLETON');
  const cols=schema[t].map(x=>x.name).filter(k=>k!=='singleton');
  need((await c.query('UPDATE '+relation(t)+' SET '+cols.map((k,i)=>ident(k)+'=$'+(i+1)).join(',')+' WHERE singleton=true',cols.map(k=>row[k]))).rowCount===1,'CONFIG_UPDATE_COUNT');
}
export function validateAccounts(shared,tenants) {
  const users=new Map(shared.app_user.map(x=>[requireUuid(x.user_id,'user'),x]));
  const profiles=new Map(shared.profile.map(x=>[requireUuid(x.profile_id,'profile'),x]));
  need(users.size===shared.app_user.length&&profiles.size===shared.profile.length&&users.size===profiles.size,'ACCOUNT_MAPPING_COUNT');
  const byUser=new Set();
  for(const p of profiles.values()){
    need(users.has(p.user_id)&&!byUser.has(p.user_id)&&p.provisioned_at!==null,'INCOMPLETE_PROFILE');
    byUser.add(p.user_id);
  }
  need(same(sorted(tenants),sorted([...profiles.keys()])),'TENANT_MAPPING_MISMATCH');
  const subjects=new Set(),identityKeys=new Set(),identityUsers=new Set();
  for(const u of users.values())need(['ACTIVE','DEACTIVATED'].includes(u.status)&&['ADMIN','USER'].includes(u.role)&&u.deletion_started_at===null&&u.deletion_initiated_by===null,'ACCOUNT_LIFECYCLE_INCOMPLETE');
  for(const i of shared.user_identity){
    requireUuid(i.identity_id,'identity');
    need(users.has(i.user_id)&&['GOOGLE','EMAIL'].includes(i.provider)&&typeof i.provider_subject==='string'&&i.provider_subject.length>0,'IDENTITY_MAPPING');
    const subject=i.provider+':'+i.provider_subject, key=i.user_id+':'+i.provider;
    need(!subjects.has(subject)&&!identityKeys.has(key),'IDENTITY_COLLISION');
    subjects.add(subject);identityKeys.add(key);identityUsers.add(i.user_id);
    if(i.provider==='EMAIL')need(i.email_verified==='true'&&normalizeEmail(i.email)===i.provider_subject,'UNVERIFIED_EMAIL_IDENTITY');
  }
  need(identityUsers.size===users.size,'IDENTITY_MISSING');
  return {profiles:[...profiles.values()],email:shared.user_identity.filter(i=>i.provider==='EMAIL')};
}
export function validatePersonal(tenant,domain){
  for(const t of PERSONAL)need(Array.isArray(domain[t])&&domain[t].every(x=>x.tenant_id===tenant),'PERSONAL_TENANT_MISMATCH');
  const candidates=new Set(domain.candidate_profile.map(x=>requireUuid(x.candidate_profile_id,'candidate')));
  const profiles=new Set(domain.search_profile.map(x=>requireUuid(x.search_profile_id,'search profile')));
  need(domain.search_profile.filter(x=>x.status==='ACTIVE').length===1&&domain.search_profile.every(x=>candidates.has(x.candidate_profile_id)),'SEARCH_PROFILE_INVARIANT');
  const prefs=new Set(domain.search_profile_preferences.map(x=>x.search_profile_id));
  need(domain.search_profile_preferences.every(x=>profiles.has(x.search_profile_id))&&domain.search_profile.filter(x=>x.status==='ACTIVE').every(x=>prefs.has(x.search_profile_id)),'SEARCH_PREFERENCES_INVARIANT');
  return sorted(['applications','profile_notes','profile_job_state'].flatMap(t=>domain[t].map(x=>x.job_id).filter(x=>x!==null)).map(x=>requireUuid(x,'job')));
}
export function closureCheck(ids,jobs,postings){
  const jobset=new Set(jobs.map(x=>x.job_id)), postset=new Set(postings.map(x=>x.posting_id));
  need(ids.every(id=>jobset.has(id)),'MISSING_REFERENCED_JOB');
  need(postings.every(x=>jobset.has(x.job_id)&&(!x.repost_of_posting_id||postset.has(x.repost_of_posting_id))),'REPOST_CLOSURE_INCOMPLETE');
}
async function snapshot(pool,schema){
  const b=budget(),shared={},personal={},config={};
  const tenants=await tx(pool,true,null,async c=>{
    for(const t of SHARED.slice(0,3))shared[t]=await readRows(c,t,schema,b);
    for(const t of CONFIG){config[t]=await readRows(c,t,schema,b);need(config[t].length===1,'CONFIG_SINGLETON');}
    const rows=(await c.query('SELECT id::text AS id FROM public.tenants ORDER BY id LIMIT 25001')).rows;
    need(rows.length<=MAX_ROWS,'TENANT_LIMIT');
    const running=(await c.query("SELECT count(*)::text AS n FROM public.search_runs WHERE status NOT IN ('completed','completed_with_errors','failed','cancelled','canceled','timed_out')")).rows[0]?.n;
    need(running==='0','SOURCE_RUN_ACTIVE');
    return rows.map(x=>requireUuid(x.id,'tenant'));
  });
  const a=validateAccounts(shared,tenants);let ids=[];
  for(const p of a.profiles){
    const t=p.profile_id;
    personal[t]=await tx(pool,true,t,async c=>{
      const domain={};for(const table of PERSONAL)domain[table]=await readRows(c,table,schema,b,' WHERE tenant_id=$1',[t]);return domain;
    });
    ids.push(...validatePersonal(t,personal[t]));
  }
  ids=sorted(ids);
  // Bounded transitive closure: include all postings of referenced jobs and
  // any repost ancestors, then all postings of newly reached canonical jobs.
  await tx(pool,true,null,async c=>{
    const j=new Map(),p=new Map(),pendingJobs=new Set(ids),pendingPosts=new Set();
    while(pendingJobs.size||pendingPosts.size){
      const next=[...pendingJobs].slice(0,500);next.forEach(x=>pendingJobs.delete(x));
      if(next.length){
        for(const row of await readRows(c,'canonical_jobs',schema,b,' WHERE job_id=ANY($1::uuid[])',[next]))j.set(row.job_id,row);
        need(next.every(id=>j.has(id)),'MISSING_REFERENCED_JOB');
        for(const row of await readRows(c,'source_postings',schema,b,' WHERE job_id=ANY($1::uuid[])',[next])){
          p.set(row.posting_id,row);if(row.repost_of_posting_id&&!p.has(row.repost_of_posting_id))pendingPosts.add(row.repost_of_posting_id);
        }
      }
      const parents=[...pendingPosts].filter(x=>!p.has(x)).slice(0,500);
      for(const x of [...pendingPosts])if(p.has(x)||parents.includes(x))pendingPosts.delete(x);
      if(parents.length){
        for(const row of await readRows(c,'source_postings',schema,b,' WHERE posting_id=ANY($1::uuid[])',[parents])){
          p.set(row.posting_id,row);
          if(!j.has(row.job_id))pendingJobs.add(row.job_id);
          if(row.repost_of_posting_id&&!p.has(row.repost_of_posting_id))pendingPosts.add(row.repost_of_posting_id);
        }
        need(parents.every(id=>p.has(id)),'MISSING_REPOST_ANCESTOR');
      }
    }
    shared.canonical_jobs=[...j.values()].sort((a,b)=>a.job_id.localeCompare(b.job_id));
    shared.source_postings=[...p.values()].sort((a,b)=>a.posting_id.localeCompare(b.posting_id));
    closureCheck(ids,shared.canonical_jobs,shared.source_postings);
  });
  return {shared,personal,config,tenants:sorted(tenants)};
}
async function assertEmpty(pool){
  await tx(pool,true,null,async c=>{
    // With no tenants, tenant-aware rows must also be empty; query counts explicitly.
    for(const t of [...SHARED,...PERSONAL,...EXCLUDED,'tenants','email_password_credential']){
      need(/^[a-z][a-z0-9_]*$/.test(t),'EMPTY_TABLE_NAME');
      need((await c.query('SELECT count(*)::text AS n FROM public.'+ident(t))).rows[0]?.n==='0','TARGET_NOT_EMPTY');
    }
    need((await c.query('SELECT enabled::text AS enabled FROM public.scheduler_config WHERE singleton=true')).rows[0]?.enabled==='false','TARGET_SCHEDULER_ENABLED');
    need((await c.query('SELECT generation::text AS generation,journal_complete::text AS complete FROM public.job_evaluation_generation WHERE singleton=true')).rows[0]?.generation==='0','TARGET_GENERATION_NOT_EMPTY');
  });
}
function compareRows(a,b,code){need(same(a,b),code);}
export async function makeResetCredential(){
  // No old password/hash is ever selected; new random value is not returned.
  return hashPassword(randomBytes(48).toString('base64url'));
}
async function importSnapshot(pool,schema,snap,report){
  const b=budget();
  // Shared records, then provider tenant creation in distinct transactions.
  await tx(pool,false,null,async c=>{
    for(const t of SHARED)await insertRows(c,t,schema,snap.shared[t]);
    for(const i of snap.shared.user_identity.filter(x=>x.provider==='EMAIL')){
      const hash=await makeResetCredential();
      need((await c.query('INSERT INTO public.email_password_credential(identity_id,password_hash) VALUES ($1,$2)',[i.identity_id,hash])).rowCount===1,'RESET_CREDENTIAL_INSERT');
    }
  });
  report('SHARED_COMMITTED');
  for(const id of snap.tenants){
    await tx(pool,false,null,async c=>{
      need((await c.query('INSERT INTO public.tenants(id,name) VALUES ($1,$2)',[id,'jscc-'+id])).rowCount===1,'TENANT_CREATE');
    });
    await tx(pool,false,id,async c=>{
      for(const t of PERSONAL)await insertRows(c,t,schema,snap.personal[id][t]);
      for(const t of PERSONAL)compareRows(snap.personal[id][t],await readRows(c,t,schema,b,' WHERE tenant_id=$1',[id]),'PERSONAL_READBACK_MISMATCH');
    });
  }
  report('TENANTS_COMMITTED');
  await tx(pool,false,null,async c=>{
    for(const t of CONFIG)await updateSingleton(c,t,schema,snap.config[t][0]);
    for(const t of [...SHARED,...CONFIG]){
      const expected=CONFIG.includes(t)?snap.config[t]:snap.shared[t];
      compareRows(expected,await readRows(c,t,schema,b),'SHARED_READBACK_MISMATCH');
    }
    const ids=(await c.query('SELECT id::text AS id FROM public.tenants ORDER BY id')).rows.map(x=>x.id);
    need(same(sorted(ids),snap.tenants),'TENANT_READBACK_MISMATCH');
    const creds=(await c.query("SELECT count(*)::text AS n FROM public.email_password_credential")).rows[0]?.n;
    need(creds===String(snap.shared.user_identity.filter(x=>x.provider==='EMAIL').length),'RESET_CREDENTIAL_COUNT');
  });
  report('CONFIG_COMMITTED');
}
export function summary(snap){
  return {shared:Object.fromEntries(SHARED.map(t=>[t,snap.shared[t].length])),personal:Object.fromEntries(PERSONAL.map(t=>[t,Object.values(snap.personal).reduce((n,d)=>n+d[t].length,0)])),tenants:snap.tenants.length,password_resets:snap.shared.user_identity.filter(x=>x.provider==='EMAIL').length};
}
async function main(){
  const [mode,path,approval,...rest]=process.argv.slice(2);
  need(['review','execute'].includes(mode)&&path&&rest.length===0&&(mode==='review'?!approval:/^[a-f0-9]{64}$/.test(approval||'')),'USAGE: review manifest.json | execute manifest.json approved_sha256');
  const cfg=JSON.parse(await readFile(path,'utf8'));
  const root=execFileSync('git',['rev-parse','--show-toplevel'],{encoding:'utf8'}).trim();
  need(execFileSync('git',['-C',root,'rev-parse','HEAD'],{encoding:'utf8'}).trim()===cfg.source_sha&&execFileSync('git',['-C',root,'status','--porcelain'],{encoding:'utf8'}).trim()==='','CLEAN_EXACT_CHECKOUT_REQUIRED');
  const {src,dst}=validateBinding(cfg,process.env.JSCC_TRANSFER_SOURCE_URL,process.env.JSCC_TRANSFER_TARGET_URL);
  const source=new pg.Pool(src),target=new pg.Pool(dst);
  const report=stage=>console.log(JSON.stringify({stage}));
  try{
    const a=await inspect(source,cfg.source),b=await inspect(target,cfg.target);
    need(same(a,b),'SOURCE_TARGET_SCHEMA_OR_TIMEZONE_MISMATCH');
    await assertEmpty(target);
    const snap=await snapshot(source,a.schema);
    const digest=sha({cfg,ledger:a.ledger,snapshot:snap});
    console.log(JSON.stringify({stage:'REVIEW',digest,counts:summary(snap),schema_ledger:a.ledger}));
    if(mode==='review')return;
    need(digest===approval,'REVIEW_DIGEST_CHANGED');
    // External source writer freeze and target traffic isolation must remain held.
    // Re-read to catch changes before first destination write. No writes to source.
    need(sha({cfg,ledger:a.ledger,snapshot:await snapshot(source,a.schema)})===digest,'SOURCE_SNAPSHOT_CHANGED');
    await assertEmpty(target);
    report('BEGIN_TARGET_WRITES');
    await importSnapshot(target,b.schema,snap,report);
    console.log(JSON.stringify({stage:'PASS_TRANSFER',digest,counts:summary(snap),cutover:'NOT_AUTHORIZED'}));
  }finally{await Promise.allSettled([source.end(),target.end()]);}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{await main();}
  catch(e){
    // No DB error details, SQL, connection strings or row values in logs.
    const msg=String(e?.message||'');
    console.error(JSON.stringify({stage:'STOP',reason:/^[A-Z_]{3,80}$/.test(msg)?msg:'TRANSFER_REFUSED_OR_FAILED',recovery:'KEEP_TARGET_PRIVATE_NO_RETRY'}));process.exitCode=86;
  }
}
