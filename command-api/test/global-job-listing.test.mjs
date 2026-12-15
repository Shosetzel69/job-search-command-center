import test from 'node:test';
import assert from 'node:assert/strict';
import {buildGlobalListingQuery,normalizeGlobalQuery,decodeGlobalCursor,encodeGlobalCursor} from '../src/global-job-listing.js';
import {INPUT_DIGEST_SQL} from '../src/evaluation-basis.js';
const id='00000000-0000-4000-8000-000000000001',digest='a'.repeat(64);
const basis={search_profile_id:id,profile_version:1,preference_digest:digest,personal:{},policy:{},preferences:{fit_threshold:80}};
const anchor=new Date('2026-11-16T00:00:00Z');
const cursor=(overrides={})=>({v:3,sort:'fit',dir:'desc',value:'82.5',null_flag:false,job_id:id,filter_hash:digest,profile_eval_digest:digest,watermark:digest,order_status:'GLOBAL',as_of:anchor.toISOString(),...overrides});

test('global cursor roundtrip, malformed values and scope validation',()=>{
 assert.deepEqual(decodeGlobalCursor(encodeGlobalCursor(cursor())),cursor());
 assert.throws(()=>decodeGlobalCursor(encodeGlobalCursor(cursor({value:'bad'}))),/STALE_CURSOR/);
 assert.throws(()=>decodeGlobalCursor(encodeGlobalCursor(cursor({null_flag:true}))),/STALE_CURSOR/);
 assert.deepEqual(decodeGlobalCursor(encodeGlobalCursor(cursor({value:null,null_flag:true}))),cursor({value:null,null_flag:true}));
 assert.throws(()=>normalizeGlobalQuery({sort:'bad'}),/Invalid global sort/);
});
test('all twelve orders use one statement with stable null-last ordering and exact counts',()=>{
 for(const sort of ['title','country','fit','work_mode','publication','retrieve']){
  for(const dir of ['asc','desc']){
   const spec=normalizeGlobalQuery({sort,dir,limit:20,result_view:'jobs'});
   const {sql,params}=buildGlobalListingQuery(id,basis,spec,anchor);
   assert.match(sql,/WITH tenant_evaluation AS MATERIALIZED \(\s*SELECT \* FROM profile_job_evaluation WHERE tenant_id=\$1 AND search_profile_id=\$3\s*\), basis_guard AS/);
   assert.match(sql,/LEFT JOIN tenant_evaluation eval ON eval\.job_id=j\.job_id/);
   assert.match(sql,/population AS/);
   assert.match(sql,/matched AS/);
   assert.match(sql,/totals AS/);
   assert.match(sql,/FROM matched/);
   assert.ok(sql.includes(dir.toUpperCase()+' NULLS LAST'));
   assert.match(sql,/job_id ASC/);
   assert.equal(params.at(-1),21);
   assert.ok(!sql.includes('OFFSET'));
  }
 }
});
test('OR within dimensions and AND across dimensions; scope canonicalization',()=>{
 const spec=normalizeGlobalQuery({sort:'fit',limit:30,role_subfamily:['B','A'],work_mode:['remote','hybrid'],contract_type:['contract'],min_fit:60,result_view:'review',freshness_hours:48});
 const alt=normalizeGlobalQuery({sort:'fit',limit:30,role_subfamily:['A','B'],work_mode:['hybrid','remote'],contract_type:['contract'],min_fit:60,result_view:'review',freshness_hours:48});
 assert.equal(spec.filter_hash,alt.filter_hash);
 const {sql,params}=buildGlobalListingQuery(id,basis,spec,anchor);
 assert.match(sql,/role_subfamily &&/);
 assert.match(sql,/COALESCE\(display_work_mode,'unknown'\)=ANY/);
 assert.match(sql,/score IS NULL OR score </);
 assert.ok(params.includes(60));
 assert.equal(params.at(-1),31);
});
test('typed keysets do not cast a FIT score as a provisional timestamp',()=>{
 const spec=normalizeGlobalQuery({sort:'fit',dir:'desc',limit:20,cursor:encodeGlobalCursor(cursor())});
 const {params}=buildGlobalListingQuery(id,basis,spec,anchor);
 const idx=params.indexOf('82.5');
 assert.ok(idx>=0);
 assert.equal(params[idx+1],null);
});

test('P4 explicit none selection has a distinct cursor scope and short-circuits matches',()=>{
 const all=normalizeGlobalQuery({sort:'publication',limit:20,result_view:'jobs'});
 const none=normalizeGlobalQuery({sort:'publication',limit:20,result_view:'jobs',empty_role_subfamilies:'true',empty_contract_types:'true'});
 assert.notEqual(all.filter_hash,none.filter_hash);
 assert.equal(none.empty_role_subfamilies,true);
 assert.equal(none.empty_contract_types,true);
 const allSql=buildGlobalListingQuery(id,basis,all,anchor).sql;
 const noneSql=buildGlobalListingQuery(id,basis,none,anchor).sql;
 assert.doesNotMatch(allSql,/WHERE false AND/);
 assert.match(noneSql,/AND false/);
});

