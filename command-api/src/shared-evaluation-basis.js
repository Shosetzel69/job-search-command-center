// #659 shared basis foundation. Global rows contain no tenant data.
import { EVALUATION_BATCH_SOURCE_SQL, EVALUATION_SOURCE_SQL, PUBLICATION_CANDIDATES_SQL, EVALUATION_ROW_FIELDS_SQL, EVALUATION_VISIBLE_SQL, INPUT_DIGEST_SQL } from './evaluation-basis.js';

const tail=INPUT_DIGEST_SQL.replace('$4::text,','')
 .replace(/^encode\(sha256\(convert_to\(/,'')
 .replace(/::text,'UTF8'\)\),'hex'\)$/,'::text');
if(!tail.startsWith('jsonb_build_array(')||!tail.endsWith(')::text'))throw Error('Shared digest contract changed');
export const SHARED_INPUT_DIGEST_SQL="encode(sha256(convert_to(left(jsonb_build_array($4::text)::text,-1)||', '||j.digest_tail,'UTF8')),'hex')";
const columns=EVALUATION_ROW_FIELDS_SQL+',publication.effective_posted_at';
const source=EVALUATION_BATCH_SOURCE_SQL.replaceAll('$2','$1::timestamptz');
const visible=EVALUATION_VISIBLE_SQL.replaceAll('$2','$1::timestamptz');
export const SHARED_BASIS_READ_SQL=`SELECT j.job_id,to_jsonb(input) AS input_row,
 substring((${tail}) FROM 2) AS digest_tail
 ${source}
 CROSS JOIN LATERAL (SELECT ${columns}) input
 WHERE ${visible} AND j.job_id=ANY($2::uuid[]) ORDER BY j.job_id`;
// Independent set-based proof against the authoritative full preferred-posting
// relation. Compare the entire input row as well as digest ingredients: some
// display fields are intentionally not part of the FIT digest.
export const SHARED_BASIS_PROOF_SQL=`WITH authoritative AS (
 SELECT j.job_id,to_jsonb(input) AS input_row,substring((${tail}) FROM 2) AS digest_tail,
 LEAST(
  CASE WHEN j.lifecycle_status='INACTIVE' AND j.retention_until>$1::timestamptz THEN j.retention_until END,
  CASE WHEN date_trunc('milliseconds',sp.posted_at)>$1::timestamptz THEN date_trunc('milliseconds',sp.posted_at) END,
  CASE WHEN date_trunc('milliseconds',sp.last_seen_at)>$1::timestamptz THEN date_trunc('milliseconds',sp.last_seen_at) END,
  (SELECT min(date_trunc('milliseconds',future.posted_utc)) FROM (${PUBLICATION_CANDIDATES_SQL}) future
   WHERE date_trunc('milliseconds',future.posted_utc)>$1::timestamptz)
 ) AS next_transition
 ${EVALUATION_SOURCE_SQL.replaceAll('$2','$1::timestamptz')}
 CROSS JOIN LATERAL (SELECT ${columns}) input
 WHERE ${visible}
), candidate AS (
 SELECT job_id,input_row,digest_tail FROM job_evaluation_basis
 WHERE anchor<=$1::timestamptz AND source_generation<=$2::bigint
)
SELECT count(*) FILTER(WHERE a.job_id IS NOT NULL)::integer AS expected,
 count(*) FILTER(WHERE b.job_id IS NOT NULL)::integer AS actual,
 count(*) FILTER(WHERE a.job_id IS NULL OR b.job_id IS NULL
 OR a.input_row IS DISTINCT FROM b.input_row
 OR a.digest_tail IS DISTINCT FROM b.digest_tail)::integer AS mismatches,
 min(a.next_transition) AS valid_until
 FROM authoritative a FULL OUTER JOIN candidate b ON a.job_id=b.job_id`;

export async function proveSharedBasisTx(tx,generation,anchor){
 const proof=(await tx.query(SHARED_BASIS_PROOF_SQL,[anchor,generation])).rows;
 if(proof?.length!==1)throw Error('Shared basis proof unavailable');
 const {expected,actual,mismatches,valid_until}=proof[0];
 if(![expected,actual,mismatches].every(n=>Number.isSafeInteger(n)&&n>=0)||
 expected!==actual||mismatches!==0)throw Error('Shared basis identity or input mismatch');
 const validUntil=valid_until===null?null:new Date(valid_until);
 if(validUntil!==null&&(!Number.isFinite(validUntil.getTime())||validUntil<new Date(anchor)))throw Error('Invalid shared temporal proof');
 return {expected,actual,mismatches,validUntil:validUntil?.toISOString()??null};
}

