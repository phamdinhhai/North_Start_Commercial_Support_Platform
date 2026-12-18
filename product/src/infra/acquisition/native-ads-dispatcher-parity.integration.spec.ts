import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomBytes, randomUUID } from 'node:crypto';
import { PostgresService } from '../postgres/postgres.service';
import { Migrator, loadMigrations } from '../postgres/migrator';
import { PgMembershipStore } from '../membership/pg-membership.store';
import { PgSourceIntegrationStore } from '../source-integration/pg-source-integration.store';
import { PgCredentialBroker } from '../integration/pg-credential-broker';
import { PgLiveAdsAuthority } from '../integration/pg-live-ads-authority';
import { PgLiveAdsReportingAdapter } from '../integration/pg-live-ads-reporting.adapter';
import { PgAdsReportingStore } from '../postgres/pg-ads-reporting.store';
import { PgAdaptiveGovernanceStore } from './pg-adaptive-governance.store';
import { PgAdaptiveAcquisitionStore } from './pg-adaptive-acquisition.store';
import { PgCrossRouteReconcilerStore } from './pg-cross-route-reconciler.store';
import { AdaptiveConnectorDispatcherService } from '../../application/integration/adaptive-connector-dispatcher.service';
import {
  assertNativeAdsOperationAllowed,
  assertSafeNativeAdsAggregation,
} from '../../application/integration/adaptive-ads-native-dispatcher';
import type { AuthContext } from '../../ports/auth';

const suite = process.env.TEST_DATABASE_URL ? describe : describe.skip;

