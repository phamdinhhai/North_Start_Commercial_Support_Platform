import { describe, expect, it, vi } from 'vitest';
import { TikTokAdsAcquisitionController } from './tiktok-ads-acquisition.controller';

describe('TikTokAdsAcquisitionController', () => {
  const admin = { workspaceId: 'ws-a', userId: 'admin-1', role: 'admin' as const, isDemo: false };
  const validBody = {
    connectionId: 'conn-tt-1',
    campaignIds: ['123'],
    reportDate: '2026-12-01',
    accountTimezone: 'Asia/Ho_Chi_Minh',
    queryShape: 'tiktok-basic-auction-campaign-local-day-v1',
  };

  it('authorizes active tiktok-ads-reporting connections and delegates to acquisition service', async () => {
    const auth = { resolve: () => admin };
    const sources = { connection: vi.fn(async () => ({ id: 'conn-tt-1', workspaceId: 'ws-a', provider: 'tiktok-ads', route: 'tiktok-ads-reporting', pageId: '456', status: 'active' })) };
    const acquisition = { acquire: vi.fn(async () => ({ observations: [{ id: 'obs-1' }], completeness: 'UNKNOWN' })) };
    const controller = new TikTokAdsAcquisitionController(auth, sources as never, acquisition as never);

    const result = await controller.acquire({}, validBody);
    expect(result).toEqual({ observations: [{ id: 'obs-1' }], completeness: 'UNKNOWN' });
    expect(acquisition.acquire).toHaveBeenCalledWith({
      actor: admin,
      workspaceId: 'ws-a',
      connectionId: 'conn-tt-1',
      advertiserScope: '456',
      campaignIds: ['123'],
      reportDate: '2026-12-01',
      accountTimezone: 'Asia/Ho_Chi_Minh',
      queryShape: 'tiktok-basic-auction-campaign-local-day-v1',
    });
  });

  it('rejects non-admin callers, caller-supplied credentials, invalid calendar/timezone/duplicate campaign inputs, and ineligible connections', async () => {
    const sources = { connection: vi.fn(async () => ({ id: 'conn-1', workspaceId: 'ws-a', provider: 'google-ads', route: 'google-ads-reporting', pageId: '456', status: 'active' })) };
    const acquisition = { acquire: vi.fn() };

    const viewerController = new TikTokAdsAcquisitionController(
      { resolve: () => ({ ...admin, role: 'viewer' as const }) }, sources as never, acquisition as never,
    );
    await expect(viewerController.acquire({}, validBody)).rejects.toMatchObject({ status: 403 });

    const adminController = new TikTokAdsAcquisitionController({ resolve: () => admin }, sources as never, acquisition as never);
    await expect(adminController.acquire({}, { ...validBody, credentialId: 'forged', credentialVersion: 1 })).rejects.toMatchObject({ status: 400 });
    await expect(adminController.acquire({}, { ...validBody, reportDate: '2026-02-30' })).rejects.toMatchObject({ status: 400 });
    await expect(adminController.acquire({}, { ...validBody, accountTimezone: 'Mars/Olympus' })).rejects.toMatchObject({ status: 400 });
    await expect(adminController.acquire({}, { ...validBody, campaignIds: ['123', '123'] })).rejects.toMatchObject({ status: 400 });
    await expect(adminController.acquire({}, { ...validBody, campaignIds: ['123', '456'] })).rejects.toMatchObject({ status: 400 });
    await expect(adminController.acquire({}, validBody)).rejects.toMatchObject({ status: 403 });
    expect(acquisition.acquire).not.toHaveBeenCalled();

    const unexpected = new TikTokAdsAcquisitionController(
      { resolve: () => admin },
      { connection: vi.fn(async () => ({ id: 'conn-tt-1', workspaceId: 'ws-a', provider: 'tiktok-ads', route: 'tiktok-ads-reporting', pageId: '456', status: 'active' })) } as never,
      { acquire: vi.fn(async () => { throw new Error('internal failure detail'); }) } as never,
    );
    await expect(unexpected.acquire({}, validBody)).rejects.toMatchObject({ status: 503, response: { code: 'ADS_ACQUISITION_UNAVAILABLE' } });
  });
});