test('P4 W2 review queue is manual and archived-only never includes active jobs',()=>{
 const jobs=normalizeGlobalQuery({sort:'publication',limit:20,result_view:'jobs'});
 const analysis=normalizeGlobalQuery({sort:'publication',limit:20,result_view:'analysis'});
 const archived=normalizeGlobalQuery({sort:'publication',limit:20,result_view:'archived'});
 assert.notEqual(jobs.filter_hash,analysis.filter_hash);
 assert.notEqual(jobs.filter_hash,archived.filter_hash);
 const analysisSql=buildGlobalListingQuery(id,basis,analysis,anchor).sql;
 const archivedSql=buildGlobalListingQuery(id,basis,archived,anchor).sql;
 assert.match(analysisSql,/review_required_at IS NOT NULL AND NOT is_application/);
 assert.match(analysisSql,/archived_at IS NULL/);
 assert.doesNotMatch(analysisSql,/score IS NULL OR score </);
 assert.match(archivedSql,/archived_at IS NOT NULL/);
 assert.doesNotMatch(archivedSql,/archived_at IS NULL/);
 assert.match(archivedSql,/state\.state->>'review_required_at'/);
});

test('#659 V2 computes digest once and carries full rows without secondary joins',()=>{
 const {sql}=buildGlobalListingQuery(id,basis,normalizeGlobalQuery({sort:'fit',limit:20}),anchor);
 assert.equal(sql.split(INPUT_DIGEST_SQL).length-1,1);
 const input=sql.slice(sql.indexOf('input_population AS MATERIALIZED ('),sql.indexOf('), population AS ('));
 assert.match(input,/eval\.fit_matrix IS NOT NULL AS has_fit_matrix/);
 assert.match(input,/eval\.pros,eval\.risks,eval\.exclusion_reason,eval\.fit_matrix/);
 assert.match(input,/sp\.payload AS posting_payload/);
 assert.match(sql,/cached_input_digest IS NOT DISTINCT FROM input_digest/);
 assert.match(sql,/cached_algorithm_version IS NOT DISTINCT FROM \$5::text/);
 assert.match(sql,/cached_job_version IS NOT DISTINCT FROM job_version/);
 const page=sql.slice(sql.indexOf('), page AS ('),sql.indexOf('FROM matched CROSS JOIN summary'));
 assert.match(page,/posting_payload/);
 assert.match(page,/current_evaluation/);
 assert.doesNotMatch(page,/cached_|has_fit_matrix/);
 assert.doesNotMatch(sql,/hydrated_page|JOIN canonical_jobs j ON j\.job_id=page\.job_id|JOIN source_postings sp ON sp\.posting_id=page\.posting_id/);
 assert.equal(sql.split('LEFT JOIN tenant_evaluation eval ON eval.job_id=j.job_id').length-1,1);
 assert.match(sql,/jsonb_agg\(to_jsonb\(page\)/);
});

test('659 model guard accepts only certified temporal interval and retains live query anchor',()=>{
 const spec=normalizeGlobalQuery({sort:'fit',limit:20});
 const {sql,params}=buildGlobalListingQuery(id,basis,spec,anchor,{modelBuild:id});
 assert.match(sql,/bs.temporal_certified/);
 assert.match(sql,/mb.anchor<=\$2/);
 assert.match(sql,/bs.valid_until IS NULL OR \$2<bs.valid_until/);
 assert.equal(params[1],anchor);
});

test('#659 global count-only preserves filter scope and skips page hydration',()=>{
 const input={sort:'fit',limit:20,result_view:'jobs',q:'example'};
 const normal=normalizeGlobalQuery(input);
 const count=normalizeGlobalQuery({...input,count_only:'true',as_of:anchor.toISOString(),count_basis:digest});
 assert.equal(count.count_only,true);
 assert.equal(count.filter_hash,normal.filter_hash);
 assert.throws(()=>normalizeGlobalQuery({...input,count_only:'true',cursor:encodeGlobalCursor(cursor())}),/cannot use a cursor/);
 const sql=buildGlobalListingQuery(id,basis,count,anchor,{modelBuild:id}).sql;
 assert.match(sql,/LIMIT LEAST\(0,\$\d+::integer\)/);
 assert.match(sql,/jsonb_to_record\(m.row_data\) AS r\(job_id uuid,title text,company text,location text,/);
 assert.doesNotMatch(sql,/posting_payload jsonb/);
 assert.match(sql,/summary AS/);
 assert.match(sql,/totals AS/);
});

test('#659 model details are hydrated only after bounded page selection',()=>{
 const spec=normalizeGlobalQuery({sort:'fit',limit:40,result_view:'jobs',q:'example'});
 const {sql,params}=buildGlobalListingQuery(id,basis,spec,anchor,{modelBuild:id});
 const population=sql.slice(sql.indexOf('input_population AS MATERIALIZED ('),sql.indexOf('), population AS ('));
 assert.match(population,/m\.row_data/);
 assert.doesNotMatch(population,/posting_payload jsonb/);
 assert.match(population,/r\.job_id=m\.job_id/);
 const hydration=sql.indexOf('jsonb_to_record(page.row_data)');
 assert.ok(hydration>sql.indexOf('LIMIT $'));
 assert.match(sql,/to_jsonb\(page\)-'row_data'/);
 assert.match(sql,/posting_payload jsonb/);
 assert.equal(params.at(-2),41);
});

 test('global triage excludes archived, reviewed and tenant-specific applications on both serving paths and count',()=>{
 const jobs=normalizeGlobalQuery({sort:'fit',limit:20,result_view:'jobs'});
 const triage=normalizeGlobalQuery({sort:'fit',limit:20,result_view:'triage',include_archived:'true'});
 assert.notEqual(jobs.filter_hash,triage.filter_hash);assert.equal(triage.include_archived,false);
 assert.doesNotMatch(buildGlobalListingQuery(id,basis,jobs,anchor).sql,/AS is_application/);
 for(const modelBuild of [null,id])for(const count_only of [false,true]){
  const spec={...triage,count_only};const {sql}=buildGlobalListingQuery(id,basis,spec,anchor,{modelBuild});
  assert.match(sql,/EXISTS\(SELECT 1 FROM applications a WHERE a.tenant_id=\$1 AND a.job_id=[jm]\.job_id\) AS is_application/);
  assert.match(sql,/archived_at IS NULL AND review_required_at IS NULL AND NOT is_application/);
  assert.match(sql,/review_required_at,is_application,score/);
  assert.match(sql,/FROM matched/);
 }
 });

test('seen membership is separate from ordinary Jobs and unseen triage',()=>{const q=view=>buildGlobalListingQuery(id,basis,normalizeGlobalQuery({sort:'fit',limit:20,result_view:view}),anchor).sql;assert.match(q('triage'),/NOT is_application AND seen_at IS NULL/);assert.match(q('seen'),/archived_at IS NULL AND seen_at IS NOT NULL/);assert.doesNotMatch(q('jobs'),/AND seen_at IS NOT NULL/);});

test('seen SQL is opt-in and does not change general raw #659 page projection',()=>{for(const modelBuild of [null,id]){const build=view=>buildGlobalListingQuery(id,basis,normalizeGlobalQuery({sort:'fit',limit:20,result_view:view}),anchor,{modelBuild}).sql;assert.doesNotMatch(build('jobs'),/state\.seen_at|input_digest,seen_at/);assert.match(build('triage'),/state\.seen_at/);assert.match(build('seen'),/input_digest,seen_at,archived_at/);}});

test('shortlist excludes historical linked applications on both serving paths and count; ordinary jobs stay unchanged',()=>{for(const modelBuild of [null,id])for(const count_only of [false,true]){const build=view=>buildGlobalListingQuery(id,basis,{...normalizeGlobalQuery({sort:'fit',limit:20,result_view:view}),count_only},anchor,{modelBuild}).sql;assert.match(build('analysis'),/review_required_at IS NOT NULL AND NOT is_application/);assert.match(build('analysis'),/FROM applications a WHERE a.tenant_id=\$1 AND a.job_id=/);assert.match(build('analysis'),/review_required_at,is_application,score/);assert.doesNotMatch(build('jobs'),/is_application/);}});

test('DQ01 geography admission uses one matched population for listing, KPI, count and prepared model',()=>{
 for(const modelBuild of [null,id])for(const count_only of [false,true]){
  for(const view of ['jobs','triage','review','seen']){
   const spec={...normalizeGlobalQuery({result_view:view,limit:20,kpi:'remote'}),count_only};
   const sql=buildGlobalListingQuery(id,basis,spec,anchor,{modelBuild}).sql;
   const matched=sql.slice(sql.indexOf('), matched AS ('),sql.indexOf('), totals AS ('));
   assert.match(matched,/NOT \(\(is_remote IS TRUE AND COALESCE\(eligibility_reason_code,''\) IN/);
   assert.match(matched,/GEOGRAPHY_UNKNOWN/);
   assert.match(matched,/OUTSIDE_TARGET_GEOGRAPHY/);
   assert.match(sql,/FROM matched/);
  }
  for(const view of ['archived','analysis','unclassified','data_quality']){
   const spec={...normalizeGlobalQuery({result_view:view,limit:20}),count_only};
   const sql=buildGlobalListingQuery(id,basis,spec,anchor,{modelBuild}).sql;
   const matched=sql.slice(sql.indexOf('), matched AS ('),sql.indexOf('), totals AS ('));
   assert.doesNotMatch(matched,/NOT \(\(is_remote IS TRUE AND COALESCE/);
   if(view==='data_quality')assert.match(matched,/GEOGRAPHY_UNKNOWN/);
   else assert.doesNotMatch(matched,/GEOGRAPHY_UNKNOWN/);
  }
 }
});
