import test from 'node:test';
import assert from 'node:assert/strict';
import {encodeCalendar,decodeCalendar,nextCalendarSlot,schedulerCalendarView,evaluateSchedulerTick,latestCalendarSlot,schedulerActivationAllowed} from '../src/scheduler-calendar.js';
test('calendar is canonical and fits existing schedule expression contract',()=>{
 const c={days:[7,1],times:['18:00','08:00']};
 assert.deepEqual(decodeCalendar(encodeCalendar(c)),{days:[1,7],times:['08:00','18:00']});
 assert.equal(decodeCalendar('0 8 * * *'),null);
 for(const bad of [{days:[0],times:['08:00']},{days:[1],times:['24:00']},{days:[1,1],times:['08:00']},{days:[1],times:[]}]) assert.throws(()=>encodeCalendar(bad),{status:400});
});
test('weekday and strictly future local slot',()=>{
 const c={days:[1,5],times:['08:00','18:00']};
 assert.equal(nextCalendarSlot(c,new Date('2026-12-07T06:00:00Z')),'2026-12-07T16:00:00.000Z');
 assert.equal(nextCalendarSlot(c,new Date('2026-12-07T16:00:00Z')),'2026-12-11T06:00:00.000Z');
});
test('Bucharest DST: skip nonexistent slot, do not repeat duplicated slot',()=>{
 const c={days:[7],times:['03:30']};
 assert.equal(nextCalendarSlot(c,new Date('2026-03-29T00:00:00Z')),'2026-04-05T00:30:00.000Z');
 assert.equal(nextCalendarSlot(c,new Date('2026-10-25T00:00:00Z')),'2026-10-25T00:30:00.000Z');
 assert.equal(nextCalendarSlot(c,new Date('2026-10-25T00:30:00Z')),'2026-11-01T01:30:00.000Z');
});
test('disabled configuration has preview but no actual next execution',()=>{
 const result=schedulerCalendarView({enabled:false,timezone:'Europe/Bucharest',schedule_expression:encodeCalendar({days:[1],times:['08:00']}),state:{}},new Date('2026-12-06T12:00:00Z'));
 assert.equal(result.activation_allowed,false);
 assert.equal(result.next_run_at,null);
 assert.equal(result.next_calendar_slot_at,'2026-12-07T06:00:00.000Z');
});

test('OFF, activation hold, not due, and latest missed slot are deterministic',()=>{
 const row={enabled:true,timezone:'Europe/Bucharest',schedule_expression:encodeCalendar({days:[1,2],times:['08:00','18:00']}),updated_at:'2026-12-06T00:00:00Z',state:{}};
 const now=new Date('2026-12-08T16:05:00Z');
 assert.equal(evaluateSchedulerTick({...row,enabled:false},now,true).reason,'OFF');
 assert.equal(evaluateSchedulerTick(row,now).reason,'ACTIVATION_BLOCKED');
 assert.deepEqual(evaluateSchedulerTick(row,now,true),{outcome:'DUE',slot:'2026-12-08T16:00:00.000Z'});
 assert.equal(evaluateSchedulerTick({...row,state:{scheduler_control:{last_claimed_slot:'2026-12-08T16:00:00.000Z'}}},now,true).reason,'NOT_DUE');
 assert.equal(evaluateSchedulerTick({...row,updated_at:'2026-12-08T16:01:00Z'},now,true).reason,'NOT_DUE');
 assert.equal(latestCalendarSlot({days:[7],times:['03:30']},new Date('2026-10-25T01:45:00Z')),'2026-10-25T00:30:00.000Z');
});
test('manual operational history does not masquerade as scheduled history',()=>{
 const row={enabled:false,timezone:'Europe/Bucharest',schedule_expression:null,last_run_id:'manual',last_triggered_at:'2026-12-08T08:00:00Z',state:{status:'completed',scheduler_control:{last_run_id:'scheduled',last_started_at:'2026-12-07T06:00:00Z'}}};
 assert.equal(schedulerCalendarView(row).last_run_id,'scheduled');
 assert.equal(schedulerCalendarView({...row,state:{status:'completed'}}).last_run_id,null);
});

