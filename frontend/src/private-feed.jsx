import React,{useEffect,useState,useContext} from 'react';
import {LanguageContext} from './ui-language-context.jsx';
function safeLink(value){try{const u=new URL(value);return u.protocol==='https:'&&!u.username&&!u.password?u.href:null;}catch{return null;}}
export default function PrivateFeed({token,request}){
 const {language}=useContext(LanguageContext);
 const ro=language==='ro';
 const [payload,setPayload]=useState(null);
 const [refresh,setRefresh]=useState(0);
 useEffect(()=>{
  let current=true;setPayload(null);
  const controller=new AbortController();
  request('/me/private-feed',token,{signal:controller.signal}).then(value=>{if(current)setPayload(value);}).catch(()=>{if(current)setPayload({enabled:false});});
  return()=>{current=false;controller.abort();};
 },[token,request,refresh]);
 if(payload?.enabled!==true)return null;
 const items=Array.isArray(payload.items)?payload.items:[];
 return <section aria-label={ro?'Feed privat':'Private Feed'} className="rounded-xl border border-slate-200 bg-white p-3">
  <div className="flex items-center justify-between gap-2"><h2 className="font-semibold text-slate-800">{ro?'Feed privat - ultimele 24h':'Private Feed - last 24h'}</h2><button type="button" className="text-sm text-blue-700 underline" onClick={()=>setRefresh(x=>x+1)}>{ro?'Actualizeaza lista':'Refresh list'}</button></div>
  <p className="text-xs text-slate-500">{ro?'Doar pentru contul tau. Separat de Feed-ul comun.':'Only for your account. Separate from the shared Feed.'}</p>
  {!items.length&&<p className="mt-2 text-sm text-slate-500">{ro?'Nicio oferta privata verificata.':'No verified private postings.'}</p>}
  <ul className="mt-2 divide-y divide-slate-100">{items.map(row=>{const link=safeLink(row.source_url);return <li key={row.source_id+':'+row.provider_posting_id} className="py-2 text-sm">{link?<a href={link} target="_blank" rel="noopener noreferrer" className="font-semibold text-blue-700 underline">{row.title}</a>:<span>{row.title}</span>}{Number(row.source_id)===5&&<div className="text-xs text-slate-500">Jobs by Euro Remote Talent</div>}<div className="text-xs text-slate-500">{row.publication_at?new Date(row.publication_at).toLocaleString(ro?'ro-RO':'en-GB'):'—'}</div></li>;})}</ul>
 </section>;
}
