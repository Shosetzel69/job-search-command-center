// #659 invocation-local bounded FIT reuse. No cross-request or persistent cache.
// Full row and preferences are hashed rather than relying on a digest which
// omits display-only fields. Cached results never include tenant state.
import {createHash} from 'node:crypto';
import {evaluateSharedJob,FIT_ALGORITHM_VERSION} from './profile-evaluation.js';
export function createEvaluationReuseCache({maxEntries=2000,evaluator=evaluateSharedJob}={}){
 if(!Number.isSafeInteger(maxEntries)||maxEntries<1||maxEntries>10000)throw RangeError('Invalid cache capacity');
 const entries=new Map();let hits=0,misses=0;
 const canonical=v=>v instanceof Date?v.toISOString():Array.isArray(v)?v.map(canonical):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])):v;
 function evaluate(row,preferences,nomenclatures,anchor){
   const key=createHash('sha256').update(JSON.stringify(canonical([FIT_ALGORITHM_VERSION,row,preferences,nomenclatures,new Date(anchor).toISOString()]))).digest('hex');
   if(entries.has(key)){
     const value=entries.get(key);entries.delete(key);entries.set(key,value);hits++;
     return structuredClone(value);
   }
   misses++;
   const value=evaluator(row,preferences,nomenclatures,anchor);
   entries.set(key,structuredClone(value));
   if(entries.size>maxEntries)entries.delete(entries.keys().next().value);
   return value;
 }
 return {evaluate,stats:()=>({hits,misses,size:entries.size})};
}
