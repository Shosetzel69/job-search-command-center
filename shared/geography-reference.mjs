import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const referenceText = readFileSync(new URL('./geography-reference.json', import.meta.url), 'utf8');
const data = JSON.parse(referenceText);
export const GEOGRAPHY_REFERENCE_DIGEST = createHash('sha256').update(referenceText, 'utf8').digest('hex');
export const GEOGRAPHY_DECISION_VERSION = 'remote-geography-v3-conflict';
const key = value => typeof value === 'string' ? value.normalize('NFKC').toLowerCase().trim().replace(/\s+/gu, ' ') : '';
const countries = new Map(Object.entries(data.countries));
if (data.version !== 'geo-evidence-v1' || countries.size !== 249) throw new Error('Invalid geography reference');
const names = new Map();
for (const [name, code] of [...[...countries].map(([code, name]) => [name, code]), ...Object.entries(data.aliases)]) {
  if (!countries.has(code) || (names.has(key(name)) && names.get(key(name)) !== code)) throw new Error('Invalid or ambiguous country alias');
  names.set(key(name), code);
}
const scopes = new Map();
for (const [scope, labels] of Object.entries(data.scope_aliases)) for (const label of labels) {
  if (scopes.has(key(label)) && scopes.get(key(label)) !== scope) throw new Error('Ambiguous scope alias');
  scopes.set(key(label), scope);
}
const regions = new Map(Object.entries(data.regions).map(([region, codes]) => {
  if (new Set(codes).size !== codes.length || codes.some(code => !countries.has(code))) throw new Error('Invalid region membership');
  return [region, new Set(codes)];
}));

// Exact dedicated fields only, never incidental free text. Uppercase codes are
// deliberate: lower-case "in" or "it" must not become India or Italy.
export function recognizeCountry(value) {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  return countries.has(text) ? text : names.get(key(text)) ?? null;
}
export function recognizeScope(value) { return scopes.get(key(value)) ?? 'unknown'; }
export function regionMembers(scope) { return new Set(regions.get(scope) ?? []); }

export function remoteGeographyDecision(scope, countryCodes, targets = [], excluded = [], authorized = [],
    targetRestricted = false, excludedRegions = []) {
  scope = recognizeScope(scope);
  const codes = new Set([...countryCodes].filter(code => countries.has(code)));
  targets = new Set(targets);
  excluded = new Set(excluded);
  authorized = new Set(authorized);
  if (scope !== 'unknown' && [...excludedRegions].some(region => String(region).toUpperCase() === scope.toUpperCase()))
    return {state:'INELIGIBLE', code:'REMOTE_SCOPE_EXCLUDED'};
  if (scope === 'unknown') return {state:'UNKNOWN', code:'GEOGRAPHY_UNKNOWN'};
  let candidates = scope === 'Worldwide' ? new Set(countries.keys())
    : ['EU','Europe','EMEA','LATAM'].includes(scope) ? regionMembers(scope) : codes;
  // Canonical country codes are applicant restrictions; office codes are separate.
  if (codes.size && scope !== 'Country') {
    if ([...codes].some(code => !candidates.has(code))) return {state:'UNKNOWN', code:'GEOGRAPHY_UNKNOWN'};
    candidates = codes;
  }
  if (!candidates.size || (targetRestricted && !targets.size))
    return {state:'UNKNOWN', code:'GEOGRAPHY_UNKNOWN'};
  let allowed = [...candidates].filter(code => !excluded.has(code));
  if (!allowed.length) return {state:'INELIGIBLE', code:'GEOGRAPHY_EXCLUDED'};
  if (targets.size) {
    allowed = allowed.filter(code => targets.has(code));
    if (!allowed.length) return {state:'INELIGIBLE', code:'OUTSIDE_TARGET_GEOGRAPHY'};
  }
  if (authorized.size && !allowed.some(code => authorized.has(code)))
    return {state:'INELIGIBLE', code:'REMOTE_AUTHORIZATION_INCOMPATIBLE'};
  return {state:'ELIGIBLE', code:null};
}
