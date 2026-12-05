// #659 isolated V2 pilot only. Never run against managed Nile.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {performance} from 'node:perf_hooks';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {admitNileCi,attestNativeDatabase} from './nile-ci-local-admission.mjs';
assert.equal(process.env.JSCC_659_PILOT,'1');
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
 emit('P659_CC_START',{sha,population:n,users:10,families,page_sizes:[20,30,40,50],page50:'SQL_ONLY',limits:[1,2,3,4,5,10],rounds:3,cache_state:'WARM_UNCONTROLLED',container:resource()});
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
 const specFor=(size,fc)=>({...r.normalizeGlobalQuery({sort:'fit',dir:'desc',limit:Math.min(size,40),role_family:families.slice(0,fc)}),limit:size});
 const queryFor=(i,size,fc)=>r.buildGlobalListingQuery(users[i].profile_id,bases[i],specFor(size,fc),anchor);
 // A permit covers the entire tenant transaction, including acquisition
 // and release. Separate the listing SQL duration from transaction overhead.
 async function sqlRun(i,q){
   const t=performance.now();let sqlMs=null;
   const value=await g.withTenantTransaction(users[i],async tx=>{
     await tx.query("SET LOCAL statement_timeout='120000ms'");
     const start=performance.now();
     const row=(await tx.query(q.sql,q.params)).rows[0];
     sqlMs=performance.now()-start;
     return row;
   },{env,db:guardedListingDb});
   return {value,service_ms:performance.now()-t,sql_ms:sqlMs};
 }
 function validate(row,size,fc){
   assert.equal(row.basis_ok,true);
   assert.equal(Number(row.pending),0);
   assert.equal(Number(row.totals.all_count),fc===1?4000:7500);
   assert.equal(row.page.length,size+1);
   assert.ok(row.page.every(j=>families.slice(0,fc).includes(j.role_family)));
   assert.match(row.watermark,/^[a-f0-9]{64}$/);
 }
 const errorInfo=e=>({kind:e?.code==='57014'||/timeout/i.test(String(e?.message))?'TIMEOUT':e?.code==='ERR_ASSERTION'?'PARITY_FAIL':'ERROR',sqlstate:e?.code??null,reason:String(e?.message).slice(0,240)});
 const limits=[1,2,3,4,5,10],sizes=[20,30,40,50],rounds=3;
 const results=new Map(),references=new Map();
 const key=(size,fc,cap)=>size+'/'+fc+'/'+cap;
 const digest=row=>createHash('sha256').update(JSON.stringify(row)).digest('hex');
 const rotate=(a,k)=>a.slice(k%a.length).concat(a.slice(0,k%a.length));
 let errors=0,waveCount=0,allFailedWaves=0,aborted=false;
 async function wave(size,fc,cap,rep){
   const arrival=performance.now(),order=rotate([...users.keys()],(rep*3+size+fc)%10);
   let next=0,active=0,peak=0;const samples=[];
   async function worker(){
     while(next<order.length){
       const i=order[next++],started=performance.now();active++;peak=Math.max(peak,active);
       let sample;
       try{
         const x=await sqlRun(i,queryFor(i,size,fc));validate(x.value,size,fc);
         const k=size+'/'+fc+'/'+i,d=digest(x.value);
         if(references.has(k))assert.equal(d,references.get(k),'cross-cap full result parity');
         else references.set(k,d);
         sample={status:'PASS',queue_ms:round(started-arrival),service_ms:round(x.service_ms),sql_ms:round(x.sql_ms),e2e_ms:round(performance.now()-arrival)};
       }catch(error){
         errors++;sample={status:'FAIL',queue_ms:round(started-arrival),service_ms:round(performance.now()-started),sql_ms:null,e2e_ms:round(performance.now()-arrival),...errorInfo(error)};
       }finally{active--}
       samples.push(sample);
       emit('P659_CC_SAMPLE',{size,families:fc,cap,rep,user:i,...sample});
     }
   }
   await Promise.all(Array.from({length:cap},()=>worker()));
   assert.equal(samples.length,10);assert.ok(peak<=cap);assert.equal(active,0);
   const elapsed=performance.now()-arrival,success=samples.filter(x=>x.status==='PASS').length;
   const r={samples,elapsed_ms:elapsed,success,peak};
   emit('P659_CC_WAVE',{size,families:fc,cap,rep,elapsed_ms:round(elapsed),peak_active:peak,success,failed:10-success,throughput_requests_per_s:round(success/(elapsed/1000)),container:resource()});
   return r;
 }
 // Each case uses the same ten tenants and fixed corpus. Rotate the cap order
 // across repetitions and cells; no concurrent benchmark waves or hidden retries.
 // Full response hash parity is checked per tenant/cell, not across tenants.
 outer:for(let rep=0;rep<rounds;rep++){
   for(const size of rotate(sizes,rep))for(const fc of (rep%2?[2,1]:[1,2])){
     for(const cap of rotate(limits,(rep*2+sizes.indexOf(size)+fc-1)%limits.length)){
       const r=await wave(size,fc,cap,rep),k=key(size,fc,cap);
       if(!results.has(k))results.set(k,[]);
       results.get(k).push(r);waveCount++;
       allFailedWaves=r.success===0?allFailedWaves+1:0;
       // An unavailable provider must not consume the entire five-hour budget.
       if(allFailedWaves>=2){aborted=true;emit('P659_CC_ABORT',{reason:'two consecutive waves with zero successful requests',waveCount});break outer;}
     }
   }
 }
 for(const size of sizes)for(const fc of [1,2])for(const cap of limits){
   const waves=results.get(key(size,fc,cap))??[];
   const all=waves.flatMap(w=>w.samples),ok=all.filter(x=>x.status==='PASS');
   const elapsed=waves.reduce((sum,w)=>sum+w.elapsed_ms,0);
   const metric=k=>stats(ok.map(x=>x[k]));
   emit('P659_CC_SUMMARY',{size,families:fc,cap,waves:waves.length,attempted:all.length,success:ok.length,failed:all.length-ok.length,timeout:all.filter(x=>x.kind==='TIMEOUT').length,error_rate:all.length?round(100*(all.length-ok.length)/all.length):null,queue:metric('queue_ms'),service:metric('service_ms'),sql:metric('sql_ms'),e2e:metric('e2e_ms'),failed_e2e:stats(all.filter(x=>x.status!=='PASS').map(x=>x.e2e_ms)),wave_ms:stats(waves.map(x=>x.elapsed_ms)),throughput_requests_per_s:elapsed?round(ok.length/(elapsed/1000)):null,peak_active:waves.length?Math.max(...waves.map(x=>x.peak)):null,eligible_for_ranking:waves.length===rounds&&ok.length===30,meets_2s_target:waves.length===rounds&&ok.length===30?quant(ok.map(x=>x.e2e_ms),.95)<=2000:null});
 }
 emit('P659_CC_TERMINAL',{status:aborted?'ABORTED_PROVIDER_UNAVAILABLE':errors?'COMPLETED_WITH_FAILURES':'PASS',waves:waveCount,expected_waves:144,errors,population:n,tenants:10,limitations:['GLOBAL only','first touch/cold not controlled','50 SQL only','one fixed V2 corpus; no cache or coalescing','synthetic runner, not managed SLO']});
 if(aborted||errors||waveCount!==144)process.exitCode=1;
}finally{await Promise.all([db.end(),admin.end(),listingDb.end()])}
