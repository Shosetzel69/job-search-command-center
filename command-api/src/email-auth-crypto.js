import { createHmac, randomInt, timingSafeEqual, randomBytes } from 'node:crypto';
import argon2 from 'argon2';

export const CODE_TTL_MS = 10 * 60 * 1000;
export const RESEND_INTERVAL_MS = 60 * 1000;
export const MAX_CODE_ATTEMPTS = 5;
export const PASSWORD_OPTIONS = Object.freeze({type:argon2.argon2id,memoryCost:19456,timeCost:2,parallelism:1,hashLength:32});

export function normalizeEmail(value) {
  if(typeof value !== 'string') throw new TypeError('Invalid email');
  const email=value.trim().toLowerCase();
  if(email.length>254 || !/^[^\s@\x00-\x1f\x7f]+@[^\s@\x00-\x1f\x7f]+\.[^\s@\x00-\x1f\x7f]+$/.test(email) || email.split('@')[0].length>64) throw new TypeError('Invalid email');
  return email;
}

export function validPassword(value) {
  return typeof value==='string' && Array.from(value).length>=15 && Buffer.byteLength(value,'utf8')<=1024;
}

export async function hashPassword(value) {
  if(!validPassword(value)) throw new TypeError('Invalid password');
  return argon2.hash(value,{...PASSWORD_OPTIONS,salt:randomBytes(16)});
}

export async function verifyPassword(hash,value) {
  if(typeof hash!=='string'||!hash.startsWith('$argon2id$')||!validPassword(value))return false;
  try{return await argon2.verify(hash,value);}catch{return false;}
}

export function generateCode() {
  return String(randomInt(0,1000000)).padStart(6,'0');
}

export function digestCode({key,id,email,purpose,code}) {
  if(typeof key!=='string'||Buffer.byteLength(key)<32)throw new Error('Email verification key not configured');
  if(!['REGISTER','RESET'].includes(purpose)||!/^\d{6}$/.test(code)||typeof id!=='string'||!id)throw new TypeError('Invalid challenge');
  return createHmac('sha256',key).update(JSON.stringify(['jscc-email-v1',id,normalizeEmail(email),purpose,code])).digest('hex');
}

export function compareCodeDigest(expected,actual) {
  if(typeof expected!=='string'||typeof actual!=='string'||!/^[a-f0-9]{64}$/.test(expected)||!/^[a-f0-9]{64}$/.test(actual))return false;
  return timingSafeEqual(Buffer.from(expected,'hex'),Buffer.from(actual,'hex'));
}
