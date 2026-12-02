import test from 'node:test';
import assert from 'node:assert/strict';
import {createEvaluationReuseCache} from '../src/evaluation-reuse.js';
test('#659 FIT reuse includes full preferences, row, anchor and isolates cached values',()=>{
 let calls=0;
 const c=createEvaluationReuseCache({maxEntries:2,evaluator:()=>({score:++calls})});
 const a=new Date('2026-01-01T00:00:00Z'),row={job_id:'a',payload:{x:1}},p={fit_threshold:80};
 const first=c.evaluate(row,p,{},a);first.score=99;
 assert.equal(c.evaluate(row,p,{},a).score,1);
 assert.equal(c.evaluate(row,{fit_threshold:90},{},a).score,2);
 assert.equal(c.evaluate({...row,payload:{x:2}},p,{},a).score,3);
 assert.deepEqual(c.stats(),{hits:1,misses:3,size:2});
});
