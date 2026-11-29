export function createGitHubAdapter(engine){
 const repo="Shosetzel69/job-search-command-center",root="https://github.com/"+repo;
 const id=x=>/^[1-9]\d{0,18}$/.test(String(x));
 const known=new Set(["command-api-check","secret-scanning","documentation-policy","cloud-run-api-version","remote-executor-check","workspace-manager-cap-100-tests","GitDeploy","retrieve-012-rollback","ai-github-bridge-check"].map(x=>".github/workflows/"+x+".yml"));
 const entry=(control_id,predicate,target,at,outcome,refs,reason)=>({control_id,predicate,target,observed_at:at,outcome,source:"github-export",refs,...(reason?{reason}:{})});
 function inspect(t,b,w){
  if(!t||!b||!w||!known.has(w.path)||!id(w.id)||!Number.isSafeInteger(w.attempt)||w.attempt<1||!Array.isArray(w.jobs)||!w.jobs.length||new Set(w.jobs).size!==w.jobs.length)return null;
  const r=b.run,jobs=b.jobs;
  if(!r||r.id!==w.id||r.run_attempt!==w.attempt||r.path!==w.path||r.head_sha!==t.sha||r.repository?.full_name!==repo||r.head_repository?.full_name!==repo||!["pull_request","push","workflow_dispatch"].includes(r.event)||!Number.isFinite(engine.time(r.updated_at)))return null;
  const ref=root+"/actions/runs/"+r.id,at=r.updated_at;
  const unavailable=reason=>({ref,at,outcome:"UNAVAILABLE",reason});
  if(r.status!=="completed")return unavailable("INCOMPLETE");
  if(r.conclusion!=="success")return ["failure","timed_out","action_required"].includes(r.conclusion)?{ref,at,outcome:"FAIL"}:unavailable(r.conclusion==="skipped"?"SKIPPED":r.conclusion==="cancelled"?"CANCELLED":"INCOMPLETE");
  if(b.complete!==true||!Array.isArray(jobs)||b.total_count!==jobs.length||jobs.length>500||new Set(jobs.map(j=>j.id)).size!==jobs.length)return unavailable("TRUNCATED");
  for(const name of w.jobs){
   const matches=jobs.filter(j=>j.name===name),j=matches[0];
   if(matches.length!==1||!id(j.id)||j.run_id!==r.id||j.run_attempt!==r.run_attempt||j.head_sha!==t.sha||j.status!=="completed"||!Number.isFinite(engine.time(j.completed_at))||engine.time(j.completed_at)>engine.time(at))return unavailable("MISMATCH");
   if(j.conclusion!=="success")return ["failure","timed_out"].includes(j.conclusion)?{ref,at,outcome:"FAIL"}:unavailable(j.conclusion==="skipped"?"SKIPPED":"INCOMPLETE");
   const steps=w.steps?.[name];
   if(!Array.isArray(steps)||!steps.length||new Set(steps).size!==steps.length||!Array.isArray(j.steps)||steps.some(n=>j.steps.filter(s=>s.name===n&&s.status==="completed"&&s.conclusion==="success").length!==1))return unavailable("INCOMPLETE");
  }
  return {ref,at,outcome:"PASS"};
 }
 function adapt(targets,d){
  if(!d||d.scope!=="DEV"||!Number.isFinite(engine.time(d.evaluated_at)))throw Error("INVALID_EXPORT");
  const out=[],p=d.policy;
  if(p?.complete===true&&p.scope==="DEV"&&engine.safeRef(p.ref)&&Array.isArray(p.required_workflows)&&p.required_workflows.length&&p.required_workflows.length<=20&&Array.isArray(d.workflows)&&d.workflows.length<=100){
   const match=t=>t&&p.sha===t.sha&&String(p.attempt)===String(t.attempt);
   const get=(t,w)=>{const bs=d.workflows.filter(b=>b.run?.id===w.id);return bs.length===1?inspect(t,bs[0],w):null;};
   const t=targets.S01,ws=p.required_workflows;
   if(match(t)&&new Set(ws.map(w=>w.id)).size===ws.length){
    const rs=ws.map(w=>get(t,w)),known=rs.filter(Boolean);
    if(known.length&&(rs.every(Boolean)||known.some(r=>r.outcome==="FAIL"))){
     const at=known.map(r=>r.at).sort()[0],outcome=known.some(r=>r.outcome==="FAIL")?"FAIL":rs.every(r=>r?.outcome==="PASS")?"PASS":"UNAVAILABLE";
     out.push(entry("S01","ci_required_checks",t,at,outcome,[p.ref,...known.map(r=>r.ref)],outcome==="UNAVAILABLE"?"INCOMPLETE":undefined));
    }
   }
   for(const [cid,pred,path] of [["S03","secret_scan",".github/workflows/secret-scanning.yml"],["S05","documentation_policy",".github/workflows/documentation-policy.yml"]]){
    const t=targets[cid],spec=ws.filter(w=>w.path===path);
    if(!match(t)||spec.length!==1)continue;
    if(cid==="S03"&&!["Verify scanner self-test","Select immutable scan range","Scan committed changes for secrets"].every(n=>Object.values(spec[0].steps??{}).flat().includes(n)))continue;
    const r=get(t,spec[0]);if(r)out.push(entry(cid,pred,t,r.at,r.outcome,[p.ref,r.ref],r.reason));
   }
  }
  const t=targets.S02,pr=d.pull_request,rp=d.review_policy;
  if(t&&pr&&rp?.complete===true&&rp.scope==="DEV"&&rp.sha===t.sha&&String(rp.attempt)===String(t.attempt)&&engine.safeRef(rp.ref)&&String(pr.number)===String(t.pr)&&id(pr.number)&&pr.head?.sha===t.sha&&pr.head?.repo?.full_name===repo&&pr.base?.repo?.full_name===repo&&pr.base?.ref==="main"&&typeof pr.user?.login==="string"&&pr.reviews_complete===true&&Array.isArray(pr.reviews)&&pr.reviews.length<=500&&Array.isArray(rp.reviewers)&&rp.reviewers.length){
   const latest=new Map();
   for(const r of pr.reviews){
    if(r.commit_id!==t.sha||!id(r.id)||typeof r.user?.login!=="string"||r.user.login===pr.user.login||!rp.reviewers.includes(r.user.login)||!["APPROVED","CHANGES_REQUESTED","DISMISSED"].includes(r.state)||!Number.isFinite(engine.time(r.submitted_at)))continue;
    const old=latest.get(r.user.login);if(!old||engine.time(r.submitted_at)>engine.time(old.submitted_at)||engine.time(r.submitted_at)===engine.time(old.submitted_at)&&r.state!=="APPROVED")latest.set(r.user.login,r);
   }
   const rs=[...latest.values()],bad=rs.find(r=>r.state==="CHANGES_REQUESTED"),good=rs.find(r=>r.state==="APPROVED"),r=bad??good;
   if(r)out.push(entry("S02","independent_review",t,r.submitted_at,bad?"FAIL":"PASS",[rp.ref,root+"/pull/"+pr.number+"#pullrequestreview-"+r.id]));
  }
  const st=targets.S16,s=d.chat_snapshot;
  if(st&&st.sha&&s?.scope==="DEV"&&s.digest_verified===true&&s.artifact?.name==="current-project-state"&&s.artifact.expired===false&&id(s.artifact.id)&&id(s.run?.id)&&s.run.repository?.full_name===repo&&s.run.path===".github/workflows/project-sanity.yml"&&s.run.head_sha===st.sha&&s.run.conclusion==="success"&&s.run.status==="completed"&&s.artifact.workflow_run?.id===s.run.id&&s.artifact.workflow_run?.head_sha===st.sha&&/^sha256:[0-9a-f]{64}$/.test(s.artifact.digest)&&s.snapshot?.repository===repo&&Number.isFinite(engine.time(s.snapshot.generated_at))&&Number.isFinite(engine.time(s.run.updated_at))&&engine.time(s.snapshot.generated_at)<=engine.time(s.run.updated_at)&&engine.time(s.artifact.expires_at)>engine.time(d.evaluated_at)){
   out.push(entry("S16","snapshot_freshness",st,s.snapshot.generated_at,"PASS",[root+"/actions/runs/"+s.run.id+"/artifacts/"+s.artifact.id]));
  }
  return out;
 }
 return {adapt,inspect};
}
