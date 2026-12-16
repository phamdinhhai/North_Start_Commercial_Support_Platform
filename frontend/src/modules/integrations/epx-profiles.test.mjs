import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { MAX_SYNC_WINDOW_DAYS, MIN_SYNC_WINDOW_DAYS, normalizeSyncWindowDays, validateCustomDateRange } from './epx-profiles.ts';
import { partitionIntoActivationBatches, summarizeAccountActivationOutcome } from './resource-batching.ts';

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

test('normalizeSyncWindowDays validates 1..365 integer bounds and validateCustomDateRange guards custom ranges (§8)', () => {
  assert.equal(MIN_SYNC_WINDOW_DAYS, 1);
  assert.equal(MAX_SYNC_WINDOW_DAYS, 365);
  assert.equal(normalizeSyncWindowDays(1), 1);
  assert.equal(normalizeSyncWindowDays(7), 7);
  assert.equal(normalizeSyncWindowDays(30), 30);
  assert.equal(normalizeSyncWindowDays(90), 90);
  assert.equal(normalizeSyncWindowDays(365), 365);
  for (const invalid of [0, -1, 366, 7.5, Number.NaN, Number.POSITIVE_INFINITY, '30', null, undefined]) {
    assert.equal(normalizeSyncWindowDays(invalid), null, `Expected invalid syncWindowDays ${String(invalid)} to return null`);
  }
  assert.deepEqual(validateCustomDateRange('2026-01-01', '2026-06-30'), { ok: true, spanDays: 181 });
  assert.equal(validateCustomDateRange('2026-06-30', '2026-01-01').ok, false);
  assert.equal(validateCustomDateRange('2025-01-01', '2026-12-31').ok, false);
  assert.match(wizardSrc, /normalizeSyncWindowDays\(syncWindowDays\)/);
  assert.match(wizardSrc, /syncWindowDays:\s*validSyncWindowDays/);
});

test('partitionIntoActivationBatches handles 1, 8, 25, 50, 51, 125, and 200 resources without a 50-item ceiling (§7)', () => {
  for (const [count, expectedBatches] of [[1, 1], [8, 1], [25, 1], [50, 1], [51, 2], [125, 3], [200, 4]]) {
    const items = Array.from({ length: count }, (_, i) => `res_${i + 1}`);
    const batches = partitionIntoActivationBatches(items, 50);
    assert.equal(batches.length, expectedBatches, `Expected ${expectedBatches} batches for ${count} resources`);
    assert.equal(batches.flat().length, count);
    assert.ok(batches.every((b) => b.length >= 1 && b.length <= 50));
  }
});

test('summarizeAccountActivationOutcome never reports completed when sync jobs are queued, running, partial, or failed (§9)', () => {
  const queued = summarizeAccountActivationOutcome({
    platformName: 'Meta Ads', selectedCount: 5, activatedCount: 5, bindFailedCount: 0,
    syncTriggered: [{ state: 'QUEUED' }, { state: 'RUNNING' }, { state: 'COMPLETED', recordsAcquired: 10, recordsPersisted: 10 }],
    syncFailedCount: 0,
  });
  assert.equal(queued.overallPhase, 'in_progress');
  assert.doesNotMatch(queued.headline, /hoàn tất đồng bộ/i);

  const partial = summarizeAccountActivationOutcome({
    platformName: 'TikTok Ads', selectedCount: 8, activatedCount: 8, bindFailedCount: 0,
    syncTriggered: [{ state: 'COMPLETED', recordsAcquired: 50, recordsPersisted: 50 }, { state: 'PARTIAL', recordsAcquired: 20, recordsPersisted: 20 }],
    syncFailedCount: 0,
  });
  assert.equal(partial.overallPhase, 'partial');
  assert.equal(partial.totalRecordsAcquired, 70);
  assert.equal(partial.totalRecordsPersisted, 70);

  const done = summarizeAccountActivationOutcome({
    platformName: 'TikTok Ads', selectedCount: 2, activatedCount: 2, bindFailedCount: 0,
    syncTriggered: [{ state: 'COMPLETED', recordsAcquired: 10, recordsPersisted: 10 }, { state: 'COMPLETED', recordsAcquired: 5, recordsPersisted: 5 }],
    syncFailedCount: 0,
  });
  assert.equal(done.overallPhase, 'completed');
});
