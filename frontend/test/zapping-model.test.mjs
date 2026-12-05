import test from 'node:test';
import assert from 'node:assert/strict';
import {zappingGesture,appendUniqueCards,cardPatch,quickInfo} from '../src/zapping-model.mjs';
test('swipes navigate only; vertical gesture has no action',()=>{assert.equal(zappingGesture(-100,0),'next');assert.equal(zappingGesture(100,0),'previous');assert.equal(zappingGesture(0,-100),null);assert.equal(zappingGesture(100,100),null);});
test('hide and save are explicit reversible operations',()=>{assert.deepEqual(cardPatch('next'),{seen:true});assert.deepEqual(cardPatch('hide'),{archived:true,review_required:false,seen:true});assert.deepEqual(cardPatch('save',{review_required:true}),{review_required:false,archived:false,seen:true});});
test('refill does not duplicate history',()=>{assert.deepEqual(appendUniqueCards([{id:'a'}],[{id:'a'},{id:'b'},{id:'b'}]).map(x=>x.id),['a','b']);});
test('info text is bounded for both languages',()=>{const long='word '.repeat(100);const rows=quickInfo({compensation:long,seniority:long,contractType:long,remoteScope:long,eligibilityReason:long,pros:[long,long]},x=>x);assert.ok(rows.flat().join(' ').split(/\s+/).length<=80);});
