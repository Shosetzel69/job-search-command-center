// #659 shared basis foundation. Global rows contain no tenant data.
import { EVALUATION_SOURCE_SQL, EVALUATION_ROW_FIELDS_SQL, EVALUATION_VISIBLE_SQL, INPUT_DIGEST_SQL } from './evaluation-basis.js';

const tail=INPUT_DIGEST_SQL.replace('$4::text,','')
 .replace(/^encode\(sha256\(convert_to\(/,'')
 .replace(/::text,'UTF8'\)\),'hex'\)$/,'::text');
if(!tail.startsWith('jsonb_build_array(')||!tail.endsWith(')::text'))throw Error('Shared digest contract changed');
export const SHARED_INPUT_DIGEST_SQL="encode(sha256(convert_to(left(jsonb_build_array($4::text)::text,-1)||', '||j.digest_tail,'UTF8')),'hex')";
const columns=EVALUATION_ROW_FIELDS_SQL+',publication.effective_posted_at';
const source=EVALUATION_SOURCE_SQL.replaceAll('$2','$1::timestamptz');
const visible=EVALUATION_VISIBLE_SQL.replaceAll('$2','$1::timestamptz');
export const SHARED_BASIS_READ_SQL=`SELECT j.job_id,to_jsonb(input) AS input_row,
 substring((${tail}) FROM 2) AS digest_tail
 ${source}
 CROSS JOIN LATERAL (SELECT ${columns}) input
 WHERE ${visible} AND j.job_id=ANY($2::uuid[]) ORDER BY j.job_id`;
// Fixed anchor: never reuse this basis at another anchor without proving
// retention and future publication transitions. No product route calls this yet.
export async function readSharedBasisBatch(tx,anchor,ids){
 if(!Array.isArray(ids)||ids.length>250)throw RangeError('Shared basis batch exceeds 250');
 if(!ids.length)return [];
 if(!Number.isFinite(new Date(anchor).getTime()))throw RangeError('Invalid basis anchor');
 const result=await tx.query(SHARED_BASIS_READ_SQL,[anchor,ids]);
 return result.rows;
}
export async function lockSharedGeneration(tx){
 const r=await tx.query('SELECT generation,journal_complete FROM job_evaluation_generation WHERE singleton=true FOR UPDATE');
 if(r.rows?.length!==1)throw Error('Shared generation unavailable');
 return r.rows[0];
}
export async function writeSharedBasisBatch(tx,generation,anchor,rows){
 if(!Array.isArray(rows)||rows.length>250)throw RangeError('Shared basis batch exceeds 250');
 if(!rows.length)return 0;
 const params=[generation,anchor];
 const tuples=rows.map(row=>{
   params.push(row.job_id,JSON.stringify(row.input_row),row.digest_tail);
   return '($'+(params.length-2)+',$1,$2,$'+(params.length-1)+'::jsonb,$'+params.length+')';
 });
 const r=await tx.query(`INSERT INTO job_evaluation_basis AS cur(job_id,source_generation,anchor,input_row,digest_tail)
 VALUES ${tuples.join(',')} ON CONFLICT(job_id) DO UPDATE SET
 source_generation=EXCLUDED.source_generation,anchor=EXCLUDED.anchor,input_row=EXCLUDED.input_row,digest_tail=EXCLUDED.digest_tail
 WHERE EXCLUDED.source_generation>=cur.source_generation`,params);
 if(r.rowCount!==rows.length)throw Error('Shared basis write rejected');
 return r.rowCount;
}
