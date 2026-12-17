import { describe, expect, it, vi } from 'vitest';
import type { AdsReportingObservationWithProvenance } from './ads-metric-registry';
import {
  ADS_METRIC_REGISTRY,
  aggregateAdsObservationsByCampaign,
  computeWeightedDerivedMetrics,
  NON_ADDITIVE_ADS_METRICS,
} from './ads-metric-registry';
import { classifyAdsRow } from '../integration/ads-reporting-row-parser';
import {
  enrichMetaInsightsWithCampaigns,
  fetchMetaPaginatedInsights,
  indexMetaCampaignMetadata,
} from '../integration/meta-insights-enrichment';
import {
  enrichTikTokReportRowsWithCampaigns,
  indexTikTokCampaignMetadata,
} from '../integration/tiktok-campaign-enrichment';

function mkObs(overrides: Partial<AdsReportingObservationWithProvenance> = {}): AdsReportingObservationWithProvenance {
  return {
    id: `obs-${Math.random().toString(36).slice(2, 8)}`,
    workspaceId: 'ws-ads-accept',
    connectionId: '11111111-1111-4111-8111-111111111111',
    provider: 'meta-ads',
    credentialVersion: 1,
    nativeResourceId: 'act_1001/campaigns/cmp-1',
    advertiserScope: 'act_1001',
    periodStart: '2026-12-10',
    periodEnd: '2026-12-10',
    accountTimezone: 'Asia/Ho_Chi_Minh',
    currency: 'VND',
    units: 'meta-standard',
    queryShape: 'meta_ads.system_user.insights',
    dimensions: { entityLevel: 'campaign', nativeResourceId: 'act_1001/campaigns/cmp-1', campaignName: 'IELTS Spring', campaignStatus: 'ACTIVE', objective: 'OUTCOME_LEADS' },
    metrics: { spend: 1_000_000, impressions: 20_000, clicks: 400, reach: 15_000, frequency: 1.33, leads: 25, conversion_value: 5_000_000 },
    contextDigest: {},
    provenance: { campaignName: 'IELTS Spring' },
    observedAt: '2026-12-11T01:00:00.000Z',
    completeness: 'unknown',
    ...overrides,
  };
}

