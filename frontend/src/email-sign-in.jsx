import React,{useState,useContext} from 'react';
import {LanguageContext,useText} from './ui-language-context.jsx';
export function EmailSignIn({onAuthenticated,disabled}){
 const t=useText(),{language}=useContext(LanguageContext);
 const [mode,setMode]=useState('login'),[email,setEmail]=useState(''),[password,setPassword]=useState(''),[code,setCode]=useState(''),[sent,setSent]=useState(false),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[error,setError]=useState('');
 const change=next=>{setMode(next);setPassword('');setCode('');setSent(false);setMessage('');setError('');};
 const request=async action=>{
  const response=await fetch('/auth/email/'+action,{method:'POST',credentials:'same-origin',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password:action.endsWith('-code')?undefined:password,code:action.endsWith('-code')?undefined:code,language})});
  if(!response.ok)throw Object.assign(new Error('Authentication failed'),{status:response.status});
  return response.json();
 };
 const submit=async e=>{
  e.preventDefault();if(busy||disabled)return;setBusy(true);setError('');setMessage('');
  try{
   if(mode!=='login'&&!sent){await request(mode+'-code');setSent(true);setMessage('emailCodeSent');return;}
   const result=await request(mode);setPassword('');setCode('');
   if(mode==='reset'){change('login');setMessage('emailResetDone');}else await onAuthenticated(result);
  }catch(e){setError(e.status===429?'emailRateLimit':e.status===503?'emailUnavailable':'emailInvalid');}finally{setBusy(false);}
 };
 const inputClass='w-full rounded-lg border border-slate-400 bg-white px-3 py-2 text-slate-900 min-h-11';
 return <form onSubmit={submit} className="mt-3 w-full max-w-sm space-y-3 text-left" aria-label={t('emailSignIn')}>
  {mode!=='login'&&<h2 className="text-base font-semibold">{t(mode==='register'?'emailRegister':'emailForgot')}</h2>}
  <label className="block text-sm">{t('emailAddress')}<input className={inputClass} required type="email" autoComplete="email" maxLength={254} value={email} readOnly={sent} onChange={e=>setEmail(e.target.value)}/></label>
  {sent&&<label className="block text-sm">{t('emailCode')}<input className={inputClass} required inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} value={code} onChange={e=>setCode(e.target.value)}/></label>}
  {(mode==='login'||sent)&&<label className="block text-sm">{t('emailPassword')}<input className={inputClass} required type="password" autoComplete={mode==='login'?'current-password':'new-password'} minLength={15} maxLength={1024} value={password} onChange={e=>setPassword(e.target.value)}/>{mode!=='login'&&<small>{t('emailPasswordRule')}</small>}</label>}
  {message&&<p role="status" className="text-sm">{t(message)}</p>}
  {error&&<p role="alert" className="text-sm text-red-600">{t(error)}</p>}
  <button type="submit" disabled={busy||disabled} className="min-h-11 w-full rounded-lg bg-blue-700 px-4 font-semibold text-white disabled:opacity-60">{t(busy?'emailProcessing':mode!=='login'&&!sent?'emailSendCode':mode==='login'?'emailSignIn':mode==='register'?'emailRegister':'emailReset')}</button>
  {sent&&<button type="button" disabled={busy||disabled} className="min-h-11 text-sm underline" onClick={()=>change(mode)}>{t('emailRestart')}</button>}
  <div className="flex flex-wrap items-center justify-between gap-x-4 text-sm">
    {(mode==='login'?['register','reset']:['login']).map(value=><button type="button" key={value} disabled={busy||disabled} onClick={()=>change(value)} className="min-h-11 border-0 bg-transparent p-0 font-medium text-blue-700 underline-offset-4 hover:underline xl:text-sky-300 disabled:opacity-50">{t(({login:'emailSignIn',register:'emailRegister',reset:'emailForgot'})[value])}</button>)}
  </div>
 </form>;
}
