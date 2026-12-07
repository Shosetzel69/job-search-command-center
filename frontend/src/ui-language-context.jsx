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
export function LanguageSelector(){const {language,setLanguage}=React.useContext(LanguageContext);const t=useText();return <div role="group" aria-label={t('language')} className="rb-language-selector">{['ro','en'].map(code=><button type="button" key={code} aria-pressed={language===code} onClick={()=>setLanguage(code)}>{code.toUpperCase()}</button>)}</div>;}
