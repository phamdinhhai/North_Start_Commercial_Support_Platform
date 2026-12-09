import { randomBytes } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { AdsReportingObservation, AdsReportingStore } from '../../ports/ads-reporting';
import type { AuthContext } from '../../ports/auth';
import type { OAuth2CredentialBundle } from '../../ports/connector-credential-bundle';
import { AesGcmCredentialBroker } from '../../ports/connector-credential-crypto';
import { InMemoryConnectorCheckpointStore } from '../../ports/connector-destination';
import type { SourceConnection } from '../../ports/source-observation';
import { AdsConnectorDestinationBridge } from './ads-connector-destination.bridge';
import {
  buildGoogleAdsReportingGaql,
  parsePancakePosTimestampMs,
  resolveGoogleAdsApiVersion,
  resolveMetaGraphApiVersion,
  splitIsoDateRangeIntoChunks,
  splitUnixSecondWindow,
} from './ads-protocol-helpers';
import { classifyAdsRow } from './ads-reporting-row-parser';
import { assertAllowedGoogleAdsMcpTool } from './google-ads-mcp-connector.service';
import { MetaAdsOAuthConnectorService } from './meta-ads-oauth-connector.service';
import { OAuthAuthorizationFlowService, type OAuthFetcher, type OAuthSourceConnectionPort } from './oauth-authorization-flow';
import { parseProviderTokenPayload, STRATEGIC_OAUTH_PROVIDERS } from './oauth-provider-descriptors';
import {
  filterIncrementalPosOrders,
  PancakePosConnectorService,
  type PancakePosHttpFetcher,
} from './pancake-pos-connector.service';
import { PancakePosDestinationBridge } from './pancake-pos-destination.bridge';
import { TikTokAdsConnectorService, type TikTokAdsHttpFetcher } from './tiktok-ads-connector.service';
import { ZaloOaConnectorService, type ZaloOaHttpFetcher } from './zalo-oa-connector.service';

const ADMIN: AuthContext = { workspaceId: 'ws-proto', userId: 'u-admin', role: 'admin', isDemo: false };
const LIVE_RUNTIME = () => ({ deploymentMode: 'production' as const, providerExecutionMode: 'live' as const, liveProvidersAuthorized: true });
const OAUTH_ENV: NodeJS.ProcessEnv = {
  DEPLOYMENT_MODE: 'production',
  PROVIDER_EXECUTION_MODE: 'live',
  LIVE_PROVIDERS_AUTHORIZED: 'true',
  PUBLIC_BASE_URL: 'https://crm.northstart.example',
  OAUTH_META_CLIENT_ID: 'meta-id',
  OAUTH_META_CLIENT_SECRET: 'meta-secret-never-echo',
  OAUTH_GOOGLE_ADS_CLIENT_ID: 'google-id',
  OAUTH_GOOGLE_ADS_CLIENT_SECRET: 'google-secret-never-echo',
  OAUTH_TIKTOK_ADS_CLIENT_ID: 'tiktok-id',
  OAUTH_TIKTOK_ADS_CLIENT_SECRET: 'tiktok-secret-never-echo',
  OAUTH_ZALO_OA_CLIENT_ID: 'zalo-id',
  OAUTH_ZALO_OA_CLIENT_SECRET: 'zalo-secret-never-echo',
};

function makeFakeSource(connId = '11111111-1111-4111-8111-111111111111'): OAuthSourceConnectionPort {
  const items = new Map<string, SourceConnection>();
  return {
    async createConnection(ctx, input) {
      const conn: SourceConnection = {
        id: connId, workspaceId: ctx.workspaceId, provider: input.provider,
        route: input.route, pageId: input.pageId, status: 'active', health: 'LIVE_READ_ONLY',
      };
      items.set(conn.id, conn);
      return conn;
    },
    async connection(ctx, id) {
      const found = items.get(id);
      if (!found || found.workspaceId !== ctx.workspaceId) throw new Error('CONNECTION_NOT_FOUND');
      return found;
    },
    async revokeConnection(ctx, id) {
      const found = items.get(id)!;
      const revoked: SourceConnection = { ...found, status: 'revoked' };
      items.set(id, revoked);
      return revoked;
    },
  };
}

