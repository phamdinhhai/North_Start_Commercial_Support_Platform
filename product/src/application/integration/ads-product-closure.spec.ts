import { describe, expect, it, vi } from 'vitest';
import { AdsReportingController } from '../../api/ads-reporting.controller';
import { classifyAdsRow } from './ads-reporting-row-parser';
import { fetchMetaGraphInsightsFallback } from './meta-graph-hybrid';
import { syncMetaMcpCampaignReport } from './meta-ads-mcp-report';
import { META_INSIGHTS_FIELDS } from './ads-protocol-helpers';
import {
  TIKTOK_OFFICIAL_CAMPAIGN_GET_TOOL,
  TIKTOK_OFFICIAL_REPORT_TOOL,
  syncTikTokMcpCampaignReport,
} from './tiktok-ads-mcp-report';
import {
  META_ADS_OAUTH_CONNECTOR_ID,
  MetaAdsOAuthConnectorService,
  MetaAdsOAuthSyncHandler,
} from './meta-ads-oauth-connector.service';
import {
  TIKTOK_ADS_CONNECTOR_ID,
  TikTokAdsConnectorService,
  TikTokAdsSyncHandler,
} from './tiktok-ads-connector.service';
import { executeMetaAsyncInsightsReport } from './adaptive-ads-async-reports';
import { queryRevenueIntelligence } from '../../infra/revenue/pg-revenue-continuity.intelligence';
import type { SqlExecutor } from '../../infra/postgres/postgres.service';

const adminCtx = { workspaceId: 'ws-closure', userId: 'admin-1', role: 'admin' as const, isDemo: false };

