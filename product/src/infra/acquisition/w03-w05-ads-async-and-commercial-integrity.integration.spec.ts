import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AuthContext } from '../../ports/auth';
import type { DurableAdaptiveRoute } from '../../ports/adaptive-acquisition';
import { PostgresService } from '../postgres/postgres.service';
import { Migrator, loadMigrations } from '../postgres/migrator';
import { PgMembershipStore } from '../membership/pg-membership.store';
import { PgCrossRouteReconcilerStore } from './pg-cross-route-reconciler.store';
import {
  executeMetaAsyncInsightsReport,
  executeTikTokAsyncReportTask,
  executeTikTokLeadTaskDownload,
  type AsyncReportMeteredFetch,
} from '../../application/integration/adaptive-ads-async-reports';
import {
  compareNativeCsvAgainstNorthStart,
  parseNativeAdsExportCsv,
} from '../../application/integration/native-export-reconciler';
import {
  assertTikTokVersionCompatibility,
  normalizeTikTokNativeEntity,
} from '../../application/integration/tiktok-native-reporting';

const DB_URL = process.env.TEST_DATABASE_URL;
const describePg = DB_URL ? describe : describe.skip;

describePg('W03/W04/W01-09 Native Meta/TikTok Async Reports, Lead Task POST Gating, Families & Exact CSV Reconciliation (PG16)', () => {
  let db: PostgresService;
  let server: http.Server;
  let loopbackBase = '';
  let metaPollCount = 0;
  let tiktokPollCount = 0;

  beforeAll(async () => {
    db = new PostgresService({ connectionString: DB_URL!, max: 6 });
    await new Migrator(db, loadMigrations()).up();

    server = http.createServer((req, res) => {
      const u = new URL(req.url ?? '/', 'http://127.0.0.1');
      if (req.method === 'POST' && u.pathname === '/v25.0/act_9001/insights') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ report_run_id: 'meta-run-77' }));
        return;
      }
      if (req.method === 'GET' && u.pathname === '/v25.0/meta-run-77') {
        metaPollCount += 1;
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ async_status: metaPollCount >= 2 ? 'Job Completed' : 'Job Running', async_percent_completion: metaPollCount >= 2 ? 100 : 50 }));
        return;
      }
      if (req.method === 'GET' && u.pathname === '/v25.0/meta-run-77/insights') {
        const after = u.searchParams.get('after');
        res.writeHead(200, { 'content-type': 'application/json' });
        if (!after) {
          res.end(JSON.stringify({
            data: [{ campaign_id: 'cmp-m1', date_start: '2026-12-15', account_currency: 'VND', spend: '1500000.50', impressions: '25000', clicks: '410', conversions: '12' }],
            paging: { cursors: { after: 'cur-2' } },
          }));
        } else {
          res.end(JSON.stringify({
            data: [{ campaign_id: 'cmp-m2', date_start: '2026-12-15', account_currency: 'VND', spend: '750000.25', impressions: '12000', clicks: '190', conversions: '5' }],
          }));
        }
        return;
      }
      if (req.method === 'POST' && u.pathname === '/open_api/v1.3/report/task/create/') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ code: 0, message: 'OK', request_id: 'tt-create-1', data: { task_id: 'tt-task-88' } }));
        return;
      }
      if (req.method === 'GET' && u.pathname === '/open_api/v1.3/report/task/check/') {
        tiktokPollCount += 1;
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({
          code: 0, message: 'OK', request_id: `tt-poll-${tiktokPollCount}`,
          data: tiktokPollCount >= 2
            ? { status: 'SUCCESS', list: [{ dimensions: { campaign_id: '7701', stat_time_day: '2026-12-15 00:00:00' }, metrics: { currency: 'VND', spend: '900000.75', impressions: '18000', clicks: '300', conversion: '8' } }] }
            : { status: 'QUEUED' },
        }));
        return;
      }
      if (req.method === 'POST' && u.pathname === '/open_api/v1.3/page/lead/task/') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ code: 0, message: 'OK', request_id: 'tt-lead-create', data: { task_id: 'tt-lead-task-99' } }));
        return;
      }
      if (req.method === 'GET' && u.pathname === '/open_api/v1.3/page/lead/task/download/') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({
          code: 0, message: 'OK', request_id: 'tt-lead-dl',
          data: { list: [{ lead_id: 'tt-sub-1', create_time: '2026-12-15T09:00:00Z', phone: '0908887777', email: 'lead@tiktok.vn' }] },
        }));
        return;
      }
      res.writeHead(404).end();
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    loopbackBase = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  }, 30_000);

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await db?.onModuleDestroy();
  });

  async function seedAdmin(): Promise<{ readonly ws: string; readonly admin: AuthContext }> {
    const ws = `ws-w0304-${randomUUID()}`;
    await db.query('INSERT INTO workspace(id,name) VALUES($1,$1)', [ws]);
    const g = await new PgMembershipStore(db).grant({ workspaceId: ws, issuer: 'https://fixture.invalid', subject: `adm-${randomUUID()}`, baseRole: 'admin' });
    return { ws, admin: { workspaceId: ws, userId: g.userId, role: 'admin', isDemo: false } };
  }

  const makeRoute = (ws: string, provider: 'meta-ads' | 'tiktok-ads', accountOrResource: string): DurableAdaptiveRoute => ({
    routeId: `r-${provider}-async`, workspaceId: ws, provider, accountOrResource,
    objectType: 'ads_reporting_observation', routeFamily: 'native_bulk_scheduled_export', acquisitionModes: ['backfill'],
    authorityPrecedence: 95, fieldCoverage: ['spend', 'impressions', 'clicks'], allowedScope: ['ads.read'],
    credentialId: null, retentionPolicy: 'immutable', costEstimate: 'low_api_quota', rateLimitBehavior: 'backoff',
    replaySupport: 'cursor', contentPrivacyBoundary: 'full_authorized_content', lastSuccessAt: null, lastFailureReason: null,
    qualificationState: 'QUALIFIED_OFFLINE', freshnessTargetMinutes: 60, unavailableReason: null, connectionId: null, authorizationGrantRef: null,
  });

  const httpFetcher: AsyncReportMeteredFetch = async <T>(req: Parameters<AsyncReportMeteredFetch>[0]): Promise<T> => {
    const r = await fetch(req.url, {
      method: req.method,
      headers: { 'content-type': 'application/json', ...(req.headers ?? {}) },
      body: req.method === 'POST' ? JSON.stringify(req.body ?? {}) : undefined,
    });
    return (await r.json()) as T;
  };

  it('W03-08 & W01-09: enforces GET-only POST denial, runs Meta async insights create/poll/paginate to PG16, and reconciles exact decimals against native CSV', async () => {
    const { ws, admin } = await seedAdmin();
    const rec = new PgCrossRouteReconcilerStore(db);
    const route = makeRoute(ws, 'meta-ads', 'act_9001');

    // GET-only grant MUST refuse async POST fail-closed (403)
    await expect(executeMetaAsyncInsightsReport({
      actor: admin, route, reconciler: rec, baseOrigin: loopbackBase,
      grantedOperations: ['get_read_only'], partitionStart: '2026-12-15', partitionEnd: '2026-12-15',
      accountTimezone: 'Asia/Ho_Chi_Minh', level: 'campaign', meteredFetch: httpFetcher,
    })).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });

    // W03: missing timezone, missing grain, or missing date MUST fail closed (no silent UTC/campaign default!)
    await expect(executeMetaAsyncInsightsReport({
      actor: admin, route, reconciler: rec, baseOrigin: loopbackBase,
      grantedOperations: ['async_report_task'], partitionStart: '2026-12-15', partitionEnd: '2026-12-15',
      accountTimezone: '', level: 'campaign', meteredFetch: httpFetcher,
    })).rejects.toMatchObject({ code: 'ASYNC_REPORT_TIMEZONE_REQUIRED', status: 400 });
    await expect(executeMetaAsyncInsightsReport({
      actor: admin, route, reconciler: rec, baseOrigin: loopbackBase,
      grantedOperations: ['async_report_task'], partitionStart: '2026-12-15', partitionEnd: '2026-12-15',
      accountTimezone: 'Asia/Ho_Chi_Minh', level: '' as 'campaign', meteredFetch: httpFetcher,
    })).rejects.toMatchObject({ code: 'ASYNC_REPORT_GRAIN_REQUIRED', status: 400 });

    metaPollCount = 0;
    const outcome = await executeMetaAsyncInsightsReport({
      actor: admin, route, reconciler: rec, baseOrigin: loopbackBase,
      grantedOperations: ['get_read_only', 'async_report_task'], partitionStart: '2026-12-15', partitionEnd: '2026-12-15',
      accountTimezone: 'Asia/Ho_Chi_Minh', level: 'campaign', meteredFetch: httpFetcher,
    });
    expect(outcome).toMatchObject({ provider: 'meta-ads', taskId: 'meta-run-77', status: 'COMPLETED', pollsUsed: 2, rowsAcquired: 2, rowsPersisted: 2, leadsCreated: 0 });

    const r1 = await rec.getRecord(admin, 'meta-ads|ads_reporting_observation|act_9001|async:campaign:cmp-m1:2026-12-15:2026-12-15');
    const r2 = await rec.getRecord(admin, 'meta-ads|ads_reporting_observation|act_9001|async:campaign:cmp-m2:2026-12-15:2026-12-15');
    expect(r1?.resolvedFields.accountTimezone).toBe('Asia/Ho_Chi_Minh');
    expect(r1?.resolvedFields.reportGrain).toBe('campaign');
    const nativeCsv = [
      'date,campaign_id,currency,spend,impressions,clicks,conversions',
      '2026-12-15,cmp-m1,VND,1500000.50,25000,410,12',
      '2026-12-15,cmp-m2,VND,750000.25,12000,190,5',
    ].join('\n');
    const report = compareNativeCsvAgainstNorthStart(parseNativeAdsExportCsv(nativeCsv), [
      { date: '2026-12-15', entityId: 'cmp-m1', currency: 'VND', spend: String(r1?.resolvedFields.spend), impressions: String(r1?.resolvedFields.impressions), clicks: String(r1?.resolvedFields.clicks), conversions: String(r1?.resolvedFields.conversions) },
      { date: '2026-12-15', entityId: 'cmp-m2', currency: 'VND', spend: String(r2?.resolvedFields.spend), impressions: String(r2?.resolvedFields.impressions), clicks: String(r2?.resolvedFields.clicks), conversions: String(r2?.resolvedFields.conversions) },
    ]);
    expect(report.reconciledExact).toBe(true);
    expect(report.nativeSpendTotalByCurrency.VND).toBe('2250000.75');
    expect(report.spendDeltaByCurrency.VND).toBe('0');
  });

  it('W04-07, W04-08 & W04-10: enforces POST gating on TikTok async report & lead task download, masks lead PII, creates 0 Leads, and verifies v1.3/v2.0 + 4 campaign families', async () => {
    const { ws, admin } = await seedAdmin();
    const rec = new PgCrossRouteReconcilerStore(db);
    const route = makeRoute(ws, 'tiktok-ads', '77001');

    // GET-only refuses BOTH async report & lead task POSTs
    await expect(executeTikTokAsyncReportTask({
      actor: admin, route, reconciler: rec, baseOrigin: loopbackBase,
      grantedOperations: ['get_read_only'], partitionStart: '2026-12-15', partitionEnd: '2026-12-15',
      accountTimezone: 'Asia/Ho_Chi_Minh', reportGrain: 'campaign', meteredFetch: httpFetcher,
    })).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });
    await expect(executeTikTokLeadTaskDownload({
      actor: admin, route, reconciler: rec, baseOrigin: loopbackBase, pageId: 'tt-pg-1',
      grantedOperations: ['get_read_only'], meteredFetch: httpFetcher,
    })).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });

    // W04: missing timezone or grain MUST fail closed
    await expect(executeTikTokAsyncReportTask({
      actor: admin, route, reconciler: rec, baseOrigin: loopbackBase,
      grantedOperations: ['async_report_task'], partitionStart: '2026-12-15', partitionEnd: '2026-12-15',
      accountTimezone: 'Invalid/Zone', reportGrain: 'campaign', meteredFetch: httpFetcher,
    })).rejects.toMatchObject({ code: 'ASYNC_REPORT_TIMEZONE_INVALID', status: 400 });

    // Authorized TikTok Async Report executes cleanly into PG16 preserving explicit timezone & grain
    tiktokPollCount = 0;
    const asyncRes = await executeTikTokAsyncReportTask({
      actor: admin, route, reconciler: rec, baseOrigin: loopbackBase,
      grantedOperations: ['async_report_task'], partitionStart: '2026-12-15', partitionEnd: '2026-12-15',
      accountTimezone: 'Asia/Ho_Chi_Minh', reportGrain: 'campaign', meteredFetch: httpFetcher,
    });
    expect(asyncRes).toMatchObject({ provider: 'tiktok-ads', taskId: 'tt-task-88', status: 'COMPLETED', pollsUsed: 2, rowsPersisted: 1, leadsCreated: 0 });
    const ttRec = await rec.getRecord(admin, 'tiktok-ads|ads_reporting_observation|77001|async:campaign:7701:2026-12-15:2026-12-15');
    expect(ttRec?.resolvedFields.accountTimezone).toBe('Asia/Ho_Chi_Minh');
    expect(ttRec?.resolvedFields.reportGrain).toBe('campaign');

    // Authorized TikTok Lead Task Download masks PII and creates 0 commercial Leads
    const leadRes = await executeTikTokLeadTaskDownload({
      actor: admin, route, reconciler: rec, baseOrigin: loopbackBase, pageId: 'tt-pg-1',
      grantedOperations: ['lead_task_create'], allowContactPii: false, meteredFetch: httpFetcher,
    });
    expect(leadRes).toMatchObject({ taskId: 'tt-lead-task-99', status: 'COMPLETED', rowsPersisted: 1, leadsCreated: 0 });
    expect(leadRes.maskedPiiPathsCount).toBeGreaterThanOrEqual(2);
    const leadsInDb = await db.query<{ c: string }>('SELECT count(*)::text AS c FROM lead WHERE workspace_id = $1', [ws]);
    expect(Number(leadsInDb.rows[0].c)).toBe(0);

    // W04-10: v1.3 refuses v2.0 reporting subscription; all 4 families classified distinctly
    expect(() => assertTikTokVersionCompatibility('v1.3', 'reporting_subscription')).toThrow();
    expect(assertTikTokVersionCompatibility('v2.0', 'reporting_subscription').reportingSubscriptionPath).toBe('/open_api/v2.0/report/subscription/create/');
    expect(normalizeTikTokNativeEntity({ campaign_id: '101', campaign_name: 'Std' }, '77001').family).toBe('STANDARD');
    expect(normalizeTikTokNativeEntity({ campaign_id: '102', is_smart_performance_campaign: true }, '77001').family).toBe('SMART_PLUS');
    expect(normalizeTikTokNativeEntity({ campaign_id: '103', ad_id: '203', tiktok_item_id: '720001' }, '77001').family).toBe('SPARK');
    expect(normalizeTikTokNativeEntity({ campaign_id: '104', store_id: '8801', roas_bid: '3.5' }, '77001').family).toBe('GMV_MAX');
  });
});
