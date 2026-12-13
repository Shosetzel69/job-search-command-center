import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeDisplayPreferences,validateDisplayPreferences} from '../../shared/display-preferences.mjs';
import {createDisplayPreferenceWriter} from '../src/display-preference-writer.mjs';
import {sanitizeUiState} from '../src/ui-state.mjs';

const defer=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};
test('display preferences preserve ALL/NONE, filters, layout and KPI',()=>{
 const display=normalizeDisplayPreferences({filters:{search:'test',freshness:48,workModes:[],roleSubfamiliesNone:true,contractTypesNone:true,minFit:'70',sort:'publication-desc',pageSize:40,triageOnly:false,seenOnly:true,quick:'b2b'},kpiFilter:'high'});
 assert.deepEqual(validateDisplayPreferences(display),display);
 assert.deepEqual(display.filters.workModes,[]);
 assert.equal(display.filters.roleSubfamiliesNone,true);
 assert.equal(display.filters.contractTypesNone,true);
 assert.equal(display.filters.triageOnly,false);
 assert.equal(display.filters.seenOnly,true);
 assert.equal(display.kpiFilter,'high');
 const defaults=normalizeDisplayPreferences({},48);
 assert.equal(defaults.filters.freshness,48);
 assert.equal(defaults.filters.roleSubfamiliesNone,false);
 assert.equal(defaults.filters.contractTypesNone,false);
 assert.deepEqual(defaults.filters.workModes,['Remote','Hybrid','Onsite']);
});
test('obsolete saved codes fail closed; unsafe request fields rejected',()=>{
 const old=normalizeDisplayPreferences({filters:{roleSubfamilies:['obsolete_role'],contractTypes:['obsolete_contract'],workModes:['obsolete']}});
 assert.equal(old.filters.roleSubfamiliesNone,true);
 assert.equal(old.filters.contractTypesNone,true);
 assert.deepEqual(old.filters.workModes,[]);
 const safe=normalizeDisplayPreferences();
 for(const bad of [{...safe,tenant_id:'other'},{...safe,filters:{...safe.filters,roleSubfamilies:['obsolete']}},{...safe,filters:{...safe.filters,search:'x'.repeat(201)}},{...safe,filters:{...safe.filters,workModes:['Remote','Remote']}},{...safe,filters:{...safe.filters,triageOnly:'true'}},{...safe,kpiFilter:'invalid'}]){
   assert.throws(()=>validateDisplayPreferences(bad),error=>error.status===400);
 }
});
test('serial writer coalesces changes and never writes an older value after the latest',async()=>{
 const gate=defer(),sent=[];
 const writer=createDisplayPreferenceWriter({initial:{v:0},isCurrent:()=>true,send:async value=>{sent.push(value.v);if(value.v===1)await gate.promise;}});
 const a=writer.offer({v:1});writer.offer({v:2});writer.offer({v:3});
 assert.deepEqual(sent,[1]);
 gate.resolve();assert.equal(await a,true);assert.equal(await writer.flush(),true);
 assert.deepEqual(sent,[1,3]);
});
test('save failure is visible and retryable; account switch prevents queued writes',async()=>{
 let fail=true,active=true;const statuses=[],sent=[];
 const writer=createDisplayPreferenceWriter({initial:{v:0},isCurrent:()=>active,onStatus:s=>statuses.push(s),send:async v=>{sent.push(v.v);if(fail)throw Error('offline');}});
 assert.equal(await writer.offer({v:1}),false);assert.equal(statuses.at(-1),'error');
 fail=false;assert.equal(await writer.flush(),true);assert.equal(statuses.at(-1),'saved');
 active=false;assert.equal(await writer.offer({v:2}),false);assert.deepEqual(sent,[1,1]);
 const gate=defer();active=true;
 const later=createDisplayPreferenceWriter({initial:{v:0},isCurrent:()=>active,send:async v=>{sent.push(v.v);await gate.promise;}});
 const pending=later.offer({v:3});later.offer({v:4});active=false;gate.resolve();
 assert.equal(await pending,false);assert.deepEqual(sent,[1,1,3]);
});
test('transient return context accepts only a bounded authenticated owner marker',()=>{
 const owner='11111111-1111-4111-8111-111111111111:22222222-2222-4222-8222-222222222222';
 assert.equal(sanitizeUiState({owner,view:'analysis'}).owner,owner);
 assert.equal(sanitizeUiState({owner:'arbitrary',view:'analysis'}).owner,undefined);
});
