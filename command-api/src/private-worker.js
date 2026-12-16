// Internal worker-only WP6 bridge. No HTTP endpoint and no shared corpus writes.
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {getPool} from './db/pool.js';
import {runtimePrivilegeReadiness} from './db/privilege-readiness.js';
import {devPurgeActive} from './runtime-gcp.js';
import {resolveAccountDeletionTarget,withTenantTransaction,guardDevProjectionWrite} from './db/tenant-gateway.js';
import {privateSchemaLifecycleEnabled} from './db/personal-table-registry.js';
import {devProductRuntime} from './dev-installation.js';
import {acquirePrivateSource} from './private-acquisition.js';

const routes=Object.freeze({
  12:['Jobgether','PUBLIC_API','jobgether.com'],
  24:['Mund Consulting','PUBLIC_HTML','mund-consulting.de'],
  31:['Insitoo Freelances','PUBLIC_HTML','insitoo.com'],
  43:['Staff-IT','PUBLIC_HTML','staffit.be'],
  51:['Right People Group','PUBLIC_HTML','rightpeoplegroup.com'],
});
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const blocked=reason=>({outcome:'BLOCKED',reason,accepted:0});
export function privateWorkerPlan(env,inventory){
  if(!privateSchemaLifecycleEnabled(env)||env.JSCC_PRIVATE_ACQUISITION_ENABLED!=='true'
    ||env.RUN_TRIGGER!=='scheduled'||!devProductRuntime(env))return null;
  let policy;
  try{policy=JSON.parse(env.JSCC_PRIVATE_SOURCE_POLICY_JSON||'null');}catch{return null;}
  const user=env.JSCC_PRIVATE_FEED_OWNER_USER_ID,profile=env.JSCC_PRIVATE_FEED_OWNER_PROFILE_ID;
  if(!uuid.test(user||'')||!uuid.test(profile||'')||policy?.enabled!==true||
    policy.owner_user_id!==user||policy.owner_profile_id!==profile||!Array.isArray(policy.grants)||policy.grants.length!==1)return null;
  const g=policy.grants[0],id=g?.source_id,route=routes[id];
  if(!Number.isInteger(id)||!route||g.scope!=='PRIVATE_OWNER_ONLY'||g.review_status!=='APPROVED'||
    g.method!==route[1]||typeof g.evidence!=='string'||!g.evidence.trim()||g.evidence.length>4096||
    !Number.isInteger(g.retention_days)||g.retention_days<1||g.retention_days>30)return null;
  const rows=inventory?.candidates?.filter(x=>x.id===id)||[];
  const row=rows[0];
  if(rows.length!==1||row.name!==route[0]||row.method!==route[1]||row.enabled!==true||
    row.permission!=='APPROVED_PRIVATE'||row.adapter_status!=='VERIFIED_RUNTIME'||
    row.operational_readiness?.live_verified!==true||row.operational_readiness?.activation_authorized!==true)return null;
  if(route[1]==='PUBLIC_API'&&(!['romania','europe','anywhere'].includes(g.location)||
    typeof g.keyword!=='string'||!g.keyword.trim()||g.keyword.length>100))return null;
  return {policy,source:{id,enabled:true,method:route[1],permission:'APPROVED_PRIVATE',
    adapter_status:'VERIFIED_RUNTIME',detail_hosts:[route[2],'www.'+route[2]]},user,profile,
    request:{source_id:id,permission_review:{source_id:id,provider:route[0],method:route[1],status:'APPROVED',evidence:g.evidence},
      keyword:g.keyword??null,location:g.location??null}};
}
// Persist conservative installation-wide one-hour reservation before transport.
// Atomic UPDATE: no retry after failures, including empty responses.
export async function reservePrivateWorkerBudget(db){
  const result=await db.query(`UPDATE scheduler_state SET
    state=jsonb_set(state,'{wp6_last_attempt_ms}',to_jsonb(floor(extract(epoch from clock_timestamp())*1000)::bigint),true),
    updated_at=now() WHERE singleton=true AND CASE
      WHEN NOT (state ? 'wp6_last_attempt_ms') THEN true
      WHEN state->>'wp6_last_attempt_ms' ~ '^[0-9]{1,15}$'
        THEN (state->>'wp6_last_attempt_ms')::bigint <= floor(extract(epoch from clock_timestamp())*1000)-3600000
      ELSE false END`);
  return result.rowCount===1;
}
export function collectPrivateWorker(request){
  const result=spawnSync('python3',[fileURLToPath(new URL('../../scripts/dq01_wp6_dispatch.py',import.meta.url))],{
    input:JSON.stringify(request),encoding:'utf8',timeout:25000,maxBuffer:256*1024,
    env:{PATH:process.env.PATH||'/usr/local/bin:/usr/bin:/bin',PYTHONDONTWRITEBYTECODE:'1'},
  });
  if(result.error||result.status!==0)throw Error('PRIVATE_COLLECTOR_FAILED');
  return JSON.parse(result.stdout);
}
export async function runPrivateWorker(env,inventory,{db,resolve=resolveAccountDeletionTarget,
    reserve=reservePrivateWorkerBudget,collect=collectPrivateWorker,acquire=acquirePrivateSource,
    readiness=runtimePrivilegeReadiness,purge=devPurgeActive,transaction=withTenantTransaction,
    guard=guardDevProjectionWrite}={}){
  const plan=privateWorkerPlan(env,inventory);
  if(!plan)return blocked('NOT_AUTHORIZED');
  db ||= getPool(env);
  if((await db.query('SELECT current_database() AS database')).rows?.[0]?.database!=='jobsearch_dev')return blocked('DATABASE_MISMATCH');
  const owner=await resolve(db,plan.user);
  if(owner?.result!=='FOUND'||owner.user_id!==plan.user||owner.profile_id!==plan.profile||owner.status!=='ACTIVE')return blocked('OWNER_NOT_ACTIVE');
  const auth={user_id:plan.user,profile_id:plan.profile,status:'ACTIVE'};
  // Check deployed schema/role and maintenance before spending provider quota.
  const schema=await readiness(env,{db});
  if(schema?.status!=='ok'||!schema.tenant_tables?.some(x=>x.table==='private_source_posting'&&x.present===true&&x.tenant_id_ready===true))
    return blocked('PRIVATE_SCHEMA_NOT_READY');
  if(await purge(env))return blocked('MAINTENANCE_ACTIVE');
  return acquire({env,auth,source:plan.source,policy:plan.policy},{collect:async({sourceId,method})=>{
    if(sourceId!==plan.source.id||method!==plan.source.method)throw Error('PRIVATE_ROUTE_MISMATCH');
    if(!await reserve(db))throw Error('PRIVATE_BUDGET_NOT_AVAILABLE');
    return collect(plan.request);
  },transaction:(a,fn)=>transaction(a,fn,{env,db}),guard});
}
