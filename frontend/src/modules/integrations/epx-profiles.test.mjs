import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { MAX_SYNC_WINDOW_DAYS, MIN_SYNC_WINDOW_DAYS, normalizeSyncWindowDays } from './epx-profiles.ts';

const file = path.resolve(import.meta.dirname, 'epx-profiles.ts');
const src = fs.readFileSync(file, 'utf8');
const wizardSrc = fs.readFileSync(path.resolve(import.meta.dirname, 'ConnectWizard.tsx'), 'utf8');

test('epx-profiles.ts stays under 500 lines and covers all 7 platform families with business capabilities', () => {
  const lines = src.split('\n').length;
  assert.ok(lines < 500, `epx-profiles.ts must stay < 500 lines (got ${lines})`);
  for (const key of ['pancake:', 'meta:', "'google-ads':", "'tiktok-ads':", "'zalo-oa':", "'zalo-personal':", 'hubspot:']) {
    assert.ok(src.includes(key), `Missing EPX provider capability profile: ${key}`);
  }
});

test('epx-profiles.ts classifies all 4 prerequisite owners and labels Google Ads self-hosted truthfully without MCP jargon', () => {
  for (const owner of ['platform_operator', 'workspace_admin', 'provider_account_owner', 'system_managed']) {
    assert.ok(src.includes(owner), `Missing prerequisite owner: ${owner}`);
  }
  assert.match(src, /'google-ads-mcp':[\s\S]*Tự triển khai/);
  assert.doesNotMatch(src, /Self-hosted MCP Sidecar/);
  assert.match(src, /formatSyncOutcomeSummary/);
  assert.match(src, /resolveEpxErrorRecovery/);
});

test('normalizeSyncWindowDays validates 1..90 integer bounds and ConnectWizard sends syncWindowDays in initial sync payload (GR02-D-03)', () => {
  assert.equal(MIN_SYNC_WINDOW_DAYS, 1);
  assert.equal(MAX_SYNC_WINDOW_DAYS, 90);
  assert.equal(normalizeSyncWindowDays(1), 1);
  assert.equal(normalizeSyncWindowDays(7), 7);
  assert.equal(normalizeSyncWindowDays(30), 30);
  assert.equal(normalizeSyncWindowDays(90), 90);
  for (const invalid of [0, -1, 91, 365, 7.5, Number.NaN, Number.POSITIVE_INFINITY, '30', null, undefined]) {
    assert.equal(normalizeSyncWindowDays(invalid), null, `Expected invalid syncWindowDays ${String(invalid)} to return null`);
  }
  assert.match(wizardSrc, /normalizeSyncWindowDays\(syncWindowDays\)/);
  assert.match(wizardSrc, /syncWindowDays:\s*validSyncWindowDays/);
});
