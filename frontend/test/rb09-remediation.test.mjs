import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {translate,displayJobFact,displayEvaluationText} from '../src/ui-language.mjs';
import {quickInfo} from '../src/zapping-model.mjs';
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
 const rows=quickInfo({seniority:'unknown',remoteScope:'Unknown',contractType:'unknown',description:'Lead teams. Deliver projects.',fitMatrix:[{criterion:'contract_type',weight:30,points:30,reason:'MATCH'},{criterion:'work_mode',weight:20,points:20,reason:'MATCH'}]},ro);
 assert.match(rows.at(-1)[1],/Tip contract.*Mod de lucru.*Lead teams/);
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
