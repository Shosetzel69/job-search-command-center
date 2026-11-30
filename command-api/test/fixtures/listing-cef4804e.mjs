// Exact listing SQL oracle from deployed baseline cef4804e691a8194ac014f6a07938bd1cc0491c3.
// Test-only; never selected by product runtime.
import { FIT_ALGORITHM_VERSION } from '../../src/profile-evaluation.js';
import { EVALUATION_SOURCE_SQL,EVALUATION_FIELDS_SQL,EVALUATION_VISIBLE_SQL,EVALUATION_PENDING_SQL } from '../../src/evaluation-basis.js';
const SORTS=Object.freeze({fit:['score','numeric'],title:['sort_title','text'],
 country:['display_country','text'],work_mode:['display_work_mode','text'],
 publication:['publication_at','timestamptz'],retrieve:['retrieve_at','timestamptz']});

const TENANT_EVALUATION_CTE = `tenant_evaluation AS MATERIALIZED (
 SELECT * FROM profile_job_evaluation WHERE tenant_id=$1 AND search_profile_id=$3
)`;
const EVALUATION_JOIN_SQL = `LEFT JOIN tenant_evaluation eval ON eval.job_id=j.job_id`;

export function baselineListingQuery(tenant,basis,spec,anchor){
  const p=[tenant,anchor,basis.search_profile_id,basis.preference_digest,FIT_ALGORITHM_VERSION,
    basis.profile_version,JSON.stringify(basis.personal),JSON.stringify(basis.policy)];
  const add=v=>{p.push(v);return '$'+p.length;};
  const threshold=add(Number(basis.preferences.fit_threshold??80));
  const structural=[];
  if(spec.result_view==='archived')structural.push('archived_at IS NOT NULL');
  else if(!spec.include_archived)structural.push('archived_at IS NULL');
  if(spec.result_view==='analysis')structural.push('review_required_at IS NOT NULL');
  if(spec.empty_modes||spec.empty_role_subfamilies||spec.empty_contract_types)structural.push('false');
  if(spec.role_family.length)structural.push('role_family=ANY('+add(spec.role_family)+'::text[])');
  if(spec.role_subfamily.length)structural.push('role_subfamily && '+add(spec.role_subfamily)+'::text[]');
  if(spec.work_mode.length)structural.push("COALESCE(display_work_mode,'unknown')=ANY("+add(spec.work_mode)+"::text[])");
  if(spec.contract_type.length)structural.push("COALESCE(display_contract_type,'unknown')=ANY("+add(spec.contract_type)+"::text[])");
  if(spec.q)structural.push("concat_ws(' ',title,company,location) ILIKE "+add('%'+spec.q+'%'));
  if(spec.freshness_hours!=null)structural.push('publication_at >= $2 - ('+add(spec.freshness_hours)+"::integer * interval '1 hour')");
  if(spec.min_fit!=null)structural.push('score >= '+add(spec.min_fit)+'::numeric');
  if(spec.result_view==='unclassified')structural.push("eligibility_state='UNKNOWN' AND eligibility_reason_code='ROLE_FAMILY_UNKNOWN'");
  if(spec.result_view==='review')structural.push('(score IS NULL OR score < '+threshold+'::numeric)');
  const matches=[...structural];
  if(spec.quick==='high'||spec.kpi==='high')matches.push('score >= '+threshold+'::numeric');
  if(spec.quick==='b2b')matches.push('b2b IS TRUE');
  if(spec.kpi==='remote')matches.push('is_remote IS TRUE');
  if(spec.kpi==='repost')matches.push('is_repost IS TRUE');
  const new24="publication_at > $2 - interval '25 hours' AND publication_at <= $2";
  if(spec.kpi==='new')matches.push(new24);
  const [column,type]=SORTS[spec.sort];
  // Text wire format avoids lossy JSON numeric conversions and gives one
  // deterministic value to the cursor; comparisons cast to the allowed type.
  const orderValue=spec.sort==='publication'?'publication_at':column;
  const direction=spec.dir.toUpperCase();
  const sortExpr=spec.sort==='publication'?'publication_at':orderValue;
  const typedValue=add(spec.cursor?.order_status==='GLOBAL'?spec.cursor.value:null);
  const provisionalValue=add(spec.cursor?.order_status==='PROVISIONAL'?spec.cursor.value:null);
  const cursorId=add(spec.cursor?.job_id??null);
  const cursorNull=add(spec.cursor?.null_flag??false);
  const cursorStatus=add(spec.cursor?.order_status??null);
  const cursorWatermark=add(spec.cursor?.watermark??null);
  const limit=add(spec.limit+1);
  const op=spec.dir==='asc'?'>':'<';
  const keyset=(expression,cast,compare,value=typedValue)=>`(${cursorId}::uuid IS NULL OR
   (NOT ${cursorNull}::boolean AND (${expression} IS NULL OR ${expression} ${compare} ${value}::${cast}
    OR (${expression}=${value}::${cast} AND job_id>${cursorId}::uuid)))
   OR (${cursorNull}::boolean AND ${expression} IS NULL AND job_id>${cursorId}::uuid))`;
  return {params:p,sql:`WITH ${TENANT_EVALUATION_CTE}, basis_guard AS (
   SELECT p.search_profile_id FROM search_profile p
    LEFT JOIN search_profile_preferences pref ON pref.tenant_id=p.tenant_id AND pref.search_profile_id=p.search_profile_id
    LEFT JOIN collection_policy policy ON policy.singleton=true
   WHERE p.tenant_id=$1 AND p.search_profile_id=$3 AND p.status='ACTIVE'
    AND p.profile_version=$6 AND COALESCE(pref.preferences,'{}'::jsonb)=$7::jsonb
    AND COALESCE(policy.policy,'{}'::jsonb)=$8::jsonb
  ), population AS (
   SELECT ${EVALUATION_FIELDS_SQL}, state.archived_at, state.state->>'review_required_at' AS review_required_at,
    eval.score,eval.eligibility_state,eval.eligibility_reason_code,eval.eligible,
    eval.pros,eval.risks,eval.exclusion_reason,eval.fit_matrix,eval.sort_title,
    eval.display_country,eval.display_work_mode,eval.display_contract_type,
    eval.b2b,eval.publication_at,eval.publication_precision,eval.retrieve_at,
    eval.is_repost,eval.is_remote,eval.evaluated_at,
    NOT ${EVALUATION_PENDING_SQL} AND eval.fit_matrix IS NOT NULL AS current_evaluation
   ${EVALUATION_SOURCE_SQL} ${EVALUATION_JOIN_SQL}
   LEFT JOIN profile_job_state state ON state.tenant_id=$1 AND state.job_id=j.job_id
   WHERE ${EVALUATION_VISIBLE_SQL} AND EXISTS(SELECT 1 FROM basis_guard)
  ), summary AS (
   SELECT COUNT(*) FILTER(WHERE NOT current_evaluation)::integer AS pending,
    encode(sha256(convert_to(COALESCE(string_agg(
      jsonb_build_array(job_id,input_digest,current_evaluation,archived_at,review_required_at,score,
        sort_title,display_country,display_work_mode,display_contract_type,
        publication_at,retrieve_at,eligibility_state,eligibility_reason_code,b2b,is_remote,is_repost)::text,
      E'\\n' ORDER BY job_id),''),'UTF8')),'hex') AS watermark
   FROM population
  ), matched AS (
   SELECT * FROM population WHERE current_evaluation AND ${matches.length?matches.join(' AND '):'true'}
  ), totals AS (
   SELECT count(*)::integer AS all_count,
    count(*) FILTER(WHERE score>=${threshold}::numeric)::integer AS high,
    count(*) FILTER(WHERE b2b)::integer AS b2b,
    count(*) FILTER(WHERE is_remote)::integer AS remote,
    count(*) FILTER(WHERE is_repost)::integer AS repost,
    count(*) FILTER(WHERE ${new24})::integer AS new24h FROM matched
  ), page AS (
   SELECT matched.*,CASE WHEN summary.pending=0 THEN ${sortExpr}::text ELSE publication_at::text END AS cursor_value
   FROM matched CROSS JOIN summary
   WHERE (${cursorWatermark}::text IS NULL OR summary.watermark=${cursorWatermark}::text)
    AND ((summary.pending=0 AND (${cursorStatus}::text IS NULL OR ${cursorStatus}::text='GLOBAL')
      AND ${keyset(sortExpr,type,op)})
     OR (summary.pending>0 AND (${cursorStatus}::text IS NULL OR ${cursorStatus}::text='PROVISIONAL')
      AND ${keyset('publication_at','timestamptz','<',provisionalValue)}))
   ORDER BY CASE WHEN summary.pending=0 THEN ${sortExpr} END ${direction} NULLS LAST,
    CASE WHEN summary.pending>0 THEN publication_at END DESC NULLS LAST,job_id ASC
   LIMIT ${limit}::integer
  )
  SELECT EXISTS(SELECT 1 FROM basis_guard) AS basis_ok,summary.pending,summary.watermark,
   to_jsonb(totals) AS totals,COALESCE((SELECT jsonb_agg(to_jsonb(page) ORDER BY
    CASE WHEN summary.pending=0 THEN page.${sortExpr} END ${direction} NULLS LAST,
    CASE WHEN summary.pending>0 THEN page.publication_at END DESC NULLS LAST,page.job_id ASC) FROM page),'[]'::jsonb) AS page
  FROM summary CROSS JOIN totals`};
}

