import { createHmac, randomBytes } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { AuthContext } from '../../ports/auth';
import type { SourceConnection } from '../../ports/source-observation';
import {
  AdsCursorLoopError,
  assertCalendarDay,
  boundedReadTransport,
  classifyMetaGraphError,
  classifyTikTokError,
  CompletedDayWindowGuard,
  CursorLoopGuard,
  parseExactInt64,
  parseExactMetricDecimal,
  validateIanaTimezone,
  validateScopedAccount,
  validateScopedAccounts,
  validateTikTokPageInfo,
  verifyMetaWebhookSignature256,
} from './ads-read-contract';
import { AesGcmCredentialBroker } from './aes-gcm-credential-broker';
import {
  assertSafeMetaMetricAggregation,
  MetaSystemUserConnectorService,
  MetaSystemUserSyncHandler,
  type MetaGraphHttpFetcher,
  type MetaSystemUserConnectorSourcePort,
} from './meta-system-user-connector.service';
import {
  assertTikTokVersionCompatibility,
  buildTikTokAsyncReportTaskRequest,
  buildTikTokReportingSubscriptionRequest,
  normalizeTikTokNativeEntity,
  parseTikTokEnvelope,
  readTikTokResumablePages,
  TikTokReportRevisionLedger,
} from './tiktok-native-reporting';

const ADMIN: AuthContext = { workspaceId: 'ws-p02', userId: 'u-admin', role: 'admin', isDemo: false };
const CONNECTION_ID = '88888888-8888-4888-8888-888888888888';
const TOKEN = 'EAA_meta_p02_closure_token_123456';

function makeMetaHarness(fetcher: MetaGraphHttpFetcher) {
  let conn: SourceConnection | null = null;
  const source: MetaSystemUserConnectorSourcePort = {
    createConnection: vi.fn(async (ctx, input) => {
      conn = {
        id: CONNECTION_ID, workspaceId: ctx.workspaceId, provider: input.provider,
        route: input.route, pageId: input.pageId, status: 'active', health: 'LIVE_READ_ONLY',
      };
      return conn;
    }),
    connection: vi.fn(async () => {
      if (!conn) throw new Error('missing');
      return conn;
    }),
    revokeConnection: vi.fn(async () => {
      conn = { ...conn!, status: 'revoked' };
      return conn;
    }),
  };
  const broker = new AesGcmCredentialBroker(randomBytes(32), () => new Date('2026-12-18T00:00:00Z'));
  const service = new MetaSystemUserConnectorService(
    source, broker, fetcher,
    () => ({ deploymentMode: 'pilot', providerExecutionMode: 'live', liveProvidersAuthorized: true }),
    () => new Date('2026-12-18T00:00:00Z'),
  );
  const handler = new MetaSystemUserSyncHandler(service, broker);
  return { service, handler, source, broker };
}

