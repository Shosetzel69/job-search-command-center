export function zappingGesture(dx,dy){
 if(!Number.isFinite(dx)||!Number.isFinite(dy)||Math.abs(dx)<65||Math.abs(dx)<=Math.abs(dy)*1.5)return null;
 return dx<0?'next':'previous';
}
export function appendUniqueCards(existing,incoming,excluded=new Set()){
 const ids=new Set(existing.map(job=>job.id));return [...existing,...incoming.filter(job=>job.id&&!ids.has(job.id)&&!excluded.has(job.id)&&(ids.add(job.id),true))];
}
export function cardPatch(action,state={}){
 if(action==='next')return {seen:true};
 if(action==='hide')return {archived:!state.archived,review_required:false,seen:true};
 if(action==='save')return {review_required:!state.review_required,archived:false,seen:true};
 throw Error('Invalid zapping action');
}
export function boundedWords(value,max){const words=String(value??'').trim().split(/\s+/).filter(Boolean);return words.slice(0,max).join(' ')+(words.length>max?'…':'');}
export function quickInfo(job,t){
 const fmt=(value,max=7)=>boundedWords(value||t('unspecified'),max);
 const reason=String(job.eligibilityReason||'').replaceAll('_',' ').toLowerCase();
 const fit=[...(job.pros||[]),...(job.risks||[])].slice(0,2);
 return [
 [t('compensation'),fmt(job.compensation)],
 [t('zSenior'),fmt(job.seniority)],
 [t('contract'),fmt(job.contractLabel||job.contractType)],
 [t('remoteScope'),fmt(job.remoteScope)],
 [t('eligibility'),fmt(reason,8)],
 ['FIT',fmt(fit[0],8)+' · '+fmt(fit[1],8)],
 ].map(([label,value])=>[boundedWords(label,4),value]);
}
