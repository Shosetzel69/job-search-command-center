import test from 'node:test';
import assert from 'node:assert/strict';
import {LANGUAGE_KEY,readLanguage,saveLanguage,translate,messages,triageGesture,triageCandidates,triagePreview,triageProgress,boundedFitWeight,sourcePage,runStatusKey,contractLabelKey,sourceCategoryLabel,referenceLabel,localizeLocation,roleFamilyLabel} from '../src/ui-language.mjs';
test('English is the default and explicit language persists',()=>{
 const values=new Map();
 const storage={getItem:key=>values.get(key),setItem:(key,value)=>values.set(key,value)};
 assert.equal(readLanguage(storage),'en');assert.equal(saveLanguage(storage,'ro'),'ro');assert.equal(values.get(LANGUAGE_KEY),'ro');assert.equal(readLanguage(storage),'ro');
 assert.equal(saveLanguage(storage,'invalid'),'en');assert.equal(readLanguage(storage),'en');
 assert.equal(readLanguage({getItem(){throw Error('disabled')}}),'en');
});
test('dictionary has both languages and fallback is deterministic',()=>{
 for(const key of Object.keys(messages)){assert.ok(translate('en',key));assert.ok(translate('ro',key));assert.equal(translate('invalid',key),translate('en',key));}
 assert.equal(translate('en','jobs'),'Jobs');assert.equal(translate('ro','jobs'),'Joburi');assert.equal(translate('ro','missing'),'—');
});
test('gesture classification rejects short and diagonal gestures',()=>{
 assert.equal(triageGesture(100,10),'review');assert.equal(triageGesture(-100,10),'archive');assert.equal(triageGesture(10,-100),'details');assert.equal(triageGesture(20,0),null);assert.equal(triageGesture(100,100),null);assert.equal(triageGesture(0,100),null);
});


test('triage queue excludes reviewed, archived and application rows without reordering',()=>{
 const rows=[{id:'reviewed',reviewRequired:true},{id:'first'},{id:'archived',archivedAt:'date'},{id:'application',isApplication:true},{id:'second'},{}];
 assert.deepEqual(triageCandidates(rows).map(x=>x.id),['first','second']);
});
test('gesture preview does not dispatch until existing commit threshold',()=>{
 assert.equal(triagePreview(30,2),'review');assert.equal(triageGesture(30,2),null);
 assert.equal(triagePreview(-30,2),'archive');assert.equal(triagePreview(2,-30),'details');
 assert.equal(triagePreview(30,30),null);assert.equal(triagePreview(0,50),null);
});

test('weight editor clamps total to 100 and increments by five',()=>{
 const weights={a:{weight:35},b:{weight:60}};
 assert.equal(boundedFitWeight(weights,'a',50),40);
 assert.equal(boundedFitWeight(weights,'a',-5),0);
 assert.equal(boundedFitWeight(weights,'a',33),35);
});
test('source paging and status presentation retain full source set',()=>{
 const rows=Array.from({length:43},(_,i)=>i);
 assert.deepEqual(sourcePage(rows,3),{page:3,total:3,rows:[40,41,42]});
 assert.equal(sourcePage(rows,10).page,3);
 assert.equal(translate('en',runStatusKey('completed_with_errors')),'Completed with errors');
 assert.equal(translate('ro',contractLabelKey('temporary')),'Temporar');
});

test('controlled labels translate without rewriting custom category values',()=>{
 assert.equal(sourceCategoryLabel('Servicii IT si consultanta','en'),'IT services and consulting');
 assert.equal(sourceCategoryLabel('My custom category','en'),'My custom category');
 assert.equal(referenceLabel('regions',{code:'EU',label:'Uniunea Europeana'},'en'),'European Union');
 assert.equal(referenceLabel('regions',{code:'EU',label:'My label'},'en'),'My label');
 assert.equal(localizeLocation('Athens, Grecia',{GR:'Grecia'},'en'),'Athens, Greece');
});

test('triage progress treats removed archive and review rows consistently',()=>{
 assert.deepEqual(triageProgress(['a','b','c'],[]),{current:1,total:3});
 assert.deepEqual(triageProgress(['b','c'],['a']),{current:2,total:3});
 assert.deepEqual(triageProgress(['a','b','c'],['a']),{current:2,total:3});
 assert.deepEqual(triageProgress([],['a','b','c']),{current:3,total:3});
 assert.deepEqual(triageProgress([],[]),{current:0,total:0});
});

test('known scope and family labels are localized without changing codes',()=>{assert.equal(roleFamilyLabel('PRODUCT_AGILE','ro'),'Produs si Agile');assert.equal(roleFamilyLabel('PRODUCT_AGILE','en'),'Product & Agile');assert.equal(roleFamilyLabel('CUSTOM','ro'),'CUSTOM');assert.equal(translate('ro','scopeRetrieveLabel'),'Colectare');});


test('scheduler R01 F01 save and busy labels resolve in EN and RO',()=>{
 assert.equal(translate('en','save'),'Save');
 assert.equal(translate('ro','save'),'Salveaza');
 assert.equal(translate('en','saving'),'Saving...');
 assert.equal(translate('ro','saving'),'Se salveaza...');
});
test('scheduler R01 F02 weekday labels are ordered and Romanian labels are ASCII',()=>{
 const keys=['schedulerMon','schedulerTue','schedulerWed','schedulerThu','schedulerFri','schedulerSat','schedulerSun'];
 assert.deepEqual(keys.map(key=>translate('en',key)),['Mon','Tue','Wed','Thu','Fri','Sat','Sun']);
 assert.deepEqual(keys.map(key=>translate('ro',key)),['Lun','Mar','Mie','Joi','Vin','Sam','Dum']);
});


test('REC-04: recurring mode controls have localized EN/RO labels',()=>{
 const pairs={schedulerMode:['Schedule mode','Mod programare'],schedulerFixed:['Fixed times','Ore fixe'],schedulerInterval:['Recurring interval','Interval recurent'],schedulerRunEvery:['Run every','Executa la fiecare'],schedulerStartTime:['Start time','Ora de inceput'],schedulerEndTime:['End time','Ora de sfarsit']};
 for(const [key,[en,ro]] of Object.entries(pairs)){
   assert.equal(translate('en',key),en);
   assert.equal(translate('ro',key),ro);
 }
 assert.match(translate('en','schedulerIntervalHint'),/00:00–23:59/);
 assert.match(translate('ro','schedulerIntervalHint'),/00:00–23:59/);
});
