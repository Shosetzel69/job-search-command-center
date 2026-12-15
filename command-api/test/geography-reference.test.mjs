import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { recognizeCountry, recognizeScope, regionMembers, remoteGeographyDecision } from '../../shared/geography-reference.mjs';
const fixtures = JSON.parse(readFileSync(new URL('../../shared/geography-reference-fixtures.json', import.meta.url), 'utf8'));
for (const [value, expected] of fixtures.country) test('country: ' + value, () => assert.equal(recognizeCountry(value), expected));
for (const [value, expected] of fixtures.scope) test('scope: ' + value, () => assert.equal(recognizeScope(value), expected));
for (const [region, code, expected] of fixtures.membership) test('membership: ' + region + '/' + code, () => assert.equal(regionMembers(region).has(code), expected));

for (const [args, expected] of fixtures.remote_decisions) test('remote decision: ' + JSON.stringify(args), () => assert.deepEqual(remoteGeographyDecision(...args), expected));
