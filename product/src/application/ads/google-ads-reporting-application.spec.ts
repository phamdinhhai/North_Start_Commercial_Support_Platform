import { describe, expect, it, vi } from 'vitest';
import { GoogleAdsReportingApplicationService } from './google-ads-reporting-application';

describe('Google Ads reporting application bridge', () => {
  it('keeps the managed credential fence when persisting acquired campaign rows', async () => {
    const reader = { read: vi.fn(async () => ({
      native: { accountId: '1234567890', campaignId: '42' },
      facts: { currency: 'USD', impressions: '7', clicks: '2', costMicros: '1200' },
      credentialFence: { credentialId: 'credential-1', version: 4 },
    })) };
    const store = {
      record: vi.fn(async input => ({ ...input, id: 'observation-1', observedAt: new Date(0).toISOString() })),
      recordDelivery: vi.fn(async () => ({ duplicate: false })),
    };
    const result = await new GoogleAdsReportingApplicationService(reader as never, store as never).acquire({
      actor: { workspaceId: 'workspace-1', userId: 'admin-1', role: 'admin', isDemo: false },
      workspaceId: 'workspace-1', connectionId: 'connection-1', advertiserScope: '1234567890', campaignIds: ['42'],
      periodStart: '2026-12-01', periodEnd: '2026-12-01', accountTimezone: 'Asia/Ho_Chi_Minh', queryShape: 'campaign.metrics',
    });
    expect(result.observations[0]).toMatchObject({ credentialVersion: 4, nativeResourceId: 'customers/1234567890/campaigns/42' });
    expect(store.recordDelivery).toHaveBeenCalledWith('observation-1', 'workspace-1', expect.any(String), expect.objectContaining({ provider: 'google-ads' }));
  });
});
