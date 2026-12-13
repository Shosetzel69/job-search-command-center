// #515: display-only preference contract. Never use as Search/Retrieve input.
import { ROLE_FAMILIES } from './role-taxonomy-runtime.mjs';
import nomenclatures from '../data/nomenclatures.json' with { type:'json' };

const ROLES = new Set(ROLE_FAMILIES.flatMap(f=>f.subfamilies.map(r=>r.code)));
const CONTRACTS = new Set((nomenclatures.domains?.contract_types?.values||[]).filter(v=>v.active).map(v=>v.code));
const MODES = ['Remote','Hybrid','Onsite'];
const SORTS = new Set(['fit','title','country','work_mode','publication','retrieve'].flatMap(k=>['asc','desc'].map(d=>k+'-'+d)));
const QUICK = new Set(['all','high','b2b']);
const KPI = new Set(['all','new','high','remote','repost']);
const FLAGS = ['unknownFamily','roleSubfamiliesNone','contractTypesNone','triageOnly','seenOnly'];
const FILTER_KEYS = new Set(['search','freshness','workModes','roleSubfamilies','contractTypes','minFit','sort','pageSize','quick',...FLAGS]);
const object = value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const selection = (value,allowed)=>{
  const raw=Array.isArray(value)?value:[];
  const selected=[...new Set(raw.filter(v=>typeof v==='string'&&allowed.has(v)))];
  return {selected,allInvalid:raw.length>0&&selected.length===0};
};
const validAge = n=>Number.isSafeInteger(n)&&n>=1&&n<=8760;
const validFit = n=>typeof n==='string'&&(/^(?:[0-9]|[1-9][0-9]|100)$/.test(n)||n==='');
export function normalizeDisplayPreferences(value={}, defaultFreshness=24) {
  const f=object(value?.filters)?value.filters:{};
  const roles=selection(f.roleSubfamilies,ROLES),contracts=selection(f.contractTypes,CONTRACTS);
  const roleNone=f.roleSubfamiliesNone===true||roles.allInvalid;
  const contractNone=f.contractTypesNone===true||contracts.allInvalid;
  return {filters:{
    search:typeof f.search==='string'?f.search.slice(0,200):'',
    freshness:validAge(f.freshness)?f.freshness:validAge(defaultFreshness)?defaultFreshness:24,
    workModes:Array.isArray(f.workModes)?selection(f.workModes,new Set(MODES)).selected:[...MODES],
    roleSubfamilies:roleNone?[]:roles.selected,roleSubfamiliesNone:roleNone,
    contractTypes:contractNone?[]:contracts.selected,contractTypesNone:contractNone,
    unknownFamily:f.unknownFamily===true,
    minFit:validFit(f.minFit)?f.minFit:'',
    sort:SORTS.has(f.sort)?f.sort:'fit-desc',
    pageSize:[20,30,40].includes(f.pageSize)?f.pageSize:20,
    quick:QUICK.has(f.quick)?f.quick:'all',
    triageOnly:f.triageOnly!==false,
    seenOnly:f.seenOnly===true,
  },kpiFilter:KPI.has(value?.kpiFilter)?value.kpiFilter:'all'};
}
function invalid(){throw Object.assign(new Error('Invalid display preferences'),{status:400});}
export function validateDisplayPreferences(value) {
  if(!object(value)||Object.keys(value).some(k=>!['filters','kpiFilter'].includes(k))||!object(value.filters))invalid();
  const f=value.filters;
  if(Object.keys(f).length!==FILTER_KEYS.size||Object.keys(f).some(k=>!FILTER_KEYS.has(k))
    ||FLAGS.some(k=>typeof f[k]!=='boolean')
    ||typeof f.search!=='string'||f.search.length>200||!validAge(f.freshness)||!validFit(f.minFit)
    ||!SORTS.has(f.sort)||!QUICK.has(f.quick)||!KPI.has(value.kpiFilter)||![20,30,40].includes(f.pageSize))invalid();
  for(const [key,allowed] of [['workModes',new Set(MODES)],['roleSubfamilies',ROLES],['contractTypes',CONTRACTS]]) {
    if(!Array.isArray(f[key])||f[key].length>allowed.size||f[key].some(v=>typeof v!=='string'||!allowed.has(v))||new Set(f[key]).size!==f[key].length)invalid();
  }
  if((f.roleSubfamiliesNone&&f.roleSubfamilies.length)||(f.contractTypesNone&&f.contractTypes.length))invalid();
  return normalizeDisplayPreferences(value);
}
