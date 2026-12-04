import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeEmail,validPassword,hashPassword,verifyPassword,generateCode,digestCode,compareCodeDigest} from '../src/email-auth-crypto.js';
import {emailAuthEnabled,smtpConfig,sendEmailCode} from '../src/email-auth-smtp.js';

test('email normalization preserves distinct addresses and rejects malformed input',()=>{
 assert.equal(normalizeEmail('  Person@Example.com '),'person@example.com');
 assert.notEqual(normalizeEmail('person+tag@example.com'),normalizeEmail('person@example.com'));
 for(const email of ['','x@y','x@@example.com','x\ny@example.com'])assert.throws(()=>normalizeEmail(email));
});
test('Argon2id password hashes are salted and verify only the correct password',async()=>{
 const password='a long unique password';
 assert.equal(validPassword('too short'),false);
 const first=await hashPassword(password),second=await hashPassword(password);
 assert.match(first,/^\$argon2id\$/);assert.notEqual(first,second);
 assert.equal(await verifyPassword(first,password),true);
 assert.equal(await verifyPassword(first,'a different long password'),false);
 assert.equal(await verifyPassword('invalid',password),false);
});
test('verification code digest binds purpose, address and challenge ID',()=>{
 const code=generateCode();assert.match(code,/^\d{6}$/);
 const input={key:'k'.repeat(32),id:'challenge-1',email:'person@example.com',purpose:'REGISTER',code};
 const digest=digestCode(input);
 assert.equal(compareCodeDigest(digest,digestCode(input)),true);
 for(const change of [{purpose:'RESET'},{id:'challenge-2'},{email:'other@example.com'},{code:code==='000000'?'000001':'000000'}]){
   assert.equal(compareCodeDigest(digest,digestCode({...input,...change})),false);
 }
 assert.throws(()=>digestCode({...input,key:'short'}));
});
test('SMTP is disabled outside DEV; DEV transport requires STARTTLS and does not expose errors',async()=>{
 assert.equal(emailAuthEnabled({APP_ENV:'prod',EMAIL_AUTH_ENABLED:'1'}),false);
 assert.equal(emailAuthEnabled({APP_ENV:'dev'}),false);
 const env={APP_ENV:'dev',EMAIL_AUTH_ENABLED:'1',EMAIL_SMTP_USER:'support@example.com',EMAIL_SMTP_PASSWORD:'test-placeholder'};
 assert.throws(()=>smtpConfig(env));
 env.EMAIL_SMTP_USER='support@gmail.com';
 const config=smtpConfig(env);
 assert.equal(config.options.requireTLS,true);assert.equal(config.options.port,587);assert.equal(config.options.tls.rejectUnauthorized,true);
 let closed=false;
 await assert.rejects(sendEmailCode({email:'person@example.com',purpose:'REGISTER',code:'123456'},env,{createTransport:()=>({sendMail:async()=>{throw new Error('private diagnostic');},close:()=>{closed=true;}})}),{message:'Verification delivery unavailable'});
 assert.equal(closed,true);
});
