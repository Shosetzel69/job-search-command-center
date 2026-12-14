import { geographyIndex } from '../../shared/nomenclatures.mjs';
import { remoteGeographyDecision } from '../../shared/geography-reference.mjs';
import { normalizeRoleFamilies, normalizeRoleSubfamilies } from '../../shared/role-taxonomy-runtime.mjs';

export const ELIGIBILITY_STATES = Object.freeze({
  ELIGIBLE:'ELIGIBLE',
  INELIGIBLE:'INELIGIBLE',
  UNKNOWN:'UNKNOWN',
});


function values(input) {
  if (Array.isArray(input)) return input.map(x => String(x ?? '').trim()).filter(Boolean);
  if (input == null || input === '') return [];
  return [String(input).trim()].filter(Boolean);
}

function compileRegex(items) {
  const patterns = values(items);
  if (!patterns.length) return { regex:null, invalid:false };
  try {
    return { regex:new RegExp(patterns.map(x => '(?:' + x + ')').join('|'), 'i'), invalid:false };
  } catch {
    return { regex:null, invalid:true };
  }
}

function targetCountries(preferences, nomenclatures) {
  const { membership } = geographyIndex(nomenclatures);
  const result = new Set(values(preferences.target_country_codes).map(x => x.toUpperCase()));
  for (const region of values(preferences.target_regions).map(x => x.toUpperCase())) {
    for (const code of membership.get(region) || []) result.add(code);
  }
  return result;
}

function excludedCountries(preferences, nomenclatures) {
  const { membership } = geographyIndex(nomenclatures);
  const result = new Set(values(preferences.excluded_country_codes).map(x => x.toUpperCase()));
  for (const region of values(preferences.excluded_regions).map(x => x.toUpperCase())) {
    for (const code of membership.get(region) || []) result.add(code);
  }
  return result;
}

function normalizeFamilySet(preferences) {
  return new Set(normalizeRoleFamilies(preferences?.target_role_families));
}

function roleRestricted(preferences) {
  return normalizeRoleFamilies(preferences?.target_role_families).length > 0;
}

export function geographicDecision(row, preferences, nomenclatures) {
  const countries = values(row.country_codes).map(x => x.toUpperCase());
  const workMode = String(row.work_mode || 'unknown').toLowerCase();
  const targets = targetCountries(preferences, nomenclatures);
  const excluded = excludedCountries(preferences, nomenclatures);
  const targetRegions = values(preferences.target_regions);
  const excludedRegions = values(preferences.excluded_regions);
  if (workMode === 'remote') {
    const authorized = values(preferences.remote_eligible_country_codes).map(x => x.toUpperCase());
    const decision = remoteGeographyDecision(row.remote_scope, countries, targets, excluded, authorized,
      Boolean(targets.size || targetRegions.length), excludedRegions);
    if (decision.state === 'UNKNOWN' && !targets.size && !targetRegions.length && !excluded.size && !excludedRegions.length && !authorized.length) return null;
    return decision.state === 'ELIGIBLE' ? null : decision;
  }
  if (!targets.size && !targetRegions.length && !excluded.size && !excludedRegions.length) return null;
  if (countries.some(code => excluded.has(code))) return {state:'INELIGIBLE', code:'GEOGRAPHY_EXCLUDED'};
  if (countries.length) {
    if (!targets.size && !targetRegions.length) return null;
    return countries.some(code => targets.has(code)) ? null : {state:'INELIGIBLE', code:'OUTSIDE_TARGET_GEOGRAPHY'};
  }
  return targets.size || targetRegions.length ? {state:'UNKNOWN', code:'GEOGRAPHY_UNKNOWN'} : null;
}

export function evaluateEligibility(row, preferences = {}, nomenclatures) {
  const payload = { ...(row.payload || {}), ...(row.posting_payload || {}) };
  const title = String(row.title || payload.job_title || payload.title || '').trim();
  const description = String(payload.description || '');
  const unknown = [];

  const allowedFamilies = normalizeFamilySet(preferences);
  const family = String(row.role_family || 'UNKNOWN').toUpperCase();
  if (roleRestricted(preferences)) {
    if (family === 'UNKNOWN') unknown.push('ROLE_FAMILY_UNKNOWN');
    else if (!allowedFamilies.has(family)) {
      return Object.freeze({ state:'INELIGIBLE', reason_code:'ROLE_FAMILY_EXCLUDED', reasons:['ROLE_FAMILY_EXCLUDED'] });
    }
  }

  const targetSubfamilies = new Set(normalizeRoleSubfamilies(preferences.target_role_subfamilies, family));
  if (family !== 'UNKNOWN' && targetSubfamilies.size) {
    const subfamilies = values(row.role_subfamily);
    if (!subfamilies.length) unknown.push('ROLE_SUBFAMILY_UNKNOWN');
    else if (!subfamilies.some(code => targetSubfamilies.has(code))) {
      return Object.freeze({ state:'INELIGIBLE', reason_code:'ROLE_SUBFAMILY_EXCLUDED', reasons:['ROLE_SUBFAMILY_EXCLUDED'] });
    }
  }

  const roleRule = compileRegex(preferences.excluded_role_keywords);
  const erpRule = compileRegex(preferences.deep_erp_terms);
  if (roleRule.invalid || erpRule.invalid) unknown.push('HARD_EXCLUSION_RULE_INVALID');
  if (roleRule.regex?.test(title)) {
    return Object.freeze({ state:'INELIGIBLE', reason_code:'ROLE_EXCLUDED', reasons:['ROLE_EXCLUDED'] });
  }
  if (erpRule.regex) {
    const text = title + ' ' + description;
    if (erpRule.regex.test(text) && /implement|consultant|specialist|functional/i.test(text)) {
      return Object.freeze({ state:'INELIGIBLE', reason_code:'HARD_EXCLUSION_MATCH', reasons:['HARD_EXCLUSION_MATCH'] });
    }
    if (!description) unknown.push('HARD_EXCLUSION_EVIDENCE_UNKNOWN');
  }

  const geography = geographicDecision(row, preferences, nomenclatures);
  if (geography?.state === 'INELIGIBLE') {
    return Object.freeze({ state:'INELIGIBLE', reason_code:geography.code, reasons:[geography.code] });
  }
  if (geography?.state === 'UNKNOWN') unknown.push(geography.code);

  if (geography?.state === 'UNKNOWN' && String(row.work_mode || '').toLowerCase() === 'remote'
      && values(preferences.remote_eligible_country_codes).length) unknown.push('REMOTE_AUTHORIZATION_UNKNOWN');

  const repost = Boolean(row.repost_of_posting_id || payload.reposted || payload.repost);
  if (preferences.keep_reposts === false && repost) {
    return Object.freeze({ state:'INELIGIBLE', reason_code:'REPOST_EXCLUDED', reasons:['REPOST_EXCLUDED'] });
  }

  const reasons = [...new Set(unknown)];
  if (reasons.length) return Object.freeze({ state:'UNKNOWN', reason_code:reasons[0], reasons });
  return Object.freeze({ state:'ELIGIBLE', reason_code:null, reasons:[] });
}