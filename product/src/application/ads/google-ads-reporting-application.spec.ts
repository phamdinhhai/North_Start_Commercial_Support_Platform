import { describe, expect, it, vi } from 'vitest';
import { GoogleAdsReportingApplicationService } from './google-ads-reporting-application';

describe('Google Ads reporting application bridge', () => {
  it('keeps the managed credential fence when persisting acquired campaign rows', async () => {
    const reader = { read: vi.fn(async () => ({
      native: { accountId: '1234567890', campaignId: '42' },
      facts: { currency: 'USD', timezone: 'Asia/Ho_Chi_Minh', periodStart: '2026-12-01', periodEnd: '2026-12-01',
        impressions: '7', clicks: '2', costMicros: '1200' },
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
    expect(reader.read).toHaveBeenCalledWith(expect.objectContaining({ accountId: '1234567890', target: { campaignId: 'fixture-42' } }),
      expect.any(Function), { periodStart: '2026-12-01', periodEnd: '2026-12-01', accountTimezone: 'Asia/Ho_Chi_Minh' });
    expect(store.recordDelivery).toHaveBeenCalledWith('observation-1', 'workspace-1', expect.any(String), expect.objectContaining({ provider: 'google-ads' }));
  });

  it.each([
    ['wrong native customer', { accountId: '9999999999', campaignId: '42' }, {}],
    ['wrong native campaign', { accountId: '1234567890', campaignId: '43' }, {}],
    ['wrong dated boundary', { accountId: '1234567890', campaignId: '42' }, { periodEnd: '2026-12-02' }],
    ['wrong provider timezone', { accountId: '1234567890', campaignId: '42' }, { timezone: 'UTC' }],
  ])('does not persist %s', async (_reason, native, change) => {
    const reader = { read: vi.fn(async () => ({
      native, credentialFence: { credentialId: 'credential-1', version: 4 },
      facts: { currency: 'USD', timezone: 'Asia/Ho_Chi_Minh', periodStart: '2026-12-01', periodEnd: '2026-12-01', ...change },
    })) };
    const store = { record: vi.fn(), recordWithDelivery: vi.fn() };
    await expect(new GoogleAdsReportingApplicationService(reader as never, store as never).acquire({
      actor: { workspaceId: 'workspace-1', userId: 'admin-1', role: 'admin', isDemo: false },
      workspaceId: 'workspace-1', connectionId: 'connection-1', advertiserScope: '1234567890', campaignIds: ['42'],
      periodStart: '2026-12-01', periodEnd: '2026-12-01', accountTimezone: 'Asia/Ho_Chi_Minh', queryShape: 'campaign.metrics',
    })).rejects.toThrow('PROVIDER_RESPONSE_INVALID');
    expect(store.record).not.toHaveBeenCalled();
    expect(store.recordWithDelivery).not.toHaveBeenCalled();
  });

  it('rejects multi-campaign requests before reading or persisting to prevent partial writes', async () => {
    const reader = { read: vi.fn() };
    const store = { record: vi.fn(), recordDelivery: vi.fn(), recordWithDelivery: vi.fn() };
    await expect(new GoogleAdsReportingApplicationService(reader as never, store as never).acquire({
      actor: { workspaceId: 'workspace-1', userId: 'admin-1', role: 'admin', isDemo: false },
      workspaceId: 'workspace-1', connectionId: 'connection-1', advertiserScope: '1234567890', campaignIds: ['42', '43'],
      periodStart: '2026-12-01', periodEnd: '2026-12-01', accountTimezone: 'Asia/Ho_Chi_Minh', queryShape: 'campaign.metrics',
    })).rejects.toThrow('INPUT_INVALID');
    expect(reader.read).not.toHaveBeenCalled();
    expect(store.record).not.toHaveBeenCalled();
    expect(store.recordWithDelivery).not.toHaveBeenCalled();
  });
});
