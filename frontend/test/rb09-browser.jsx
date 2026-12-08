import React from 'react';
import {createRoot} from 'react-dom/client';
import ZappingDeck from '../src/zapping.jsx';
import {LanguageContext,useText} from '../src/ui-language-context.jsx';
import '../src/index.css';
const language=new URLSearchParams(location.search).get('lang')==='ro'?'ro':'en';
const job={id:'synthetic-1',title:'Senior Project Manager (DATA / IT) — International Delivery',company:'Synthetic company',initial:'S',location:'Bucharest, Romania / European Union',mode:'Hybrid',contractType:'contract',eligibilityState:'INELIGIBLE',eligibilityReason:'GEOGRAPHY_EXCLUDED',fit:82,age:3,source:'Synthetic source',publicationDate:'2026-12-05',description:'Lead international delivery and coordinate project teams. Manage technical dependencies, risks, change and customer communication. '.repeat(8),fitMatrix:[{criterion:'contract_type',weight:30,points:30,grade:5,reason:'MATCH'},{criterion:'work_mode',weight:20,points:15,grade:3,reason:'NO_MATCH'}]};
function Fixture(){
 const t=useText();
 return <div className="jscc-version-b min-h-screen"><header className="b-app-header" style={{height:56}}>JSCC fixture</header><main><div><div className="rb-page-heading"><header className="b-page-header" style={{height:80}}>{t('triage')}</header></div><div className="b-filter-bar"><div className="rb-toolbar"><h1 className="rb-mobile-flux-heading hidden">{t('triage')}</h1><button type="button" className="b-mobile-refresh hidden min-h-11 min-w-11">{t('refreshJobs')}</button><button type="button">{t('filters')}</button></div></div><div className="b-triage-table"><ZappingDeck rows={[job,{...job,id:'synthetic-2',title:'Next card'}]} seedReady seedPending={false} seedCursor={null} seedTotal={2} outboxReady syncPending={0} threshold={75} enqueue={async()=>true} loadPage={async()=>({rows:[],nextCursor:null,provisional:false})} onExit={()=>{}} onDetails={()=>{}} onShortlist={()=>{}} onSeen={()=>{}}/></div></div></main><nav className="b-bottom-nav fixed bottom-0 md:hidden" style={{height:68}}>Fixture navigation</nav></div>;
}
createRoot(document.getElementById('root')).render(<LanguageContext.Provider value={{language,setLanguage:()=>{}}}><Fixture/></LanguageContext.Provider>);
