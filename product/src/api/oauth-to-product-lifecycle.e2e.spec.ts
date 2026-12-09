import { createHash, randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AuthContext, AuthContextResolver } from '../ports/auth';
import type { AdsReportingObservation, AdsReportingObservationInput, AdsReportingProjection, AdsReportingStore } from '../ports/ads-reporting';
import { AesGcmCredentialBroker } from '../ports/connector-credential-crypto';
import { InMemoryConnectorCheckpointStore } from '../ports/connector-destination';
import type { SourceConnection, SourceObservation, SourceReceipt } from '../ports/source-observation';
import { AdsConnectorDestinationBridge } from '../application/integration/ads-connector-destination.bridge';
import { GoogleAdsOAuthConnectorService } from '../application/integration/google-ads-oauth-connector.service';
import { MetaAdsOAuthConnectorService } from '../application/integration/meta-ads-oauth-connector.service';
import { OAuthAuthorizationFlowService, type OAuthFetcher, type OAuthSourceConnectionPort } from '../application/integration/oauth-authorization-flow';
import { TikTokAdsConnectorService } from '../application/integration/tiktok-ads-connector.service';
import { ZaloOaConnectorService } from '../application/integration/zalo-oa-connector.service';
import { AdsReportingController } from './ads-reporting.controller';
import { OAuthAuthorizationFlowController, type OAuthRedirectReply } from './oauth-authorization-flow.controller';

const ADMIN_A: AuthContext = { workspaceId: 'ws-pilot', userId: 'u-admin-1', role: 'admin', isDemo: false };
const ADMIN_A2: AuthContext = { workspaceId: 'ws-pilot', userId: 'u-admin-2', role: 'admin', isDemo: false };
const ADMIN_B: AuthContext = { workspaceId: 'ws-other', userId: 'u-admin-b', role: 'admin', isDemo: false };
const SYNTHETIC_RUNTIME = () => ({ deploymentMode: 'test' as const, providerExecutionMode: 'synthetic' as const, liveProvidersAuthorized: false });

const OAUTH_ENV: NodeJS.ProcessEnv = {
  DEPLOYMENT_MODE: 'test',
  PROVIDER_EXECUTION_MODE: 'synthetic',
  LIVE_PROVIDERS_AUTHORIZED: 'false',
  PUBLIC_BASE_URL: 'http://127.0.0.1:3000',
  OAUTH_META_CLIENT_ID: 'meta-client-e2e',
  OAUTH_META_CLIENT_SECRET: 'meta-secret-never-leak',
  OAUTH_GOOGLE_ADS_CLIENT_ID: 'google-client-e2e',
  OAUTH_GOOGLE_ADS_CLIENT_SECRET: 'google-secret-never-leak',
  OAUTH_TIKTOK_ADS_CLIENT_ID: 'tiktok-app-e2e',
  OAUTH_TIKTOK_ADS_CLIENT_SECRET: 'tiktok-secret-never-leak',
  OAUTH_ZALO_OA_CLIENT_ID: 'zalo-app-e2e',
  OAUTH_ZALO_OA_CLIENT_SECRET: 'zalo-secret-never-leak',
};

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function createReplyCapture(): OAuthRedirectReply & { readonly headers: Record<string, string>; statusCode: number } {
  return {
    headers: {},
    statusCode: 0,
    header(name, value) { this.headers[name.toLowerCase()] = value; return this; },
    code(status) { this.statusCode = status; return this; },
    send() { return this; },
  };
}

