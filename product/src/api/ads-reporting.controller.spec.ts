import { describe, expect, it, vi } from 'vitest';
import { AdsReportingController } from './ads-reporting.controller';

describe('AdsReportingController', () => {
  const auth = { resolve: () => ({ workspaceId: 'ws-a', userId: 'viewer', role: 'viewer' as const, isDemo: false }) };
  const store = { listPage: vi.fn(async () => ({ items: [{ id: 'obs-1', workspaceId: 'ws-a' }], nextCursor: null })) };
  it('reads only the authenticated workspace with explicit unknown commercial fields', async () => {
    const result = await new AdsReportingController(auth, store as never).list({}, { provider: 'google-ads', periodStart: '2026-12-01' });
    expect(store.listPage).toHaveBeenCalledWith('ws-a', { provider: 'google-ads', periodStart: '2026-12-01', limit: 100 });
    expect(result).toMatchObject({ items: [{ id: 'obs-1' }], attribution: 'UNKNOWN', revenue: 'UNKNOWN' });
  });
  it('validates and passes the page boundary without altering the workspace scope', async () => {
    const controller = new AdsReportingController(auth, store as never);
    const after = 'e2abe3bc-72ac-4ef2-9900-e9ff074be123';
    await controller.list({}, { limit: '40', after });
    expect(store.listPage).toHaveBeenLastCalledWith('ws-a', { limit: 40, after });
    await expect(controller.list({}, { limit: '101' })).rejects.toMatchObject({ status: 400 });
    await expect(controller.list({}, { after: 'bad' })).rejects.toMatchObject({ status: 400 });
  });
  it('passes account and campaign scope before pagination', async () => {
    await new AdsReportingController(auth, store as never).list({}, {
      advertiserScope: 'act_1001', campaignSearch: 'IELTS', limit: '25',
    });
    expect(store.listPage).toHaveBeenLastCalledWith('ws-a', {
      advertiserScope: 'act_1001', campaignSearch: 'IELTS', limit: 25,
    });
  });
  it('rejects invalid provider, non-calendar dates, and reversed date filters at the API boundary', async () => {
    await expect(new AdsReportingController(auth, store as never).list({}, { provider: 'facebook-ads' })).rejects.toMatchObject({ status: 400 });
    await expect(new AdsReportingController(auth, store as never).list({}, { periodEnd: 'bad' })).rejects.toMatchObject({ status: 400 });
    await expect(new AdsReportingController(auth, store as never).list({}, { periodStart: '2026-02-30' })).rejects.toMatchObject({ status: 400 });
    await expect(new AdsReportingController(auth, store as never).list({}, { periodStart: '2026-12-06', periodEnd: '2026-12-05' })).rejects.toMatchObject({ status: 400 });
  });
});
