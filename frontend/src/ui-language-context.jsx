import React, {useState,useCallback,useEffect} from 'react';
import {readLanguage,saveLanguage,translate} from './ui-language.mjs';
export const LanguageContext=React.createContext({language:'en',setLanguage:()=>{}});
export function LanguageProvider({children}){
  const [language,setCurrent]=useState(()=>{try{return readLanguage(window.localStorage);}catch{return 'en';}});
  const setLanguage=useCallback(value=>{let next;try{next=saveLanguage(window.localStorage,value);}catch{next=value==='ro'?'ro':'en';}setCurrent(next);},[]);
  useEffect(()=>{document.documentElement.lang=language;},[language]);
  return <LanguageContext.Provider value={{language,setLanguage}}>{children}</LanguageContext.Provider>;
}
export function useText(){const {language}=React.useContext(LanguageContext);return key=>translate(language,key);}
export function LanguageSelector(){const {language,setLanguage}=React.useContext(LanguageContext);const t=useText();return <label className="flex min-h-11 items-center gap-2 text-sm"><span>{t('language')}</span><select aria-label={t('language')} value={language} onChange={e=>setLanguage(e.target.value)} className="rounded border border-slate-300 bg-white px-2 py-2 text-slate-800"><option value="en">English</option><option value="ro">Romana</option></select></label>;}
