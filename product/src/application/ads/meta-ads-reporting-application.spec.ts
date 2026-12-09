import { describe, expect, it, vi } from 'vitest';
import { MetaAdsReportingApplicationService } from './meta-ads-reporting-application';

describe('Meta Ads reporting application bridge', () => {
  const actor = { workspaceId: 'workspace-1', userId: 'admin-1', role: 'admin' as const, isDemo: false };

  it('keeps the managed credential fence, campaign identity, and exact decimal units when persisting Meta rows', async () => {
    const reader = {
      read: vi.fn(async () => ({
        native: { accountId: 'act_12345', campaignId: 'fixture-42' },
        facts: {
          campaignName: 'Meta Studio Q4',
          dateStart: '2026-12-01',
          dateStop: '2026-12-01',
          currency: 'USD',
          impressions: 120,
          spend: '34.50',
          completeness: 'UNKNOWN',
        },
        credentialFence: { credentialId: 'meta-cred-1', version: 4 },
      })),
    };
    const store = {
      recordWithDelivery: vi.fn(async (input) => ({ ...input, id: 'meta-obs-1', observedAt: new Date(0).toISOString() })),
      record: vi.fn(),
      recordDelivery: vi.fn(),
      revise: vi.fn(),
      list: vi.fn(),
    };

    const result = await new MetaAdsReportingApplicationService(reader as never, store as never).acquire({
      actor,
      workspaceId: 'workspace-1',
      connectionId: 'conn-meta-1',
      advertiserScope: 'act_12345',
      campaignId: 'fixture-42',
      periodStart: '2026-12-01',
      periodEnd: '2026-12-01',
      accountTimezone: 'Asia/Ho_Chi_Minh',
      currency: 'USD',
    });

    expect(reader.read).toHaveBeenCalledWith(
      {
        workspaceId: 'workspace-1',
        connectionId: 'conn-meta-1',
        accountId: 'act_12345',
        pageId: 'act_12345',
        providerSurface: 'meta-ads',
        target: { campaignId: 'fixture-42' },
      },
      expect.any(Function),
      {
        periodStart: '2026-12-01',
        periodEnd: '2026-12-01',
        accountTimezone: 'Asia/Ho_Chi_Minh',
        currency: 'USD',
      },
    );
    expect(result).toMatchObject({
      provider: 'meta-ads',
      credentialVersion: 4,
      nativeResourceId: 'act_12345/campaigns/42',
      advertiserScope: 'act_12345',
      currency: 'USD',
      units: 'currency-major-decimal',
      queryShape: 'meta-insights.campaign.v1',
      dimensions: {
        accountId: 'act_12345',
        campaignId: '42',
        campaignName: 'Meta Studio Q4',
        dateStart: '2026-12-01',
        dateStop: '2026-12-01',
      },
      metrics: { impressions: '120', spend: '34.50' },
      completeness: 'unknown',
    });
    expect(store.recordWithDelivery).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: 'meta-ads',
        contextDigest: expect.objectContaining({
          timezoneSource: 'caller-supplied',
          currencySource: 'provider-reported',
          credentialId: 'meta-cred-1',
          credentialVersion: 4,
        }),
      }),
      expect.stringMatching(/^meta-ads:conn-meta-1:act_12345:42:2026-12-01:2026-12-01:[a-f0-9]{64}$/u),
      { provider: 'meta-ads', queryShape: 'meta-insights.campaign.v1' },
    );
  });

  it('refuses responses without a managed credential fence or with mismatched provider currency', async () => {
    const store = { recordWithDelivery: vi.fn(), record: vi.fn(), recordDelivery: vi.fn(), revise: vi.fn(), list: vi.fn() };
    const noFenceReader = {
      read: vi.fn(async () => ({
        native: { accountId: 'act_12345', campaignId: 'fixture-42' },
        facts: { currency: 'USD', impressions: 10, spend: '1.00' },
      })),
    };
    await expect(new MetaAdsReportingApplicationService(noFenceReader as never, store as never).acquire({
      actor, workspaceId: 'workspace-1', connectionId: 'conn-meta-1', advertiserScope: 'act_12345',
      campaignId: 'fixture-42', periodStart: '2026-12-01', periodEnd: '2026-12-01', accountTimezone: 'UTC', currency: 'USD',
    })).rejects.toThrow('CREDENTIAL_FENCE_REQUIRED');

    const wrongCurrencyReader = {
      read: vi.fn(async () => ({
        native: { accountId: 'act_12345', campaignId: 'fixture-42' },
        facts: { currency: 'VND', impressions: 10, spend: '1.00' },
        credentialFence: { credentialId: 'meta-cred-1', version: 1 },
      })),
    };
    await expect(new MetaAdsReportingApplicationService(wrongCurrencyReader as never, store as never).acquire({
      actor, workspaceId: 'workspace-1', connectionId: 'conn-meta-1', advertiserScope: 'act_12345',
      campaignId: 'fixture-42', periodStart: '2026-12-01', periodEnd: '2026-12-01', accountTimezone: 'UTC', currency: 'USD',
    })).rejects.toThrow('PROVIDER_RESPONSE_INVALID');
    expect(store.recordWithDelivery).not.toHaveBeenCalled();
  });

  it('calls revise on fallback store when metrics change for an existing observation', async () => {
    const reader = {
      read: vi.fn(async () => ({
        native: { accountId: 'act_12345', campaignId: 'fixture-42' },
        facts: { currency: 'USD', impressions: 150, spend: '41.00' },
        credentialFence: { credentialId: 'meta-cred-1', version: 4 },
      })),
    };
    const store = {
      record: vi.fn(async (input) => ({ ...input, id: 'meta-obs-1', metrics: { impressions: '120', spend: '34.50' }, observedAt: new Date(0).toISOString() })),
      recordDelivery: vi.fn(async () => ({ duplicate: false })),
      revise: vi.fn(async () => ({ revision: 1, conflict: false })),
      list: vi.fn(),
    };
    await new MetaAdsReportingApplicationService(reader as never, store as never).acquire({
      actor, workspaceId: 'workspace-1', connectionId: 'conn-meta-1', advertiserScope: 'act_12345',
      campaignId: 'fixture-42', periodStart: '2026-12-01', periodEnd: '2026-12-01', accountTimezone: 'UTC', currency: 'USD',
    });
    expect(store.revise).toHaveBeenCalledWith('meta-obs-1', { impressions: '150', spend: '41.00' }, expect.objectContaining({ provider: 'meta-ads' }));
  });

  it('scopes Meta delivery IDs by connectionId and accountTimezone so distinct connections/contexts do not collide', async () => {
    const reader = {
      read: vi.fn(async () => ({
        native: { accountId: 'act_12345', campaignId: 'fixture-42' },
        facts: { currency: 'USD', impressions: 120, spend: '34.50' },
        credentialFence: { credentialId: 'meta-cred-1', version: 4 },
      })),
    };
    const deliveryIds: string[] = [];
    const store = {
      recordWithDelivery: vi.fn(async (input, deliveryId: string) => {
        deliveryIds.push(deliveryId);
        return { ...input, id: 'meta-obs-1', observedAt: new Date(0).toISOString() };
      }),
      record: vi.fn(),
      recordDelivery: vi.fn(),
      revise: vi.fn(),
      list: vi.fn(),
    };
    const svc = new MetaAdsReportingApplicationService(reader as never, store as never);
    const base = {
      actor,
      workspaceId: 'workspace-1',
      connectionId: 'conn-meta-1',
      advertiserScope: 'act_12345',
      campaignId: 'fixture-42',
      periodStart: '2026-12-01',
      periodEnd: '2026-12-01',
      accountTimezone: 'Asia/Ho_Chi_Minh',
      currency: 'USD',
    };
    await svc.acquire(base);
    await svc.acquire({ ...base, connectionId: 'conn-meta-2' });
    await svc.acquire({ ...base, accountTimezone: 'UTC' });
    expect(new Set(deliveryIds).size).toBe(3);
  });
});
