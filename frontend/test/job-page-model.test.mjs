import test from 'node:test';
import assert from 'node:assert/strict';
import { JOBS_PAGE_SIZE, JOBS_PAGE_SIZES, jobPageSize, buildJobsPath, ignorePageResponse, navigateJobPage, pageRequestKey, scanResultCount, needsPageReload, isSearchProfileConfigured, mergeJobPages, refreshOutcomeNotice, validateJobsPage } from '../src/job-page-model.mjs';

test('canonical job query is bounded, profile-scoped and provider-free', () => {
  const path = buildJobsPath({
    filters:{search:'technical pm',freshness:48,workModes:['Remote']},
    cursor:'cursor-1',
    limit:25,
    prefetch:10,
  });
  assert.match(path, /^\/me\/jobs\?/);
  assert.match(path, /q=technical\+pm/);
  assert.match(path, /freshness_hours=48/);
  assert.match(path, /work_mode=remote/);
  assert.match(path, /cursor=cursor-1/);
  assert.doesNotMatch(path, /provider|retrieve|source/);
});

test('empty onboarding profile does not qualify for job retrieval', () => {
  assert.equal(isSearchProfileConfigured({}), false);
  assert.equal(isSearchProfileConfigured({
    roleFamilies:['PROJECT_DELIVERY_MANAGEMENT'],
    roleSubfamilies:['project_management'],
    targetRegions:['EU'],
  }), true);
});

test('bounded job page validation and append dedupe preserve canonical job identity', () => {
  const page = validateJobsPage({schema_version:'2.0',bounded:true,jobs:[{id:'a'}]});
  assert.equal(page.jobs.length,1);
  assert.deepEqual(mergeJobPages([{id:'a',fit:1}],[{id:'a',fit:2},{id:'b'}]),[{id:'a',fit:2},{id:'b'}]);
});

test('refresh outcome mapping distinguishes reuse, join, start and policy block', () => {
  assert.equal(refreshOutcomeNotice({outcome:'REUSED_CORPUS'}).terminal,true);
  assert.equal(refreshOutcomeNotice({outcome:'JOINED_EXISTING_RUN'}).terminal,false);
  assert.equal(refreshOutcomeNotice({outcome:'STARTED_RUN'}).terminal,false);
  assert.equal(refreshOutcomeNotice({outcome:'BLOCKED_BY_POLICY'}).type,'error');
});
test('pagination supports user-selected 20/30/40 per page without FIT ranking or provider requests', () => {
  assert.equal(JOBS_PAGE_SIZE,20);
  assert.deepEqual(JOBS_PAGE_SIZES,[20,30,40]);
  for(const n of JOBS_PAGE_SIZES){const u=new URL(buildJobsPath({filters:{pageSize:n}}),'https://jscc.example');assert.equal(u.searchParams.get('limit'),String(n));assert.equal(u.searchParams.get('prefetch'),String(n));}
  assert.equal(jobPageSize(39),20);
  for (const [limit,prefetch,expectedLimit,expectedPrefetch] of [[undefined,undefined,20,20],[500,100,40,40],[1,0,1,0]]) {
    const url=new URL(buildJobsPath({limit,prefetch}), 'https://jscc.example');
    assert.equal(url.searchParams.get('limit'),String(expectedLimit));
    assert.equal(url.searchParams.get('prefetch'),String(expectedPrefetch));
    assert.equal(url.searchParams.has('sort_fit'),false);
  }
});

test('cursor context changes whenever visible filters, sort or view change', () => {
  const baseline={filters:{search:'project',freshness:24,workModes:['Remote'],quick:'all',sort:'date'},view:'jobs',kpiFilter:'all'};
  const key=pageRequestKey(baseline);
  for(const modified of [
    {...baseline,view:'review'},
    {...baseline,filters:{...baseline.filters,pageSize:40}},
    {...baseline,kpiFilter:'high'},
    {...baseline,filters:{...baseline.filters,quick:'b2b'}},
    {...baseline,filters:{...baseline.filters,sort:'fit-desc'}},
    {...baseline,filters:{...baseline.filters,search:'architect'}},
    {...baseline,filters:{...baseline.filters,freshness:48}},
  ]) assert.notEqual(pageRequestKey(modified),key);
});

