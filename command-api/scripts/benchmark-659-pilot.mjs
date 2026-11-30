// #659 isolated V2 pilot only. Never run against managed Nile.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {performance} from 'node:perf_hooks';
import {gzipSync} from 'node:zlib';
import {execFileSync} from 'node:child_process';
import {admitNileCi,attestNativeDatabase} from './nile-ci-local-admission.mjs';
assert.equal(process.env.JSCC_659_PILOT,'1');
admitNileCi();
const [{default:pg},r,g,e]=await Promise.all([
 import('pg'),import('../src/multiuser-repository.js'),import('../src/db/tenant-gateway.js'),import('../src/evaluation-basis.js')
]);
const db=new pg.Pool({connectionString:process.env.NILE_TEST_DATABASE_URL,max:10,connectionTimeoutMillis:10000,query_timeout:60000});
const admin=new pg.Pool({connectionString:process.env.NILE_TEST_DATABASE_URL,max:1,query_timeout:60000});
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
const stats=a=>({n:a.length,min_ms:round(Math.min(...a)),p50_ms:round(quant(a,.5)),p95_ms:a.length>=30?round(quant(a,.95)):null,max_ms:round(Math.max(...a))});
const measure=async f=>{const t=performance.now();const value=await f();return {ms:performance.now()-t,value}};
const replaceOnce=(s,a,b)=>{assert.equal(s.split(a).length,2,'query replacement anchor');return s.replace(a,()=>b)};
const resource=()=>{try{return execFileSync('docker',['stats','--no-stream','--format','{{.CPUPerc}} {{.MemUsage}} {{.BlockIO}}',process.env.W025_NILE_CONTAINER_ID],{encoding:'utf8',timeout:10000}).trim()}catch{return null}};
let users=[],bases=[];
try{
 await attestNativeDatabase(admin);
 const before=await admin.query('SELECT count(*)::int AS n FROM canonical_jobs');
 assert.equal(before.rows[0].n,0,'fresh isolated DB required');
 const sha=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim();
 emit('P659_PILOT_START',{sha,population:n,users:10,families,page_sizes:[20,30,40,50],page50:'SQL_ONLY',first_touch:'NOT_PROVEN_COLD',container:resource()});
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
   let cursor=null,state,calls=0,maxMs=0;const t=performance.now();
   for(;calls<180;calls++){
     const x=await measure(()=>r.advanceProfileEvaluation(users[i],nomen,env,{db,now:anchor,scanCursor:cursor}));
     state=x.value;maxMs=Math.max(maxMs,x.ms);
     assert.ok(state.evaluated<=100,'batch bound');
     if(state.status==='COMPLETE')break;
     if(state.status==='INCOMPLETE')cursor=state.scan_cursor??null;
     else if(state.status==='INVALIDATED')cursor=null;
     else throw Error('advance non-progress '+state.status);
   }
   assert.equal(state?.status,'COMPLETE','FIT preparation not complete');
   emit('P659_F_PRECOMPUTE',{user:i,calls:calls+1,ms:round(performance.now()-t),max_advance_ms:round(maxMs),pending:state.pending??null});
   bases.push(await g.withTenantTransaction(users[i],tx=>r.readEvaluationBasisTx(tx,nomen),{env,db}));
 }
 const specFor=(size,fc)=>({...r.normalizeGlobalQuery({sort:'fit',dir:'desc',limit:Math.min(size,40),role_family:families.slice(0,fc)}),limit:size});
 const queryFor=(i,size,fc)=>r.buildGlobalListingQuery(users[i].profile_id,bases[i],specFor(size,fc),anchor);
 const sqlRun=async(i,q)=>measure(()=>g.withTenantTransaction(users[i],async tx=>(await tx.query(q.sql,q.params)).rows[0],{env,db}));
 function validate(row,size,fc){assert.equal(row.basis_ok,true);assert.equal(Number(row.pending),0);assert.equal(Number(row.totals.all_count),fc===1?4000:7500);assert.equal(row.page.length,size+1);assert.ok(row.page.every(j=>families.slice(0,fc).includes(j.role_family)));assert.match(row.watermark,/^[a-f0-9]{64}$/)}
 // Pilot baseline: 3 sequential observations, then 3 waves of ten distinct tenants.
 for(const size of [20,30,40,50])for(const fc of [1,2]){
   const single=[],concurrent=[],waves=[];
   const first=await sqlRun(0,queryFor(0,size,fc));validate(first.value,size,fc);
   emit('P659_FIRST_TOUCH',{size,families:fc,ms:round(first.ms),cold_verified:false});
   for(let rep=0;rep<3;rep++){const x=await sqlRun(0,queryFor(0,size,fc));validate(x.value,size,fc);single.push(x.ms)}
   for(let rep=0;rep<3;rep++){
     const wave=await measure(()=>Promise.all(users.map((_,i)=>sqlRun(i,queryFor(i,size,fc)))));
     waves.push(wave.ms);for(const x of wave.value){validate(x.value,size,fc);concurrent.push(x.ms)}
   }
   emit('P659_V2_BASELINE',{size,families:fc,one:stats(single),ten:stats(concurrent),wave_ms:stats(waves),container:resource()});
 }
 // A/B/C comparative pilot at 20 rows, two complete families. GLOBAL, static corpus.
 // These are simulations of avoided work, not deployable implementations.
 const q=queryFor(0,20,2);
 const ref=(await sqlRun(0,q)).value;validate(ref,20,2);
 const d=replaceOnce(q.sql,e.INPUT_DIGEST_SQL,'eval.input_digest');
 const waterStart=q.sql.indexOf('encode(sha256(convert_to(COALESCE(string_agg(');
 const waterEnd=q.sql.indexOf(' AS watermark',waterStart);
 assert.ok(waterStart>0&&waterEnd>waterStart);
 const w=q.sql.slice(0,waterStart)+"'"+ref.watermark+"'::text"+q.sql.slice(waterEnd);
 const totalsStart=q.sql.indexOf('  ), totals AS (');
 const totalsEnd=q.sql.indexOf('  ), page AS (',totalsStart);
 assert.ok(totalsStart>0&&totalsEnd>totalsStart);
 const tkeys=['all_count','high','b2b','remote','repost','new24h'];
 const totals=q.sql.slice(0,totalsStart)+'  ), totals AS (\n   SELECT '+tkeys.map(k=>Number(ref.totals[k])+'::integer AS '+k).join(',')+'\n'+q.sql.slice(totalsEnd);
 const variants=[['V2',q.sql],['A_DIGEST_HIT',d],['B_WATERMARK_HIT',w],['C_TOTALS_HIT',totals]];
 const results=Object.fromEntries(variants.map(([k])=>[k,[]]));
 for(let rep=0;rep<3;rep++)for(let j=0;j<variants.length;j++){
   const [key,sql]=variants[(j+rep)%variants.length];
   const x=await sqlRun(0,{sql,params:q.params});
   assert.deepEqual(x.value,ref,key+' static GLOBAL parity');
   results[key].push(x.ms);
 }
 for(const [key,a] of Object.entries(results))emit('P659_VARIANT',{key,classification:key==='V2'?'MEASURED':'SIMULATED_UPPER_BOUND',...stats(a)});
 // E & G: exact response reuse / serialization and reduced raw payload bounds.
 const json=JSON.stringify(ref);const short=JSON.stringify({...ref,page:ref.page.map(({payload,posting_payload,...rest})=>rest)});
 const cache=[];const fullGzip=[],shortGzip=[];
 for(let rep=0;rep<30;rep++){
   cache.push((await measure(()=>JSON.parse(json))).ms);
   fullGzip.push((await measure(()=>gzipSync(json))).ms);
   shortGzip.push((await measure(()=>gzipSync(short))).ms);
 }
 emit('P659_E_CACHE',{classification:'SIMULATED_UPPER_BOUND',hit_parse:stats(cache),hit_rate:'NOT_MEASURED',invalidation:'NOT_IMPLEMENTED'});
 emit('P659_G_PAYLOAD',{classification:'SIMULATED_UPPER_BOUND',raw_bytes:Buffer.byteLength(json),reduced_bytes:Buffer.byteLength(short),gzip_bytes:gzipSync(json).length,reduced_gzip_bytes:gzipSync(short).length,full_gzip:stats(fullGzip),reduced_gzip:stats(shortGzip),network:'NOT_MEASURED'});
 // H: distinct independent tenant requests, same query and same pool.
 const seq=[],parallel=[];
 for(let rep=0;rep<3;rep++){
   const s=await measure(async()=>{for(let i=0;i<10;i++)validate((await sqlRun(i,queryFor(i,20,2))).value,20,2)});seq.push(s.ms);
   const p=await measure(()=>Promise.all(users.map((_,i)=>sqlRun(i,queryFor(i,20,2)))));
   p.value.forEach(x=>validate(x.value,20,2));parallel.push(p.ms);
 }
 emit('P659_H_PARALLEL',{sequential:stats(seq),parallel:stats(parallel)});
 // D: native isolated candidate index only. No live DDL. Keep result even if provider rejects.
 try{
   const created=await measure(()=>admin.query("CREATE INDEX p659_pilot_preferred_idx ON source_postings(job_id,(CASE lifecycle_status WHEN 'ACTIVE' THEN 0 WHEN 'UNCONFIRMED' THEN 1 ELSE 2 END),last_seen_at DESC,posting_id ASC)"));
   const a=[];for(let i=0;i<3;i++){const x=await sqlRun(0,q);assert.deepEqual(x.value,ref);a.push(x.ms)}
   emit('P659_D_INDEX',{classification:'MEASURED_ISOLATED',create_ms:round(created.ms),...stats(a),physical_plan:'UNVERIFIED'});
 }catch(error){emit('P659_D_INDEX',{classification:'BLOCKED',sqlstate:error.code??null,reason:String(error.message).slice(0,180)})}
 emit('P659_PILOT=PASS',{population:n,tenants:10,container:resource(),limitations:['pilot not full matrix','first-touch is not verified cold','50 SQL only','GLOBAL only','synthetic payload distribution','no managed SLO claim']});
}finally{await Promise.all([db.end(),admin.end()])}
