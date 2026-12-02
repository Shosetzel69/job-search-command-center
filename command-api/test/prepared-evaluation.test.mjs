import test from 'node:test';
import assert from 'node:assert/strict';
import {preparedInputDigest,readPreparedEvaluationBatch,readJournalPage,runBoundedTenantWriters} from '../src/prepared-evaluation.js';
import {createHash} from 'node:crypto';
const digest='a'.repeat(64),id=i=>'aaaaaaaa-aaaa-4aaa-8aaa-'+String(i).padStart(12,'0');
test('#659 shared digest preserves exact canonical JSONB text',()=>{
 const tail='"job", null, {"x": 1}]';
 assert.equal(preparedInputDigest(digest,tail),createHash('sha256').update('["'+digest+'", '+tail).digest('hex'));
 assert.throws(()=>preparedInputDigest('bad',tail));
});
test('#659 incomplete shared generation fails closed before reading rows',async()=>{
 let calls=0;
 await assert.rejects(()=>readPreparedEvaluationBatch({query:async()=>{calls++;return {rows:[]}}},{sourceGeneration:'1',anchor:new Date(),preferenceDigest:digest}),/not ready/);
 assert.equal(calls,1);
});
test('#659 journal bounds and writer concurrency',async()=>{
 await assert.rejects(()=>readJournalPage({}, {from:'2',to:'1'}),/Invalid journal/);
 let active=0,peak=0;
 const items=Array.from({length:8},(_,i)=>({profile_id:id(i)}));
 const out=await runBoundedTenantWriters(items,3,async(_,i)=>{active++;peak=Math.max(peak,active);await new Promise(r=>setImmediate(r));active--;return i});
 assert.equal(peak,2);assert.deepEqual(out,[0,1,2,3,4,5,6,7]);
 await assert.rejects(()=>runBoundedTenantWriters([items[0],items[0]],3,async()=>{}),/Duplicate/);
});
