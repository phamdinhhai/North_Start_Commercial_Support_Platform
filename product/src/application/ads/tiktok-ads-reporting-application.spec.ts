import { describe, expect, it, vi } from 'vitest';
import { TikTokAdsReportingApplicationService } from './tiktok-ads-reporting-application';

describe('TikTok Ads reporting normalization', () => {
  it('persists advertiser scoped decimal metrics through the shared store', async () => {
    const store = { recordWithDelivery: vi.fn(async (input) => ({ ...input, id: 'obs-1', observedAt: '2026-12-01T00:00:00Z' })) };
    const observation = await new TikTokAdsReportingApplicationService(store as never).persist({
      workspaceId: 'ws', connectionId: 'conn', credentialVersion: 2, credentialId: 'cred', advertiserScope: '456',
      periodStart: '2026-12-01', periodEnd: '2026-12-01', accountTimezone: 'Asia/Ho_Chi_Minh', queryShape: 'report-integrated.v1',
    }, { advertiserId: '456', campaignId: '123', date: '2026-12-01', impressions: '42', clicks: '4', spend: '19.75' });
    expect(observation).toMatchObject({ provider: 'tiktok-ads', nativeResourceId: 'advertisers/456/campaigns/123', metrics: { spend: '19.75' }, completeness: 'unknown' });
    expect(store.recordWithDelivery).toHaveBeenCalledWith(expect.objectContaining({ provider: 'tiktok-ads' }), expect.stringContaining('456:123:2026-12-01'), expect.objectContaining({ provider: 'tiktok-ads' }));
  });
});
