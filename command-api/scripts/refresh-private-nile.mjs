// Existing Retrieve worker invokes this only after a validated shared run.
import {closePool} from '../src/db/pool.js';
import {runPrivateWorker} from '../src/private-worker.js';
import inventory from '../../data/dq01-wp6-candidates.json' with {type:'json'};
try{
  const result=await runPrivateWorker(process.env,inventory);
  console.log(JSON.stringify({event:'private_retrieve',outcome:result.outcome}));
}catch{
  console.error(JSON.stringify({event:'private_retrieve',outcome:'FAILED'}));
  process.exitCode=1;
}finally{await closePool();}
