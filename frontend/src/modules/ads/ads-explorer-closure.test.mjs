import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  chooseDefaultDataOrigin,
  filterRowsForBucket,
  resolveCampaignDisplayName,
} from './ads-reporting-helpers.ts';
import {
  buildBucketScopeId,
  buildDailyTrendPlan,
  computeBucketCpl,
  formatBucketSeriesLabel,
} from './ads-scope-chart-plan.ts';

const here = import.meta.dirname;
const read = (file) => fs.readFileSync(path.resolve(here, file), 'utf8');

test('Part B.2: chooseDefaultDataOrigin defaults to live when live buckets exist and falls back to synthetic only when synthetic-only', () => {
  assert.equal(chooseDefaultDataOrigin([{ dataOrigin: 'live' }, { dataOrigin: 'synthetic' }]), 'live');
  assert.equal(chooseDefaultDataOrigin([{ dataOrigin: 'synthetic' }]), 'synthetic');
  assert.equal(chooseDefaultDataOrigin([{ dataOrigin: 'unknown' }]), 'all');
  assert.equal(chooseDefaultDataOrigin([]), 'live');
});

test('Part B.3: filterRowsForBucket enforces level, period, and dataOrigin in addition to provider/currency/timezone/units', () => {
  const rows = [
    {
      id: 'live-camp', provider: 'meta-ads', nativeResourceId: 'c1', periodStart: '2026-12-10', periodEnd: '2026-12-10',
      period: 'day', accountTimezone: 'Asia/Ho_Chi_Minh', currency: 'VND', units: 'currency', queryShape: 'daily',
      dataOrigin: 'live', dimensions: { entityLevel: 'campaign' }, latestMetrics: { spend: 100000 },
    },
    {
      id: 'synth-camp', provider: 'meta-ads', nativeResourceId: 'c1', periodStart: '2026-12-10', periodEnd: '2026-12-10',
      period: 'day', accountTimezone: 'Asia/Ho_Chi_Minh', currency: 'VND', units: 'currency', queryShape: 'daily',
      dataOrigin: 'synthetic', dimensions: { entityLevel: 'campaign' }, latestMetrics: { spend: 100000 },
    },
    {
      id: 'live-adset', provider: 'meta-ads', nativeResourceId: 'as1', periodStart: '2026-12-10', periodEnd: '2026-12-10',
      period: 'day', accountTimezone: 'Asia/Ho_Chi_Minh', currency: 'VND', units: 'currency', queryShape: 'daily',
      dataOrigin: 'live', dimensions: { entityLevel: 'ad_set' }, latestMetrics: { spend: 100000 },
    },
    {
      id: 'live-week', provider: 'meta-ads', nativeResourceId: 'c1', periodStart: '2026-12-07', periodEnd: '2026-12-13',
      period: 'week', accountTimezone: 'Asia/Ho_Chi_Minh', currency: 'VND', units: 'currency', queryShape: 'daily',
      dataOrigin: 'live', dimensions: { entityLevel: 'campaign' }, latestMetrics: { spend: 100000 },
    },
  ];
  const bucket = {
    provider: 'meta-ads', currency: 'VND', timezone: 'Asia/Ho_Chi_Minh', units: 'currency',
    queryShape: 'daily', level: 'campaign', period: 'day', dataOrigin: 'live',
  };
  const filtered = filterRowsForBucket(rows, bucket);
  assert.deepEqual(filtered.map((r) => r.id), ['live-camp']);
});

