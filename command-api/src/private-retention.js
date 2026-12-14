// Reuse existing authenticated scheduler tick. No standalone endpoint or service.
import {getPool} from './db/pool.js';
import {privateSchemaLifecycleEnabled} from './db/personal-table-registry.js';
import {resolveAccountDeletionTarget,withTenantTransaction,guardDevProjectionWrite} from './db/tenant-gateway.js';
import {devPurgeActive} from './runtime-gcp.js';
import {expirePrivatePostingsTx} from './private-source-posting.js';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export async function runPrivateRetention(env=process.env,{now=new Date(),db,resolve=resolveAccountDeletionTarget,transaction=withTenantTransaction,guard=guardDevProjectionWrite,purge=devPurgeActive,expire=expirePrivatePostingsTx}={}){
 const skip=reason=>({outcome:'NO_OP',reason});
 if(!privateSchemaLifecycleEnabled(env)||env.JSCC_PRIVATE_RETENTION_ENABLED!=='true'||env.GCP_PROJECT_ID!=='jscc-dev'||env.JSCC_RUNTIME_BACKEND!=='gcp')return skip('DISABLED');
 const user=env.JSCC_PRIVATE_FEED_OWNER_USER_ID,profile=env.JSCC_PRIVATE_FEED_OWNER_PROFILE_ID;
 if(!UUID.test(user||'')||!UUID.test(profile||''))return skip('OWNER_UNCONFIGURED');
 const anchor=now.toISOString(),day=anchor.slice(0,10);
 const pool=db||getPool(env);
 const state=(await pool.query("SELECT state->>'private_retention_day' AS day FROM scheduler_state WHERE singleton=true")).rows?.[0];
 if(!state)return skip('SCHEDULER_STATE_MISSING');
 if(state.day===day)return skip('ALREADY_COMPLETED');
 if(await purge(env))return skip('MAINTENANCE_ACTIVE');
 const owner=await resolve(pool,user);
 if(owner?.result!=='FOUND'||owner.user_id!==user||owner.profile_id!==profile||owner.status!=='ACTIVE')return skip('OWNER_NOT_ACTIVE');
 const auth={user_id:user,profile_id:profile,status:'ACTIVE'};
 const result=await transaction(auth,async tx=>{await guard(tx,env);return expire(tx,{auth,environment:'dev',asOf:anchor});},{env,db:pool});
 await pool.query("UPDATE scheduler_state SET state=jsonb_set(state,'{private_retention_day}',to_jsonb($1::text),true),updated_at=now() WHERE singleton=true",[day]);
 return {outcome:'COMPLETED',deleted:result.deleted};
}
