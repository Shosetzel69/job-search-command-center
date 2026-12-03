import {randomUUID,createHmac} from 'node:crypto';
import {getPool,withTransaction} from './db/pool.js';
import {normalizeEmail,generateCode,digestCode,compareCodeDigest,CODE_TTL_MS,RESEND_INTERVAL_MS,MAX_CODE_ATTEMPTS} from './email-auth-crypto.js';

const keyFor=env=>{
  const key=env.EMAIL_AUTH_HMAC_KEY;
  if(typeof key!=='string'||Buffer.byteLength(key)<32)throw Object.assign(new Error('Email authentication unavailable'),{status:503});
  return key;
};
const bucket=(key,value)=>createHmac('sha256',key).update(JSON.stringify(value)).digest('hex');
export async function takeEmailRateLimit(scope,value,limit,windowMs,env=process.env,{db=getPool(env),now=new Date()}={}){
  const k=bucket(keyFor(env),['rate',scope,value]);
  const start=new Date(Math.floor(now.getTime()/windowMs)*windowMs);
  const result=await db.query(`INSERT INTO email_auth_rate_limit(bucket_key,window_start,attempts) VALUES ($1,$2,1)
    ON CONFLICT(bucket_key,window_start) DO UPDATE SET attempts=email_auth_rate_limit.attempts+1
    WHERE email_auth_rate_limit.attempts<$3 RETURNING attempts`,[k,start,limit]);
  return result.rows.length===1;
}

export async function issueEmailChallenge(email,purpose,env=process.env,{db=getPool(env),now=new Date(),eligible=true}={}){
  email=normalizeEmail(email);
  const key=keyFor(env),id=randomUUID(),code=generateCode();
  const expires=new Date(now.getTime()+CODE_TTL_MS);
  const cutoff=new Date(now.getTime()-RESEND_INTERVAL_MS);
  const digest=digestCode({key,id,email,purpose,code:eligible?code:generateCode()});
  const result=await db.query(`INSERT INTO email_auth_challenge(challenge_id,email,purpose,code_digest,created_at,expires_at,consumed_at)
    VALUES ($1,$2,$3,$4,$5,$6,$8)
    ON CONFLICT(email,purpose) DO UPDATE SET challenge_id=EXCLUDED.challenge_id,code_digest=EXCLUDED.code_digest,
      created_at=EXCLUDED.created_at,expires_at=EXCLUDED.expires_at,attempts=0,consumed_at=EXCLUDED.consumed_at
    WHERE email_auth_challenge.created_at<=$7 RETURNING challenge_id`,[id,email,purpose,digest,now,expires,cutoff,eligible?null:now]);
  return result.rows.length&&eligible?{id,email,purpose,code}:null;
}

export async function consumeEmailChallenge(email,purpose,code,env=process.env,{db=getPool(env),now=new Date()}={}){
  email=normalizeEmail(email);
  if(typeof code!=='string'||!/^\d{6}$/.test(code)||!['REGISTER','RESET'].includes(purpose))return false;
  const key=keyFor(env);
  return withTransaction(async tx=>{
    const result=await tx.query('SELECT challenge_id,code_digest,attempts,expires_at,consumed_at FROM email_auth_challenge WHERE email=$1 AND purpose=$2 FOR UPDATE',[email,purpose]);
    const row=result.rows[0];
    if(!row||row.consumed_at||Number(row.attempts)>=MAX_CODE_ATTEMPTS||new Date(row.expires_at)<=now)return false;
    const valid=compareCodeDigest(row.code_digest,digestCode({key,id:String(row.challenge_id),email,purpose,code}));
    await tx.query('UPDATE email_auth_challenge SET attempts=attempts+1,consumed_at=CASE WHEN $2 THEN $3 ELSE consumed_at END WHERE challenge_id=$1',[row.challenge_id,valid,now]);
    return valid;
  },{env,db});
}

 // Bounded expiry housekeeping: only expired challenges and obsolete rate windows.
 // Never remove active challenges or current rate-limit buckets.
 export async function pruneExpiredEmailAuth(env=process.env,{db=getPool(env),now=new Date()}={}){
   const cutoff=new Date(now.getTime()-24*3600000);
   await db.query('DELETE FROM email_auth_challenge WHERE challenge_id IN (SELECT challenge_id FROM email_auth_challenge WHERE expires_at<$1 ORDER BY expires_at LIMIT 200)',[cutoff]);
   await db.query('DELETE FROM email_auth_rate_limit WHERE (bucket_key,window_start) IN (SELECT bucket_key,window_start FROM email_auth_rate_limit WHERE window_start<$1 ORDER BY window_start LIMIT 200)',[cutoff]);
 }
