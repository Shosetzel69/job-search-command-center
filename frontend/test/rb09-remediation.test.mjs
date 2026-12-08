import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {translate,displayJobFact,displayEvaluationText} from '../src/ui-language.mjs';
import {quickInfo} from '../src/zapping-model.mjs';
import {mobileNavState,formatBuildDate,wholeDescriptionLines,sourceDateFromEpoch} from '../src/rb09-ui-model.mjs';
import {buildJobsPath,archivedBadgePath,exactArchivedBadge} from '../src/job-page-model.mjs';
const main=readFileSync(new URL('../src/main.jsx',import.meta.url),'utf8');
const deck=readFileSync(new URL('../src/zapping.jsx',import.meta.url),'utf8');
test('D3 generated evidence is localized without changing the model',()=>{
 const en=key=>translate('en',key),ro=key=>translate('ro',key);
 assert.equal(displayJobFact('unknown',ro,'seniority'),'Necunoscut');
 assert.equal(displayJobFact('Country',ro,'remoteScope'),'La nivel de tara');
 assert.equal(displayEvaluationText('contract_type: preferinta confirmata',en),'Contract type: Preference confirmed');
 assert.equal(displayEvaluationText('Eligibilitate neconfirmata: ROLE_FAMILY_UNKNOWN',en),'Eligibility unconfirmed: Role classification uncertain');
 assert.equal(displayEvaluationText('Clasificarea rolului nu este confirmata de titlu',en),'Role classification is not confirmed by the title');
 const rows=quickInfo({seniority:'unknown',remoteScope:'Unknown',contractType:'unknown',description:'Lead teams. Deliver projects.',fitMatrix:[{criterion:'contract_type',weight:30,points:30,grade:5,reason:'MATCH'},{criterion:'work_mode',weight:20,points:20,grade:4,reason:'MATCH'}]},ro);
 assert.match(rows.at(-1)[1],/Tip contract.*5\/5.*30%.*Mod de lucru.*4\/5.*20%.*Lead teams/);
 assert.ok(rows.flat().join(' ').split(/\s+/).length<=66);
});
test('D7 archived count uses the same filters and does not display partial counts',()=>{
 const filters={freshness:720,search:'project',workModes:['Remote'],contractTypes:['contract'],minFit:60,quick:'high',sort:'fit-desc'};
 for(const view of ['jobs','archived']){
  const target=view==='archived'?filters:{...filters,minFit:'',quick:'all',seenOnly:false};
  const list=new URL(buildJobsPath({filters:target,view:'archived'}),'https://example.test').searchParams;
  const badge=new URL(archivedBadgePath(filters,view),'https://example.test').searchParams;
  for(const name of new Set([...list.keys(),...badge.keys()]))if(!['limit','prefetch','count_only'].includes(name))assert.deepEqual(badge.getAll(name),list.getAll(name));
 }
 const exact={count_only:true,count_status:'EXACT',order_status:'GLOBAL',next_cursor:null,results:16};
 assert.equal(exactArchivedBadge(exact),16);
 assert.equal(exactArchivedBadge({...exact,count_status:'INCOMPLETE'}),null);
 assert.equal(exactArchivedBadge({...exact,next_cursor:'partial'}),null);
 assert.equal(exactArchivedBadge({...exact,results:0}),0);
});
test('D2/D4/D8/D10 source contracts: action order, explicit focus restoration, single criteria controls, SVG More',()=>{
 assert.ok(deck.indexOf('className="z-actions"')<deck.indexOf('className="z-arrows"'));
 assert.match(deck,/previousFocus\.current=infoTrigger\.current/);
 assert.match(deck,/previousFocus\.current\.isConnected\)previousFocus\.current\.focus\(\)/);
 assert.match(deck,/aria-valuemax=\{100\}/);
 assert.equal((main.match(/className="rb-criteria-save/g)||[]).length,1);
 assert.ok(main.indexOf('className="rb-criteria-save')<main.indexOf('t("retrieveCriteria")'));
 assert.match(main,/<Icon name="more"/);
});

test('D5 desktop grid is bounded by the actual viewport below the toolbar',()=>{
 const css=readFileSync(new URL('../src/index.css',import.meta.url),'utf8');
 assert.match(deck,/grid\.getBoundingClientRect\(\)\.top\+window\.scrollY/);
 assert.match(deck,/window\.innerHeight-top-16/);
 assert.match(css,/height:clamp\(420px,var\(--rb-grid-available,/);
 assert.match(css,/\.zapping-grid>\.z-queue,\.jscc-version-b \.zapping-grid>\.z-facts\{min-height:0;height:100%/);
});

test('R01 numeric evidence survives both locales and long source descriptions',()=>{
 const job={description:'Lead teams across several markets. Deliver projects on time. '+ 'word '.repeat(100),fitMatrix:[{criterion:'contract_type',weight:30,points:30,grade:5,reason:'MATCH'},{criterion:'work_mode',weight:20,points:15,grade:3,reason:'NO_MATCH'},{criterion:'career',weight:50,points:5,grade:1,reason:'NO_MATCH'}]};
 for(const locale of ['ro','en']){
  const rows=quickInfo(job,key=>translate(locale,key));
  assert.match(rows.at(-1)[1],/5\/5 · 30%.*3\/5 · 20%/);
  assert.doesNotMatch(rows.at(-1)[1],/1\/5 · 50%/);
  assert.ok(rows.flat().join(' ').split(/\s+/).length<=66);
 }
});
test('N2 unknown sentinel is localized without losing known non-enumerated values',()=>{
 for(const [locale,other,unknown] of [['ro','Altul','Necunoscut'],['en','Other','Unknown']]){
  const t=key=>translate(locale,key);
  assert.equal(displayJobFact('principal',t,'seniority'),other+': principal');
  assert.equal(displayJobFact('US only',t,'remoteScope'),other+': US only');
  assert.equal(displayJobFact('unknown',t,'remoteScope'),unknown);
 }
});
test('R02 overlay selects More visually while preserving underlying page semantics',()=>{
 for(const view of ['jobs','analysis','applications','archived','criteria','admin']){
  const page=['archived','criteria','admin'].includes(view)?'more':view;
  assert.deepEqual(mobileNavState(view,false),{page,active:page});
  assert.deepEqual(mobileNavState(view,true),{page,active:'more'});
 }
});
test('R03 explicit immutable UTC build date, never substituted with access time',()=>{
 assert.match(formatBuildDate('2026-12-08','en'),/8 Dec 2026/);
 assert.match(formatBuildDate('2026-12-08','ro'),/2026/);
 assert.equal(formatBuildDate(null,'en'),'—');
 assert.equal(formatBuildDate('2026-02-31','en'),'—');
});
test('N1 whole-line budget prioritizes facts and never allocates a fractional line',()=>{
 for(const [available,expected] of [[-1,0],[0,0],[19.6,0],[20.6,1],[59,2],[60,3],[150,4]])assert.equal(wholeDescriptionLines(available,19.6),expected);
 assert.equal(wholeDescriptionLines(150,19.6,2),2);
 assert.equal(wholeDescriptionLines(100,0),0);
});

test('N7 source date is deterministic, missing provenance is unknown and invalid input rejected',()=>{
 assert.equal(sourceDateFromEpoch('1796688000'),'2026-12-08');
 for(const value of [undefined,null,'','invalid','-1','1.5','999999999999'])assert.equal(sourceDateFromEpoch(value),null);
 assert.equal(sourceDateFromEpoch('0'),'1970-01-01');
});
test('N8 seed barrier uses committed render state for both prefetch and refill, not the synchronous ref',()=>{
 assert.match(deck,/setEnd\(!seedCursor&&!seedPending\);setSeedCommitted\(true\)/);
 assert.match(deck,/if\(!seedCommitted\|\|fetching.current\|\|end\)return/);
 assert.match(deck,/if\(seedReady&&seedCommitted&&!end/);
 assert.doesNotMatch(deck,/seedReady&&seeded.current&&!end/);
});