describe('Meta & TikTok Ads Connected Platform Acceptance (§21.B / META-01..02 / TIK-01..02 / ADS-01..02)', () => {
  it('follows Meta paging.next with bounded pages, detects repeated-cursor loops, and enriches campaign names independently (META-01/02)', async () => {
    const page2Url = 'https://graph.facebook.com/v22.0/act_1001/insights?after=cursor2';
    const page3Url = 'https://graph.facebook.com/v22.0/act_1001/insights?after=cursor3';
    const executeGet = vi.fn(async (url: string) => {
      if (!url.includes('after=')) {
        return {
          data: [{ campaign_id: 'cmp-1', date_start: '2026-12-10', date_stop: '2026-12-10', spend: '500000', impressions: '10000', clicks: '200', account_currency: 'VND' }],
          paging: { next: page2Url },
        };
      }
      if (url === page2Url) {
        return {
          data: [{ campaign_id: 'cmp-2', date_start: '2026-12-10', date_stop: '2026-12-10', spend: '300000', impressions: '6000', clicks: '90', account_currency: 'VND' }],
          paging: { next: page3Url },
        };
      }
      return {
        data: [{ campaign_id: 'cmp-3', date_start: '2026-12-10', date_stop: '2026-12-10', spend: '100000', impressions: '2000', clicks: '20', account_currency: 'VND' }],
        paging: { next: page3Url }, // repeated cursor loop
      };
    });

    const bounded = await fetchMetaPaginatedInsights({
      baseUrl: 'https://graph.facebook.com',
      adAccountId: 'act_1001',
      limit: 50,
      maxPages: 2,
      executeGet,
    });
    expect(bounded.pagesProcessed).toBe(2);
    expect(bounded.truncated).toBe(true);
    expect(bounded.rows).toHaveLength(2);

    const loopSafe = await fetchMetaPaginatedInsights({
      baseUrl: 'https://graph.facebook.com',
      adAccountId: 'act_1001',
      limit: 50,
      maxPages: 5,
      executeGet,
    });
    expect(loopSafe.pagesProcessed).toBe(3);
    expect(loopSafe.truncated).toBe(true);
    expect(loopSafe.rows).toHaveLength(3);

    // Independent /campaigns metadata join — cmp-1 & cmp-2 named; cmp-3 absent -> never fabricated!
    const index = indexMetaCampaignMetadata([
      { id: 'cmp-1', name: 'IELTS Spring Lead Gen', effective_status: 'ACTIVE', objective: 'OUTCOME_LEADS' },
      { id: 'cmp-2', name: 'TOEIC Retargeting', status: 'PAUSED', objective: 'OUTCOME_ENGAGEMENT' },
    ]);
    const enriched = enrichMetaInsightsWithCampaigns(loopSafe.rows, index);
    expect(enriched[0]).toMatchObject({ campaign_name: 'IELTS Spring Lead Gen', campaign_status: 'ACTIVE', objective: 'OUTCOME_LEADS' });
    expect(enriched[1]).toMatchObject({ campaign_name: 'TOEIC Retargeting', campaign_status: 'PAUSED' });
    expect(enriched[2]?.campaign_name).toBeUndefined();
  });

  it('extracts expanded Meta actions/action_values & TikTok video/engagement/Smart+ metadata into dimensions and metrics (TIK-01/02)', () => {
    const metaClassified = classifyAdsRow(
      {
        workspaceId: 'ws-1', connectionId: 'c-1', connectorId: 'meta-system-user-token',
        provider: 'meta-ads', advertiserScope: 'act_1001', credentialVersion: 1,
        executionMode: 'synthetic', accountCurrency: 'VND', queryShape: 'meta_ads.system_user.insights',
      },
      {
        campaign_id: 'cmp-1', campaign_name: 'Messenger IELTS', campaign_status: 'ACTIVE', objective: 'OUTCOME_ENGAGEMENT',
        adset_id: 'adset-9', adset_name: 'HN 18-24', ad_id: 'ad-77', ad_name: 'Video Hook A',
        date_start: '2026-12-10', date_stop: '2026-12-10', account_currency: 'VND',
        impressions: '15000', clicks: '450', inline_link_clicks: '300', spend: '750000', reach: '11000', frequency: '1.36',
        actions: [
          { action_type: 'lead', value: '18' },
          { action_type: 'onsite_conversion.messaging_conversation_started_7d', value: '42' },
          { action_type: 'purchase', value: '5' },
          { action_type: 'post_engagement', value: '820' },
        ],
        action_values: [{ action_type: 'purchase', value: '12500000' }],
      },
    );
    expect(metaClassified.kind).toBe('valid_reporting');
    if (metaClassified.kind === 'valid_reporting') {
      expect(metaClassified.parsed.input.dimensions).toEqual({
        entityLevel: 'campaign',
        nativeResourceId: 'act_1001/campaigns/cmp-1',
      });
      expect(metaClassified.parsed.provenance).toMatchObject({
        campaignName: 'Messenger IELTS',
        campaignStatus: 'ACTIVE',
        objective: 'OUTCOME_ENGAGEMENT',
        adsetId: 'adset-9',
        adId: 'ad-77',
      });
      expect(metaClassified.parsed.input.metrics).toMatchObject({
        leads: 18,
        messaging_started: 42,
        conversions: 5,
        conversion_value: 12_500_000,
        engagements: 820,
        inline_link_clicks: 300,
      });
    }

    const tikIndex = indexTikTokCampaignMetadata([
      { campaign_id: 'tt-901', campaign_name: 'TikTok Smart+ Q4', operation_status: 'ENABLE', objective_type: 'LEAD_GENERATION', is_smart_performance_campaign: true },
    ]);
    const tikEnriched = enrichTikTokReportRowsWithCampaigns(
      [{
        dimensions: { campaign_id: 'tt-901', stat_time_day: '2026-12-10' },
        metrics: {
          spend: '600000', impressions: '30000', clicks: '900', reach: '24000',
          conversion: '15', total_complete_payment_value: '9000000',
          video_watched_2s: '18000', video_watched_6s: '7200', video_views_p100: '1500',
          likes: '310', comments: '45', shares: '28', currency: 'VND',
        },
      }],
      tikIndex,
    );
    const tikClassified = classifyAdsRow(
      {
        workspaceId: 'ws-1', connectionId: 'c-2', connectorId: 'tiktok-ads-oauth',
        provider: 'tiktok-ads', advertiserScope: '7001', credentialVersion: 1,
        executionMode: 'synthetic', accountCurrency: 'VND', queryShape: 'tiktok_ads.oauth.report_integrated.daily',
      },
      tikEnriched[0],
    );
    expect(tikClassified.kind).toBe('valid_reporting');
    if (tikClassified.kind === 'valid_reporting') {
      expect(tikClassified.parsed.input.dimensions).toEqual({
        entityLevel: 'campaign',
        nativeResourceId: 'advertisers/7001/campaigns/tt-901',
      });
      expect(tikClassified.parsed.provenance).toMatchObject({
        campaignName: 'TikTok Smart+ Q4',
        campaignStatus: 'ENABLE',
        objective: 'LEAD_GENERATION',
        campaignType: 'SMART_PLUS',
      });
      expect(tikClassified.parsed.input.metrics).toMatchObject({
        video_watched_2s: 18_000,
        video_watched_6s: 7_200,
        video_views_p100: 1_500,
        likes: 310,
      });
    }
  });

  it('aggregates 1 row per campaign, deduplicates revised days, skips non-additive reach/frequency, enforces zero-denominator null, and separates mixed currencies/timezones (ADS-01/02)', () => {
    expect(NON_ADDITIVE_ADS_METRICS.has('reach')).toBe(true);
    expect(NON_ADDITIVE_ADS_METRICS.has('frequency')).toBe(true);
    expect(ADS_METRIC_REGISTRY.length).toBeGreaterThanOrEqual(15);

    const zeroDerived = computeWeightedDerivedMetrics({ spend: 0, impressions: 0, clicks: 0, leads: 0, conversionValue: 0 });
    expect(zeroDerived).toEqual({ ctr: null, cpc: null, cpm: null, cpl: null, roas: null });

    const obs: AdsReportingObservationWithProvenance[] = [
      // Day 1 original + Day 1 revised (newer observedAt must win!)
      mkObs({ periodStart: '2026-12-10', periodEnd: '2026-12-10', metrics: { spend: 100, impressions: 1000, clicks: 10, reach: 900, frequency: 1.11, leads: 2 }, observedAt: '2026-12-10T10:00:00Z' }),
      mkObs({ periodStart: '2026-12-10', periodEnd: '2026-12-10', metrics: { spend: 200, impressions: 2000, clicks: 40, reach: 1700, frequency: 1.18, leads: 4 }, observedAt: '2026-12-11T10:00:00Z' }),
      // Day 2
      mkObs({ periodStart: '2026-12-11', periodEnd: '2026-12-11', metrics: { spend: 300, impressions: 3000, clicks: 60, reach: 2500, frequency: 1.2, leads: 6 }, observedAt: '2026-12-12T10:00:00Z' }),
      // Unnamed campaign with zero clicks/leads
      mkObs({ nativeResourceId: 'act_1001/campaigns/cmp-unnamed', dimensions: { entityLevel: 'campaign' }, provenance: {}, metrics: { spend: 50, impressions: 500, clicks: 0 } }),
      // Mixed currency USD bucket (must NEVER be summed with VND!)
      mkObs({ nativeResourceId: 'act_usd/campaigns/cmp-usd', advertiserScope: 'act_usd', currency: 'USD', accountTimezone: 'UTC', metrics: { spend: 120, impressions: 4000, clicks: 80 } }),
    ];

    const agg = aggregateAdsObservationsByCampaign(obs);
    expect(agg.mixedScopes).toBe(true);
    expect(agg.scopes).toHaveLength(2);
    expect(agg.totalObservationCount).toBe(5);
    expect(agg.totalCampaignCount).toBe(3);

    const cmp1 = agg.campaigns.find((c) => c.campaignId === 'cmp-1')!;
    expect(cmp1.observationCount).toBe(3);
    expect(cmp1.dayCount).toBe(2);
    expect(cmp1.revisedPeriodsDeduped).toBe(1);
    expect(cmp1.spend).toBe(500); // 200 (revised day 1) + 300 (day 2), NOT 600!
    expect(cmp1.impressions).toBe(5000);
    expect(cmp1.clicks).toBe(100);
    expect(cmp1.leads).toBe(10);
    expect(cmp1.derived.ctr).toBeCloseTo(0.02, 6);
    expect(cmp1.derived.cpc).toBeCloseTo(5, 6);
    expect(cmp1.derived.cpm).toBeCloseTo(100, 6);
    expect(cmp1.derived.cpl).toBeCloseTo(50, 6);
    expect(cmp1.nonAdditiveMetricsSkipped).toEqual(['frequency', 'reach']);

    const unnamed = agg.campaigns.find((c) => c.campaignId === 'cmp-unnamed')!;
    expect(unnamed.campaignName).toBeNull();
    expect(unnamed.derived.cpc).toBeNull();
    expect(unnamed.derived.cpl).toBeNull();
  });
});