// Row anchors are provenance. Only a certified shared-state anchor may serve;
// unchanged earlier rows can be reused after exact proof at the new anchor.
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
// All supported DEV writers acquire the same lock, even with capture disabled.
// An absent schema preserves pre-014 legacy operation; an enabled flag without
// the schema fails closed. A disabled writer breaks the journal baseline.
export async function beginCatalogWriterTx(tx,env){
 if(env.APP_ENV!=='dev')return null;
 const r=await tx.query("SELECT to_regclass('public.job_evaluation_generation') IS NOT NULL AS present");
 if(r.rows?.length!==1||typeof r.rows[0].present!=='boolean')throw Error('Journal schema check unavailable');
 if(!r.rows[0].present){
   if(env.JSCC_659_JOURNAL==='1')throw Error('Journal schema required');
   return null;
 }
 return lockSharedGeneration(tx);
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

// Full rebuild under the same singleton row lock used by instrumented writers.
// Never certify writer coverage here. The caller must not enable serving merely
// because this function completed. This is a fixed-anchor candidate build.
export async function rebuildSharedBasisTx(tx,anchor,{env={}}={}){
 const asOf=new Date(anchor);
 if(anchor==null||!Number.isFinite(asOf.getTime())||asOf>new Date())throw RangeError('Invalid shared anchor');
 const state=await lockSharedGeneration(tx),generation=String(state.generation);
 await tx.query('UPDATE job_evaluation_basis_state SET complete=false WHERE singleton=true');
 // Reset only the derived, global candidate within this transaction. Repeating
 // a rebuild at the same generation/anchor must not retain disappeared IDs.
 await tx.query('DELETE FROM job_evaluation_basis');
 let cursor=null,scanned=0,written=0;
 for(;;){
   const ids=(await tx.query(`SELECT job_id FROM canonical_jobs
    WHERE ($1::uuid IS NULL OR job_id>$1::uuid)
    ORDER BY job_id LIMIT 250`,[cursor])).rows.map(r=>String(r.job_id));
   if(!ids.length)break;
   const rows=await readSharedBasisBatch(tx,asOf,ids);
   written+=await writeSharedBasisBatch(tx,generation,asOf,rows);
   scanned+=ids.length;
   cursor=ids.at(-1);
   if(ids.length<250)break;
 }
 // Rows from an older anchor cannot enter this build. Retention and deletion
 // transitions are handled by rebuilding at a fresh anchor, not by trusting
 // the old generation's journal alone.
 const count=(await tx.query(`SELECT count(*)::integer AS n FROM job_evaluation_basis
 WHERE source_generation=$1::bigint AND anchor=$2::timestamptz`,[generation,asOf])).rows[0]?.n;
 if(count!==written)throw Error('Shared basis cardinality mismatch');
 const proof=await proveSharedBasisTx(tx,generation,asOf);
 if(proof.expected!==written)throw Error('Shared basis proof cardinality mismatch');
 // Certification is allowed only on DEV after the paired writer protocol
 // is explicitly enabled, and after the authoritative proof under the lock.
 // Deployment must exclude old or external writers (Nile has no triggers).
 const complete=env.APP_ENV==='dev'&&env.JSCC_659_JOURNAL==='1';
 if(complete){
   const guard=await tx.query('SELECT current_database() AS database');
   if(guard.rows?.length!==1||guard.rows[0].database!=='jobsearch_dev')throw Error('DEV certification database required');
   const certified=await tx.query('UPDATE job_evaluation_generation SET journal_complete=true WHERE singleton=true AND generation=$1::bigint',[generation]);
   if(certified.rowCount!==1)throw Error('Journal baseline certification failed');
 }
 const r=await tx.query(`INSERT INTO job_evaluation_basis_state(singleton,generation,anchor,complete,temporal_certified,valid_until,delta_epoch_anchor)
 VALUES(true,$1,$2,$3,true,$4,$2) ON CONFLICT(singleton) DO UPDATE SET
 generation=EXCLUDED.generation,anchor=EXCLUDED.anchor,complete=EXCLUDED.complete,
 temporal_certified=true,valid_until=EXCLUDED.valid_until,delta_epoch_anchor=EXCLUDED.delta_epoch_anchor`,[generation,asOf,complete,proof.validUntil]);
 if(r.rowCount!==1)throw Error('Shared basis checkpoint failed');
 return {generation,anchor:asOf.toISOString(),scanned,written,proof,complete};
}
export async function invalidateSharedBasisTx(tx,ids,{kind='UPSERT',capture=true,force=false}={}){
 if(!['UPSERT','DELETE'].includes(kind)||!Array.isArray(ids))throw RangeError('Invalid journal changes');
 if(!ids.length&&!force)return null;
 const state=await lockSharedGeneration(tx);
 const generation=(BigInt(state.generation)+1n).toString();
 if(capture)for(let i=0;i<ids.length;i+=250){
   const batch=ids.slice(i,i+250);
   const args=[generation,kind,...batch];
   const tuples=batch.map((_,j)=>'($1,$'+(j+3)+'::uuid,$2)');
   await tx.query(`INSERT INTO job_change_journal(generation,job_id,change_kind)
    VALUES ${tuples.join(',')} ON CONFLICT(generation,job_id) DO NOTHING`,args);
 }
 const r=await tx.query('UPDATE job_evaluation_generation SET generation=$1,journal_complete=journal_complete AND $2::boolean,updated_at=now() WHERE singleton=true',[generation,capture&&ids.length>0]);
 if(r.rowCount!==1)throw Error('Shared generation invalidation failed');
 await tx.query('UPDATE job_evaluation_basis_state SET complete=false WHERE singleton=true');
 return generation;
}

// Apply changed IDs at a new anchor only within the prior proven interval.
// Earlier unchanged rows remain valid after the exact authoritative proof.
export async function refreshSharedBasisDeltaTx(tx,{from,anchor,advanceTo=anchor}){
 const previous=new Date(anchor),asOf=new Date(advanceTo);
 if(anchor==null||advanceTo==null||!Number.isFinite(previous.getTime())||!Number.isFinite(asOf.getTime())||asOf<previous||asOf>new Date())throw RangeError('Invalid delta anchor');
 const state=await lockSharedGeneration(tx),to=String(state.generation);
 if(!/^(0|[1-9][0-9]*)$/.test(String(from))||BigInt(from)>BigInt(to))throw RangeError('Invalid delta generation');
 const prior=await tx.query('SELECT generation,anchor,temporal_certified,valid_until,delta_epoch_anchor FROM job_evaluation_basis_state WHERE singleton=true FOR UPDATE');
 if(state.journal_complete!==true||prior.rows?.length!==1||prior.rows[0].temporal_certified!==true||String(prior.rows[0].generation)!==String(from)||new Date(prior.rows[0].anchor).toISOString()!==previous.toISOString()||prior.rows[0].delta_epoch_anchor==null||
 (prior.rows[0].valid_until!==null&&asOf>=new Date(prior.rows[0].valid_until)))
   throw Error('Delta requires matching fixed-anchor base');
 const range=await tx.query('SELECT count(DISTINCT generation)::bigint AS n FROM job_change_journal WHERE generation>$1::bigint AND generation<=$2::bigint',[from,to]);
 if(range.rows?.length!==1||BigInt(range.rows[0].n)!==BigInt(to)-BigInt(from))throw Error('Journal generation gap');
 await tx.query('UPDATE job_evaluation_basis_state SET complete=false WHERE singleton=true');
 const {readJournalPage}=await import('./prepared-evaluation.js');
 let after=null,changed=0,written=0,removed=0;
 for(;;){
   const ids=await readJournalPage(tx,{from,to,after,limit:250});
   if(!ids.length)break;
   const rows=await readSharedBasisBatch(tx,asOf,ids),present=new Set(rows.map(r=>String(r.job_id)));
   written+=await writeSharedBasisBatch(tx,to,asOf,rows);
   const absent=ids.filter(id=>!present.has(id));
   if(absent.length)removed+=(await tx.query('DELETE FROM job_evaluation_basis WHERE job_id=ANY($1::uuid[])', [absent])).rowCount;
   changed+=ids.length;after=ids.at(-1);
   if(ids.length<250)break;
 }
 const proof=await proveSharedBasisTx(tx,to,asOf);
 // The locked journal was certified, its generation range is contiguous,
 // and the independent full proof found no omitted/incorrect inputs.
 const r=await tx.query('UPDATE job_evaluation_basis_state SET generation=$1,complete=true,temporal_certified=true,valid_until=$2,anchor=$3 WHERE singleton=true',[to,proof.validUntil,asOf]);
 if(r.rowCount!==1)throw Error('Delta checkpoint failed');
 return {from:String(from),generation:to,anchor:asOf.toISOString(),changed,written,removed,proof,complete:true};
}