describe('P02 Closure — MarCom-OS Guardrails, META01 Resumable Pagination & TikTok Native Contract', () => {
  describe('1. Ported MarCom-OS Read-Contract Guardrails (ads-read-contract.ts)', () => {
    it('validates scoped accounts (3-char ISO currency & IANA timezone) and explicitly rejects +/- numeric offsets', () => {
      expect(['Asia/Ho_Chi_Minh', 'Asia/Saigon']).toContain(validateIanaTimezone('Asia/Ho_Chi_Minh'));
      expect(validateIanaTimezone('Asia/Ho_Chi_Minh')).toBe(validateIanaTimezone('Asia/Saigon'));
      expect(validateIanaTimezone('UTC')).toBe('UTC');
      for (const badTz of ['+07:00', '-05:00', '+0700', 'UTC+07:00', 'GMT-5', 'Not/A_Zone', '']) {
        expect(() => validateIanaTimezone(badTz)).toThrow(TypeError);
      }

      const acct = validateScopedAccount({ id: 'act_1001', currency: 'VND', timezone: 'Asia/Ho_Chi_Minh' });
      expect(acct).toEqual({ id: 'act_1001', currency: 'VND', timezone: 'Asia/Ho_Chi_Minh' });
      expect(() => validateScopedAccount({ id: 'act_1001', currency: 'vnd', timezone: 'UTC' })).toThrow(TypeError);
      expect(() => validateScopedAccount({ id: 'act_1001', currency: 'US', timezone: 'UTC' })).toThrow(TypeError);

      const accounts = validateScopedAccounts({
        workspaceId: 'ws-1', connectionId: 'conn-1',
        accounts: [{ id: '1', currency: 'VND', timezone: 'Asia/Ho_Chi_Minh' }, { id: '2', currency: 'USD', timezone: 'UTC' }],
      });
      expect(accounts.size).toBe(2);
      expect(() => validateScopedAccounts({
        workspaceId: 'ws-1', connectionId: 'conn-1',
        accounts: [{ id: '1', currency: 'VND', timezone: 'UTC' }, { id: '1', currency: 'VND', timezone: 'UTC' }],
      })).toThrow(/Duplicate/);
    });

    it('enforces strict YYYY-MM-DD round-trip calendar day validation and exact decimal/int64 metrics preserving UNKNOWN/null', () => {
      expect(assertCalendarDay('2024-02-29')).toBe('2024-02-29');
      expect(assertCalendarDay('2026-12-17')).toBe('2026-12-17');
      for (const badDay of ['2026-02-30', '2026-02-29', '2026-13-01', '2026-00-10', '2026-12-17T00:00:00Z']) {
        expect(() => assertCalendarDay(badDay)).toThrow(TypeError);
      }

      // Null/UNKNOWN preserved — NEVER coerced to '0'
      expect(parseExactMetricDecimal(null)).toBeNull();
      expect(parseExactMetricDecimal(undefined)).toBeNull();
      expect(parseExactMetricDecimal('UNKNOWN')).toBeNull();
      expect(parseExactMetricDecimal('999999999999999999.123456')).toBe('999999999999999999.123456');
      expect(() => parseExactMetricDecimal('-1.50')).toThrow(TypeError);
      expect(() => parseExactMetricDecimal('1.1234567')).toThrow(TypeError);
      expect(() => parseExactMetricDecimal('')).toThrow(TypeError);

      expect(parseExactInt64(null)).toBeNull();
      expect(parseExactInt64('UNKNOWN')).toBeNull();
      expect(parseExactInt64('9223372036854775807')).toBe('9223372036854775807');
      expect(() => parseExactInt64('9223372036854775808')).toThrow(TypeError);
      expect(() => parseExactInt64(Number.MAX_SAFE_INTEGER + 1)).toThrow(TypeError);
    });

    it('classifies Meta v25.0+ and TikTok v1.3 errors and verifies Meta X-Hub-Signature-256 timing-safely', () => {
      for (const code of [10, 102, 190, 200, 250, 294, 299]) {
        expect(classifyMetaGraphError({ code })).toMatchObject({ category: 'auth', code: '42501', retryable: false });
      }
      for (const code of [4, 17, 32, 613, 80000, 80001, 80002, 80003, 80004]) {
        expect(classifyMetaGraphError({ code })).toMatchObject({ category: 'rate_limit', httpStatus: 429, retryable: true });
      }
      for (const code of [40001, 40102, 40104, 40105, 40107, 40110, 40111]) {
        expect(classifyTikTokError({ code })).toMatchObject({ category: 'auth', code: '42501', retryable: false });
      }
      for (const code of [40100, 40133]) {
        expect(classifyTikTokError({ code })).toMatchObject({ category: 'rate_limit', httpStatus: 429, retryable: true });
      }

      const secret = 'meta-webhook-secret-test';
      const body = JSON.stringify({ object: 'page', entry: [] });
      const sig = 'sha256=' + createHmac('sha256', secret).update(body).digest('hex');
      expect(verifyMetaWebhookSignature256(body, sig, secret).toString('utf8')).toBe(body);
      expect(() => verifyMetaWebhookSignature256(body, 'sha256=' + '0'.repeat(64), secret)).toThrow(/Invalid Meta webhook signature/);
      expect(() => verifyMetaWebhookSignature256(body, undefined, secret)).toThrow(/Missing Meta webhook signature/);
    });

    it('enforces CompletedDayWindowGuard (7-day Ads-only), CursorLoopGuard + monotonic watermark, and boundedReadTransport', async () => {
      const guard = new CompletedDayWindowGuard();
      const now = new Date('2026-12-18T10:00:00Z');
      expect(guard.validate({ resource: 'provider.ads', windowStart: '2026-12-11', windowEnd: '2026-12-17', now }).dayCount).toBe(7);
      expect(() => guard.validate({ resource: 'provider.ads', windowStart: '2026-12-10', windowEnd: '2026-12-17', now })).toThrow(/1 to 7/);
      expect(() => guard.validate({ resource: 'provider.ads', windowStart: '2026-12-17', windowEnd: '2026-12-18', now })).toThrow(/completed calendar days/);
      expect(() => guard.validate({ resource: 'provider.orders', windowStart: '2026-12-15', windowEnd: '2026-12-16', now })).toThrow(/provider\.ads/);

      const loop = new CursorLoopGuard('cur-1');
      expect(loop.acceptNext('cur-2')).toBe('cur-2');
      expect(() => loop.acceptNext('cur-1')).toThrow(AdsCursorLoopError);
      expect(CursorLoopGuard.computeMonotonicWatermarkMs({ nextCursor: 'cur-2', windowThroughMs: 5000, priorWatermarkMs: 3000 })).toBeNull();
      expect(CursorLoopGuard.computeMonotonicWatermarkMs({ nextCursor: null, windowThroughMs: 2000, priorWatermarkMs: 5000 })).toBe(5000);
      expect(CursorLoopGuard.computeMonotonicWatermarkMs({ nextCursor: null, windowThroughMs: 8000, priorWatermarkMs: 5000 })).toBe(8000);

      const mockFetch = vi.fn(async (_url: string, init: { redirect: 'error'; signal: AbortSignal }) => {
        expect(init.redirect).toBe('error');
        expect(init.signal).toBeInstanceOf(AbortSignal);
        return { status: 429, ok: false, json: async () => ({ secret: 'never-leak' }) };
      });
      await expect(boundedReadTransport(mockFetch, 'https://graph.facebook.com/v22.0/me?access_token=SECRET_TOK')).rejects.toMatchObject({
        category: 'rate_limit', status: 429, message: 'Provider read was rejected',
      });
    });
  });

  describe('2. META01 Closure — Resumable Cursor Pagination, Loop Guard, Hierarchy & Async Task Gating', () => {
    it('paginates resumably past 100 rows without silent truncation and resumes via nextCursor to COMPLETE', async () => {
      const allRows = Array.from({ length: 145 }, (_, i) => ({
        campaign_id: `cmp_${i + 1}`, campaign_name: `Campaign ${i + 1}`,
        date_start: '2026-12-17', date_stop: '2026-12-17', spend: '1000', impressions: '100', clicks: '5',
      }));
      const fetcher = vi.fn<MetaGraphHttpFetcher>(async (url) => {
        const u = new URL(url);
        if (u.pathname.endsWith('/act_1000001')) {
          return { status: 200, ok: true, json: async () => ({ id: 'act_1000001', name: 'Main Ads', currency: 'VND' }) };
        }
        if (u.pathname.endsWith('/insights')) {
          const after = u.searchParams.get('after');
          const offset = after ? Number(after.replace('offset_', '')) : 0;
          const slice = allRows.slice(offset, offset + 50);
          const nextOffset = offset + 50;
          const hasMore = nextOffset < allRows.length;
          return {
            status: 200, ok: true,
            json: async () => ({
              data: slice,
              paging: hasMore
                ? { cursors: { after: `offset_${nextOffset}` }, next: `https://graph.facebook.com/v22.0/act_1000001/insights?after=offset_${nextOffset}` }
                : { cursors: { before: 'b', after: 'end' } },
            }),
          };
        }
        return { status: 200, ok: true, json: async () => ({ data: [], paging: { cursors: {} } }) };
      });

      const { service, handler, source } = makeMetaHarness(fetcher);
      await service.validateAndConnect(ADMIN, { adAccountId: '1000001', systemUserToken: TOKEN });

      // Bounded batch (2 pages x 50 = 100 rows) reports PARTIAL_RESUMABLE with explicit nextCursor
      const part1 = await service.syncInsights(ADMIN, CONNECTION_ID, {
        pageSize: 50, maxPages: 2, actionReportTime: 'conversion', useUnifiedAttributionSetting: true,
      });
      expect(part1.insightsCount).toBe(100);
      expect(part1.hasMore).toBe(true);
      expect(part1.nextCursor).toBe('offset_100');
      expect(part1.completeness).toBe('PARTIAL_RESUMABLE');
      expect(part1.effectiveAttributionSemantics).toMatchObject({
        actionReportTime: 'conversion', useUnifiedAttributionSetting: true,
        nonAdditiveMetrics: ['reach', 'frequency'], allowCrossLevelSummation: false,
      });

      // Resume with nextCursor -> fetches remaining 45 rows and reaches COMPLETE!
      const part2 = await service.syncInsights(ADMIN, CONNECTION_ID, { pageSize: 50, maxPages: 5, cursor: part1.nextCursor });
      expect(part2.insightsCount).toBe(45);
      expect(part2.hasMore).toBe(false);
      expect(part2.nextCursor).toBeNull();
      expect(part2.completeness).toBe('COMPLETE');

      // Single full sync with default maxPages=10 fetches ALL 145 rows past 100-row ceiling
      const conn = await source.connection(ADMIN, CONNECTION_ID);
      const outcome = await handler.execute(ADMIN, conn);
      expect(outcome.recordsAcquired).toBe(145);
      expect(outcome.counts?.pagesProcessed).toBe(3);
      expect(outcome.completeness).toBe('COMPLETE');
    });

    it('fails closed on repeated Meta pagination cursor and supports Account->Campaign->AdSet->Ad->Creative->LeadForms edges', async () => {
      const fetcher = vi.fn<MetaGraphHttpFetcher>(async (url) => {
        const u = new URL(url);
        if (u.pathname.endsWith('/act_1000001')) {
          return { status: 200, ok: true, json: async () => ({ id: 'act_1000001', name: 'Main Ads', currency: 'VND', timezone_name: 'Asia/Ho_Chi_Minh' }) };
        }
        if (u.pathname.endsWith('/campaigns')) {
          // Repeated cursor loop!
          return {
            status: 200, ok: true,
            json: async () => ({
              data: [{ id: 'c1' }],
              paging: { cursors: { after: 'stuck_cursor' }, next: 'https://graph.facebook.com/v22.0/act_1000001/campaigns?after=stuck_cursor' },
            }),
          };
        }
        return { status: 200, ok: true, json: async () => ({ data: [{ id: 'ent_1' }], paging: { cursors: {} } }) };
      });
      const { service } = makeMetaHarness(fetcher);
      await service.validateAndConnect(ADMIN, { adAccountId: '1000001', systemUserToken: TOKEN });

      await expect(service.readResumableEdge(ADMIN, CONNECTION_ID, { edge: 'campaigns', maxPages: 5 }))
        .rejects.toMatchObject({ code: 'PROVIDER_RESPONSE_INVALID', status: 502 });

      for (const edge of ['account', 'adsets', 'ads', 'adcreatives'] as const) {
        const res = await service.readResumableEdge(ADMIN, CONNECTION_ID, { edge });
        expect(res.completeness).toBe('COMPLETE');
        expect(res.rows).toHaveLength(1);
      }
      const forms = await service.readResumableEdge(ADMIN, CONNECTION_ID, { edge: 'leadgen_forms', pageId: '99887766' });
      expect(forms.completeness).toBe('COMPLETE');
      await expect(service.readResumableEdge(ADMIN, CONNECTION_ID, { edge: 'leadgen_forms' }))
        .rejects.toMatchObject({ code: 'INPUT_INVALID', status: 400 });
    });

    it('gates async report task POST behind explicit async_report_task grant and blocks non-additive reach/frequency summation', async () => {
      const fetcher = vi.fn<MetaGraphHttpFetcher>(async (url, init) => {
        if (init.method === 'POST' && url.includes('/insights')) {
          return { status: 200, ok: true, json: async () => ({ report_run_id: '777888999' }) };
        }
        return { status: 200, ok: true, json: async () => ({ id: 'act_1000001', name: 'Main Ads', currency: 'VND' }) };
      });
      const { service } = makeMetaHarness(fetcher);
      await service.validateAndConnect(ADMIN, { adAccountId: '1000001', systemUserToken: TOKEN });
      fetcher.mockClear();

      // Refused under GET-only grant with ZERO HTTP calls
      await expect(service.createAsyncReportTask(ADMIN, CONNECTION_ID, {
        grantedOperations: ['get_read_only'], level: 'ad', timeRange: { since: '2026-12-01', until: '2026-12-17' },
      })).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });
      expect(fetcher).not.toHaveBeenCalled();

      // Allowed ONLY with explicit async_report_task grant
      const task = await service.createAsyncReportTask(ADMIN, CONNECTION_ID, {
        grantedOperations: ['get_read_only', 'async_report_task'], level: 'ad',
        timeRange: { since: '2026-12-01', until: '2026-12-17' }, actionReportTime: 'mixed',
      });
      expect(task).toMatchObject({ reportRunId: '777888999', adAccountId: 'act_1000001', status: 'SCHEDULED', adMutationsAttempted: 0 });
      expect(fetcher).toHaveBeenCalledWith(expect.stringContaining('/insights'), expect.objectContaining({ method: 'POST', redirect: 'error' }));

      // Non-additive reach/frequency & cross-level summation guards
      expect(() => assertSafeMetaMetricAggregation(['spend', 'reach'], { multipleRows: true })).toThrow(/reach/);
      expect(() => assertSafeMetaMetricAggregation(['frequency'], { multipleRows: true })).toThrow(/frequency/);
      expect(() => assertSafeMetaMetricAggregation(['spend', 'clicks'], { crossLevel: true })).toThrow(/parent and child/);
      expect(() => assertSafeMetaMetricAggregation(['spend', 'impressions', 'clicks'], { multipleRows: true })).not.toThrow();
    });
  });

  describe('3. TikTok Native Reporting & Hierarchy Contract (tiktok-native-reporting.ts)', () => {
    it('pins v1.3 vs v2.0 capabilities, separates Standard/Smart+/Spark/GMV Max shapes, and validates body code + request_id', () => {
      expect(assertTikTokVersionCompatibility('v1.3', 'sync_report').syncReportPath).toBe('/open_api/v1.3/report/integrated/get/');
      expect(assertTikTokVersionCompatibility('v2.0', 'reporting_subscription').reportingSubscriptionPath).toBe('/open_api/v2.0/report/subscription/create/');
      expect(() => assertTikTokVersionCompatibility('v1.3', 'sync_report', 'v2.0')).toThrow(/VERSION_MIX_FORBIDDEN|Cannot mix/);
      expect(() => assertTikTokVersionCompatibility('v1.3', 'reporting_subscription')).toThrow(/requires TikTok v2\.0/);

      const std = normalizeTikTokNativeEntity({ campaign_id: '1001', adgroup_id: '2001', objective_type: 'CONVERSIONS', campaign_name: 'Std' }, '7001');
      const smartPlus = normalizeTikTokNativeEntity({ campaign_id: '1002', is_smart_performance_campaign: true, smart_plus_mode: 'WEB', creative_asset_group_ids: ['a1'] }, '7001');
      const spark = normalizeTikTokNativeEntity({ campaign_id: '1003', ad_id: '3003', tiktok_item_id: '74123456789', identity_type: 'AUTH_CODE' }, '7001');
      const gmvMax = normalizeTikTokNativeEntity({ campaign_id: '1004', campaign_product_source: 'GMV_MAX', store_id: '5501', gmv_max_mode: 'LIVE_GMV_MAX', roas_bid: '3.50' }, '7001');

      expect(std.family).toBe('STANDARD');
      expect(smartPlus).toMatchObject({ family: 'SMART_PLUS', smartPlusAutomationMode: 'WEB', capabilities: { reportType: 'SMART_PLUS', requiresDedicatedEndpoint: true } });
      expect(spark).toMatchObject({ family: 'SPARK', tiktokItemId: '74123456789', capabilities: { preservesOrganicPostLink: true } });
      expect(gmvMax).toMatchObject({ family: 'GMV_MAX', storeId: '5501', gmvMaxMode: 'LIVE_GMV_MAX', roasBidTarget: '3.50', capabilities: { reportType: 'GMV_MAX' } });

      expect(() => parseTikTokEnvelope({ code: 0, data: { list: [] } })).toThrow(/request_id/);
      expect(() => parseTikTokEnvelope({ code: 40100, request_id: 'r1', message: 'QPS' })).toThrow(/rate limit/);
      expect(() => parseTikTokEnvelope({ code: 40102, request_id: 'r2', message: 'Auth' })).toThrow(/authentication/);
    });

    it('supports resumable pagination past 100 rows, detects truncation indicators, gates async/subscription POSTs, and replaces overlapping revisions', async () => {
      const fetchPage = vi.fn(async (page: number, pageSize: number) => ({
        code: 0,
        request_id: `req_p${page}`,
        data: {
          list: Array.from({ length: page === 3 ? 50 : 100 }, (_, i) => ({ id: `${page}_${i}` })),
          page_info: { page, page_size: pageSize, total_page: 3, total_number: 250 },
        },
      }));
      // Bounded 2 pages -> PARTIAL_RESUMABLE at page 3, then resume -> COMPLETE (250 rows > 100-row cap!)
      const batch1 = await readTikTokResumablePages({ pinnedVersion: 'v2.0', pageSize: 100, startPage: 1, maxPages: 2, fetchPage });
      expect(batch1).toMatchObject({ pagesProcessed: 2, nextPage: 3, hasMore: true, truncated: false, completeness: 'PARTIAL_RESUMABLE' });
      expect(batch1.rows).toHaveLength(200);
      const batch2 = await readTikTokResumablePages({ pinnedVersion: 'v2.0', pageSize: 100, startPage: batch1.nextPage!, maxPages: 2, fetchPage });
      expect(batch2).toMatchObject({ pagesProcessed: 1, nextPage: null, hasMore: false, truncated: false, completeness: 'COMPLETE' });
      expect(batch2.rows).toHaveLength(50);

      // Truncation detection NEVER returns COMPLETE
      const truncatedRes = await readTikTokResumablePages({
        pinnedVersion: 'v2.0', pageSize: 100,
        fetchPage: async () => ({
          code: 0, request_id: 'req_trunc',
          data: { list: [{ id: '1' }], page_info: { page: 1, page_size: 100, total_page: 1, total_number: 25000, is_truncated: true } },
        }),
      });
      expect(truncatedRes).toMatchObject({ truncated: true, completeness: 'TRUNCATED_REQUIRES_ASYNC', recommendedFallback: 'async_report_task' });
      expect(validateTikTokPageInfo({ page: 1, page_size: 100, total_page: 1, total_number: 150 }, 1, 100, 100).truncated).toBe(true);

      // Async task & Reporting Subscription refused under GET-only grants
      expect(() => buildTikTokAsyncReportTaskRequest({
        pinnedVersion: 'v2.0', grantedOperations: ['get_read_only'], advertiserId: '7001',
        family: 'GMV_MAX', startDate: '2026-12-01', endDate: '2026-12-17',
      })).toThrow(/FORBIDDEN|async_report_task/);
      expect(buildTikTokAsyncReportTaskRequest({
        pinnedVersion: 'v2.0', grantedOperations: ['async_report_task'], advertiserId: '7001',
        family: 'GMV_MAX', startDate: '2026-12-01', endDate: '2026-12-17',
      }).body.report_type).toBe('GMV_MAX');

      expect(() => buildTikTokReportingSubscriptionRequest({
        pinnedVersion: 'v2.0', grantedOperations: ['get_read_only'], advertiserId: '7001', callbackUrl: 'https://crm.example/tt',
      })).toThrow(/reporting_subscription/);
      expect(buildTikTokReportingSubscriptionRequest({
        pinnedVersion: 'v2.0', grantedOperations: ['reporting_subscription'], advertiserId: '7001', callbackUrl: 'https://crm.example/tt',
      })).toMatchObject({ role: 'CHANGE_SIGNAL_ONLY', replacesFullHistory: false });

      // Overlapping conversion-window revision replacement (never appends duplicate totals)
      const ledger = new TikTokReportRevisionLedger();
      const r1 = ledger.registerRevision({
        workspaceId: 'ws-1', advertiserId: '7001', apiVersion: 'v2.0', family: 'STANDARD', dataLevel: 'AUCTION_CAMPAIGN',
        revisionId: 'rev-1', revisionNumber: 1, observedAt: '2026-12-16T02:00:00Z',
        rows: [{ entityId: '9001', statDate: '2026-12-15', currency: 'VND', spend: '100000.50', impressions: '500', clicks: '20', conversions: '2', conversionValue: '500000' }],
      });
      const r2 = ledger.registerRevision({
        workspaceId: 'ws-1', advertiserId: '7001', apiVersion: 'v2.0', family: 'STANDARD', dataLevel: 'AUCTION_CAMPAIGN',
        revisionId: 'rev-2', revisionNumber: 2, observedAt: '2026-12-17T02:00:00Z',
        rows: [{ entityId: '9001', statDate: '2026-12-15', currency: 'VND', spend: '100000.50', impressions: '500', clicks: '20', conversions: '4', conversionValue: '1200000' }],
      });
      const stale = ledger.registerRevision({
        workspaceId: 'ws-1', advertiserId: '7001', apiVersion: 'v2.0', family: 'STANDARD', dataLevel: 'AUCTION_CAMPAIGN',
        revisionId: 'rev-old', revisionNumber: 1, observedAt: '2026-12-16T01:00:00Z',
        rows: [{ entityId: '9001', statDate: '2026-12-15', currency: 'VND', spend: '100000.50', impressions: '500', clicks: '20', conversions: '1', conversionValue: '200000' }],
      });
      expect(r1).toMatchObject({ newlyRegisteredCount: 1, activeCount: 1 });
      expect(r2).toMatchObject({ replacedCount: 1, activeCount: 1, historyCount: 2 });
      expect(stale).toMatchObject({ ignoredStaleCount: 1, activeCount: 1, historyCount: 3 });
      expect(ledger.listActiveRows()[0]).toMatchObject({ revisionId: 'rev-2', conversions: '4', conversionValue: '1200000' });
    });
  });
});
