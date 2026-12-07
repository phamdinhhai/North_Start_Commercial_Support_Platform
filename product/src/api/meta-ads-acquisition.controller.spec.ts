import { describe, expect, it, vi } from 'vitest';
import { IntegrationError } from '../ports/integration';
import { MetaAdsAcquisitionController } from './meta-ads-acquisition.controller';

describe('MetaAdsAcquisitionController', () => {
  const admin = { workspaceId: 'ws-a', userId: 'admin-1', role: 'admin' as const, isDemo: false };
  const validBody = {
    connectionId: 'conn-meta-1',
    campaignId: 'fixture-42',
    periodStart: '2026-12-01',
    periodEnd: '2026-12-05',
    accountTimezone: 'Asia/Ho_Chi_Minh',
    currency: 'USD',
  };

  it('authorizes admin on active meta-ads-reporting connection and acquires observation', async () => {
    const auth = { resolve: () => admin };
    const sources = {
      connection: vi.fn(async () => ({
        id: 'conn-meta-1', workspaceId: 'ws-a', provider: 'meta-ads', route: 'meta-ads-reporting', pageId: 'act_12345', status: 'active',
      })),
    };
    const acquisition = { acquire: vi.fn(async () => ({ id: 'obs-meta-1', provider: 'meta-ads' })) };
    const controller = new MetaAdsAcquisitionController(auth as never, sources as never, acquisition as never);

    await expect(controller.acquire({}, validBody)).resolves.toEqual({ id: 'obs-meta-1', provider: 'meta-ads' });
    expect(acquisition.acquire).toHaveBeenCalledWith({
      actor: admin, workspaceId: 'ws-a', connectionId: 'conn-meta-1', advertiserScope: 'act_12345',
      campaignId: 'fixture-42', periodStart: '2026-12-01', periodEnd: '2026-12-05',
      accountTimezone: 'Asia/Ho_Chi_Minh', currency: 'USD',
    });
  });

  it('rejects non-admin roles, invalid calendar dates/timezones, and non-meta-ads or meta-page connections', async () => {
    const sources = {
      connection: vi.fn(async () => ({
        id: 'conn-page', workspaceId: 'ws-a', provider: 'meta-page', route: 'meta-page-synthetic', pageId: '789', status: 'active',
      })),
    };
    const acquisition = { acquire: vi.fn() };

    const viewerController = new MetaAdsAcquisitionController(
      { resolve: () => ({ workspaceId: 'ws-a', userId: 'v1', role: 'viewer', isDemo: false }) } as never,
      sources as never,
      acquisition as never,
    );
    await expect(viewerController.acquire({}, validBody)).rejects.toMatchObject({ status: 403 });

    const adminController = new MetaAdsAcquisitionController({ resolve: () => admin } as never, sources as never, acquisition as never);
    for (const invalid of [
      { ...validBody, periodStart: '2026-12-06', periodEnd: '2026-12-05' },
      { ...validBody, periodStart: '2026-02-30' },
      { ...validBody, accountTimezone: 'UTC\nInjected' },
      { ...validBody, accountTimezone: 'Mars/Olympus' },
      { ...validBody, campaignId: '42' },
    ]) {
      await expect(adminController.acquire({}, invalid)).rejects.toMatchObject({ status: 400 });
    }
    // Meta Page / Messaging / Lead Ads connection must never be accepted for Meta Ads Insights reporting.
    await expect(adminController.acquire({}, validBody)).rejects.toMatchObject({ status: 403, response: { code: 'CONNECTION_NOT_ELIGIBLE' } });
    expect(acquisition.acquire).not.toHaveBeenCalled();
  });

  it('preserves IntegrationError HTTP status codes and returns opaque 503 for unexpected errors', async () => {
    const controller = new MetaAdsAcquisitionController(
      { resolve: () => admin } as never,
      { connection: vi.fn(async () => ({ id: 'conn-meta-1', workspaceId: 'ws-a', provider: 'meta-ads', route: 'meta-ads-reporting', pageId: 'act_12345', status: 'active' })) } as never,
      { acquire: vi.fn(async () => { throw new IntegrationError('CREDENTIAL_SCOPE_MISMATCH', 403); }) } as never,
    );
    await expect(controller.acquire({}, validBody)).rejects.toMatchObject({ status: 403, response: { code: 'CREDENTIAL_SCOPE_MISMATCH' } });

    const unexpected = new MetaAdsAcquisitionController(
      { resolve: () => admin } as never,
      { connection: vi.fn(async () => ({ id: 'conn-meta-1', workspaceId: 'ws-a', provider: 'meta-ads', route: 'meta-ads-reporting', pageId: 'act_12345', status: 'active' })) } as never,
      { acquire: vi.fn(async () => { throw new Error('internal database detail'); }) } as never,
    );
    await expect(unexpected.acquire({}, validBody)).rejects.toMatchObject({ status: 503, response: { code: 'ADS_ACQUISITION_UNAVAILABLE' } });
  });
});
