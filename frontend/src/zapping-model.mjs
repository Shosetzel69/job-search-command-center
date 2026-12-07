export function zappingGesture(dx,dy,elapsedMs=Infinity){
 if(!Number.isFinite(dx)||!Number.isFinite(dy)||Math.abs(dx)<=Math.abs(dy)*1.5)return null;
 const fast=Number.isFinite(elapsedMs)&&elapsedMs>0&&Math.abs(dx)/elapsedMs>0.5;
 if(Math.abs(dx)<72&&!fast)return null;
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
 const reasonKey=({ROLE_FAMILY_UNKNOWN:'zRoleUnknown',ROLE_FAMILY_EXCLUDED:'zRoleExcluded',ROLE_SUBFAMILY_UNKNOWN:'zRoleUnknown',ROLE_SUBFAMILY_EXCLUDED:'zRoleExcluded',ROLE_EXCLUDED:'zRoleExcluded',GEOGRAPHY_EXCLUDED:'zGeoExcluded',REMOTE_SCOPE_EXCLUDED:'zGeoExcluded',OUTSIDE_TARGET_GEOGRAPHY:'zGeoExcluded',GEOGRAPHY_UNKNOWN:'zGeoUnknown',GEOGRAPHY_SCOPE_PARTIAL_UNKNOWN:'zGeoUnknown',REMOTE_AUTHORIZATION_INCOMPATIBLE:'zAuthExcluded',REMOTE_AUTHORIZATION_SCOPE_UNKNOWN:'zAuthUnknown',REMOTE_AUTHORIZATION_UNKNOWN:'zAuthUnknown',HARD_EXCLUSION_MATCH:'zHardExcluded',HARD_EXCLUSION_RULE_INVALID:'zRuleInvalid',HARD_EXCLUSION_EVIDENCE_UNKNOWN:'zRuleUnknown',REPOST_EXCLUDED:'zRepostExcluded'})[job.eligibilityReason];
 const reason=reasonKey?t(reasonKey):job.eligibilityState==='ELIGIBLE'?t('eligible'):t('unknown');
 const matrix=fitReasons(job,t);
 const fit=(matrix.length?matrix:[...(job.pros||[]),...(job.risks||[])]).slice(0,2);
 return [
 [t('compensation'),fmt(job.compensation)],
 [t('zSenior'),fmt(job.seniority)],
 [t('contract'),fmt(job.contractLabel||job.contractType)],
 [t('remoteScope'),fmt(job.remoteScope)],
 [t('eligibility'),fmt(reason,8)],
 ['FIT',fmt(fit[0],8)+' · '+fmt(fit[1],8)],
 ].map(([label,value])=>[boundedWords(label,4),value]).map(([label,value])=>[label,boundedWords(value,Math.max(1,11-label.split(/\s+/).length))]);
}

export function nextCardDecision(direction,index,length,end){if(direction==='previous')return index===0?'start':'move';if(index<length-1)return 'move';return end?'end':'refill';}

export function fitReasons(job,t){
 const criteria={compensation:'compensation',work_mode:'workMode',contract_type:'contract',industry:'industry',career:'career',company:'companyEnvironment'};
 const reasons={MISSING_DATA:'missingData',NO_MATCH:'noMatch',MATCH:'preferenceConfirmed',DISABLED:'criterionDisabled'};
 return (job.fitMatrix||[]).filter(row=>Number(row.weight)>0).slice().sort((a,b)=>(Number(b.points)||0)-(Number(a.points)||0)).slice(0,2).map(row=>t(criteria[row.criterion]||'unknown')+': '+t(reasons[row.reason]||'unknown')+' · '+Number(row.grade)+'/5 · '+Number(row.weight)+'%');
}
export function sessionCounts(states){const counts={saved:0,hidden:0,seen:0};for(const item of Object.values(states)){if(item.archived)counts.hidden++;else if(item.review_required)counts.saved++;else if(item.seen)counts.seen++;}return counts;}
export function formattedPublication(value){if(!value)return '—';const match=String(value).match(/^(\d{4})-(\d{2})-(\d{2})/);return match?match[3]+'.'+match[2]+'.'+match[1]:'—';}
