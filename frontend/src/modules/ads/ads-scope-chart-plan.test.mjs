import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildBucketScopeId,
  buildDailyTrendPlan,
  computeBucketDerivedMetrics,
} from './ads-scope-chart-plan.ts';

const metaVnd = {
  provider: 'meta-ads', currency: 'VND', timezone: 'Asia/Ho_Chi_Minh', period: 'day',
  queryShape: 'daily', units: 'currency', level: 'campaign', spend: 2_600_000, impressions: 90_000, clicks: 1_800,
};
const tiktokVnd = {
  provider: 'tiktok-ads', currency: 'VND', timezone: 'Asia/Ho_Chi_Minh', period: 'day',
  queryShape: 'daily', units: 'currency', level: 'campaign', spend: 1_500_000, impressions: 50_000, clicks: 750,
};
const googleUsd = {
  provider: 'google-ads', currency: 'USD', timezone: 'UTC', period: 'day',
  queryShape: 'daily', units: 'currency', level: 'campaign', spend: 120, impressions: 4_000, clicks: 200,
};

const dailyRows = [
  { ...metaVnd, date: '2026-12-16', spend: 1_200_000 },
  { ...metaVnd, date: '2026-12-17', spend: 1_400_000 },
  { ...tiktokVnd, date: '2026-12-16', spend: 700_000 },
  { ...tiktokVnd, date: '2026-12-17', spend: 800_000 },
  { ...googleUsd, date: '2026-12-17', spend: 120 },
];

test('B.5 multi-scope same-currency renders separate colored series aligned across dates without summing scopes', () => {
  const plan = buildDailyTrendPlan([metaVnd, tiktokVnd], dailyRows, false, metaVnd);
  assert.equal(plan.mode, 'multi_scope_same_currency');
  assert.equal(plan.activeScopeId, null);
  assert.equal(plan.charts.length, 1);
  assert.deepEqual(plan.charts[0].labels, ['2026-12-16', '2026-12-17']);
  assert.equal(plan.charts[0].series.length, 2);
  assert.deepEqual(plan.charts[0].series[0].values, [1_200_000, 1_400_000]);
  assert.deepEqual(plan.charts[0].series[1].values, [700_000, 800_000]);
});

test('B.5 mixed currencies split into separate per-currency charts instead of mixing axes', () => {
  const plan = buildDailyTrendPlan([metaVnd, googleUsd], dailyRows, false, metaVnd);
  assert.equal(plan.mode, 'multi_scope_split_currency');
  assert.equal(plan.charts.length, 2);
  assert.deepEqual(plan.charts.map((c) => c.currency), ['VND', 'USD']);
});

test('B.5 single-scope focus locks chart strictly to active canonical scopeId', () => {
  const plan = buildDailyTrendPlan([metaVnd, tiktokVnd], dailyRows, true, tiktokVnd);
  assert.equal(plan.mode, 'single_scope');
  assert.equal(plan.activeScopeId, buildBucketScopeId(tiktokVnd));
  assert.equal(plan.charts.length, 1);
  assert.equal(plan.charts[0].series.length, 1);
  assert.deepEqual(plan.charts[0].series[0].values, [700_000, 800_000]);
});

test('B.5 weighted CTR/CPC/CPM computed honestly and UNKNOWN returns null', () => {
  const m = computeBucketDerivedMetrics(metaVnd);
  assert.ok(Math.abs(m.ctrPercent - 2.0) < 0.001);
  assert.ok(Math.abs(m.cpc - (2_600_000 / 1_800)) < 0.01);
  assert.ok(Math.abs(m.cpm - ((2_600_000 / 90_000) * 1000)) < 0.01);

  const missing = computeBucketDerivedMetrics({ spend: 'UNKNOWN', impressions: 0, clicks: 0 });
  assert.deepEqual(missing, { ctrPercent: null, cpc: null, cpm: null });
});
