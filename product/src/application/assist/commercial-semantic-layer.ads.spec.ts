import { describe, expect, it, vi } from 'vitest';
import { CommercialSemanticLayerService } from './commercial-semantic-layer.service';
import { AdsReportingController } from '../../api/ads-reporting.controller';
import type { AdsReportingPageStore } from '../../ports/ads-reporting';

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

  it('returns an empty, uncited result when the authorized Ads scope has no rows', async () => {
    const service = new CommercialSemanticLayerService({
      pilotStore: { leads: async () => ({ items: [] }), load: async () => undefined },
      leadAccessPolicy: {} as never,
      adsReporting: { listPage: async () => ({ items: [], nextCursor: null }) },
      clock: () => new Date('2026-12-16T12:00:00.000Z'),
    });
    const result = await service.query(actor, 'ads_performance_summary', {
      from: '2026-12-16',
      to: '2026-12-16',
      provider: 'meta-ads',
      advertiserScope: 'account-empty',
    });
    expect(result.data.rowCount).toBe(0);
    expect(result.data.currencies).toEqual([]);
    expect(result.data.completeness).toBe('UNKNOWN');
    expect(result.citations).toEqual([]);
    expect(result.currency).toBe('UNKNOWN');
  });

  it('rejects a reporting store response containing another workspace before it reaches Copilot', async () => {
    const service = new CommercialSemanticLayerService({
      pilotStore: { leads: async () => ({ items: [] }), load: async () => undefined },
      leadAccessPolicy: {} as never,
      adsReporting: { listPage: async () => ({ items: [{ ...row(1), workspaceId: 'ws-foreign' }], nextCursor: null }) },
      clock: () => new Date('2026-12-16T12:00:00.000Z'),
    });
    await expect(service.query(actor, 'ads_performance_summary', {
      from: '2026-12-16',
      to: '2026-12-16',
    })).rejects.toThrow('INVALID_REPORTING_SCOPE');
  });

  it('reconciles report and semantic results for matching scoped rows and denies demo access', async () => {
    const observations = [
      row(1), row(7), row(3), row(4), row(5),
      { ...row(13), periodStart: '2026-12-15', periodEnd: '2026-12-15' },
      { ...row(19), workspaceId: 'ws-foreign' },
    ].map(observation => ({
      ...observation,
      dimensions: { campaignName: observation.advertiserScope === 'account-1' ? 'Launch campaign' : 'Renewal campaign' },
    }));
    const store: AdsReportingPageStore = {
      listPage: async (workspace, filters) => ({
        items: observations.filter(r =>
          r.workspaceId === workspace &&
          r.provider === filters.provider &&
          r.advertiserScope === filters.advertiserScope &&
          r.periodStart === filters.periodStart &&
          r.periodEnd === filters.periodEnd &&
          r.dimensions.campaignName.includes(filters.campaignSearch ?? ''),
        ),
        nextCursor: null,
      }),
    };
    const service = new CommercialSemanticLayerService({
      pilotStore: { leads: async () => ({ items: [] }), load: async () => undefined },
      leadAccessPolicy: {} as never,
      adsReporting: store,
      clock: () => new Date('2026-12-16T12:00:00.000Z'),
    });
    const scope = { provider: 'meta-ads', advertiserScope: 'account-1', campaignSearch: 'Launch' };
    const date = '2026-12-16';
    const semanticScope = { ...scope, from: date, to: date };
    const reportingScope = { ...scope, periodStart: date, periodEnd: date, summary: 'full' };
    const report = await new AdsReportingController({ resolve: () => actor }, store).list({}, reportingScope);
    const semantic = await service.query(actor, 'ads_performance_summary', semanticScope);
    expect(report.items.map(r => r.id)).toEqual(['row-1', 'row-7']);
    expect(report.summary?.buckets).toEqual([
      expect.objectContaining({ currency: 'VND', spend: 8, impressions: 8, clicks: 4, rows: 2 }),
    ]);
    expect(semantic.data).toMatchObject({ rowCount: 2, currencies: report.summary?.buckets });
    const demo = { ...actor, isDemo: true };
    await expect(new AdsReportingController({ resolve: () => demo }, store).list({}, reportingScope))
      .rejects.toMatchObject({ status: 403 });
    await expect(service.query(demo, 'ads_performance_summary', semanticScope))
      .rejects.toMatchObject({ status: 403 });
  });
  it('matches unbounded and one-sided Ads screen periods and rejects invalid filters', async () => {
    const listPage = vi.fn(async () => ({ items: [row(1)], nextCursor: null }));
    const service = new CommercialSemanticLayerService({
      pilotStore: { leads: async () => ({ items: [] }), load: async () => undefined },
      leadAccessPolicy: {} as never,
      adsReporting: { listPage },
    });
    for (const bounds of [{}, { from: '2026-10-01' }, { to: '2026-12-20' }]) {
      const result = await service.query(actor, 'ads_performance_summary', { screenAdsScope: true, ...bounds });
      expect(result.dateRange).toEqual(bounds);
      expect(listPage).toHaveBeenLastCalledWith(actor.workspaceId, expect.objectContaining({
        periodStart: 'from' in bounds ? bounds.from : undefined,
        periodEnd: 'to' in bounds ? bounds.to : undefined,
      }));
    }
    for (const input of [{ from: '2026-02-30' }, { from: '2026-12-20', to: '2026-12-18' },
      { provider: 'unsupported' }, { campaignSearch: 'a'.repeat(161) }]) {
      await expect(service.query(actor, 'ads_performance_summary', { screenAdsScope: true, ...input }))
        .rejects.toMatchObject({ status: 400 });
    }
  });

});