test('GUI-only page-one filters never refetch the existing server result set', () => {
  const serverPath=buildJobsPath({filters:{search:'project',freshness:24,workModes:['Remote']}});
  assert.equal(needsPageReload({page:1,loadedServerPath:serverPath,nextServerPath:serverPath}),false);
  assert.equal(needsPageReload({page:2,loadedServerPath:serverPath,nextServerPath:serverPath}),true);
  assert.equal(needsPageReload({page:1,loadedServerPath:serverPath,nextServerPath:buildJobsPath({filters:{search:'architect'}})}),true);
  assert.equal(needsPageReload({page:1,loadedServerPath:'',nextServerPath:serverPath}),true);
});

test('B1: ignored in-flight Next response restores idle pagination after page-1 GUI change', () => {
  const context='jobs:all';
  let page={nextCursor:'next-1',loading:false,loadingMore:true,results:20};
  let updates=0;
  const setPage=update => {page=update(page);updates++;};
  for (const currentContext of ['jobs:high-fit','jobs:kpi-remote','review:all']) {
    page={...page,loadingMore:true};
    assert.equal(ignorePageResponse({
      requestSerial:7,currentSerial:7,append:true,
      navigationContext:context,currentContext,
    },setPage),true);
    assert.equal(page.loading,false);
    assert.equal(page.loadingMore,false);
    assert.equal(page.nextCursor,'next-1');
    assert.equal(Boolean(page.loading||page.loadingMore||!page.nextCursor),false,'Next must be enabled again');
  }
  assert.equal(updates,3);
  assert.equal(ignorePageResponse({
    requestSerial:7,currentSerial:8,append:true,
    navigationContext:context,currentContext:'review:all',
  },setPage),true);
  assert.equal(updates,3,'old request must not clear a newer request loading state');
  assert.equal(ignorePageResponse({
    requestSerial:8,currentSerial:8,append:true,
    navigationContext:context,currentContext:context,
  },setPage),false);
  assert.equal(ignorePageResponse({
    requestSerial:8,currentSerial:8,append:false,
    navigationContext:context,currentContext:'review:all',
  },setPage),true);
  assert.equal(updates,4);
});

test('N5: Next, Previous and Next use stable cursor history, without appending', async () => {
  let page=1,history=[null];
  const requested=[];
  const load=async cursor=>{requested.push(cursor);return {jobs:[{id:String(requested.length)}]};};
  const next=async nextCursor=>{
    const outcome=await navigateJobPage({direction:'next',page,history,nextCursor,load});
    assert.equal(outcome.outcome,'loaded');
    page=outcome.page;history=outcome.history;
  };
  const previous=async()=>{
    const outcome=await navigateJobPage({direction:'previous',page,history,load});
    assert.equal(outcome.outcome,'loaded');
    page=outcome.page;history=outcome.history;
  };
  await next('after-20');
  assert.equal(page,2);
  assert.deepEqual(history,[null,'after-20']);
  await next('after-40');
  assert.equal(page,3);
  assert.deepEqual(history,[null,'after-20','after-40']);
  await previous();
  assert.equal(page,2);
  await previous();
  assert.equal(page,1);
  await next('after-20');
  assert.equal(page,2);
  assert.deepEqual(requested,['after-20','after-40','after-20',null,'after-20']);
  assert.deepEqual(history,[null,'after-20','after-40']);
});

test('N5: expired, ignored, invalid and failed navigation do not commit a page change', async () => {
  const state={page:2,history:[null,'cursor-20'],nextCursor:'cursor-40'};
  for(const [response,expected] of [
    [{restarted:true},'restarted'],
    [{ignored:true},'ignored'],
  ]){
    const result=await navigateJobPage({
      direction:'next',page:state.page,history:state.history,nextCursor:state.nextCursor,
      load:async cursor=>{assert.equal(cursor,'cursor-40');return response;},
    });
    assert.deepEqual(result,{outcome:expected});
    assert.deepEqual(state.history,[null,'cursor-20']);
  }
  const error=new Error('network failure');
  await assert.rejects(()=>navigateJobPage({
    direction:'previous',page:state.page,history:state.history,
    load:async cursor=>{assert.equal(cursor,null);throw error;},
  }),err=>err===error);
  assert.deepEqual(await navigateJobPage({
    direction:'previous',page:1,history:[null],load:async()=>{throw new Error('must not fetch');},
  }),{outcome:'unavailable'});
  assert.deepEqual(await navigateJobPage({
    direction:'next',page:1,history:[null],nextCursor:null,load:async()=>{throw new Error('must not fetch');},
  }),{outcome:'unavailable'});
  assert.deepEqual(state.history,[null,'cursor-20']);
});

