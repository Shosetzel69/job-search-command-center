// #659: disposable Nile capability probes. Never run on managed data.
import assert from 'node:assert/strict';
import {performance} from 'node:perf_hooks';
import {admitNileCi,attestNativeDatabase} from './nile-ci-local-admission.mjs';
assert.equal(process.env.JSCC_659_CAPABILITIES,'1');
admitNileCi();
const {default:pg}=await import('pg');
const {establishTenantContext}=await import('../src/db/tenant-gateway.js');
const pool=new pg.Pool({connectionString:process.env.NILE_TEST_DATABASE_URL,max:3,connectionTimeoutMillis:10000,query_timeout:15000});
pool.on('error',e=>console.error(JSON.stringify({event:'P659_CAP_POOL_ERROR',sqlstate:e.code??null,reason:e.message})));
pool.on('connect',client=>client.on('error',e=>console.error(JSON.stringify({event:'P659_CAP_CLIENT_ERROR',sqlstate:e.code??null,reason:e.message}))));
const emit=(event,fields={})=>console.log(JSON.stringify({event,...fields}));
const A='65900000-0000-4000-8000-000000000001',B='65900000-0000-4000-8000-000000000002';
const P='65900000-0000-4000-8000-000000000003';
const g=(sql,args=[])=>pool.query(sql,args);
const results=[];
async function tx(tenant,fn,begin='BEGIN'){
  const c=await pool.connect();let discard=false;
  try{
    await c.query(begin);
    if(tenant)await establishTenantContext(c,tenant);
    const value=await fn(c);
    await c.query('COMMIT');return value;
  }catch(e){try{await c.query('ROLLBACK')}catch{discard=true}throw e}
  finally{c.release(discard)}
}
function classification(e){
  if(e.code==='ERR_ASSERTION')return 'SEMANTIC_FAIL';
  if(e.code==='57014'||/timeout/i.test(e.message))return 'TIMEOUT';
  if(e.code==='0A000'||/not supported|unsupported|not implemented|unhandled|not allowed|cannot.*transaction|cross.tenant|different tenant/i.test(e.message))return 'REJECTED';
  if(['42601','42883','42P01','42501'].includes(e.code))return 'ERROR_OR_UNAVAILABLE';
  return 'ERROR_OR_UNAVAILABLE';
}
async function probe(id,required,fn,dependency=true){
  const t=performance.now();let r;
  if(!dependency)r={id,required,status:'BLOCKED_DEPENDENCY'};
  else try{const detail=await fn();r={id,required,status:'PASS',detail}}
  catch(e){r={id,required,status:classification(e),sqlstate:e.code??null,reason:String(e.message).slice(0,500)}}
  r.ms=Math.round((performance.now()-t)*100)/100;results.push(r);emit('P659_CAP_RESULT',r);return r.status==='PASS';
}
try{
 await attestNativeDatabase(pool);
 emit('P659_CAP_START',{provider:'pinned native Nile testingcontainer',scope:'disposable DB only',population:1000,tenants:2});
 const shared=await probe('C01_SHARED_TABLE_UPSERT',true,async()=>{
   await g("CREATE TABLE p659_cap_catalog (job_id integer PRIMARY KEY, family text NOT NULL, lifecycle_rank integer NOT NULL, published_at timestamptz NOT NULL, payload jsonb NOT NULL, tags text[] NOT NULL)");
   await g("INSERT INTO p659_cap_catalog SELECT i, CASE WHEN i%2=0 THEN 'PM' ELSE 'SM' END, i%3, timestamptz '2026-01-01T00:00:00Z' + i*interval '1 minute', jsonb_build_object('description',repeat('sample',20),'kind','job'),ARRAY['shared',CASE WHEN i%2=0 THEN 'PM' ELSE 'SM' END] FROM generate_series(1,1000) i");
   await g("INSERT INTO p659_cap_catalog VALUES (1,'SM',1,'2026-01-01T00:01:00Z','{\"kind\":\"updated\"}','{shared,SM}') ON CONFLICT(job_id) DO UPDATE SET payload=EXCLUDED.payload");
   assert.equal((await g("SELECT count(*)::int AS n FROM p659_cap_catalog")).rows[0].n,1000);
   assert.equal((await g("SELECT payload->>'kind' AS kind FROM p659_cap_catalog WHERE job_id=1")).rows[0].kind,'updated');
   return {rows:1000,upsert:true};
 });
 const tenants=await probe('C02_TENANT_TABLE_UPSERT',true,async()=>{
   for(const [id,name] of [[A,'cap-A'],[B,'cap-B']])await tx(null,c=>c.query("INSERT INTO tenants(id,name) VALUES($1,$2)",[id,name]));
   await g("CREATE TABLE p659_cap_listing (tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE, search_profile_id uuid NOT NULL, job_id integer NOT NULL, family text NOT NULL, score integer NOT NULL, published_at timestamptz NOT NULL, generation integer NOT NULL, archived boolean NOT NULL DEFAULT false, PRIMARY KEY(tenant_id,search_profile_id,job_id))");
   for(const [id,delta] of [[A,0],[B,1]])await tx(id,async c=>{
     await c.query("INSERT INTO p659_cap_listing SELECT $1::uuid,$2::uuid,i,CASE WHEN i%2=0 THEN 'PM' ELSE 'SM' END,(i+$3::integer)%101,timestamptz '2026-01-01T00:00:00Z'+i*interval '1 minute',1,false FROM generate_series(1,1000) i",[id,P,delta]);
     await c.query("INSERT INTO p659_cap_listing VALUES($1,$2,1,'SM',99,'2026-01-01T00:01:00Z',1,false) ON CONFLICT(tenant_id,search_profile_id,job_id) DO UPDATE SET score=EXCLUDED.score",[id,P]);
     assert.equal((await c.query("SELECT score FROM p659_cap_listing WHERE tenant_id=$1 AND job_id=1",[id])).rows[0].score,99);
   });
   return {tenants:2,rows_per_tenant:1000};
 });
 await probe('C03_TENANT_ISOLATION',true,async()=>{
   for(const [own,other] of [[A,B],[B,A]])await tx(own,async c=>{
     const x=await c.query("SELECT tenant_id::text AS tenant_id,count(*)::int AS n FROM p659_cap_listing GROUP BY tenant_id");
     assert.deepEqual(x.rows,[{tenant_id:own,n:1000}]);
     const y=await c.query("SELECT count(*)::int AS n FROM p659_cap_listing WHERE tenant_id=$1",[other]);
     assert.equal(y.rows[0].n,0);
   });
   return {both_directions:true};
 },tenants);
 await probe('C04_SHARED_TENANT_JOIN',true,async()=>{
   for(const id of [A,B])await tx(id,async c=>{
     const x=await c.query("SELECT count(*)::int AS n FROM p659_cap_listing p JOIN p659_cap_catalog j ON j.job_id=p.job_id WHERE p.tenant_id=$1 AND p.search_profile_id=$2 AND p.family=j.family",[id,P]);
     assert.equal(x.rows[0].n,1000);
   });
   return {joined_per_tenant:1000};
 },shared&&tenants);
 await probe('C05_SHARED_TRANSACTION_ROLLBACK',true,async()=>{
   try{await tx(null,async c=>{await c.query("UPDATE p659_cap_catalog SET lifecycle_rank=99 WHERE job_id=1");throw Error('intentional rollback')})}
   catch(e){assert.equal(e.message,'intentional rollback')}
   assert.equal((await g("SELECT lifecycle_rank FROM p659_cap_catalog WHERE job_id=1")).rows[0].lifecycle_rank,1);
   return {rollback_verified:true};
 },shared);
 await probe('C06_TENANT_TRANSACTION_ATOMIC_GENERATION',true,async()=>{
   await g("CREATE TABLE p659_cap_generation (tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE, search_profile_id uuid NOT NULL, generation integer NOT NULL, PRIMARY KEY(tenant_id,search_profile_id))");
   await tx(A,async c=>{
     await c.query("UPDATE p659_cap_listing SET generation=2 WHERE tenant_id=$1 AND search_profile_id=$2",[A,P]);
     await c.query("INSERT INTO p659_cap_generation VALUES($1,$2,2)",[A,P]);
   });
   await tx(A,async c=>{
     const x=await c.query("SELECT g.generation,count(*)::int AS n FROM p659_cap_generation g JOIN p659_cap_listing p ON p.tenant_id=g.tenant_id AND p.search_profile_id=g.search_profile_id AND p.generation=g.generation WHERE g.tenant_id=$1 GROUP BY g.generation",[A]);
     assert.deepEqual(x.rows,[{generation:2,n:1000}]);
   });
   try{await tx(A,async c=>{await c.query("UPDATE p659_cap_listing SET generation=3 WHERE tenant_id=$1",[A]);await c.query("UPDATE p659_cap_generation SET generation=3 WHERE tenant_id=$1",[A]);throw Error('intentional rollback')})}
   catch(e){assert.equal(e.message,'intentional rollback')}
   await tx(A,async c=>{
     assert.equal((await c.query("SELECT generation FROM p659_cap_generation WHERE tenant_id=$1",[A])).rows[0].generation,2);
     assert.equal((await c.query("SELECT count(*)::int AS n FROM p659_cap_listing WHERE tenant_id=$1 AND generation=2",[A])).rows[0].n,1000);
   });
   return {publish_and_rollback_verified:true};
 },tenants);
 const ix=await probe('C07_BTREE_TENANT_FILTER_ORDER',true,async()=>{
   await g("CREATE INDEX p659_cap_listing_order_idx ON p659_cap_listing(tenant_id,search_profile_id,family,score DESC,job_id ASC)");
   const q="SELECT job_id,score FROM p659_cap_listing WHERE tenant_id=$1 AND search_profile_id=$2 AND family='PM' AND NOT archived";
   await tx(A,async c=>{
     const full=(await c.query(q+" ORDER BY score DESC,job_id ASC LIMIT 40",[A,P])).rows;
     const page=(await c.query(q+" ORDER BY score DESC,job_id ASC LIMIT 20",[A,P])).rows;
     const last=page.at(-1);
     const next=(await c.query(q+" AND (score<$3 OR (score=$3 AND job_id>$4)) ORDER BY score DESC,job_id ASC LIMIT 20",[A,P,last.score,last.job_id])).rows;
     assert.equal(full.length,40);assert.deepEqual([...page,...next],full);assert.equal(new Set(full.map(x=>x.job_id)).size,40);
   });
   return {index_ddl:true,keyset_parity:true,physical_index_use:'UNVERIFIED'};
 },tenants);
 await probe('C08_SHARED_BTREE_RANK',true,async()=>{
   await g("CREATE INDEX p659_cap_rank_idx ON p659_cap_catalog(lifecycle_rank,published_at DESC,job_id ASC)");
   assert.equal((await g("SELECT job_id FROM p659_cap_catalog ORDER BY lifecycle_rank,published_at DESC,job_id ASC LIMIT 1")).rows[0].job_id,999);
   return {index_ddl:true,order_verified:true};
 },shared);
 await probe('C09_BTREE_MIXED_DIRECTION_NULLS',false,async()=>{await g("CREATE INDEX p659_cap_null_idx ON p659_cap_listing(tenant_id,search_profile_id,score DESC NULLS LAST,job_id ASC)");return {ddl_only:true}},tenants);
 await probe('C10_PARTIAL_INDEX',false,async()=>{await g("CREATE INDEX p659_cap_partial_idx ON p659_cap_listing(tenant_id,search_profile_id,score,job_id) WHERE archived=false");return {ddl_only:true}},tenants);
 await probe('C11_INCLUDE_INDEX',false,async()=>{await g("CREATE INDEX p659_cap_include_idx ON p659_cap_listing(tenant_id,search_profile_id,family) INCLUDE(score,job_id)");return {ddl_only:true}},tenants);
 await probe('C12_EXPRESSION_INDEX',false,async()=>{await g("CREATE INDEX p659_cap_expr_idx ON p659_cap_catalog((CASE WHEN lifecycle_rank=0 THEN 0 ELSE 1 END),published_at DESC)");return {ddl_only:true}},shared);
 await probe('C13_GIN_ARRAY',false,async()=>{
   await g("CREATE INDEX p659_cap_tags_idx ON p659_cap_catalog USING gin(tags)");
   assert.equal((await g("SELECT count(*)::int AS n FROM p659_cap_catalog WHERE tags @> ARRAY['PM']::text[]")).rows[0].n,500);
   return {ddl_and_query:true,physical_index_use:'UNVERIFIED'};
 },shared);
 await probe('C14_GIN_JSONB',false,async()=>{
   await g("CREATE INDEX p659_cap_payload_idx ON p659_cap_catalog USING gin(payload)");
   assert.equal((await g("SELECT count(*)::int AS n FROM p659_cap_catalog WHERE payload @> '{\"kind\":\"updated\"}'::jsonb")).rows[0].n,1);
   return {ddl_and_query:true,physical_index_use:'UNVERIFIED'};
 },shared);
 await probe('C15_EXPLAIN',false,async()=>{
   const r=await tx(A,c=>c.query("EXPLAIN (FORMAT JSON) SELECT job_id,score FROM p659_cap_listing WHERE tenant_id=$1 AND search_profile_id=$2 AND family='PM' ORDER BY score DESC,job_id LIMIT 20",[A,P]));
   assert.ok(r.rows.length);return {plan:JSON.stringify(r.rows).slice(0,3000)};
 },ix);
 await probe('C16_EXPLAIN_ANALYZE',false,async()=>{
   const r=await tx(A,c=>c.query("EXPLAIN (ANALYZE,BUFFERS,FORMAT JSON) SELECT job_id,score FROM p659_cap_listing WHERE tenant_id=$1 AND search_profile_id=$2 AND family='PM' ORDER BY score DESC,job_id LIMIT 20",[A,P]));
   assert.ok(r.rows.length);return {plan:JSON.stringify(r.rows).slice(0,3000)};
 },ix);
 await probe('C17_MATERIALIZED_CTE_DISTINCT_ON',true,async()=>{
   const x=await g("WITH candidates AS MATERIALIZED (SELECT job_id,family,lifecycle_rank FROM p659_cap_catalog) SELECT DISTINCT ON(family) family,job_id FROM candidates ORDER BY family,lifecycle_rank,job_id");
   assert.equal(x.rows.length,2);assert.equal(x.rows[0].family,'PM');assert.equal(x.rows[1].family,'SM');return {rows:x.rows};
 },shared);
 await probe('C18_VIEW',false,async()=>{await g("CREATE VIEW p659_cap_view AS SELECT family,count(*)::int AS n FROM p659_cap_catalog GROUP BY family");assert.equal((await g("SELECT sum(n)::int AS n FROM p659_cap_view")).rows[0].n,1000);return {readback:true}},shared);
 await probe('C19_MATERIALIZED_VIEW_REFRESH',false,async()=>{
   await g("CREATE MATERIALIZED VIEW p659_cap_mv AS SELECT family,count(*)::int AS n FROM p659_cap_catalog GROUP BY family");
   assert.equal((await g("SELECT sum(n)::int AS n FROM p659_cap_mv")).rows[0].n,1000);
   await g("INSERT INTO p659_cap_catalog VALUES (1001,'PM',0,'2026-01-01T01:00:00Z','{}','{}')");
   await g("REFRESH MATERIALIZED VIEW p659_cap_mv");
   assert.equal((await g("SELECT sum(n)::int AS n FROM p659_cap_mv")).rows[0].n,1001);return {refresh_readback:true};
 },shared);
 await probe('C20_GENERATED_COLUMN',false,async()=>{await g("CREATE TABLE p659_cap_generated (id integer PRIMARY KEY, raw integer, doubled integer GENERATED ALWAYS AS(raw*2) STORED)");await g("INSERT INTO p659_cap_generated(id,raw) VALUES(1,4)");assert.equal((await g("SELECT doubled FROM p659_cap_generated WHERE id=1")).rows[0].doubled,8);return {readback:true}});
 await probe('C21_SHARED_PARTITION_DDL',false,async()=>{await g("CREATE TABLE p659_cap_partition(id integer NOT NULL, bucket integer NOT NULL, PRIMARY KEY(id,bucket)) PARTITION BY RANGE(bucket)");await g("CREATE TABLE p659_cap_partition_p0 PARTITION OF p659_cap_partition FOR VALUES FROM(0) TO(10)");await g("INSERT INTO p659_cap_partition VALUES(1,5)");assert.equal((await g("SELECT id FROM p659_cap_partition WHERE bucket=5")).rows[0].id,1);return {shared_only:true,routing:true}});
 await probe('C22_SQL_FUNCTION',false,async()=>{await g("CREATE FUNCTION p659_cap_double(integer) RETURNS integer LANGUAGE SQL IMMUTABLE AS 'SELECT $1*2'");assert.equal((await g("SELECT p659_cap_double(4) AS n")).rows[0].n,8);return {sql_function:true}});
 await probe('C23_TRIGGER',false,async()=>{await g("CREATE TABLE p659_cap_trigger_table(id integer PRIMARY KEY,n integer)");await g("CREATE FUNCTION p659_cap_trigger_fn() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN NEW.n:=NEW.n+1; RETURN NEW; END $$");await g("CREATE TRIGGER p659_cap_trigger BEFORE INSERT ON p659_cap_trigger_table FOR EACH ROW EXECUTE FUNCTION p659_cap_trigger_fn()");await g("INSERT INTO p659_cap_trigger_table VALUES(1,4)");assert.equal((await g("SELECT n FROM p659_cap_trigger_table")).rows[0].n,5);return {trigger_execution:true}});
 await probe('C24_REPEATABLE_READ_SHARED_SNAPSHOT',false,async()=>{
   const before=(await g("SELECT lifecycle_rank FROM p659_cap_catalog WHERE job_id=2")).rows[0].lifecycle_rank;
   await tx(null,async c=>{
     const a=(await c.query("SELECT lifecycle_rank FROM p659_cap_catalog WHERE job_id=2")).rows[0].lifecycle_rank;
     await g("UPDATE p659_cap_catalog SET lifecycle_rank=98 WHERE job_id=2");
     const b=(await c.query("SELECT lifecycle_rank FROM p659_cap_catalog WHERE job_id=2")).rows[0].lifecycle_rank;
     assert.equal(a,before);assert.equal(b,a,'repeatable snapshot changed');
   },'BEGIN ISOLATION LEVEL REPEATABLE READ');
   assert.equal((await g("SELECT lifecycle_rank FROM p659_cap_catalog WHERE job_id=2")).rows[0].lifecycle_rank,98);return {snapshot_verified:true};
 },shared);
 await probe('C25_MIXED_SHARED_TENANT_WRITE',false,async()=>{
   await tx(A,async c=>{
     await c.query("UPDATE p659_cap_catalog SET lifecycle_rank=97 WHERE job_id=3");
     await c.query("UPDATE p659_cap_listing SET score=97 WHERE tenant_id=$1 AND job_id=3",[A]);
   });
   assert.equal((await g("SELECT lifecycle_rank FROM p659_cap_catalog WHERE job_id=3")).rows[0].lifecycle_rank,97);
   await tx(A,async c=>assert.equal((await c.query("SELECT score FROM p659_cap_listing WHERE tenant_id=$1 AND job_id=3",[A])).rows[0].score,97));
   return {both_committed:true,scope:'tested shape only'};
 },shared&&tenants);
 await probe('C26_CROSS_TENANT_TRANSACTION',false,async()=>{
   await tx(A,async c=>{
     await c.query("UPDATE p659_cap_listing SET score=96 WHERE tenant_id=$1 AND job_id=4",[A]);
     await establishTenantContext(c,B);
     await c.query("UPDATE p659_cap_listing SET score=95 WHERE tenant_id=$1 AND job_id=4",[B]);
   });
   for(const [id,score] of [[A,96],[B,95]])await tx(id,async c=>assert.equal((await c.query("SELECT score FROM p659_cap_listing WHERE tenant_id=$1 AND job_id=4",[id])).rows[0].score,score));
   return {both_committed:true,scope:'tested shape only, never production design'};
 },tenants);
 // Re-run the isolation check after optional probes; no personal cross-read
 // can be treated as an acceptable consequence of a capability experiment.
 await probe('C27_TENANT_ISOLATION_FINAL',true,async()=>{
   for(const [id,other] of [[A,B],[B,A]])await tx(id,async c=>{
     assert.equal((await c.query("SELECT count(*)::int AS n FROM p659_cap_listing WHERE tenant_id=$1",[other])).rows[0].n,0);
     assert.equal((await c.query("SELECT count(*)::int AS n FROM p659_cap_listing WHERE tenant_id=$1",[id])).rows[0].n,1000);
   });return {both_directions:true};
 },tenants);
 const mandatoryFailures=results.filter(r=>r.required&&r.status!=='PASS').length;
 emit('P659_CAP_TERMINAL',{status:mandatoryFailures?'REQUIRED_FAIL':'COMPLETE',total:results.length,required_failures:mandatoryFailures,counts:results.reduce((a,r)=>(a[r.status]=(a[r.status]||0)+1,a),{}),limitations:['isolated native provider only','no managed entitlement or physical deployment proof','DDL acceptance alone not physical index usage','optional rejected/error probes are not required product failures']});
 if(mandatoryFailures||results.length!==27)process.exitCode=1;
}finally{await pool.end()}
