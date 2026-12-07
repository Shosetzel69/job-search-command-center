export const APPLICATION_STAGES=Object.freeze(['applied','interview','offer','decision']);
export const CLOSED_APPLICATION_STAGES=Object.freeze(['rejected','withdrawn','accepted']);
export const applicationClosed=status=>CLOSED_APPLICATION_STAGES.includes(status);
export const applicationStageIndex=status=>APPLICATION_STAGES.indexOf(status);
export const applicationStatusKey=status=>({applied:'applied',interview:'rbInterview',offer:'rbOffer',decision:'rbDecision',rejected:'rbRejected',withdrawn:'rbWithdrawn',accepted:'rbAccepted'})[status]||null;
export function applicationOptions(values,current){const items=(values||[]).filter(x=>typeof x.code==='string'&&typeof x.label==='string');return current&&!items.some(x=>x.code===current)?[{code:current,label:current},...items]:items;}
