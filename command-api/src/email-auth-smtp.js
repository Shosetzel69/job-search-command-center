import nodemailer from 'nodemailer';

export function emailAuthEnabled(env=process.env) {
  return String(env.APP_ENV||'').toLowerCase()==='dev' && env.EMAIL_AUTH_ENABLED==='1';
}

export function smtpConfig(env=process.env) {
  if(!emailAuthEnabled(env))throw new Error('Email authentication disabled');
  const user=String(env.EMAIL_SMTP_USER||'').trim();
  const pass=String(env.EMAIL_SMTP_PASSWORD||'');
  const from=String(env.EMAIL_SMTP_FROM||user).trim();
  if(!/^[^\s@<>]+@gmail\.com$/i.test(user)||!pass||from.toLowerCase()!==user.toLowerCase())throw new Error('SMTP configuration unavailable');
  return {from,options:{host:'smtp.gmail.com',port:587,secure:false,requireTLS:true,auth:{user,pass},tls:{minVersion:'TLSv1.2',rejectUnauthorized:true},connectionTimeout:10000,greetingTimeout:10000,socketTimeout:20000,logger:false,debug:false}};
}

export async function sendEmailCode({email,code,purpose,language='en'},env=process.env,{createTransport=nodemailer.createTransport}={}) {
  if(!/^\d{6}$/.test(code)||!['REGISTER','RESET'].includes(purpose))throw new TypeError('Invalid verification request');
  const {from,options}=smtpConfig(env);
  const transport=createTransport(options);
  const ro=language==='ro';
  const reset=purpose==='RESET';
  const subject=ro?(reset?'JSCC - Resetare parola':'JSCC - Verificare email'):(reset?'JSCC - Password reset':'JSCC - Email verification');
  const text=ro?`Codul tau este ${code}. Expira in 10 minute. Nu transmite codul altor persoane. Daca nu ai solicitat acest cod, ignora mesajul.`:`Your code is ${code}. It expires in 10 minutes. Do not share it. If you did not request this code, ignore this message.`;
  try {
    const result=await transport.sendMail({from,to:{address:email,name:''},subject,text,disableFileAccess:true,disableUrlAccess:true});
    if(!result.accepted?.length||result.rejected?.length)throw new Error('Delivery rejected');
  }catch{
    // Never propagate SMTP diagnostics containing credentials or recipient data.
    throw Object.assign(new Error('Verification delivery unavailable'),{status:503});
  }finally{transport.close();}
}
