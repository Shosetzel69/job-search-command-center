// DEV candidate repository. No dispatcher or HTTP write route.
// Staged DDL must pass lifecycle and Nile review before registration.
import {privateSourceAdmission} from './private-source-admission.js';
const err=(message,status=400)=>Object.assign(new Error(message),{status});
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function owner(tx,auth){
 if(auth?.status!=='ACTIVE'||!UUID.test(String(auth.profile_id||''))||!UUID.test(String(auth.user_id||''))||tx?.tenantId!==auth.profile_id||tx?.authContext?.user_id!==auth.user_id||typeof tx?.query!=='function')throw err('Private tenant boundary denied',403);
 return auth.profile_id;
}
const text=(value,max)=>{if(typeof value!=='string'||!value.trim()||value.length>max||/[\u0000-\u001f]/.test(value))throw err('Invalid posting metadata');return value.trim();};
function date(value){if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value)||!Number.isFinite(Date.parse(value)))throw err('Invalid UTC timestamp');const parsed=new Date(value);if(parsed.toISOString().slice(0,19)!==value.slice(0,19))throw err('Invalid UTC timestamp');return parsed;}
export function normalizePrivatePosting(record,source,observedAt,retentionDays){
 if(!record||typeof record!=='object'||Array.isArray(record))throw err('Invalid posting');
 if(!Number.isInteger(retentionDays)||retentionDays<1||retentionDays>30)throw err('Explicit retention policy required',403);
 const observed=date(observedAt);
 const raw=text(record.source_url,2048);
 let url;try{url=new URL(raw);}catch{throw err('Invalid posting URL');}
 if(url.protocol!=='https:'||url.username||url.password||url.port||!Array.isArray(source?.detail_hosts)||!source.detail_hosts.includes(url.hostname))throw err('Unreviewed posting origin');
 const publication=record.publication_at==null?null:date(record.publication_at);
 if(publication&&publication>observed)throw err('Future publication date');
 return Object.freeze({provider_posting_id:text(record.provider_posting_id,512),source_url:url.href,title:text(record.title,300),
 publication_at:publication?.toISOString()||null,observed_at:observed.toISOString(),retention_until:new Date(observed.getTime()+retentionDays*86400000).toISOString(),
 posting_status:['OPEN','CLOSED','UNKNOWN'].includes(record.posting_status)?record.posting_status:'UNKNOWN',
 eligibility_state:['ELIGIBLE','INELIGIBLE','UNKNOWN'].includes(record.eligibility_state)?record.eligibility_state:'UNKNOWN'});
}
// Inputs are server-owned. Never pass HTTP body as source, policy or adapter record.
export async function savePrivatePostingsTx(tx,{environment,auth,policy,source,records,observedAt}){
 const tenant=owner(tx,auth);
 const admission=privateSourceAdmission({environment,auth,policy,source});
 if(!admission.allowed||admission.tenant_id!==tenant)throw err('Private source admission denied',403);
 if(!Array.isArray(records)||records.length>30)throw err('Private batch limit');
 const grant=policy.grants.find(g=>g.source_id===source.id);
 const rows=records.map(record=>normalizePrivatePosting(record,source,observedAt,grant.retention_days));
 if(new Set(rows.map(x=>x.provider_posting_id)).size!==rows.length)throw err('Duplicate posting in batch');
 for(const row of rows){
   await tx.query(`INSERT INTO private_source_posting(tenant_id,source_id,provider_posting_id,source_url,title,publication_at,observed_at,retention_until,posting_status,eligibility_state)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
    ON CONFLICT(tenant_id,source_id,provider_posting_id) DO UPDATE SET
    source_url=EXCLUDED.source_url,title=EXCLUDED.title,publication_at=EXCLUDED.publication_at,observed_at=EXCLUDED.observed_at,retention_until=EXCLUDED.retention_until,posting_status=EXCLUDED.posting_status,eligibility_state=EXCLUDED.eligibility_state
    WHERE private_source_posting.observed_at<EXCLUDED.observed_at`,
    [tenant,source.id,row.provider_posting_id,row.source_url,row.title,row.publication_at,row.observed_at,row.retention_until,row.posting_status,row.eligibility_state]);
 }
 return {accepted:rows.length};
}
export async function readPrivateFeedTx(tx,{auth,environment,asOf,limit=30}){
 const tenant=owner(tx,auth);
 if(environment!=='dev')throw err('DEV only',403);
 if(!Number.isInteger(limit)||limit<1||limit>50)throw err('Invalid feed limit');
 const anchor=date(asOf).toISOString();
 const result=await tx.query(`SELECT source_id,provider_posting_id,source_url,title,publication_at,observed_at
 FROM private_source_posting WHERE tenant_id=$1 AND posting_status='OPEN' AND eligibility_state='ELIGIBLE'
 AND publication_at>=$2::timestamptz-interval '24 hours' AND publication_at<=$2::timestamptz
 AND observed_at<=$2::timestamptz AND retention_until>$2::timestamptz
 ORDER BY publication_at DESC,source_id,provider_posting_id LIMIT $3`,[tenant,anchor,limit]);
 return {items:result.rows.map(({source_id,provider_posting_id,source_url,title,publication_at,observed_at})=>({source_id,provider_posting_id,source_url,title,publication_at,observed_at})),scope:'PRIVATE_OWNER_ONLY'};
}

 // Bounded to the authenticated tenant; caller owns the server clock.
 export async function expirePrivatePostingsTx(tx,{auth,environment,asOf}){
  const tenant=owner(tx,auth);
  if(environment!=='dev')throw err('DEV only',403);
  const anchor=date(asOf).toISOString();
  const result=await tx.query('DELETE FROM private_source_posting WHERE tenant_id=$1 AND retention_until<=$2::timestamptz',[tenant,anchor]);
  return {deleted:result.rowCount};
 }
