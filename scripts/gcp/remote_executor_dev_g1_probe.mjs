// #589: bounded read-only Policy Troubleshooter probe for standard DEV CI.
import {execFileSync} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';
const project='jscc-dev';
const bucket='jscc-dev-ops-state';
const resource='//storage.googleapis.com/projects/_/buckets/'+bucket;
const lease=resource+'/objects/leases/diagnostics.json';
const principal='jscc-ops-operator-dev@jscc-dev.iam.gserviceaccount.com';
const checks=[
 {id:'metadata-control',fullResourceName:resource,permission:'storage.buckets.get'},
 {id:'lease-bucket-target',fullResourceName:resource,permission:'storage.objects.get',object:true},
 {id:'lease-object-target',fullResourceName:lease,permission:'storage.objects.get',object:true},
 {id:'approval-delete-negative',fullResourceName:resource+'/objects/control/v1/approvals/diagnostic.json',permission:'storage.objects.delete',approval:true}
];
if(process.argv.includes('--describe')){
 console.log(JSON.stringify(checks));process.exit(0);
}
if(process.env.JSCC_G1_READONLY!=='true')throw Error('read_only_admission_required');
const token=execFileSync('gcloud',['auth','print-access-token','--quiet'],{encoding:'utf8',timeout:30000}).trim();
for(const c of checks){
 const accessTuple={principal,fullResourceName:c.fullResourceName,permission:c.permission};
 if(c.object||c.approval)accessTuple.conditionContext={resource:{name:'projects/_/buckets/'+bucket+'/objects/'+(c.object?'leases/diagnostics.json':'control/v1/approvals/diagnostic.json'),service:'storage.googleapis.com',type:'storage.googleapis.com/Object'}};
 const response=await fetch('https://policytroubleshooter.googleapis.com/v3/iam:troubleshoot',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json','x-goog-user-project':project},body:JSON.stringify({accessTuple}),signal:AbortSignal.timeout(20000),redirect:'error'});
 const data=await response.json();
 const reasons=(data.error?.details??[]).map(x=>x.reason).filter(x=>typeof x==='string'&&/^[A-Z0-9_]+$/.test(x));
 const bindings=(data.allowPolicyExplanation?.explainedPolicies??[]).flatMap(p=>(p.bindingExplanations??[]).map(b=>({role:b.role,rolePermission:b.rolePermission,membership:b.membership,condition:b.conditionExplanation?.value,access:b.allowAccessState})));
 console.log(JSON.stringify({id:c.id,http:response.status,access:data.overallAccessState??'UNKNOWN',reasons,bindings}));
 if([401,403,429].includes(response.status)){process.exitCode=2;break;}
 if(!response.ok)process.exitCode=2;
 await delay(5000);
}
