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
import {displayJobFact,displayEvaluationText,eligibilityReasonLabel,evaluationCriterionKeys,evaluationReasonKeys} from './ui-language.mjs';
export function quickInfo(job,t){
 const fmt=(value,max=7)=>boundedWords(value||t('unspecified'),max);
 const reason=job.eligibilityReason?eligibilityReasonLabel(job.eligibilityReason,t):t(job.eligibilityState==='ELIGIBLE'?'eligible':job.eligibilityState==='INELIGIBLE'?'ineligible':'unknown');
 const matrix=(job.fitMatrix||[]).filter(row=>Number(row.weight)>0).slice().sort((a,b)=>(Number(b.points)||0)-(Number(a.points)||0)).slice(0,2).map(row=>{
  const prefix=boundedWords(t(evaluationCriterionKeys[row.criterion]||'unknown')+': '+t(evaluationReasonKeys[row.reason]||'unknown'),5);
  const grade=row.grade!=null&&Number.isFinite(Number(row.grade))?Number(row.grade):'—';
  return prefix+'; '+grade+'/5 · '+Number(row.weight)+'%';
 });
 const evidence=matrix.length?matrix.join(' · '):[...(job.pros||[]),...(job.risks||[])].slice(0,2).map(value=>fmt(displayEvaluationText(value,t),6)).join(' · ');
 const description=String(job.description||'').trim().match(/[^.!?]+[.!?]?/g)||[];
 const excerpt=description.slice(0,2).join(' ').trim();
 const facts=[
 [t('compensation'),fmt(displayJobFact(job.compensation,t))],
 [t('zSenior'),fmt(displayJobFact(job.seniority,t,'seniority'))],
 [t('contract'),fmt(job.contractLabel||displayJobFact(job.contractType,t,'contract'))],
 [t('remoteScope'),fmt(displayJobFact(job.remoteScope,t,'remoteScope'))],
 [t('eligibility'),fmt(reason,8)],
 ].map(([label,value])=>[boundedWords(label,4),value]).map(([label,value])=>[label,boundedWords(value,Math.max(1,8-label.split(/\s+/).length))]);
 // 40 words for facts, 24 for FIT evidence and description, plus sheet controls.
 const explanation=boundedWords(evidence||t('fitUnavailable'),24);
 const remaining=Math.max(0,24-explanation.split(/\s+/).filter(Boolean).length);
 const fit=[explanation,excerpt&&remaining?boundedWords(excerpt,Math.min(10,remaining)):''].filter(Boolean).join('. ');
 return [...facts,['FIT',fit]];
}
 
export function nextCardDecision(direction,index,length,end){if(direction==='previous')return index===0?'start':'move';if(index<length-1)return 'move';return end?'end':'refill';}

export function fitReasons(job,t){
 const criteria=evaluationCriterionKeys;
 const reasons=evaluationReasonKeys;
 return (job.fitMatrix||[]).filter(row=>Number(row.weight)>0).slice().sort((a,b)=>(Number(b.points)||0)-(Number(a.points)||0)).slice(0,2).map(row=>t(criteria[row.criterion]||'unknown')+': '+t(reasons[row.reason]||'unknown')+' · '+Number(row.grade)+'/5 · '+Number(row.weight)+'%');
}
export function sessionCounts(states){const counts={saved:0,hidden:0,seen:0};for(const item of Object.values(states)){if(item.archived)counts.hidden++;else if(item.review_required)counts.saved++;else if(item.seen)counts.seen++;}return counts;}
export function formattedPublication(value){if(!value)return '—';const match=String(value).match(/^(\d{4})-(\d{2})-(\d{2})/);return match?match[3]+'.'+match[2]+'.'+match[1]:'—';}
