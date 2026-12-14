// Pure admission preflight. Not a runtime endpoint or permission repository.
// The caller must supply server-derived auth, policy and reviewed source metadata.
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function privateSourceAdmission({environment,auth,policy,source}={}) {
  const deny=reason=>Object.freeze({allowed:false,reason});
  if(environment!=='dev')return deny('DEV_ONLY');
  if(auth?.status!=='ACTIVE'||!UUID.test(String(auth?.profile_id||''))||!UUID.test(String(auth?.user_id||'')))return deny('AUTH_REQUIRED');
  if(policy?.enabled!==true||policy?.owner_profile_id!==auth.profile_id||policy?.owner_user_id!==auth.user_id)return deny('OWNER_POLICY_REQUIRED');
  if(source?.enabled!==true||!Number.isInteger(source?.id)||source.id<1)return deny('SOURCE_DISABLED');
  const grants=Array.isArray(policy.grants)?policy.grants.filter(g=>g?.source_id===source.id):[];
  if(grants.length!==1)return deny('EXACT_SOURCE_GRANT_REQUIRED');
  const g=grants[0];
  if(g.scope!=='PRIVATE_OWNER_ONLY'||g.review_status!=='APPROVED'||!String(g.evidence||'').trim()||g.method!==source.method||!['PUBLIC_API','RSS','PUBLIC_HTML','BROWSER'].includes(g.method))return deny('SOURCE_REVIEW_REQUIRED');
  if(source.permission==='RESTRICTED'||source.permission==='POLICY_EXCLUDED'||source.permission==='LICENSE_REQUIRED'||source.policy_excluded===true)return deny('SOURCE_RESTRICTED');
  return Object.freeze({allowed:true,reason:null,tenant_id:auth.profile_id,source_id:source.id,storage:'TENANT_ONLY'});
}
