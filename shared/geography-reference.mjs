import { readFileSync } from 'node:fs';

const data = JSON.parse(readFileSync(new URL('./geography-reference.json', import.meta.url), 'utf8'));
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
