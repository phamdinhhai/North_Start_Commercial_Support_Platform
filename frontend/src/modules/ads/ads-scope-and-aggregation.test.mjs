import assert from 'node:assert/strict';
import test from 'node:test';
import {
  aggregateRowsByCampaign,
  filterRowsForBucket,
  resolveCampaignDisplayName,
} from './ads-reporting-helpers.ts';
import {
  formatAttachmentBadge,
  formatMessageTimestamp,
  resolveConversationDisplayTitle,
  summarizeConversationLeads,
} from '../inbox/inbox-display-helpers.ts';
import { classifyConnectionDiagnostics } from '../integrations/epx-status-diagnostics.ts';

test('ADS-01 & ADS-02: bucket-scoped filtering, 1-row-per-campaign aggregation, weighted CTR, and provenance campaignName fallback', () => {
  const rows = [
    {
      id: 'm1', provider: 'meta-ads', nativeResourceId: 'act_1/campaigns/c1', periodStart: '2026-12-10', periodEnd: '2026-12-10',
      accountTimezone: 'Asia/Ho_Chi_Minh', currency: 'VND', units: 'meta-standard', observedAt: '2026-12-10T10:00:00Z',
      dimensions: { entityLevel: 'campaign' }, provenance: { campaignName: 'IELTS Spring', campaignStatus: 'ACTIVE' },
      latestMetrics: { impressions: 1000, clicks: 10, spend: 100000 },
    },
    {
      id: 'm1-rev', provider: 'meta-ads', nativeResourceId: 'act_1/campaigns/c1', periodStart: '2026-12-10', periodEnd: '2026-12-10',
      accountTimezone: 'Asia/Ho_Chi_Minh', currency: 'VND', units: 'meta-standard', observedAt: '2026-12-11T10:00:00Z',
      dimensions: { entityLevel: 'campaign' }, provenance: { campaignName: 'IELTS Spring', campaignStatus: 'ACTIVE' },
      latestMetrics: { impressions: 2000, clicks: 40, spend: 200000 },
    },
    {
      id: 'm2', provider: 'meta-ads', nativeResourceId: 'act_1/campaigns/c1', periodStart: '2026-12-11', periodEnd: '2026-12-11',
      accountTimezone: 'Asia/Ho_Chi_Minh', currency: 'VND', units: 'meta-standard', observedAt: '2026-12-12T10:00:00Z',
      dimensions: { entityLevel: 'campaign' }, provenance: { campaignName: 'IELTS Spring', campaignStatus: 'ACTIVE' },
      latestMetrics: { impressions: 3000, clicks: 60, spend: 300000 },
    },
    {
      id: 't1', provider: 'tiktok-ads', nativeResourceId: 'advertisers/7/campaigns/tt1', periodStart: '2026-12-10', periodEnd: '2026-12-10',
      accountTimezone: 'Asia/Ho_Chi_Minh', currency: 'VND', units: 'tiktok-standard', observedAt: '2026-12-11T00:00:00Z',
      dimensions: { entityLevel: 'campaign' },
      latestMetrics: { impressions: 5000, clicks: 100, spend: 400000 },
    },
  ];

  assert.equal(resolveCampaignDisplayName(rows[0]), 'IELTS Spring');
  assert.equal(resolveCampaignDisplayName(rows[3]), null);

  const metaBucket = { provider: 'meta-ads', currency: 'VND', timezone: 'Asia/Ho_Chi_Minh', units: 'meta-standard' };
  const scoped = filterRowsForBucket(rows, metaBucket);
  assert.equal(scoped.length, 3);

  const agg = aggregateRowsByCampaign(scoped);
  assert.equal(agg.length, 1);
  assert.equal(agg[0].campaignName, 'IELTS Spring');
  assert.equal(agg[0].dayCount, 2);
  assert.equal(agg[0].observationCount, 3);
  assert.equal(agg[0].spend, 500000);
  assert.equal(agg[0].impressions, 5000);
  assert.equal(agg[0].clicks, 100);
  assert.equal(Number(agg[0].ctrPercent?.toFixed(2)), 2);
});

test('Inbox display helpers: customer-first title, deduplicated historical Lead summary, attachments & source time', () => {
  assert.equal(
    resolveConversationDisplayTitle({
      canonicalId: 'c1', conversationId: 'conv-raw-1', connectionId: 'conn1', pageId: 'p1', provider: 'pancake',
      displayName: 'Nguyễn Minh Anh', messages: [], completeness: 'UNKNOWN', verification: 'UNVERIFIED',
    }),
    'Nguyễn Minh Anh',
  );
  const leadSummary = summarizeConversationLeads([
    { leadId: 'l1', displayName: 'A' },
    { leadId: 'l1', displayName: 'A' },
    { leadId: 'l2', displayName: 'A' },
    { leadId: 'l3', displayName: 'A' },
  ]);
  assert.equal(leadSummary.primary?.leadId, 'l1');
  assert.equal(leadSummary.additionalCount, 2);
  assert.equal(formatAttachmentBadge({ kind: 'file', fileName: 'bao-gia.pdf', assetState: 'expired' }), 'Tệp: bao-gia.pdf (hết hạn)');
  assert.match(formatMessageTimestamp({
    messageId: 'm1', observedAt: '2026-12-10T09:15:00.000Z', timeSource: 'source_occurred_at',
    utterance: 'hi', speaker: 'customer', completeness: 'UNKNOWN', verification: 'UNVERIFIED', receiptId: 'r1',
  }), /giờ nguồn/);
});

test('Integration Center multi-dimensional diagnostics separate auth, coverage, truncation, staleness & write-gating', () => {
  const diag = classifyConnectionDiagnostics({
    authValid: true,
    truncated: true,
    lastSyncedAt: '2026-12-15T00:00:00.000Z',
    nowMs: Date.parse('2026-12-18T00:00:00.000Z'),
  });
  assert.equal(diag.authTone, 'success');
  assert.equal(diag.coverageState, 'BOUNDARY_EXHAUSTED');
  assert.equal(diag.isStale, true);
  assert.equal(diag.writeLabel, 'Chỉ đọc (WRITE_GATED)');
});
