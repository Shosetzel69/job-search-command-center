// Read-only private Feed entrypoint. No client-supplied tenant/source/time.
import {withTenantTransaction} from './db/tenant-gateway.js';
import {readPrivateFeedTx} from './private-source-posting.js';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export async function privateFeed(auth,env=process.env,{transaction=withTenantTransaction,now=()=>new Date()}={}){
 const disabled={enabled:false,items:[]};
 if(env.APP_ENV!=='dev'||env.JSCC_PRIVATE_FEED_ENABLED!=='true'||env.JSCC_PRIVATE_SCHEMA_LIFECYCLE_ENABLED!=='true')return disabled;
 if(auth?.status!=='ACTIVE'||!UUID.test(String(auth.user_id||''))||!UUID.test(String(auth.profile_id||'')))return disabled;
 if(auth.user_id!==env.JSCC_PRIVATE_FEED_OWNER_USER_ID||auth.profile_id!==env.JSCC_PRIVATE_FEED_OWNER_PROFILE_ID)return disabled;
 const result=await transaction(auth,tx=>readPrivateFeedTx(tx,{auth,environment:'dev',asOf:now().toISOString()}),{env});
 return {enabled:true,...result};
}
