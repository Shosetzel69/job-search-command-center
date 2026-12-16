// Existing Retrieve worker invokes this only after a validated shared run.
import {closePool} from '../src/db/pool.js';
import {runPrivateWorker} from '../src/private-worker.js';
import inventory from '../../data/dq01-wp6-candidates.json' with {type:'json'};
try{
  const result=await runPrivateWorker(process.env,inventory);
  const outcome=['COLLECTED','BLOCKED'].includes(result.outcome)?result.outcome:'UNKNOWN';
  const reasons=['NOT_AUTHORIZED','DATABASE_MISMATCH','OWNER_NOT_ACTIVE','PRIVATE_SCHEMA_NOT_READY','MAINTENANCE_ACTIVE'];
  console.log(JSON.stringify({event:'private_retrieve',outcome,reason:reasons.includes(result.reason)?result.reason:null}));
}catch{
  console.error(JSON.stringify({event:'private_retrieve',outcome:'FAILED'}));
  process.exitCode=1;
}finally{await closePool();}