test('Part B.3: ads-scope-chart-plan produces distinct non-duplicate legends including entityLevel and dataOrigin', () => {
  const b1 = {
    provider: 'meta-ads', currency: 'VND', timezone: 'Asia/Ho_Chi_Minh', period: 'day',
    queryShape: 'daily', units: 'currency', level: 'campaign', dataOrigin: 'live',
    spend: 1000000, impressions: 20000, clicks: 400, leads: 20,
  };
  const b2 = {
    ...b1, level: 'ad_set', dataOrigin: 'live',
  };
  const b3 = {
    ...b1, level: 'campaign', dataOrigin: 'synthetic',
  };
  assert.notEqual(buildBucketScopeId(b1), buildBucketScopeId(b3));
  assert.equal(computeBucketCpl(b1), 50000);
  assert.equal(computeBucketCpl({ spend: 1000000, leads: 0 }), null);

  const daily = [
    { ...b1, date: '2026-12-16', spend: 500000 },
    { ...b2, date: '2026-12-16', spend: 300000 },
    { ...b3, date: '2026-12-16', spend: 200000 },
  ];
  const plan = buildDailyTrendPlan([b1, b2, b3], daily, false, b1);
  const labels = plan.charts[0].series.map((s) => s.label);
  assert.equal(labels.length, 3);
  assert.equal(new Set(labels).size, 3, `Expected 3 unique series legends, got: ${labels.join(', ')}`);
  assert.match(formatBucketSeriesLabel(b1), /Chiến dịch/);
  assert.match(formatBucketSeriesLabel(b1), /Live/);
  assert.match(formatBucketSeriesLabel(b3), /Synthetic/);
});

test('Part B.4: resolveCampaignDisplayName respects resolvedMetadata -> provenance -> dimensions without fabricating names', () => {
  const base = {
    id: '1', provider: 'meta-ads', nativeResourceId: 'act_1/campaigns/123', periodStart: '2026-12-10', periodEnd: '2026-12-10',
    accountTimezone: 'Asia/Ho_Chi_Minh', currency: 'VND', units: 'currency', dimensions: {}, latestMetrics: {},
  };
  assert.equal(resolveCampaignDisplayName({ ...base, resolvedMetadata: { entityName: 'Resolved Name' }, provenance: { campaignName: 'Prov Name' } }), 'Resolved Name');
  assert.equal(resolveCampaignDisplayName({ ...base, provenance: { campaignName: 'Prov Name' }, dimensions: { campaignName: 'Dim Name' } }), 'Prov Name');
  assert.equal(resolveCampaignDisplayName(base), null);
});

test('Part B.1 & B.5: DurableAdsReporting and AdsHierarchyExplorer consume /v1/ads/reporting/entities, preserve UNKNOWN (no zero-coercion), and stay < 500 lines', () => {
  const durable = read('DurableAdsReporting.tsx');
  const entityTable = read('AdsEntityReportingTable.tsx');
  const kpiCards = read('AdsKpiScopeCards.tsx');
  const hierarchy = read('AdsHierarchyExplorer.tsx');

  assert.match(durable, /\/v1\/ads\/reporting\/entities/);
  assert.match(durable, /chooseDefaultDataOrigin/);
  assert.match(durable, /lockedBucket/);
  assert.match(entityTable, /Chưa có tên từ nền tảng/);
  assert.match(entityTable, /Reach &amp; Tần suất/);
  assert.match(entityTable, /tổng hợp từ/);
  assert.match(kpiCards, /dòng \/ .* thực thể/);

  assert.match(hierarchy, /\/v1\/ads\/reporting\/entities/);
  assert.match(hierarchy, /parentEntityId/);
  assert.match(hierarchy, /dataOrigin/);
  assert.match(hierarchy, /Chưa có tên từ nền tảng/);
  assert.doesNotMatch(hierarchy, /Number\(m\.spend \?\? 0\)/, 'Must NEVER zero-coerce spend per I-08');
  assert.doesNotMatch(hierarchy, /Number\(m\.impressions \?\? 0\)/, 'Must NEVER zero-coerce impressions per I-08');
  assert.doesNotMatch(hierarchy, /Number\(m\.clicks \?\? 0\)/, 'Must NEVER zero-coerce clicks per I-08');

  for (const file of [
    'DurableAdsReporting.tsx', 'AdsEntityReportingTable.tsx', 'AdsKpiScopeCards.tsx',
    'AdsReportingControlBar.tsx', 'AdsHierarchyExplorer.tsx', 'ads-reporting-helpers.ts', 'ads-scope-chart-plan.ts',
  ]) {
    const lines = read(file).split(/\r?\n/).length;
    assert.ok(lines < 500, `${file} must stay < 500 lines (got ${lines})`);
  }
});
