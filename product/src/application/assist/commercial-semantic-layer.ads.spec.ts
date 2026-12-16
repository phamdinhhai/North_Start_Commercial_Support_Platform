import { describe, expect, it } from 'vitest';
import { CommercialSemanticLayerService } from './commercial-semantic-layer.service';

const actor = { workspaceId: 'ws-ads', userId: 'u-1', role: 'admin' as const, isDemo: false };
function row(i: number) {
  return { id: `row-${i}`, workspaceId: 'ws-ads', connectionId: 'c', provider: i % 2 ? 'meta-ads' as const : 'tiktok-ads' as const,
    credentialVersion: 1, nativeResourceId: `campaign-${i}`, advertiserScope: `account-${i % 3}`, periodStart: '2026-12-16', periodEnd: '2026-12-16',
    accountTimezone: i % 2 ? 'Asia/Ho_Chi_Minh' : 'Asia/Bangkok', currency: i % 2 ? 'VND' : 'USD', units: 'native', queryShape: 'campaign.daily', dimensions: {}, metrics: {}, contextDigest: {}, completeness: 'unknown' as const, observedAt: '2026-12-16T00:00:00.000Z', latestMetrics: { impressions: i, clicks: i / 2, spend: i }, revision: 0, freshness: 'unknown' as const };
}
describe('CommercialSemanticLayerService Ads query', () => {
  it('reads every authorized page and keeps currencies separate', async () => {
    const rows = Array.from({ length: 2039 }, (_, i) => row(i));
    const adsReporting = { listPage: async (_workspace: string, opts: { limit: number; after?: string }) => {
      const start = opts.after ? Number(opts.after.replace('row-', '')) + 1 : 0;
      const items = rows.slice(start, start + opts.limit);
      return { items, nextCursor: start + items.length < rows.length ? items[items.length - 1].id : null };
    } };
    const service = new CommercialSemanticLayerService({
      pilotStore: { leads: async () => ({ items: [] }), load: async () => undefined },
      leadAccessPolicy: {} as never,
      adsReporting,
      clock: () => new Date('2026-12-16T12:00:00.000Z'),
    });
    const result = await service.query(actor, 'ads_performance_summary', { from: '2026-12-16', to: '2026-12-16' });
    expect(result.data.rowCount).toBe(2039);
    expect(result.data.currencies).toHaveLength(2);
    expect(result.data.currencies).toEqual(expect.arrayContaining([
      expect.objectContaining({ provider: 'meta-ads', spend: 1019 ** 2, rows: 1019 }),
      expect.objectContaining({ provider: 'tiktok-ads', spend: 1019 * 1020, rows: 1020 }),
    ]));
    expect(result.provenance.sourceServices).toEqual(['AdsReportingStore']);
    expect(result.summary).toContain('2039');
  });

  it('keeps missing metrics UNKNOWN instead of turning them into zero', async () => {
    const service = new CommercialSemanticLayerService({
      pilotStore: { leads: async () => ({ items: [] }), load: async () => undefined },
      leadAccessPolicy: {} as never,
      adsReporting: { listPage: async () => ({ items: [{ ...row(1), latestMetrics: { impressions: 1 } }], nextCursor: null }) },
      clock: () => new Date('2026-12-16T12:00:00.000Z'),
    });
    const result = await service.query(actor, 'ads_performance_summary', { from: '2026-12-16', to: '2026-12-16' });
    const data = result.data as { currencies: Array<{ spend: unknown; impressions: unknown; clicks: unknown }> };
    expect(data.currencies[0].spend).toBe('UNKNOWN');
    expect(data.currencies[0].impressions).toBe(1);
    expect(data.currencies[0].clicks).toBe('UNKNOWN');
  });
});
