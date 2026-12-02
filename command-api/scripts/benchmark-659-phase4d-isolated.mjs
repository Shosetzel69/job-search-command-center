// #659 isolated database prototype pilot only. Never run against managed Nile.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {performance} from 'node:perf_hooks';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {admitNileCi,attestNativeDatabase} from './nile-ci-local-admission.mjs';
assert.equal(process.env.JSCC_659_DB_PROTOTYPES,'1');
admitNileCi();
const [{default:pg},r,g]=await Promise.all([
 import('pg'),import('../src/multiuser-repository.js'),import('../src/db/tenant-gateway.js')
]);
const db=new pg.Pool({connectionString:process.env.NILE_TEST_DATABASE_URL,max:10,connectionTimeoutMillis:10000,query_timeout:60000});
// Benchmark listing pool: server-side 120s cancellation, client fallback 135s.
const listingDb=new pg.Pool({connectionString:process.env.NILE_TEST_DATABASE_URL,max:10,connectionTimeoutMillis:10000,query_timeout:135000});
const admin=new pg.Pool({connectionString:process.env.NILE_TEST_DATABASE_URL,max:1,query_timeout:60000});
// pg-pool removes its idle error listener when a client is checked out.
// Install a persistent listener on every physical client before use. This
// is benchmark-only; do not suppress unhandled errors globally.
const failedClients=new WeakMap();
const monitorPool=(pool,name)=>{
  pool.on('connect',client=>{
    client.on('error',error=>{
      failedClients.set(client,error);
      console.error(JSON.stringify({event:'P659_CONNECTION_ERROR',pool:name,sqlstate:error.code??null,reason:String(error.message).slice(0,200)}));
    });
  });
  pool.on('error',error=>console.error(JSON.stringify({event:'P659_IDLE_CONNECTION_ERROR',pool:name,sqlstate:error.code??null,reason:String(error.message).slice(0,200)})));
};
monitorPool(db,'fit');monitorPool(admin,'admin');monitorPool(listingDb,'listing');
// A pg client-side timeout does not cancel the underlying request. Never reuse
// that socket or queue rollback behind a still-running statement.
const guardedListingDb={async connect(){
  const client=await listingDb.connect();let poisoned=false;
  return {async query(sql,params=[]){
    if(poisoned||failedClients.has(client))throw failedClients.get(client)??Error('timed-out connection must be discarded');
    try{
      const result=await client.query(sql,params);
      if(failedClients.has(client))throw failedClients.get(client);
      return result;
    }catch(error){
      if(failedClients.has(client)||/^08/.test(error.code??'')||/query read timeout|connection terminated|connection closed|connection error/i.test(String(error.message)))poisoned=true;
      throw error;
    }
  },release(discard){client.release(Boolean(discard||poisoned||failedClients.has(client)));}};
}};
const env={APP_ENV:'dev',NILE_DATABASE_URL:process.env.NILE_TEST_DATABASE_URL,NILE_MIGRATION_DATABASE_URL:process.env.NILE_MIGRATION_DATABASE_URL,JSCC_MAX_USERS:'50',BOOTSTRAP_ADMIN_GOOGLE_SUB:'p659-pilot-0'};
const anchor=new Date('2026-11-30T22:00:00.000Z');
const n=10000;
const families=['PROJECT_DELIVERY_MANAGEMENT','SERVICE_OPERATIONS_MANAGEMENT','PRODUCT_AGILE'];
const nomen=JSON.parse(await readFile(new URL('../../data/nomenclatures.json',import.meta.url),'utf8'));
const taxonomy=JSON.parse(await readFile(new URL('../../shared/role-taxonomy.json',import.meta.url),'utf8'));
const sub=families.map(f=>taxonomy.families[f].members.map(m=>m.code));
const titles=[['Project Manager','Program Manager','PMO Manager','Delivery Manager'],['IT Service Manager','IT Operations Manager','Technical Support Manager'],['Product Manager','Product Owner','Scrum Master']];
const emit=(event,fields={})=>console.log(JSON.stringify({event,...fields}));
const round=x=>Math.round(x*100)/100;
const quant=(a,p)=>[...a].sort((x,y)=>x-y)[Math.max(0,Math.ceil(a.length*p)-1)];
const stats=a=>({n:a.length,min_ms:a.length?round(Math.min(...a)):null,p50_ms:a.length?round(quant(a,.5)):null,p95_ms:a.length>=30?round(quant(a,.95)):null,p99_ms:a.length>=100?round(quant(a,.99)):null,max_ms:a.length?round(Math.max(...a)):null});
const measure=async f=>{const t=performance.now();const value=await f();return {ms:performance.now()-t,value}};
const resource=()=>{try{return execFileSync('docker',['stats','--no-stream','--format','{{.CPUPerc}} {{.MemUsage}} {{.BlockIO}}',process.env.W025_NILE_CONTAINER_ID],{encoding:'utf8',timeout:10000}).trim()}catch{return null}};
let users=[],bases=[];
try{
 await attestNativeDatabase(admin);
 const before=await admin.query('SELECT count(*)::int AS n FROM canonical_jobs');
 assert.equal(before.rows[0].n,0,'fresh isolated DB required');
 const sha=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim();
 emit('P659_PHASE4D_ISOLATED_START',{sha,population:n,legacy_precompute:false,container:resource()});
 const seed=await measure(async()=>{
   // 40/35/25 family split, all subfamilies represented; variable descriptions and dates.
   for(let start=1;start<=n;start+=1000){
     const end=Math.min(start+999,n);
     await admin.query(
       "INSERT INTO canonical_jobs(job_id,title,company,location,country_codes,work_mode,role_family,lifecycle_status,first_seen_at,last_seen_at,payload,job_version,role_subfamily,seniority,contract_type,remote_scope,classification_status,classification_confidence,classification_version,evaluation_basis_hash) "+
       "SELECT ('65900000-1111-4111-8111-'||lpad(i::text,12,'0'))::uuid,($4::jsonb->f->>(i%jsonb_array_length($4::jsonb->f))), 'Synthetic employer '||(i%251),'City '||(i%19),ARRAY['RO']::text[],CASE i%3 WHEN 0 THEN 'remote' WHEN 1 THEN 'hybrid' ELSE 'onsite' END,($3::text[])[f+1],'ACTIVE',$1::timestamptz-((i%720)*interval '1 hour'),$1::timestamptz,jsonb_build_object('description',repeat('Synthetic technical delivery and stakeholder governance requirement '||md5(i::text),20+(i%45)),'compensation',i%500+250,'source','benchmark'),1,ARRAY[($5::jsonb->f->>(i%jsonb_array_length($5::jsonb->f)))],'mid','contract','Country','matched',1,'2026.10.08-1',repeat('d',64) "+
       "FROM (SELECT i,CASE WHEN i%100<40 THEN 0 WHEN i%100<75 THEN 1 ELSE 2 END AS f FROM generate_series($2::integer,$6::integer) i) AS s",
       [anchor,start,families,JSON.stringify(titles),JSON.stringify(sub),end]);
     await admin.query(
       "INSERT INTO source_postings(posting_id,job_id,source_id,source_name,external_job_id,canonical_url,identity_kind,identity_value,posted_at,lifecycle_status,first_seen_at,last_seen_at,seen_run_id,payload) "+
       "SELECT ('65910000-1111-4111-8111-'||lpad(i::text,12,'0'))::uuid,('65900000-1111-4111-8111-'||lpad(i::text,12,'0'))::uuid,'p659-pilot','Synthetic',i::text,'https://example.test/benchmark/'||i,'EXTERNAL_ID',i::text,CASE WHEN i%5=0 THEN NULL ELSE $1::timestamptz-((i%720)*interval '1 hour') END,'ACTIVE',$1::timestamptz,$1::timestamptz,'p659-pilot',jsonb_build_object('description',repeat('Synthetic posting '||md5(i::text),10+(i%40)),'date_posted',to_char(($1::timestamptz-((i%720)*interval '1 hour')) AT TIME ZONE 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"')) FROM generate_series($2::integer,$3::integer) i",
       [anchor,start,end]);
   }
 });
 const volume=(await admin.query('SELECT count(*)::int AS n, sum(octet_length(payload::text))::bigint AS bytes FROM canonical_jobs')).rows[0];
 const posting=(await admin.query('SELECT count(*)::int AS n, sum(octet_length(payload::text))::bigint AS bytes FROM source_postings')).rows[0];
 assert.equal(volume.n,n);assert.equal(posting.n,n);
 emit('P659_SEED',{ms:round(seed.ms),canonical:volume,posting,container:resource()});
 for(let i=0;i<10;i++){
   const bootstrapSeed={config:{target_role_families:families,target_role_subfamilies:sub.flat(),target_regions:['EU'],work_modes:{remote:true,hybrid:true,onsite:true},contract_types:['contract'],collection_freshness_hours:720,source_strategy:'shared',jobspipe_mode:'disabled'},applications:{schema_version:'1.0',applications:[]}};
   const u=await r.resolveOrProvisionGoogleIdentity({sub:'p659-pilot-'+i,email:'p659-pilot-'+i+'@example.test',email_verified:true},env,{db,...(i===0?{bootstrapSeed}:{})});
   users.push(u);
   const config=await r.effectiveConfig(u,env,{db});
   await r.savePreferences(u,{...config,target_role_families:families,target_role_subfamilies:sub.flat(),work_modes:{remote:true,hybrid:true,onsite:true},contract_types:['contract'],target_regions:['EU'],excluded_company_patterns:[]},env,{db});
 }
 assert.equal(new Set(users.map(u=>u.profile_id)).size,10);
 bases.push({preferences:await r.effectiveConfig(users[0],env,{db})});
 const {evaluateSharedJob}=await import('../src/profile-evaluation.js');
 const basisSql=await import('../src/evaluation-basis.js');
 const {Worker}=await import('node:worker_threads');
 const corpus=await measure(async()=> (await admin.query(
   'SELECT '+basisSql.EVALUATION_ROW_FIELDS_SQL+',publication.effective_posted_at '+basisSql.EVALUATION_SOURCE_SQL.replaceAll('$2','$1')+' WHERE '+basisSql.EVALUATION_VISIBLE_SQL.replaceAll('$2','$1')+' ORDER BY j.job_id',[anchor])).rows);
 assert.equal(corpus.value.length,n);
 emit('P659_ADV_READ',{rows:n,ms:round(corpus.ms),bytes:Buffer.byteLength(JSON.stringify(corpus.value))});
 const phase2Prefs=[0,1,2,3,4,0,1,2,3,4].map(i=>({...bases[0].preferences,
   ...(i===1?{target_role_families:[families[0]],target_role_subfamilies:sub[0]}:
      i===2?{target_role_families:[families[1]],target_role_subfamilies:sub[1]}:
      i===3?{target_regions:[],target_country_codes:['US']}:
      i===4?{excluded_role_keywords:['Manager'],fit_threshold:95}:{})}));
 const canonical=v=>v instanceof Date?v.toISOString():Array.isArray(v)?v.map(canonical):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])):v;
 const hashValue=v=>createHash('sha256').update(JSON.stringify(canonical(v))).digest('hex');
 // Phase4C S1: same evaluator, fixture, batch sizes, refresh and serving
 // contract as Phase4A, native PostgreSQL with explicit non-owner RLS.
 {
 const {randomBytes}=await import('node:crypto');
 const image='postgres:16.9-bookworm';
 const docker=(args,opts={})=>execFileSync('docker',args,{encoding:'utf8',timeout:180000,maxBuffer:4*1024*1024,...opts}).trim();
 const ownerPassword=randomBytes(24).toString('hex'),appPassword=randomBytes(24).toString('hex');
 let container=null,pgAdmin=null,pgAdminRead=null,pgTenant=null;
 try{
   docker(['pull',image],{stdio:['ignore','pipe','pipe']});
   const imageId=docker(['image','inspect','--format','{{.Id}}',image]);
   assert.match(imageId,/^sha256:[a-f0-9]{64}$/);
   container=docker(['run','-d','--publish','127.0.0.1::5432','-e','POSTGRES_PASSWORD='+ownerPassword,imageId]);
   assert.match(container,/^[a-f0-9]{64}$/);
   const endpoint=docker(['port',container,'5432/tcp']);
   assert.match(endpoint,/^127\.0\.0\.1:[0-9]+$/);
   const port=Number(endpoint.split(':')[1]);
   const options={host:'127.0.0.1',port,database:'postgres',connectionTimeoutMillis:3000,query_timeout:60000};
   pgAdmin=new pg.Pool({...options,user:'postgres',password:ownerPassword,max:1});
   pgAdminRead=new pg.Pool({...options,user:'postgres',password:ownerPassword,max:4});
   pgTenant=new pg.Pool({...options,user:'p659_app',password:appPassword,max:10});
   let ready=false;
   for(let i=0;i<60;i++){try{await pgAdmin.query('SELECT 1');ready=true;break}catch{}await new Promise(r=>setTimeout(r,500))}
   assert.ok(ready,'native PostgreSQL startup');
   // Password is generated hex, not externally supplied. Never print it.
   await pgAdmin.query("CREATE ROLE p659_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS PASSWORD '"+appPassword+"'");
   await pgAdmin.query('CREATE TABLE tenants(id uuid PRIMARY KEY)');
   for(const u of users)await pgAdmin.query('INSERT INTO tenants VALUES($1)',[u.profile_id]);
   emit('P659_PHASE4C_PROVIDER',{image_id:imageId,version:(await pgAdmin.query('SHOW server_version')).rows[0].server_version,network:'loopback only',tenant_role:'non-owner'});
 const {evaluateFitV2,FIT_CRITERIA}=await import('../../shared/fit-v2.mjs');
 const prefs=phase2Prefs.map((p,i)=>({...p,fit_config:Object.fromEntries(FIT_CRITERIA.map((k,j)=>[k,j===0?{weight:20}:{weight:[20,20,20,15,15,10][j],ratings:{remote:i%5+1,hybrid:3,onsite:1,contract:5,technology:4,'synthetic employer 1':4}}]))}));
 const keys=prefs.map(p=>hashValue([p,nomen,anchor.toISOString()]));
 assert.equal(new Set(keys).size,5);
 const dateKeys=['last_seen_at','posted_at','posting_last_seen_at','effective_posted_at'];
 const restore=v=>{for(const k of dateKeys)if(typeof v[k]==='string')v[k]=new Date(v[k]);return v};

 function project(row,p){const v=evaluateSharedJob(row,p,nomen,anchor);return {job_id:row.job_id,score:v.score,eligible:v.eligible,family:row.role_family,result_hash:hashValue(v)}}
 // Phase4D: staged S2/S3, bounded source chunks and writer lanes.
 // Never connect to a managed database; both providers are existing CI fixtures.
 const {randomUUID}=await import('node:crypto');
 const scaleUsers=[...users];
 for(let i=scaleUsers.length;i<50;i++){
   const u={user_id:randomUUID(),profile_id:randomUUID(),role:'USER',status:'ACTIVE'};
   await g.ensureTenant(u.profile_id,{env,db});
   await pgAdmin.query('INSERT INTO tenants VALUES($1)',[u.profile_id]);
   scaleUsers.push(u);
 }
 const nativeTx=async(i,fn)=>{
   const c=await pgTenant.connect();let discard=false;
   try{await c.query('BEGIN');await c.query("SELECT set_config('p659.tenant_id',$1,true)",[scaleUsers[i].profile_id]);const v=await fn(c);await c.query('COMMIT');return v}
   catch(e){try{await c.query('ROLLBACK')}catch{discard=true}throw e}finally{c.release(discard)}
 };
 const nileTx=(i,fn)=>g.withTenantTransaction(scaleUsers[i],fn,{env,db});
 const scaleProviders=[
   {name:'NILE',admin,read:db,tx:nileTx,container:process.env.W025_NILE_CONTAINER_ID},
   {name:'POSTGRES',admin:pgAdmin,read:pgAdminRead,tx:nativeTx,container}
 ];
 const scaleResults=[];
 const scaleDeadline=performance.now()+75*60*1000;
 const limitCheck=()=>assert.ok(performance.now()<scaleDeadline,'Phase4D bounded execution budget exceeded');
 const memory=()=>{const m=process.memoryUsage();return {rss_mb:round(m.rss/1048576),heap_mb:round(m.heapUsed/1048576)}};
 const dockerResources=p=>{try{return docker(['stats','--no-stream','--format','{{.CPUPerc}} {{.MemUsage}} {{.BlockIO}}',p.container],{timeout:10000})}catch{return null}};
 async function lanes(items,cap,fn){
   let pos=0,first;const out=new Array(items.length);
   await Promise.all(Array.from({length:Math.min(cap,items.length)},async()=>{while(pos<items.length&&!first){
     const i=pos++;try{limitCheck();out[i]=await fn(items[i],i)}catch(e){first=e}
   }}));if(first)throw first;return out;
 }
 const sid=i=>'659d0000-1111-4111-8111-'+String(i+1).padStart(12,'0');
 function scaleInput(i,changed=false){
   const row=corpus.value[i%corpus.value.length];
   return {...row,job_id:sid(i),posting_id:'659d1000-1111-4111-8111-'+String(i+1).padStart(12,'0'),
     ...(changed?{posting_payload:{...row.posting_payload,description:'phase4d delta '+i}}:{})};
 }
 const hashProjection=(h,row)=>h.update(JSON.stringify([row.job_id,row.score,row.eligible,row.family,row.result_hash])+'\n');
 const scalePrefs=prefs.slice(0,5);
 const scaleKeys=scalePrefs.map(p=>hashValue([p,nomen,anchor.toISOString()]));
 assert.equal(new Set(scaleKeys).size,5);
 async function scaleScenario(provider,N,U,scenario){
   const A=provider.admin,R=provider.read,T=provider.tx;
   const source='p659_d_source',projection='p659_d_projection',journal='p659_d_journal',state='p659_d_state',checkpoint='p659_d_checkpoint';
   const batchSize=500,chunk=2000,profiles=Array.from({length:U},(_,i)=>i);
   const id=i=>scaleUsers[i].profile_id;
   const progress=(stage,fields={})=>emit('P659_PHASE4D_PROGRESS',{provider:provider.name,scenario,stage,rows:N,profiles:U,...fields,...memory()});
   const q=(c,sql,args=[])=>c.query(sql,args);
   async function writeSource(c,rows){
     for(let j=0;j<rows.length;j+=batchSize){
       const args=[],v=rows.slice(j,j+batchSize).map(row=>{args.push(row.job_id,JSON.stringify(row));return '($'+(args.length-1)+',$'+args.length+'::jsonb)'});
       assert.equal((await q(c,'INSERT INTO '+source+' VALUES '+v.join(','),args)).rowCount,v.length);
     }
   }
   async function writeProjection(c,i,rows,batch=batchSize){
     for(let j=0;j<rows.length;j+=batch){
       const args=[id(i)],v=rows.slice(j,j+batch).map(row=>{args.push(row.job_id,row.score,row.eligible,row.family,row.result_hash);return '($1,'+Array.from({length:5},(_,k)=>'$'+(args.length-4+k)).join(',')+')'});
       assert.equal((await q(c,'INSERT INTO '+projection+' VALUES '+v.join(','),args)).rowCount,v.length);
     }
   }
   async function readIds(ids,cap=4){
     const chunks=[];for(let j=0;j<ids.length;j+=250)chunks.push(ids.slice(j,j+250));
     return (await lanes(chunks,cap,async b=>(await q(R,'SELECT input FROM '+source+' WHERE job_id=ANY($1::uuid[]) ORDER BY job_id',[b])).rows.map(r=>restore(r.input)))).flat().sort((a,b)=>a.job_id.localeCompare(b.job_id));
   }
   async function stateRead(c){return (await q(c,'SELECT generation,ready FROM '+state+' WHERE singleton=true')).rows[0]}
   async function listD(i){
     return T(i,async c=>{
       const before=await stateRead(c);if(!before.ready)return {ready:false};
       const ck=(await q(c,'SELECT generation,preference_key FROM '+checkpoint+' WHERE tenant_id=$1',[id(i)])).rows[0];
       if(ck?.generation!==before.generation||ck.preference_key!==scaleKeys[i%5])return {ready:false};
       const args=[id(i),families[0]];
       const totals=(await q(c,'SELECT count(*)::int AS n,count(*) FILTER(WHERE eligible)::int AS eligible FROM '+projection+' WHERE tenant_id=$1 AND family=$2',args)).rows[0];
       const page=(await q(c,'SELECT job_id,score,eligible,family,result_hash FROM '+projection+' WHERE tenant_id=$1 AND family=$2 ORDER BY score DESC NULLS LAST,job_id LIMIT 20',args)).rows;
       const after=await stateRead(c);return after.ready&&after.generation===before.generation?{ready:true,totals,page}:{ready:false};
     });
   }
   async function publish(gen){
     await lanes(profiles,4,i=>T(i,async c=>{
       const ck=(await q(c,'SELECT generation,preference_key FROM '+checkpoint+' WHERE tenant_id=$1',[id(i)])).rows[0];assert.equal(ck.generation,gen);assert.equal(ck.preference_key,scaleKeys[i%5]);
     }));
     assert.equal((await q(A,'UPDATE '+state+' SET ready=true WHERE singleton=true AND generation=$1 AND NOT ready',[gen])).rowCount,1);
   }
   async function verifyAndServe(gen,expected){
     const started=performance.now();
     // Independent deterministic fixture recomputation, streamed across profiles.
     const oracle=Array.from({length:5},()=>({hash:createHash('sha256'),count:0,eligible:0,page:[]}));
     for(let j=0;j<N;j+=chunk){
       limitCheck();
       const rows=[];
       for(let k=j;k<Math.min(N,j+chunk);k++){
         if(gen===2&&k===expected.deleted)continue;
         rows.push(scaleInput(k,gen===2&&k<expected.updates));
       }
       if(gen===2&&j+chunk>=N)rows.push(scaleInput(N));
       for(let p=0;p<5;p++)for(const row of rows){
         const v=project(row,scalePrefs[p]),o=oracle[p];hashProjection(o.hash,v);
         if(v.family===families[0]){o.count++;if(v.eligible)o.eligible++;o.page.push(v);o.page.sort((a,b)=>(b.score??-1)-(a.score??-1)||a.job_id.localeCompare(b.job_id));if(o.page.length>20)o.page.pop()}
       }
     }
     const refs=oracle.map(o=>({digest:o.hash.digest('hex'),value:{ready:true,totals:{n:o.count,eligible:o.eligible},page:o.page}}));
     await lanes(profiles,2,async i=>{
       const h=createHash('sha256');let last=null,count=0;
       while(true){
         limitCheck();
         const rows=await T(i,async c=>(await q(c,'SELECT job_id,score,eligible,family,result_hash FROM '+projection+' WHERE tenant_id=$1 AND ($2::uuid IS NULL OR job_id>$2::uuid) ORDER BY job_id LIMIT 2000',[id(i),last])).rows);
         for(const row of rows)hashProjection(h,row);
         count+=rows.length;if(rows.length<2000)break;last=rows.at(-1).job_id;
       }
       assert.equal(count,N);assert.equal(h.digest('hex'),refs[i%5].digest,'full persisted row parity '+provider.name+' '+scenario+' tenant '+i);
     });
     const verifyMs=performance.now()-started;
     for(const cap of [1,10,U]){
       const samples=[];let totalWall=0;
       for(let rep=0;rep<3;rep++){
         const start=performance.now();
         await lanes(profiles,cap,async i=>{const x=await measure(()=>listD(i));assert.deepEqual(x.value,refs[i%5].value);samples.push(performance.now()-start)});
         totalWall+=performance.now()-start;
       }
       emit('P659_PHASE4D_SERVE',{provider:provider.name,scenario,generation:gen,concurrency:cap,pool_cap:10,latency:stats(samples),goodput:round(samples.length/(totalWall/1000)),verification_ms:round(verifyMs),parity:true,scope:'burst end-to-end including pool/worker queue; not HTTP'});
     }
   }
   const tables=[checkpoint,projection,journal,state,source];
   try{
     await q(A,'CREATE TABLE '+source+'(job_id uuid PRIMARY KEY,input jsonb NOT NULL)');
     await q(A,'CREATE TABLE '+journal+'(generation integer NOT NULL,job_id uuid NOT NULL,op text NOT NULL,PRIMARY KEY(generation,job_id))');
     await q(A,'CREATE TABLE '+state+'(singleton boolean PRIMARY KEY,generation integer NOT NULL,ready boolean NOT NULL)');
     await q(A,'CREATE TABLE '+projection+'(tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,job_id uuid NOT NULL,score integer,eligible boolean NOT NULL,family text NOT NULL,result_hash text NOT NULL,PRIMARY KEY(tenant_id,job_id))');
     await q(A,'CREATE TABLE '+checkpoint+'(tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,generation integer NOT NULL,preference_key text NOT NULL,PRIMARY KEY(tenant_id))');
     await q(A,'CREATE INDEX p659_d_page_idx ON '+projection+'(tenant_id,family,score DESC,job_id)');
     if(provider.name==='POSTGRES'){
       for(const table of [projection,checkpoint]){
         await q(A,'ALTER TABLE '+table+' ENABLE ROW LEVEL SECURITY');
         await q(A,'CREATE POLICY tenant_scope ON '+table+" USING (tenant_id::text=current_setting('p659.tenant_id',true)) WITH CHECK (tenant_id::text=current_setting('p659.tenant_id',true))");
         await q(A,'GRANT SELECT,INSERT,UPDATE,DELETE ON '+table+' TO p659_app');
       }await q(A,'GRANT SELECT ON '+state+' TO p659_app');
     }
     const seed=await measure(async()=>{for(let j=0;j<N;j+=chunk){limitCheck();await writeSource(A,Array.from({length:Math.min(chunk,N-j)},(_,k)=>scaleInput(j+k)))}await q(A,'INSERT INTO '+state+' VALUES(true,1,false)')});
     progress('seed',{ms:round(seed.ms),container:dockerResources(provider)});
     // Bounded 2,000-job chunks; commit each tenant chunk, but keep reads
     // closed until all chunks and checkpoints finish. No unbounded result arrays.
     const fullStart=performance.now();let readMs=0,computeMs=0,writeMs=0;
     for(let j=0;j<N;j+=chunk){
       limitCheck();
       const ids=Array.from({length:Math.min(chunk,N-j)},(_,k)=>sid(j+k));
       const rd=await measure(()=>readIds(ids));assert.equal(rd.value.length,ids.length);readMs+=rd.ms;
       const calc=await measure(()=>scalePrefs.map(p=>rd.value.map(row=>project(row,p))));computeMs+=calc.ms;
       const wr=await measure(()=>lanes(profiles,4,i=>T(i,c=>writeProjection(c,i,calc.value[i%5]))));writeMs+=wr.ms;
       if(j%(chunk*10)===0)progress('full_chunk',{completed:j+ids.length,elapsed_ms:round(performance.now()-fullStart)});
     }
     assert.deepEqual(await listD(0),{ready:false});
     await lanes(profiles,4,i=>T(i,async c=>{
       const v=(await q(c,'SELECT count(*)::int AS n FROM '+projection+' WHERE tenant_id=$1',[id(i)])).rows[0];assert.equal(v.n,N);
       await q(c,'INSERT INTO '+checkpoint+' VALUES($1,1,$2)',[id(i),scaleKeys[i%5]]);
     }));
     await publish(1);
     const fullMs=performance.now()-fullStart;
     emit('P659_PHASE4D_FULL',{provider:provider.name,scenario,rows:N,profiles:U,persisted:N*U,readers:4,writers:4,batch:batchSize,chunk,read_ms:round(readMs),compute_ms:round(computeMs),write_ms:round(writeMs),wall_ms:round(fullMs),container:dockerResources(provider),...memory()});
     await verifyAndServe(1,{});
     // Real journal transaction: 1% changed inputs plus insert/delete.
     const updates=Math.ceil(N/100),deleted=updates;
     const changeIds=[...Array.from({length:updates},(_,i)=>sid(i)),sid(deleted),sid(N)].sort();
     const mutation=await measure(async()=>{
       const c=await A.connect();try{
         await c.query('BEGIN');
         for(let j=0;j<updates;j+=batchSize){
           const rows=Array.from({length:Math.min(batchSize,updates-j)},(_,k)=>scaleInput(j+k,true));
           const ids=rows.map(r=>r.job_id);
           assert.equal((await q(c,'DELETE FROM '+source+' WHERE job_id=ANY($1::uuid[])',[ids])).rowCount,ids.length);await writeSource(c,rows);
         }
         assert.equal((await q(c,'DELETE FROM '+source+' WHERE job_id=$1',[sid(deleted)])).rowCount,1);
         await writeSource(c,[scaleInput(N)]);
         for(let j=0;j<changeIds.length;j+=batchSize){
           const args=[],tuples=changeIds.slice(j,j+batchSize).map(k=>{args.push(k,k===sid(deleted)?'DELETE':k===sid(N)?'INSERT':'UPDATE');return '(2,$'+(args.length-1)+',$'+args.length+')'});
           assert.equal((await q(c,'INSERT INTO '+journal+' VALUES '+tuples.join(','),args)).rowCount,tuples.length);
         }
         assert.equal((await q(c,'UPDATE '+state+' SET generation=2,ready=false WHERE singleton=true AND generation=1 AND ready')).rowCount,1);
         await c.query('COMMIT');
       }catch(e){await c.query('ROLLBACK');throw e}finally{c.release()}
     });
     const deltaStart=performance.now();
     const jr=await measure(async()=>(await q(A,'SELECT job_id,op FROM '+journal+' WHERE generation=2 ORDER BY job_id')).rows);
     assert.deepEqual(jr.value.map(x=>x.job_id),changeIds);
     assert.deepEqual(jr.value.map(x=>x.op),changeIds.map(k=>k===sid(deleted)?'DELETE':k===sid(N)?'INSERT':'UPDATE'));
     assert.deepEqual(await listD(0),{ready:false});
     const rd=await measure(()=>readIds(changeIds));
     assert.equal(rd.value.length,updates+1);
     assert.deepEqual(rd.value.map(hashValue),[...Array.from({length:updates},(_,i)=>scaleInput(i,true)),scaleInput(N)].map(hashValue));
     const calc=await measure(()=>scalePrefs.map(p=>rd.value.map(row=>project(row,p))));
     async function deltaTenant(i,fail=false){
       return T(i,async c=>{
         const ck=(await q(c,'SELECT generation,preference_key FROM '+checkpoint+' WHERE tenant_id=$1',[id(i)])).rows[0];
         assert.equal(ck.preference_key,scaleKeys[i%5]);if(ck.generation===2)return;
         assert.equal(ck.generation,1);
         assert.equal((await q(c,'DELETE FROM '+projection+' WHERE tenant_id=$1 AND job_id=ANY($2::uuid[])',[id(i),changeIds])).rowCount,updates+1);
         await writeProjection(c,i,calc.value[i%5]);
         if(fail)throw Error('P659_D_INJECTED');
         assert.equal((await q(c,'UPDATE '+checkpoint+' SET generation=2 WHERE tenant_id=$1 AND generation=1',[id(i)])).rowCount,1);
       });
     }
     await lanes(profiles.slice(0,3),3,i=>deltaTenant(i));
     await assert.rejects(()=>deltaTenant(3,true),/P659_D_INJECTED/);
     await T(3,async c=>{assert.equal((await q(c,'SELECT generation FROM '+checkpoint+' WHERE tenant_id=$1',[id(3)])).rows[0].generation,1);assert.equal((await q(c,'SELECT count(*)::int AS n FROM '+projection+' WHERE tenant_id=$1',[id(3)])).rows[0].n,N)});
     assert.deepEqual(await listD(0),{ready:false});
     const resume=await measure(async()=>{await lanes(profiles,4,i=>deltaTenant(i));await publish(2)});
     const deltaMs=performance.now()-deltaStart;
     emit('P659_PHASE4D_DELTA',{provider:provider.name,scenario,changes:changeIds.length,mutation_ms:round(mutation.ms),journal_ms:round(jr.ms),read_ms:round(rd.ms),compute_ms:round(calc.ms),resume_ms:round(resume.ms),wall_ms:round(deltaMs),end_to_end_ms:round(mutation.ms+deltaMs),rollback_checkpoint:true,dirty_guard:true});
     await verifyAndServe(2,{updates,deleted});
     // Explicit negative tenant read, with a foreign tenant ID in SQL.
     await T(0,async c=>{assert.equal((await q(c,'SELECT count(*)::int AS n FROM '+projection+' WHERE tenant_id=$1',[id(1)])).rows[0].n,0)});
     const result={provider:provider.name,scenario,status:'PASS',rows:N,profiles:U,persisted:N*U,full_ms:round(fullMs),delta_ms:round(deltaMs),parity:true,recovery:true,cross_tenant_read_denied:true};
     emit('P659_PHASE4D_SCENARIO',result);return result;
   }finally{
     // Only disposable scratch tables created above; never touch product tables.
     for(const table of tables)await q(A,'DROP TABLE IF EXISTS '+table);
   }
 }
 // Stage-gated ladder: complete S2 on both engines before attempting S3.
 for(const [scenario,N,U] of [['S2',50000,25],['S3',100000,50]]){
   for(const provider of scaleProviders){
     try{scaleResults.push(await scaleScenario(provider,N,U,scenario))}
     catch(e){
       const result={provider:provider.name,scenario,status:'FAIL',reason:String(e.message).slice(0,400),sqlstate:e.code??null};
       emit('P659_PHASE4D_SCENARIO',result);scaleResults.push(result);
     }
   }
   if(scaleResults.some(x=>x.status!=='PASS'))break;
 }
 const status=scaleResults.length===4&&scaleResults.every(x=>x.status==='PASS')?'PASS':'FAIL';

 emit('P659_PHASE4D_TERMINAL',{status,results:scaleResults,limitations:['synthetic narrow projection; five distinct preference keys reused','fixed batch 500, four readers and writers, 2000-row chunks; not exhaustive tuning','full refresh commits chunks under dirty guard; full refresh restart not implemented','delta checkpoint recovery only','50 request burst over 10-connection pool; no managed cloud or HTTP','Nile/PG container resources not normalized','75 minute scalability deadline; no performance SLO assertion']});

 if(status!=='PASS')process.exitCode=1;

 }finally{
   await Promise.all([pgTenant,pgAdminRead,pgAdmin].filter(Boolean).map(p=>p.end()));
   if(container)docker(['rm','-f',container]);
 }
 }


}finally{await Promise.all([db.end(),admin.end(),listingDb.end()])}
