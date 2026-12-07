export function assertJobStateOwner(context,patch){
 const hasUser=Object.hasOwn(patch||{},'expected_user_id'),hasProfile=Object.hasOwn(patch||{},'expected_profile_id');
 if(!hasUser&&!hasProfile)return;
 if(!hasUser||!hasProfile||typeof patch.expected_user_id!=='string'||typeof patch.expected_profile_id!=='string'||patch.expected_user_id!==String(context.user_id).toLowerCase()||patch.expected_profile_id!==String(context.profile_id).toLowerCase()){
  throw Object.assign(new Error('Job state account changed'),{status:409});
 }
}
