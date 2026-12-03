import { getPool,withTransaction } from './db/pool.js';
import { normalizeEmail,validPassword,hashPassword,verifyPassword } from './email-auth-crypto.js';
import { emailAuthEnabled,sendEmailCode,smtpConfig } from './email-auth-smtp.js';
import { takeEmailRateLimit,issueEmailChallenge,consumeEmailChallenge,pruneExpiredEmailAuth } from './email-auth-challenges.js';
import { provisionVerifiedEmailIdentity,completeEmailProvisioning,emailCredential } from './multiuser-repository.js';

const fail=(status,message)=>Object.assign(new Error(message),{status});
const generic=()=>fail(401,'Invalid email or credentials');
const accepted=Object.freeze({status:'accepted'});
const hour=3600000;
let dummyHashPromise;
function dummyHash(){return dummyHashPromise??=hashPassword('jscc dummy password never used for login');}

export function emailAuthReady(env=process.env){
  if(!emailAuthEnabled(env)||!env.EMAIL_AUTH_HMAC_KEY||Buffer.byteLength(env.EMAIL_AUTH_HMAC_KEY)<32)return false;
  try{smtpConfig(env);return true;}catch{return false;}
}

export async function executeEmailAuth(action,input,env=process.env,{db=getPool(env),send=sendEmailCode}={}){
  if(!emailAuthReady(env))throw fail(503,'Email authentication unavailable');
  if(!input||typeof input!=='object'||Array.isArray(input))throw fail(400,'Invalid request');
  // A shared ceiling limits distributed abuse even without a trusted client IP.
  if(!await takeEmailRateLimit('global','all',120,hour,env,{db}))throw fail(429,'Try again later');
  await pruneExpiredEmailAuth(env,{db});
  let email;try{email=normalizeEmail(input.email);}catch{throw fail(400,'Invalid email');}
  const login=action==='login';
  const requestCode=action==='register-code'||action==='reset-code';
  const purpose=action.startsWith('register')?'REGISTER':'RESET';
  if(!await takeEmailRateLimit(login?'login':requestCode?'send':'confirm',email,login?10:requestCode?5:15,hour,env,{db}))throw fail(429,'Try again later');
  if(requestCode){
    const row=await emailCredential(email,env,{db});
    const exists=await db.query("SELECT identity_id FROM user_identity WHERE lower(email)=$1 LIMIT 1",[email]);
    const allowed=purpose==='REGISTER'?!exists.rows.length:Boolean(row&&row.status==='ACTIVE'&&!row.deletion_started_at&&row.email_verified);
    // Never issue a usable challenge for an ineligible account. Still use the same persistent throttle and acknowledgement.
    // Persist the challenge for both cases to avoid revealing account existence.
    const challenge=await issueEmailChallenge(email,purpose,env,{db,eligible:allowed});
    if(challenge&&allowed){
      try{await send({...challenge,language:input.language},env);}
      catch{/* Generic acknowledgement protects account existence. Delivery is not guaranteed. */}
    }
    return accepted;
  }
  if(login){
    const row=await emailCredential(email,env,{db});
    const hash=row?.password_hash||await dummyHash();
    const verified=await verifyPassword(hash,input.password);
    if(!verified||!row||row.status!=='ACTIVE'||row.deletion_started_at||!row.email_verified)throw generic();
    return {context:await completeEmailProvisioning(row,env,{db}),credentialHash:hash};
  }
  if(!['register','reset'].includes(action))throw fail(404,'Unknown email authentication action');
  if(!validPassword(input.password))throw fail(400,'Invalid password');
  if(!await consumeEmailChallenge(email,purpose,input.code,env,{db}))throw generic();
  const hash=await hashPassword(input.password);
  if(action==='register'){
    try{return {context:await provisionVerifiedEmailIdentity(email,hash,env,{db}),credentialHash:hash};}
    catch(error){if(error.status===409)throw generic();throw error;}
  }
  const row=await emailCredential(email,env,{db});
  if(!row||row.status!=='ACTIVE'||row.deletion_started_at||!row.email_verified)throw generic();
  await withTransaction(async tx=>{
    const account=await tx.query('SELECT status,deletion_started_at FROM app_user WHERE user_id=$1 FOR UPDATE',[row.user_id]);
    if(account.rows[0]?.status!=='ACTIVE'||account.rows[0]?.deletion_started_at)throw generic();
    const updated=await tx.query(`UPDATE email_password_credential SET password_hash=$1,updated_at=now()
      WHERE identity_id=(SELECT identity_id FROM user_identity WHERE user_id=$2 AND provider='EMAIL') RETURNING identity_id`,[hash,row.user_id]);
    if(updated.rows.length!==1)throw generic();
    await tx.query('UPDATE user_session SET revoked_at=COALESCE(revoked_at,now()) WHERE user_id=$1',[row.user_id]);
  },{env,db});
  return {status:'reset'};
}
