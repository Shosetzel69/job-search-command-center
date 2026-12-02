import test from 'node:test';
import assert from 'node:assert/strict';
import {proveSharedBasisTx,SHARED_BASIS_PROOF_SQL,rebuildSharedBasisTx} from '../src/shared-evaluation-basis.js';

test('659 shared proof compares identity, whole row and digest, not only count',async()=>{
 assert.match(SHARED_BASIS_PROOF_SQL,/FULL OUTER JOIN/);
 assert.match(SHARED_BASIS_PROOF_SQL,/a.input_row IS DISTINCT FROM b.input_row/);
 assert.match(SHARED_BASIS_PROOF_SQL,/a.digest_tail IS DISTINCT FROM b.digest_tail/);
 const anchor=new Date('2026-01-01T00:00:00Z');
 const proof=await proveSharedBasisTx({query:async(sql,params)=>{
  assert.equal(sql,SHARED_BASIS_PROOF_SQL);assert.deepEqual(params,[anchor,'7']);
  return {rows:[{expected:2,actual:2,mismatches:0,valid_until:null}]};
 }},'7',anchor);
 assert.deepEqual(proof,{expected:2,actual:2,mismatches:0,validUntil:null});
 for(const rows of [[],[{expected:2,actual:2,mismatches:2}],[{expected:2,actual:1,mismatches:1}],
 [{expected:2,actual:2,mismatches:null}]]){
  await assert.rejects(proveSharedBasisTx({query:async()=>({rows})},'7',anchor),/proof unavailable|input mismatch/);
 }
});

test('659 repeated rebuild discards old candidate before scanning and stays incomplete',async()=>{
 const calls=[];const tx={query:async(sql)=>{
  calls.push(sql);
  if(sql.includes('SELECT generation,journal_complete'))return {rows:[{generation:'7',journal_complete:false}]};
  if(sql.includes('SELECT job_id FROM canonical_jobs'))return {rows:[]};
  if(sql.includes('SELECT count(*)::integer AS n'))return {rows:[{n:0}]};
  if(sql===SHARED_BASIS_PROOF_SQL)return {rows:[{expected:0,actual:0,mismatches:0,valid_until:null}]};
  return {rowCount:1};
 }};
 const r=await rebuildSharedBasisTx(tx,new Date('2026-01-01T00:00:00Z'));
 assert.equal(r.complete,false);
 assert.ok(calls.indexOf('DELETE FROM job_evaluation_basis')<calls.findIndex(x=>x.includes('SELECT job_id FROM canonical_jobs')));
 assert.ok(calls.indexOf(SHARED_BASIS_PROOF_SQL)<calls.findIndex(x=>x.includes('INSERT INTO job_evaluation_basis_state')));
});

test('659 proof carries the exclusive temporal boundary and rejects malformed timestamps',async()=>{
 const anchor=new Date('2026-01-01T00:00:00Z'),future=new Date('2026-01-02T00:00:00Z');
 const tx={query:async()=>({rows:[{expected:1,actual:1,mismatches:0,valid_until:future}]})};
 assert.equal((await proveSharedBasisTx(tx,'7',anchor)).validUntil,future.toISOString());
 await assert.rejects(proveSharedBasisTx({query:async()=>({rows:[{expected:1,actual:1,mismatches:0,valid_until:'bad'}]})},'7',anchor),/temporal proof/);
 assert.match(SHARED_BASIS_PROOF_SQL,/retention_until/);
 assert.match(SHARED_BASIS_PROOF_SQL,/future.posted_utc/);
});