describe('Verified Ads / POS / Zalo Protocol Fixes', () => {
  describe('1. Google Ads API version, finite BETWEEN GAQL, MCP v0.0.6 tools, & MCC discovery', () => {
    it('validates env-overridable Google Ads API version (default v21) and builds finite BETWEEN GAQL with conversions_value', () => {
      expect(resolveGoogleAdsApiVersion({})).toBe('v21');
      expect(resolveGoogleAdsApiVersion({ GOOGLE_ADS_API_VERSION: 'v22' })).toBe('v22');
      for (const bad of ['v1', 'v21.0', 'v21/../evil', '18', 'v210']) {
        expect(() => resolveGoogleAdsApiVersion({ GOOGLE_ADS_API_VERSION: bad })).toThrow(/INPUT_INVALID/);
      }

      const gaql = buildGoogleAdsReportingGaql({
        limit: 25,
        reportingSinceDate: '2026-12-01',
        asOf: new Date('2026-12-09T08:00:00.000Z'),
      });
      expect(gaql).toContain('metrics.conversions_value');
      expect(gaql).toContain("WHERE segments.date BETWEEN '2026-12-01' AND '2026-12-09'");
      expect(gaql).toContain('LIMIT 25 PARAMETERS omit_unselected_resource_names=true');

      for (const tool of [
        'customers_list_accessible_customers',
        'search_search',
        'metadata_get_resource_metadata',
        'get_resource_metadata',
      ]) {
        expect(assertAllowedGoogleAdsMcpTool(tool)).toBe(tool);
      }
      expect(() => assertAllowedGoogleAdsMcpTool('mutate_campaigns')).toThrow();
    });

    it('enriches Google Ads accessible customers & discovers MCC level-1 child accounts with loginCustomerId (and falls back gracefully on 404)', async () => {
      const fetcher: OAuthFetcher = vi.fn(async (url, init) => {
        if (url.includes('oauth2.googleapis.com/token')) {
          return {
            ok: true, status: 200,
            json: async () => ({
              access_token: 'gads-tok-1', refresh_token: 'gads-ref-1', token_type: 'Bearer',
              expires_in: 3600, scope: 'https://www.googleapis.com/auth/adwords',
            }),
          };
        }
        if (url.includes('/v21/customers:listAccessibleCustomers')) {
          return { ok: true, status: 200, json: async () => ({ resourceNames: ['customers/1000000001'] }) };
        }
        if (url.includes('/v21/customers/1000000001/googleAds:search')) {
          const body = JSON.parse(String(init?.body ?? '{}')) as { query?: string };
          if (body.query?.includes('FROM customer LIMIT 1')) {
            return {
              ok: true, status: 200,
              json: async () => ({
                results: [{
                  customer: {
                    id: '1000000001', descriptiveName: 'North Start MCC',
                    currencyCode: 'VND', timeZone: 'Asia/Ho_Chi_Minh', status: 'ENABLED', manager: true,
                  },
                }],
              }),
            };
          }
          expect((init?.headers as Record<string, string>)['login-customer-id']).toBe('1000000001');
          return {
            ok: true, status: 200,
            json: async () => ({
              results: [{
                customerClient: {
                  id: '2000000002', descriptiveName: 'Client Brand A',
                  currencyCode: 'VND', timeZone: 'Asia/Ho_Chi_Minh', status: 'ENABLED', manager: false, level: 1,
                },
              }],
            }),
          };
        }
        return { ok: false, status: 404, json: async () => ({}) };
      });

      const source = makeFakeSource();
      const broker = new AesGcmCredentialBroker(randomBytes(32), () => new Date('2026-12-09T08:00:00.000Z'));
      const service = new OAuthAuthorizationFlowService({
        env: OAUTH_ENV, fetcher, now: () => Date.parse('2026-12-09T08:00:00.000Z'),
        sourceIntegration: source, credentialBroker: broker, resolveRuntime: LIVE_RUNTIME,
      });

      const started = service.startAuthorization('google-ads-oauth', ADMIN);
      const authUrl = new URL(started.authorizeUrl);
      expect(authUrl.searchParams.get('include_granted_scopes')).toBe('false');
      const grant = await service.handleCallback({
        connectorId: 'google-ads-oauth', code: 'gc-mcc', state: authUrl.searchParams.get('state')!, actor: ADMIN,
      });
      const disc = await service.discoverGrantResources(ADMIN, grant.grantId, { developerToken: 'DEV_TOK_MCC_1234' });
      expect(disc.resources).toHaveLength(2);
      expect(disc.resources[0]).toMatchObject({
        resourceId: '1000000001', displayName: 'North Start MCC',
        metadata: expect.objectContaining({ manager: true, currencyCode: 'VND', timeZone: 'Asia/Ho_Chi_Minh', status: 'ENABLED' }),
      });
      expect(disc.resources[1]).toMatchObject({
        resourceId: '2000000002', displayName: 'Client Brand A',
        metadata: expect.objectContaining({ loginCustomerId: '1000000001', manager: false }),
      });

      // Activating MCC child automatically inherits discovered loginCustomerId when not explicitly passed.
      const activated = await service.activateGrant(ADMIN, grant.grantId, {
        resourceId: '2000000002', additionalCredentials: { developerToken: 'DEV_TOK_MCC_1234' },
      });
      const lease = await broker.resolve<OAuth2CredentialBundle & { loginCustomerId: string | null }>({
        workspaceId: ADMIN.workspaceId, connectionId: activated.connectionId, connectorId: 'google-ads-oauth',
        resourceId: '2000000002', capability: 'sync', executionMode: 'live', connectionStatus: 'active',
      });
      expect(lease.bundle.loginCustomerId).toBe('1000000001');
    });
  });

  describe('2. TikTok 40100/40133 rate-limit classification, metadata parsing, 30-day chunking, & advertiser/info enrichment', () => {
    it('classifies 40100 & 40133 as retryable RATE_LIMITED (429) while keeping 40001/40102/40104/40105/40107/40110/40111 as auth failures', async () => {
      const provider = STRATEGIC_OAUTH_PROVIDERS['tiktok-ads-oauth'];
      for (const rlCode of [40100, 40133]) {
        expect(parseProviderTokenPayload(provider, { code: rlCode, message: 'rate limit' }, Date.now())).toMatchObject({
          ok: false, reauthRequired: false, rateLimited: true,
        });
      }
      for (const authCode of [40001, 40102, 40104, 40105, 40107, 40110, 40111]) {
        expect(parseProviderTokenPayload(provider, { code: authCode, message: 'auth error' }, Date.now())).toMatchObject({
          ok: false, reauthRequired: true,
        });
      }

      const fetcher = vi.fn<TikTokAdsHttpFetcher>(async () => ({
        status: 200, ok: true, json: async () => ({ code: 40100, message: 'Too many requests' }),
      }));
      const connector = new TikTokAdsConnectorService(
        makeFakeSource(), new AesGcmCredentialBroker(randomBytes(32)), fetcher, LIVE_RUNTIME,
      );
      await expect(connector.validateAndConnect(ADMIN, { advertiserId: '7001', accessToken: 'tt_token_12345678' }))
        .rejects.toMatchObject({ code: 'RATE_LIMITED', status: 429 });

      fetcher.mockResolvedValueOnce({ status: 200, ok: true, json: async () => ({ code: 40133, message: 'QPS limit' }) });
      await expect(connector.validateAndConnect(ADMIN, { advertiserId: '7001', accessToken: 'tt_token_12345678' }))
        .rejects.toMatchObject({ code: 'RATE_LIMITED', status: 429 });

      fetcher.mockResolvedValueOnce({ status: 200, ok: true, json: async () => ({ code: 40102, message: 'Invalid token' }) });
      await expect(connector.validateAndConnect(ADMIN, { advertiserId: '7001', accessToken: 'tt_token_12345678' }))
        .rejects.toMatchObject({ code: 'TOKEN_VALIDATION_FAILED', status: 401 });
    });

    it('parses TikTok reporting rows with metrics.campaign_name, metrics.currency, & total_complete_payment_value without quarantining', () => {
      const parsed = classifyAdsRow(
        {
          workspaceId: 'ws-1', connectionId: 'conn-1', connectorId: 'tiktok-ads-oauth', provider: 'tiktok-ads',
          advertiserScope: '700123', credentialVersion: 1, executionMode: 'live', queryShape: 'tiktok_ads.oauth.report_integrated.daily',
        },
        {
          dimensions: { campaign_id: 'cmp-99', stat_time_day: '2026-12-07 00:00:00' },
          metrics: {
            campaign_name: 'TikTok Q4 Video',
            currency: 'VND',
            impressions: '2400',
            clicks: '88',
            spend: '540000',
            conversion: '12',
            total_complete_payment_value: '3600000',
          },
        },
      );
      expect(parsed.kind).toBe('valid_reporting');
      if (parsed.kind === 'valid_reporting') {
        expect(parsed.parsed.input.currency).toBe('VND');
        expect(parsed.parsed.input.metrics).toEqual({
          impressions: 2400, clicks: 88, spend: 540000, conversion: 12, total_complete_payment_value: 3600000,
        });
        expect(parsed.parsed.provenance).toMatchObject({ campaignName: 'TikTok Q4 Video', attributionState: 'UNKNOWN' });
      }
    });

    it('chunks TikTok reporting windows > 30 days into bounded <=30-day requests (max 12 chunks) and enriches advertiser/info/', async () => {
      const chunks = splitIsoDateRangeIntoChunks('2026-09-01', '2026-11-15', 30, 12);
      expect(chunks).toEqual([
        { startDate: '2026-09-01', endDate: '2026-09-30' },
        { startDate: '2026-10-01', endDate: '2026-10-30' },
        { startDate: '2026-10-31', endDate: '2026-11-15' },
      ]);
      expect(splitIsoDateRangeIntoChunks('2024-01-01', '2026-12-09', 30, 12)).toHaveLength(12);

      const checkpoints = new InMemoryConnectorCheckpointStore();
      await checkpoints.advanceCheckpoint(
        { workspaceId: ADMIN.workspaceId, connectionId: '11111111-1111-4111-8111-111111111111', connectorId: 'tiktok-ads-oauth', resourceScope: '700123' },
        { cursorWatermark: 'tiktok-ads:period:2026-10-01', recordsPersistedDelta: 1, syncOutcome: 'persisted_new_records', updatedAt: '2026-10-02T00:00:00.000Z' },
      );
      const observations: AdsReportingObservation[] = [];
      const store: AdsReportingStore = {
        record: vi.fn(async (input) => { const o = { ...input, id: `o-${observations.length + 1}`, observedAt: '2026-12-09T00:00:00.000Z' }; observations.push(o); return o; }),
        recordDelivery: vi.fn(async () => ({ duplicate: false })),
        revise: vi.fn(async () => ({ revision: 1, conflict: false })),
        list: vi.fn(async () => []),
      };
      const seenRanges: Array<{ start: string; end: string }> = [];
      const fetcher = vi.fn<TikTokAdsHttpFetcher>(async (url) => {
        const parsed = new URL(url);
        if (parsed.pathname === '/open_api/v1.3/report/integrated/get/') {
          seenRanges.push({ start: parsed.searchParams.get('start_date')!, end: parsed.searchParams.get('end_date')! });
          return {
            status: 200, ok: true,
            json: async () => ({
              code: 0,
              data: {
                list: [{
                  dimensions: { campaign_id: 'tt-chunk', stat_time_day: `${parsed.searchParams.get('end_date')} 00:00:00` },
                  metrics: { campaign_name: 'Chunked', currency: 'VND', impressions: '100', clicks: '5', spend: '10000' },
                }],
              },
            }),
          };
        }
        return { status: 200, ok: true, json: async () => ({ code: 0, data: { list: [{ campaign_id: 'tt-chunk' }] } }) };
      });

      const connector = new TikTokAdsConnectorService(
        makeFakeSource(), new AesGcmCredentialBroker(randomBytes(32)), fetcher, LIVE_RUNTIME,
        () => new Date('2026-12-09T08:00:00.000Z'), null, new AdsConnectorDestinationBridge(store, checkpoints),
      );
      const conn = await connector.validateAndConnect(ADMIN, { advertiserId: '700123', accessToken: 'tt_token_12345678' });
      await connector.syncCampaigns(ADMIN, conn.connectionId, { limit: 20, lookbackDays: 0 });
      expect(seenRanges).toEqual([
        { start: '2026-10-01', end: '2026-10-30' },
        { start: '2026-10-31', end: '2026-11-29' },
        { start: '2026-11-30', end: '2026-12-09' },
      ]);

      // TikTok discovery enrichment via advertiser/info/
      const oauthFetcher: OAuthFetcher = vi.fn(async (url) => {
        if (url.includes('oauth2/access_token')) return { ok: true, status: 200, json: async () => ({ code: 0, data: { access_token: 'tt-tok-enrich', expires_in: 86400 } }) };
        if (url.includes('oauth2/advertiser/get')) return { ok: true, status: 200, json: async () => ({ code: 0, data: { list: [{ advertiser_id: '700123', advertiser_name: 'Base Name' }] } }) };
        if (url.includes('advertiser/info')) {
          const u = new URL(url);
          expect(JSON.parse(u.searchParams.get('fields')!)).toEqual(['name', 'currency', 'status', 'timezone']);
          return { ok: true, status: 200, json: async () => ({ code: 0, data: { list: [{ advertiser_id: '700123', name: 'VN Brand Shop', currency: 'VND', status: 'STATUS_ENABLE', timezone: 'Asia/Ho_Chi_Minh' }] } }) };
        }
        return { ok: false, status: 404, json: async () => ({}) };
      });
      const oauth = new OAuthAuthorizationFlowService({ env: OAUTH_ENV, fetcher: oauthFetcher, now: () => Date.parse('2026-12-09T08:00:00.000Z') });
      const state = new URL(oauth.startAuthorization('tiktok-ads-oauth', ADMIN).authorizeUrl).searchParams.get('state')!;
      const grant = await oauth.handleCallback({ connectorId: 'tiktok-ads-oauth', authCode: 'tt-code', state, actor: ADMIN });
      const disc = await oauth.discoverGrantResources(ADMIN, grant.grantId);
      expect(disc.resources[0]).toMatchObject({
        resourceId: '700123', displayName: 'VN Brand Shop',
        metadata: { currency: 'VND', timezone: 'Asia/Ho_Chi_Minh', status: 'STATUS_ENABLE' },
      });
    });
  });

  describe('3. Meta unified v22.0, 2-step fb_exchange_token upgrade, & rate-limit code separation', () => {
    it('validates Meta Graph API version, upgrades short-lived token to 60-day long-lived token, and falls back gracefully', async () => {
      expect(resolveMetaGraphApiVersion({})).toBe('v22.0');
      expect(resolveMetaGraphApiVersion({ META_GRAPH_API_VERSION: 'v23.0' })).toBe('v23.0');
      for (const bad of ['v22', 'v22.0/evil', '22.0', 'v22.00']) {
        expect(() => resolveMetaGraphApiVersion({ META_GRAPH_API_VERSION: bad })).toThrow(/INPUT_INVALID/);
      }

      const tokenCalls: string[] = [];
      const fetcher: OAuthFetcher = vi.fn(async (url, init) => {
        if (url.includes('/v22.0/oauth/access_token')) {
          const body = String(init?.body ?? '');
          tokenCalls.push(body);
          if (body.includes('grant_type=fb_exchange_token')) {
            return { ok: true, status: 200, json: async () => ({ access_token: 'meta-long-lived-60d', expires_in: 5184000 }) };
          }
          return { ok: true, status: 200, json: async () => ({ access_token: 'meta-short-lived-1h', expires_in: 3600 }) };
        }
        if (url.includes('/v22.0/me/adaccounts')) {
          return { ok: true, status: 200, json: async () => ({ data: [{ id: 'act_111', name: 'Meta Main' }] }) };
        }
        return { ok: false, status: 404, json: async () => ({}) };
      });
      const broker = new AesGcmCredentialBroker(randomBytes(32), () => new Date('2026-12-09T08:00:00.000Z'));
      const oauth = new OAuthAuthorizationFlowService({
        env: OAUTH_ENV, fetcher, now: () => Date.parse('2026-12-09T08:00:00.000Z'),
        sourceIntegration: makeFakeSource(), credentialBroker: broker, resolveRuntime: LIVE_RUNTIME,
      });
      const state = new URL(oauth.startAuthorization('meta-ads-oauth', ADMIN).authorizeUrl).searchParams.get('state')!;
      const grant = await oauth.handleCallback({ connectorId: 'meta-ads-oauth', code: 'mc-1', state, actor: ADMIN });
      expect(tokenCalls).toHaveLength(2);
      expect(tokenCalls[1]).toContain('grant_type=fb_exchange_token');
      expect(grant.expiresAt).toBe(new Date(Date.parse('2026-12-09T08:00:00.000Z') + 5184000 * 1000).toISOString());
      expect(JSON.stringify(grant)).not.toContain('meta-long-lived-60d');
      expect(JSON.stringify(grant)).not.toContain('meta-secret-never-echo');

      const activated = await oauth.activateGrant(ADMIN, grant.grantId, { resourceId: 'act_111' });
      const lease = await broker.resolve<OAuth2CredentialBundle>({
        workspaceId: ADMIN.workspaceId, connectionId: activated.connectionId, connectorId: 'meta-ads-oauth',
        resourceId: 'act_111', capability: 'sync', executionMode: 'live', connectionStatus: 'active',
      });
      expect(lease.bundle.accessToken).toBe('meta-long-lived-60d');
    });

    it('separates Meta rate-limit codes (4, 17, 32, 613, 80000-80004) from auth codes (10, 102, 190, 200, 294)', async () => {
      const provider = STRATEGIC_OAUTH_PROVIDERS['meta-ads-oauth'];
      for (const rl of [4, 17, 32, 613, 80000, 80001, 80002, 80004]) {
        expect(parseProviderTokenPayload(provider, { error: { code: rl } }, Date.now())).toMatchObject({
          ok: false, reauthRequired: false, rateLimited: true,
        });
      }
      for (const auth of [10, 102, 190, 200, 294]) {
        expect(parseProviderTokenPayload(provider, { error: { code: auth } }, Date.now())).toMatchObject({
          ok: false, reauthRequired: true,
        });
      }

      const fetcher = vi.fn(async () => ({ status: 400, ok: false, json: async () => ({ error: { code: 80004, message: 'Too many calls' } }) }));
      const connector = new MetaAdsOAuthConnectorService(makeFakeSource(), new AesGcmCredentialBroker(randomBytes(32)), fetcher, LIVE_RUNTIME);
      await expect(connector.validateAndConnect(ADMIN, { adAccountId: 'act_123', accessToken: 'EAA_meta_token_123456' }))
        .rejects.toMatchObject({ code: 'RATE_LIMITED', status: 429 });

      fetcher.mockResolvedValueOnce({ status: 400, ok: false, json: async () => ({ error: { code: 102, message: 'Session expired' } }) });
      await expect(connector.validateAndConnect(ADMIN, { adAccountId: 'act_123', accessToken: 'EAA_meta_token_123456' }))
        .rejects.toMatchObject({ code: 'TOKEN_VALIDATION_FAILED', status: 401 });
    });
  });

  describe('4. Pancake POS Unix-second <=7d window, Asia/Ho_Chi_Minh naive timestamps, & error_code 105', () => {
    it('bounds incremental /orders windows to <=7 days, parses naive timestamps as +07:00, and maps error_code 105 to 401', async () => {
      const startSec = Math.floor(Date.parse('2026-11-20T00:00:00.000Z') / 1000);
      const endSec = Math.floor(Date.parse('2026-12-09T00:00:00.000Z') / 1000);
      const windows = splitUnixSecondWindow(startSec, endSec);
      expect(windows).toHaveLength(3);
      for (const w of windows) expect(w.endSec - w.startSec).toBeLessThanOrEqual(7 * 86_400);

      // Naive timestamp '2026-12-08 15:30:00' is 08:30:00Z in Asia/Ho_Chi_Minh (+07:00), < 08:45:00Z watermark!
      expect(parsePancakePosTimestampMs('2026-12-08 15:30:00')).toBe(Date.parse('2026-12-08T08:30:00.000Z'));
      const filtered = filterIncrementalPosOrders(
        [
          { id: 'old-naive', updated_at: '2026-12-08 15:30:00' },
          { id: 'new-naive', updated_at: '2026-12-08T16:00:00' },
          { id: 'new-utc', updated_at: '2026-12-08T08:45:00Z' },
        ],
        '2026-12-08T08:45:00.000Z',
      );
      expect((filtered as Array<{ id: string }>).map((o) => o.id)).toEqual(['new-naive', 'new-utc']);

      // error_code === 105 maps to TOKEN_VALIDATION_FAILED (401)
      const fetcher = vi.fn<PancakePosHttpFetcher>(async () => ({
        status: 200, ok: true, json: async () => ({ error_code: 105, message: 'Invalid api_key' }),
      }));
      const connector = new PancakePosConnectorService(
        makeFakeSource(), new AesGcmCredentialBroker(randomBytes(32)), fetcher, LIVE_RUNTIME,
        () => new Date('2026-12-09T00:00:00.000Z'), new PancakePosDestinationBridge(null, null),
      );
      await expect(connector.validateAndConnect(ADMIN, { shopId: 'shop-1', posApiKey: 'pos_key_12345678' }))
        .rejects.toMatchObject({ code: 'TOKEN_VALIDATION_FAILED', status: 401 });
    });
  });

  describe('5. Zalo OA auth (-217, -221..-226) vs retryable rate-limit (-209, -230, -231, -320) classification', () => {
    it('classifies Zalo auth/scope errors as 401/reauth and rate-limit errors as retryable 429', async () => {
      const provider = STRATEGIC_OAUTH_PROVIDERS['zalo-oa-oauth'];
      for (const authCode of [-217, -221, -222, -223, -224, -226]) {
        expect(parseProviderTokenPayload(provider, { error: authCode }, Date.now())).toMatchObject({
          ok: false, reauthRequired: true,
        });
      }
      for (const rlCode of [-209, -230, -231, -320]) {
        expect(parseProviderTokenPayload(provider, { error: rlCode }, Date.now())).toMatchObject({
          ok: false, reauthRequired: false, rateLimited: true,
        });
      }

      const fetcher = vi.fn<ZaloOaHttpFetcher>(async () => ({
        status: 200, ok: true, json: async () => ({ error: -209, message: 'Quota exceeded' }),
      }));
      const source = { ...makeFakeSource(), intake: vi.fn() };
      const connector = new ZaloOaConnectorService(source, new AesGcmCredentialBroker(randomBytes(32)), fetcher, LIVE_RUNTIME);
      await expect(connector.validateAndConnect(ADMIN, { oaId: 'oa_123', accessToken: 'zalo_token_123456' }))
        .rejects.toMatchObject({ code: 'RATE_LIMITED', status: 429 });

      fetcher.mockResolvedValueOnce({ status: 200, ok: true, json: async () => ({ error: -222, message: 'Permission denied' }) });
      await expect(connector.validateAndConnect(ADMIN, { oaId: 'oa_123', accessToken: 'zalo_token_123456' }))
        .rejects.toMatchObject({ code: 'TOKEN_VALIDATION_FAILED', status: 401 });
    });
  });
});
