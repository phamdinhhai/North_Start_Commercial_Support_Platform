import { describe, expect, it, vi } from 'vitest';
import { IntegrationError } from '../ports/integration';
import { GoogleAdsAcquisitionController } from './google-ads-acquisition.controller';

describe('GoogleAdsAcquisitionController', () => {
  const admin = { workspaceId: 'ws-a', userId: 'admin-1', role: 'admin' as const, isDemo: false };
  const validBody = {
    connectionId: 'conn-gads-1',
    campaignIds: ['42'],
    periodStart: '2026-12-01',
    periodEnd: '2026-12-05',
    accountTimezone: 'Asia/Ho_Chi_Minh',
    queryShape: 'campaign.metrics.v1',
  };

  it('authorizes admin on active google-ads-reporting connection and acquires a single campaign', async () => {
    const sources = {
      connection: vi.fn(async () => ({
        id: 'conn-gads-1', workspaceId: 'ws-a', provider: 'google-ads', route: 'google-ads-reporting', pageId: '1234567890', status: 'active',
      })),
    };
    const acquisition = { acquire: vi.fn(async () => ({ observations: [{ id: 'obs-1' }], completeness: 'UNKNOWN' })) };
    const controller = new GoogleAdsAcquisitionController({ resolve: () => admin } as never, sources as never, acquisition as never);

    await expect(controller.acquire({}, validBody)).resolves.toEqual({ observations: [{ id: 'obs-1' }], completeness: 'UNKNOWN' });
    expect(acquisition.acquire).toHaveBeenCalledWith({
      actor: admin, workspaceId: 'ws-a', connectionId: 'conn-gads-1', advertiserScope: '1234567890',
      campaignIds: ['42'], periodStart: '2026-12-01', periodEnd: '2026-12-05',
      accountTimezone: 'Asia/Ho_Chi_Minh', queryShape: 'campaign.metrics.v1',
    });
  });

  it('rejects invalid calendar dates, reversed date ranges, invalid IANA timezones, and >1 campaignId', async () => {
    const sources = { connection: vi.fn() };
    const acquisition = { acquire: vi.fn() };
    const controller = new GoogleAdsAcquisitionController({ resolve: () => admin } as never, sources as never, acquisition as never);

    for (const invalid of [
      { ...validBody, periodStart: '2026-02-30' },
      { ...validBody, periodEnd: '2026-02-30' },
      { ...validBody, periodStart: '2026-12-06', periodEnd: '2026-12-05' },
      { ...validBody, accountTimezone: 'Mars/Olympus' },
      { ...validBody, campaignIds: ['42', '43'] },
      { ...validBody, campaignIds: ['0'] },
    ]) {
      await expect(controller.acquire({}, invalid)).rejects.toMatchObject({ status: 400, response: { code: 'INPUT_INVALID' } });
    }
    expect(sources.connection).not.toHaveBeenCalled();
    expect(acquisition.acquire).not.toHaveBeenCalled();
  });

  it('maps IntegrationError explicitly and returns opaque 503 for unexpected errors', async () => {
    const sources = {
      connection: vi.fn(async () => ({
        id: 'conn-gads-1', workspaceId: 'ws-a', provider: 'google-ads', route: 'google-ads-reporting', pageId: '1234567890', status: 'active',
      })),
    };
    const rateLimited = new GoogleAdsAcquisitionController(
      { resolve: () => admin } as never,
      sources as never,
      { acquire: vi.fn(async () => { throw new IntegrationError('LOCAL_RATE_LIMIT', 429); }) } as never,
    );
    await expect(rateLimited.acquire({}, validBody)).rejects.toMatchObject({ status: 429, response: { code: 'LOCAL_RATE_LIMIT' } });

    const unexpected = new GoogleAdsAcquisitionController(
      { resolve: () => admin } as never,
      sources as never,
      { acquire: vi.fn(async () => { throw new Error('sensitive internal stack detail'); }) } as never,
    );
    await expect(unexpected.acquire({}, validBody)).rejects.toMatchObject({
      status: 503,
      response: { code: 'ADS_ACQUISITION_UNAVAILABLE' },
    });
  });
});