test('weekly DST gap can put the next or previous eligible slot beyond eight days',()=>{
 const calendar={days:[7],times:['03:30']};
 assert.equal(nextCalendarSlot(calendar,new Date('2026-03-22T02:00:00Z')),'2026-04-05T00:30:00.000Z');
 assert.equal(latestCalendarSlot(calendar,new Date('2026-04-04T20:00:00Z')),'2026-03-22T01:30:00.000Z');
});


test('F03: grace boundary is inclusive; old slots are skipped and never re-claimed',()=>{
 const slot='2026-12-07T06:00:00.000Z';
 const row={enabled:true,timezone:'Europe/Bucharest',schedule_expression:encodeCalendar({days:[1],times:['08:00']}),updated_at:'2026-12-06T00:00:00Z',state:{}};
 assert.deepEqual(evaluateSchedulerTick(row,new Date('2026-12-07T06:05:00.000Z'),true),{outcome:'DUE',slot});
 for(const now of ['2026-12-07T06:05:00.001Z','2026-12-13T20:00:00Z']) {
   const time=new Date(now);
   assert.deepEqual(evaluateSchedulerTick(row,time,true),{outcome:'SKIPPED_STALE',reason:'GRACE_EXPIRED',slot});
   assert.equal(evaluateSchedulerTick({...row,state:{scheduler_control:{last_claimed_slot:slot}}},time,true).reason,'NOT_DUE');
 }
 assert.equal(evaluateSchedulerTick(row,new Date('2026-12-14T06:00:00Z'),true).outcome,'DUE');
});


test('REC-02/03: recurring configuration round-trips without changing fixed format',()=>{
 const recurring={mode:'interval',days:[5,1],interval_hours:2,start_time:'08:15',end_time:'12:45'};
 assert.equal(encodeCalendar(recurring),'calendar:v2:interval:1,5@2@08:15@12:45');
 assert.deepEqual(decodeCalendar(encodeCalendar(recurring)),{...recurring,days:[1,5]});
 assert.equal(encodeCalendar({days:[1,5],times:['08:15','12:15']}),'calendar:v1:1,5@08:15,12:15');
 assert.deepEqual(decodeCalendar('calendar:v1:1,5@08:15,12:15'),{days:[1,5],times:['08:15','12:15']});
 const row={enabled:false,timezone:'Europe/Bucharest',schedule_expression:encodeCalendar(recurring),state:{}};
 const view=schedulerCalendarView(row,new Date('2026-12-07T06:16:00Z'));
 assert.deepEqual(view.calendar,{...recurring,days:[1,5]});
 assert.equal(view.next_calendar_slot_at,'2026-12-07T08:15:00.000Z');
 assert.equal(view.next_run_at,null);
 assert.equal(view.activation_allowed,false);
});
test('REC-02: intervals follow local daily anchor and end window; full-day hourly is valid',()=>{
 const c={mode:'interval',days:[1,5],interval_hours:2,start_time:'08:15',end_time:'12:45'};
 assert.equal(nextCalendarSlot(c,new Date('2026-12-07T08:15:00Z')),'2026-12-07T10:15:00.000Z');
 assert.equal(nextCalendarSlot(c,new Date('2026-12-07T10:15:00Z')),'2026-12-11T06:15:00.000Z');
 assert.equal(latestCalendarSlot(c,new Date('2026-12-07T10:45:00Z')),'2026-12-07T10:15:00.000Z');
 const hourly={mode:'interval',days:[1,2,3,4,5,6,7],interval_hours:1,start_time:'00:00',end_time:'23:59'};
 assert.equal(nextCalendarSlot(hourly,new Date('2026-12-07T21:00:00Z')),'2026-12-07T22:00:00.000Z');
 assert.equal(latestCalendarSlot(hourly,new Date('2026-12-07T21:59:00Z')),'2026-12-07T21:00:00.000Z');
 assert.equal(nextCalendarSlot({...c,interval_hours:24},new Date('2026-12-07T06:15:00Z')),'2026-12-11T06:15:00.000Z');
 assert.equal(nextCalendarSlot({...c,start_time:'08:15',end_time:'08:15'},new Date('2026-12-07T06:15:00Z')),'2026-12-11T06:15:00.000Z');
});
test('REC-02: invalid or mixed schedule modes are rejected',()=>{
 const c={mode:'interval',days:[1],interval_hours:2,start_time:'08:00',end_time:'22:00'};
 for(const patch of [{interval_hours:0},{interval_hours:5},{interval_hours:'2'},{interval_hours:1.5},{start_time:'8:00'},{end_time:'24:00'},{end_time:'07:59'},{days:[]},{days:[1,1]},{days:[8]},{times:['08:00']},{mode:'other'},{mode:'fixed'}]) {
   assert.throws(()=>encodeCalendar({...c,...patch}),{status:400});
 }
 assert.equal(decodeCalendar('calendar:v2:interval:1@02@08:00@22:00'),null);
 assert.equal(decodeCalendar('calendar:v2:interval:1@2@22:00@08:00'),null);
 assert.throws(()=>encodeCalendar({days:[1],times:['08:00'],interval_hours:2}),{status:400});
});
test('REC-03: recurring slots reuse existing DST gap and overlap semantics',()=>{
 const c={mode:'interval',days:[7],interval_hours:1,start_time:'02:30',end_time:'04:30'};
 assert.equal(nextCalendarSlot(c,new Date('2026-03-29T00:30:00Z')),'2026-03-29T01:30:00.000Z');
 assert.equal(nextCalendarSlot(c,new Date('2026-10-25T00:30:00Z')),'2026-10-25T02:30:00.000Z');
 assert.equal(latestCalendarSlot(c,new Date('2026-10-25T01:45:00Z')),'2026-10-25T00:30:00.000Z');
});
test('REC-03/05: recurring due slots preserve grace, idempotency, config boundary and activation guard',()=>{
 const c={mode:'interval',days:[1],interval_hours:1,start_time:'08:00',end_time:'22:00'};
 const row={enabled:true,timezone:'Europe/Bucharest',schedule_expression:encodeCalendar(c),updated_at:'2026-12-06T00:00:00Z',state:{}};
 const slot='2026-12-07T07:00:00.000Z',now=new Date('2026-12-07T07:05:00Z');
 assert.equal(evaluateSchedulerTick(row,now).reason,'ACTIVATION_BLOCKED');
 assert.equal(evaluateSchedulerTick({...row,enabled:false},now,true).reason,'OFF');
 assert.deepEqual(evaluateSchedulerTick(row,now,true),{outcome:'DUE',slot});
 assert.deepEqual(evaluateSchedulerTick(row,new Date('2026-12-07T07:05:00.001Z'),true),{outcome:'SKIPPED_STALE',reason:'GRACE_EXPIRED',slot});
 assert.equal(evaluateSchedulerTick({...row,state:{scheduler_control:{last_claimed_slot:slot}}},now,true).reason,'NOT_DUE');
 assert.equal(evaluateSchedulerTick({...row,updated_at:'2026-12-07T07:01:00Z'},now,true).reason,'NOT_DUE');
});

