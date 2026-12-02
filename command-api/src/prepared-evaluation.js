// #659 IMP3/IMP4: reusable bounded work primitives, no active runtime route.
import { createHash } from 'node:crypto';
export const PREPARED_READ_LIMIT=250;
const UUID=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const HEX=/^[0-9a-f]{64}$/;
function generation(value){
 const v=String(value);
 if(!/^(0|[1-9][0-9]*)$/.test(v)||BigInt(v)>9223372036854775807n)throw RangeError('Invalid generation');
 return v;
}
function anchorValue(value){
 const d=new Date(value);
 if(value==null||!Number.isFinite(d.getTime()))throw RangeError('Invalid anchor');
 return d.toISOString();
}
export function preparedInputDigest(preferenceDigest,tail){
 if(!HEX.test(preferenceDigest)||typeof tail!=='string'||!tail.endsWith(']'))throw Error('Invalid digest ingredients');
 // SQL JSONB canonical tail is retained verbatim. Prefix is a single hex string.
 return createHash('sha256').update('['+JSON.stringify(preferenceDigest)+', '+tail,'utf8').digest('hex');
}
export async function readPreparedEvaluationBatch(tx,{sourceGeneration,anchor,preferenceDigest,after=null,limit=PREPARED_READ_LIMIT}){
 const gen=generation(sourceGeneration),asOf=anchorValue(anchor);
 if(!HEX.test(preferenceDigest)||!Number.isInteger(limit)||limit<1||limit>PREPARED_READ_LIMIT||(after!==null&&!UUID.test(after)))throw RangeError('Invalid prepared read');
 // Must match an explicitly complete basis and journal. The incomplete initial
 // schema cannot accidentally be treated as authoritative.
 const guard=await tx.query(`SELECT 1 FROM job_evaluation_generation g
 JOIN job_evaluation_basis_state s ON s.singleton=true AND s.generation=g.generation
 WHERE g.singleton=true AND g.generation=$1::bigint AND g.journal_complete
 AND s.complete AND s.anchor=$2::timestamptz`,[gen,asOf]);
 if(guard.rows?.length!==1)throw Error('Prepared generation not ready');
 const r=await tx.query(`SELECT job_id,input_row,digest_tail FROM job_evaluation_basis
 WHERE source_generation<=$1::bigint AND anchor<=$2::timestamptz
 AND ($3::uuid IS NULL OR job_id>$3::uuid) ORDER BY job_id LIMIT $4::integer`,[gen,asOf,after,limit]);
 const rows=r.rows.map(x=>{
   if(String(x.input_row?.job_id)!==String(x.job_id))throw Error('Prepared row identity mismatch');
   return {...x.input_row,input_digest:preparedInputDigest(preferenceDigest,x.digest_tail)};
 });
 return rows;
}
// Read a bounded set of distinct changed IDs. A later generation is never
// included; callers must retain the lower watermark until every ID is applied.
export async function readJournalPage(tx,{from,to,after=null,limit=PREPARED_READ_LIMIT}){
 const lo=generation(from),hi=generation(to);
 if(BigInt(lo)>BigInt(hi)||!Number.isInteger(limit)||limit<1||limit>PREPARED_READ_LIMIT||(after!==null&&!UUID.test(after)))throw RangeError('Invalid journal range');
 const r=await tx.query(`SELECT job_id FROM job_change_journal
 WHERE generation>$1::bigint AND generation<=$2::bigint
 AND ($3::uuid IS NULL OR job_id>$3::uuid)
 GROUP BY job_id ORDER BY job_id LIMIT $4::integer`,[lo,hi,after,limit]);
 return r.rows.map(r=>String(r.job_id));
}
// A failed lane stops admission, but drains every already-started operation
// before propagating the first failure. Independent transactions only.
export async function runBoundedTenantWriters(items,poolMax,write){
 if(!Array.isArray(items)||!Number.isSafeInteger(poolMax)||poolMax<1||typeof write!=='function')throw RangeError('Invalid writer configuration');
 const keys=items.map(x=>String(x?.profile_id||''));
 if(keys.some(x=>!UUID.test(x))||new Set(keys).size!==keys.length)throw Error('Duplicate or invalid tenant');
 const cap=Math.min(4,Math.max(1,poolMax-1),items.length);
 const out=new Array(items.length);let next=0,failed=false,first;
 await Promise.all(Array.from({length:cap},async()=>{
   while(!failed&&next<items.length){
     const i=next++;
     try{out[i]=await write(items[i],i)}catch(e){if(!failed){failed=true;first=e}}
   }
 }));
 if(failed)throw first;
 return out;
}