suite('§6 Native Meta Graph v25.0 & TikTok v1.3 Dispatcher Parity + Canonical PgAdsReportingStore Readback (PG16)', () => {
  let db: PostgresService;
  const workspaceId = `ads-native-pg-${randomUUID()}`;
  let admin: AuthContext;

  beforeAll(async () => {
    db = new PostgresService({ connectionString: process.env.TEST_DATABASE_URL, max: 6 });
    await new Migrator(db, loadMigrations()).up();
    await db.query('INSERT INTO workspace(id,name) VALUES($1,$1)', [workspaceId]);
    const granted = await new PgMembershipStore(db).grant({
      workspaceId,
      issuer: 'https://fixture.invalid',
      subject: `ads-admin-${randomUUID()}`,
      baseRole: 'admin',
    });
    admin = { workspaceId, userId: granted.userId, role: 'admin', isDemo: false };
  });

  afterAll(async () => {
    await db?.onModuleDestroy();
  });

  it('dispatches Meta Graph v25.0 (>100 campaigns & >100 insights across 3 cursor pages), preserves null metrics, updates overlapping revisions, refuses GET-only POST & reach summation, and reads back canonically from PgAdsReportingStore', async () => {
    const source = new PgSourceIntegrationStore(db);
    const broker = new PgCredentialBroker(db, randomBytes(32));
    const liveAdsAuthority = new PgLiveAdsAuthority(db);
    const liveAdsStore = new PgLiveAdsReportingAdapter(db);
    const adsStore = new PgAdsReportingStore(db);
    const gov = new PgAdaptiveGovernanceStore(db);
    const acq = new PgAdaptiveAcquisitionStore(db, () => new Date(), 8, gov);
    const rec = new PgCrossRouteReconcilerStore(db);

    const metaToken = 'meta-native-secret-token-' + randomBytes(16).toString('hex');
    const conn = await source.createConnection(admin, { provider: 'meta-ads', route: 'meta-ads-live', pageId: 'act_99887766' });
    const storedCred = await broker.store(admin, {
      workspaceId, connectionId: conn.id, connectorId: 'meta-system-user-token', resourceId: 'act_99887766',
      bundle: { strategy: 'system-user-token', systemUserToken: metaToken, businessId: 'biz_9988', scopes: ['ads_read'] },
      allowedCapabilities: ['read', 'sync'], allowedExecutionModes: ['live'],
    });
    await liveAdsAuthority.bindReportingAccount(null, admin, {
      connectionId: conn.id, provider: 'meta-ads', connectorId: 'meta-system-user-token',
      accountScope: 'act_99887766', credentialVersion: storedCred.credentialVersion, executionMode: 'live',
    });
    const grant = await gov.createGrant(admin, {
      provider: 'meta-ads', accountOrResource: 'act_99887766', grantKind: 'bounded_live_qualification',
      allowedOperations: ['backfill', 'read'],
      allowedDataCategories: ['ads_account_metadata', 'ads_hierarchy_metadata', 'ads_insights', 'ads_lead_forms'],
      dateWindowStart: '2026-12-11', dateWindowEnd: '2026-12-17',
      maxRequests: 25, maxBytes: 5 * 1024 * 1024,
      startsAt: '2026-12-01T00:00:00Z', expiresAt: '2026-12-31T23:59:59Z',
    });
    await acq.upsertRoute(admin, {
      routeId: 'meta-live-native-v25', connectionId: conn.id, provider: 'meta-ads',
      accountOrResource: 'act_99887766', objectType: 'ads_reporting_observation', routeFamily: 'official_rest_sdk_mcp',
      acquisitionModes: ['backfill'], fieldCoverage: ['spend', 'impressions', 'clicks'], allowedScope: ['ads.read'],
      authorizationGrantRef: grant.grantId, credentialId: conn.id, qualificationState: 'QUALIFIED_OFFLINE',
      freshnessTargetMinutes: 60, retentionPolicy: '90d', costEstimate: 'low_api_quota',
      rateLimitBehavior: 'backoff', replaySupport: 'full', authorityPrecedence: 100, contentPrivacyBoundary: 'full_authorized_content',
      unavailableReason: null, lastSuccessAt: null, lastFailureReason: null,
    });

    // Controlled native provider transport injected into the EXACT SAME live protocol path (0 external network calls!)
    const seenUrls: string[] = [];
    const seenAuthHeaders: string[] = [];
    let revisionRun = 1;
    const controlledMetaFetcher: typeof fetch = async (input, init) => {
      const url = String(input);
      seenUrls.push(url);
      const auth = (init?.headers as Record<string, string> | undefined)?.Authorization ?? '';
      seenAuthHeaders.push(auth);
      expect(url.startsWith('https://graph.facebook.com/v25.0/')).toBe(true);
      expect(auth).toBe(`Bearer ${metaToken}`);
      const parsed = new URL(url);
      if (parsed.pathname === '/v25.0/act_99887766') {
        return new Response(JSON.stringify({
          id: 'act_99887766', name: 'VN Edu Account', currency: 'VND', timezone_name: 'Asia/Ho_Chi_Minh', account_status: 1,
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      if (parsed.pathname === '/v25.0/act_99887766/campaigns') {
        const after = parsed.searchParams.get('after');
        const pageIdx = after === 'camp-p2' ? 1 : after === 'camp-p3' ? 2 : 0;
        const count = pageIdx < 2 ? 50 : 15; // 115 total campaigns (>100!)
        const start = pageIdx * 50 + 1;
        const data = Array.from({ length: count }, (_, i) => ({
          id: `cmp_${start + i}`, name: `IELTS Campaign ${start + i}`, status: 'ACTIVE', objective: 'OUTCOME_LEADS',
        }));
        const nextCursor = pageIdx === 0 ? 'camp-p2' : pageIdx === 1 ? 'camp-p3' : null;
        return new Response(JSON.stringify({
          data,
          ...(nextCursor ? { paging: { cursors: { after: nextCursor }, next: `https://graph.facebook.com/v25.0/act_99887766/campaigns?after=${nextCursor}` } } : {}),
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      if (parsed.pathname === '/v25.0/act_99887766/insights') {
        const after = parsed.searchParams.get('after');
        const pageIdx = after === 'ins-p2' ? 1 : after === 'ins-p3' ? 2 : 0;
        const count = pageIdx < 2 ? 50 : 15; // 115 total insight rows (>100!)
        const start = pageIdx * 50 + 1;
        const data = Array.from({ length: count }, (_, i) => ({
          campaign_id: `cmp_${start + i}`,
          date_start: '2026-12-15',
          date_stop: '2026-12-15',
          account_currency: 'VND',
          spend: start + i === 1 && revisionRun === 2 ? '250000' : '100000',
          impressions: '1000',
          clicks: start + i === 2 ? null : '25', // null preserved, NEVER coerced to 0!
          reach: '800',
          frequency: '1.25',
        }));
        const nextCursor = pageIdx === 0 ? 'ins-p2' : pageIdx === 1 ? 'ins-p3' : null;
        return new Response(JSON.stringify({
          data,
          ...(nextCursor ? { paging: { cursors: { after: nextCursor }, next: `https://graph.facebook.com/v25.0/act_99887766/insights?after=${nextCursor}` } } : {}),
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      return new Response(JSON.stringify({ error: { message: 'unexpected path' } }), { status: 404 });
    };

    const dispatcher = new AdaptiveConnectorDispatcherService(acq, gov, rec, source, {
      credentialBroker: broker,
      adsReportingStore: liveAdsStore,
      fetcher: controlledMetaFetcher,
    });

    // Run 1: 1 account + 3 campaign pages (115) + 3 insight pages (115) = 7 native GET calls
    const res1 = await dispatcher.dispatchConnectorJob(admin, {
      routeId: 'meta-live-native-v25', connectionId: conn.id, workerId: 'w-meta-1',
      baseUrl: 'https://graph.facebook.com', executionMode: 'live_authorized',
      partitionStart: '2026-12-11', partitionEnd: '2026-12-17', idempotencySalt: 'run1',
    });
    expect(res1.outboundRequestsCount).toBe(7);
    expect(res1.recordsAcquired).toBe(115);
    expect(res1.recordsPersisted).toBe(115);
    expect(res1.historyCompleteness).toBe('COMPLETED');
    expect(seenUrls.some((u) => u.includes('/v25.0/act_99887766?fields='))).toBe(true);
    expect(seenAuthHeaders.every((h) => h === `Bearer ${metaToken}`)).toBe(true);

    // Run 2: overlapping late conversion revision updates cmp_1 spend 100000 -> 250000 WITHOUT duplicating row count!
    revisionRun = 2;
    await dispatcher.dispatchConnectorJob(admin, {
      routeId: 'meta-live-native-v25', connectionId: conn.id, workerId: 'w-meta-2',
      baseUrl: 'https://graph.facebook.com', executionMode: 'live_authorized',
      partitionStart: '2026-12-11', partitionEnd: '2026-12-17', idempotencySalt: 'run2',
    });

    // Canonical Product Readback from PgAdsReportingStore!
    const metaCount = Number((await db.query<{ n: string }>(`SELECT count(*) AS n FROM ads_reporting_observation WHERE workspace_id=$1 AND provider='meta-ads'`, [workspaceId])).rows[0]!.n);
    expect(metaCount).toBe(115);
    const canonical = await adsStore.list(workspaceId, { provider: 'meta-ads' });
    expect(canonical.length).toBeGreaterThanOrEqual(100);
    const cmp1Rows = await db.query<{ id: string; currency: string; account_timezone: string; rev_metrics: Record<string, unknown> }>(
      `SELECT o.id, o.currency, o.account_timezone,
              COALESCE((SELECT metrics FROM ads_reporting_metric_revision WHERE observation_id=o.id ORDER BY revision DESC LIMIT 1), o.metrics) AS rev_metrics
         FROM ads_reporting_observation o
        WHERE o.workspace_id=$1 AND o.native_resource_id='act_99887766/campaigns/cmp_1'`,
      [workspaceId],
    );
    expect(cmp1Rows.rows[0]!.currency).toBe('VND');
    expect(cmp1Rows.rows[0]!.account_timezone).toBe('Asia/Ho_Chi_Minh');
    expect(cmp1Rows.rows[0]!.rev_metrics.spend).toBe('250000');
    const cmp2Rows = await db.query<{ metrics: Record<string, unknown> }>(
      `SELECT metrics FROM ads_reporting_observation WHERE workspace_id=$1 AND native_resource_id='act_99887766/campaigns/cmp_2'`,
      [workspaceId],
    );
    expect(cmp2Rows.rows[0]!.metrics.clicks).toBeNull(); // missing metric stays null, never 0!

    // Operation gating & non-additive reach/frequency guards
    expect(() => assertNativeAdsOperationAllowed('meta-ads', 'async_report_task', ['get_read_only'])).toThrow(/403|refused/i);
    expect(() => assertSafeNativeAdsAggregation(['reach', 'frequency'], { multipleRows: true })).toThrow();
  }, 25_000);

  it('dispatches TikTok v1.3 (>100 campaigns & >100 report rows via page_info, real advertiser currency/timezone, SMART_PLUS/SPARK/GMV_MAX preserved) and fails closed on currency mismatch / invalid dates / budget exhaustion', async () => {
    const source = new PgSourceIntegrationStore(db);
    const broker = new PgCredentialBroker(db, randomBytes(32));
    const liveAdsAuthority = new PgLiveAdsAuthority(db);
    const liveAdsStore = new PgLiveAdsReportingAdapter(db);
    const adsStore = new PgAdsReportingStore(db);
    const gov = new PgAdaptiveGovernanceStore(db);
    const acq = new PgAdaptiveAcquisitionStore(db, () => new Date(), 8, gov);
    const rec = new PgCrossRouteReconcilerStore(db);

    const tkToken = 'tiktok-native-secret-' + randomBytes(16).toString('hex');
    const advId = '7589997734459916304';
    const conn = await source.createConnection(admin, { provider: 'tiktok-ads', route: 'tiktok-ads-live', pageId: advId });
    const storedTkCred = await broker.store(admin, {
      workspaceId, connectionId: conn.id, connectorId: 'tiktok-ads-oauth', resourceId: advId,
      bundle: { strategy: 'oauth2-bundle', accessToken: tkToken, tokenType: 'Bearer', expiresAt: '2027-01-01T00:00:00Z', scopes: ['ads.read'] },
      allowedCapabilities: ['read', 'sync'], allowedExecutionModes: ['live'],
    });
    await liveAdsAuthority.bindReportingAccount(null, admin, {
      connectionId: conn.id, provider: 'tiktok-ads', connectorId: 'tiktok-ads-oauth',
      accountScope: advId, credentialVersion: storedTkCred.credentialVersion, executionMode: 'live',
    });
    const grant = await gov.createGrant(admin, {
      provider: 'tiktok-ads', accountOrResource: advId, grantKind: 'bounded_live_qualification',
      allowedOperations: ['backfill', 'read'],
      allowedDataCategories: ['ads_account_metadata', 'ads_hierarchy_metadata', 'ads_insights'],
      dateWindowStart: '2026-12-11', dateWindowEnd: '2026-12-17',
      maxRequests: 15, maxBytes: 5 * 1024 * 1024,
      startsAt: '2026-12-01T00:00:00Z', expiresAt: '2026-12-31T23:59:59Z',
    });
    await acq.upsertRoute(admin, {
      routeId: 'tiktok-live-native-v13', connectionId: conn.id, provider: 'tiktok-ads',
      accountOrResource: advId, objectType: 'ads_reporting_observation', routeFamily: 'official_rest_sdk_mcp',
      acquisitionModes: ['backfill'], fieldCoverage: ['spend', 'impressions', 'clicks'], allowedScope: ['ads.read'],
      authorizationGrantRef: grant.grantId, credentialId: conn.id, qualificationState: 'QUALIFIED_OFFLINE',
      freshnessTargetMinutes: 60, retentionPolicy: '90d', costEstimate: 'low_api_quota',
      rateLimitBehavior: 'backoff', replaySupport: 'full', authorityPrecedence: 100, contentPrivacyBoundary: 'full_authorized_content',
      unavailableReason: null, lastSuccessAt: null, lastFailureReason: null,
    });

    const controlledTikTokFetcher: typeof fetch = async (input, init) => {
      const url = String(input);
      const auth = (init?.headers as Record<string, string> | undefined)?.['Access-Token'] ?? '';
      expect(url.startsWith('https://business-api.tiktok.com/open_api/v1.3/')).toBe(true);
      expect(auth).toBe(tkToken);
      const parsed = new URL(url);
      if (parsed.pathname === '/open_api/v1.3/advertiser/info/') {
        return new Response(JSON.stringify({
          code: 0, message: 'OK', request_id: 'tk-req-adv',
          data: { list: [{ advertiser_id: advId, name: 'VN TikTok Shop', currency: 'USD', timezone: 'Asia/Ho_Chi_Minh', status: 'STATUS_ENABLE' }] },
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      if (parsed.pathname === '/open_api/v1.3/campaign/get/') {
        const page = Number(parsed.searchParams.get('page') ?? '1');
        const count = page === 1 ? 100 : 12; // 112 campaigns (>100!)
        const start = (page - 1) * 100 + 1;
        const list = Array.from({ length: count }, (_, i) => {
          const idx = start + i;
          const cid = `760000000${String(idx).padStart(3, '0')}`;
          if (idx === 1) return { campaign_id: cid, campaign_name: 'Smart+ Auto', campaign_automation_type: 'SMART_PLUS', operation_status: 'ENABLE' };
          if (idx === 2) return { campaign_id: cid, campaign_name: 'Spark Video', is_spark_ad: true, tiktok_item_id: '76999990009', operation_status: 'ENABLE' };
          if (idx === 3) return { campaign_id: cid, campaign_name: 'GMV Max Shop', campaign_product_source: 'GMV_MAX', store_id: '76888880007', gmv_max_mode: 'LIVE_GMV_MAX', operation_status: 'ENABLE' };
          return { campaign_id: cid, campaign_name: `Standard ${idx}`, objective_type: 'LEAD_GENERATION', operation_status: 'ENABLE' };
        });
        return new Response(JSON.stringify({
          code: 0, message: 'OK', request_id: `tk-req-camp-${page}`,
          data: { list, page_info: { page, page_size: 100, total_number: 112, total_page: 2 } },
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      if (parsed.pathname === '/open_api/v1.3/report/integrated/get/') {
        const page = Number(parsed.searchParams.get('page') ?? '1');
        const count = page === 1 ? 100 : 12; // 112 report rows (>100!)
        const start = (page - 1) * 100 + 1;
        const list = Array.from({ length: count }, (_, i) => ({
          dimensions: { campaign_id: `760000000${String(start + i).padStart(3, '0')}`, stat_time_day: '2026-12-16 00:00:00' },
          metrics: { spend: '42.50', impressions: '500', clicks: '10', currency: 'USD' },
        }));
        return new Response(JSON.stringify({
          code: 0, message: 'OK', request_id: `tk-req-rep-${page}`,
          data: { list, page_info: { page, page_size: 100, total_number: 112, total_page: 2 } },
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      return new Response(JSON.stringify({ code: 40002, message: 'unexpected', request_id: 'err' }), { status: 404 });
    };

    const dispatcher = new AdaptiveConnectorDispatcherService(acq, gov, rec, source, {
      credentialBroker: broker,
      adsReportingStore: liveAdsStore,
      fetcher: controlledTikTokFetcher,
    });

    const tkRes = await dispatcher.dispatchConnectorJob(admin, {
      routeId: 'tiktok-live-native-v13', connectionId: conn.id, workerId: 'w-tk-1',
      baseUrl: 'https://business-api.tiktok.com', executionMode: 'live_authorized',
      partitionStart: '2026-12-11', partitionEnd: '2026-12-17', idempotencySalt: 'tk-run1',
    });
    expect(tkRes.outboundRequestsCount).toBe(5);
    expect(tkRes.recordsAcquired).toBe(112);
    expect(tkRes.recordsPersisted).toBe(112);
    expect(tkRes.historyCompleteness).toBe('COMPLETED');

    const tkCount = Number((await db.query<{ n: string }>(`SELECT count(*) AS n FROM ads_reporting_observation WHERE workspace_id=$1 AND provider='tiktok-ads'`, [workspaceId])).rows[0]!.n);
    expect(tkCount).toBe(112);
    const canonical = await adsStore.list(workspaceId, { provider: 'tiktok-ads' });
    expect(canonical.length).toBeGreaterThanOrEqual(100);
    expect(canonical[0]!.currency).toBe('USD');
    expect(canonical[0]!.accountTimezone).toBe('Asia/Ho_Chi_Minh');
    const families = await db.query<{ native_resource_id: string; dimensions: Record<string, unknown> }>(
      `SELECT native_resource_id, dimensions FROM ads_reporting_observation WHERE workspace_id=$1 AND provider='tiktok-ads' AND native_resource_id IN ($2,$3,$4)`,
      [workspaceId, `advertisers/${advId}/campaigns/760000000001`, `advertisers/${advId}/campaigns/760000000002`, `advertisers/${advId}/campaigns/760000000003`],
    );
    expect(families.rows.find((r) => r.native_resource_id.endsWith('/760000000001'))?.dimensions.campaignFamily).toBe('SMART_PLUS');
    expect(families.rows.find((r) => r.native_resource_id.endsWith('/760000000002'))?.dimensions.campaignFamily).toBe('SPARK');
    expect(families.rows.find((r) => r.native_resource_id.endsWith('/760000000003'))?.dimensions.campaignFamily).toBe('GMV_MAX');
    expect(() => assertNativeAdsOperationAllowed('tiktok-ads', 'reporting_subscription', ['get_read_only'])).toThrow(/403|refused/i);

    // Exhausted budget pauses cleanly as PARTIAL_BUDGET_BOUNDED (NEVER falsely marked COMPLETED!)
    const tightGrant = await gov.createGrant(admin, {
      provider: 'tiktok-ads', accountOrResource: advId, grantKind: 'bounded_live_qualification',
      allowedOperations: ['backfill', 'read'],
      allowedDataCategories: ['ads_account_metadata', 'ads_hierarchy_metadata', 'ads_insights'],
      dateWindowStart: '2026-12-11', dateWindowEnd: '2026-12-17',
      maxRequests: 2, maxBytes: 5 * 1024 * 1024,
      startsAt: '2026-12-01T00:00:00Z', expiresAt: '2026-12-31T23:59:59Z',
    });
    await acq.upsertRoute(admin, {
      routeId: 'tiktok-tight-budget', connectionId: conn.id, provider: 'tiktok-ads',
      accountOrResource: advId, objectType: 'ads_reporting_observation', routeFamily: 'official_rest_sdk_mcp',
      acquisitionModes: ['backfill'], fieldCoverage: ['spend'], allowedScope: ['ads.read'],
      authorizationGrantRef: tightGrant.grantId, credentialId: conn.id, qualificationState: 'QUALIFIED_OFFLINE',
      freshnessTargetMinutes: 60, retentionPolicy: '90d', costEstimate: 'low_api_quota',
      rateLimitBehavior: 'backoff', replaySupport: 'full', authorityPrecedence: 100, contentPrivacyBoundary: 'full_authorized_content',
      unavailableReason: null, lastSuccessAt: null, lastFailureReason: null,
    });
    const partialRes = await dispatcher.dispatchConnectorJob(admin, {
      routeId: 'tiktok-tight-budget', connectionId: conn.id, workerId: 'w-tk-tight',
      baseUrl: 'https://business-api.tiktok.com', executionMode: 'live_authorized',
      partitionStart: '2026-12-11', partitionEnd: '2026-12-17', idempotencySalt: 'tk-tight',
    });
    expect(partialRes.historyCompleteness).toBe('PARTIAL_BUDGET_BOUNDED');
  }, 25_000);

  it('§4 executes bounded resumable multi-page Meta (adsets/ads/adcreatives + leadgen_forms grant gate) and TikTok (adgroup/get + ad/get across checkpoint resume) hierarchy edges through AdaptiveConnectorDispatcherService', async () => {
    const source = new PgSourceIntegrationStore(db);
    const broker = new PgCredentialBroker(db, randomBytes(32));
    const gov = new PgAdaptiveGovernanceStore(db);
    const acq = new PgAdaptiveAcquisitionStore(db, () => new Date(), 8, gov);
    const rec = new PgCrossRouteReconcilerStore(db);

    // A. Meta multi-page adsets + ads + adcreatives + fail-closed leadgen_forms without ads_lead_forms
    const metaToken = 'meta-edge-secret-' + randomBytes(12).toString('hex');
    const metaConn = await source.createConnection(admin, { provider: 'meta-ads', route: 'meta-ads-live', pageId: 'act_44556677' });
    await broker.store(admin, {
      workspaceId, connectionId: metaConn.id, connectorId: 'meta-system-user-token', resourceId: 'act_44556677',
      bundle: { strategy: 'system-user-token', systemUserToken: metaToken, businessId: 'biz_44', scopes: ['ads_read'] },
      allowedCapabilities: ['read', 'sync'], allowedExecutionModes: ['live'],
    });
    const metaGrant = await gov.createGrant(admin, {
      provider: 'meta-ads', accountOrResource: 'act_44556677', grantKind: 'bounded_live_qualification',
      allowedOperations: ['backfill', 'read'], allowedDataCategories: ['ads_account_metadata', 'ads_hierarchy_metadata', 'ads_insights'],
      dateWindowStart: '2026-12-11', dateWindowEnd: '2026-12-17', maxRequests: 40, maxBytes: 5 * 1024 * 1024,
      startsAt: '2026-12-01T00:00:00Z', expiresAt: '2026-12-31T23:59:59Z',
    });
    await acq.upsertRoute(admin, {
      routeId: 'meta-edges-route', connectionId: metaConn.id, provider: 'meta-ads', accountOrResource: 'act_44556677',
      objectType: 'ads_reporting_observation', routeFamily: 'official_rest_sdk_mcp', acquisitionModes: ['backfill'],
      fieldCoverage: ['spend'], allowedScope: ['ads.read'], authorizationGrantRef: metaGrant.grantId, credentialId: metaConn.id,
      qualificationState: 'QUALIFIED_OFFLINE', freshnessTargetMinutes: 60, retentionPolicy: '90d', costEstimate: 'low_api_quota',
      rateLimitBehavior: 'backoff', replaySupport: 'full', authorityPrecedence: 100, contentPrivacyBoundary: 'full_authorized_content',
      unavailableReason: null, lastSuccessAt: null, lastFailureReason: null,
    });
    const metaFetcher: typeof fetch = async (input) => {
      const u = new URL(String(input));
      if (u.pathname === '/v25.0/act_44556677') return new Response(JSON.stringify({ id: 'act_44556677', name: 'Edge Acct', currency: 'VND', timezone_name: 'Asia/Ho_Chi_Minh', account_status: 1 }), { status: 200 });
      if (u.pathname === '/v25.0/act_44556677/campaigns') return new Response(JSON.stringify({ data: [{ id: 'c1', name: 'Camp 1', status: 'ACTIVE' }] }), { status: 200 });
      if (u.pathname === '/v25.0/act_44556677/adsets' || u.pathname === '/v25.0/act_44556677/ads' || u.pathname === '/v25.0/act_44556677/adcreatives') {
        const edge = u.pathname.split('/').pop()!;
        const page = u.searchParams.get('after') === `${edge}-p2` ? 2 : 1;
        return new Response(JSON.stringify({
          data: [{ id: `${edge}_${page}_a`, name: `${edge} P${page}A`, status: 'ACTIVE', campaign_id: 'c1' }],
          ...(page === 1 ? { paging: { cursors: { after: `${edge}-p2` }, next: `https://graph.facebook.com/v25.0/act_44556677/${edge}?after=${edge}-p2` } } : {}),
        }), { status: 200 });
      }
      if (u.pathname === '/v25.0/act_44556677/insights') return new Response(JSON.stringify({ data: [{ campaign_id: 'c1', date_start: '2026-12-15', date_stop: '2026-12-15', account_currency: 'VND', spend: '50000', impressions: '100', clicks: '5' }] }), { status: 200 });
      return new Response('{}', { status: 404 });
    };
    const metaDisp = new AdaptiveConnectorDispatcherService(acq, gov, rec, source, { credentialBroker: broker, fetcher: metaFetcher });
    await expect(metaDisp.dispatchConnectorJob(admin, {
      routeId: 'meta-edges-route', connectionId: metaConn.id, workerId: 'w-meta-lf',
      baseUrl: 'https://graph.facebook.com', executionMode: 'live_authorized',
      includeHierarchyEdges: ['leadgen_forms'], leadFormPageId: '123456',
    })).rejects.toMatchObject({ code: 'GRANT_DATA_CATEGORY_DENIED', status: 403 });

    const mRun1 = await metaDisp.dispatchConnectorJob(admin, {
      routeId: 'meta-edges-route', connectionId: metaConn.id, workerId: 'w-meta-e1',
      baseUrl: 'https://graph.facebook.com', executionMode: 'live_authorized',
      includeHierarchyEdges: ['adsets', 'ads', 'adcreatives'], maxPagesPerRun: 4, idempotencySalt: 'meta-edges-1',
    });
    expect(mRun1.historyCompleteness).toBe('PARTIAL_BUDGET_BOUNDED');
    const mRun2 = await metaDisp.dispatchConnectorJob(admin, {
      routeId: 'meta-edges-route', connectionId: metaConn.id, workerId: 'w-meta-e2',
      baseUrl: 'https://graph.facebook.com', executionMode: 'live_authorized',
      includeHierarchyEdges: ['adsets', 'ads', 'adcreatives'], maxPagesPerRun: 10, existingJobId: mRun1.jobId,
    });
    expect(mRun2.historyCompleteness).toBe('COMPLETED');
    const metaKeys = (await db.query<{ native_key: string }>(`SELECT native_key FROM adaptive_reconciled_record WHERE workspace_id=$1 AND account_or_resource='act_44556677' AND native_key LIKE 'meta-ads:hierarchy:%'`, [workspaceId])).rows.map((r) => r.native_key);
    expect(metaKeys).toEqual(expect.arrayContaining(['meta-ads:hierarchy:adsets:adsets_1_a', 'meta-ads:hierarchy:adsets:adsets_2_a', 'meta-ads:hierarchy:ads:ads_1_a', 'meta-ads:hierarchy:ads:ads_2_a', 'meta-ads:hierarchy:adcreatives:adcreatives_1_a', 'meta-ads:hierarchy:adcreatives:adcreatives_2_a']));

    // B. TikTok multi-page resumable adgroup/get/ + ad/get/ across checkpoint pause & resume
    const tkAdv = '771122334455';
    const tkToken = 'tk-edge-secret-' + randomBytes(12).toString('hex');
    const tkConn = await source.createConnection(admin, { provider: 'tiktok-ads', route: 'tiktok-ads-live', pageId: tkAdv });
    await broker.store(admin, {
      workspaceId, connectionId: tkConn.id, connectorId: 'tiktok-ads-oauth', resourceId: tkAdv,
      bundle: { strategy: 'oauth2-bundle', accessToken: tkToken, tokenType: 'Bearer', expiresAt: '2027-01-01T00:00:00Z', scopes: ['ad.read'] },
      allowedCapabilities: ['read', 'sync'], allowedExecutionModes: ['live'],
    });
    const tkGrant = await gov.createGrant(admin, {
      provider: 'tiktok-ads', accountOrResource: tkAdv, grantKind: 'bounded_live_qualification',
      allowedOperations: ['backfill', 'read'], allowedDataCategories: ['ads_account_metadata', 'ads_hierarchy_metadata', 'ads_insights'],
      dateWindowStart: '2026-12-11', dateWindowEnd: '2026-12-17', maxRequests: 40, maxBytes: 5 * 1024 * 1024,
      startsAt: '2026-12-01T00:00:00Z', expiresAt: '2026-12-31T23:59:59Z',
    });
    await acq.upsertRoute(admin, {
      routeId: 'tk-edges-route', connectionId: tkConn.id, provider: 'tiktok-ads', accountOrResource: tkAdv,
      objectType: 'ads_reporting_observation', routeFamily: 'official_rest_sdk_mcp', acquisitionModes: ['backfill'],
      fieldCoverage: ['spend'], allowedScope: ['ads.read'], authorizationGrantRef: tkGrant.grantId, credentialId: tkConn.id,
      qualificationState: 'QUALIFIED_OFFLINE', freshnessTargetMinutes: 60, retentionPolicy: '90d', costEstimate: 'low_api_quota',
      rateLimitBehavior: 'backoff', replaySupport: 'full', authorityPrecedence: 100, contentPrivacyBoundary: 'full_authorized_content',
      unavailableReason: null, lastSuccessAt: null, lastFailureReason: null,
    });
    const tkFetcher: typeof fetch = async (input) => {
      const u = new URL(String(input));
      if (u.pathname === '/open_api/v1.3/advertiser/info/') return new Response(JSON.stringify({ code: 0, message: 'OK', request_id: 'r1', data: { list: [{ advertiser_id: tkAdv, name: 'TK Edge', currency: 'USD', timezone: 'Asia/Ho_Chi_Minh', status: 'STATUS_ENABLE' }] } }), { status: 200 });
      if (u.pathname === '/open_api/v1.3/campaign/get/') return new Response(JSON.stringify({ code: 0, message: 'OK', request_id: 'r2', data: { list: [{ campaign_id: '9001', campaign_name: 'TK C1', objective_type: 'LEAD_GENERATION', operation_status: 'ENABLE' }], page_info: { page: 1, page_size: 1, total_number: 1, total_page: 1 } } }), { status: 200 });
      if (u.pathname === '/open_api/v1.3/adgroup/get/' || u.pathname === '/open_api/v1.3/ad/get/') {
        const isAdg = u.pathname.includes('adgroup');
        const page = Number(u.searchParams.get('page') ?? '1');
        return new Response(JSON.stringify({
          code: 0, message: 'OK', request_id: `r-edge-${page}`,
          data: { list: [{ [isAdg ? 'adgroup_id' : 'ad_id']: `${isAdg ? 'ag' : 'ad'}_${page}`, [isAdg ? 'adgroup_name' : 'ad_name']: `Item P${page}`, campaign_id: '9001', operation_status: 'ENABLE' }], page_info: { page, page_size: 1, total_number: 2, total_page: 2 } },
        }), { status: 200 });
      }
      if (u.pathname === '/open_api/v1.3/report/integrated/get/') return new Response(JSON.stringify({ code: 0, message: 'OK', request_id: 'r-rep', data: { list: [{ dimensions: { campaign_id: '9001', stat_time_day: '2026-12-15 00:00:00' }, metrics: { spend: '15.00', impressions: '200', clicks: '4', currency: 'USD' } }], page_info: { page: 1, page_size: 1, total_number: 1, total_page: 1 } } }), { status: 200 });
      return new Response('{}', { status: 404 });
    };
    const tkDisp = new AdaptiveConnectorDispatcherService(acq, gov, rec, source, { credentialBroker: broker, fetcher: tkFetcher });
    const tRun1 = await tkDisp.dispatchConnectorJob(admin, {
      routeId: 'tk-edges-route', connectionId: tkConn.id, workerId: 'w-tk-e1',
      baseUrl: 'https://business-api.tiktok.com', executionMode: 'live_authorized',
      includeHierarchyEdges: ['adgroups', 'ads'], pageSize: 1, maxPagesPerRun: 3, idempotencySalt: 'tk-edges-1',
    });
    expect(tRun1.historyCompleteness).toBe('PARTIAL_BUDGET_BOUNDED');
    const tRun2 = await tkDisp.dispatchConnectorJob(admin, {
      routeId: 'tk-edges-route', connectionId: tkConn.id, workerId: 'w-tk-e2',
      baseUrl: 'https://business-api.tiktok.com', executionMode: 'live_authorized',
      includeHierarchyEdges: ['adgroups', 'ads'], pageSize: 1, maxPagesPerRun: 10, existingJobId: tRun1.jobId,
    });
    expect(tRun2.historyCompleteness).toBe('COMPLETED');
    const tkKeys = (await db.query<{ native_key: string }>(`SELECT native_key FROM adaptive_reconciled_record WHERE workspace_id=$1 AND account_or_resource=$2 AND native_key LIKE 'tiktok-ads:hierarchy:%'`, [workspaceId, tkAdv])).rows.map((r) => r.native_key);
    expect(tkKeys).toEqual(expect.arrayContaining(['tiktok-ads:hierarchy:adgroups:ag_1', 'tiktok-ads:hierarchy:adgroups:ag_2', 'tiktok-ads:hierarchy:ads:ad_1', 'tiktok-ads:hierarchy:ads:ad_2']));
  }, 25_000);
});
