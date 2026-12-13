import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildAdsReportingCsv,
  computeDatePresetRange,
  filterReportingRows,
  listReportingAccounts,
  summarizeReportingRows,
} from './ads-reporting-helpers.ts';

const SAMPLE_ROWS = [
  {
    id: 'r1',
    provider: 'meta-ads',
    nativeResourceId: 'act_1001',
    advertiserScope: 'act_1001',
    periodStart: '2026-11-01',
    periodEnd: '2026-11-07',
    accountTimezone: 'Asia/Ho_Chi_Minh',
    currency: 'VND',
    units: 'currency',
    revision: 2,
    observedAt: '2026-11-08T02:00:00.000Z',
    freshness: 'current',
    completeness: 'unknown',
    dimensions: { campaignName: 'IELTS Autumn LeadGen', entityLevel: 'campaign' },
    latestMetrics: { impressions: 10000, clicks: 250, spend: 1500000 },
  },
  {
    id: 'r2',
    provider: 'google-ads',
    nativeResourceId: '1234567890',
    advertiserScope: '1234567890',
    periodStart: '2026-11-01',
    periodEnd: '2026-11-07',
    accountTimezone: 'UTC',
    currency: 'USD',
    units: 'micros',
    revision: 1,
    observedAt: '2026-11-08T03:30:00.000Z',
    freshness: 'current',
    completeness: 'unknown',
    dimensions: { campaignName: '=SUM(A1:A2) Brand Search', entityLevel: 'campaign' },
    latestMetrics: { impressions: 5000, clicks: 150, costMicros: 42500000 },
  },
  {
    id: 'r3',
    provider: 'tiktok-ads',
    nativeResourceId: '70001',
    periodStart: '2026-11-01',
    periodEnd: '2026-11-07',
    accountTimezone: 'Asia/Ho_Chi_Minh',
    currency: 'VND',
    units: 'currency',
    dimensions: { campaignName: 'TikTok Awareness' },
    latestMetrics: { impressions: null, clicks: null, spend: null },
  },
];

test('computeDatePresetRange produces inclusive ISO ranges for 7, 30, and 90 days', () => {
  const ref = new Date(2026, 10, 15);
  assert.deepEqual(computeDatePresetRange(7, ref), { periodStart: '2026-11-09', periodEnd: '2026-11-15' });
  assert.deepEqual(computeDatePresetRange(30, ref), { periodStart: '2026-10-17', periodEnd: '2026-11-15' });
  assert.deepEqual(computeDatePresetRange(90, ref), { periodStart: '2026-08-18', periodEnd: '2026-11-15' });
});

test('summarizeReportingRows separates native currencies strictly and tracks missing metrics honestly', () => {
  const summary = summarizeReportingRows(SAMPLE_ROWS);
  assert.equal(summary.totalImpressions, 15000);
  assert.equal(summary.totalClicks, 400);
  assert.equal(Number(summary.ctrPercent?.toFixed(2)), 2.67);
  assert.deepEqual(summary.spendByCurrency, [
    { currency: 'USD', amount: 42.5, rowCount: 1 },
    { currency: 'VND', amount: 1500000, rowCount: 1 },
  ]);
  assert.equal(summary.missingMetricsCount, 3);
  assert.equal(summary.latestObservedAt, '2026-11-08T03:30:00.000Z');

  const missingOnly = summarizeReportingRows([SAMPLE_ROWS[2]]);
  assert.equal(missingOnly.totalImpressions, null);
  assert.equal(missingOnly.totalClicks, null);
  assert.equal(missingOnly.ctrPercent, null);
  assert.deepEqual(missingOnly.spendByCurrency, []);
});

test('listReportingAccounts, filterReportingRows, and buildAdsReportingCsv preserve provenance and neutralize CSV formulas', () => {
  const accounts = listReportingAccounts(SAMPLE_ROWS);
  assert.equal(accounts.length, 3);
  assert.equal(filterReportingRows(SAMPLE_ROWS, { accountId: 'act_1001' }).length, 1);
  assert.equal(filterReportingRows(SAMPLE_ROWS, { keyword: 'ielts' }).length, 1);

  const csv = buildAdsReportingCsv(SAMPLE_ROWS);
  assert.ok(csv.startsWith('\uFEFFProvider,AccountScope,NativeResourceId'));
  assert.match(csv, /'=SUM\(A1:A2\) Brand Search/);
  assert.match(csv, /provider_reporting:google-ads/);
  assert.match(csv, /USD,micros/);
  assert.match(csv, /VND,currency/);
});