function createSourceHarness() {
  let seq = 0;
  const connections = new Map<string, SourceConnection>();
  const receipts: SourceReceipt[] = [];
  const observations: SourceObservation[] = [];
  const port: OAuthSourceConnectionPort & {
    intake(ctx: AuthContext, connectionId: string, value: unknown): Promise<SourceReceipt>;
  } = {
    async createConnection(ctx, input) {
      seq += 1;
      const conn: SourceConnection = {
        id: `10000000-0000-4000-8000-${String(seq).padStart(12, '0')}`,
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
    async connection(ctx, id) {
      const found = connections.get(id);
      if (!found || found.workspaceId !== ctx.workspaceId) throw Object.assign(new Error('CONNECTION_NOT_FOUND'), { code: 'CONNECTION_NOT_FOUND' });
      return found;
    },
    async revokeConnection(ctx, id) {
      const found = connections.get(id);
      if (!found || found.workspaceId !== ctx.workspaceId) throw Object.assign(new Error('CONNECTION_NOT_FOUND'), { code: 'CONNECTION_NOT_FOUND' });
      const revoked: SourceConnection = { ...found, status: 'revoked' };
      connections.set(id, revoked);
      return revoked;
    },
    async intake(_ctx, connectionId, value) {
      const obs = value as SourceObservation;
      observations.push(obs);
      const receipt: SourceReceipt = {
        receiptId: obs.receiptId, connectionId, leadId: null, envelopeId: `env-${observations.length}`,
        disposition: 'stored', quarantineReason: null, verification: 'UNVERIFIED', completeness: 'UNKNOWN',
      };
      receipts.push(receipt);
      return receipt;
    },
  };
  return { port, connections, receipts, observations };
}

function createInMemoryAdsReportingStore(): AdsReportingStore {
  const observations: AdsReportingObservation[] = [];
  const deliveries = new Set<string>();
  const revisions = new Map<string, { revision: number; metrics: Record<string, unknown> }>();
  return {
    async record(input: AdsReportingObservationInput) {
      const found = observations.find((o) =>
        o.workspaceId === input.workspaceId && o.connectionId === input.connectionId &&
        o.nativeResourceId === input.nativeResourceId && o.periodStart === input.periodStart && o.periodEnd === input.periodEnd);
      if (found) {
        const rev = revisions.get(found.id);
        return rev ? { ...found, metrics: rev.metrics } : found;
      }
      const created: AdsReportingObservation = { ...input, id: `ads-obs-${observations.length + 1}`, observedAt: '2026-12-09T07:00:00.000Z' };
      observations.push(created);
      return created;
    },
    async recordDelivery(_obsId, workspaceId, nativeDeliveryId) {
      const key = `${workspaceId}:${nativeDeliveryId}`;
      const duplicate = deliveries.has(key);
      deliveries.add(key);
      return { duplicate };
    },
    async revise(observationId, metrics) {
      const next = (revisions.get(observationId)?.revision ?? 0) + 1;
      revisions.set(observationId, { revision: next, metrics });
      return { revision: next, conflict: false };
    },
    async list(workspaceId, options = {}): Promise<readonly AdsReportingProjection[]> {
      return observations
        .filter((o) => o.workspaceId === workspaceId && (!options.provider || o.provider === options.provider))
        .map((o) => {
          const rev = revisions.get(o.id);
          return { ...o, latestMetrics: rev?.metrics ?? o.metrics, revision: rev?.revision ?? 0, freshness: 'current' as const };
        });
    },
  };
}

function createLoopbackOAuthFetcher(loopbackOrigin: string): OAuthFetcher {
  return async (url, init) => {
    const parsed = new URL(url);
    const rewritten = `${loopbackOrigin}${parsed.pathname}${parsed.search}`;
    const res = await fetch(rewritten, init);
    return { ok: res.ok, status: res.status, json: () => res.json() };
  };
}

describe('§12 Protocol-Faithful OAuth-to-Product Lifecycle E2E (Loopback HTTP)', () => {
  let server: Server;
  let loopbackOrigin = '';
  const pkceChallenges = new Map<string, string>();
  const capturedTokenRequests: Array<{ path: string; body: string; headers: Record<string, string | string[] | undefined> }> = [];

  beforeAll(async () => {
    server = createServer(async (req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      const body = await readBody(req);
      const sendJson = (status: number, payload: unknown) => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(payload));
      };

      // 1) Meta OAuth token + discovery + insights
      if (req.method === 'POST' && url.pathname === '/v22.0/oauth/access_token') {
        capturedTokenRequests.push({ path: url.pathname, body, headers: req.headers });
        return sendJson(200, { access_token: 'META_OAUTH_SECRET_TOK_001', token_type: 'Bearer', expires_in: 5184000 });
      }
      if (req.method === 'GET' && url.pathname === '/v22.0/me/adaccounts') {
        return sendJson(200, { data: [{ id: 'act_1001', name: 'North Start Meta Ads', account_status: 1, currency: 'USD', timezone_name: 'UTC' }] });
      }
      if (req.method === 'GET' && url.pathname === '/v22.0/act_1001/insights') {
        return sendJson(200, {
          data: [{ campaign_id: 'm-cmp-1', campaign_name: 'Meta Launch', date_start: '2026-12-08', date_stop: '2026-12-08', account_currency: 'USD', impressions: '1200', clicks: '45', spend: '88.50' }],
        });
      }

      // 2) Google Ads OAuth token (verifies PKCE S256!) + accessible customers + GAQL search
      if (req.method === 'POST' && url.pathname === '/token') {
        capturedTokenRequests.push({ path: url.pathname, body, headers: req.headers });
        const params = new URLSearchParams(body);
        const expectedChallenge = pkceChallenges.get('google-ads-oauth');
        const verifier = params.get('code_verifier') ?? '';
        if (expectedChallenge && createHash('sha256').update(verifier, 'utf8').digest('base64url') !== expectedChallenge) {
          return sendJson(400, { error: 'invalid_grant' });
        }
        return sendJson(200, {
          access_token: 'GADS_OAUTH_SECRET_TOK_002', refresh_token: 'GADS_REFRESH_SECRET_002',
          token_type: 'Bearer', expires_in: 3600, scope: 'https://www.googleapis.com/auth/adwords',
        });
      }
      if (req.method === 'GET' && url.pathname === '/v21/customers:listAccessibleCustomers') {
        if (req.headers['developer-token'] !== 'DEV_TOKEN_E2E_999') return sendJson(401, { error: 'missing_dev_token' });
        return sendJson(200, { resourceNames: ['customers/1234567890'] });
      }
      if (req.method === 'POST' && url.pathname === '/v21/customers/1234567890/googleAds:search') {
        if (req.headers['developer-token'] !== 'DEV_TOKEN_E2E_999') return sendJson(401, { error: 'missing_dev_token' });
        return sendJson(200, {
          results: [{
            campaign: { id: 'g-cmp-1', name: 'Google Search Brand', status: 'ENABLED' },
            segments: { date: '2026-12-08' },
            customer: { currencyCode: 'USD', timeZone: 'UTC' },
            metrics: { impressions: '900', clicks: '30', costMicros: '45000000', conversions: '4' },
          }],
        });
      }

      // 3) TikTok OAuth token (app_id/secret/auth_code) + advertisers + integrated report
      if (req.method === 'POST' && url.pathname === '/open_api/v1.3/oauth2/access_token/') {
        capturedTokenRequests.push({ path: url.pathname, body, headers: req.headers });
        const parsed = JSON.parse(body) as Record<string, string>;
        if (parsed.app_id !== 'tiktok-app-e2e' || !parsed.auth_code) return sendJson(400, { code: 40001 });
        return sendJson(200, { code: 0, data: { access_token: 'TIKTOK_OAUTH_SECRET_TOK_003', expires_in: 86400 } });
      }
      if (req.method === 'GET' && url.pathname === '/open_api/v1.3/oauth2/advertiser/get/') {
        return sendJson(200, { code: 0, data: { list: [{ advertiser_id: '70001122', advertiser_name: 'TikTok VN Pilot' }] } });
      }
      if (req.method === 'GET' && url.pathname === '/open_api/v1.3/report/integrated/get/') {
        return sendJson(200, {
          code: 0,
          data: {
            currency: 'VND', timezone: 'Asia/Ho_Chi_Minh',
            list: [{ dimensions: { campaign_id: 'tt-cmp-1', stat_time_day: '2026-12-08 00:00:00' }, metrics: { impressions: '600', clicks: '24', spend: '350000' } }],
          },
        });
      }

      // 4) Zalo OA v4 OAuth token (secret_key header + PKCE!) + getoa + listrecentchat
      if (req.method === 'POST' && url.pathname === '/v4/oa/access_token') {
        capturedTokenRequests.push({ path: url.pathname, body, headers: req.headers });
        const params = new URLSearchParams(body);
        const expectedChallenge = pkceChallenges.get('zalo-oa-oauth');
        const verifier = params.get('code_verifier') ?? '';
        if (req.headers['secret_key'] !== 'zalo-secret-never-leak') return sendJson(401, { error: -216 });
        if (expectedChallenge && createHash('sha256').update(verifier, 'utf8').digest('base64url') !== expectedChallenge) {
          return sendJson(400, { error: -14014 });
        }
        return sendJson(200, { access_token: 'ZALO_OAUTH_SECRET_TOK_004', refresh_token: 'ZALO_REFRESH_SECRET_004', expires_in: '90000' });
      }
      if (req.method === 'GET' && url.pathname === '/v2.0/oa/getoa') {
        return sendJson(200, { error: 0, data: { oa_id: 'oa_9009', name: 'North Start OA', is_verified: true } });
      }
      if (req.method === 'GET' && url.pathname === '/v2.0/oa/listrecentchat') {
        return sendJson(200, {
          error: 0,
          data: [{ message_id: 'z-msg-1', from_id: 'u-cust-1', from_display_name: 'Nguyen Hoa', message: 'Cho em hỏi báo giá khóa học', src: 0, time: 1765260000000 }],
        });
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

  it('completes start -> GET callback redirect -> discover -> activate -> encrypted custody -> initial sync -> Product readback across Meta, Google Ads, TikTok, and Zalo OA', async () => {
    let clockMs = Date.parse('2026-12-09T07:00:00.000Z');
    const source = createSourceHarness();
    const broker = new AesGcmCredentialBroker(randomBytes(32), () => new Date(clockMs));
    const adsStore = createInMemoryAdsReportingStore();
    const checkpoints = new InMemoryConnectorCheckpointStore(() => new Date(clockMs));
    const adsBridge = new AdsConnectorDestinationBridge(adsStore, checkpoints);

    const oauthService = new OAuthAuthorizationFlowService({
      env: OAUTH_ENV,
      fetcher: createLoopbackOAuthFetcher(loopbackOrigin),
      now: () => clockMs,
      sourceIntegration: source.port,
      credentialBroker: broker,
      resolveRuntime: SYNTHETIC_RUNTIME,
      syntheticApiBaseUrl: loopbackOrigin,
    });
    const resolver: AuthContextResolver = { resolve: () => ADMIN_A };
    const oauthController = new OAuthAuthorizationFlowController(resolver, oauthService);
    const adsReadController = new AdsReportingController(resolver, adsStore);

    const metaConnector = new MetaAdsOAuthConnectorService(source.port, broker, undefined, SYNTHETIC_RUNTIME, () => new Date(clockMs), null, adsBridge);
    const googleConnector = new GoogleAdsOAuthConnectorService(source.port, broker, undefined, SYNTHETIC_RUNTIME, () => new Date(clockMs), null, adsBridge);
    const tiktokConnector = new TikTokAdsConnectorService(source.port, broker, undefined, SYNTHETIC_RUNTIME, () => new Date(clockMs), null, adsBridge);
    const zaloConnector = new ZaloOaConnectorService(source.port, broker, undefined, SYNTHETIC_RUNTIME, () => new Date(clockMs));

    // --- 1. META ADS ---
    const metaStart = await oauthController.start({}, 'meta-ads-oauth');
    const metaState = new URL(metaStart.authorizeUrl).searchParams.get('state')!;
    const metaReply = createReplyCapture();
    await oauthController.browserCallback({}, 'meta-ads-oauth', { code: 'RAW_META_CODE_1', state: metaState }, metaReply);
    expect(metaReply.statusCode).toBe(302);
    expect(metaReply.headers['cache-control']).toBe('no-store');
    expect(metaReply.headers.location).toMatch(/^\/v1\/app\/#\/integrations\?oauthGrant=[\w-]+&connectorId=meta-ads-oauth$/);
    expect(metaReply.headers.location).not.toContain('RAW_META_CODE_1');
    expect(metaReply.headers.location).not.toContain('META_OAUTH_SECRET_TOK_001');

    const metaGrantId = new URLSearchParams(metaReply.headers.location.split('?')[1]).get('oauthGrant')!;
    const metaDisc = await oauthController.discoverGrantResources({}, metaGrantId);
    expect(metaDisc.resources[0].resourceId).toBe('act_1001');
    const metaAct = await oauthController.activateGrant({}, metaGrantId, { resourceId: 'act_1001' });
    expect(metaAct).toMatchObject({ status: 'ACTIVE', connectorId: 'meta-ads-oauth', resourceId: 'act_1001' });
    expect(JSON.stringify(metaAct)).not.toContain('META_OAUTH_SECRET_TOK_001');

    const metaSync = await metaConnector.syncCampaigns(ADMIN_A, metaAct.connectionId);
    expect(metaSync.persistence).toMatchObject({ recordsPersisted: 1, newlyAdmitted: 1, syncOutcome: 'persisted_new_records' });

    // --- 2. GOOGLE ADS (confirming providerScopeIsReadOnly: false + read-only capability enforcement!) ---
    const gadsStatus = await oauthController.status({}, 'google-ads-oauth');
    expect(gadsStatus).toMatchObject({
      providerScopeIsReadOnly: false,
      readOnlyEnforcement: 'north_start_capability_boundary',
      stateStoreDurability: 'process_local_single_instance',
    });
    const gadsStart = await oauthController.start({}, 'google-ads-oauth');
    const gadsAuthUrl = new URL(gadsStart.authorizeUrl);
    pkceChallenges.set('google-ads-oauth', gadsAuthUrl.searchParams.get('code_challenge')!);
    const gadsReply = createReplyCapture();
    await oauthController.browserCallback({}, 'google-ads-oauth', { code: 'RAW_GADS_CODE_2', state: gadsAuthUrl.searchParams.get('state')! }, gadsReply);
    expect(gadsReply.statusCode).toBe(302);
    expect(gadsReply.headers.location).not.toContain('GADS_OAUTH_SECRET_TOK_002');
    const gadsGrantId = new URLSearchParams(gadsReply.headers.location.split('?')[1]).get('oauthGrant')!;
    const gadsDisc = await oauthController.discoverGrantResources({ 'x-google-ads-developer-token': 'DEV_TOKEN_E2E_999' }, gadsGrantId);
    expect(gadsDisc).toMatchObject({ providerScopeIsReadOnly: false, readOnlyEnforcement: 'north_start_capability_boundary' });
    expect(gadsDisc.resources[0].resourceId).toBe('1234567890');
    const gadsAct = await oauthController.activateGrant({}, gadsGrantId, {
      resourceId: '1234567890', additionalCredentials: { developerToken: 'DEV_TOKEN_E2E_999' },
    });
    expect(gadsAct).toMatchObject({ status: 'ACTIVE', providerScopeIsReadOnly: false, readOnlyEnforcement: 'north_start_capability_boundary' });
    // Enforce read-only capability boundary in CREDENTIAL_BROKER: 'write' capability MUST fail closed!
    await expect(broker.resolve({
      workspaceId: ADMIN_A.workspaceId, connectionId: gadsAct.connectionId, connectorId: 'google-ads-oauth',
      resourceId: '1234567890', capability: 'write', executionMode: 'synthetic', connectionStatus: 'active',
    })).rejects.toMatchObject({ code: 'CREDENTIAL_CAPABILITY_DENIED', status: 403 });

    const gadsSync = await googleConnector.syncCampaigns(ADMIN_A, gadsAct.connectionId);
    expect(gadsSync.persistence).toMatchObject({ recordsPersisted: 1, newlyAdmitted: 1, syncOutcome: 'persisted_new_records' });

    // --- 3. TIKTOK ADS (app_id + auth_code) ---
    const ttStart = await oauthController.start({}, 'tiktok-ads-oauth');
    const ttAuthUrl = new URL(ttStart.authorizeUrl);
    expect(ttAuthUrl.searchParams.get('app_id')).toBe('tiktok-app-e2e');
    const ttReply = createReplyCapture();
    await oauthController.browserCallback({}, 'tiktok-ads-oauth', { auth_code: 'RAW_TT_AUTH_CODE_3', state: ttAuthUrl.searchParams.get('state')! }, ttReply);
    expect(ttReply.statusCode).toBe(302);
    expect(ttReply.headers.location).not.toContain('RAW_TT_AUTH_CODE_3');
    expect(ttReply.headers.location).not.toContain('TIKTOK_OAUTH_SECRET_TOK_003');
    const ttGrantId = new URLSearchParams(ttReply.headers.location.split('?')[1]).get('oauthGrant')!;
    const ttDisc = await oauthController.discoverGrantResources({}, ttGrantId);
    expect(ttDisc.resources[0].resourceId).toBe('70001122');
    const ttAct = await oauthController.activateGrant({}, ttGrantId, { resourceId: '70001122' });
    const ttSync = await tiktokConnector.syncCampaigns(ADMIN_A, ttAct.connectionId);
    expect(ttSync.persistence).toMatchObject({ recordsPersisted: 1, newlyAdmitted: 1, syncOutcome: 'persisted_new_records' });

    // --- 4. ZALO OA (PKCE + secret_key header + programmatic callback summary check) ---
    const zaloStart = await oauthController.start({}, 'zalo-oa-oauth');
    const zaloAuthUrl = new URL(zaloStart.authorizeUrl);
    pkceChallenges.set('zalo-oa-oauth', zaloAuthUrl.searchParams.get('code_challenge')!);
    const zaloSummary = await oauthController.callback({}, 'zalo-oa-oauth', {
      code: 'RAW_ZALO_CODE_4', state: zaloAuthUrl.searchParams.get('state')!,
    });
    expect(zaloSummary).toMatchObject({
      status: 'authorized', connectorId: 'zalo-oa-oauth', hasRefreshToken: true,
      stateStoreDurability: 'process_local_single_instance',
    });
    expect(JSON.stringify(zaloSummary)).not.toContain('ZALO_OAUTH_SECRET_TOK_004');
    expect(JSON.stringify(zaloSummary)).not.toContain('ZALO_REFRESH_SECRET_004');
    const zaloDisc = await oauthController.discoverGrantResources({}, zaloSummary.grantId);
    expect(zaloDisc.resources[0].resourceId).toBe('oa_9009');
    const zaloAct = await oauthController.activateGrant({}, zaloSummary.grantId, { resourceId: 'oa_9009' });
    const zaloSync = await zaloConnector.syncConversations(ADMIN_A, zaloAct.connectionId);
    expect(zaloSync).toMatchObject({ fetchedConversations: 1, acquiredReceipts: 1, duplicateReceipts: 0 });

    // --- 5. PRODUCT READBACK ---
    const adsReadback = await adsReadController.list({}, {});
    expect(adsReadback.attribution).toBe('UNKNOWN');
    expect(adsReadback.revenue).toBe('UNKNOWN');
    expect(adsReadback.items.map((item) => item.provider).sort()).toEqual(['google-ads', 'meta-ads', 'tiktok-ads']);
    expect(source.observations).toHaveLength(1);
    expect(source.observations[0]).toMatchObject({ provider: 'zalo-oa', accountId: 'oa_9009' });
    expect(capturedTokenRequests.some((r) => r.path === '/v4/oa/access_token' && r.headers['secret_key'] === 'zalo-secret-never-leak')).toBe(true);
  });

  it('enforces negative lifecycle & restart safety: cancel, expiry, replay, wrong actor/workspace, unconfirmed never ACTIVE, and process-local restart invalidation', async () => {
    let clockMs = Date.parse('2026-12-09T08:00:00.000Z');
    const source = createSourceHarness();
    const broker = new AesGcmCredentialBroker(randomBytes(32), () => new Date(clockMs));
    const fetcher = createLoopbackOAuthFetcher(loopbackOrigin);

    const makeService = () => new OAuthAuthorizationFlowService({
      env: OAUTH_ENV, fetcher, now: () => clockMs, stateTtlMs: 60_000, grantTtlMs: 120_000,
      sourceIntegration: source.port, credentialBroker: broker, resolveRuntime: SYNTHETIC_RUNTIME,
      syntheticApiBaseUrl: loopbackOrigin,
    });
    const service = makeService();
    const ctrlA = new OAuthAuthorizationFlowController({ resolve: () => ADMIN_A }, service);
    const ctrlA2 = new OAuthAuthorizationFlowController({ resolve: () => ADMIN_A2 }, service);
    const ctrlB = new OAuthAuthorizationFlowController({ resolve: () => ADMIN_B }, service);

    // 1) Replay / single-use state rejection & unconfirmed grant NEVER marks connection ACTIVE
    const s1 = new URL((await ctrlA.start({}, 'meta-ads-oauth')).authorizeUrl).searchParams.get('state')!;
    const g1 = await ctrlA.callback({}, 'meta-ads-oauth', { code: 'c-1', state: s1 });
    expect(source.connections.size).toBe(0); // Unconfirmed grant MUST NOT create an ACTIVE connection!
    await expect(ctrlA.callback({}, 'meta-ads-oauth', { code: 'c-1', state: s1 })).rejects.toMatchObject({
      status: 400, response: expect.objectContaining({ code: 'OAUTH_STATE_REPLAYED' }),
    });

    // 2) Wrong actor (same workspace) & wrong workspace fail closed on grant discovery & activation
    await expect(ctrlA2.discoverGrantResources({}, g1.grantId)).rejects.toMatchObject({
      status: 403, response: expect.objectContaining({ code: 'OAUTH_GRANT_MISMATCH' }),
    });
    await expect(ctrlB.activateGrant({}, g1.grantId, { resourceId: 'act_1001' })).rejects.toMatchObject({
      status: 403, response: expect.objectContaining({ code: 'OAUTH_GRANT_MISMATCH' }),
    });

    // 3) Pending grant cancellation -> subsequent access fails with 404 & still zero ACTIVE connections
    expect(ctrlA.cancelGrant({}, g1.grantId)).toEqual({ cancelled: true, grantId: g1.grantId, connectorId: 'meta-ads-oauth' });
    await expect(ctrlA.discoverGrantResources({}, g1.grantId)).rejects.toMatchObject({
      status: 404, response: expect.objectContaining({ code: 'OAUTH_GRANT_NOT_FOUND' }),
    });
    expect(source.connections.size).toBe(0);

    // 4) Pending grant expiry -> 410 OAUTH_GRANT_EXPIRED
    const s2 = new URL((await ctrlA.start({}, 'meta-ads-oauth')).authorizeUrl).searchParams.get('state')!;
    const g2 = await ctrlA.callback({}, 'meta-ads-oauth', { code: 'c-2', state: s2 });
    clockMs += 121_000;
    await expect(ctrlA.discoverGrantResources({}, g2.grantId)).rejects.toMatchObject({
      status: 410, response: expect.objectContaining({ code: 'OAUTH_GRANT_EXPIRED' }),
    });
    expect(source.connections.size).toBe(0);

    // 5) Simulated process restart invalidation (process_local_single_instance honesty)
    const s3 = new URL((await ctrlA.start({}, 'meta-ads-oauth')).authorizeUrl).searchParams.get('state')!;
    const g3 = await ctrlA.callback({}, 'meta-ads-oauth', { code: 'c-3', state: s3 });
    expect(g3.stateStoreDurability).toBe('process_local_single_instance');
    const restartedCtrl = new OAuthAuthorizationFlowController({ resolve: () => ADMIN_A }, makeService());
    await expect(restartedCtrl.discoverGrantResources({}, g3.grantId)).rejects.toMatchObject({
      status: 404, response: expect.objectContaining({ code: 'OAUTH_GRANT_NOT_FOUND' }),
    });
    await expect(restartedCtrl.activateGrant({}, g3.grantId, { resourceId: 'act_1001' })).rejects.toMatchObject({
      status: 404, response: expect.objectContaining({ code: 'OAUTH_GRANT_NOT_FOUND' }),
    });
    expect(source.connections.size).toBe(0);
  });
});
