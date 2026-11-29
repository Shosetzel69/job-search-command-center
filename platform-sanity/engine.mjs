export function createEngine(registry){
 const SHA=/^[0-9a-f]{40}$/,DIG=/^sha256:[0-9a-f]{64}$/,ID=/^[1-9]\d{0,18}$/,DAY=86400000;
 const resources=["jscc-dev","jscc-command-api-dev","jscc-search-dev","jscc-ops-gateway-dev","jscc-dev-workspace-manager","jscc-dev-sandbox-worker","jscc-dev-diagnostics","jscc-shared-dev-artifacts","github-dev","nile-dev"];
 const actions=["observe","pre-merge","pre-build","pre-deploy","post-deploy","pilot","pre-destructive"];
 const states=["BLOCKED","UNKNOWN","WARN","PASS"];
 const deliver=c=>c.startsWith("pre-")||c==="post-deploy";
 const obj=x=>x!==null&&typeof x==="object"&&!Array.isArray(x);
 const keys=(x,ks)=>obj(x)&&Object.keys(x).every(k=>ks.includes(k));
 function time(x){
  if(typeof x!=="string"||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(x))return NaN;
  const n=Date.parse(x),normalized=x.replace(/(?:\.(\d{1,3}))?Z$/,(_,f)=>"."+(f??"").padEnd(3,"0")+"Z");
  return Number.isFinite(n)&&new Date(n).toISOString()===normalized?n:NaN;
 }
 const safeRef=x=>typeof x==="string"&&/^https:\/\/github\.com\/Shosetzel69\/(?:job-search-command-center|job-search-discovery)\/(?:actions\/runs\/[1-9]\d*(?:\/(?:job|artifacts)\/[1-9]\d*)?|(?:issues|pull)\/[1-9]\d*(?:#(?:issuecomment|pullrequestreview)-[1-9]\d*)?|commit\/[0-9a-f]{40})$/.test(x);
 const period=(c,t)=>{const d=new Date(t),y=d.getUTCFullYear(),m=d.getUTCMonth()+1;if(c==="daily")return d.toISOString().slice(0,10);if(c==="monthly")return `${y}-${String(m).padStart(2,"0")}`;if(c==="quarterly")return `${y}-Q${Math.ceil(m/3)}`;const thu=new Date(Date.UTC(y,d.getUTCMonth(),d.getUTCDate()));thu.setUTCDate(thu.getUTCDate()+4-(thu.getUTCDay()||7));const yy=thu.getUTCFullYear(),w=Math.ceil(((thu-Date.UTC(yy,0,1))/DAY+1)/7);return `${yy}-W${String(w).padStart(2,"0")}`;};
 function targetOk(t,c){
  if(!keys(t,["scope","resource","sha","attempt","revision","digest","pr","period"])||t.scope!=="DEV"||!resources.includes(t.resource))return false;
  if(t.sha!==undefined&&(typeof t.sha!=="string"||!SHA.test(t.sha)))return false;
  for(const k of ["attempt","pr"])if(t[k]!==undefined&&!(typeof t[k]==="string"||Number.isSafeInteger(t[k]))||t[k]!==undefined&&!ID.test(String(t[k])))return false;
  if(t.digest!==undefined&&(typeof t.digest!=="string"||!DIG.test(t.digest)))return false;
  if(t.revision!==undefined&&(typeof t.revision!=="string"||!/^jscc-[a-z0-9-]*dev-[a-z0-9-]+$/.test(t.revision)||/(?:^|-)(test|prod)(?:-|$)/.test(t.revision)))return false;
  if(deliver(c)&&(!t.sha||!t.attempt))return false;
  if(c==="post-deploy"&&(!t.revision||!t.digest))return false;
  if(!deliver(c)&&typeof t.period!=="string")return false;
  if(t.period!==undefined&&(typeof t.period!=="string"||!/^\d{4}-(?:\d\d(?:-\d\d)?|W\d\d|Q[1-4])$/.test(t.period)))return false;
  return true;
 }
 const canonical=t=>JSON.stringify(Object.keys(t).sort().map(k=>[k,String(t[k])]));
 function fresh(c,t,observed,now){
  if(!Number.isFinite(observed)||observed>now)return false;
  if(deliver(c))return now-observed<=DAY;
  if(t.period!==period(c,now))return false;
  if(c==="daily")return now-observed<=DAY;
  if(c==="weekly")return now-observed<=7*DAY;
  return period(c,observed)===t.period;
 }
 const reasons=["MISSING","EXPIRED","FORBIDDEN","NOT_FOUND","TIMEOUT","TRUNCATED","SKIPPED","CANCELLED","INCOMPLETE","MISMATCH","OBSERVED_DEVIATION"];
 function validEvidence(e){
  return keys(e,["control_id","predicate","target","observed_at","outcome","source","refs","reason"])&&["PASS","FAIL","WARN","UNAVAILABLE"].includes(e.outcome)&&["github-export","operator-attestation"].includes(e.source)&&Array.isArray(e.refs)&&e.refs.length>0&&e.refs.length<=24&&e.refs.every(safeRef)&&(e.reason===undefined||(e.outcome!=="PASS"&&reasons.includes(e.reason)));
 }
 function evaluate(input){
  if(!keys(input,["scope","action","evaluated_at","targets","evidence"])||input.scope!=="DEV"||!actions.includes(input.action)||!Number.isFinite(time(input.evaluated_at))||!obj(input.targets)||!Array.isArray(input.evidence)||input.evidence.length>4096)throw Error("INVALID_DEV_INPUT");
  const ids=new Set(registry.map(c=>c.control_id)),now=time(input.evaluated_at);
  if(Object.keys(input.targets).some(k=>!ids.has(k))||input.evidence.some(e=>!obj(e)||!ids.has(e.control_id)))throw Error("UNKNOWN_CONTROL");
  for(const c of registry)if(input.targets[c.control_id]!==undefined&&!targetOk(input.targets[c.control_id],c.cadence))throw Error("INVALID_DEV_TARGET");
  const controls=registry.map(c=>{
   const target=input.targets[c.control_id]??null,gate=c.blocking_scope===input.action&&input.action!=="observe",active=!!target||gate||!deliver(c.cadence);
   const valid=[],fail=[],warn=[],missing=[],gaps=new Set();
   for(const p of c.predicates){
    const usable=[];
    for(const e of input.evidence.filter(e=>e.control_id===c.control_id&&e.predicate===p)){
     if(!validEvidence(e)||!target||!targetOk(e.target,c.cadence)||canonical(e.target)!==canonical(target)){gaps.add("TARGET_OR_EVIDENCE_INVALID");continue;}
     if(!fresh(c.cadence,target,time(e.observed_at),now)){gaps.add("STALE_OR_FUTURE");continue;}
     valid.push(e);
     if(e.outcome==="UNAVAILABLE"){gaps.add(e.reason??"UNAVAILABLE");continue;}
     usable.push(e);
    }
    if(usable.some(e=>e.outcome==="FAIL"))fail.push(p);
    else if(usable.some(e=>e.outcome==="WARN"))warn.push(p);
    else if(!usable.some(e=>e.outcome==="PASS"))missing.push(p);
   }
   let status,reason_code;
   if(!active){status="UNKNOWN";reason_code="NOT_APPLICABLE";}
   else if(fail.length){status=gate?"BLOCKED":"WARN";reason_code="CONFIRMED_DEVIATION";}
   else if(missing.length||gaps.size){status=gate?"BLOCKED":"UNKNOWN";reason_code=gate?"REQUIRED_EVIDENCE_MISSING":"EVIDENCE_INCOMPLETE";}
   else if(warn.length){status=gate?"BLOCKED":"WARN";reason_code="OBSERVED_DEVIATION";}
   else{status="PASS";reason_code="EXACT_TARGET_EVIDENCE";}
   const at=valid.length?Math.min(...valid.map(e=>time(e.observed_at))):null;
   return {control_id:c.control_id,contract_version:"1.0",scope:"DEV",cadence:c.cadence,target,observed_at:at===null?null:new Date(at).toISOString(),period:target?.period??null,evaluated_at:input.evaluated_at,status,reason_code,evidence_refs:[...new Set(valid.flatMap(e=>e.refs))].sort(),evidence_age:at===null?null:now-at,owner_role:c.owner_role,issue_ref:c.issue_ref,blocking_scope:c.blocking_scope,next_action:status==="PASS"?"NONE":active?"REVIEW_EXISTING_EVIDENCE":"NO_APPLICABLE_TARGET",cost_incremental:"UNKNOWN",applicable:active,missing_predicates:missing,failed_predicates:fail,warning_predicates:warn,evidence_gaps:[...gaps].sort()};
  });
  // A delivery verdict must refer to one operation, not a collection of individually valid candidates.
  const selected=controls.filter(c=>c.cadence===input.action&&c.applicable);
  if(["pre-merge","pre-build","pre-deploy","post-deploy"].includes(input.action)){
   const fields=["sha","attempt",...(input.action==="pre-merge"?["pr"]:[]),...(["pre-deploy","post-deploy"].includes(input.action)?["digest"]:[]),...(input.action==="post-deploy"?["revision","resource"]:[])];
   const mismatch=fields.some(k=>new Set(selected.filter(c=>c.target?.[k]!==undefined).map(c=>String(c.target[k]))).size>1);
   const missingIdentity=selected.some(c=>c.target&&fields.some(k=>!c.target[k]));
   if(mismatch||missingIdentity){
    for(const c of selected){c.status="BLOCKED";c.reason_code=mismatch?"DELIVERY_TARGET_MISMATCH":"DELIVERY_IDENTITY_INCOMPLETE";c.next_action="REVIEW_EXISTING_EVIDENCE";}
   }
  }
  const counts=Object.fromEntries(states.map(s=>[s,controls.filter(c=>c.status===s).length]));
  const status=states.find(s=>controls.some(c=>c.applicable&&c.status===s))??"UNKNOWN";
  const relevant=controls.filter(c=>c.applicable&&(c.blocking_scope===input.action||c.cadence===input.action));
  const action_status=input.action==="observe"?"UNKNOWN":states.find(s=>relevant.some(c=>c.status===s))??"UNKNOWN";
  return {contract_version:"1.0",scope:"DEV",mode:"SHADOW_ADVISORY",evaluated_at:input.evaluated_at,action:input.action,status,action_status,counts,controls};
 }
 return {evaluate,targetOk,safeRef,time};
}
