// Invoked by the existing DEV Retrieve worker after durable catalog commit.
// No external HTTP call, new identity, secret or deployment route.
import {getPool,closePool} from '../src/db/pool.js';
import {refreshAfterRetrieve} from '../src/optimized-nile-orchestrator.js';
import {assertNomenclatures} from '../../shared/nomenclatures.mjs';
import nomenclatures from '../../data/nomenclatures.json' with {type:'json'};
const env=process.env;
try{
 if(env.APP_ENV!=='dev'||env.JSCC_659_JOURNAL!=='1')throw Error('Optimized Retrieve disabled');
 const catalog=assertNomenclatures(nomenclatures);
 const result=await refreshAfterRetrieve({nomenclatures:catalog,env,db:getPool(env)});
 console.log(JSON.stringify({event:'optimized_nile_refresh',status:'PASS',...result}));
}catch(error){
 const stage=['tenant_delta','tenant_begin','tenant_append','tenant_publish'].includes(error?.refreshStage)?error.refreshStage:'unclassified';
 const sqlstate=typeof error?.code==='string'&&/^[0-9A-Z]{5}$/.test(error.code)?error.code:null;
 console.error(JSON.stringify({event:'optimized_nile_refresh',status:'FAILED',stage,sqlstate}));
 process.exitCode=1;
}finally{await closePool();}
