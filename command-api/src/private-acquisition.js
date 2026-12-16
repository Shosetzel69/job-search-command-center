// Internal candidate orchestration; no HTTP route, scheduler dispatch or network implementation.
// Dependencies must be server-owned. A directory entry cannot authorize collection.
import {privateSourceAdmission} from './private-source-admission.js';
import {savePrivatePostingsTx} from './private-source-posting.js';
import {withTenantTransaction,guardDevProjectionWrite} from './db/tenant-gateway.js';
import {privateSchemaLifecycleEnabled} from './db/personal-table-registry.js';
const denied=reason=>({outcome:'BLOCKED',reason,accepted:0});
export async function acquirePrivateSource({env={},auth,source,policy},{collect,transaction=withTenantTransaction,guard=guardDevProjectionWrite,now=()=>new Date()}={}){
 if(!privateSchemaLifecycleEnabled(env)||env.JSCC_PRIVATE_ACQUISITION_ENABLED!=='true')return denied('DISABLED');
 if(auth?.user_id!==env.JSCC_PRIVATE_FEED_OWNER_USER_ID||auth?.profile_id!==env.JSCC_PRIVATE_FEED_OWNER_PROFILE_ID)return denied('OWNER_MISMATCH');
 const admission=privateSourceAdmission({environment:env.APP_ENV,auth,policy,source});
 if(!admission.allowed)return denied(admission.reason);
 if(source.adapter_status!=='VERIFIED_RUNTIME'||source.permission!=='APPROVED_PRIVATE'||typeof collect!=='function')return denied('CONNECTOR_UNVERIFIED');
 const batch=await collect({sourceId:source.id,method:source.method});
 if(batch?.source_id!==source.id||batch?.storage!=='PRIVATE_OWNER_ONLY'||!Array.isArray(batch.records)||batch.records.length>30)throw Error('INVALID_PRIVATE_BATCH');
 const records=batch.records.map(row=>{
  if(!row||typeof row!=='object'||Array.isArray(row))throw Error('INVALID_PRIVATE_RECORD');
  // Positive claims require explicit provider evidence from the reviewed adapter.
  const explicit=(key)=>typeof row.evidence?.[key]==='string'&&row.evidence[key].trim().length>0;
  return {provider_posting_id:row.provider_posting_id,title:row.title,source_url:row.source_url,
    publication_at:explicit('publication')?row.publication_at:null,
    posting_status:explicit('availability')?row.posting_status:'UNKNOWN',
    eligibility_state:explicit('eligibility')?row.eligibility_state:'UNKNOWN'};
 });
 const observedAt=now().toISOString();
 const result=await transaction(auth,async tx=>{
  await guard(tx,env);
  return savePrivatePostingsTx(tx,{environment:'dev',auth,source,policy,records,observedAt});
 },{env});
 return {outcome:'COLLECTED',accepted:result.accepted,coverage_verified:false};
}
