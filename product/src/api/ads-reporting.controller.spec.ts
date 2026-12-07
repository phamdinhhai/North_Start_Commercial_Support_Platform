import { describe, expect, it, vi } from 'vitest';
import { AdsReportingController } from './ads-reporting.controller';

describe('AdsReportingController', () => {
  const auth = { resolve: () => ({ workspaceId: 'ws-a', userId: 'viewer', role: 'viewer' as const, isDemo: false }) };
  const store = { list: vi.fn(async () => [{ id: 'obs-1', workspaceId: 'ws-a' }]) };
  it('reads only the authenticated workspace with explicit unknown commercial fields', async () => {
    const result = await new AdsReportingController(auth, store as never).list({}, { provider: 'google-ads', periodStart: '2026-12-01' });
    expect(store.list).toHaveBeenCalledWith('ws-a', { provider: 'google-ads', periodStart: '2026-12-01' });
    expect(result).toMatchObject({ items: [{ id: 'obs-1' }], attribution: 'UNKNOWN', revenue: 'UNKNOWN' });
  });
  it('rejects invalid provider, non-calendar dates, and reversed date filters at the API boundary', async () => {
    await expect(new AdsReportingController(auth, store as never).list({}, { provider: 'facebook-ads' })).rejects.toMatchObject({ status: 400 });
    await expect(new AdsReportingController(auth, store as never).list({}, { periodEnd: 'bad' })).rejects.toMatchObject({ status: 400 });
    await expect(new AdsReportingController(auth, store as never).list({}, { periodStart: '2026-02-30' })).rejects.toMatchObject({ status: 400 });
    await expect(new AdsReportingController(auth, store as never).list({}, { periodStart: '2026-12-06', periodEnd: '2026-12-05' })).rejects.toMatchObject({ status: 400 });
  });
});