test('N5: context-ignored navigation settles loading without moving page', async () => {
  let page={nextCursor:'next-1',loading:false,loadingMore:true,results:20};
  const setPage=update=>{page=update(page);};
  const result=await navigateJobPage({
    direction:'next',page:1,history:[null],nextCursor:'next-1',
    load:async()=>({
      ignored:ignorePageResponse({
        requestSerial:7,currentSerial:7,append:true,
        navigationContext:'jobs:all',currentContext:'jobs:high-fit',
      },setPage),
    }),
  });
  assert.equal(result.outcome,'ignored');
  assert.equal(page.loadingMore,false);
  assert.equal(page.nextCursor,'next-1');
});

test('bounded exact count never publishes stale, partial or looping scans',async()=>{
  const basis='a'.repeat(64),anchor='2026-11-15T14:30:00.000Z';
  const response=(results,next_cursor,count_basis=basis)=>({count_only:true,results,next_cursor,count_basis,generated_at:anchor});
  let calls=0;
  const total=await scanResultCount({basis,anchor,load:async cursor=>{calls++;return cursor?response(17,null):response(40,'next');}});
  assert.equal(total,57);assert.equal(calls,2);
  assert.equal(await scanResultCount({basis,anchor,maxBatches:1,load:async()=>response(40,'next')}),null);
  assert.equal(await scanResultCount({basis,anchor,load:async()=>response(5,null,'b'.repeat(64))}),null);
  assert.equal(await scanResultCount({basis,anchor,load:async()=>response(40,'same')}),null);
  const url=new URL(buildJobsPath({filters:{pageSize:30,quick:'b2b'},view:'review',countOnly:true,asOf:anchor,countBasis:basis}),'https://example.test');
  assert.equal(url.searchParams.get('limit'),'30');
  assert.equal(url.searchParams.get('result_view'),'review');
  assert.equal(url.searchParams.get('quick'),'b2b');
  assert.equal(url.searchParams.get('count_only'),'true');
  assert.equal(url.searchParams.get('sort'),'fit');
  assert.equal(url.searchParams.get('dir'),'desc');
  const sorted=new URL(buildJobsPath({filters:{pageSize:20,sort:'title-asc'},view:'jobs',countOnly:true,asOf:anchor,countBasis:basis}),'https://example.test');
  assert.equal(sorted.searchParams.get('sort'),'title');
  assert.equal(sorted.searchParams.get('dir'),'asc');
});


test('interactive page fetch can disable synchronous extra FIT work for all page sizes',()=>{
  for(const size of JOBS_PAGE_SIZES){
    const url=new URL(buildJobsPath({filters:{pageSize:size},limit:size,prefetch:0,view:'jobs'}),'https://example.test');
    assert.equal(url.searchParams.get('limit'),String(size));
    assert.equal(url.searchParams.get('prefetch'),'0');
  }
});

test('count scan stops after cancellation while a batch is in flight',async()=>{
  const basis='a'.repeat(64),anchor='2026-11-15T14:30:00.000Z';
  let current=true,calls=0;
  const result=await scanResultCount({basis,anchor,isCurrent:()=>current,load:async()=>{
    calls++;current=false;
    return {count_only:true,count_basis:basis,generated_at:anchor,results:40,next_cursor:'next'};
  }});
  assert.equal(result,null);
  assert.equal(calls,1);
});

