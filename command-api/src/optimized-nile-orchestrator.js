// #659 DEV-only post-commit orchestration. No HTTP endpoint or new service.
import {withTenantTransaction} from './db/tenant-gateway.js';
import {withTransaction} from './db/pool.js';
import {lockSharedGeneration,rebuildSharedBasisTx,refreshSharedBasisDeltaTx} from './shared-evaluation-basis.js';
import {createEvaluationReuseCache} from './evaluation-reuse.js';
import {beginModelBuildTx,appendModelBatchTx,publishModelTx,refreshTenantModelDeltaTx} from './multiuser-repository.js';
import {runBoundedTenantWriters} from './prepared-evaluation.js';

export async function buildPreparedTenantModels({accounts,nomenclatures,sourceGeneration,anchor,env=process.env,db,resume=new Map()}){
 if(env.APP_ENV!=='dev')throw Error('Optimized Nile candidate is DEV only');
 if(!db||typeof db.connect!=='function')throw Error('Explicit database pool required');
 const poolMax=Number(env.DB_POOL_MAX||2);
 const reuse=createEvaluationReuseCache({maxEntries:2000});
 const results=await runBoundedTenantWriters(accounts,poolMax,async account=>{
   if(account.status!=='ACTIVE')throw Error('Active tenant required');
   const tx=fn=>withTenantTransaction(account,fn,{env,db});
   const stage=async (name,fn)=>{try{return await tx(fn)}catch(error){throw Object.assign(new Error('Tenant refresh stage failed',{cause:error}),{refreshStage:name,code:error?.code});}};
   const delta=await stage('tenant_delta',t=>refreshTenantModelDeltaTx(t,nomenclatures,{sourceGeneration,anchor,evaluate:reuse.evaluate}));
   if(delta.ready)return delta;
   const build=resume.get(account.profile_id)??await stage('tenant_begin',t=>beginModelBuildTx(t,nomenclatures,{sourceGeneration,anchor}));
   // Durable checkpoint is stored atomically with every batch. Keep the
   // build ID available to the caller if a later transaction fails.
   try{
     let previous=-1;
     for(;;){
       const progress=await stage('tenant_append',t=>appendModelBatchTx(t,nomenclatures,{...build,evaluate:reuse.evaluate}));
       if(progress.written===progress.expected)break;
       if(progress.written<=previous||progress.exhausted)throw Error('Model build made no progress');
       previous=progress.written;
     }
     return await stage('tenant_publish',t=>publishModelTx(t,nomenclatures,build));
   }catch(error){error.modelBuild=build;throw error}
 });
 return {results,cache:reuse.stats()};
}

// Internal candidate preparation, not a deployment or serving activation.
export async function prepareSharedBasis({anchor=new Date(),env=process.env,db}={}){
 if(env.APP_ENV!=='dev'||!db||typeof db.connect!=='function')throw Error('Explicit DEV database pool required');
 return withTransaction(async tx=>{
   const guard=await tx.query('SELECT current_database() AS database');
   if(guard.rows?.[0]?.database!=='jobsearch_dev')throw Error('DEV database required');
   return rebuildSharedBasisTx(tx,anchor,{env});
 },{env,db});
}

export async function prepareSharedDelta({from,anchor,env=process.env,db}={}){
 if(env.APP_ENV!=='dev'||!db||typeof db.connect!=='function')throw Error('Explicit DEV database pool required');
 return withTransaction(async tx=>{
   const guard=await tx.query('SELECT current_database() AS database');
   if(guard.rows?.[0]?.database!=='jobsearch_dev')throw Error('DEV database required');
   return refreshSharedBasisDeltaTx(tx,{from,anchor});
 },{env,db});
}

function validAt(state,anchor){
 return state?.temporal_certified===true&&state.anchor!=null&&new Date(state.anchor)<=anchor&&
   (state.valid_until===null||anchor<new Date(state.valid_until));
}
// Called only after the collection transaction commits. The generation row
// serializes writer/rebuild/delta operations; a failed delta rolls back before
// any full recovery attempt. No stale snapshot is published on failure.
export async function refreshAfterRetrieve({nomenclatures,env=process.env,db,now=()=>new Date()}){
 if(env.APP_ENV!=='dev'||env.JSCC_659_JOURNAL!=='1'||!db||typeof db.connect!=='function')throw Error('Optimized Retrieve not admitted');
 const guarded=fn=>withTransaction(async tx=>{
   const guard=await tx.query('SELECT current_database() AS database');
   if(guard.rows?.[0]?.database!=='jobsearch_dev')throw Error('DEV database required');
   return fn(tx);
 },{env,db});
 let shared;
 try{
   shared=await guarded(async tx=>{
     const gen=await lockSharedGeneration(tx),anchor=now();
     const prior=(await tx.query('SELECT generation,anchor,complete,temporal_certified,valid_until FROM job_evaluation_basis_state WHERE singleton=true FOR UPDATE')).rows?.[0];
     if(gen.journal_complete&&validAt(prior,anchor)){
       if(prior.complete&&String(prior.generation)===String(gen.generation))return {generation:String(gen.generation),anchor:new Date(prior.anchor).toISOString(),complete:true,mode:'reuse'};
       const delta=await refreshSharedBasisDeltaTx(tx,{from:String(prior.generation),anchor:prior.anchor,advanceTo:anchor});
       if(delta.proof.validUntil===null||anchor<new Date(delta.proof.validUntil))return {...delta,mode:'delta'};
       // Changed publication/retrieval dates can introduce a new temporal
       // boundary. Recover at a fresh anchor, never advertise the old one.
     }
     return {...await rebuildSharedBasisTx(tx,anchor,{env}),mode:'full'};
   });
 }catch(error){
   // A journal gap or proof mismatch cannot be certified by a partial delta.
   // Rebuild from the authoritative catalog in a new transaction.
   shared=await guarded(async tx=>({...await rebuildSharedBasisTx(tx,now(),{env}),mode:'recovery'}));
 }
 if(!shared.complete)throw Error('Shared basis not certified');
 const accounts=await guarded(async tx=>(await tx.query(`SELECT a.user_id,p.profile_id,a.role,a.status
 FROM app_user a JOIN profile p ON p.user_id=a.user_id
 WHERE a.status='ACTIVE' AND a.deletion_started_at IS NULL AND p.provisioned_at IS NOT NULL ORDER BY p.profile_id`)).rows);
 const models=await buildPreparedTenantModels({accounts,nomenclatures,sourceGeneration:shared.generation,anchor:shared.anchor,env,db});
 return {generation:shared.generation,mode:shared.mode,tenants:models.results.length,cache:models.cache};
}
