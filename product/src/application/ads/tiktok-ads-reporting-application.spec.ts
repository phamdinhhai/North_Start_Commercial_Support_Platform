import { describe, expect, it, vi } from 'vitest';
import { TikTokAdsReportingApplicationService } from './tiktok-ads-reporting-application';

const admin = { workspaceId: 'ws', userId: 'admin-1', role: 'admin' as const, isDemo: false };
const baseInput = {
  actor: admin,
  workspaceId: 'ws',
  connectionId: 'conn-1',
  advertiserScope: '456',
  campaignIds: ['123'],
  reportDate: '2026-12-01',
  accountTimezone: 'Asia/Ho_Chi_Minh',
  queryShape: 'tiktok-basic-auction-campaign-local-day-v1',
};

describe('TikTok Ads reporting acquisition', () => {
  it('acquires authorized TikTok campaign rows through the verified credential fence and atomic store', async () => {
    const reader = {
      read: vi.fn(async () => ({
        native: { accountId: '456', campaignId: '123' },
        facts: {
          reportDate: '2026-12-01',
          impressions: '42',
          clicks: '4',
          spend: '19.75',
          currency: 'USD',
          timezone: 'Asia/Ho_Chi_Minh',
          completeness: 'UNKNOWN',
        },
        credentialFence: { credentialId: 'cred-1', version: 3 },
      })),
    };
    const store = {
      recordWithDelivery: vi.fn(async (input) => ({ ...input, id: 'obs-1', observedAt: '2026-12-01T00:00:00Z' })),
      record: vi.fn(),
      recordDelivery: vi.fn(),
      revise: vi.fn(),
      list: vi.fn(),
    };
    const service = new TikTokAdsReportingApplicationService(reader as never, store as never);

    const result = await service.acquire(baseInput);
    expect(reader.read).toHaveBeenCalledWith(expect.objectContaining({
      workspaceId: 'ws',
      connectionId: 'conn-1',
      accountId: '456',
      pageId: '456',
      providerSurface: 'tiktok-marketing',
      target: { campaignId: 'fixture-123', reportDate: '2026-12-01' },
    }), expect.any(Function));
    expect(result).toMatchObject({
      completeness: 'UNKNOWN',
      observations: [{
        provider: 'tiktok-ads',
        credentialVersion: 3,
        currency: 'USD',
        units: 'currency-major-decimal',
        nativeResourceId: 'advertisers/456/campaigns/123',
        metrics: { impressions: '42', clicks: '4', spend: '19.75' },
        completeness: 'unknown',
      }],
    });
    expect(store.recordWithDelivery).toHaveBeenCalledWith(
      expect.objectContaining({ provider: 'tiktok-ads', credentialVersion: 3, currency: 'USD' }),
      expect.stringContaining('tiktok-ads:conn-1:456:123:2026-12-01:'),
      { provider: 'tiktok-ads', queryShape: baseInput.queryShape },
    );
    expect(store.record).not.toHaveBeenCalled();
    expect(store.recordDelivery).not.toHaveBeenCalled();
    expect(store.revise).not.toHaveBeenCalled();
  });

  it('rejects non-atomic stores without calling multi-step fallback mutations', async () => {
    const reader = { read: vi.fn() };
    const nonAtomicStore = {
      record: vi.fn(),
      recordDelivery: vi.fn(),
      revise: vi.fn(),
      list: vi.fn(),
    };
    await expect(new TikTokAdsReportingApplicationService(reader as never, nonAtomicStore as never).acquire(baseInput))
      .rejects.toThrow('ATOMIC_REPORTING_STORE_REQUIRED');
    expect(reader.read).not.toHaveBeenCalled();
    expect(nonAtomicStore.record).not.toHaveBeenCalled();
    expect(nonAtomicStore.revise).not.toHaveBeenCalled();
  });

  it('fails closed on missing credential fence, scope mismatch, invalid metrics, or timezone drift', async () => {
    const store = { recordWithDelivery: vi.fn() };

    const missingFence = {
      read: vi.fn(async () => ({
        native: { accountId: '456', campaignId: '123' },
        facts: { reportDate: '2026-12-01', impressions: '42', clicks: '4', spend: '19.75', currency: 'USD', timezone: 'Asia/Ho_Chi_Minh' },
      })),
    };
    await expect(new TikTokAdsReportingApplicationService(missingFence as never, store as never).acquire(baseInput))
      .rejects.toThrow('CREDENTIAL_FENCE_REQUIRED');

    const foreignAccount = {
      read: vi.fn(async () => ({
        native: { accountId: '999', campaignId: '123' },
        facts: { reportDate: '2026-12-01', impressions: '42', clicks: '4', spend: '19.75', currency: 'USD', timezone: 'Asia/Ho_Chi_Minh' },
        credentialFence: { credentialId: 'cred-1', version: 3 },
      })),
    };
    await expect(new TikTokAdsReportingApplicationService(foreignAccount as never, store as never).acquire(baseInput))
      .rejects.toThrow('PROVIDER_SCOPE_MISMATCH');

    const invalidMetric = {
      read: vi.fn(async () => ({
        native: { accountId: '456', campaignId: '123' },
        facts: { reportDate: '2026-12-01', impressions: '42', clicks: '4', spend: '-1.00', currency: 'USD', timezone: 'Asia/Ho_Chi_Minh' },
        credentialFence: { credentialId: 'cred-1', version: 3 },
      })),
    };
    await expect(new TikTokAdsReportingApplicationService(invalidMetric as never, store as never).acquire(baseInput))
      .rejects.toThrow('PROVIDER_RESPONSE_INVALID');

    const driftedTimezone = {
      read: vi.fn(async () => ({
        native: { accountId: '456', campaignId: '123' },
        facts: { reportDate: '2026-12-01', impressions: '42', clicks: '4', spend: '19.75', currency: 'USD', timezone: 'UTC' },
        credentialFence: { credentialId: 'cred-1', version: 3 },
      })),
    };
    await expect(new TikTokAdsReportingApplicationService(driftedTimezone as never, store as never).acquire(baseInput))
      .rejects.toThrow('PROVIDER_REPORT_CONTEXT_MISMATCH');
    expect(store.recordWithDelivery).not.toHaveBeenCalled();
  });

  it('rejects invalid input before invoking the provider reader', async () => {
    const reader = { read: vi.fn() };
    const store = { recordWithDelivery: vi.fn() };
    const service = new TikTokAdsReportingApplicationService(reader as never, store as never);

    await expect(service.acquire({ ...baseInput, reportDate: '2026-02-30' })).rejects.toThrow('INPUT_INVALID');
    await expect(service.acquire({ ...baseInput, accountTimezone: 'Not/A_Zone' })).rejects.toThrow('INPUT_INVALID');
    await expect(service.acquire({ ...baseInput, campaignIds: ['123', '123'] })).rejects.toThrow('INPUT_INVALID');
    await expect(service.acquire({ ...baseInput, campaignIds: ['123', '456'] })).rejects.toThrow('INPUT_INVALID');
    await expect(service.acquire({ ...baseInput, workspaceId: 'other-ws' })).rejects.toThrow('INPUT_INVALID');
    expect(reader.read).not.toHaveBeenCalled();
  });
});
