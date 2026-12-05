import {normalizeLanguage} from './ui-language.mjs';
export const EXCLUSION_CATEGORY_LABELS = Object.freeze({
  duplicate:'Duplicate',
  date:'Data publicarii',
  role:'Rol',
  company:'Companie',
  work_mode:'Mod de lucru',
  contract:'Tip contract',
  geo:'Geografie',
  repost:'Repostare',
  freshness:'Freshness',
  other:'Altele',
});

export function exclusionGroupRows(run) {
  const categories = run?.excluded_by_category || {};
  const reasons = run?.excluded_by_reason || {};
  const sortRows = entries => Object.entries(entries)
    .filter(([,count]) => Number(count) > 0)
    .map(([key,count]) => ({ key, count:Number(count) }))
    .sort((a,b) => b.count - a.count || a.key.localeCompare(b.key));
  return {
    categories:sortRows(categories).map(item => ({...item,label:EXCLUSION_CATEGORY_LABELS[item.key] || item.key})),
    reasons:sortRows(reasons),
  };
}

export const SOURCE_OUTCOME_META = Object.freeze({
  success: { label:'Succes', tone:'green', kind:'success' },
  success_empty: { label:'Succes fara rezultate', tone:'blue', kind:'success' },
  partial: { label:'Partial', tone:'amber', kind:'warning' },
  blocked: { label:'Blocat', tone:'amber', kind:'warning' },
  no_extractable_jobs: { label:'Fara extractor', tone:'amber', kind:'warning' },
  failed: { label:'Eroare', tone:'red', kind:'failure' },
  deferred_provider: { label:'Provider amanat', tone:'slate', kind:'expected' },
  blocked_credentials: { label:'Credentiale necesare', tone:'amber', kind:'expected' },
  validation_pending: { label:'Validare in asteptare', tone:'amber', kind:'expected' },
  disabled_config: { label:'Dezactivata prin configuratie', tone:'slate', kind:'expected' },
  excluded_policy: { label:'Exclusa prin politica', tone:'slate', kind:'expected' },
  skipped: { label:'Omisa operational', tone:'slate', kind:'expected' },
  unknown: { label:'Necunoscuta', tone:'slate', kind:'unknown' },
});

export function sourceOutcomeMeta(outcome) {
  return SOURCE_OUTCOME_META[outcome] || SOURCE_OUTCOME_META.unknown;
}

function increment(target, key) {
  const normalized = key || 'unknown';
  target[normalized] = (target[normalized] || 0) + 1;
}

export function deriveSourceAggregates(run) {
  const persistedOutcomes = run?.source_outcome_counts;
  const persistedCodes = run?.source_failure_codes;
  const persistedStages = run?.source_failure_stages;
  if (persistedOutcomes && persistedCodes && persistedStages) {
    return {
      outcomes:{ ...persistedOutcomes },
      errorCodes:{ ...persistedCodes },
      failureStages:{ ...persistedStages },
    };
  }

  const outcomes = {};
  const errorCodes = {};
  const failureStages = {};
  for (const item of run?.source_results || []) {
    const outcome = item?.outcome || 'unknown';
    increment(outcomes, outcome);
    if (outcome !== 'failed') continue;
    increment(errorCodes, item?.error_code || 'UNEXPECTED_ERROR');
    increment(failureStages, item?.failure_stage || 'postprocess');
  }
  return { outcomes, errorCodes, failureStages };
}

export function sourceSummaryRows(run) {
  const { outcomes } = deriveSourceAggregates(run);
  return Object.entries(outcomes)
    .filter(([,count]) => Number(count) > 0)
    .map(([outcome,count]) => ({
      outcome,
      count:Number(count),
      ...sourceOutcomeMeta(outcome),
    }))
    .sort((a,b) => {
      const order = { failure:0, warning:1, success:2, expected:3, unknown:4 };
      return (order[a.kind] ?? 9) - (order[b.kind] ?? 9) || a.label.localeCompare(b.label);
    });
}

export function failureGroupRows(run) {
  const { errorCodes, failureStages } = deriveSourceAggregates(run);
  return {
    errorCodes:Object.entries(errorCodes)
      .filter(([,count]) => Number(count) > 0)
      .map(([key,count]) => ({ key, count:Number(count) }))
      .sort((a,b) => b.count - a.count || a.key.localeCompare(b.key)),
    failureStages:Object.entries(failureStages)
      .filter(([,count]) => Number(count) > 0)
      .map(([key,count]) => ({ key, count:Number(count) }))
      .sort((a,b) => b.count - a.count || a.key.localeCompare(b.key)),
  };
}

