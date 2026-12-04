import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

const main = readFileSync(new URL('../src/main.jsx', import.meta.url), 'utf8');
const criteriaStart = main.indexOf('function CriteriaPage(');
const appStart = main.indexOf('\n\nfunction App(){', criteriaStart);
const criteria = main.slice(criteriaStart, appStart);

test('criteria UI marks Retrieve and GUI boundaries explicitly', () => {
  assert.match(criteria, /t\("retrieveCriteria"\)/);
  assert.match(criteria, /scope="RETRIEVE"/);
  assert.match(criteria, /t\('displayPreferences'\)/);
  assert.match(criteria, /scope="GUI"/);
});

test('provider and inactive pseudo-filters are not active Criteria controls', () => {
  assert.doesNotMatch(criteria, /title="JobsPipe"/);
  assert.doesNotMatch(criteria, /value=\{draft\.rateMin\}/);
  assert.doesNotMatch(criteria, /value=\{draft\.rateMax\}/);
  assert.doesNotMatch(criteria, /checked=\{draft\.immediateStart\}/);
});

test('retrieve validation guards are wired for roles, work modes and contracts', () => {
  assert.match(main, /hasSelectedRole\(draftCriteria\)/);
  assert.match(main, /hasSelectedWorkMode\(draftCriteria\)/);
  assert.match(main, /hasSelectedContractType\(draftCriteria\)/);
});

test('job filters are labelled GUI-only and explain All/N-A semantics', () => {
  assert.match(main, /t\('displayFiltersNote'\)/);
  assert.match(main, /t\('workModeFilterNote'\)/);
});


test('criteria save serializes only personal preference patch fields', () => {
  const start = main.indexOf('function preferencePatchFromCriteria(');
  const end = main.indexOf('\nfunction loadGoogleIdentityScript', start);
  assert.ok(start > 0 && end > start);
  const helper = main.slice(start, end);
  assert.doesNotMatch(helper, /jobspipe/i);
  // Hidden, inactive rate controls must not send stale defaults (10000) to the API (max 5000).
  assert.doesNotMatch(helper, /rateMin\s*:/);
  assert.doesNotMatch(helper, /rateMax\s*:/);
  assert.match(main, /JSON\.stringify\(preferencePatchFromCriteria\(draftCriteria\)\)/);
});

test('criteria geography guard rejects redundant region-country overlap', () => {
  const start = main.indexOf('function geographyConflicts(');
  const end = main.indexOf('\nfunction hasTargetGeography', start);
  const helper = main.slice(start, end);
  assert.match(helper, /targetR\)for\(const c of targetC\)/);
  assert.match(helper, /REGION_COUNTRIES\[r\]\?\.has\(c\)/);
});
