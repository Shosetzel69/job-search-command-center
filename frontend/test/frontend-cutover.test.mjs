import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { translate } from '../src/ui-language.mjs';

const main = readFileSync(new URL('../src/main.jsx', import.meta.url), 'utf8');
const admin = readFileSync(new URL('../src/admin-shell.jsx', import.meta.url), 'utf8');
const staticFrontend = readFileSync(new URL('../../command-api/src/static-frontend.js', import.meta.url), 'utf8');

test('ATC-489-06 frontend uses canonical profile APIs instead of legacy job/run adapters', () => {
  assert.match(main, /\/me\/preferences/);
  assert.match(main, /\/me\/refresh/);
  assert.match(main, /\/admin\/refresh/);
  assert.match(main, /buildJobsPath/);
  assert.doesNotMatch(main, /fetchJson\('\/data\/jobs\.json/);
  assert.doesNotMatch(main, /commandApi\('\/commands\/run/);
});

test('profile jobs are bounded and paginated in the UI', () => {
  assert.match(main, /nextCursor/);
  assert.match(main, /loadMoreJobs/);
  assert.match(main, /t\('pageNavigation'\)/);
  for(const key of ['pageNavigation','previous','next','results','onPage']) for(const lang of ['en','ro']) assert.notEqual(translate(lang,key),'—');
  assert.match(main, /aria-label=\{t\('previous'\)\}/);
  assert.match(main, /aria-label=\{t\('next'\)\}/);
  assert.match(main, /t\('results'\).*t\('onPage'\)/);
});

test('global result filters preserve next/previous pagination on empty matches', () => {
  assert.match(main, /t\('globalFilters'\)/);
  assert.match(main, /t\('emptyPage'\)/);
  assert.match(main, /onClick=\{onNext\}/);
  assert.ok(main.includes('paginate&&<div className="hidden md:block">{controls("sus")}'));
  assert.ok(main.includes("paginate&&controls('jos')"));
  assert.doesNotMatch(main, /Incarca mai multe/);
});

test('N2/N4: stale cursor is announced once and page has one live region', () => {
  const table=main.slice(main.indexOf('function JobTable('),main.indexOf('function ErrorPanel('));
  assert.ok(table.length>0);
  assert.equal((table.match(/aria-live="polite"/g)||[]).length,1);
  assert.ok(table.includes("{page}/{totalPages??'?'}"));
  assert.ok(table.includes('value={pageSize}'));
  assert.equal((main.match(/notify\('Cursorul a expirat; lista a fost reluata de la pagina 1\.'\,'info'\)/g)||[]).length,2);
  assert.equal((main.match(/const transition=await navigateJobPage\(/g)||[]).length,2);
});

test('new profiles receive onboarding without forced Retrieve', () => {
  assert.match(main, /OnboardingPanel/);
  assert.match(main, /t\("onboardingNote"\)/);
  assert.match(main, /isSearchProfileConfigured/);
});

test('Mobile V1 keeps one responsive React product with compact navigation and full-screen details', () => {
  assert.match(main, /BottomNav/);
  assert.match(main, /md:hidden/);
  assert.match(main, /fixed inset-0 z-\[60\]/);
  assert.match(main, /t\('details'\)/);
  assert.match(main, /t\('analysis'\)/);
  assert.match(main, /t\('openJob'\)/);
  assert.match(main, /t\('archive'\)/);
});

test('Admin compact logs use cards instead of horizontal scrolling as the primary compact interaction', () => {
  assert.match(admin, /space-y-2 md:hidden/);
  assert.match(admin, /hidden overflow-hidden rounded-xl border border-slate-200 bg-white md:block/);
});

test('static frontend leaves canonical multiuser endpoints to Command API', () => {
  assert.match(staticFrontend, /'\/me\/'/);
  assert.match(staticFrontend, /'\/admin\/'/);
  assert.match(staticFrontend, /'\/applications\/'/);
});

test('R6 evaluation requests carry the bounded scan cursor without altering profile or search',()=>{
  const start=main.indexOf("const path='/me/evaluation/advance'");
  const end=main.indexOf('timer=setTimeout(step,150);return',start);
  assert.ok(start>=0&&end>start,'evaluation polling effect must exist');
  const effect=main.slice(start,end);
  assert.match(effect,/scan_cursor='\+encodeURIComponent\(state\.cursor\)/);
  assert.match(effect,/commandApi\(path,auth\.token,\{method:'POST',signal:controller\.signal\}\)/);
  assert.match(effect,/evaluationPollTransition\(state,result\);state=next\.state/);
  assert.match(effect,/if\(!isCurrent\(\)\)return/);
  assert.match(effect,/await loadJobsPage\(auth\.token,savedCriteria,filtersRef\.current,\{generation\}\)/);
  assert.match(effect,/page\?\.order_status==='GLOBAL'&&page\.count_status==='EXACT'&&page\.pending===0/);
  assert.match(effect,/timer=setTimeout\(step,next\.delay\)/);
  assert.doesNotMatch(effect,/\/me\/(?:refresh|preferences)|\/admin\/refresh/);
});
