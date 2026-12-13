import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import {normalizeDisplayPreferences} from '../../shared/display-preferences.mjs';
import {createDisplayPreferenceWriter} from '../src/display-preference-writer.mjs';

const main=readFileSync(new URL('../src/main.jsx',import.meta.url),'utf8');
const sourceStart=main.indexOf('  const loadData=useCallback(');
const sourceEnd=main.indexOf('\n  const handleCredential=useCallback(',sourceStart);
assert.ok(sourceStart>0 && sourceEnd>sourceStart,'loadData function must exist');

function deferred(){
 let resolve,reject;
 const promise=new Promise((res,rej)=>{resolve=res;reject=rej;});
 return {promise,resolve,reject};
}

function harness({displayOwner=null,display=null}={}){
 const sessionGenerationRef={current:1}, filtersRef={current:{freshness:24,workModes:['Remote']}};
 const state={applications:[],criteria:null,filters:null,status:null,jobLoads:[],firstRequests:[]};
 const displayOwnerRef={current:displayOwner},displayWriterRef={current:null},activeKpiRef={current:'all'};
 const pending=new Map();
 const fetchJson=(path,token)=>{
   if(token==='A'){
     const d=deferred();
     pending.set(path,d);
     return d.promise;
   }
   if(token==='B'){
     if(path==='/me/ui-preferences')return Promise.resolve(display);
     if(path==='/applications')return Promise.resolve({applications:[{title:'B Application',company:'B Co'}]});
     if(path==='/me/preferences')return Promise.resolve({preferences:{owner:'B',freshness:48}});
   }
   throw Error('unexpected fetch: '+path+' '+token);
 };
 const bindings={
   sessionGenerationRef,filtersRef,fetchJson,displayOwnerRef,displayWriterRef,activeKpiRef,normalizeDisplayPreferences,createDisplayPreferenceWriter,
   setKpiFilter:value=>{activeKpiRef.current=value;},setDisplaySaveStatus:()=>{},
   useCallback:fn=>fn,
   setDataState:value=>{state.status=value;},
   validateContract:()=>{},
   criteriaFromConfig:payload=>({freshness:payload?.preferences?.freshness??24,owner:payload?.preferences?.owner}),
   ALL_WORK_MODES:['Remote','Hybrid','Onsite'],
   normalizeApplication:app=>app,
   normalizeSource:source=>source,
   setApplications:apps=>{state.applications=apps;},
   setSources:()=>{},setSourceCategories:()=>{},
   setRunStatus:()=>{},setRunHistory:()=>{},
   setCanonicalConfig:()=>{},
   setSavedCriteria:criteria=>{state.criteria=criteria;},
   setDraftCriteria:()=>{},
   setFilters:filters=>{state.filters=filters;filtersRef.current=filters;},
   loadJobsPage:async(token,criteria,filters)=>{state.jobLoads.push(token);state.firstRequests.push({filters,kpi:activeKpiRef.current});return {jobs:[]};},
 };
 const loadData=vm.runInNewContext(main.slice(sourceStart,sourceEnd)+'\nloadData;',bindings);
 return {loadData,state,pending,sessionGenerationRef,displayOwnerRef,displayWriterRef};
}

test('H1: user A delayed applications/preferences after logout and B login never overwrite B',async()=>{
 const h=harness();
 const a=h.loadData('A','USER',1);
 assert.equal(h.state.status.status,'loading');
 h.sessionGenerationRef.current=2; // logout invalidates the old account before network reply
 h.state.applications=[];h.state.filters=null;h.state.criteria=null;
 h.sessionGenerationRef.current=3; // B authenticates
 await h.loadData('B','USER',3);
 assert.equal(h.state.applications[0].title,'B Application');
 assert.equal(h.state.criteria.owner,'B');
 assert.deepEqual(h.state.jobLoads,['B']);
 h.pending.get('/applications').resolve({applications:[{title:'SECRET A',company:'A Co'}]});
 h.pending.get('/me/preferences').resolve({preferences:{owner:'A',freshness:30}});
 assert.equal(await a,null);
 assert.equal(h.state.applications[0].title,'B Application');
 assert.equal(h.state.criteria.owner,'B');
 assert.deepEqual(h.state.jobLoads,['B']);
 assert.equal(h.state.status.status,'ready');
});

test('H1: stale account errors after logout do not overwrite the new session error/status',async()=>{
 const h=harness();
 const a=h.loadData('A','USER',1);
 h.sessionGenerationRef.current=2;
 await h.loadData('B','USER',2);
 h.pending.get('/applications').reject(Error('old account request failed'));
 assert.equal(await a,null);
 assert.equal(h.state.status.status,'ready');
 assert.equal(h.state.criteria.owner,'B');
});

test('H1: session epoch is checked at authentication, data and listing commit boundaries',()=>{
 const auth=main.slice(main.indexOf('const handleCredential=useCallback('),main.indexOf('const retryData=useCallback('));
 const clear=main.slice(main.indexOf('const clearData=useCallback('),main.indexOf('const loadJobsPage=useCallback('));
 const jobs=main.slice(main.indexOf('const loadJobsPage=useCallback('),main.indexOf('const loadData=useCallback('));
 assert.match(auth,/generation=\+\+sessionGenerationRef\.current/);
 assert.match(auth,/clearData\(\); \/\/ synchronous invalidation/);
 assert.match(auth,/if\(generation!==sessionGenerationRef\.current\)return/);
 assert.match(clear,/sessionGenerationRef\.current\+=1/);
 assert.match(jobs,/if\(generation!==sessionGenerationRef\.current\)return \{ignored:true\}/);
});

test('515 authenticated hydration applies saved filters and KPI before the first jobs request',async()=>{
 const saved=normalizeDisplayPreferences({filters:{search:'release manager',workModes:['Remote'],contractTypesNone:true,minFit:'70'},kpiFilter:'remote'});
 const owner={generation:1,userId:'user-b',profileId:'profile-b'};
 const h=harness({displayOwner:owner,display:{schema_version:'1.0',user_id:'user-b',profile_id:'profile-b',search_profile_id:'search-b',display:saved}});
 await h.loadData('B','USER',1);
 assert.equal(JSON.stringify(h.state.firstRequests[0].filters),JSON.stringify(saved.filters));
 assert.equal(h.state.firstRequests[0].kpi,'remote');
 assert.ok(h.displayWriterRef.current);
});
test('515 rejects stale account preference response before the first list request',async()=>{
 const h=harness({displayOwner:{generation:1,userId:'user-b',profileId:'profile-b'},display:{schema_version:'1.0',user_id:'user-a',profile_id:'profile-a',search_profile_id:'search-a',display:null}});
 await assert.rejects(h.loadData('B','USER',1),/account changed/);
 assert.equal(h.state.jobLoads.length,0);
 assert.equal(h.displayWriterRef.current,null);
});