export function sourceResultRows(run) {
  return (run?.source_results || []).map(item => {
    const outcome = item?.outcome || 'unknown';
    const records = Number(item?.records || 0);
    const recordsTrusted = ['success','success_empty','partial'].includes(outcome);
    return {
      source:item?.source || item?.source_id || 'Sursa',
      outcome,
      outcomeMeta:sourceOutcomeMeta(outcome),
      records,
      recordsTrusted,
      jobsLabel:recordsTrusted ? `${records} joburi` : '—',
      errorCode:item?.error_code || null,
      failureStage:item?.failure_stage || null,
      httpStatus:item?.http_status ?? null,
      message:item?.error || item?.failure_reason || null,
      scopeMode:item?.provider_scope_mode || null,
      rawRecords:Number.isInteger(item?.records_collected_raw) ? item.records_collected_raw : null,
      scopeExcluded:Number.isInteger(item?.records_scope_excluded) ? item.records_scope_excluded : null,
      qualityExcluded:Number.isInteger(item?.records_quality_excluded) ? item.records_quality_excluded : null,
      canonicalPublished:Number.isInteger(item?.canonical_jobs_published_this_run) ? item.canonical_jobs_published_this_run : null,
    };
  });
}

export function sourceAccountingLabel(item,language='ro') {
  if (!item || !item.scopeMode) return null;
  const fmt = value => Number.isInteger(value) ? String(value) : '—';
  if(normalizeLanguage(language)==='en')return `${item.scopeMode} · raw ${fmt(item.rawRecords)} · scope excluded ${fmt(item.scopeExcluded)} · quality excluded ${fmt(item.qualityExcluded)} · canonical ${fmt(item.canonicalPublished)}`;
  return `${item.scopeMode} · brut ${fmt(item.rawRecords)} · scope ${fmt(item.scopeExcluded)} excluse · calitate ${fmt(item.qualityExcluded)} excluse · ${fmt(item.canonicalPublished)} canonice`;
}

export function sourceResultDetail(item,language='ro') {
  const en=normalizeLanguage(language)==='en';
  if (!item) return '—';
  if (item.outcome === 'failed') {
    return [item.errorCode, item.failureStage, item.httpStatus ? `HTTP ${item.httpStatus}` : null]
      .filter(Boolean).join(' · ') || item.message || (en?'Classified error':'Eroare clasificata');
  }
  if (['partial','blocked','no_extractable_jobs'].includes(item.outcome)) {
    return item.message || [item.httpStatus ? `HTTP ${item.httpStatus}` : null].filter(Boolean).join(' · ') || (en?'Diagnostic available':'Diagnostic disponibil');
  }
  if (item.outcomeMeta?.kind === 'expected') return item.message || (en?'Not executed under current status/policy':'Neexecutata conform starii/politicii curente');
  return item.message || '—';
}

export function sortSourceResultRows(rows = [], key = 'source', direction = 'asc') {
  const sign = direction === 'desc' ? -1 : 1;
  const value = (row, field) => {
    if (field === 'status') return row?.outcomeMeta?.label || '';
    if (field === 'jobs') return row?.recordsTrusted ? Number(row.records || 0) : Number.NEGATIVE_INFINITY;
    if (field === 'detail') return sourceResultDetail(row);
    return row?.source || '';
  };
  return [...rows].sort((a,b) => {
    const av=value(a,key), bv=value(b,key);
    let cmp;
    if (typeof av === 'number' && typeof bv === 'number') cmp=av-bv;
    else cmp=String(av).localeCompare(String(bv),'ro',{sensitivity:'base'});
    if (cmp === 0) cmp=String(a.source||'').localeCompare(String(b.source||''),'ro',{sensitivity:'base'});
    return cmp*sign;
  });
}


export function runSummaryLabel(run, language='ro') {
  const sources = Number(run?.sources_attempted ?? run?.sources_processed ?? 0);
  const canonical = run?.canonical_publication;
  const en=normalizeLanguage(language)==='en';
  if (canonical?.measured === true && Number.isInteger(canonical.canonical_jobs_published_this_run)) {
    return en?`${sources} sources evaluated · ${canonical.canonical_jobs_published_this_run} canonical jobs collected/updated`:`${sources} surse evaluate · ${canonical.canonical_jobs_published_this_run} joburi canonice colectate/actualizate`;
  }
  const jobs = Number(run?.jobs_published ?? 0);
  return en?`${sources} sources evaluated · ${jobs} jobs published`:`${sources} surse evaluate · ${jobs} joburi publicate`;
}

const OUTCOME_EN=Object.freeze({success:'Successful',success_empty:'Successful, no results',partial:'Partial',blocked:'Blocked',no_extractable_jobs:'No extractable jobs',failed:'Failed',deferred_provider:'Deferred provider',blocked_credentials:'Credentials required',validation_pending:'Validation pending',disabled_config:'Disabled by configuration',excluded_policy:'Excluded by policy',skipped:'Skipped',unknown:'Unknown'});
const EXCLUSION_EN=Object.freeze({duplicate:'Duplicate',date:'Publication date',role:'Role',company:'Company',work_mode:'Work mode',contract:'Contract type',geo:'Geography',repost:'Repost',freshness:'Freshness',other:'Other'});
export function outcomeLabel(outcome,language){return normalizeLanguage(language)==='en'?(OUTCOME_EN[outcome]||OUTCOME_EN.unknown):sourceOutcomeMeta(outcome).label;}
export function exclusionLabel(key,language){return normalizeLanguage(language)==='en'?(EXCLUSION_EN[key]||key):(EXCLUSION_CATEGORY_LABELS[key]||key);}
