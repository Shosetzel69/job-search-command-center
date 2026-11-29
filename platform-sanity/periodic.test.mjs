import test from 'node:test';
import assert from 'node:assert/strict';
import {collectPeriodic,windows} from './periodic.mjs';
const now='2026-11-29T02:00:00Z',sha='a'.repeat(40),ref='https://github.com/Shosetzel69/job-search-discovery/issues/49#issuecomment-7205251878';
const base={scope:'DEV',evaluated_at:now,main_sha:sha,records:[],history:[]};
const r=(extra={})=>({scope:'DEV',control_id:'S24',predicate:'workspace_capacity',resource:'jscc-dev-workspace-manager',observed_at:'2026-11-26T12:00:00Z',outcome:'PASS',complete:true,refs:[ref],...extra});
const run=(records=[],extra={})=>collectPeriodic({...base,records,...extra}),get=(x,id='S24')=>x.controls.find(c=>c.control_id===id);
const trend=(extra={})=>r({control_id:'S27',predicate:'metered_cost_period',resource:'jscc-dev',coverage_start:'2026-11-01T00:00:00Z',coverage_end:'2026-11-29T00:00:00Z',observed_at:now,...extra});
test('period windows, including ISO week year and zero completed days',()=>{
 const w=windows(now);assert.equal(w.daily.period,'2026-11-29');assert.equal(w.weekly.period,'2026-W48');assert.equal(w.monthly.period,'2026-11');assert.equal(w.quarterly.period,'2026-Q4');assert.equal(w.daily.trend_start,'2026-11-28T00:00:00.000Z');assert.equal(w.weekly.trend_start,'2026-11-23T00:00:00.000Z');assert.equal(w.monthly.trend_end,'2026-11-29T00:00:00.000Z');assert.equal(windows('2027-01-01T01:00:00Z').weekly.period,'2026-W53');assert.equal(windows('2027-01-01T01:00:00Z').monthly.trend_start,windows('2027-01-01T01:00:00Z').monthly.trend_end);assert.throws(()=>windows('2026-02-30T00:00:00Z'));
});
test('all 17 periodic controls, no missing evidence converted to PASS',()=>{
 const a=run();assert.equal(a.controls.length,17);assert.equal(a.counts.UNKNOWN,17);assert.equal(a.platform.controls.length,32);assert.deepEqual(a.windows.map(w=>w.control_ids.length),[5,4,4,4]);assert.equal(a.automation_enabled,false);assert.equal(a.cost_incremental,'UNKNOWN');assert.equal(a.periodic_status,'UNKNOWN');
});
test('admit fresh exact-scope evidence; preserve warning, stale and missing',()=>{
 assert.equal(get(run([r()])).status,'PASS');assert.equal(get(run([r({outcome:'WARN'})])).status,'WARN');assert.equal(get(run([r({outcome:'FAIL'})])).status,'WARN');
 for(const [rec,reason] of [[r({observed_at:'2026-11-01T00:00:00Z'}),'STALE'],[r({observed_at:'2026-11-30T00:00:00Z'}),'INVALID_OR_FUTURE_TIME'],[r({complete:false}),'TRUNCATED'],[r({outcome:'UNAVAILABLE',reason:'FORBIDDEN'}),'FORBIDDEN'],[r({outcome:'UNAVAILABLE',reason:'TIMEOUT'}),'TIMEOUT'],[r({outcome:'UNAVAILABLE',reason:'NOT_FOUND'}),'NOT_FOUND'],[r({reason:'MISSING'}),'INVALID_OUTCOME_REASON']]){const a=run([rec]);assert.equal(get(a).status,'UNKNOWN');assert.equal(a.source_diagnostics[0].reason,reason);assert.deepEqual(a.source_diagnostics[0].refs,[ref]);}
 assert.equal(get(run([r(),r({complete:false})])).status,'UNKNOWN');assert.equal(get(run([r(),r({outcome:'FAIL'})])).status,'WARN');
});
test('trend windows, matching cost and denominator, no proxy or partial PASS',()=>{
 assert.equal(get(run([trend()]),'S27').status,'UNKNOWN');assert.equal(get(run([trend(),trend({predicate:'unit_cost_denominator'})]),'S27').status,'PASS');
 for(const t of [trend({coverage_start:undefined,coverage_end:undefined}),trend({coverage_start:'2026-11-02T00:00:00Z'}),trend({coverage_start:'2026-10-31T00:00:00Z'}),trend({coverage_end:'2026-11-28T00:00:00Z'}),trend({coverage_end:'2026-11-30T00:00:00Z'})]){const a=run([t]);assert.equal(get(a,'S27').status,'UNKNOWN');assert.equal(a.source_diagnostics[0].reason,'INCOMPLETE_WINDOW');}
});
test('history is not current evidence; D16 is advisory here, strict in engine',()=>{
 const a=run([],{history:[{scope:'DEV',control_id:'S24',finding:'F19',recorded_at:'2026-11-26T23:05:56Z',ref}]});assert.equal(get(a).status,'UNKNOWN');assert.equal(a.history[0].disposition,'HISTORICAL_CONTEXT_ONLY');assert.equal(get(a,'S30').status,'UNKNOWN');
});
test('reject foreign scope, unknown predicate, raw/secret fields and forged snapshot record',()=>{
 for(const v of [r({scope:'PROD'}),r({resource:'jscc-prod'}),r({predicate:'fake'}),r({control_id:'S01'}),r({refs:[ref+'?token=SECRET']}),r({secret:'SECRET'}),r({control_id:'S16',resource:'github-dev',predicate:'snapshot_freshness'})])assert.throws(()=>run([v]));
 assert.throws(()=>run([],{scope:'TEST'}));assert.throws(()=>run([],{main_sha:'notsha'}));
});
test('snapshot freshness only, no global PASS',()=>{
 const s={scope:'DEV',digest_verified:true,run:{id:1,path:'.github/workflows/project-sanity.yml',head_sha:sha,status:'completed',conclusion:'success',updated_at:now,repository:{full_name:'Shosetzel69/job-search-command-center'}},artifact:{id:2,name:'current-project-state',expired:false,digest:'sha256:'+'b'.repeat(64),expires_at:'2026-12-28T00:00:00Z',workflow_run:{id:1,head_sha:sha}},snapshot:{repository:'Shosetzel69/job-search-command-center',generated_at:now,status:'PASS',release:null}};
 const a=run([],{chat_snapshot:s});assert.equal(get(a,'S16').status,'PASS');assert.equal(a.counts.PASS,1);assert.equal(a.counts.UNKNOWN,16);assert.equal(a.periodic_status,'UNKNOWN');assert.equal(get(run([],{chat_snapshot:{...s,digest_verified:false}}),'S16').status,'UNKNOWN');assert.equal(get(run([],{chat_snapshot:{...s,artifact:{...s.artifact,expired:true}}}),'S16').status,'UNKNOWN');
});

test('snapshot diagnostics agree with stale and future evidence verdicts',()=>{
 const make=at=>({scope:'DEV',digest_verified:true,run:{id:1,path:'.github/workflows/project-sanity.yml',head_sha:sha,status:'completed',conclusion:'success',updated_at:at,repository:{full_name:'Shosetzel69/job-search-command-center'}},artifact:{id:2,name:'current-project-state',expired:false,digest:'sha256:'+'b'.repeat(64),expires_at:'2026-12-28T00:00:00Z',workflow_run:{id:1,head_sha:sha}},snapshot:{repository:'Shosetzel69/job-search-command-center',generated_at:at,status:'PASS',release:null}});
 for(const [at,reason] of [['2026-11-27T00:00:00Z','STALE'],['2026-11-30T00:00:00Z','INVALID_OR_FUTURE_TIME']]){const a=run([],{chat_snapshot:make(at)});assert.equal(get(a,'S16').status,'UNKNOWN');assert.equal(a.source_diagnostics[0].disposition,'UNAVAILABLE');assert.equal(a.source_diagnostics[0].reason,reason);assert.equal(a.source_diagnostics[0].refs.length,1);}
});
