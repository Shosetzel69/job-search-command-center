// #659 IMP5/IMP6 candidate primitives. Call only inside an authenticated,
// tenant-scoped transaction; no active route or background job is enabled.
import { randomUUID } from 'node:crypto';
import { FIT_ALGORITHM_VERSION,evaluateSharedJob } from './profile-evaluation.js';
import { evaluationProjection,readEvaluationBasisTx } from './multiuser-repository.js';
import { lockActiveEvaluationProfile } from './db/tenant-gateway.js';

const HEX=/^[0-9a-f]{64}$/;
const UUID=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const fail=message=>{throw new Error(message)};
const one=r=>r.rows?.length===1?r.rows[0]:fail('Model state unavailable');
const iso=value=>new Date(value).toISOString();
const gen=value=>String(value);
function scope(tx,profile,build){
 if(!UUID.test(tx.tenantId)||!UUID.test(profile)||!UUID.test(build))fail('Invalid model scope');
 return [tx.tenantId,profile,build];
}
async function currentShared(tx,generation,anchor){
 const r=await tx.query(`SELECT g.generation FROM job_evaluation_generation g
 JOIN job_evaluation_basis_state s ON s.singleton=true AND s.generation=g.generation
 WHERE g.singleton=true AND g.journal_complete AND s.complete AND g.generation=$1::bigint
 AND s.anchor=$2::timestamptz`,[generation,anchor]);
 if(r.rows?.length!==1)fail('Shared generation not ready');
}
async function lockBuild(tx,profile,build){
 const args=scope(tx,profile,build);
 if(await lockActiveEvaluationProfile(tx)!==profile)fail('Active profile changed');
 return one(await tx.query(`SELECT * FROM profile_job_model_build
 WHERE tenant_id=$1 AND search_profile_id=$2 AND build_id=$3 FOR UPDATE`,args));
}
function checkBasis(state,basis){
 if(Number(state.profile_version)!==basis.profile_version||state.preference_digest!==basis.preference_digest||
 state.algorithm!==FIT_ALGORITHM_VERSION)fail('Evaluation basis changed');
}
export async function beginModelBuildTx(tx,nomenclatures,{sourceGeneration,anchor}){
 const profile=await lockActiveEvaluationProfile(tx);
 const basis=await readEvaluationBasisTx(tx,nomenclatures);
 if(basis.search_profile_id!==profile)fail('Active profile changed');
 await currentShared(tx,sourceGeneration,anchor);
 const count=one(await tx.query(`SELECT count(*)::integer AS n FROM job_evaluation_basis
 WHERE source_generation<=$1::bigint AND anchor=$2::timestamptz`,[sourceGeneration,anchor])).n;
 if(!Number.isSafeInteger(count)||count<0)fail('Invalid model cardinality');
 const build=randomUUID();
 const r=await tx.query(`INSERT INTO profile_job_model_build
 (tenant_id,search_profile_id,build_id,source_generation,profile_version,preference_digest,algorithm,anchor,expected_rows)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,[...scope(tx,profile,build),sourceGeneration,basis.profile_version,basis.preference_digest,FIT_ALGORITHM_VERSION,anchor,count]);
 if(r.rowCount!==1)fail('Model build creation failed');
 return {profile,build,expected:count};
}
export async function appendModelBatchTx(tx,nomenclatures,{profile,build}){
 const state=await lockBuild(tx,profile,build);
 if(state.complete)fail('Published build is immutable');
 const basis=await readEvaluationBasisTx(tx,nomenclatures);
 checkBasis(state,basis);
 await currentShared(tx,state.source_generation,state.anchor);
 // Read the next authoritative page inside the same transaction. No caller
 // can skip a range or supply fabricated input IDs.
 const {readPreparedEvaluationBatch}=await import('./prepared-evaluation.js');
 const rows=await readPreparedEvaluationBatch(tx,{sourceGeneration:state.source_generation,anchor:state.anchor,
 preferenceDigest:basis.preference_digest,after:state.last_job_id,limit:250});
 const anchor=new Date(state.anchor);
 for(let start=0;start<rows.length;start+=30){
   const args=[];
   const tuples=rows.slice(start,start+30).map(row=>{
     const evaluation=evaluateSharedJob(row,basis.preferences,nomenclatures,anchor),p=evaluationProjection(row,evaluation);
     const data={...row,score:evaluation.score,eligible:evaluation.eligible,eligibility_state:evaluation.eligibilityState,
      eligibility_reason_code:evaluation.eligibilityReasonCode,pros:evaluation.pros,risks:evaluation.risks,
      exclusion_reason:evaluation.exclusionReason,fit_matrix:p.fit_matrix,evaluated_at:anchor.toISOString(),...p};
     args.push(...scope(tx,profile,build),row.job_id,row.input_digest,evaluation.score,row.role_family,row.role_subfamily,
      p.sort_title,p.display_country,p.display_work_mode,p.display_contract_type,p.publication_at,p.retrieve_at,
      p.b2b,p.is_remote,p.is_repost,evaluation.eligibilityState,evaluation.eligibilityReasonCode,JSON.stringify(data));
     const base=args.length-20;
     return '('+Array.from({length:20},(_,i)=>'$'+(base+i+1)+(i===19?'::jsonb':'')).join(',')+')';
   });
   const r=await tx.query(`INSERT INTO profile_job_read_model(tenant_id,search_profile_id,build_id,job_id,input_digest,score,
    role_family,role_subfamily,sort_title,display_country,display_work_mode,display_contract_type,publication_at,retrieve_at,
    b2b,is_remote,is_repost,eligibility_state,eligibility_reason_code,row_data) VALUES ${tuples.join(',')}`,args);
   if(r.rowCount!==tuples.length)fail('Model batch write mismatch');
 }
 const written=Number(state.written_rows)+rows.length;
 if(written>Number(state.expected_rows))fail('Model cardinality overflow');
 const cursor=rows.at(-1)?.job_id??state.last_job_id;
 const r=await tx.query(`UPDATE profile_job_model_build SET written_rows=$4,last_job_id=$5
 WHERE tenant_id=$1 AND search_profile_id=$2 AND build_id=$3 AND NOT complete`,[...scope(tx,profile,build),written,cursor]);
 if(r.rowCount!==1)fail('Model checkpoint write failed');
 await currentShared(tx,state.source_generation,state.anchor);
 return {written,expected:Number(state.expected_rows),exhausted:rows.length<250};
}
export async function publishModelTx(tx,nomenclatures,{profile,build}){
 const state=await lockBuild(tx,profile,build),basis=await readEvaluationBasisTx(tx,nomenclatures);
 checkBasis(state,basis);
 await currentShared(tx,state.source_generation,state.anchor);
 if(Number(state.written_rows)!==Number(state.expected_rows))fail('Incomplete model');
 // Verify exact identity coverage, not just row counts.
 const proof=one(await tx.query(`SELECT count(*)::integer AS n,
 count(*) FILTER(WHERE b.job_id IS NULL)::integer AS missing
 FROM profile_job_read_model m LEFT JOIN job_evaluation_basis b ON b.job_id=m.job_id
 AND b.anchor=$4::timestamptz AND b.source_generation<=$5::bigint
 WHERE m.tenant_id=$1 AND m.search_profile_id=$2 AND m.build_id=$3`,
 [...scope(tx,profile,build),state.anchor,state.source_generation]));
 if(proof.n!==Number(state.expected_rows)||proof.missing!==0)fail('Model identity coverage mismatch');
 const old=await tx.query(`SELECT b.source_generation,b.anchor FROM profile_job_model_pointer p
 JOIN profile_job_model_build b ON b.tenant_id=p.tenant_id AND b.search_profile_id=p.search_profile_id AND b.build_id=p.build_id
 WHERE p.tenant_id=$1 AND p.search_profile_id=$2`,[tx.tenantId,profile]);
 if(old.rows?.length>1)fail('Invalid published pointer');
 if(old.rows?.[0]&&(BigInt(old.rows[0].source_generation)>BigInt(state.source_generation)||
 (gen(old.rows[0].source_generation)===gen(state.source_generation)&&iso(old.rows[0].anchor)>iso(state.anchor))))fail('Older model publication denied');
 const done=await tx.query(`UPDATE profile_job_model_build SET complete=true
 WHERE tenant_id=$1 AND search_profile_id=$2 AND build_id=$3`,scope(tx,profile,build));
 if(done.rowCount!==1)fail('Model completion failed');
 const pointer=await tx.query(`INSERT INTO profile_job_model_pointer(tenant_id,search_profile_id,build_id)
 VALUES($1,$2,$3) ON CONFLICT(tenant_id,search_profile_id) DO UPDATE SET build_id=EXCLUDED.build_id`,scope(tx,profile,build));
 if(pointer.rowCount!==1)fail('Model pointer update failed');
 await currentShared(tx,state.source_generation,state.anchor);
 return {build,generation:gen(state.source_generation),anchor:iso(state.anchor)};
}
// Narrow tenant-scoped serving primitive, intentionally not the full global
// listing contract. Only a current and complete snapshot may be returned.
export async function readModelFitPageTx(tx,nomenclatures,{limit=20,after=null}={}){
 if(![20,30,40].includes(limit)||after!==null&&(!UUID.test(after.job_id)||!UUID.test(after.build)||
 (after.score!==null&&(typeof after.score!=='number'||!Number.isFinite(after.score)||after.score<0||after.score>100))))fail('Invalid model cursor');
 const basis=await readEvaluationBasisTx(tx,nomenclatures);
 const result=await tx.query(`SELECT b.build_id,b.anchor,b.source_generation FROM profile_job_model_pointer p
 JOIN profile_job_model_build b ON b.tenant_id=p.tenant_id AND b.search_profile_id=p.search_profile_id AND b.build_id=p.build_id
 JOIN job_evaluation_generation g ON g.singleton=true AND g.generation=b.source_generation AND g.journal_complete
 JOIN job_evaluation_basis_state s ON s.singleton=true AND s.generation=g.generation AND s.complete AND s.anchor=b.anchor
 WHERE p.tenant_id=$1 AND p.search_profile_id=$2 AND b.complete
 AND b.profile_version=$3 AND b.preference_digest=$4 AND b.algorithm=$5`,
 [tx.tenantId,basis.search_profile_id,basis.profile_version,basis.preference_digest,FIT_ALGORITHM_VERSION]);
 if(result.rows?.length!==1)return {ready:false};
 const b=result.rows[0];
 if(after&&after.build!==String(b.build_id))fail('Stale model cursor');
 const r=await tx.query(`SELECT m.job_id,m.score,m.row_data FROM profile_job_read_model m
 WHERE m.tenant_id=$1 AND m.search_profile_id=$2 AND m.build_id=$3
 AND ($4::uuid IS NULL OR ($5::numeric IS NOT NULL AND (m.score IS NULL OR m.score<$5::numeric
 OR (m.score=$5::numeric AND m.job_id>$4::uuid))) OR ($5::numeric IS NULL AND m.score IS NULL AND m.job_id>$4::uuid))
 ORDER BY m.score DESC NULLS LAST,m.job_id ASC LIMIT $6::integer`,
 [tx.tenantId,basis.search_profile_id,b.build_id,after?.job_id??null,after?.score??null,limit+1]);
 await currentShared(tx,b.source_generation,b.anchor);
 const page=r.rows.slice(0,limit),last=page.at(-1);
 return {ready:true,build:String(b.build_id),anchor:iso(b.anchor),rows:page.map(x=>x.row_data),
 next:r.rows.length>limit?{build:String(b.build_id),job_id:String(last.job_id),score:last.score===null?null:Number(last.score)}:null};
}
