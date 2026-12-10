import test from 'node:test';
import assert from 'node:assert/strict';
import {encodeCalendar,decodeCalendar,nextCalendarSlot,schedulerCalendarView,evaluateSchedulerTick,latestCalendarSlot} from '../src/scheduler-calendar.js';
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