const schedulerEnv={APP_ENV:'dev',JSCC_RUNTIME_BACKEND:'gcp',GCP_PROJECT_ID:'jscc-dev',
 GCP_REGION:'europe-west1',GCP_RUNTIME_BUCKET:'jscc-dev-runtime-828902654738',
 GCP_SEARCH_JOB:'jscc-search-dev',SEARCH_MODE:'disabled',JSCC_DEV_SCHEDULER_ENABLED:'true',
 JSCC_DEV_SCHEDULER_CALLER_SUB:'123456789012345678901'};
test('DEV activation requires exact installation, flag and pinned subject; every mismatch is denied',()=>{
 assert.equal(schedulerActivationAllowed(schedulerEnv),true);
 assert.equal(schedulerActivationAllowed({}),false);
 for(const key of Object.keys(schedulerEnv)){
   assert.equal(schedulerActivationAllowed({...schedulerEnv,[key]:'invalid'}),false,key);
   assert.equal(schedulerActivationAllowed({...schedulerEnv,[key]:undefined}),false,key);
 }
});
test('enabled calendar shows actual next run only while activation is allowed',()=>{
 const row={enabled:true,timezone:'Europe/Bucharest',schedule_expression:encodeCalendar({days:[1],times:['08:00']}),state:{}};
 const now=new Date('2026-12-06T12:00:00Z');
 assert.equal(schedulerCalendarView(row,now,true).next_run_at,'2026-12-07T06:00:00.000Z');
 assert.equal(schedulerCalendarView(row,now,false).next_run_at,null);
 assert.equal(schedulerCalendarView({...row,enabled:false},now,true).next_run_at,null);
});