test('P4 explicit all vs none is encoded in the server-bound query',()=>{
 const all=new URL(buildJobsPath({filters:{workModes:['Remote','Hybrid','Onsite'],roleSubfamilies:[],contractTypes:[]},view:'jobs'}),'https://jscc.test');
 assert.equal(all.searchParams.has('empty_role_subfamilies'),false);
 assert.equal(all.searchParams.has('empty_contract_types'),false);
 const none=new URL(buildJobsPath({filters:{workModes:[],roleSubfamilies:[],contractTypes:[],roleSubfamiliesNone:true,contractTypesNone:true},view:'jobs'}),'https://jscc.test');
 assert.equal(none.searchParams.get('empty_modes'),'true');
 assert.equal(none.searchParams.get('empty_role_subfamilies'),'true');
 assert.equal(none.searchParams.get('empty_contract_types'),'true');
});

test('P4 W2 uses global server view for manual review and archived jobs',()=>{
  for(const view of ['jobs','analysis','archived']){
    const url=new URL(buildJobsPath({filters:{pageSize:20,sort:'publication-desc'},view}),'https://jscc.test');
    assert.equal(url.searchParams.get('result_view'),view);
    assert.equal(url.searchParams.has('include_archived'),false);
    assert.equal(url.searchParams.get('sort'),'publication');
  }
  const unknown=new URL(buildJobsPath({filters:{unknownFamily:true,sort:'fit-desc',pageSize:20},view:'jobs'}),'https://jscc.test');
  assert.deepEqual(unknown.searchParams.getAll('role_family'),['UNKNOWN']);
  const known=new URL(buildJobsPath({filters:{unknownFamily:false,sort:'fit-desc',pageSize:20},view:'jobs'}),'https://jscc.test');
  assert.equal(known.searchParams.has('role_family'),false);
});


test('U2: first-page response cannot publish after search, filter, sort or view changes',()=>{
  const original={filters:{search:'architect',pageSize:20,sort:'fit-desc',workModes:['Remote']},view:'jobs',kpiFilter:'all'};
  const navigationContext=pageRequestKey(original);
  const changed=[{...original,filters:{...original.filters,search:'developer'}},{...original,filters:{...original.filters,workModes:['Hybrid']}},{...original,filters:{...original.filters,sort:'title-asc'}},{...original,view:'analysis'},{...original,kpiFilter:'remote'}];
  for(const scope of changed){
    let state={loading:true,loadingMore:false};
    assert.equal(ignorePageResponse({requestSerial:9,currentSerial:9,navigationContext,currentContext:pageRequestKey(scope)},update=>{state=update(state);}),true);
    assert.equal(state.loading,false);
  }
  assert.equal(ignorePageResponse({requestSerial:9,currentSerial:9,navigationContext,currentContext:navigationContext},()=>assert.fail('current response must not be cleared')),false);
});

 test('triage has independent server scope and preserves list and KPI contracts',()=>{
 const filters={triageOnly:true,workModes:['Remote']};
 const query=new URL(buildJobsPath({filters,view:'jobs',kpiFilter:'high'}),'https://jscc.example');
 assert.equal(query.searchParams.get('result_view'),'triage');assert.equal(query.searchParams.get('kpi'),'high');
 assert.equal(new URL(buildJobsPath({filters:{...filters,triageOnly:false},view:'jobs'}),'https://jscc.example').searchParams.get('result_view'),'jobs');
 assert.equal(new URL(buildJobsPath({filters,view:'analysis'}),'https://jscc.example').searchParams.get('result_view'),'analysis');
 assert.notEqual(pageRequestKey({filters,view:'jobs'}),pageRequestKey({filters:{...filters,triageOnly:false},view:'jobs'}));
 });

test('seen filter is a separate server scope only in Jobs/List',()=>{const filters={seenOnly:true,triageOnly:false};const url=(view,patch={})=>new URL(buildJobsPath({view,filters:{...filters,...patch}}),'https://jscc.example').searchParams.get('result_view');assert.equal(url('jobs'),'seen');assert.equal(url('jobs',{triageOnly:true}),'triage');assert.equal(url('analysis'),'analysis');assert.notEqual(pageRequestKey({filters,view:'jobs'}),pageRequestKey({filters:{...filters,seenOnly:false},view:'jobs'}));});
