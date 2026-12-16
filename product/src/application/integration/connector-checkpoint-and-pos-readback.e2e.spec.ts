import { randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { AuthContext } from '../../ports/auth';
import type { AdsReportingObservation, AdsReportingObservationInput, AdsReportingProjection, AdsReportingStore } from '../../ports/ads-reporting';
import { AesGcmCredentialBroker } from '../../ports/connector-credential-crypto';
import { InMemoryConnectorCheckpointStore } from '../../ports/connector-destination';
import { InMemoryPosOrderObservationStore, POS_ORDER_REVENUE_TRUTH_NOTICE } from '../../ports/pos-order-observation';
import type { SourceConnection } from '../../ports/source-observation';
import { AdsReportingController } from '../../api/ads-reporting.controller';
import { PosOrderContextController } from '../../api/pos-order-context.controller';
import { AdsConnectorDestinationBridge } from './ads-connector-destination.bridge';
import { GoogleAdsOAuthConnectorService } from './google-ads-oauth-connector.service';
import { MetaAdsOAuthConnectorService } from './meta-ads-oauth-connector.service';
import { PancakePosConnectorService } from './pancake-pos-connector.service';
import { PancakePosDestinationBridge } from './pancake-pos-destination.bridge';
import { TikTokAdsConnectorService } from './tiktok-ads-connector.service';

const ADMIN: AuthContext = { workspaceId: 'ws-sync', userId: 'u-admin', role: 'admin', isDemo: false };
const SYNTHETIC_RUNTIME = () => ({ deploymentMode: 'test' as const, providerExecutionMode: 'synthetic' as const, liveProvidersAuthorized: false });

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function createSourceStub() {
  let seq = 0;
  const connections = new Map<string, SourceConnection>();
  const intakeSpy = vi.fn();
  return {
    connections,
    intakeSpy,
    port: {
      async createConnection(ctx: AuthContext, input: Pick<SourceConnection, 'provider' | 'route' | 'pageId'>): Promise<SourceConnection> {
        seq += 1;
        const conn: SourceConnection = {
          id: `20000000-0000-4000-8000-${String(seq).padStart(12, '0')}`,
          workspaceId: ctx.workspaceId,
          provider: input.provider,
          route: input.route,
          pageId: input.pageId,
          status: 'active',
          health: 'SYNTHETIC_ONLY',
        };
        connections.set(conn.id, conn);
        return conn;
      },
      async connection(ctx: AuthContext, id: string): Promise<SourceConnection> {
        const found = connections.get(id);
        if (!found || found.workspaceId !== ctx.workspaceId) throw Object.assign(new Error('CONNECTION_NOT_FOUND'), { code: 'CONNECTION_NOT_FOUND' });
        return found;
      },
      async revokeConnection(ctx: AuthContext, id: string): Promise<SourceConnection> {
        const found = connections.get(id)!;
        const revoked: SourceConnection = { ...found, status: 'revoked' };
        connections.set(id, revoked);
        return revoked;
      },
      intake: intakeSpy,
    },
  };
}

function createRevisionAwareAdsStore() {
  const observations: AdsReportingObservation[] = [];
  const deliveries = new Set<string>();
  const revisions = new Map<string, { revision: number; metrics: Record<string, unknown>; contextDigest: Record<string, unknown> }>();

  const store: AdsReportingStore = {
    async record(input: AdsReportingObservationInput) {
      const existing = observations.find((o) =>
        o.workspaceId === input.workspaceId && o.connectionId === input.connectionId &&
        o.nativeResourceId === input.nativeResourceId && o.periodStart === input.periodStart &&
        o.periodEnd === input.periodEnd && JSON.stringify(o.dimensions) === JSON.stringify(input.dimensions));
      if (existing) {
        const latest = revisions.get(existing.id);
        return latest ? { ...existing, metrics: latest.metrics } : existing;
      }
      const created: AdsReportingObservation = { ...input, id: `obs-${observations.length + 1}`, observedAt: '2026-12-09T07:00:00.000Z' };
      observations.push(created);
      return created;
    },
    async recordDelivery(_obsId, workspaceId, nativeDeliveryId) {
      const key = `${workspaceId}:${nativeDeliveryId}`;
      const duplicate = deliveries.has(key);
      deliveries.add(key);
      return { duplicate };
    },
    async revise(observationId, metrics, contextDigest) {
      const base = observations.find((o) => o.id === observationId)!;
      const prior = revisions.get(observationId);
      const conflict = JSON.stringify(base.contextDigest) !== JSON.stringify(contextDigest);
      const currentMetrics = prior?.metrics ?? base.metrics;
      if (JSON.stringify(currentMetrics) === JSON.stringify(metrics)) {
        return { revision: prior?.revision ?? 0, conflict };
      }
      const nextRev = (prior?.revision ?? 0) + 1;
      revisions.set(observationId, { revision: nextRev, metrics, contextDigest });
      return { revision: nextRev, conflict };
    },
    async list(workspaceId, options = {}): Promise<readonly AdsReportingProjection[]> {
      return observations
        .filter((o) => o.workspaceId === workspaceId && (!options.provider || o.provider === options.provider))
        .map((o) => {
          const latest = revisions.get(o.id);
          return { ...o, latestMetrics: latest?.metrics ?? o.metrics, revision: latest?.revision ?? 0, freshness: 'current' as const };
        });
    },
  };
  return { store, observations, revisions };
}

describe('§13 Real Connector Checkpoint Incremental Sync, Pagination, Revisions, Fencing & POS Readback E2E', () => {
  let server: Server;
  let loopbackOrigin = '';
  let metaScenario: 'paginated_initial' | 'revised_correction' | 'malformed_batch' | 'delayed_for_fence' = 'paginated_initial';
  const metaRequests: Array<{ timeRange: string | null; after: string | null }> = [];
  const googleQueries: Array<{ query: string; pageToken: string | null }> = [];
  const tiktokRequests: Array<{ startDate: string | null; endDate: string | null; page: string | null }> = [];
  const posRequests: Array<{
    resource: string; updateStatus: string | null; startDateTime: string | null; endDateTime: string | null; pageNumber: string | null;
  }> = [];

  beforeAll(async () => {
    server = createServer(async (req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      const body = await readBody(req);
      const sendJson = (status: number, payload: unknown) => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(payload));
      };

      // Meta probe + paginated/revised/malformed insights
      if (req.method === 'GET' && url.pathname.endsWith('/campaigns')) {
        return sendJson(200, { data: [{ id: 'mc-1', name: 'Launch V1', status: 'ACTIVE' }] });
      }
      if (req.method === 'GET' && url.pathname.endsWith('/insights')) {
        const after = url.searchParams.get('after');
        metaRequests.push({ timeRange: url.searchParams.get('time_range'), after });
        if (metaScenario === 'delayed_for_fence') {
          await new Promise((r) => setTimeout(r, 80));
          return sendJson(200, {
            data: [{ campaign_id: 'mc-1', campaign_name: 'Launch V1', date_start: '2026-12-07', date_stop: '2026-12-07', account_currency: 'USD', impressions: '100', clicks: '10', spend: '100.00' }],
          });
        }
        if (metaScenario === 'malformed_batch') {
          return sendJson(200, {
            data: [
              { campaign_id: 'mc-good', campaign_name: 'Valid Row', date_start: '2026-12-09', date_stop: '2026-12-09', account_currency: 'USD', impressions: '200', clicks: '5', spend: '25.00' },
              { campaign_id: 'mc-bad-neg', date_start: '2026-12-09', date_stop: '2026-12-09', account_currency: 'USD', impressions: '100', spend: '-10.00' },
              { campaign_id: 'mc-bad-date', date_start: '2026-99-99', date_stop: '2026-12-09', account_currency: 'USD', impressions: '100', spend: '5.00' },
            ],
          });
        }
        if (metaScenario === 'revised_correction') {
          return sendJson(200, {
            data: [
              { campaign_id: 'mc-1', campaign_name: 'Launch V2 Renamed', date_start: '2026-12-07', date_stop: '2026-12-07', account_currency: 'USD', impressions: '140', clicks: '18', spend: '145.50' },
              { campaign_id: 'mc-2', campaign_name: 'Retarget P2', date_start: '2026-12-07', date_stop: '2026-12-07', account_currency: 'USD', impressions: '220', clicks: '11', spend: '55.00' },
            ],
          });
        }
        if (!after) {
          return sendJson(200, {
            data: [{ campaign_id: 'mc-1', campaign_name: 'Launch V1', date_start: '2026-12-06', date_stop: '2026-12-06', account_currency: 'USD', impressions: '90', clicks: '6', spend: '40.00' }],
            paging: { cursors: { after: 'meta-cur-p2' }, next: `${loopbackOrigin}${url.pathname}?after=meta-cur-p2` },
          });
        }
        return sendJson(200, {
          data: [
            { campaign_id: 'mc-1', campaign_name: 'Launch V1', date_start: '2026-12-07', date_stop: '2026-12-07', account_currency: 'USD', impressions: '100', clicks: '10', spend: '100.00' },
            { campaign_id: 'mc-2', campaign_name: 'Retarget P2', date_start: '2026-12-07', date_stop: '2026-12-07', account_currency: 'USD', impressions: '220', clicks: '11', spend: '55.00' },
          ],
          paging: {},
        });
      }

      // Google Ads GAQL (probe + paginated search)
      if (req.method === 'POST' && url.pathname.endsWith('/googleAds:search')) {
        const parsed = JSON.parse(body) as { query: string; pageToken?: string };
        if (parsed.query.includes('LIMIT 1')) {
          return sendJson(200, { results: [{ campaign: { id: 'gc-1', name: 'Search', status: 'ENABLED' } }] });
        }
        googleQueries.push({ query: parsed.query, pageToken: parsed.pageToken ?? null });
        if (!parsed.pageToken) {
          return sendJson(200, {
            results: [{ campaign: { id: 'gc-1', name: 'Search P1', status: 'ENABLED' }, segments: { date: '2026-12-06' }, customer: { currencyCode: 'USD', timeZone: 'UTC' }, metrics: { impressions: '500', clicks: '20', costMicros: '20000000' } }],
            nextPageToken: 'gads-token-2',
          });
        }
        return sendJson(200, {
          results: [{ campaign: { id: 'gc-2', name: 'Search P2', status: 'ENABLED' }, segments: { date: '2026-12-07' }, customer: { currencyCode: 'USD', timeZone: 'UTC' }, metrics: { impressions: '700', clicks: '35', costMicros: '35000000' } }],
        });
      }

      // TikTok probe + paginated integrated report
      if (req.method === 'GET' && url.pathname === '/open_api/v1.3/campaign/get/') {
        return sendJson(200, { code: 0, data: { list: [{ campaign_id: 'tc-1', campaign_name: 'TikTok Probe' }] } });
      }
      if (req.method === 'GET' && url.pathname === '/open_api/v1.3/report/integrated/get/') {
        const page = url.searchParams.get('page');
        tiktokRequests.push({ startDate: url.searchParams.get('start_date'), endDate: url.searchParams.get('end_date'), page });
        if (!page || page === '1') {
          return sendJson(200, {
            code: 0,
            data: {
              currency: 'VND', timezone: 'Asia/Ho_Chi_Minh', page_info: { page: 1, total_page: 2 },
              list: [{ dimensions: { campaign_id: 'tc-1', stat_time_day: '2026-12-06 00:00:00' }, metrics: { impressions: '300', clicks: '12', spend: '150000' } }],
            },
          });
        }
        return sendJson(200, {
          code: 0,
          data: {
            currency: 'VND', timezone: 'Asia/Ho_Chi_Minh', page_info: { page: 2, total_page: 2 },
            list: [{ dimensions: { campaign_id: 'tc-2', stat_time_day: '2026-12-07 00:00:00' }, metrics: { impressions: '400', clicks: '18', spend: '210000' } }],
          },
        });
      }

      // Pancake POS orders (probe + paginated orders) + customers
      if (req.method === 'GET' && url.pathname === '/api/v1/shops/shop-501/orders') {
        if (url.searchParams.get('page_size') === '1') return sendJson(200, { success: true, data: [] });
        const pageNum = url.searchParams.get('page_number');
        posRequests.push({
          resource: 'orders',
          updateStatus: url.searchParams.get('updateStatus'),
          startDateTime: url.searchParams.get('startDateTime'),
          endDateTime: url.searchParams.get('endDateTime'),
          pageNumber: pageNum,
        });
        if (!pageNum || pageNum === '1') {
          return sendJson(200, {
            success: true, page_number: 1, total_pages: 2,
            data: [
              { id: 'pos-ord-1', status_name: 'paid', total_price: 1500000, currency: 'VND', is_paid: true, customer_id: 'pos-cust-1', customer_name: 'Nguyen An', line_items: [{ sku: 'SKU-A', product_name: 'Goi Co Ban', quantity: 1, unit_price: 1500000 }], updated_at: '2026-12-08T09:00:00.000Z' },
              { id: 'pos-ord-2', status_name: 'refunded', total_price: 500000, refund_amount: 500000, currency: 'VND', customer_id: 'pos-cust-2', customer_name: 'Tran Binh', updated_at: '2026-12-08T10:00:00.000Z' },
            ],
          });
        }
        return sendJson(200, {
          success: true, page_number: 2, total_pages: 2,
          data: [
            { id: 'pos-ord-3', status_name: 'new', total_price: 900000, currency: 'VND', customer_id: 'pos-cust-3', customer_name: 'Le Cuong', updated_at: '2026-12-08T11:30:00.000Z' },
          ],
        });
      }
      if (req.method === 'GET' && url.pathname === '/api/v1/shops/shop-501/customers') {
        posRequests.push({
          resource: 'customers', updateStatus: null, startDateTime: null, endDateTime: null, pageNumber: url.searchParams.get('page_number'),
        });
        return sendJson(200, { success: true, page_number: 1, total_pages: 1, data: [{ id: 'pos-cust-1' }, { id: 'pos-cust-2' }] });
      }

      return sendJson(404, { error: `unhandled ${req.method} ${url.pathname}` });
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address() as AddressInfo;
    loopbackOrigin = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('proves checkpoint-driven next requests, multi-page pagination, metric revisions + rename dedup, lease fencing, malformed quarantine, restart resume & revocation across Ads connectors', async () => {
    const nowDate = new Date('2026-12-09T07:00:00.000Z');
    const source = createSourceStub();
    const broker = new AesGcmCredentialBroker(randomBytes(32), () => nowDate);
    const { store: adsStore, observations } = createRevisionAwareAdsStore();
    const checkpoints = new InMemoryConnectorCheckpointStore(() => nowDate);
    const adsBridge = new AdsConnectorDestinationBridge(adsStore, checkpoints);
    const adsController = new AdsReportingController({ resolve: () => ADMIN }, { listPage: async (workspaceId, options) => ({ items: await adsStore.list(workspaceId, options), nextCursor: null }) });

    const makeMeta = () => new MetaAdsOAuthConnectorService(source.port, broker, undefined, SYNTHETIC_RUNTIME, () => nowDate, null, adsBridge);
    const googleConnector = new GoogleAdsOAuthConnectorService(source.port, broker, undefined, SYNTHETIC_RUNTIME, () => nowDate, null, adsBridge);
    const tiktokConnector = new TikTokAdsConnectorService(source.port, broker, undefined, SYNTHETIC_RUNTIME, () => nowDate, null, adsBridge);

    // 1) META: Cold-start paginated sync (2 pages -> 3 rows) -> commits durable checkpoint
    metaScenario = 'paginated_initial';
    const metaConn = await makeMeta().validateAndConnect(ADMIN, { adAccountId: 'act_2001', accessToken: 'meta-tok-12345678', baseUrl: loopbackOrigin });
    const metaSync1 = await makeMeta().syncCampaigns(ADMIN, metaConn.connectionId, { limit: 20, lookbackDays: 2 });
    expect(metaSync1.campaignsCount).toBe(3);
    expect(metaSync1.persistence).toMatchObject({ recordsPersisted: 3, newlyAdmitted: 3, checkpointAdvanced: true, cursorWatermark: 'meta-ads:period:2026-12-07' });
    expect(metaRequests[0]).toEqual({ timeRange: null, after: null });
    expect(metaRequests[1]).toEqual({ timeRange: null, after: 'meta-cur-p2' });

    // 2) META: Correction window sync -> sends resumed `time_range` from checkpoint, revises spend + renames campaign WITHOUT duplicating spend!
    metaScenario = 'revised_correction';
    const metaSync2 = await makeMeta().syncCampaigns(ADMIN, metaConn.connectionId, { limit: 20, lookbackDays: 2 });
    expect(metaRequests[2].timeRange).toBe(JSON.stringify({ since: '2026-12-05', until: '2026-12-09' }));
    expect(metaSync2.persistence).toMatchObject({ revisedObservations: 1, duplicates: 1, recordsPersisted: 2, checkpointAdvanced: true });
    expect(observations.filter((o) => o.provider === 'meta-ads')).toHaveLength(3); // ZERO duplicate rows on rename + metric revision!

    // Ads Workspace readback returns the latest revised spend (145.5) and revision=1!
    const adsReadback = await adsController.list({}, { provider: 'meta-ads' });
    const revisedRow = adsReadback.items.find((i) => i.nativeResourceId === 'act_2001/campaigns/mc-1' && i.periodStart === '2026-12-07')!;
    expect(revisedRow.latestMetrics).toMatchObject({ spend: 145.5, clicks: 18, impressions: 140 });
    expect(revisedRow.revision).toBe(1);
    expect(adsReadback.attribution).toBe('UNKNOWN');

    // 3) META: Malformed reporting rows are accounted & BLOCK completeness watermark advancement!
    metaScenario = 'malformed_batch';
    const malformedSync = await makeMeta().syncCampaigns(ADMIN, metaConn.connectionId, { limit: 20, lookbackDays: 2 });
    expect(malformedSync.persistence).toMatchObject({
      validReportingRows: 1, invalidReportingRows: 2, quarantinedRows: 2,
      syncOutcome: 'partial_persistence', checkpointAdvanced: false, cursorWatermark: null,
    });
    expect(await adsBridge.readCheckpointWatermark(ADMIN.workspaceId, metaConn.connectionId, 'meta-ads-oauth', 'act_2001')).toBe('meta-ads:period:2026-12-07');

    // 4) META: Lease fencing prevents concurrent overlapping sync on same (workspace, connection, stream)
    metaScenario = 'delayed_for_fence';
    const [firstLeaseRun, secondLeaseRun] = await Promise.allSettled([
      makeMeta().syncCampaigns(ADMIN, metaConn.connectionId, { leaseOwner: 'worker-A' }),
      new Promise((r) => setTimeout(r, 15)).then(() => makeMeta().syncCampaigns(ADMIN, metaConn.connectionId, { leaseOwner: 'worker-B' })),
    ]);
    expect(firstLeaseRun.status).toBe('fulfilled');
    expect(secondLeaseRun.status).toBe('rejected');
    expect((secondLeaseRun as PromiseRejectedResult).reason).toMatchObject({ code: 'CHECKPOINT_LEASE_CONFLICT', status: 409 });

    // 5) META: Simulated process restart (new connector + bridge instances over persisted store) -> resumes cleanly with zero duplicates, then revocation stops sync fail-closed!
    metaScenario = 'revised_correction';
    const restartedBridge = new AdsConnectorDestinationBridge(adsStore, checkpoints);
    const restartedMeta = new MetaAdsOAuthConnectorService(source.port, broker, undefined, SYNTHETIC_RUNTIME, () => nowDate, null, restartedBridge);
    const resumed = await restartedMeta.syncCampaigns(ADMIN, metaConn.connectionId, { lookbackDays: 2 });
    expect(resumed.persistence).toMatchObject({ newlyAdmitted: 0, duplicates: 2, syncOutcome: 'replayed_no_new_records' });
    const reqCountBeforeRevoke = metaRequests.length;
    await restartedMeta.revoke(ADMIN, metaConn.connectionId);
    await expect(restartedMeta.syncCampaigns(ADMIN, metaConn.connectionId)).rejects.toMatchObject({ code: 'CONNECTION_REVOKED', status: 409 });
    expect(metaRequests.length).toBe(reqCountBeforeRevoke);

    // 6) GOOGLE ADS: Multi-page GAQL pagination + checkpoint-driven finite `segments.date BETWEEN` on 2nd sync
    const gConn = await googleConnector.validateAndConnect(ADMIN, {
      customerId: '1234567890', developerToken: 'dev-tok-12345678', accessToken: 'g-tok-12345678', baseUrl: loopbackOrigin,
    });
    const gSync1 = await googleConnector.syncCampaigns(ADMIN, gConn.connectionId, { lookbackDays: 2 });
    expect(gSync1.campaignsCount).toBe(2);
    expect(gSync1.persistence).toMatchObject({ recordsPersisted: 2, cursorWatermark: 'google-ads:period:2026-12-07' });
    expect(googleQueries[0].pageToken).toBeNull();
    expect(googleQueries[1].pageToken).toBe('gads-token-2');
    await googleConnector.syncCampaigns(ADMIN, gConn.connectionId, { lookbackDays: 2 });
    expect(googleQueries[2].query).toContain("WHERE segments.date BETWEEN '2026-12-05' AND '2026-12-09'");
    expect(googleQueries[2].query).toContain('PARAMETERS omit_unselected_resource_names=true');

    // 7) TIKTOK ADS: Multi-page integrated report + checkpoint-driven `start_date` on 2nd sync
    const ttConn = await tiktokConnector.validateAndConnect(ADMIN, {
      advertiserId: '700123', accessToken: 'tt-tok-12345678', baseUrl: loopbackOrigin,
    });
    const ttSync1 = await tiktokConnector.syncCampaigns(ADMIN, ttConn.connectionId, { lookbackDays: 2 });
    expect(ttSync1.campaignsCount).toBe(2);
    expect(ttSync1.persistence).toMatchObject({ recordsPersisted: 2, cursorWatermark: 'tiktok-ads:period:2026-12-07' });
    expect(tiktokRequests[1].page).toBe('2');
    await tiktokConnector.syncCampaigns(ADMIN, ttConn.connectionId, { lookbackDays: 2 });
    expect(tiktokRequests[2].startDate).toBe('2026-12-05');
  });

  it('syncs paginated Pancake POS orders into typed pos_order_observation, advances updated_at checkpoint, serves POS readback distinctly from Verified Revenue, and creates ZERO conversations/Leads/Attention', async () => {
    const nowDate = new Date('2026-12-09T07:30:00.000Z');
    const source = createSourceStub();
    const broker = new AesGcmCredentialBroker(randomBytes(32), () => nowDate);
    const posStore = new InMemoryPosOrderObservationStore(() => nowDate);
    const checkpoints = new InMemoryConnectorCheckpointStore(() => nowDate);
    const posBridge = new PancakePosDestinationBridge(posStore, checkpoints);
    const posConnector = new PancakePosConnectorService(source.port, broker, undefined, SYNTHETIC_RUNTIME, () => nowDate, posBridge);
    const posReadController = new PosOrderContextController({ resolve: () => ADMIN }, posStore);

    const conn = await posConnector.validateAndConnect(ADMIN, {
      shopId: 'shop-501', posApiKey: 'pos-key-12345678', baseUrl: loopbackOrigin,
    });
    const sync1 = await posConnector.syncShopContext(ADMIN, conn.connectionId, { limit: 20 });
    expect(sync1).toMatchObject({
      ordersCount: 3,
      customersCount: 2,
      recordsPersisted: 3,
      newlyAdmitted: 3,
      revenueAutoVerified: false,
      revenueStatus: 'UNVERIFIED_ORDER_OBSERVATION',
      verifiedRevenueMutated: false,
      posWritesAttempted: 0,
      cursorWatermark: '2026-12-08T11:30:00.000Z',
    });
    expect(posRequests.some((r) => r.resource === 'orders' && r.pageNumber === '2')).toBe(true);

    // Second sync sends persisted checkpoint via documented updateStatus=updated_at + Unix-second startDateTime/endDateTime
    const sync2 = await posConnector.syncShopContext(ADMIN, conn.connectionId, { limit: 20 });
    const expectedStart = String(Math.floor(Date.parse('2026-12-08T11:30:00.000Z') / 1000));
    const expectedEnd = String(Math.floor(Date.parse('2026-12-09T07:30:00.000Z') / 1000));
    expect(posRequests.some((r) =>
      r.resource === 'orders'
      && r.updateStatus === 'updated_at'
      && r.startDateTime === expectedStart
      && r.endDateTime === expectedEnd,
    )).toBe(true);
    expect(sync2.persistence.duplicates).toBe(1);
    expect(sync2.persistence.newlyAdmitted).toBe(0);

    // Product POS read API returns order context, customer association, payment & refund observations strictly distinct from Verified Revenue
    const readback = await posReadController.listOrders({}, { shopId: 'shop-501' });
    expect(readback.verifiedRevenueMutated).toBe(false);
    expect(readback.revenueTruthNotice).toBe(POS_ORDER_REVENUE_TRUTH_NOTICE);
    expect(readback.items).toHaveLength(3);
    const byId = Object.fromEntries(readback.items.map((o) => [o.externalOrderId, o]));
    expect(byId['pos-ord-1']).toMatchObject({
      externalCustomerId: 'pos-cust-1', paymentStatus: 'UNVERIFIED_PAYMENT_OBSERVATION',
      totalAmountMinor: 1500000, verifiedRevenueMutated: false,
    });
    expect(byId['pos-ord-2']).toMatchObject({
      externalCustomerId: 'pos-cust-2', paymentStatus: 'UNVERIFIED_REFUND_OBSERVATION',
      refundAmountMinor: 500000, verifiedRevenueMutated: false,
    });
    expect(byId['pos-ord-3']).toMatchObject({
      externalCustomerId: 'pos-cust-3', paymentStatus: 'UNVERIFIED_ORDER_OBSERVATION',
      verifiedRevenueMutated: false,
    });

    // Hard boundary: ZERO unintended conversation, Lead, or Attention creation (source.intake never called!)
    expect(source.intakeSpy).not.toHaveBeenCalled();
    expect(sync1.persistence.receipts).toEqual([]);
  });
});
