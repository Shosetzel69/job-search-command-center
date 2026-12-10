// #523: Calendar configuration and activation boundary.
export const SCHEDULER_ACTIVATION_ALLOWED = false;
export const SCHEDULER_GRACE_MS = 5 * 60 * 1000;
export const SCHEDULER_TIMEZONE = 'Europe/Bucharest';
const PREFIX = 'calendar:v1:';
const WEEKDAYS = ['Mon','Tue','Wed','Thu','Fri','Sat','Sun'];
const local = new Intl.DateTimeFormat('en-GB',{
  timeZone:SCHEDULER_TIMEZONE, weekday:'short', hour:'2-digit',
  minute:'2-digit', hourCycle:'h23', year:'numeric', month:'2-digit', day:'2-digit',
});
function invalid() { throw Object.assign(new Error('Invalid scheduler calendar'),{status:400}); }
export function normalizeCalendar(value) {
  if (!value || !Array.isArray(value.days) || !Array.isArray(value.times) ||
      !value.days.length || !value.times.length || value.days.length>7 || value.times.length>24 ||
      value.days.some(d=>!Number.isInteger(d)||d<1||d>7) ||
      value.times.some(t=>typeof t!=='string'||!/^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(t)) ||
      new Set(value.days).size!==value.days.length || new Set(value.times).size!==value.times.length) invalid();
  return {days:[...value.days].sort((a,b)=>a-b),times:[...value.times].sort()};
}
export function encodeCalendar(value) {
  const {days,times}=normalizeCalendar(value);
  return PREFIX+days.join(',')+'@'+times.join(',');
}
export function decodeCalendar(expression) {
  if (typeof expression!=='string'||!expression.startsWith(PREFIX)) return null;
  const parts=expression.slice(PREFIX.length).split('@');
  if (parts.length!==2) return null;
  try {
    const value=normalizeCalendar({days:parts[0].split(',').map(Number),times:parts[1].split(',')});
    return encodeCalendar(value)===expression?value:null;
  } catch { return null; }
}
function localParts(ms) {
  const parts=Object.fromEntries(local.formatToParts(new Date(ms)).map(p=>[p.type,p.value]));
  return {day:WEEKDAYS.indexOf(parts.weekday)+1,time:parts.hour+':'+parts.minute,date:parts.year+'-'+parts.month+'-'+parts.day};
}
// Spring-forward missing wall time is skipped. Fall-back repeated wall time uses its first occurrence.
export function nextCalendarSlot(value, now=new Date()) {
  if (!value) return null;
  const {days,times}=normalizeCalendar(value);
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
  const {days,times}=normalizeCalendar(value);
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
export function schedulerCalendarView(row, now=new Date()) {
  const calendar=decodeCalendar(row.schedule_expression);
  return {...row,calendar,activation_allowed:false,next_run_at:null,
    next_calendar_slot_at:row.timezone===SCHEDULER_TIMEZONE?nextCalendarSlot(calendar,now):null,
    last_triggered_at:row.state?.scheduler_control?.last_started_at??null,
    last_run_id:row.state?.scheduler_control?.last_run_id??null,
    last_skipped_at:row.state?.scheduler_control?.last_skipped_at??null};
}
