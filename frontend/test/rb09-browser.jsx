import React,{useState} from 'react';
import {createRoot} from 'react-dom/client';
import {ApplicationHeader,Header,KPIGrid,Filters,Sidebar,JobTable,BottomNav} from '../src/main.jsx';
import {LanguageContext} from '../src/ui-language-context.jsx';
import '@fontsource/inter/400.css';
import '@fontsource/inter/500.css';
import '@fontsource/inter/600.css';
import '@fontsource/inter/700.css';
import '@fontsource/space-grotesk/500.css';
import '@fontsource/space-grotesk/600.css';
import '@fontsource/space-grotesk/700.css';
const query=new URLSearchParams(location.search);
const language=query.get('lang')==='ro'?'ro':'en',scenario=query.get('scenario')||'terminal',stress=query.get('stress')==='1';
const job={id:'synthetic-1',title:stress?'Senior International Technical Delivery and Programme Manager (DATA / IT) — Enterprise Integration and Transformation':'Senior Project Manager (DATA / IT) — International Delivery',company:'Synthetic company',initial:'S',location:stress?'Bucharest, Romania / European Union / EMEA and United Kingdom':'Bucharest, Romania / European Union',mode:'Hybrid',contractType:'contract',eligibilityState:'INELIGIBLE',eligibilityReason:'GEOGRAPHY_EXCLUDED',fit:82,age:3,source:'Synthetic source',publicationDate:'2026-12-05',description:'Lead international delivery and coordinate project teams. Manage technical dependencies, risks, change and customer communication. '.repeat(8),fitMatrix:[{criterion:'contract_type',weight:30,points:30,grade:5,reason:'MATCH'},{criterion:'work_mode',weight:20,points:15,grade:3,reason:'NO_MATCH'}]};
const second={...job,id:'synthetic-2',title:'Second card'},third={...job,id:'synthetic-3',title:'Third card'},fourth={...job,id:'synthetic-4',title:'Fourth card'};
const empty=scenario==='empty'||scenario==='provisional',continuation=['continuation','retry','offline-continuation'].includes(scenario);
const rows=empty?[]:[job,second],seedCursor=continuation?'cursor-2':null;
window.__rb09Requests=[];window.__rb09Patches=[];
const loadPage=async cursor=>{
 window.__rb09Requests.push(cursor);
 if(scenario==='retry'&&window.__rb09Requests.length===1)throw Error('Synthetic connection failure');
 if(query.get('delay')==='slow')await new Promise(resolve=>setTimeout(resolve,80));
 return {rows:continuation?[third,fourth]:scenario==='provisional'?[job,second]:[],nextCursor:null,provisional:false};
};
const enqueue=async(id,patch)=>{window.__rb09Patches.push({id,patch});return true;};
const noop=()=>{},counts={jobs:4,analysis:0,archived:0,applications:0},metrics={jobs:4,high:2,reposts:0,remote:2,threshold:75,freshness:24};
const headerProps={email:'fixture@example.invalid',environment:'dev',view:'jobs',onView:noop,counts,role:'ADMIN',freshness:'2026-12-05T00:00:00Z',onLogout:noop,onDeleteAccount:noop};
const zapping={seedCursor,seedTotal:empty?(scenario==='empty'?0:null):continuation?4:2,outboxReady:true,syncPending:query.get('pending')==='1'?2:0,syncError:false,pendingItems:[],threshold:75,enqueue,loadPage,onShortlist:noop,onSeen:noop};
function Fixture(){
 const [filters,setFilters]=useState({triageOnly:true,seenOnly:false,search:'',quick:'all',unknownFamily:false,freshness:24,workModes:['Remote','Hybrid','Onsite'],roleSubfamilies:[],roleSubfamiliesNone:false,contractTypes:[],contractTypesNone:false,minFit:'',sort:'fit-desc',pageSize:20});
 const toolbar={view:'jobs',page:1,totalPages:1,hasMore:false,busy:false,previous:noop,next:noop,onLayout:noop,onSort:noop,onSize:noop};
 return <div className="jscc-version-b min-h-screen bg-slate-50"><ApplicationHeader {...headerProps}/><div className="md:flex"><Sidebar view="jobs" onView={noop} counts={counts} role="ADMIN" filters={filters} setFilters={setFilters} defaultFreshness={24} onResetKpi={noop}/><main className="min-w-0 flex-1 pb-[calc(5rem+env(safe-area-inset-bottom))] md:pb-0"><div className="mx-auto w-full max-w-[1400px] space-y-3 px-3 py-3 sm:space-y-5 sm:px-6 lg:px-8 lg:py-6"><div className="rb-page-heading"><Header view="jobs" running={false} onRun={noop} metrics={metrics}/><KPIGrid metrics={metrics} selected="all" onSelect={noop}/></div><Filters filters={filters} setFilters={setFilters} defaultFreshness={24} toolbar={toolbar} onRun={noop} running={false}/><JobTable rows={rows} view="jobs" scopeKey="synthetic" threshold={75} layout="triage" paginate page={1} totalPages={1} orderStatus={scenario==='provisional'?'PROVISIONAL':'GLOBAL'} sort="fit-desc" onLayout={noop} onDetails={noop} zapping={zapping}/></div></main></div><BottomNav {...headerProps} syncPending={zapping.syncPending}/></div>;
}
const mount=document.getElementById('rb09-fixture-root');mount.id='root';
createRoot(mount).render(<React.StrictMode><LanguageContext.Provider value={{language,setLanguage:noop}}><Fixture/></LanguageContext.Provider></React.StrictMode>);
