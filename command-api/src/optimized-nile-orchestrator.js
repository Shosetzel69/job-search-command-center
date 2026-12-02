// #659 candidate orchestration: internal only, not mounted in HTTP or Retrieve.
// An incomplete journal is deliberately not promoted to complete here.
import {withTenantTransaction} from './db/tenant-gateway.js';
import {withTransaction} from './db/pool.js';
import {rebuildSharedBasisTx,refreshSharedBasisDeltaTx} from './shared-evaluation-basis.js';
import {createEvaluationReuseCache} from './evaluation-reuse.js';
import {beginModelBuildTx,appendModelBatchTx,publishModelTx,refreshTenantModelDeltaTx} from './multiuser-repository.js';
import {runBoundedTenantWriters} from './prepared-evaluation.js';

export async function buildPreparedTenantModels({accounts,nomenclatures,sourceGeneration,anchor,env=process.env,db,resume=new Map()}){
 if(env.APP_ENV!=='dev')throw Error('Optimized Nile candidate is DEV only');
 if(!db||typeof db.connect!=='function')throw Error('Explicit database pool required');
 const poolMax=Number(env.DB_POOL_MAX||2);
 const reuse=createEvaluationReuseCache({maxEntries:2000});
 return runBoundedTenantWriters(accounts,poolMax,async account=>{
   if(account.status!=='ACTIVE')throw Error('Active tenant required');
   const tx=fn=>withTenantTransaction(account,fn,{env,db});
   const delta=await tx(t=>refreshTenantModelDeltaTx(t,nomenclatures,{sourceGeneration,anchor,evaluate:reuse.evaluate}));
   if(delta.ready)return delta;
   const build=resume.get(account.profile_id)??await tx(t=>beginModelBuildTx(t,nomenclatures,{sourceGeneration,anchor}));
   // Durable checkpoint is stored atomically with every batch. Keep the
   // build ID available to the caller if a later transaction fails.
   try{
     let previous=-1;
     for(;;){
       const progress=await tx(t=>appendModelBatchTx(t,nomenclatures,{...build,evaluate:reuse.evaluate}));
       if(progress.written===progress.expected)break;
       if(progress.written<=previous||progress.exhausted)throw Error('Model build made no progress');
       previous=progress.written;
     }
     return await tx(t=>publishModelTx(t,nomenclatures,build));
   }catch(error){error.modelBuild=build;throw error}
 });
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
