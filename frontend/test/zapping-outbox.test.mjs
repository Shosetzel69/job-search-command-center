import test from 'node:test';
import assert from 'node:assert/strict';
import {outboxOwner,ownerBinding,normalizePatch,makeOutboxRecord,excludedOutboxIds} from '../src/zapping-outbox.mjs';
const a='11111111-1111-4111-8111-111111111111',b='22222222-2222-4222-8222-222222222222',c='33333333-3333-4333-8333-333333333333';
test('outbox scope is immutable account/profile, never email or token',()=>{assert.equal(outboxOwner('x@example.com',b),null);assert.notEqual(outboxOwner(a,b),outboxOwner(a,c));assert.deepEqual(ownerBinding(outboxOwner(a,b)),{expected_user_id:a,expected_profile_id:b});});
test('outbox stores only desired booleans and merges inverse operations in order',()=>{const owner=outboxOwner(a,b);const one=makeOutboxRecord(owner,c,{seen:true,review_required:true,description:'not stored'},null,'r1',1);const two=makeOutboxRecord(owner,c,{review_required:false,archived:false},one,'r2',2);assert.deepEqual(two.patch,{seen:true,review_required:false,archived:false});assert.equal(two.queuedAt,1);assert.equal(two.revision,'r2');assert.deepEqual([...excludedOutboxIds([two])],[c]);assert.throws(()=>normalizePatch({title:'not stored'}));});
