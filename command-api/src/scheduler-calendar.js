// #523: Calendar configuration and activation boundary.
// Explicit DEV installation opt-in; default and every other environment fail closed.
export const SCHEDULER_ACTIVATION_ALLOWED = false;
export const SCHEDULER_AUDIENCE = 'urn:jscc:dev:retrieve-scheduler';
export function schedulerActivationAllowed(env = {}) {
  return env.APP_ENV === 'dev' && env.JSCC_RUNTIME_BACKEND === 'gcp' &&
    env.GCP_PROJECT_ID === 'jscc-dev' && env.GCP_REGION === 'europe-west1' &&
    env.GCP_RUNTIME_BUCKET === 'jscc-dev-runtime-828902654738' &&
    env.GCP_SEARCH_JOB === 'jscc-search-dev' && env.SEARCH_MODE === 'disabled' &&
    env.JSCC_DEV_SCHEDULER_ENABLED === 'true' &&
    /^[0-9]+$/.test(env.JSCC_DEV_SCHEDULER_CALLER_SUB || '');
}
export const SCHEDULER_GRACE_MS = 5 * 60 * 1000;
export const SCHEDULER_TIMEZONE = 'Europe/Bucharest';
const PREFIX = 'calendar:v1:';
const INTERVAL_PREFIX = 'calendar:v2:interval:';
const INTERVAL_HOURS = Object.freeze([1,2,3,4,6,8,12,24]);
const isTime = value=>typeof value==='string'&&/^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(value);
const toMinutes = value=>Number(value.slice(0,2))*60+Number(value.slice(3));
const toTime = minutes=>String(Math.floor(minutes/60)).padStart(2,'0')+':'+String(minutes%60).padStart(2,'0');
const WEEKDAYS = ['Mon','Tue','Wed','Thu','Fri','Sat','Sun'];
const local = new Intl.DateTimeFormat('en-GB',{
  timeZone:SCHEDULER_TIMEZONE, weekday:'short', hour:'2-digit',
  minute:'2-digit', hourCycle:'h23', year:'numeric', month:'2-digit', day:'2-digit',
});
function invalid() { throw Object.assign(new Error('Invalid scheduler calendar'),{status:400}); }
export function normalizeCalendar(value) {
  if (!value || !Array.isArray(value.days) || !value.days.length || value.days.length>7 ||
      value.days.some(d=>!Number.isInteger(d)||d<1||d>7) ||
      new Set(value.days).size!==value.days.length) invalid();
  const days=[...value.days].sort((a,b)=>a-b);
  if(value.mode==='interval') {
    if(Object.hasOwn(value,'times') || !INTERVAL_HOURS.includes(value.interval_hours) ||
        !isTime(value.start_time)||!isTime(value.end_time)||value.start_time>value.end_time) invalid();
    return {mode:'interval',days,interval_hours:value.interval_hours,start_time:value.start_time,end_time:value.end_time};
  }
  if((value.mode!==undefined&&value.mode!=='fixed') ||
      Object.hasOwn(value,'interval_hours')||Object.hasOwn(value,'start_time')||Object.hasOwn(value,'end_time')||
      !Array.isArray(value.times)||!value.times.length||value.times.length>24||
      value.times.some(t=>!isTime(t))||new Set(value.times).size!==value.times.length) invalid();
  return {days,times:[...value.times].sort()};
}
export function encodeCalendar(value) {
  const calendar=normalizeCalendar(value);
  if(calendar.mode==='interval') {
    return INTERVAL_PREFIX+calendar.days.join(',')+'@'+calendar.interval_hours+'@'+calendar.start_time+'@'+calendar.end_time;
  }
  return PREFIX+calendar.days.join(',')+'@'+calendar.times.join(',');
}
export function decodeCalendar(expression) {
  if(typeof expression!=='string') return null;
  try {
    let value;
    if(expression.startsWith(INTERVAL_PREFIX)) {
      const parts=expression.slice(INTERVAL_PREFIX.length).split('@');
      if(parts.length!==4) return null;
      value=normalizeCalendar({mode:'interval',days:parts[0].split(',').map(Number),interval_hours:Number(parts[1]),start_time:parts[2],end_time:parts[3]});
    } else if(expression.startsWith(PREFIX)) {
      const parts=expression.slice(PREFIX.length).split('@');
      if(parts.length!==2) return null;
      value=normalizeCalendar({days:parts[0].split(',').map(Number),times:parts[1].split(',')});
    } else return null;
    return encodeCalendar(value)===expression?value:null;
  } catch { return null; }
}
function calendarSlots(value) {
  const calendar=normalizeCalendar(value);
  if(calendar.mode!=='interval') return calendar;
  const times=[];
  for(let minute=toMinutes(calendar.start_time);minute<=toMinutes(calendar.end_time);minute+=calendar.interval_hours*60) {
    times.push(toTime(minute));
  }
  return {days:calendar.days,times};
}
function localParts(ms) {
  const parts=Object.fromEntries(local.formatToParts(new Date(ms)).map(p=>[p.type,p.value]));
  return {day:WEEKDAYS.indexOf(parts.weekday)+1,time:parts.hour+':'+parts.minute,date:parts.year+'-'+parts.month+'-'+parts.day};
}
// Spring-forward missing wall time is skipped. Fall-back repeated wall time uses its first occurrence.
export function nextCalendarSlot(value, now=new Date()) {
  if (!value) return null;
  const {days,times}=calendarSlots(value);
  const start=now.getTime();
  if (!Number.isFinite(start)) invalid();
  const first=(Math.floor(start/60000)+1)*60000;
  for(let ms=first;ms<=first+15*86400000;ms+=60000) {
    const p=localParts(ms);
    if(!days.includes(p.day)||!times.includes(p.time)) continue;
    const previous=localParts(ms-3600000);
    if(previous.date===p.date&&previous.time===p.time) continue;
    return new Date(ms).toISOString();
  }
  return null;
}
// Latest eligible slot only: a downtime gap never expands into a catch-up queue.
export function latestCalendarSlot(value, now=new Date()) {
  if (!value) return null;
  const {days,times}=calendarSlots(value);
  const end=now.getTime();
  if (!Number.isFinite(end)) invalid();
  const first=Math.floor(end/60000)*60000;
  for(let ms=first;ms>=first-15*86400000;ms-=60000) {
    const p=localParts(ms);
    if(!days.includes(p.day)||!times.includes(p.time)) continue;
    const previous=localParts(ms-3600000);
    if(previous.date===p.date&&previous.time===p.time) continue;
    return new Date(ms).toISOString();
  }
  return null;
}
export function evaluateSchedulerTick(row, now=new Date(), activationAllowed=SCHEDULER_ACTIVATION_ALLOWED) {
  if(row?.enabled!==true) return {outcome:'NO_OP',reason:'OFF'};
  if(!activationAllowed) return {outcome:'NO_OP',reason:'ACTIVATION_BLOCKED'};
  const calendar=decodeCalendar(row.schedule_expression);
  if(!calendar||row.timezone!==SCHEDULER_TIMEZONE) return {outcome:'NO_OP',reason:'INVALID_CONFIG'};
  const slot=latestCalendarSlot(calendar,now);
  const updated=new Date(row.updated_at??NaN).getTime();
  const claimed=new Date(row.state?.scheduler_control?.last_claimed_slot??NaN).getTime();
  if(!Number.isFinite(updated)||!slot||Date.parse(slot)<updated||
     (Number.isFinite(claimed)&&Date.parse(slot)<=claimed)) return {outcome:'NO_OP',reason:'NOT_DUE'};
  if(now.getTime()-Date.parse(slot)>SCHEDULER_GRACE_MS) return {outcome:'SKIPPED_STALE',reason:'GRACE_EXPIRED',slot};
  return {outcome:'DUE',slot};
}
export function schedulerCalendarView(row, now=new Date(), activationAllowed=false) {
  const calendar=decodeCalendar(row.schedule_expression);
  const next=row.timezone===SCHEDULER_TIMEZONE?nextCalendarSlot(calendar,now):null;
  return {...row,calendar,activation_allowed:activationAllowed,
    next_run_at:activationAllowed&&row.enabled===true?next:null,
    next_calendar_slot_at:next,
    last_triggered_at:row.state?.scheduler_control?.last_started_at??null,
    last_run_id:row.state?.scheduler_control?.last_run_id??null,
    last_skipped_at:row.state?.scheduler_control?.last_skipped_at??null,
    last_outcome:row.state?.scheduler_control?.last_outcome??null,
    last_reason:row.state?.scheduler_control?.last_reason??null};
}
