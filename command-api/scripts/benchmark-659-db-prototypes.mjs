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
 emit('P659_DB_START',{sha,population:n,users:10,variants:['B0','B1','B2','B3','B4'],page_sizes:[20,40],limits:[1,5,10],cache_state:'WARM_UNCONTROLLED',container:resource()});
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
 // F: actual precomputation via product advance; no fabricated FIT data.
 for(let i=0;i<10;i++){
   let cursor=null,state,calls=0,maxMs=0,retries=0,stalled=0;const t=performance.now();
   for(;calls<180;calls++){
     const x=await measure(()=>r.advanceProfileEvaluation(users[i],nomen,env,{db,now:anchor,scanCursor:cursor}));
     state=x.value;maxMs=Math.max(maxMs,x.ms);
     assert.ok(state.evaluated<=100,'batch bound');
     if(state.status==='COMPLETE'){assert.equal(state.pending,0);break;}
     if(state.status==='INCOMPLETE'){
       const next=state.scan_cursor??null;
       if(next!==cursor||state.evaluated>0)stalled=0;else stalled++;
       cursor=next;
     }else if(state.status==='RETRY'||state.status==='BUSY'||state.status==='INVALIDATED'){
       retries++;
       // RETRY/BUSY never skip the current scan window; a provider timeout
       // may return no scan_cursor. Only INVALIDATED restarts the scan.
       if(state.status==='INVALIDATED')cursor=null;
       if(state.status==='RETRY'&&state.evaluated>0)stalled=0;else stalled++;
       emit('P659_F_PRECOMPUTE_RETRY',{user:i,call:calls+1,status:state.status,evaluated:state.evaluated,ms:round(x.ms),retries,stalled,cursor_retained:cursor!==null});
       assert.ok(retries<=20,'FIT retry budget exceeded');
       assert.ok(stalled<6,'FIT no-progress budget exceeded');
       await new Promise(resolve=>setTimeout(resolve,Math.min(2000,250*2**Math.min(stalled,3))));
     }else throw Error('advance unknown status '+state.status);
     assert.ok(stalled<6,'FIT no-progress budget exceeded');
   }
   assert.equal(state?.status,'COMPLETE','FIT preparation not complete');
   assert.equal(state.pending,0);
   emit('P659_F_PRECOMPUTE',{user:i,calls:calls+1,retries,ms:round(performance.now()-t),max_advance_ms:round(maxMs),pending:state.pending});
   bases.push(await g.withTenantTransaction(users[i],tx=>r.readEvaluationBasisTx(tx,nomen),{env,db}));
 }


 // E1/E2: separate the existing product evaluator from database I/O.
 // Frozen synthetic corpus only; no alternate FIT rules, no managed database.
 const {evaluateSharedJob}=await import('../src/profile-evaluation.js');
 const basisSql=await import('../src/evaluation-basis.js');
 const {Worker}=await import('node:worker_threads');
 const corpus=await measure(async()=> (await admin.query(
   'SELECT '+basisSql.EVALUATION_ROW_FIELDS_SQL+',publication.effective_posted_at '+basisSql.EVALUATION_SOURCE_SQL.replaceAll('$2','$1')+' WHERE '+basisSql.EVALUATION_VISIBLE_SQL.replaceAll('$2','$1')+' ORDER BY j.job_id',[anchor])).rows);
 assert.equal(corpus.value.length,n);
 emit('P659_ADV_READ',{rows:n,ms:round(corpus.ms),bytes:Buffer.byteLength(JSON.stringify(corpus.value))});
 const digestRows=rows=>createHash('sha256').update(JSON.stringify(rows)).digest('hex');
 const compact=e=>({eligible:e.eligible,eligibilityState:e.eligibilityState,eligibilityReasonCode:e.eligibilityReasonCode,score:e.score,fitMatrix:e.fitMatrix,pros:e.pros,risks:e.risks,exclusionReason:e.exclusionReason,job:e.job});
 const compute=(rows,basis)=>rows.map(row=>compact(evaluateSharedJob(row,basis.preferences,nomen,anchor)));
 const oracle=[];
 for(let i=0;i<users.length;i++){
   const x=await measure(()=>compute(corpus.value,bases[i]));
   oracle.push(x.value);
   emit('P659_ADV_COMPUTE',{variant:'B8',user:i,rows:n,ms:round(x.ms),digest:digestRows(x.value)});
 }
 // B5: incremental recomputation of deterministically changed descriptions.
 // Compare the patched complete output to independent full recomputation.
 for(const pct of [1,5,20]){
   const count=Math.ceil(n*pct/100);
   const changed=corpus.value.slice(0,count).map((row,i)=>({...row,posting_payload:{...row.posting_payload,description:'Changed requirement '+i}}));
   const full=[...changed,...corpus.value.slice(count)];
   for(const i of [0,1]){
     const delta=await measure(()=>compute(changed,bases[i]));
     const recombined=[...delta.value,...oracle[i].slice(count)];
     const reference=await measure(()=>compute(full,bases[i]));
     assert.equal(digestRows(recombined),digestRows(reference.value),'incremental exact parity');
     emit('P659_ADV_DELTA',{variant:'B5',user:i,pct,rows:count,delta_ms:round(delta.ms),full_ms:round(reference.ms),parity:true,scope:'compute only; no persistence or change detection'});
   }
 }
 // B6: real CPU parallelism with worker threads; include startup, structured
 // clone and result serialization in wall time. One task per complete tenant.
 const moduleUrl=new URL('../src/profile-evaluation.js',import.meta.url).href;
 const workerCode=`
   const {parentPort,workerData}=require('node:worker_threads');
   (async()=>{const {evaluateSharedJob}=await import(workerData.moduleUrl);
     const {createHash}=require('node:crypto');
     const start=performance.now();
     const rows=workerData.rows.map(row=>evaluateSharedJob(row,workerData.preferences,workerData.nomen,new Date(workerData.anchor)));
     parentPort.postMessage({digest:createHash('sha256').update(JSON.stringify(rows)).digest('hex'),ms:performance.now()-start});
   })().catch(e=>{throw e});
 `;
 // Product result field order equals compact() above; hash comparison checks all fields.
 for(const cap of [1,2,4]){
   let pos=0;const t=performance.now();const samples=[];
   async function lane(){while(pos<users.length){
     const i=pos++;const start=performance.now();
     const result=await new Promise((resolve,reject)=>{
       const w=new Worker(workerCode,{eval:true,workerData:{moduleUrl,rows:corpus.value,preferences:bases[i].preferences,nomen,anchor:anchor.toISOString()}});
       let value;w.once('message',x=>{value=x});w.once('error',reject);w.once('exit',code=>code===0&&value?resolve(value):reject(Error('worker exit '+code)));
     });
     assert.equal(result.digest,digestRows(oracle[i]),'worker exact evaluator parity');
     samples.push({user:i,compute_ms:round(result.ms),wall_ms:round(performance.now()-start)});
   }}
   await Promise.all(Array.from({length:cap},()=>lane()));
   emit('P659_ADV_PARALLEL',{variant:'B6',cap,users:users.length,wall_ms:round(performance.now()-t),samples,parity:true,scope:'CPU only plus worker startup and cloning'});
 }
 // B7: use the exact B3 tenant table shape later in the benchmark; compare
 // parameterized batch sizes on a separate tenant-scoped scratch table.
 await admin.query('CREATE TABLE p659_adv_batch (tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,job_id uuid NOT NULL,result jsonb NOT NULL,PRIMARY KEY(tenant_id,job_id))');
 for(const batch of [30,100,250,500]){
   const elapsed=await measure(()=>g.withTenantTransaction(users[0],async c=>{
     await c.query('DELETE FROM p659_adv_batch WHERE tenant_id=$1',[users[0].profile_id]);
     const write=await measure(async()=>{
       for(let start=0;start<n;start+=batch){
         const args=[users[0].profile_id],tuples=[];
         for(let j=start;j<Math.min(n,start+batch);j++){
           args.push(corpus.value[j].job_id,JSON.stringify(oracle[0][j]));tuples.push('($1,$'+(args.length-1)+',$'+args.length+'::jsonb)');
         }
         const result=await c.query('INSERT INTO p659_adv_batch (tenant_id,job_id,result) VALUES '+tuples.join(','),args);
         assert.equal(result.rowCount,tuples.length);
       }
     });
     const v=await c.query('SELECT count(*)::int AS n FROM p659_adv_batch WHERE tenant_id=$1',[users[0].profile_id]);
     assert.equal(v.rows[0].n,n);return write.ms;
   },{env,db}));
   emit('P659_ADV_BATCH',{variant:'B7',batch,rows:n,write_ms:round(elapsed.value),transaction_ms:round(elapsed.ms),scope:'scratch JSONB result, not production upsert'});
 }
 emit('P659_ADV_TERMINAL',{status:'PASS',variants:['B5','B6','B7','B8'],limitations:['frozen synthetic inputs','delta detection and publication not measured','worker startup included','scratch batch insert only','B9-B14 deferred']});


 // Phase 2: retain the original B0-B8 fixture and use a separate diverse
 // in-memory profile set, so previous listing oracle cardinalities stay valid.
 const phase2Prefs=[0,1,2,3,4,0,1,2,3,4].map(i=>({...bases[0].preferences,
   ...(i===1?{target_role_families:[families[0]],target_role_subfamilies:sub[0]}:
      i===2?{target_role_families:[families[1]],target_role_subfamilies:sub[1]}:
      i===3?{target_regions:[],target_country_codes:['US']}:
      i===4?{excluded_role_keywords:['Manager'],fit_threshold:95}:{})}));
 const canonical=v=>v instanceof Date?v.toISOString():Array.isArray(v)?v.map(canonical):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])):v;
 const hashValue=v=>createHash('sha256').update(JSON.stringify(canonical(v))).digest('hex');
 const profileKeys=phase2Prefs.map(p=>hashValue([p,nomen,anchor.toISOString()]));
 assert.equal(new Set(profileKeys).size,5);
 const fullHash=(rows,p)=>digestRows(rows.map(row=>evaluateSharedJob(row,p,nomen,anchor)));
 const diverse=await measure(()=>phase2Prefs.map(p=>fullHash(corpus.value,p)));
 assert.ok(new Set(diverse.value).size>=4,'diverse profile results required');
 emit('P659_PHASE2_DIVERSE',{profiles:10,unique_keys:5,unique_results:new Set(diverse.value).size,ms:round(diverse.ms),scope:'synthetic preference overrides; not persisted profiles'});
 // B17: three independent full shared reads versus a single shared read.
 const readSql='SELECT '+basisSql.EVALUATION_ROW_FIELDS_SQL+',publication.effective_posted_at '+basisSql.EVALUATION_SOURCE_SQL.replaceAll('$2','$1')+' WHERE '+basisSql.EVALUATION_VISIBLE_SQL.replaceAll('$2','$1')+' ORDER BY j.job_id';
 const readHash=hashValue(corpus.value);const readTimes=[];
 for(let i=0;i<3;i++){
   const x=await measure(async()=> (await admin.query(readSql,[anchor])).rows);
   assert.equal(hashValue(x.value),readHash,'shared snapshot parity');
   readTimes.push(round(x.ms));
 }
 emit('P659_PHASE2_SHARED_READ',{variant:'B17',reads:3,individual_ms:readTimes,repeated_ms:round(readTimes.reduce((a,b)=>a+b,0)),shared_ms:readTimes[0],bytes:Buffer.byteLength(JSON.stringify(corpus.value)),parity:true,scope:'global inputs only; no tenant state'});
 // B18: reuse only under complete identical preference/nomenclature/anchor key.
 // Results are private to the experiment; no cross-tenant persisted cache.
 const reuse=await measure(()=>{
   const cache=new Map();
   return phase2Prefs.map((p,i)=>{const k=profileKeys[i];if(!cache.has(k))cache.set(k,fullHash(corpus.value,p));return cache.get(k)});
 });
 assert.deepEqual(reuse.value,diverse.value);
 emit('P659_PHASE2_REUSE',{variant:'B18',profiles:10,unique_keys:5,full_ms:round(diverse.ms),reuse_ms:round(reuse.ms),parity:true});
 // B19: metadata-only read plus exact payload hydration for 100 selected jobs.
 // Do not assume descriptions can be removed from FIT input.
 const metaFields=basisSql.EVALUATION_ROW_FIELDS_SQL.replace(',j.payload,',',').replace(',\n sp.payload AS posting_payload','');
 assert.ok(!metaFields.includes('j.payload')&&!metaFields.includes('sp.payload'));
 const meta=await measure(async()=> (await admin.query('SELECT '+metaFields+',publication.effective_posted_at '+basisSql.EVALUATION_SOURCE_SQL.replaceAll('$2','$1')+' WHERE '+basisSql.EVALUATION_VISIBLE_SQL.replaceAll('$2','$1')+' ORDER BY j.job_id',[anchor])).rows);
 assert.equal(meta.value.length,n);
 const strip=({payload,posting_payload,...rest})=>rest;
 assert.equal(hashValue(meta.value),hashValue(corpus.value.map(strip)),'metadata parity');
 const chosen=meta.value.slice(0,100).map(row=>row.job_id);
 const hydrate=await measure(async()=> (await admin.query('SELECT j.job_id,j.payload,sp.payload AS posting_payload '+basisSql.EVALUATION_BATCH_SOURCE_SQL.replaceAll('$2','$1')+' WHERE j.job_id=ANY($2::uuid[]) ORDER BY j.job_id',[anchor,chosen])).rows);
 assert.equal(hydrate.value.length,100);
 const joined=meta.value.slice(0,100).map((row,i)=>({...row,...hydrate.value[i]}));
 assert.equal(hashValue(joined),hashValue(corpus.value.slice(0,100)),'hydration full-row parity');
 for(const p of phase2Prefs.slice(0,5))assert.equal(hashValue(joined.map(row=>evaluateSharedJob(row,p,nomen,anchor))),hashValue(corpus.value.slice(0,100).map(row=>evaluateSharedJob(row,p,nomen,anchor))),'hydrated FIT parity');
 emit('P659_PHASE2_METADATA',{variant:'B19',full_ms:round(corpus.ms),metadata_ms:round(meta.ms),hydrate_ms:round(hydrate.ms),full_bytes:Buffer.byteLength(JSON.stringify(corpus.value)),metadata_bytes:Buffer.byteLength(JSON.stringify(meta.value)),hydrate_bytes:Buffer.byteLength(JSON.stringify(hydrate.value)),rows:100,parity:true});
 // B21: controlled change journal, compared to independent full-content hash
 // scan. Simulates version tracking; intentionally includes payload-only edits
 // without job_version bump, and insert/delete. Not proof for real writers.
 const originalHashes=await measure(()=>new Map(corpus.value.map(row=>[row.job_id,hashValue(row)])));
 const changedRows=corpus.value.slice(0,100).map((row,i)=>({...row,posting_payload:{...row.posting_payload,description:'phase2 mutation '+i}}));
 const deleted=corpus.value[100].job_id;
 const added={...corpus.value[101],job_id:'65900000-1111-4111-8111-999999999999'};
 const snapshot=[...changedRows,...corpus.value.slice(101),added];
 const fullScan=await measure(()=>{
   const next=new Map(snapshot.map(row=>[row.job_id,hashValue(row)]));
   return [...new Set([...originalHashes.value.keys(),...next.keys()])].filter(id=>originalHashes.value.get(id)!==next.get(id)).sort();
 });
 const journal=await measure(()=>[...new Set([...changedRows.map(row=>row.job_id),deleted,added.job_id])].sort());
 assert.equal(fullScan.value.length,102);assert.deepEqual(journal.value,fullScan.value);
 emit('P659_PHASE2_VERSION',{variant:'B21',initial_hash_ms:round(originalHashes.ms),scan_ms:round(fullScan.ms),journal_ms:round(journal.ms),changed:102,parity:true,scope:'controlled in-memory journal, no real writer coverage'});
 // B15: persistent workers load immutable corpus once, then accept multiple
 // distinct preference tasks. Include initialization, message and hash costs.
 const persistentCode=`
   const {parentPort,workerData}=require('node:worker_threads');
   (async()=>{const {evaluateSharedJob}=await import(workerData.moduleUrl);
     const {createHash}=require('node:crypto');
     parentPort.on('message',({id,p})=>{try{
       const start=performance.now();
       const result=workerData.rows.map(row=>evaluateSharedJob(row,p,workerData.nomen,new Date(workerData.anchor)));
       parentPort.postMessage({id,digest:createHash('sha256').update(JSON.stringify(result)).digest('hex'),ms:performance.now()-start});
     }catch(e){parentPort.postMessage({id,error:String(e.message)})}});
     parentPort.postMessage({ready:true});
   })().catch(e=>{throw e});
 `;
 for(const cap of [1,2,4]){
   const t=performance.now();let next=0;const samples=[],workers=[];
   try{
     const ready=await Promise.all(Array.from({length:cap},()=>new Promise((resolve,reject)=>{
       const w=new Worker(persistentCode,{eval:true,workerData:{moduleUrl,rows:corpus.value,nomen,anchor:anchor.toISOString()}});
       workers.push(w);w.once('error',reject);w.once('message',m=>m.ready?resolve(w):reject(Error('worker not ready')));
     })));
     const startup=performance.now()-t;
     await Promise.all(ready.map(async w=>{while(next<phase2Prefs.length){
       const id=next++;
       const result=await new Promise((resolve,reject)=>{
         const onError=e=>{w.off('message',onMessage);reject(e)};
         const onMessage=m=>{w.off('error',onError);m.error?reject(Error(m.error)):resolve(m)};
         w.once('error',onError);w.once('message',onMessage);w.postMessage({id,p:phase2Prefs[id]});
       });
       assert.equal(result.id,id);assert.equal(result.digest,diverse.value[id]);samples.push(round(result.ms));
     }}));
     emit('P659_PHASE2_PERSISTENT',{variant:'B15',cap,users:10,startup_ms:round(startup),wall_ms:round(performance.now()-t),samples,parity:true});
   }finally{await Promise.all(workers.map(w=>w.terminate()))}
 }
 emit('P659_PHASE2_TERMINAL',{status:'PASS',variants:['B15','B17','B18','B19','B21'],limitations:['synthetic in-memory diverse profiles','reuse proof frozen global inputs only','metadata query still resolves publication date','journal simulation not writer integration','B9-B14/B16/B20/B22 deferred']});


 // Phase 3A: bounded asynchronous pipeline, shared serialized corpus, hybrid
 // read/compute/persist pilot. No production code or managed DB writes.
 const sharedStart=performance.now();
 const encoded=Buffer.from(JSON.stringify(corpus.value));
 const shared=new SharedArrayBuffer(encoded.length);
 new Uint8Array(shared).set(encoded);
 const sharedSetup=performance.now()-sharedStart;
 const sharedCode=`
   const {parentPort,workerData}=require('node:worker_threads');
   (async()=>{const {evaluateSharedJob}=await import(workerData.moduleUrl);
     const {createHash}=require('node:crypto');
     const dates=['last_seen_at','posted_at','posting_last_seen_at','effective_posted_at'];
     const rows=JSON.parse(Buffer.from(workerData.shared).toString('utf8'));
     for(const row of rows)for(const k of dates)if(typeof row[k]==='string')row[k]=new Date(row[k]);
     parentPort.on('message',({id,p})=>{try{
       const start=performance.now();
       const result=rows.map(row=>evaluateSharedJob(row,p,workerData.nomen,new Date(workerData.anchor)));
       parentPort.postMessage({id,digest:createHash('sha256').update(JSON.stringify(result)).digest('hex'),ms:performance.now()-start});
     }catch(e){parentPort.postMessage({id,error:String(e.message)})}});
     parentPort.postMessage({ready:true});
   })().catch(e=>{throw e});
 `;
 for(const cap of [1,2,4]){
   const t=performance.now();let next=0;const workers=[];
   try{
     const ready=await Promise.all(Array.from({length:cap},()=>new Promise((resolve,reject)=>{
       const w=new Worker(sharedCode,{eval:true,workerData:{moduleUrl,shared,nomen,anchor:anchor.toISOString()}});
       workers.push(w);w.once('error',reject);w.once('message',m=>m.ready?resolve(w):reject(Error('worker not ready')));
     })));
     const startup=performance.now()-t;
     await Promise.all(ready.map(async w=>{while(next<phase2Prefs.length){
       const id=next++;
       const result=await new Promise((resolve,reject)=>{
         const onError=e=>{w.off('message',onMessage);reject(e)};
         const onMessage=m=>{w.off('error',onError);m.error?reject(Error(m.error)):resolve(m)};
         w.once('error',onError);w.once('message',onMessage);w.postMessage({id,p:phase2Prefs[id]});
       });
       assert.equal(result.id,id);assert.equal(result.digest,diverse.value[id],'shared transport evaluator parity');
     }}));
     emit('P659_PHASE3_SHARED_MEMORY',{variant:'B16',cap,bytes:shared.byteLength,encode_copy_ms:round(sharedSetup),startup_ms:round(startup),wall_ms:round(performance.now()-t),parity:true,scope:'shared serialized bytes; each worker parses its own objects'});
   }finally{await Promise.all(workers.map(w=>w.terminate()))}
 }
 // B20/B22: bounded read/compute/write pipeline with backpressure.
 // Global reads and tenant writes are separate transactions; only publish
 // scratch completion after all rows are verified against full evaluator.
 await admin.query('CREATE TABLE p659_phase3_result (tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,job_id uuid NOT NULL,result jsonb NOT NULL,PRIMARY KEY(tenant_id,job_id))');
 const pipelineReadSql='SELECT '+basisSql.EVALUATION_ROW_FIELDS_SQL+',publication.effective_posted_at '+basisSql.EVALUATION_BATCH_SOURCE_SQL.replaceAll('$2','$1')+' WHERE j.job_id=ANY($2::uuid[]) ORDER BY j.job_id';
 const chunks=[];for(let i=0;i<n;i+=250)chunks.push(corpus.value.slice(i,i+250).map(row=>row.job_id));
 async function pipeline(cap){
   await g.withTenantTransaction(users[0],c=>c.query('DELETE FROM p659_phase3_result WHERE tenant_id=$1',[users[0].profile_id]),{env,db});
   let pos=0,readMs=0,computeMs=0,writeMs=0,written=0;const t=performance.now();
   // Multiple readers on a separate pool, bounded lanes; one tenant writer
   // at a time avoids conflicting transactions on a single tenant.
   let writer=Promise.resolve();let firstError;
   async function lane(){while(pos<chunks.length&&!firstError){
     const ids=chunks[pos++];
     try{
       const x=await measure(async()=> (await db.query(pipelineReadSql,[anchor,ids])).rows);
       readMs+=x.ms;assert.equal(x.value.length,ids.length);
       assert.deepEqual(x.value.map(row=>row.job_id),ids);
       const y=await measure(()=>compute(x.value,{preferences:phase2Prefs[0]}));computeMs+=y.ms;
       const write=writer.then(async()=>{
         const z=await measure(()=>g.withTenantTransaction(users[0],async c=>{
           const args=[users[0].profile_id],tuples=[];
           for(let j=0;j<ids.length;j++){args.push(ids[j],JSON.stringify(y.value[j]));tuples.push('($1,$'+(args.length-1)+',$'+args.length+'::jsonb)')}
           const v=await c.query('INSERT INTO p659_phase3_result (tenant_id,job_id,result) VALUES '+tuples.join(','),args);
           assert.equal(v.rowCount,ids.length);return v.rowCount;
         },{env,db}));writeMs+=z.ms;written+=z.value;
       });
       writer=write;await write;
     }catch(e){firstError=e;break}
   }}
   await Promise.all(Array.from({length:cap},()=>lane()));await writer;if(firstError)throw firstError;
   assert.equal(written,n);
   const v=await g.withTenantTransaction(users[0],async c=>(await c.query('SELECT job_id,result FROM p659_phase3_result WHERE tenant_id=$1 ORDER BY job_id',[users[0].profile_id])).rows,{env,db});
   assert.equal(v.length,n);assert.equal(hashValue(v.map(row=>row.result)),hashValue(oracle[0]),'persisted pipeline parity');
   emit('P659_PHASE3_PIPELINE',{variant:cap===1?'B20':'B22',cap,rows:n,wall_ms:round(performance.now()-t),read_sum_ms:round(readMs),compute_sum_ms:round(computeMs),write_sum_ms:round(writeMs),parity:true,scope:'bounded scratch pipeline with serial tenant writer, includes readback; no durable queue or generation publication'});
 }
 for(const cap of [1,2,4])await pipeline(cap);
 // B14: hybrid shared-read, exact reuse, incremental compute and batch write
 // are individually measured in preceding pilots; this is a full frozen
 // read/compute/write/readback for one tenant, not a production pipeline.
 const ht=performance.now();
 const hx=await measure(async()=> (await admin.query(readSql,[anchor])).rows);
 const hy=await measure(()=>compute(hx.value,{preferences:phase2Prefs[0]}));
 await g.withTenantTransaction(users[0],c=>c.query('DELETE FROM p659_phase3_result WHERE tenant_id=$1',[users[0].profile_id]),{env,db});
 const hz=await measure(()=>g.withTenantTransaction(users[0],async c=>{
   for(let start=0;start<n;start+=250){
     const args=[users[0].profile_id],tuples=[];
     for(let j=start;j<Math.min(n,start+250);j++){args.push(hx.value[j].job_id,JSON.stringify(hy.value[j]));tuples.push('($1,$'+(args.length-1)+',$'+args.length+'::jsonb)')}
     assert.equal((await c.query('INSERT INTO p659_phase3_result (tenant_id,job_id,result) VALUES '+tuples.join(','),args)).rowCount,tuples.length);
   }
 },{env,db}));
 const hr=await g.withTenantTransaction(users[0],async c=>(await c.query('SELECT result FROM p659_phase3_result WHERE tenant_id=$1 ORDER BY job_id',[users[0].profile_id])).rows,{env,db});
 assert.equal(hashValue(hr.map(row=>row.result)),hashValue(oracle[0]));
 emit('P659_PHASE3_HYBRID',{variant:'B14',rows:n,read_ms:round(hx.ms),compute_ms:round(hy.ms),write_ms:round(hz.ms),wall_ms:round(performance.now()-ht),parity:true,scope:'one tenant frozen full refresh; not integrated B3/B4 publication'});
 emit('P659_PHASE3A_TERMINAL',{status:'PASS',variants:['B14','B16','B20','B22'],limitations:['scratch tables only','no durable event queue','no all-writer proof','B9-B13 separate engine comparison deferred']});


 // Phase 3B: alternate engines, isolated dependencies, exact numeric and
 // normalized projection oracles. No claim of full FIT port or native Nile equivalence.
 const {mkdtempSync,writeFileSync,rmSync}=await import('node:fs');
 const {tmpdir}=await import('node:os');
 const {join}=await import('node:path');
 const {evaluateFitV2,FIT_CRITERIA}=await import('../../shared/fit-v2.mjs');
 const root=mkdtempSync(join(tmpdir(),'p659-engines-'));
 let pgid=null;
 try{
   const matrix=[];const rows=[];
   for(let p=0;p<5;p++){
     const weights=[20,20,20,15,15,10];
     const cfg=Object.fromEntries(FIT_CRITERIA.map((k,i)=>[k,i===0?{weight:weights[i]}:{weight:weights[i],ratings:{remote:(p%5)+1,hybrid:3,onsite:1,contract:5,'synthetic employer 1':4,technology:4,training:5}}]));
     for(const row of corpus.value){
       const payload={...row.payload,...row.posting_payload};
       const fit=evaluateFitV2(cfg,{compensation:payload.compensation??null,work_mode:row.work_mode,contract_type:row.contract_type,industry:payload.industry??null,career:payload.career_opportunities??null,company:row.company});
       assert.equal(fit.state,'CONFIGURED');
       const m={expected:Math.round(fit.score*10)};
       fit.matrix.forEach((v,i)=>{m['w'+i]=v.weight;m['g'+i]=v.grade});
       matrix.push(m);
       if(p===0)rows.push({job_id:String(row.job_id),family:row.role_family,score10:m.expected});
     }
   }
   const groups=[...new Set(rows.map(r=>r.family))].sort().map(f=>{const a=rows.filter(r=>r.family===f);return [f,a.length,a.reduce((s,r)=>s+r.score10,0)]});
   const page=rows.filter(r=>r.family==='PROJECT_DELIVERY_MANAGEMENT').sort((a,b)=>b.score10-a.score10||(a.job_id<b.job_id?-1:a.job_id>b.job_id?1:0)).slice(0,40).map(r=>[r.job_id,r.score10]);
   writeFileSync(join(root,'fixture.json'),JSON.stringify({rows,matrix,groups,page}));
   writeFileSync(join(root,'engines.py'),"\nimport json, sys, time, os, subprocess\nfrom pathlib import Path\nimport numpy as np\nimport polars as pl\nimport duckdb\nroot=Path(sys.argv[1])\ndata=json.loads((root/'fixture.json').read_text())\nrows=data['rows']\ndef emit(event,**fields):\n print(json.dumps(dict(event=event,**fields)),flush=True)\ndef timed(fn):\n t=time.perf_counter(); v=fn(); return v,round((time.perf_counter()-t)*1000,3)\nweights=[f'w{i}' for i in range(6)]\ngrades=[f'g{i}' for i in range(6)]\ndf,load=timed(lambda:pl.DataFrame(data['matrix']))\nexpected=df['expected'].to_list()\nassert len(set(expected))>1\n# Exact numeric reduction only, inputs from actual configured JS FIT matrices.\nout,ms=timed(lambda:df.select((pl.sum_horizontal([pl.col(w)*pl.col(g) for w,g in zip(weights,grades)])*2).alias('score10'))['score10'].to_list())\nassert out==expected\nemit('P659_PHASE3B_POLARS',variant='B9',rows=len(expected),load_ms=load,compute_ms=ms,parity=True,version=pl.__version__,scope='numeric reduction of authoritative JS grades; not eligibility or evidence extraction')\narrays,load=timed(lambda:(df.select(weights).to_numpy(),df.select(grades).to_numpy()))\nout,ms=timed(lambda:(np.sum(arrays[0]*arrays[1],axis=1)*2).tolist())\nassert out==expected\nemit('P659_PHASE3B_NUMPY',variant='B10',rows=len(expected),load_ms=load,compute_ms=ms,parity=True,version=np.__version__,scope='numeric reduction only')\n# Identical projection and deterministic query in all three SQL stores.\ncon=duckdb.connect()\ncon.execute('SET threads=2')\nprojection=pl.DataFrame(rows)\n# Avoid Arrow dependency: explicit NDJSON ingestion.\nnd=root/'rows.ndjson'\n_,serialize=timed(lambda:nd.write_text(''.join(json.dumps(r,separators=(',',':'))+'\\n' for r in rows)))\n_,load=timed(lambda:con.execute(\"CREATE TABLE jobs AS SELECT CAST(job_id AS VARCHAR) AS job_id, CAST(family AS VARCHAR) AS family, CAST(score10 AS INTEGER) AS score10 FROM read_json_auto(?, format='newline_delimited')\",[str(nd)]))\nquery=\"SELECT family, count(*) AS n, sum(score10)::BIGINT AS total FROM jobs GROUP BY family ORDER BY family\"\npage=\"SELECT job_id,score10 FROM jobs WHERE family='PROJECT_DELIVERY_MANAGEMENT' ORDER BY score10 DESC,job_id ASC LIMIT 40\"\nexpected_groups=[tuple(x) for x in data['groups']]\nexpected_page=[tuple(x) for x in data['page']]\ndef checks(c, q=query, p=page):\n a=c.execute(q).fetchall(); b=c.execute(p).fetchall()\n assert a==expected_groups,('group parity',a,expected_groups)\n assert b==expected_page,('page parity',b[:2],expected_page[:2])\n return True\n_,ms=timed(lambda:checks(con))\nemit('P659_PHASE3B_DUCKDB',variant='B11',rows=len(rows),serialize_ms=serialize,load_ms=load,query_ms=ms,parity=True,version=duckdb.__version__)\npq=root/'jobs.parquet'\npq_literal=\"'\"+str(pq).replace(\"'\",\"''\")+\"'\"\n_,write=timed(lambda:con.execute(\"COPY jobs TO \"+pq_literal+\" (FORMAT PARQUET, COMPRESSION ZSTD)\"))\nassert pq.is_file() and pq.stat().st_size>0\ncon.execute('DROP TABLE jobs')\ncon.execute(\"CREATE VIEW jobs AS SELECT * FROM read_parquet(\"+ \"'\"+str(pq).replace(\"'\",\"''\")+\"'\"+\")\")\n_,ms=timed(lambda:checks(con))\nemit('P659_PHASE3B_PARQUET',variant='B12',rows=len(rows),write_ms=write,query_ms=ms,bytes=pq.stat().st_size,parity=True)\ncon.close()\n");
   const run=(cmd,args,opts={})=>execFileSync(cmd,args,{encoding:'utf8',timeout:180000,maxBuffer:32*1024*1024,...opts});
   const setup=await measure(()=>{
     run('python3',['-m','venv',join(root,'venv')]);
     run(join(root,'venv/bin/python'),['-m','pip','install','--disable-pip-version-check','--only-binary=:all:','numpy==2.2.6','polars==1.31.0','duckdb==1.3.2'],{stdio:'inherit'});
   });
   emit('P659_PHASE3B_DEPS',{ms:round(setup.ms),scope:'temporary CI venv only'});
   run(join(root,'venv/bin/python'),[join(root,'engines.py'),root],{stdio:'inherit'});
   // B13: same narrow projection and SQL in isolated native PostgreSQL
   // and Nile. No ports, no external DB, no production secrets.
   const csv=rows.map(r=>[r.job_id,r.family,r.score10].join(',')).join('\n')+'\n';
   const q="SELECT family,count(*)::int AS n,sum(score10)::bigint AS total FROM p659_engine_jobs GROUP BY family ORDER BY family";
   const p="SELECT job_id,score10 FROM p659_engine_jobs WHERE family='PROJECT_DELIVERY_MANAGEMENT' ORDER BY score10 DESC,job_id ASC LIMIT 40";
   await admin.query('CREATE TABLE p659_engine_jobs (job_id text PRIMARY KEY,family text NOT NULL,score10 integer NOT NULL)');
   const nl=await measure(async()=>{for(let i=0;i<rows.length;i+=250){
     const args=[],tuples=[];for(const row of rows.slice(i,i+250)){args.push(row.job_id,row.family,row.score10);tuples.push('($'+(args.length-2)+',$'+(args.length-1)+',$'+args.length+')')}
     await admin.query('INSERT INTO p659_engine_jobs VALUES '+tuples.join(','),args);
   }});
   const nq=await measure(async()=>{const a=(await admin.query(q)).rows.map(r=>[r.family,r.n,Number(r.total)]);const b=(await admin.query(p)).rows.map(r=>[r.job_id,r.score10]);assert.deepEqual(a,groups);assert.deepEqual(b,page)});
   const image='postgres:16.9-bookworm';
   run('docker',['pull',image],{stdio:'inherit'});
   const imageId=run('docker',['image','inspect','--format','{{.Id}}',image]).trim();
   pgid=run('docker',['run','-d','--network','none','-e','POSTGRES_HOST_AUTH_METHOD=trust',imageId]).trim();
   assert.match(pgid,/^[a-f0-9]{64}$/);
   const psql=(sql,extra={})=>run('docker',['exec','-i',pgid,'psql','-X','-h','127.0.0.1','-v','ON_ERROR_STOP=1','-U','postgres','-At','-F','|','-c',sql],extra);
   let ready=false;
   for(let i=0;i<60;i++){try{if(psql('SELECT 1').trim()==='1'){ready=true;break}}catch{}await new Promise(r=>setTimeout(r,500))}
   assert.ok(ready,'native PostgreSQL startup');
   psql('CREATE TABLE p659_engine_jobs (job_id text PRIMARY KEY,family text NOT NULL,score10 integer NOT NULL)');
   const pload=await measure(()=>psql('COPY p659_engine_jobs FROM STDIN WITH (FORMAT csv)',{input:csv}));
   // Measure query execution within a persistent psql invocation separately
   // from docker exec startup using server EXPLAIN ANALYZE execution times.
   const pq=await measure(()=>[psql(q),psql(p)]);
   assert.deepEqual(pq.value[0].trim().split('\n').map(l=>{const [f,n,t]=l.split('|');return [f,Number(n),Number(t)]}),groups);
   assert.deepEqual(pq.value[1].trim().split('\n').map(l=>{const [id,s]=l.split('|');return [id,Number(s)]}),page);
   const plans=[q,p].map(sql=>JSON.parse(psql('EXPLAIN (ANALYZE, FORMAT JSON) '+sql))[0]['Execution Time']);
   emit('P659_PHASE3B_POSTGRES',{variant:'B13',rows:n,image_id:imageId,version:psql('SHOW server_version').trim(),nile_load_ms:round(nl.ms),nile_query_client_ms:round(nq.ms),postgres_copy_ms:round(pload.ms),postgres_query_cli_ms:round(pq.ms),postgres_server_execution_ms:plans,parity:true,scope:'same narrow projection and query results; transport/load methods differ; no full product SQL comparison'});
   emit('P659_PHASE3B_TERMINAL',{status:'PASS',variants:['B9','B10','B11','B12','B13'],limitations:['numeric FIT reduction only','synthetic normalized projection','single query pair','no full native PostgreSQL product schema','different transport and load methods','temporary dependencies pinned by version not hash']});
 }finally{
   if(pgid)execFileSync('docker',['rm','-f',pgid],{timeout:30000,stdio:'inherit'});
   rmSync(root,{recursive:true,force:true});
 }


 // Phase4A S1 integrated Nile: independent scratch source, durable journal,
 // per-tenant atomic projection+checkpoint, global ready generation. No product DML.
 {
 const {evaluateFitV2,FIT_CRITERIA}=await import('../../shared/fit-v2.mjs');
 const prefs=phase2Prefs.map((p,i)=>({...p,fit_config:Object.fromEntries(FIT_CRITERIA.map((k,j)=>[k,j===0?{weight:20}:{weight:[20,20,20,15,15,10][j],ratings:{remote:i%5+1,hybrid:3,onsite:1,contract:5,technology:4,'synthetic employer 1':4}}]))}));
 const keys=prefs.map(p=>hashValue([p,nomen,anchor.toISOString()]));
 assert.equal(new Set(keys).size,5);
 const dateKeys=['last_seen_at','posted_at','posting_last_seen_at','effective_posted_at'];
 const restore=v=>{for(const k of dateKeys)if(typeof v[k]==='string')v[k]=new Date(v[k]);return v};
 const tenant=(i,fn)=>g.withTenantTransaction(users[i],fn,{env,db});
 await admin.query('CREATE TABLE p659_a_source(job_id uuid PRIMARY KEY,input jsonb NOT NULL)');
 await admin.query('CREATE TABLE p659_a_journal(generation integer NOT NULL,job_id uuid NOT NULL,op text NOT NULL,PRIMARY KEY(generation,job_id))');
 await admin.query('CREATE TABLE p659_a_generation(singleton boolean PRIMARY KEY,generation integer NOT NULL,ready boolean NOT NULL)');
 await admin.query('CREATE TABLE p659_a_projection(tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,job_id uuid NOT NULL,score integer,eligible boolean NOT NULL,family text NOT NULL,result_hash text NOT NULL,PRIMARY KEY(tenant_id,job_id))');
 await admin.query('CREATE TABLE p659_a_checkpoint(tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,generation integer NOT NULL,preference_key text NOT NULL,PRIMARY KEY(tenant_id))');
 await admin.query('CREATE INDEX p659_a_page_idx ON p659_a_projection(tenant_id,family,score DESC,job_id)');
 const batch=250;
 async function sourceWrite(c,rows){
   for(let j=0;j<rows.length;j+=batch){
     const args=[],v=rows.slice(j,j+batch).map(row=>{args.push(row.job_id,JSON.stringify(row));return '($'+(args.length-1)+',$'+args.length+'::jsonb)'});
     assert.equal((await c.query('INSERT INTO p659_a_source VALUES '+v.join(','),args)).rowCount,v.length);
   }
 }
 const seedA=await measure(async()=>{await sourceWrite(admin,corpus.value);await admin.query('INSERT INTO p659_a_generation VALUES(true,1,false)')});
 function project(row,p){const v=evaluateSharedJob(row,p,nomen,anchor);return {job_id:row.job_id,score:v.score,eligible:v.eligible,family:row.role_family,result_hash:hashValue(v)}}
 const allIds=corpus.value.map(r=>r.job_id);
 async function readRows(ids,cap){
   const parts=[];let pos=0;const batches=[];
   for(let j=0;j<ids.length;j+=batch)batches.push(ids.slice(j,j+batch));
   await Promise.all(Array.from({length:cap},async()=>{while(pos<batches.length){
     const i=pos++;parts[i]=(await db.query('SELECT job_id,input FROM p659_a_source WHERE job_id=ANY($1::uuid[]) ORDER BY job_id',[batches[i]])).rows.map(r=>restore(r.input));
   }}));return parts.flat().sort((a,b)=>a.job_id.localeCompare(b.job_id));
 }
 async function refresh(gen,ids,cap,{failTenant=-1}={}){
   const start=performance.now();
   const rd=await measure(()=>readRows(ids,cap));
   const present=new Set(rd.value.map(r=>r.job_id)); const deleted=ids.filter(id=>!present.has(id));
   const calc=await measure(()=>{const cache=new Map();return prefs.map((p,i)=>{if(!cache.has(keys[i]))cache.set(keys[i],rd.value.map(row=>project(row,p)));return cache.get(keys[i])})});
   const wr=await measure(async()=>{
     for(let i=0;i<users.length;i++){
       await tenant(i,async c=>{
         const checkpoint=(await c.query('SELECT generation,preference_key FROM p659_a_checkpoint WHERE tenant_id=$1',[users[i].profile_id])).rows[0];
         if(checkpoint?.generation===gen){assert.equal(checkpoint.preference_key,keys[i]);return;}
         assert.ok(gen===1?!checkpoint:checkpoint?.generation===gen-1,'checkpoint order');
         if(gen>1)await c.query('DELETE FROM p659_a_projection WHERE tenant_id=$1 AND job_id=ANY($2::uuid[])',[users[i].profile_id,ids]);
         for(let j=0;j<calc.value[i].length;j+=batch){
           const args=[users[i].profile_id],v=calc.value[i].slice(j,j+batch).map(row=>{args.push(row.job_id,row.score,row.eligible,row.family,row.result_hash);return '($1,'+Array.from({length:5},(_,k)=>'$'+(args.length-4+k)).join(',')+')'});
           assert.equal((await c.query('INSERT INTO p659_a_projection VALUES '+v.join(','),args)).rowCount,v.length);
         }
         if(i===failTenant)throw Error('P659_A_INJECTED_ROLLBACK');
         if(gen>1)await c.query('DELETE FROM p659_a_checkpoint WHERE tenant_id=$1',[users[i].profile_id]);
         await c.query('INSERT INTO p659_a_checkpoint VALUES($1,$2,$3)',[users[i].profile_id,gen,keys[i]]);
       });
     }
   });
   // Verify every tenant checkpoint before opening the globally gated read path.
   for(let i=0;i<users.length;i++)await tenant(i,async c=>{
     const x=(await c.query('SELECT generation,preference_key FROM p659_a_checkpoint WHERE tenant_id=$1',[users[i].profile_id])).rows[0];
     assert.equal(x.generation,gen);assert.equal(x.preference_key,keys[i]);
   });
   assert.equal((await admin.query('UPDATE p659_a_generation SET ready=true WHERE singleton=true AND generation=$1 AND NOT ready',[gen])).rowCount,1);
   emit('P659_PHASE4A_REFRESH',{generation:gen,ids:ids.length,deleted:deleted.length,readers:cap,unique_profiles:new Set(keys).size,read_ms:round(rd.ms),compute_ms:round(calc.ms),write_ms:round(wr.ms),wall_ms:round(performance.now()-start)});
 }
 async function listA(i){
   return tenant(i,async c=>{
     const state=(await c.query('SELECT generation,ready FROM p659_a_generation WHERE singleton=true')).rows[0];
     if(!state.ready)return {ready:false};
     const ck=(await c.query('SELECT generation,preference_key FROM p659_a_checkpoint WHERE tenant_id=$1',[users[i].profile_id])).rows[0];
     if(ck?.generation!==state.generation||ck.preference_key!==keys[i])return {ready:false};
     const params=[users[i].profile_id,families[0]];
     const totals=(await c.query('SELECT count(*)::int AS n,count(*) FILTER(WHERE eligible)::int AS eligible FROM p659_a_projection WHERE tenant_id=$1 AND family=$2',params)).rows[0];
     const page=(await c.query('SELECT job_id,score,eligible,family,result_hash FROM p659_a_projection WHERE tenant_id=$1 AND family=$2 ORDER BY score DESC NULLS LAST,job_id LIMIT 20',params)).rows;
     const after=(await c.query('SELECT generation,ready FROM p659_a_generation WHERE singleton=true')).rows[0];
     if(!after.ready||after.generation!==state.generation)return {ready:false};
     return {ready:true,totals,page};
   });
 }
 async function verifyA(gen){
   const full=(await admin.query('SELECT input FROM p659_a_source ORDER BY job_id')).rows.map(r=>restore(r.input));
   const cache=new Map(),refs=[];
   for(let i=0;i<users.length;i++){
     if(!cache.has(keys[i]))cache.set(keys[i],full.map(row=>project(row,prefs[i])));
     const expected=cache.get(keys[i]);
     const actual=await tenant(i,async c=>(await c.query('SELECT job_id,score,eligible,family,result_hash FROM p659_a_projection WHERE tenant_id=$1 ORDER BY job_id',[users[i].profile_id])).rows);
     assert.deepEqual(actual,expected,'all persisted row hashes and projection fields');
     const filtered=expected.filter(r=>r.family===families[0]);
     const page=[...filtered].sort((a,b)=>(b.score??-1)-(a.score??-1)||a.job_id.localeCompare(b.job_id)).slice(0,20);
     refs.push({ready:true,totals:{n:filtered.length,eligible:filtered.filter(r=>r.eligible).length},page});
   }
   const samples=[];
   for(let rep=0;rep<3;rep++)await Promise.all(users.map(async(_,i)=>{
     const x=await measure(()=>listA(i));assert.deepEqual(x.value,refs[i]);samples.push(x.ms);
   }));
   emit('P659_PHASE4A_SERVE',{generation:gen,rows:full.length,profiles:users.length,concurrency:10,latency:stats(samples),parity:true});
 }

 // Phase4B: same A projection, full per-tenant immutable snapshots, local only.
 const fsB=await import('node:fs');const osB=await import('node:os');const pathB=await import('node:path');
 const rootB=fsB.mkdtempSync(pathB.join(osB.tmpdir(),'p659-hybrid-'));
 const pythonB=pathB.join(rootB,'venv/bin/python');
 const scriptB=pathB.join(rootB,'snapshot.py');
 fsB.writeFileSync(scriptB,"import json,sys,time,os,hashlib\nfrom pathlib import Path\nimport duckdb\nfrom concurrent.futures import ThreadPoolExecutor\nroot=Path(sys.argv[1])\ngen=int(sys.argv[2])\ndef emit(e,**k): print(json.dumps(dict(event=e,**k)),flush=True)\ndef timed(f):\n t=time.perf_counter(); v=f(); return v,(time.perf_counter()-t)*1000\ndef literal(p): return \"'\"+str(p).replace(\"'\",\"''\")+\"'\"\ndef digest(p):\n with p.open('rb') as f: return hashlib.file_digest(f,'sha256').hexdigest()\nrefs=json.loads((root/'reference.json').read_text())\nassert len(refs)==10\ncandidate=root/('g'+str(gen)+'.staging')\ncandidate.mkdir()\ncon=duckdb.connect()\ncon.execute('SET threads=1')\nentries=[]\nt=time.perf_counter()\nfor i,ref in enumerate(refs):\n src=root/('tenant-'+str(i)+'.jsonl')\n dest=candidate/('tenant-'+str(i)+'.parquet')\n con.execute(\"CREATE OR REPLACE TABLE jobs AS SELECT * FROM read_json(?,format='newline_delimited',columns={job_id:'VARCHAR',score:'INTEGER',eligible:'BOOLEAN',family:'VARCHAR',result_hash:'VARCHAR'})\",[str(src)])\n con.execute('COPY jobs TO '+literal(dest)+' (FORMAT PARQUET, COMPRESSION ZSTD)')\n assert dest.stat().st_size>0\n entries.append(dict(tenant=i,file=dest.name,bytes=dest.stat().st_size,sha256=digest(dest)))\ncon.close()\nbuild=(time.perf_counter()-t)*1000\ndef query(c,path):\n p=str(path)\n rows=c.execute(\"SELECT job_id,score,eligible,family,result_hash FROM read_parquet(?) WHERE family='PROJECT_DELIVERY_MANAGEMENT' ORDER BY score DESC NULLS LAST,job_id LIMIT 20\",[p]).fetchall()\n totals=c.execute(\"SELECT count(*),count(*) FILTER(WHERE eligible) FROM read_parquet(?) WHERE family='PROJECT_DELIVERY_MANAGEMENT'\",[p]).fetchone()\n return dict(ready=True,totals=dict(n=totals[0],eligible=totals[1]),page=[dict(zip(['job_id','score','eligible','family','result_hash'],r)) for r in rows])\ndef verify_files(directory):\n c=duckdb.connect()\n c.execute('SET threads=1')\n try:\n  for i,e in enumerate(entries):\n   path=directory/e['file']\n   assert digest(path)==e['sha256']\n   expected=[json.loads(line) for line in (root/('tenant-'+str(i)+'.jsonl')).read_text().splitlines()]\n   actual=c.execute(\"SELECT job_id,score,eligible,family,result_hash FROM read_parquet(?) ORDER BY job_id\",[str(path)]).fetchall()\n   assert [dict(zip(['job_id','score','eligible','family','result_hash'],r)) for r in actual]==expected\n   assert query(c,path)==refs[i]\n finally: c.close()\n_,verify_ms=timed(lambda:verify_files(candidate))\nmanifest=root/'current.json'\nold=manifest.read_bytes() if manifest.exists() else None\nif gen==2:\n assert old is not None and json.loads(old)['generation']==1\n # Inject failure before publish; old complete generation stays selected.\n assert (root/'g1').is_dir()\n assert manifest.read_bytes()==old\n emit('P659_PHASE4B_PREPUBLISH_GUARD',generation=gen,previous_generation=1,parity=True,scope='controlled failure before atomic pointer replacement; no process crash')\nfinal=root/('g'+str(gen))\ncandidate.rename(final)\nnext_manifest=root/'current.tmp'\nnext_manifest.write_text(json.dumps(dict(generation=gen,entries=entries)))\nos.replace(next_manifest,manifest)\nassert json.loads(manifest.read_text())['generation']==gen\n# Only a server-selected tenant ordinal may select a partition; no caller path.\ndef serve(i):\n start=time.perf_counter()\n if not isinstance(i,int) or not 0<=i<len(refs): raise ValueError('tenant denied')\n m=json.loads(manifest.read_text())\n assert m['generation']==gen\n e=m['entries'][i]\n assert e['tenant']==i and e['file']==('tenant-'+str(i)+'.parquet')\n c=duckdb.connect()\n c.execute('SET threads=1')\n try: result=query(c,root/('g'+str(m['generation']))/e['file'])\n finally: c.close()\n assert result==refs[i]\n return (time.perf_counter()-start)*1000\ntry: serve(-1)\nexcept ValueError: pass\nelse: raise AssertionError('invalid tenant accepted')\nsamples=[]\nwith ThreadPoolExecutor(max_workers=10) as pool:\n for _ in range(3): samples.extend(pool.map(serve,range(10)))\nsamples.sort()\nemit('P659_PHASE4B_SNAPSHOT',generation=gen,rows=100000,tenants=10,bytes=sum(e['bytes'] for e in entries),build_ms=round(build,3),verify_ms=round(verify_ms,3),parity=True)\nemit('P659_PHASE4B_SERVE',generation=gen,concurrency=10,n=len(samples),p50_ms=round(samples[14],3),p95_ms=round(samples[28],3),max_ms=round(samples[-1],3),parity=True,scope='local Python DuckDB connection per request; includes manifest read, connection setup and SQL')\n");
 const runB=(cmd,args)=>execFileSync(cmd,args,{stdio:'inherit',timeout:180000});
 try{
 runB('python3',['-m','venv',pathB.join(rootB,'venv')]);
 runB(pythonB,['-m','pip','install','--disable-pip-version-check','--only-binary=:all:','duckdb==1.3.2']);
 async function snapshotB(gen){
   const start=performance.now(),refs=[];let bytes=0;
   const state=(await admin.query('SELECT generation,ready FROM p659_a_generation WHERE singleton=true')).rows[0];
   assert.equal(state.generation,gen);assert.equal(state.ready,true);
   const ex=await measure(async()=>{
     for(let i=0;i<users.length;i++){
       const rows=await tenant(i,async c=>{
         const ck=(await c.query('SELECT generation,preference_key FROM p659_a_checkpoint WHERE tenant_id=$1',[users[i].profile_id])).rows[0];
         assert.equal(ck.generation,gen);assert.equal(ck.preference_key,keys[i]);
         return (await c.query('SELECT job_id,score,eligible,family,result_hash FROM p659_a_projection WHERE tenant_id=$1 ORDER BY job_id',[users[i].profile_id])).rows;
       });
       assert.equal(rows.length,n);
       const data=rows.map(r=>JSON.stringify(r)).join('\n')+'\n';bytes+=Buffer.byteLength(data);
       fsB.writeFileSync(pathB.join(rootB,'tenant-'+i+'.jsonl'),data,{mode:0o600});
       refs.push(await listA(i));assert.equal(refs[i].ready,true);
     }
   });
   const after=(await admin.query('SELECT generation,ready FROM p659_a_generation WHERE singleton=true')).rows[0];
   assert.deepEqual(after,state);
   fsB.writeFileSync(pathB.join(rootB,'reference.json'),JSON.stringify(refs),{mode:0o600});
   runB(pythonB,[scriptB,rootB,String(gen)]);
   emit('P659_PHASE4B_EXPORT',{generation:gen,rows:n*users.length,bytes,export_ms:round(ex.ms),total_with_verification_and_serving_ms:round(performance.now()-start)});
 }
 emit('P659_PHASE4A_SEED',{rows:n,ms:round(seedA.ms)});
 await refresh(1,allIds,4);await verifyA(1);await snapshotB(1);
 // One controlled atomic writer: update 100 payloads without version bump,
 // delete one and insert one. Journal and dirty marker commit together.
 const edits=corpus.value.slice(0,100).map((r,i)=>({...r,posting_payload:{...r.posting_payload,description:'phase4a edit '+i}}));
 const removed=corpus.value[100].job_id;
 const inserted={...corpus.value[101],job_id:'65900000-1111-4111-8111-999999999998'};
 const changes=[...edits.map(r=>[r.job_id,'UPDATE']),[removed,'DELETE'],[inserted.job_id,'INSERT']];
 const mutation=await measure(async()=>{
   const c=await admin.connect();try{
     await c.query('BEGIN');
     for(const row of edits)assert.equal((await c.query('UPDATE p659_a_source SET input=$2::jsonb WHERE job_id=$1',[row.job_id,JSON.stringify(row)])).rowCount,1);
     assert.equal((await c.query('DELETE FROM p659_a_source WHERE job_id=$1',[removed])).rowCount,1);
     await sourceWrite(c,[inserted]);
     const args=[],tuples=changes.map(([id,op])=>{args.push(id,op);return '(2,$'+(args.length-1)+',$'+args.length+')'});
     assert.equal((await c.query('INSERT INTO p659_a_journal VALUES '+tuples.join(','),args)).rowCount,changes.length);
     assert.equal((await c.query('UPDATE p659_a_generation SET generation=2,ready=false WHERE singleton=true AND generation=1 AND ready')).rowCount,1);
     await c.query('COMMIT');
   }catch(e){await c.query('ROLLBACK');throw e}finally{c.release()}
 });
 const jr=await measure(async()=> (await admin.query('SELECT job_id,op FROM p659_a_journal WHERE generation=2 ORDER BY job_id')).rows);
 assert.deepEqual(jr.value.map(r=>[r.job_id,r.op]),changes.sort((a,b)=>a[0].localeCompare(b[0])));
 const changedIds=jr.value.map(r=>r.job_id);
 const independent=(await admin.query('SELECT job_id,input FROM p659_a_source ORDER BY job_id')).rows;
 const nextHashes=new Map(independent.map(r=>[r.job_id,hashValue(restore(r.input))]));
 const detected=[...new Set([...originalHashes.value.keys(),...nextHashes.keys()])].filter(id=>originalHashes.value.get(id)!==nextHashes.get(id)).sort();
 assert.deepEqual(changedIds,detected,'journal independent full hash parity');
 assert.deepEqual(await listA(0),{ready:false});
 emit('P659_PHASE4A_JOURNAL',{changes:changedIds.length,mutation_ms:round(mutation.ms),lookup_ms:round(jr.ms),parity:true});
 // Interrupt after three committed tenants. Fourth tenant rolls back.
 await assert.rejects(()=>refresh(2,changedIds,4,{failTenant:3}),/P659_A_INJECTED_ROLLBACK/);
 assert.deepEqual(await listA(0),{ready:false});
 await tenant(3,async c=>{
   assert.equal((await c.query('SELECT generation FROM p659_a_checkpoint WHERE tenant_id=$1',[users[3].profile_id])).rows[0].generation,1);
   assert.equal((await c.query('SELECT count(*)::int AS n FROM p659_a_projection WHERE tenant_id=$1',[users[3].profile_id])).rows[0].n,n);
 });
 const resume=await measure(()=>refresh(2,changedIds,4));
 await verifyA(2);await snapshotB(2);
 emit('P659_PHASE4A_RECOVERY',{status:'PASS',resume_ms:round(resume.ms),rollback_checkpoint:true,dirty_guard:true,parity:true});
 emit('P659_PHASE4A_TERMINAL',{status:'PASS',scenario:'S1',rows:n,profiles:10,limitations:['scratch source and narrow read model','fixed 4 readers and batch 250','sequential tenant writer','single controlled global writer','no production schema integration or all-writer proof','fail-closed reads during refresh, no availability guarantee','S2/S3 and concurrency tuning deferred','no product API or complete listing contract measured']});
 emit('P659_PHASE4B_TERMINAL',{status:'PASS',scenario:'S1',rows:n,profiles:10,limitations:['full rebuild of tenant snapshots on both generations, not delta Parquet','local ephemeral filesystem only','no real authentication or cross-process publication proof','single controlled writer','no cloud object store or HTTP API','previous generation retained but not served as current while Nile dirty','synthetic narrow projection only']});
 }finally{fsB.rmSync(rootB,{recursive:true,force:true})}

 }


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
 const tenant=async(i,fn)=>{
   const c=await pgTenant.connect();
   try{
     await c.query('BEGIN');
     await c.query("SELECT set_config('p659.tenant_id',$1,true)",[users[i].profile_id]);
     const result=await fn(c);
     await c.query('COMMIT');return result;
   }catch(e){await c.query('ROLLBACK');throw e}finally{c.release()}
 };
 await pgAdmin.query('CREATE TABLE p659_c_source(job_id uuid PRIMARY KEY,input jsonb NOT NULL)');
 await pgAdmin.query('CREATE TABLE p659_c_journal(generation integer NOT NULL,job_id uuid NOT NULL,op text NOT NULL,PRIMARY KEY(generation,job_id))');
 await pgAdmin.query('CREATE TABLE p659_c_generation(singleton boolean PRIMARY KEY,generation integer NOT NULL,ready boolean NOT NULL)');
 await pgAdmin.query('CREATE TABLE p659_c_projection(tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,job_id uuid NOT NULL,score integer,eligible boolean NOT NULL,family text NOT NULL,result_hash text NOT NULL,PRIMARY KEY(tenant_id,job_id))');
 await pgAdmin.query('CREATE TABLE p659_c_checkpoint(tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,generation integer NOT NULL,preference_key text NOT NULL,PRIMARY KEY(tenant_id))');
 await pgAdmin.query('CREATE INDEX p659_c_page_idx ON p659_c_projection(tenant_id,family,score DESC,job_id)');
 // Native RLS on the two tenant relations; owner is separate from application role.
 for(const table of ['p659_c_projection','p659_c_checkpoint']){
   await pgAdmin.query('ALTER TABLE '+table+' ENABLE ROW LEVEL SECURITY');
   await pgAdmin.query('CREATE POLICY tenant_scope ON '+table+" USING (tenant_id::text=current_setting('p659.tenant_id',true)) WITH CHECK (tenant_id::text=current_setting('p659.tenant_id',true))");
   await pgAdmin.query('GRANT SELECT,INSERT,UPDATE,DELETE ON '+table+' TO p659_app');
 }
 await pgAdmin.query('GRANT SELECT ON p659_c_generation TO p659_app');
 const batch=250;
 async function sourceWrite(c,rows){
   for(let j=0;j<rows.length;j+=batch){
     const args=[],v=rows.slice(j,j+batch).map(row=>{args.push(row.job_id,JSON.stringify(row));return '($'+(args.length-1)+',$'+args.length+'::jsonb)'});
     assert.equal((await c.query('INSERT INTO p659_c_source VALUES '+v.join(','),args)).rowCount,v.length);
   }
 }
 const seedA=await measure(async()=>{await sourceWrite(pgAdmin,corpus.value);await pgAdmin.query('INSERT INTO p659_c_generation VALUES(true,1,false)')});
 function project(row,p){const v=evaluateSharedJob(row,p,nomen,anchor);return {job_id:row.job_id,score:v.score,eligible:v.eligible,family:row.role_family,result_hash:hashValue(v)}}
 const allIds=corpus.value.map(r=>r.job_id);
 async function readRows(ids,cap){
   const parts=[];let pos=0;const batches=[];
   for(let j=0;j<ids.length;j+=batch)batches.push(ids.slice(j,j+batch));
   await Promise.all(Array.from({length:cap},async()=>{while(pos<batches.length){
     const i=pos++;parts[i]=(await pgAdminRead.query('SELECT job_id,input FROM p659_c_source WHERE job_id=ANY($1::uuid[]) ORDER BY job_id',[batches[i]])).rows.map(r=>restore(r.input));
   }}));return parts.flat().sort((a,b)=>a.job_id.localeCompare(b.job_id));
 }
 async function refresh(gen,ids,cap,{failTenant=-1}={}){
   const start=performance.now();
   const rd=await measure(()=>readRows(ids,cap));
   const present=new Set(rd.value.map(r=>r.job_id)); const deleted=ids.filter(id=>!present.has(id));
   const calc=await measure(()=>{const cache=new Map();return prefs.map((p,i)=>{if(!cache.has(keys[i]))cache.set(keys[i],rd.value.map(row=>project(row,p)));return cache.get(keys[i])})});
   const wr=await measure(async()=>{
     for(let i=0;i<users.length;i++){
       await tenant(i,async c=>{
         const checkpoint=(await c.query('SELECT generation,preference_key FROM p659_c_checkpoint WHERE tenant_id=$1',[users[i].profile_id])).rows[0];
         if(checkpoint?.generation===gen){assert.equal(checkpoint.preference_key,keys[i]);return;}
         assert.ok(gen===1?!checkpoint:checkpoint?.generation===gen-1,'checkpoint order');
         if(gen>1)await c.query('DELETE FROM p659_c_projection WHERE tenant_id=$1 AND job_id=ANY($2::uuid[])',[users[i].profile_id,ids]);
         for(let j=0;j<calc.value[i].length;j+=batch){
           const args=[users[i].profile_id],v=calc.value[i].slice(j,j+batch).map(row=>{args.push(row.job_id,row.score,row.eligible,row.family,row.result_hash);return '($1,'+Array.from({length:5},(_,k)=>'$'+(args.length-4+k)).join(',')+')'});
           assert.equal((await c.query('INSERT INTO p659_c_projection VALUES '+v.join(','),args)).rowCount,v.length);
         }
         if(i===failTenant)throw Error('P659_C_INJECTED_ROLLBACK');
         if(gen>1)await c.query('DELETE FROM p659_c_checkpoint WHERE tenant_id=$1',[users[i].profile_id]);
         await c.query('INSERT INTO p659_c_checkpoint VALUES($1,$2,$3)',[users[i].profile_id,gen,keys[i]]);
       });
     }
   });
   // Verify every tenant checkpoint before opening the globally gated read path.
   for(let i=0;i<users.length;i++)await tenant(i,async c=>{
     const x=(await c.query('SELECT generation,preference_key FROM p659_c_checkpoint WHERE tenant_id=$1',[users[i].profile_id])).rows[0];
     assert.equal(x.generation,gen);assert.equal(x.preference_key,keys[i]);
   });
   assert.equal((await pgAdmin.query('UPDATE p659_c_generation SET ready=true WHERE singleton=true AND generation=$1 AND NOT ready',[gen])).rowCount,1);
   emit('P659_PHASE4C_REFRESH',{generation:gen,ids:ids.length,deleted:deleted.length,readers:cap,unique_profiles:new Set(keys).size,read_ms:round(rd.ms),compute_ms:round(calc.ms),write_ms:round(wr.ms),wall_ms:round(performance.now()-start)});
 }
 async function listA(i){
   return tenant(i,async c=>{
     const state=(await c.query('SELECT generation,ready FROM p659_c_generation WHERE singleton=true')).rows[0];
     if(!state.ready)return {ready:false};
     const ck=(await c.query('SELECT generation,preference_key FROM p659_c_checkpoint WHERE tenant_id=$1',[users[i].profile_id])).rows[0];
     if(ck?.generation!==state.generation||ck.preference_key!==keys[i])return {ready:false};
     const params=[users[i].profile_id,families[0]];
     const totals=(await c.query('SELECT count(*)::int AS n,count(*) FILTER(WHERE eligible)::int AS eligible FROM p659_c_projection WHERE tenant_id=$1 AND family=$2',params)).rows[0];
     const page=(await c.query('SELECT job_id,score,eligible,family,result_hash FROM p659_c_projection WHERE tenant_id=$1 AND family=$2 ORDER BY score DESC NULLS LAST,job_id LIMIT 20',params)).rows;
     const after=(await c.query('SELECT generation,ready FROM p659_c_generation WHERE singleton=true')).rows[0];
     if(!after.ready||after.generation!==state.generation)return {ready:false};
     return {ready:true,totals,page};
   });
 }
 async function verifyA(gen){
   const full=(await pgAdmin.query('SELECT input FROM p659_c_source ORDER BY job_id')).rows.map(r=>restore(r.input));
   const cache=new Map(),refs=[];
   for(let i=0;i<users.length;i++){
     if(!cache.has(keys[i]))cache.set(keys[i],full.map(row=>project(row,prefs[i])));
     const expected=cache.get(keys[i]);
     const actual=await tenant(i,async c=>(await c.query('SELECT job_id,score,eligible,family,result_hash FROM p659_c_projection WHERE tenant_id=$1 ORDER BY job_id',[users[i].profile_id])).rows);
     assert.deepEqual(actual,expected,'all persisted row hashes and projection fields');
     const filtered=expected.filter(r=>r.family===families[0]);
     const page=[...filtered].sort((a,b)=>(b.score??-1)-(a.score??-1)||a.job_id.localeCompare(b.job_id)).slice(0,20);
     refs.push({ready:true,totals:{n:filtered.length,eligible:filtered.filter(r=>r.eligible).length},page});
   }
   const samples=[];
   for(let rep=0;rep<3;rep++)await Promise.all(users.map(async(_,i)=>{
     const x=await measure(()=>listA(i));assert.deepEqual(x.value,refs[i]);samples.push(x.ms);
   }));
   emit('P659_PHASE4C_SERVE',{generation:gen,rows:full.length,profiles:users.length,concurrency:10,latency:stats(samples),parity:true});
 }

 emit('P659_PHASE4C_SEED',{rows:n,ms:round(seedA.ms)});
 await refresh(1,allIds,4);await verifyA(1);
 // Deliberate cross-tenant read/write under non-owner app role.
 await tenant(0,async c=>{
   assert.equal((await c.query('SELECT count(*)::int AS n FROM p659_c_projection')).rows[0].n,n);
   assert.equal((await c.query('SELECT count(*)::int AS n FROM p659_c_projection WHERE tenant_id=$1',[users[1].profile_id])).rows[0].n,0);
   assert.equal((await c.query('SELECT count(*)::int AS n FROM p659_c_checkpoint WHERE tenant_id=$1',[users[1].profile_id])).rows[0].n,0);
 });
 await assert.rejects(()=>tenant(0,c=>c.query('INSERT INTO p659_c_projection VALUES($1,$2,0,false,$3,$4)',[users[1].profile_id,'65900000-1111-4111-8111-999999999997',families[0],'forbidden'])),e=>e.code==='42501');
 const noContext=await pgTenant.query('SELECT count(*)::int AS n FROM p659_c_projection');
 assert.equal(noContext.rows[0].n,0);
 emit('P659_PHASE4C_RLS',{status:'PASS',cross_tenant_read_denied:true,cross_tenant_insert_denied:true,missing_context_denied:true,scope:'trusted application session context, not independent identity authentication'});

 // One controlled atomic writer: update 100 payloads without version bump,
 // delete one and insert one. Journal and dirty marker commit together.
 const edits=corpus.value.slice(0,100).map((r,i)=>({...r,posting_payload:{...r.posting_payload,description:'phase4a edit '+i}}));
 const removed=corpus.value[100].job_id;
 const inserted={...corpus.value[101],job_id:'65900000-1111-4111-8111-999999999998'};
 const changes=[...edits.map(r=>[r.job_id,'UPDATE']),[removed,'DELETE'],[inserted.job_id,'INSERT']];
 const mutation=await measure(async()=>{
   const c=await pgAdmin.connect();try{
     await c.query('BEGIN');
     for(const row of edits)assert.equal((await c.query('UPDATE p659_c_source SET input=$2::jsonb WHERE job_id=$1',[row.job_id,JSON.stringify(row)])).rowCount,1);
     assert.equal((await c.query('DELETE FROM p659_c_source WHERE job_id=$1',[removed])).rowCount,1);
     await sourceWrite(c,[inserted]);
     const args=[],tuples=changes.map(([id,op])=>{args.push(id,op);return '(2,$'+(args.length-1)+',$'+args.length+')'});
     assert.equal((await c.query('INSERT INTO p659_c_journal VALUES '+tuples.join(','),args)).rowCount,changes.length);
     assert.equal((await c.query('UPDATE p659_c_generation SET generation=2,ready=false WHERE singleton=true AND generation=1 AND ready')).rowCount,1);
     await c.query('COMMIT');
   }catch(e){await c.query('ROLLBACK');throw e}finally{c.release()}
 });
 const jr=await measure(async()=> (await pgAdmin.query('SELECT job_id,op FROM p659_c_journal WHERE generation=2 ORDER BY job_id')).rows);
 assert.deepEqual(jr.value.map(r=>[r.job_id,r.op]),changes.sort((a,b)=>a[0].localeCompare(b[0])));
 const changedIds=jr.value.map(r=>r.job_id);
 const independent=(await pgAdmin.query('SELECT job_id,input FROM p659_c_source ORDER BY job_id')).rows;
 const nextHashes=new Map(independent.map(r=>[r.job_id,hashValue(restore(r.input))]));
 const detected=[...new Set([...originalHashes.value.keys(),...nextHashes.keys()])].filter(id=>originalHashes.value.get(id)!==nextHashes.get(id)).sort();
 assert.deepEqual(changedIds,detected,'journal independent full hash parity');
 assert.deepEqual(await listA(0),{ready:false});
 emit('P659_PHASE4C_JOURNAL',{changes:changedIds.length,mutation_ms:round(mutation.ms),lookup_ms:round(jr.ms),parity:true});
 // Interrupt after three committed tenants. Fourth tenant rolls back.
 await assert.rejects(()=>refresh(2,changedIds,4,{failTenant:3}),/P659_C_INJECTED_ROLLBACK/);
 assert.deepEqual(await listA(0),{ready:false});
 await tenant(3,async c=>{
   assert.equal((await c.query('SELECT generation FROM p659_c_checkpoint WHERE tenant_id=$1',[users[3].profile_id])).rows[0].generation,1);
   assert.equal((await c.query('SELECT count(*)::int AS n FROM p659_c_projection WHERE tenant_id=$1',[users[3].profile_id])).rows[0].n,n);
 });
 const resume=await measure(()=>refresh(2,changedIds,4));
 await verifyA(2);
 emit('P659_PHASE4C_RECOVERY',{status:'PASS',resume_ms:round(resume.ms),rollback_checkpoint:true,dirty_guard:true,parity:true});
 emit('P659_PHASE4C_TERMINAL',{status:'PASS',scenario:'S1',rows:n,profiles:10,limitations:['scratch source and narrow read model','fixed 4 readers and batch 250','sequential tenant writer','single controlled global writer','no product schema migration or all-writer proof','fail-closed reads during refresh, no availability guarantee','S2/S3 and concurrency tuning deferred','no product API or complete listing contract measured']});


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
 const scaleDeadline=performance.now()+45*60*1000;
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
   for(const provider of scaleProviders)scaleResults.push(await scaleScenario(provider,N,U,scenario));
 }
 assert.equal(scaleResults.length,4);
 emit('P659_PHASE4D_TERMINAL',{status:'PASS',results:scaleResults,limitations:['synthetic narrow projection; five distinct preference keys reused','fixed batch 500, four readers and writers, 2000-row chunks; not exhaustive tuning','full refresh commits chunks under dirty guard; full refresh restart not implemented','delta checkpoint recovery only','50 request burst over 10-connection pool; no managed cloud or HTTP','Nile/PG container resources not normalized','45 minute scalability deadline; no performance SLO assertion']});

 }finally{
   await Promise.all([pgTenant,pgAdminRead,pgAdmin].filter(Boolean).map(p=>p.end()));
   if(container)docker(['rm','-f',container]);
 }
 }

 // All SQL substitutions are exact/fail-closed. No product queries are edited.
 const e=await import('../src/evaluation-basis.js');
 const exact=(s,a,b)=>{assert.equal(s.split(a).length,2,'SQL anchor '+a.slice(0,120));return s.replace(a,()=>b)};
 const omit=['payload','posting_payload','pros','risks','exclusion_reason','fit_matrix'];
 const narrowFields=e.EVALUATION_ROW_FIELDS_SQL.replace(',j.payload,',',').replace(',\n sp.payload AS posting_payload','');
 assert.ok(!narrowFields.includes('j.payload')&&!narrowFields.includes('sp.payload'));
 const sharedColumns='job_id,title,company,location,country_codes,work_mode,role_family,role_subfamily,seniority,contract_type,remote_scope,job_version,classification_status,classification_confidence,classification_version,lifecycle_status,last_seen_at,posting_id,source_name,canonical_url,posted_at,posting_last_seen_at,repost_of_posting_id,effective_posted_at';
 const sharedDDL='job_id uuid NOT NULL,title text,company text,location text,country_codes text[],work_mode text,role_family text,role_subfamily text[],seniority text,contract_type text,remote_scope text,job_version integer,classification_status text,classification_confidence numeric,classification_version text,lifecycle_status text,last_seen_at timestamptz,posting_id uuid,source_name text,canonical_url text,posted_at timestamptz,posting_last_seen_at timestamptz,repost_of_posting_id uuid,effective_posted_at timestamptz';
 const tenantCols='input_digest,archived_at,review_required_at,score,eligibility_state,eligibility_reason_code,eligible,sort_title,display_country,display_work_mode,display_contract_type,b2b,publication_at,publication_precision,retrieve_at,is_repost,is_remote,evaluated_at,current_evaluation';
 const tenantDDL='input_digest text,archived_at timestamptz,review_required_at text,score integer,eligibility_state text,eligibility_reason_code text,eligible boolean,sort_title text,display_country text,display_work_mode text,display_contract_type text,b2b boolean,publication_at timestamptz,publication_precision text,retrieve_at timestamptz,is_repost boolean,is_remote boolean,evaluated_at timestamptz,current_evaluation boolean NOT NULL';
 const cols=sharedColumns+','+tenantCols;
 const normalize=row=>({...row,page:row.page.map(j=>Object.fromEntries(Object.entries(j).filter(([k])=>!omit.includes(k))))});
 const q0=(i,spec)=>r.buildGlobalListingQuery(users[i].profile_id,bases[i],spec,anchor);
 const specFor=(size,fc,extras={})=>({...r.normalizeGlobalQuery({sort:'fit',dir:'desc',limit:size,role_family:families.slice(0,fc),...extras})});
 const tx=(i,fn)=>g.withTenantTransaction(users[i],fn,{env,db:guardedListingDb});
 async function run(i,q){
   const t=performance.now();let sql_ms;
   const value=await tx(i,async t=>{
     await t.query("SET LOCAL statement_timeout='120000ms'");
     const start=performance.now(),row=(await t.query(q.sql,q.params)).rows[0];sql_ms=performance.now()-start;return row;
   });
   return {value,sql_ms,service_ms:performance.now()-t};
 }
 function narrow(q){
   let sql=exact(q.sql,e.EVALUATION_FIELDS_SQL,narrowFields+',publication.effective_posted_at,\n '+e.INPUT_DIGEST_SQL+' AS input_digest');
   sql=exact(sql,'eval.pros,eval.risks,eval.exclusion_reason,eval.fit_matrix,eval.sort_title,','eval.sort_title,');
   sql=exact(sql,'classification_version,lifecycle_status,payload,last_seen_at,posting_id,source_name,','classification_version,lifecycle_status,last_seen_at,posting_id,source_name,');
   sql=exact(sql,'canonical_url,posted_at,posting_last_seen_at,repost_of_posting_id,posting_payload,','canonical_url,posted_at,posting_last_seen_at,repost_of_posting_id,');
   sql=exact(sql,'eligibility_reason_code,eligible,pros,risks,exclusion_reason,fit_matrix,sort_title,','eligibility_reason_code,eligible,sort_title,');
   // The evaluation CTE still carries fit_matrix only to test non-null validity.
   return {...q,sql};
 }
 const tailExpr=exact(e.INPUT_DIGEST_SQL,'$4::text,','').replace(/^encode\(sha256\(convert_to\(/,'').replace(/::text,'UTF8'\)\),'hex'\)$/,'::text');
 assert.ok(tailExpr.startsWith('jsonb_build_array(')&&tailExpr.endsWith(')::text'),'digest ingredient extraction');
 // Frozen-anchor prototype only: pre-serialize original shared digest ingredients,
 // preserving the exact JSONB canonical text encoding and original SHA256.
 // This duplicates serialized payload bytes temporarily in the disposable DB;
 // measure that overhead, do not recommend it as the final persistent layout.
 const prepShared=await measure(async()=>{
   await admin.query("CREATE TABLE p659_db_shared ("+sharedDDL+",digest_tail text NOT NULL,PRIMARY KEY(job_id))");
   await admin.query("CREATE TABLE p659_db_generation (singleton boolean PRIMARY KEY,generation integer NOT NULL,dirty boolean NOT NULL)");
   const sql="INSERT INTO p659_db_shared ("+sharedColumns+",digest_tail) SELECT "+narrowFields+",publication.effective_posted_at,substring(("+tailExpr+") FROM 2) "+e.EVALUATION_SOURCE_SQL.replaceAll('$2','$1')+" WHERE "+e.EVALUATION_VISIBLE_SQL.replaceAll('$2','$1');
   await admin.query(sql,[anchor]);
   await admin.query("INSERT INTO p659_db_generation VALUES(true,1,false)");
   const v=(await admin.query("SELECT count(*)::int AS n,sum(octet_length(digest_tail))::bigint AS bytes FROM p659_db_shared")).rows[0];
   assert.equal(v.n,n);return v;
 });
 emit('P659_DB_SHARED_BUILD',{ms:round(prepShared.ms),...prepShared.value,scope:'frozen anchor / exact serialized digest tail, temporary duplication'});
 const sharedDigest="encode(sha256(convert_to(left(jsonb_build_array($4::text)::text,-1)||', '||j.digest_tail,'UTF8')),'hex')";
 // Removing the original source CTE can remove the anchor's first typed use.
 // Explicit casts preserve the product's timestamp arithmetic in prototypes.
 function typedAnchor(q){
   const sql=q.sql.replace(/\$2\s*-\s*(?=interval\b|\()/g,'$2::timestamptz - ').replace(/(publication_at\s*<=\s*)\$2(?![\d:])/g,(_match,prefix)=>prefix+'$2::timestamptz');
   assert.ok(!/\$2\s*-\s*(?:interval\b|\()/.test(sql),'untyped temporal anchor');
   return {...q,sql};
 }
 function b2(q){
   let b=typedAnchor(narrow(q));
   const fields=sharedColumns.split(',').map(k=>'j.'+k).join(',');
   b.sql=exact(b.sql,narrowFields+',publication.effective_posted_at,\n '+e.INPUT_DIGEST_SQL+' AS input_digest',fields+','+sharedDigest+' AS input_digest');
   b.sql=exact(b.sql,e.EVALUATION_SOURCE_SQL,'FROM p659_db_shared j');
   b.sql=exact(b.sql,e.EVALUATION_VISIBLE_SQL,'true');
   return b;
 }
 // Capture B2 population after exact validity has been computed. Tenant-local
 // projection and generation marker are ordinary tables, not materialized views.
 await admin.query("CREATE TABLE p659_db_profile (tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,search_profile_id uuid NOT NULL,"+sharedDDL+","+tenantDDL+",PRIMARY KEY(tenant_id,search_profile_id,job_id))");
 await admin.query("CREATE TABLE p659_db_profile_state (tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,search_profile_id uuid NOT NULL,generation integer NOT NULL,preference_digest text NOT NULL,algorithm text NOT NULL,profile_version integer NOT NULL,anchor timestamptz NOT NULL,PRIMARY KEY(tenant_id,search_profile_id))");
 // Use only parameters 1..8 of the original prefix. $2 was intentionally
 // removed from B2 source but retained via a typed fixed-anchor guard.
 function populationPrefix(q){
   const marker='  ), summary AS (';
   assert.equal(q.sql.split(marker).length,2);
   return q.sql.split(marker)[0]+'  )';
 }
 for(let i=0;i<users.length;i++){
   const q=b2(q0(i,specFor(20,1)));
   const t=await measure(()=>tx(i,async c=>{
     await c.query("SET LOCAL statement_timeout='120000ms'");
     // Nile rejects the tenant-routing shape of INSERT ... SELECT (0A000).
     // Keep the original population read, then use the product's proven
     // parameterized VALUES pattern, with a bare tenant parameter per tuple.
     const read=await measure(()=>c.query(populationPrefix(q)+" SELECT "+cols+" FROM population WHERE $2::timestamptz IS NOT NULL",q.params.slice(0,8)));
     const rows=read.value.rows,fields=cols.split(',');
     assert.equal(rows.length,n,'projection population cardinality');
     assert.equal(rows.filter(row=>row.current_evaluation===true).length,n,'B2 exact input digest parity before writes');
     const write=await measure(async()=>{
       let inserted=0;
       for(let start=0;start<rows.length;start+=100){
         const args=[users[i].profile_id,bases[i].search_profile_id];
         const tuples=rows.slice(start,start+100).map(row=>{
           const values=fields.map(field=>{
             assert.ok(Object.hasOwn(row,field),'missing projection field '+field);
             args.push(row[field]);return '$'+args.length;
           });
           return '($1,$2,'+values.join(',')+')';
         });
         const result=await c.query("INSERT INTO p659_db_profile (tenant_id,search_profile_id,"+cols+") VALUES "+tuples.join(','),args);
         assert.equal(result.rowCount,tuples.length,'projection batch cardinality');
         inserted+=result.rowCount;
       }
       assert.equal(inserted,n);
     });
     emit('P659_DB_PROFILE_BUILD_PHASES',{user:i,read_ms:round(read.ms),write_ms:round(write.ms),rows:n,batch_size:100});
     const p=(await c.query("SELECT count(*)::int AS n,count(*) FILTER(WHERE NOT current_evaluation)::int AS pending FROM p659_db_profile WHERE tenant_id=$1 AND search_profile_id=$2",[users[i].profile_id,bases[i].search_profile_id])).rows[0];
     assert.equal(p.n,n);assert.equal(p.pending,0,'B2 exact input digest parity for all corpus rows');
     await c.query("INSERT INTO p659_db_profile_state VALUES($1,$2,1,$3,$4,$5,$6)",[users[i].profile_id,bases[i].search_profile_id,bases[i].preference_digest,q.params[4],bases[i].profile_version,anchor]);return p;
   }));
   emit('P659_DB_PROFILE_BUILD',{user:i,ms:round(t.ms),...t.value});
 }
 const ix=await measure(async()=>{
   // Test one explicit access path at a time; this pilot starts with two
   // useful sort variants. Index use itself remains unproven without EXPLAIN.
   await admin.query("CREATE INDEX p659_db_fit_idx ON p659_db_profile(tenant_id,search_profile_id,role_family,score DESC NULLS LAST,job_id ASC)");
   await admin.query("CREATE INDEX p659_db_publication_idx ON p659_db_profile(tenant_id,search_profile_id,role_family,publication_at DESC NULLS LAST,job_id ASC)");
 });
 emit('P659_DB_INDEX_BUILD',{ms:round(ix.ms),indexes:2,physical_index_use:'UNVERIFIED'});
 function b3(q){
   let b=typedAnchor(narrow(q));
   // Remove tenant_evaluation and full population computation; preserve the
   // real live basis guard, extending it with the synthetic generation gate.
   const start=b.sql.indexOf('basis_guard AS (');
   assert.ok(start>0);
   b.sql='WITH '+b.sql.slice(start);
   b.sql=exact(b.sql,'AND COALESCE(policy.policy,\'{}\'::jsonb)=$8::jsonb','AND COALESCE(policy.policy,\'{}\'::jsonb)=$8::jsonb AND EXISTS (SELECT 1 FROM p659_db_profile_state ps JOIN p659_db_generation cg ON cg.singleton=true AND cg.generation=ps.generation AND NOT cg.dirty WHERE ps.tenant_id=$1 AND ps.search_profile_id=$3 AND ps.preference_digest=$4::text AND ps.algorithm=$5::text AND ps.profile_version=$6 AND ps.anchor=$2::timestamptz)');
   const a=b.sql.indexOf('  ), input_population AS MATERIALIZED (');
   const z=b.sql.indexOf('  ), summary AS (',a);
   assert.ok(a>0&&z>a);
   b.sql=b.sql.slice(0,a)+'  ), population AS (SELECT '+cols+' FROM p659_db_profile WHERE tenant_id=$1 AND search_profile_id=$3 AND EXISTS(SELECT 1 FROM basis_guard)\n'+b.sql.slice(z);
   return b;
 }
 // B4 is a fixed-snapshot cache-hit simulation. Full baseline results are
 // measured first, then exact summary/totals bound as parameters. It is not
 // a production cache implementation or stale-read acceptance.
 function b4(q,ref){
   const b=b3(q),params=[...b.params];
   const add=v=>{params.push(v);return '$'+params.length};
   const pending=add(ref.pending),wm=add(ref.watermark),t=ref.totals;
   const a=b.sql.indexOf('  ), summary AS ('),z=b.sql.indexOf('  ), matched AS (',a);
   assert.ok(a>0&&z>a);
   b.sql=b.sql.slice(0,a)+'  ), summary AS (SELECT '+pending+'::integer AS pending,'+wm+'::text AS watermark WHERE EXISTS(SELECT 1 FROM basis_guard)\n'+b.sql.slice(z);
   const j=b.sql.indexOf('  ), totals AS ('),k=b.sql.indexOf('  ), page AS (',j);
   assert.ok(j>0&&k>j);
   const values=['all_count','high','b2b','remote','repost','new24h'].map(key=>add(t[key])+'::integer AS '+key).join(',');
   b.sql=b.sql.slice(0,j)+'  ), totals AS (SELECT '+values+' WHERE $9::numeric IS NOT NULL\n'+b.sql.slice(k);
   return {...b,params};
 }
 const variants=['B0','B1','B2','B3','B4'];
 const refs=new Map();
 const key=(i,size,fc)=>i+'/'+size+'/'+fc;
 function build(v,i,spec,ref){
   const q=q0(i,spec);
   return v==='B0'?q:v==='B1'?narrow(q):v==='B2'?b2(q):v==='B3'?b3(q):b4(q,ref);
 }
 function check(row,expected,v){
   assert.ok(row?.basis_ok,'basis guard');
   assert.equal(Number(row.pending),0);
   assert.deepEqual(v==='B0'?normalize(row):row,expected,'narrow exact row/order/summary/totals/watermark parity '+v);
 }
 // Initial oracle for all ten tenants, two representative page/filter cells.
 // B0 setup cost and exact raw result shape are observed, not part of timings.
 for(const [size,fc] of [[20,1],[40,2]])for(let i=0;i<users.length;i++){
   const q=q0(i,specFor(size,fc)),x=await run(i,q);
   assert.equal(x.value.basis_ok,true);assert.equal(Number(x.value.pending),0);
   assert.equal(Number(x.value.totals.all_count),fc===1?4000:7500);assert.equal(x.value.page.length,size+1);
   refs.set(key(i,size,fc),normalize(x.value));
   emit('P659_DB_ORACLE',{user:i,size,families:fc,sql_ms:round(x.sql_ms)});
 }
 // Full six-sort/two-direction correctness for one tenant; keyset parity
 // on first and second page; not an exhaustive correctness or mutation suite.
 for(const sort of ['fit','title','country','work_mode','publication','retrieve'])for(const dir of ['asc','desc']){
   const spec=specFor(20,2,{sort,dir});
   const x=(await run(0,build('B0',0,spec))).value,ref=normalize(x);
   for(const v of variants.slice(1)){
     emit('P659_DB_PARITY_START',{variant:v,sort,dir,page:'first'});
     check((await run(0,build(v,0,spec,ref))).value,ref,v);
   }
   const last=x.page[19];
   const cursor={v:3,sort,dir,job_id:last.job_id,filter_hash:spec.filter_hash,profile_eval_digest:bases[0].preference_digest,watermark:x.watermark,order_status:'GLOBAL',as_of:anchor.toISOString(),null_flag:last.cursor_value===null,value:last.cursor_value};
   const next={...spec,cursor};
   const y=(await run(0,build('B0',0,next))).value,refNext=normalize(y);
   for(const v of variants.slice(1)){
     emit('P659_DB_PARITY_START',{variant:v,sort,dir,page:'next'});
     check((await run(0,build(v,0,next,refNext))).value,refNext,v);
   }
   emit('P659_DB_SORT_PARITY',{sort,dir,first:true,next:true,variants:5});
 }
 // Paired screening, not the full approved volumetric ladder:
 // 20/one family and 40/two families; cap5 and cap10 burst, 3 waves each;
 // cap1 single user 3 interleaved samples per cell, P95 withheld for n3.
 const rotate=(a,k)=>a.slice(k%a.length).concat(a.slice(0,k%a.length));
 const groups=new Map();let failures=0;
 async function wave(v,size,fc,cap,rep){
   const order=cap===1?[rep%users.length]:rotate([...users.keys()],rep*3);
   let pos=0;const t=performance.now(),samples=[];
   async function worker(){while(pos<order.length){
     const i=order[pos++],start=performance.now(),ref=refs.get(key(i,size,fc));let row;
     try{
       const x=await run(i,build(v,i,specFor(size,fc),ref));check(x.value,ref,v);
       row={status:'PASS',queue_ms:round(start-t),service_ms:round(x.service_ms),sql_ms:round(x.sql_ms),e2e_ms:round(performance.now()-t),bytes:Buffer.byteLength(JSON.stringify(x.value))};
     }catch(error){failures++;row={status:'FAIL',reason:String(error.message).slice(0,300),sqlstate:error.code??null,e2e_ms:round(performance.now()-t)}}
     samples.push(row);emit('P659_DB_SAMPLE',{variant:v,size,families:fc,cap,rep,user:i,...row});
   }}
   await Promise.all(Array.from({length:Math.min(cap,order.length)},()=>worker()));
   const elapsed=performance.now()-t,k=[v,size,fc,cap].join('/');
   if(!groups.has(k))groups.set(k,[]);
   groups.get(k).push({samples,elapsed});
 }
 for(const [size,fc] of [[20,1],[40,2]])for(const cap of [1,5,10])for(let rep=0;rep<3;rep++){
   for(const v of rotate(variants,(rep+cap+fc)%variants.length))await wave(v,size,fc,cap,rep);
 }
 for(const [key,waves] of groups){
   const [variant,size,fc,cap]=key.split('/'),all=waves.flatMap(w=>w.samples),ok=all.filter(x=>x.status==='PASS'),elapsed=waves.reduce((a,w)=>a+w.elapsed,0);
   emit('P659_DB_SUMMARY',{variant,size:Number(size),families:Number(fc),cap:Number(cap),attempted:all.length,success:ok.length,failed:all.length-ok.length,sql:stats(ok.map(x=>x.sql_ms)),service:stats(ok.map(x=>x.service_ms)),queue:stats(ok.map(x=>x.queue_ms)),e2e:stats(ok.map(x=>x.e2e_ms)),bytes:stats(ok.map(x=>x.bytes)),goodput:round(ok.length/(elapsed/1000)),eligible:ok.length===all.length});
 }
 // Simulate a real shared source mutation + atomic dirty mark in the same
 // global transaction; no tenant DML. Prove V2 observes pending and B3's
 // synthetic guard refuses to present a current generation.
 const c=await admin.connect();try{
   await c.query('BEGIN');
   await c.query("UPDATE source_postings SET payload=jsonb_set(payload,'{description}','\"changed\"'::jsonb) WHERE job_id=(SELECT job_id FROM p659_db_shared ORDER BY job_id LIMIT 1)");
   await c.query("UPDATE p659_db_generation SET dirty=true,generation=2 WHERE singleton=true");
   await c.query('COMMIT');
 }catch(e){await c.query('ROLLBACK');throw e}finally{c.release()}
 const dirty=(await run(0,build('B0',0,specFor(20,1)))).value;
 assert.ok(Number(dirty.pending)>0,'oracle detects changed posting');
 const stale=(await run(0,build('B3',0,specFor(20,1)))).value;
 assert.equal(stale.basis_ok,false);assert.equal(stale.page.length,0);
 emit('P659_DB_DIRTY_GUARD',{status:'PASS',oracle_pending:dirty.pending,fast_basis_ok:stale.basis_ok,scope:'one explicit dirty-mark writer only; not all-writer proof'});
 emit('P659_DB_TERMINAL',{status:failures?'COMPLETED_WITH_FAILURES':'PASS',failures,cells:groups.size,expected_cells:30,limitations:['10k screening only','20/40 and 1/2 paired cases only','B1-B4 reduced wire fields; exact narrow parity','B2 serialized tail temporary storage; fixed anchor','B3/B4 frozen current projection/cache-hit upper bounds','no full incremental refresh, provisional parity, all-writer proof, managed SLO or actual index plan']});
 if(failures||groups.size!==30)process.exitCode=1;
}finally{await Promise.all([db.end(),admin.end(),listingDb.end()])}