describe('Track 1 — Ads Product Closure unit verification', () => {
  it('AdsReportingController validates and delegates GET /v1/ads/reporting/entities and dataOrigin filter', async () => {
    const auth = { resolve: () => adminCtx };
    const listPage = vi.fn(async () => ({ items: [], nextCursor: null }));
    const listEntitiesPage = vi.fn(async () => ({
      items: [], totalEntities: 0, totalObservations: 0, limit: 25, offset: 50, nextOffset: null,
      attribution: 'UNKNOWN' as const, revenue: 'UNKNOWN' as const,
    }));
    const controller = new AdsReportingController(auth, { listPage, listEntitiesPage } as never);

    await controller.list({}, { dataOrigin: 'live', entityLevel: 'campaign', limit: '50' });
    expect(listPage).toHaveBeenCalledWith('ws-closure', { dataOrigin: 'live', entityLevel: 'campaign', limit: 50 });

    const res = await controller.listEntities({}, {
      provider: 'meta-ads', dataOrigin: 'live', entityLevel: 'ad_set', currency: 'vnd',
      sortBy: 'spend', sortDir: 'desc', limit: '25', offset: '50',
    });
    expect(res.attribution).toBe('UNKNOWN');
    expect(listEntitiesPage).toHaveBeenCalledWith('ws-closure', {
      provider: 'meta-ads', dataOrigin: 'live', entityLevel: 'ad_set', currency: 'VND',
      sortBy: 'spend', sortDir: 'desc', limit: 25, offset: 50,
    });

    await expect(controller.listEntities({}, { dataOrigin: 'bogus' })).rejects.toMatchObject({ status: 400 });
    await expect(controller.listEntities({}, { sortBy: 'evil_sql' })).rejects.toMatchObject({ status: 400 });
    await expect(controller.listEntities({}, { currency: '1234' })).rejects.toMatchObject({ status: 400 });
    await expect(controller.listEntities({}, { limit: '101' })).rejects.toMatchObject({ status: 400 });
  });

  it('classifyAdsRow preserves entityLevel, parentEntityId, and dataOrigin from executionMode', () => {
    const metaAdSet = classifyAdsRow({
      workspaceId: 'ws-1', connectionId: 'c-1', connectorId: 'meta-ads-oauth', provider: 'meta-ads',
      advertiserScope: 'act_101', credentialVersion: 1, executionMode: 'live', queryShape: 'meta.adset',
    }, {
      entityLevel: 'ad_set', campaign_id: 'cmp_1', adset_id: 'as_9', adset_name: 'HN 18-24',
      date_start: '2026-12-10', account_currency: 'VND', impressions: '100', clicks: '5', spend: '50000',
    });
    expect(metaAdSet.kind).toBe('valid_reporting');
    if (metaAdSet.kind === 'valid_reporting') {
      expect(metaAdSet.parsed.input.dataOrigin).toBe('live');
      expect(metaAdSet.parsed.input.nativeResourceId).toBe('act_101/adsets/as_9');
      expect(metaAdSet.parsed.input.dimensions).toEqual({
        entityLevel: 'ad_set', nativeResourceId: 'act_101/adsets/as_9', parentEntityId: 'cmp_1',
      });
    }

    const synCampaign = classifyAdsRow({
      workspaceId: 'ws-1', connectionId: 'c-2', connectorId: 'tiktok-ads-oauth', provider: 'tiktok-ads',
      advertiserScope: '7001', credentialVersion: 1, executionMode: 'synthetic', queryShape: 'tt.camp',
    }, {
      dimensions: { campaign_id: 'c_1', stat_time_day: '2026-12-10' },
      metrics: { impressions: '50', clicks: '2', spend: '10' }, currency: 'USD',
    });
    expect(synCampaign.kind).toBe('valid_reporting');
    if (synCampaign.kind === 'valid_reporting') {
      expect(synCampaign.parsed.input.dataOrigin).toBe('synthetic');
      expect(synCampaign.parsed.input.dimensions).toEqual({
        entityLevel: 'campaign', nativeResourceId: 'advertisers/7001/campaigns/c_1',
      });
    }
  });

  it('fetchMetaGraphInsightsFallback covers 365d in 13 chunks, preserves rich metrics, and marks PARTIAL when page-capped', async () => {
    const requestedRanges: Array<{ since: string; until: string }> = [];
    const fetch365 = vi.fn(async (url: string) => {
      const tr = JSON.parse(new URL(url).searchParams.get('time_range') ?? '{}');
      requestedRanges.push(tr);
      return new Response(JSON.stringify({
        data: [{
          campaign_id: 'cmp_rich', campaign_name: 'Rich Campaign',
          date_start: tr.since, date_stop: tr.since, account_currency: 'VND',
          spend: '100000', impressions: '2000', clicks: '50', reach: '1500',
          inline_link_clicks: '40', outbound_clicks: [{ action_type: 'outbound_click', value: '35' }],
          frequency: '1.33', cpc: '2000', cpm: '50000', ctr: '2.5',
          actions: [{ action_type: 'lead', value: '4' }],
          action_values: [{ action_type: 'purchase', value: '500000' }],
        }],
      }), { status: 200 });
    });

    const full365 = await fetchMetaGraphInsightsFallback('tok-secret-1234', 'act_555', 365, fetch365, {
      baseUrl: 'http://127.0.0.1:49999', now: () => new Date('2026-12-19T00:00:00Z'), retryDelayMs: 0,
    });
    expect(requestedRanges).toHaveLength(13);
    expect(full365.truncated).toBe(false);
    expect(full365.syncStatus).toBe('COMPLETE');
    expect(full365.rows[0]).toMatchObject({
      inline_link_clicks: 40, outbound_clicks: 35, frequency: 1.33, cpc: 2000, cpm: 50000, ctr: 2.5,
      actions: [{ action_type: 'lead', value: '4' }],
      action_values: [{ action_type: 'purchase', value: '500000' }],
    });

    let pageCounter = 0;
    const fetchCapped = vi.fn(async () => {
      pageCounter += 1;
      return new Response(JSON.stringify({
        data: [{ campaign_id: `c_${pageCounter}`, date_start: '2026-12-18', spend: '10', impressions: '100', clicks: '5' }],
        paging: { next: `http://127.0.0.1:49999/next?p=${pageCounter}`, cursors: { after: `cur_${pageCounter}` } },
      }), { status: 200 });
    });
    const partial = await fetchMetaGraphInsightsFallback('tok-secret-1234', 'act_555', 1, fetchCapped, {
      baseUrl: 'http://127.0.0.1:49999', now: () => new Date('2026-12-19T00:00:00Z'), retryDelayMs: 0,
    });
    expect(partial.truncated).toBe(true);
    expect(partial.syncStatus).toBe('PARTIAL');
  });

  it('syncTikTokMcpCampaignReport requests campaign_name, enriches via campaign_get, and uses 13 chunks for 365d', async () => {
    const reportCalls: Array<Record<string, unknown>> = [];
    const persistBatch = vi.fn(async () => ({
      recordsFetched: 1, reportingRowsDetected: 1, validReportingRows: 1, invalidReportingRows: 0,
      quarantinedRows: 0, recordsPersisted: 1, newlyAdmitted: 1, duplicates: 0, revisedObservations: 0,
      contextConflicts: 0, failedRecords: 0, syncOutcome: 'persisted_new_records', cursorWatermark: 'tt:1',
      checkpointAdvanced: true, destinationConfigured: true, mode: 'reporting_observations',
    } as never));
    const call = vi.fn(async (tool: string, args: Record<string, unknown>) => {
      if (tool === TIKTOK_OFFICIAL_REPORT_TOOL) {
        reportCalls.push(args);
        const start = String(args.start_date);
        const list = reportCalls.length === 1
          ? [{ dimensions: { campaign_id: '9001', stat_time_day: `${start} 00:00:00` }, metrics: { impressions: '100', clicks: '5', spend: '25000' } }]
          : [];
        return { content: [{ type: 'text', text: JSON.stringify({ code: 0, data: { list, page_info: { page: 1, total_page: 1 } } }) }] };
      }
      if (tool === TIKTOK_OFFICIAL_CAMPAIGN_GET_TOOL) {
        return {
          content: [{
            type: 'text',
            text: JSON.stringify({
              code: 0,
              data: { list: [{ campaign_id: '9001', campaign_name: 'TikTok Enriched Campaign', operation_status: 'ENABLE', objective_type: 'LEAD_GENERATION' }] },
            }),
          }],
        };
      }
      throw new Error(`Unexpected tool ${tool}`);
    });

    const result = await syncTikTokMcpCampaignReport({
      actor: adminCtx, connectionId: 'c-tt', advertiserId: '7100000123', mode: 'synthetic',
      syncWindowDays: 365, retryDelayMs: 0,
      destination: {
        withCheckpointLease: async (_k: unknown, _o: string, _t: number, fn: (lease: null) => Promise<unknown>) => fn(null),
        persistBatch,
      } as never,
      binding: { bindReportingAccount: vi.fn(async () => undefined) } as never,
      credentialVersion: 1, now: () => new Date('2026-12-19T00:00:00Z'), requireSyncGrant: vi.fn(),
      discover: vi.fn(async () => ({
        connectorId: 'tiktok-ads-mcp' as const, endpointUrl: 'http://127.0.0.1:3419/mcp',
        authHeaderMode: 'authorization-bearer' as const,
        allowedReadOnlyTools: [
          { name: TIKTOK_OFFICIAL_REPORT_TOOL, description: 'report', readOnly: true as const },
          { name: TIKTOK_OFFICIAL_CAMPAIGN_GET_TOOL, description: 'campaigns', readOnly: true as const },
        ],
        blockedToolNames: [],
        resources: [{ resourceId: '7100000123', displayName: 'TT Adv', resourceName: 'TT Adv', resourceType: 'tiktok_advertiser' as const, metadata: { currency: 'VND', timezoneName: 'Asia/Ho_Chi_Minh' } }],
      })),
      call,
    });

    expect(reportCalls).toHaveLength(13);
    expect(reportCalls[0].metrics).toContain('campaign_name');
    expect(result.report.syncStatus).toBe('COMPLETE');
    const persistedRows = (persistBatch.mock.calls[0] as unknown as [{ rows: Array<{ dimensions: Record<string, unknown> }> }])[0].rows;
    expect(persistedRows[0].dimensions.campaign_name).toBe('TikTok Enriched Campaign');
  });

  it('MetaAdsOAuthSyncHandler & TikTokAdsSyncHandler honor syncWindowDays/sinceDate/untilDate, enrich names, and emit PARTIAL on truncation', async () => {
    const connId = '11111111-1111-4111-8111-111111111111';
    const metaConn = { id: connId, workspaceId: adminCtx.workspaceId, provider: 'meta-ads' as const, route: 'meta-ads-synthetic' as const, pageId: 'act_777', status: 'active' as const, health: 'SYNTHETIC_ONLY' as const, createdAt: '2026-12-01T00:00:00Z', revokedAt: null };
    const metaUrls: string[] = [];
    const metaFetcher = vi.fn(async (url: string) => {
      metaUrls.push(url);
      if (url.includes('/insights')) {
        return {
          status: 200, ok: true,
          json: async () => ({
            data: Array.from({ length: 20 }, (_, i) => ({
              campaign_id: `mc_${i}`, date_start: '2026-12-01', account_currency: 'VND',
              impressions: '100', clicks: '5', spend: '10000',
            })),
            paging: { next: 'http://127.0.0.1:49999/v22.0/act_777/insights?after=next_cur', cursors: { after: 'next_cur' } },
          }),
        };
      }
      return {
        status: 200, ok: true,
        json: async () => ({ data: [{ id: 'mc_0', name: 'Meta Enriched Name', effective_status: 'ACTIVE', objective: 'OUTCOME_LEADS' }] }),
      };
    });
    const metaBroker = {
      inspect: vi.fn(async () => ({ connectorId: META_ADS_OAUTH_CONNECTOR_ID, authStrategy: 'oauth2-bundle' as const, credentialVersion: 1 })),
      resolve: vi.fn(async () => ({
        bundle: { strategy: 'oauth2-bundle', accessToken: 'meta-tok-123456', tokenType: 'Bearer', scopes: ['ads_read'], expiresAt: null, adAccountId: 'act_777', businessId: 'b1', baseUrl: 'http://127.0.0.1:49999' },
        metadata: { credentialVersion: 1 },
      })),
    };
    const metaService = new MetaAdsOAuthConnectorService(
      { createConnection: vi.fn(), connection: vi.fn(async () => metaConn), revokeConnection: vi.fn() },
      metaBroker as never, metaFetcher as never,
      () => ({ deploymentMode: 'test', providerExecutionMode: 'synthetic', liveProvidersAuthorized: false }),
      () => new Date('2026-12-19T00:00:00Z'),
    );
    const metaHandler = new MetaAdsOAuthSyncHandler(metaService, metaBroker as never);
    const metaOutcome = await metaHandler.execute(adminCtx, metaConn, {
      mode: 'manual', executionMode: 'synthetic', sinceDate: '2026-12-01', untilDate: '2026-12-15',
    });
    expect(metaOutcome.state).toBe('PARTIAL');
    expect(metaOutcome.completeness).toBe('PARTIAL');
    expect(metaOutcome.cursorWatermark).toBe('next_cur');
    expect(metaUrls.some(u => u.includes('/insights') && u.includes('2026-12-01') && u.includes('2026-12-15'))).toBe(true);
    expect(metaUrls.some(u => u.includes('/campaigns'))).toBe(true);

    const ttConn = { ...metaConn, provider: 'tiktok-ads' as const, route: 'tiktok-ads-synthetic' as const, pageId: '700888' };
    const ttUrls: string[] = [];
    const ttFetcher = vi.fn(async (url: string) => {
      ttUrls.push(url);
      if (url.includes('/report/integrated/get/')) {
        return {
          status: 200, ok: true,
          json: async () => ({
            code: 0,
            data: {
              currency: 'VND', timezone: 'Asia/Ho_Chi_Minh',
              list: Array.from({ length: 100 }, (_, i) => ({
                dimensions: { campaign_id: `tc_${i}`, stat_time_day: '2026-12-05', campaign_name: `TT ${i}` },
                metrics: { impressions: '50', clicks: '2', spend: '5000' },
              })),
              page_info: { page: 1, total_page: 3 },
            },
          }),
        };
      }
      return { status: 200, ok: true, json: async () => ({ code: 0, data: { list: [] } }) };
    });
    const ttBroker = {
      inspect: vi.fn(async () => ({ connectorId: TIKTOK_ADS_CONNECTOR_ID, authStrategy: 'oauth2-bundle' as const, credentialVersion: 1 })),
      resolve: vi.fn(async () => ({
        bundle: { strategy: 'oauth2-bundle', accessToken: 'tt-tok-123456', tokenType: 'Bearer', scopes: ['report.read'], expiresAt: null, advertiserId: '700888', baseUrl: 'http://127.0.0.1:49999' },
        metadata: { credentialVersion: 1 },
      })),
    };
    const ttService = new TikTokAdsConnectorService(
      { createConnection: vi.fn(), connection: vi.fn(async () => ttConn), revokeConnection: vi.fn() },
      ttBroker as never, ttFetcher as never,
      () => ({ deploymentMode: 'test', providerExecutionMode: 'synthetic', liveProvidersAuthorized: false }),
      () => new Date('2026-12-19T00:00:00Z'),
    );
    const ttHandler = new TikTokAdsSyncHandler(ttService, ttBroker as never);
    const ttOutcome = await ttHandler.execute(adminCtx, ttConn, {
      mode: 'manual', executionMode: 'synthetic', sinceDate: '2026-12-01', untilDate: '2026-12-10',
    });
    expect(ttOutcome.state).toBe('PARTIAL');
    expect(ttOutcome.cursorWatermark).toBe('page:2/3');
    expect(ttUrls[0]).toContain('start_date=2026-12-01');
    expect(ttUrls[0]).toContain('end_date=2026-12-10');
  });

  it('executeMetaAsyncInsightsReport sends META_INSIGHTS_FIELDS in POST body and captures hierarchy names', async () => {
    let postBody: Record<string, unknown> | undefined;
    const ingested: Array<{ fields: Record<string, unknown> }> = [];
    const meteredFetch = vi.fn(async (req: { method: string; url: string; body?: Record<string, unknown> }) => {
      if (req.method === 'POST') { postBody = req.body; return { report_run_id: 'run_42' }; }
      if (req.url.endsWith('/run_42')) return { async_status: 'Job Completed' };
      return {
        data: [{
          campaign_id: 'c1', campaign_name: 'Async Campaign', adset_id: 'as1', adset_name: 'Async AdSet',
          ad_id: 'ad1', ad_name: 'Async Ad', date_start: '2026-12-15', account_currency: 'VND',
          spend: '150000', impressions: '1200', clicks: '30',
        }],
      };
    });
    await executeMetaAsyncInsightsReport({
      actor: adminCtx,
      route: { routeId: 'rt-1', provider: 'meta-ads', accountOrResource: 'act_1' } as never,
      reconciler: { ingest: vi.fn(async (_a, item) => { ingested.push(item as never); }) } as never,
      baseOrigin: 'http://127.0.0.1:49999', grantedOperations: ['async_report_task'],
      partitionStart: '2026-12-15', partitionEnd: '2026-12-15', accountTimezone: 'Asia/Ho_Chi_Minh',
      level: 'adset', meteredFetch: meteredFetch as never,
    });
    expect(postBody?.fields).toBe(META_INSIGHTS_FIELDS);
    expect(ingested[0].fields).toMatchObject({ campaignName: 'Async Campaign', adsetName: 'Async AdSet', adName: 'Async Ad' });
  });

  it('queryRevenueIntelligence filters to campaign level only and excludes synthetic spend when live rows exist', async () => {
    const executedSql: string[] = [];
    const mockDb: SqlExecutor = {
      async query(text) {
        executedSql.push(text);
        if (text.includes('FROM ads_reporting_observation o')) {
          return {
            rows: [
              { provider: 'meta-ads', currency: 'VND', completeness: 'complete', metrics: { spend: 1000000 }, effective_data_origin: 'live' },
              { provider: 'meta-ads', currency: 'VND', completeness: 'complete', metrics: { spend: 4500000 }, effective_data_origin: 'synthetic' },
            ],
            rowCount: 2, command: 'SELECT', oid: 0, fields: [],
          } as never;
        }
        return { rows: [], rowCount: 0, command: 'SELECT', oid: 0, fields: [] } as never;
      },
    };
    const report = await queryRevenueIntelligence(mockDb, { workspaceId: 'ws-rev', window: '30d' });
    const adsSql = executedSql.find(s => s.includes('FROM ads_reporting_observation o')) ?? '';
    expect(adsSql).toContain("COALESCE(NULLIF(o.dimensions->>'entityLevel', ''), 'campaign') = 'campaign'");
    const metaRow = report.acquisitionToRevenue.find(r => r.channel === 'meta');
    expect(metaRow?.adSpendByCurrency).toEqual({ VND: 1000000 });
  });

  it('syncMetaMcpCampaignReport automatically triggers Graph API fallback with explicit sinceDate/untilDate when Meta MCP returns 0 rows and syncs adset/ad sub-levels', async () => {
    const persistBatch = vi.fn(async () => ({
      recordsFetched: 1, reportingRowsDetected: 1, validReportingRows: 1, invalidReportingRows: 0,
      quarantinedRows: 0, recordsPersisted: 1, newlyAdmitted: 1, duplicates: 0, revisedObservations: 0,
      contextConflicts: 0, failedRecords: 0, syncOutcome: 'persisted_new_records', cursorWatermark: 'meta:1',
      checkpointAdvanced: true, destinationConfigured: true, mode: 'reporting_observations',
    } as never));
    const seenLevels: Array<string | undefined> = [];
    const graphFallback = vi.fn(async (_acct: string, _days: number, _res: unknown, range?: { sinceDate?: string; untilDate?: string; level?: string }) => {
      expect(range?.sinceDate).toBe('2026-11-18');
      expect(range?.untilDate).toBe('2026-12-18');
      seenLevels.push(range?.level);
      return {
        rows: [{
          campaign_id: '120243538180690533', campaign_name: 'FA_mess_xuandt_P118',
          adset_id: 'as_1', adset_name: 'AdSet 1', ad_id: 'ad_1', ad_name: 'Ad 1',
          entityLevel: range?.level === 'adset' ? 'ad_set' : range?.level === 'ad' ? 'ad' : 'campaign',
          date_start: '2026-12-18', date_stop: '2026-12-18', account_currency: 'VND',
          spend: 5924378, impressions: 166094, clicks: 3355,
          actions: [{ action_type: 'lead', value: '12' }],
        }],
        pages: 1,
        truncated: false,
        syncStatus: 'COMPLETE' as const,
      };
    });

    const result = await syncMetaMcpCampaignReport({
      actor: adminCtx, connectionId: 'c-meta', accountId: 'act_1606503820588574', mode: 'live',
      sinceDate: '2026-11-18', untilDate: '2026-12-18', syncWindowDays: 30,
      destination: {
        withCheckpointLease: async (_k: unknown, _o: string, _t: number, fn: (lease: null) => Promise<unknown>) => fn(null),
        persistBatch,
      } as never,
      binding: { bindReportingAccount: vi.fn(async () => undefined) } as never,
      credentialVersion: 1, now: () => new Date('2026-12-19T00:00:00Z'), requireSyncGrant: vi.fn(),
      discover: vi.fn(async () => ({
        connectorId: 'meta-ads-mcp' as const, endpointUrl: 'https://mcp.facebook.com/ads',
        authHeaderMode: 'authorization-bearer' as const,
        allowedReadOnlyTools: [{ name: 'ads_get_ad_entities', description: 'entities', readOnly: true as const }],
        blockedToolNames: [],
        resources: [{
          resourceId: 'act_1606503820588574', displayName: 'EDA92', resourceName: 'EDA92',
          resourceType: 'meta_ad_account' as const,
          metadata: { currency: 'VND', timezoneName: 'Asia/Ho_Chi_Minh', graphApiFallbackAvailable: true },
        }],
      })),
      call: vi.fn(async () => ({ structuredContent: { ad_entities: [] } })),
      graphFallback,
    });

    expect(seenLevels).toEqual([undefined, 'adset', 'ad']);
    expect(persistBatch).toHaveBeenCalledTimes(3);
    expect(result.report.acquisitionRoute).toBe('graph_v27_fallback');
    expect(result.recordsAcquired).toBe(1);
  });
});
