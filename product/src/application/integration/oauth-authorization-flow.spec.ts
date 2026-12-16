import { createHash, randomBytes } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { AuthContext } from '../../ports/auth';
import type { OAuth2CredentialBundle } from '../../ports/connector-credential-bundle';
import { AesGcmCredentialBroker } from '../../ports/connector-credential-crypto';
import type { SourceConnection } from '../../ports/source-observation';
import {
  OAuthAuthorizationFlowService,
  OAuthFlowError,
  STRATEGIC_OAUTH_CONNECTOR_IDS,
  STRATEGIC_OAUTH_PROVIDERS,
  type OAuthFetcher,
  type OAuthSourceConnectionPort,
} from './oauth-authorization-flow';

const ADMIN_A: AuthContext = { workspaceId: 'ws-alpha', userId: 'u-admin-a', role: 'admin', isDemo: false };
const ADMIN_A2: AuthContext = { workspaceId: 'ws-alpha', userId: 'u-admin-a2', role: 'admin', isDemo: false };
const ADMIN_B: AuthContext = { workspaceId: 'ws-beta', userId: 'u-admin-b', role: 'admin', isDemo: false };
const MANAGER_A: AuthContext = { workspaceId: 'ws-alpha', userId: 'u-mgr-a', role: 'manager', isDemo: false };
const SALES_A: AuthContext = { workspaceId: 'ws-alpha', userId: 'u-sales-a', role: 'sales', isDemo: false };
const DEMO_ADMIN: AuthContext = { workspaceId: 'ws-demo', userId: 'u-demo', role: 'admin', isDemo: true };

const FULL_ENV: NodeJS.ProcessEnv = {
  DEPLOYMENT_MODE: 'production',
  PROVIDER_EXECUTION_MODE: 'live',
  LIVE_PROVIDERS_AUTHORIZED: 'true',
  PUBLIC_BASE_URL: 'https://crm.northstart.example',
  OAUTH_META_CLIENT_ID: 'meta-app-123',
  OAUTH_META_CLIENT_SECRET: 'meta-secret-xyz',
  OAUTH_GOOGLE_ADS_CLIENT_ID: 'google-client-456',
  OAUTH_GOOGLE_ADS_CLIENT_SECRET: 'google-secret-xyz',
  OAUTH_TIKTOK_ADS_CLIENT_ID: 'tiktok-app-789',
  OAUTH_TIKTOK_ADS_CLIENT_SECRET: 'tiktok-secret-xyz',
  OAUTH_ZALO_OA_CLIENT_ID: 'zalo-app-321',
  OAUTH_ZALO_OA_CLIENT_SECRET: 'zalo-secret-xyz',
};

const LIVE_RUNTIME = () => ({ deploymentMode: 'production' as const, providerExecutionMode: 'live' as const, liveProvidersAuthorized: true });

function createFakeSource(): OAuthSourceConnectionPort & { readonly items: Map<string, SourceConnection> } {
  let seq = 0;
  const items = new Map<string, SourceConnection>();
  return {
    items,
    async createConnection(ctx, input) {
      seq += 1;
      const conn: SourceConnection = {
        id: `00000000-0000-4000-8000-${String(seq).padStart(12, '0')}`,
        workspaceId: ctx.workspaceId,
        provider: input.provider,
        route: input.route,
        pageId: input.pageId,
        status: 'active',
        health: 'LIVE_READ_ONLY',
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
      const found = items.get(id);
      if (!found || found.workspaceId !== ctx.workspaceId) throw new Error('CONNECTION_NOT_FOUND');
      const revoked: SourceConnection = { ...found, status: 'revoked' };
      items.set(id, revoked);
      return revoked;
    },
  };
}

describe('OAuthAuthorizationFlowService (§§4-7)', () => {
  it('enforces real provider-specific §6 protocol profiles and rejects deferred hubspot-oauth', () => {
    expect(STRATEGIC_OAUTH_CONNECTOR_IDS).toEqual([
      'meta-ads-oauth', 'meta-lead-ads-oauth', 'google-ads-oauth', 'tiktok-ads-oauth', 'zalo-oa-oauth',
    ]);
    const service = new OAuthAuthorizationFlowService({ env: FULL_ENV });
    expect(() => service.getStatus('hubspot-oauth')).toThrow(OAuthFlowError);

    const gads = service.getStatus('google-ads-oauth');
    expect(gads.providerScopeIsReadOnly).toBe(false);
    expect(gads.readOnlyEnforcement).toBe('north_start_capability_boundary');
    expect(gads.additionalCredentialsRequired).toEqual([]);
    expect(gads.requestedScopes).toEqual(['https://www.googleapis.com/auth/adwords']);
    expect(gads.pkceRequired).toBe(true);
    expect(gads.grantedScopesValidation).toBe('require_all_requested');
    expect(gads.stateStoreDurability).toBe('process_local_single_instance');
    expect(gads.disclosure).toContain('not inherently read-only');

    const tiktok = STRATEGIC_OAUTH_PROVIDERS['tiktok-ads-oauth'];
    expect(tiktok.clientIdParam).toBe('app_id');
    expect(tiktok.callbackCodeParam).toBe('auth_code');
    expect(tiktok.appPermissionsModel).toBe('portal_configured_app_permissions');
    expect(tiktok.requestedScopes).toEqual([]);
    expect(tiktok.resourceDiscoveryKind).toBe('tiktok_advertisers');

    const zalo = STRATEGIC_OAUTH_PROVIDERS['zalo-oa-oauth'];
    expect(zalo.clientIdParam).toBe('app_id');
    expect(zalo.pkceRequired).toBe(true);
    expect(zalo.secretHeader).toBe('secret_key');
    expect(zalo.appPermissionsModel).toBe('portal_configured_app_permissions');
    expect(zalo.requestedScopes).toEqual([]);
    expect(zalo.refreshStrategy).toBe('rotating_refresh_token');

    const metaAds = STRATEGIC_OAUTH_PROVIDERS['meta-ads-oauth'];
    expect(metaAds.authorizeUrl).toBe('https://www.facebook.com/v22.0/dialog/oauth');
    expect(metaAds.requestedScopes).toEqual(['ads_read', 'business_management']);

    const metaLead = STRATEGIC_OAUTH_PROVIDERS['meta-lead-ads-oauth'];
    expect(metaLead.requestedScopes).toEqual(['pages_show_list', 'leads_retrieval', 'pages_read_engagement']);
    expect(metaLead.requestedScopes).not.toContain('pages_messaging');
  });

  it('generates protocol-accurate authorize URLs for all 5 connectors without fabricated TikTok/Zalo scopes', () => {
    const service = new OAuthAuthorizationFlowService({ env: FULL_ENV, now: () => 1_760_000_000_000 });

    const metaAds = new URL(service.startAuthorization('meta-ads-oauth', ADMIN_A).authorizeUrl);
    expect(metaAds.origin + metaAds.pathname).toBe('https://www.facebook.com/v22.0/dialog/oauth');
    expect(metaAds.searchParams.get('scope')).toBe('ads_read,business_management');

    const metaLead = new URL(service.startAuthorization('meta-lead-ads-oauth', ADMIN_A).authorizeUrl);
    expect(metaLead.searchParams.get('scope')).toBe('pages_show_list,leads_retrieval,pages_read_engagement');

    const gads = new URL(service.startAuthorization('google-ads-oauth', ADMIN_A).authorizeUrl);
    expect(gads.origin + gads.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(gads.searchParams.get('scope')).toBe('https://www.googleapis.com/auth/adwords');
    expect(gads.searchParams.get('access_type')).toBe('offline');
    expect(gads.searchParams.get('include_granted_scopes')).toBe('false');
    expect(gads.searchParams.get('code_challenge_method')).toBe('S256');

    const tiktok = new URL(service.startAuthorization('tiktok-ads-oauth', ADMIN_A).authorizeUrl);
    expect(tiktok.origin + tiktok.pathname).toBe('https://business-api.tiktok.com/portal/auth');
    expect(tiktok.searchParams.get('app_id')).toBe('tiktok-app-789');
    expect(tiktok.searchParams.get('client_id')).toBeNull();
    expect(tiktok.searchParams.get('scope')).toBeNull();

    const zalo = new URL(service.startAuthorization('zalo-oa-oauth', ADMIN_A).authorizeUrl);
    expect(zalo.origin + zalo.pathname).toBe('https://oauth.zaloapp.com/v4/oa/permission');
    expect(zalo.searchParams.get('app_id')).toBe('zalo-app-321');
    expect(zalo.searchParams.get('scope')).toBeNull();
    expect(zalo.searchParams.get('code_challenge')).toMatch(/^[\w-]{43}$/);
  });

  it('fails closed when unconfigured and enforces admin-only non-demo authorization', async () => {
    const unconf = new OAuthAuthorizationFlowService({ env: { DEPLOYMENT_MODE: 'production' } });
    expect(unconf.getStatus('meta-ads-oauth')).toMatchObject({ configured: false, mode: 'token_paste_only' });
    expect(() => unconf.startAuthorization('meta-ads-oauth', ADMIN_A)).toThrow(
      expect.objectContaining({ code: 'OAUTH_APP_NOT_CONFIGURED', status: 503 }),
    );
    const service = new OAuthAuthorizationFlowService({ env: FULL_ENV });
    for (const actor of [null, MANAGER_A, SALES_A, DEMO_ADMIN]) {
      expect(() => service.startAuthorization('google-ads-oauth', actor)).toThrow(OAuthFlowError);
    }
  });

  it('completes Google Ads full lifecycle: browser callback, discovery, activation without a Developer Token, and single-use grant', async () => {
    let capturedTokenBody = '';
    const fetcher: OAuthFetcher = vi.fn(async (url, init) => {
      if (url.includes('oauth2.googleapis.com/token')) {
        capturedTokenBody = String(init?.body ?? '');
        return {
          ok: true, status: 200,
          json: async () => ({
            access_token: 'ya29.gads-secret-access',
            refresh_token: '1//gads-secret-refresh',
            token_type: 'Bearer',
            expires_in: 3600,
            scope: 'https://www.googleapis.com/auth/adwords',
          }),
        };
      }
      if (url.includes('customers:listAccessibleCustomers')) {
        expect(init?.headers).not.toHaveProperty('developer-token');
        return { ok: true, status: 200, json: async () => ({ resourceNames: ['customers/1234567890', 'customers/9876543210'] }) };
      }
      if (url.includes('googleAds:search')) {
        expect(init?.headers).not.toHaveProperty('developer-token');
        if (String(init?.body).includes('FROM customer_client')) {
          expect(init?.headers).toHaveProperty('login-customer-id', '1234567890');
          return { ok: true, status: 200, json: async () => ({ results: [{ customerClient: { id: '1212121212', descriptiveName: 'Child account' } }] }) };
        }
        const manager = url.includes('/customers/1234567890/');
        return { ok: true, status: 200, json: async () => ({
          results: [{ customer: { manager, descriptiveName: manager ? 'MCC' : 'Direct account' } }],
        }) };
      }
      throw new Error(`Unexpected URL ${url}`);
    });
    const source = createFakeSource();
    const broker = new AesGcmCredentialBroker(randomBytes(32), () => new Date(1_760_000_000_000));
    const service = new OAuthAuthorizationFlowService({
      env: FULL_ENV, fetcher, now: () => 1_760_000_000_000,
      sourceIntegration: source, credentialBroker: broker, resolveRuntime: LIVE_RUNTIME,
    });

    const started = service.startAuthorization('google-ads-oauth', ADMIN_A);
    const authUrl = new URL(started.authorizeUrl);
    const state = authUrl.searchParams.get('state')!;
    const challenge = authUrl.searchParams.get('code_challenge')!;

    const cb = await service.handleBrowserCallback({
      connectorId: 'google-ads-oauth',
      query: { code: 'google-auth-code-001', state },
      actor: ADMIN_A,
    });
    expect(cb.ok).toBe(true);
    expect(cb.grantId).toBeTruthy();
    expect(cb.redirectUrl).toBe(`/v1/app/#/integrations?oauthGrant=${encodeURIComponent(cb.grantId!)}&connectorId=google-ads-oauth`);
    expect(cb.redirectUrl).not.toContain('ya29.gads-secret-access');
    expect(cb.redirectUrl).not.toContain('1//gads-secret-refresh');
    expect(cb.redirectUrl).not.toContain('google-auth-code-001');

    // Verify PKCE S256 verifier matches challenge.
    const verifier = new URLSearchParams(capturedTokenBody).get('code_verifier')!;
    expect(createHash('sha256').update(verifier, 'utf8').digest('base64url')).toBe(challenge);

    // Discover authorized customer accounts.
    const discovered = await service.discoverGrantResources(ADMIN_A, cb.grantId!);
    expect(discovered.resources.map((r) => r.resourceId)).toEqual(['1234567890', '9876543210', '1212121212']);
    expect(discovered.providerScopeIsReadOnly).toBe(false);
    expect(discovered.readOnlyEnforcement).toBe('north_start_capability_boundary');

    // Fail closed if activating an unauthorized resourceId.
    await expect(
      service.activateGrant(ADMIN_A, cb.grantId!, { resourceId: '1111111111', additionalCredentials: { developerToken: 'DEV_TOKEN_123456' } }),
    ).rejects.toMatchObject({ code: 'OAUTH_RESOURCE_NOT_AUTHORIZED', status: 403 });

    expect(discovered.resources[2].metadata.loginCustomerId).toBe('1234567890');

    // Activate a child discovered through its authorized manager account.
    const activated = await service.activateGrant(ADMIN_A, cb.grantId!, {
      resourceId: '1212121212',
    });
    expect(activated).toMatchObject({
      status: 'ACTIVE', connectorId: 'google-ads-oauth', provider: 'google-ads',
      resourceId: '1212121212', credentialVersion: 1, executionMode: 'live',
      providerScopeIsReadOnly: false, readOnlyEnforcement: 'north_start_capability_boundary',
    });
    expect(JSON.stringify(activated)).not.toContain('ya29.gads-secret-access');
    expect(JSON.stringify(activated)).not.toContain('DEV_TOKEN_123456');

    const lease = await broker.resolve<OAuth2CredentialBundle & { loginCustomerId: string }>({
      workspaceId: ADMIN_A.workspaceId, connectionId: activated.connectionId, connectorId: 'google-ads-oauth',
      resourceId: '1212121212', capability: 'sync', executionMode: 'live', connectionStatus: 'active',
    });
    expect(lease.bundle.accessToken).toBe('ya29.gads-secret-access');
    expect(lease.bundle.refreshToken).toBe('1//gads-secret-refresh');
    expect(lease.bundle).not.toHaveProperty('developerToken');
    expect(lease.bundle.loginCustomerId).toBe('1234567890');

    // Single-use grant: second activation fails with 404.
    await expect(
      service.activateGrant(ADMIN_A, cb.grantId!, { resourceId: '1234567890', additionalCredentials: { developerToken: 'DEV_TOKEN_123456' } }),
    ).rejects.toMatchObject({ code: 'OAUTH_GRANT_NOT_FOUND', status: 404 });
  });

  it('handles Meta Ads, Meta Lead Ads (page token isolation), TikTok auth_code, and Zalo OA discovery + activation', async () => {
    const fetcher: OAuthFetcher = vi.fn(async (url, init) => {
      if (url.includes('graph.facebook.com/v22.0/oauth/access_token')) {
        return { ok: true, status: 200, json: async () => ({ access_token: 'meta-user-secret', expires_in: 5184000 }) };
      }
      if (url.includes('/v22.0/me/adaccounts')) {
        return { ok: true, status: 200, json: async () => ({ data: [{ id: 'act_555', name: 'Growth Ads', account_status: 1, currency: 'VND', timezone_name: 'Asia/Ho_Chi_Minh' }] }) };
      }
      if (url.includes('/v22.0/me/accounts')) {
        return { ok: true, status: 200, json: async () => ({ data: [{ id: 'page_999', name: 'North Start Page', access_token: 'META_PAGE_SECRET_TOKEN_NEVER_LEAK' }] }) };
      }
      if (url.includes('tiktok.com/open_api/v1.3/oauth2/access_token')) {
        expect(JSON.parse(String(init?.body))).toEqual({ app_id: 'tiktok-app-789', secret: 'tiktok-secret-xyz', auth_code: 'tt-auth-code' });
        return { ok: true, status: 200, json: async () => ({ code: 0, data: { access_token: 'tt-access-secret', expires_in: 86400 } }) };
      }
      if (url.includes('tiktok.com/open_api/v1.3/oauth2/advertiser/get')) {
        return { ok: true, status: 200, json: async () => ({ code: 0, data: { list: [{ advertiser_id: '700123', advertiser_name: 'TikTok Shop VN' }] } }) };
      }
      if (url.includes('oauth.zaloapp.com/v4/oa/access_token')) {
        expect((init?.headers as Record<string, string>).secret_key).toBe('zalo-secret-xyz');
        return { ok: true, status: 200, json: async () => ({ access_token: 'zalo-access-1', refresh_token: 'zalo-refresh-1', expires_in: '90000' }) };
      }
      if (url.includes('openapi.zalo.me/v2.0/oa/getoa')) {
        return { ok: true, status: 200, json: async () => ({ error: 0, data: { oa_id: 'oa_888', name: 'North Start OA', is_verified: true } }) };
      }
      throw new Error(`Unexpected URL ${url}`);
    });
    const source = createFakeSource();
    const broker = new AesGcmCredentialBroker(randomBytes(32), () => new Date(1_760_000_000_000));
    const service = new OAuthAuthorizationFlowService({
      env: FULL_ENV, fetcher, now: () => 1_760_000_000_000,
      sourceIntegration: source, credentialBroker: broker, resolveRuntime: LIVE_RUNTIME,
    });

    // 1) Meta Ads
    const maState = new URL(service.startAuthorization('meta-ads-oauth', ADMIN_A).authorizeUrl).searchParams.get('state')!;
    const maGrant = await service.handleCallback({ connectorId: 'meta-ads-oauth', code: 'mc1', state: maState, actor: ADMIN_A });
    const maRes = await service.discoverGrantResources(ADMIN_A, maGrant.grantId);
    expect(maRes.resources[0]).toMatchObject({ resourceId: 'act_555', resourceType: 'meta_ad_account' });
    const maAct = await service.activateGrant(ADMIN_A, maGrant.grantId, { resourceId: 'act_555' });
    expect(maAct.provider).toBe('meta-ads');

    // 2) Meta Lead Ads — page access token is NEVER leaked in discovery yet IS sealed in broker!
    const mlState = new URL(service.startAuthorization('meta-lead-ads-oauth', ADMIN_A).authorizeUrl).searchParams.get('state')!;
    const mlGrant = await service.handleCallback({ connectorId: 'meta-lead-ads-oauth', code: 'ml1', state: mlState, actor: ADMIN_A });
    const mlRes = await service.discoverGrantResources(ADMIN_A, mlGrant.grantId);
    expect(JSON.stringify(mlRes)).not.toContain('META_PAGE_SECRET_TOKEN_NEVER_LEAK');
    const mlAct = await service.activateGrant(ADMIN_A, mlGrant.grantId, { resourceId: 'page_999' });
    const mlLease = await broker.resolve<OAuth2CredentialBundle>({
      workspaceId: ADMIN_A.workspaceId, connectionId: mlAct.connectionId, connectorId: 'meta-lead-ads-oauth',
      resourceId: 'page_999', capability: 'sync', executionMode: 'live', connectionStatus: 'active',
    });
    expect(mlLease.bundle.accessToken).toBe('META_PAGE_SECRET_TOKEN_NEVER_LEAK');

    // 3) TikTok Ads — uses `auth_code` query param on browser callback!
    const ttState = new URL(service.startAuthorization('tiktok-ads-oauth', ADMIN_A).authorizeUrl).searchParams.get('state')!;
    const ttCb = await service.handleBrowserCallback({
      connectorId: 'tiktok-ads-oauth', query: { auth_code: 'tt-auth-code', state: ttState }, actor: ADMIN_A,
    });
    expect(ttCb.ok).toBe(true);
    const ttRes = await service.discoverGrantResources(ADMIN_A, ttCb.grantId!);
    expect(ttRes.resources[0]).toMatchObject({ resourceId: '700123', resourceType: 'tiktok_advertiser' });
    const ttAct = await service.activateGrant(ADMIN_A, ttCb.grantId!, { resourceId: '700123' });
    expect(ttAct.provider).toBe('tiktok-ads');

    // 4) Zalo OA
    const zState = new URL(service.startAuthorization('zalo-oa-oauth', ADMIN_A).authorizeUrl).searchParams.get('state')!;
    const zGrant = await service.handleCallback({ connectorId: 'zalo-oa-oauth', code: 'zc1', state: zState, actor: ADMIN_A });
    const zRes = await service.discoverGrantResources(ADMIN_A, zGrant.grantId);
    expect(zRes.resources[0]).toMatchObject({ resourceId: 'oa_888', resourceType: 'zalo_oa' });
    const zAct = await service.activateGrant(ADMIN_A, zGrant.grantId, { resourceId: 'oa_888' });
    expect(zAct.provider).toBe('zalo-oa');
  });

  it('rejects consent denial, insufficient granted scopes, replay, expiry, wrong actor/workspace/connector, and cancellation', async () => {
    let clock = 1_760_000_000_000;
    const fetcher: OAuthFetcher = vi.fn(async (url) => {
      if (url.includes('oauth2.googleapis.com')) {
        return { ok: true, status: 200, json: async () => ({ access_token: 'tok', scope: 'openid email' }) };
      }
      return { ok: true, status: 200, json: async () => ({ access_token: 'tok', expires_in: 3600 }) };
    });
    const service = new OAuthAuthorizationFlowService({
      env: FULL_ENV, fetcher, now: () => clock, stateTtlMs: 60_000, grantTtlMs: 120_000,
    });

    // Consent denial redirects safely and consumes state.
    const deniedState = new URL(service.startAuthorization('meta-ads-oauth', ADMIN_A).authorizeUrl).searchParams.get('state')!;
    const denied = await service.handleBrowserCallback({
      connectorId: 'meta-ads-oauth', query: { error: 'access_denied', state: deniedState }, actor: ADMIN_A,
    });
    expect(denied).toMatchObject({ ok: false, errorCode: 'OAUTH_CONSENT_DENIED' });
    expect(denied.redirectUrl).toBe('/v1/app/#/integrations?oauthError=OAUTH_CONSENT_DENIED&connectorId=meta-ads-oauth');
    await expect(
      service.handleCallback({ connectorId: 'meta-ads-oauth', code: 'c1', state: deniedState, actor: ADMIN_A }),
    ).rejects.toMatchObject({ code: 'OAUTH_STATE_REPLAYED', status: 400 });

    // Insufficient granted scopes on Google Ads fail closed with 403.
    const gState = new URL(service.startAuthorization('google-ads-oauth', ADMIN_A).authorizeUrl).searchParams.get('state')!;
    await expect(
      service.handleCallback({ connectorId: 'google-ads-oauth', code: 'gc1', state: gState, actor: ADMIN_A }),
    ).rejects.toMatchObject({ code: 'OAUTH_SCOPES_INSUFFICIENT', status: 403 });

    // Cross-workspace / wrong-actor / wrong-connector state mismatches.
    const s1 = new URL(service.startAuthorization('meta-ads-oauth', ADMIN_A).authorizeUrl).searchParams.get('state')!;
    await expect(service.handleCallback({ connectorId: 'meta-ads-oauth', code: 'c', state: s1, actor: ADMIN_B })).rejects.toMatchObject({ code: 'OAUTH_STATE_MISMATCH', status: 403 });
    const s2 = new URL(service.startAuthorization('meta-ads-oauth', ADMIN_A).authorizeUrl).searchParams.get('state')!;
    await expect(service.handleCallback({ connectorId: 'meta-ads-oauth', code: 'c', state: s2, actor: ADMIN_A2 })).rejects.toMatchObject({ code: 'OAUTH_STATE_MISMATCH', status: 403 });
    const s3 = new URL(service.startAuthorization('meta-ads-oauth', ADMIN_A).authorizeUrl).searchParams.get('state')!;
    await expect(service.handleCallback({ connectorId: 'meta-lead-ads-oauth', code: 'c', state: s3, actor: ADMIN_A })).rejects.toMatchObject({ code: 'OAUTH_STATE_MISMATCH', status: 403 });

    // Grant isolation, cancellation, and expiry.
    const s4 = new URL(service.startAuthorization('meta-ads-oauth', ADMIN_A).authorizeUrl).searchParams.get('state')!;
    const g4 = await service.handleCallback({ connectorId: 'meta-ads-oauth', code: 'c4', state: s4, actor: ADMIN_A });
    await expect(service.discoverGrantResources(ADMIN_B, g4.grantId)).rejects.toMatchObject({ code: 'OAUTH_GRANT_MISMATCH', status: 403 });
    expect(await service.cancelGrant(ADMIN_A, g4.grantId)).toEqual({ cancelled: true, grantId: g4.grantId, connectorId: 'meta-ads-oauth' });
    await expect(service.discoverGrantResources(ADMIN_A, g4.grantId)).rejects.toMatchObject({ code: 'OAUTH_GRANT_NOT_FOUND', status: 404 });

    const s5 = new URL(service.startAuthorization('meta-ads-oauth', ADMIN_A).authorizeUrl).searchParams.get('state')!;
    const g5 = await service.handleCallback({ connectorId: 'meta-ads-oauth', code: 'c5', state: s5, actor: ADMIN_A });
    clock += 125_000;
    await expect(service.discoverGrantResources(ADMIN_A, g5.grantId)).rejects.toMatchObject({ code: 'OAUTH_GRANT_EXPIRED', status: 410 });
  });

  it('refreshes server-side tokens with rotation, concurrent single-flight deduplication, and REAUTHORIZATION_REQUIRED on missing/revoked refresh tokens', async () => {
    let refreshCalls = 0;
    const fetcher: OAuthFetcher = vi.fn(async (url) => {
      if (url.includes('oauth.zaloapp.com/v4/oa/access_token')) {
        refreshCalls += 1;
        await new Promise((r) => setTimeout(r, 15));
        return {
          ok: true, status: 200,
          json: async () => ({ access_token: `zalo-access-v${refreshCalls + 1}`, refresh_token: `zalo-refresh-v${refreshCalls + 1}`, expires_in: '90000' }),
        };
      }
      if (url.includes('oauth2.googleapis.com/token')) {
        return { ok: false, status: 400, json: async () => ({ error: 'invalid_grant' }) };
      }
      throw new Error(`Unexpected URL ${url}`);
    });
    const source = createFakeSource();
    const broker = new AesGcmCredentialBroker(randomBytes(32), () => new Date(1_760_000_000_000));
    const service = new OAuthAuthorizationFlowService({
      env: FULL_ENV, fetcher, now: () => 1_760_000_000_000,
      sourceIntegration: source, credentialBroker: broker, resolveRuntime: LIVE_RUNTIME,
    });

    // Seed Zalo OA connection with initial encrypted bundle.
    const zaloConn = await source.createConnection(ADMIN_A, { provider: 'zalo-oa', route: 'zalo-oa-api', pageId: 'oa_1' });
    await broker.store(ADMIN_A, {
      workspaceId: ADMIN_A.workspaceId, connectionId: zaloConn.id, connectorId: 'zalo-oa-oauth', resourceId: 'oa_1',
      bundle: { strategy: 'oauth2-bundle', accessToken: 'zalo-access-v1', refreshToken: 'zalo-refresh-v1', tokenType: 'Bearer', scopes: [], expiresAt: null },
      allowedCapabilities: ['read', 'validate', 'sync'], allowedExecutionModes: ['live'],
    });

    // Fire 3 concurrent refreshes -> MUST single-flight into exactly 1 upstream HTTP call!
    const [r1, r2, r3] = await Promise.all([
      service.refreshConnectionToken(ADMIN_A, zaloConn.id, 'zalo-oa-oauth'),
      service.refreshConnectionToken(ADMIN_A, zaloConn.id, 'zalo-oa-oauth'),
      service.refreshConnectionToken(ADMIN_A, zaloConn.id, 'zalo-oa-oauth'),
    ]);
    expect(refreshCalls).toBe(1);
    expect(r1).toEqual(r2);
    expect(r2).toEqual(r3);
    expect(r1).toMatchObject({ status: 'refreshed', credentialVersion: 2, refreshTokenRotated: true, hasRefreshToken: true });
    expect(JSON.stringify(r1)).not.toContain('zalo-access-v2');
    expect(JSON.stringify(r1)).not.toContain('zalo-refresh-v2');

    const rotatedLease = await broker.resolve<OAuth2CredentialBundle>({
      workspaceId: ADMIN_A.workspaceId, connectionId: zaloConn.id, connectorId: 'zalo-oa-oauth',
      resourceId: 'oa_1', capability: 'sync', executionMode: 'live', connectionStatus: 'active',
    });
    expect(rotatedLease.bundle.accessToken).toBe('zalo-access-v2');
    expect(rotatedLease.bundle.refreshToken).toBe('zalo-refresh-v2');

    // Absent refresh token on TikTok -> 409 REAUTHORIZATION_REQUIRED.
    const ttConn = await source.createConnection(ADMIN_A, { provider: 'tiktok-ads', route: 'tiktok-ads-live', pageId: 'adv_1' });
    await broker.store(ADMIN_A, {
      workspaceId: ADMIN_A.workspaceId, connectionId: ttConn.id, connectorId: 'tiktok-ads-oauth', resourceId: 'adv_1',
      bundle: { strategy: 'oauth2-bundle', accessToken: 'tt-only-access', tokenType: 'Bearer', scopes: [], expiresAt: null },
      allowedCapabilities: ['read', 'validate', 'sync'], allowedExecutionModes: ['live'],
    });
    await expect(service.refreshConnectionToken(ADMIN_A, ttConn.id, 'tiktok-ads-oauth')).rejects.toMatchObject({
      code: 'REAUTHORIZATION_REQUIRED', status: 409,
    });

    // Upstream invalid_grant on Google Ads -> 409 REAUTHORIZATION_REQUIRED.
    const gConn = await source.createConnection(ADMIN_A, { provider: 'google-ads', route: 'google-ads-live', pageId: '1234567890' });
    await broker.store(ADMIN_A, {
      workspaceId: ADMIN_A.workspaceId, connectionId: gConn.id, connectorId: 'google-ads-oauth', resourceId: '1234567890',
      bundle: { strategy: 'oauth2-bundle', accessToken: 'g-old', refreshToken: 'g-revoked-ref', tokenType: 'Bearer', scopes: ['https://www.googleapis.com/auth/adwords'], expiresAt: null },
      allowedCapabilities: ['read', 'validate', 'sync'], allowedExecutionModes: ['live'],
    });
    await expect(service.refreshConnectionToken(ADMIN_A, gConn.id, 'google-ads-oauth')).rejects.toMatchObject({
      code: 'REAUTHORIZATION_REQUIRED', status: 409,
    });
  });

  it('derives local loopback callback for workspace OAuth in development when PUBLIC_BASE_URL is unset and stays fail-closed in staging/production (§19)', async () => {
    const savedApp = { clientId: 'ws-meta-client-001', clientSecret: 'ws-meta-secret-001' };
    const workspaceConfig = {
      get: vi.fn(async () => savedApp),
      put: vi.fn(async () => savedApp),
      delete: vi.fn(async () => undefined),
      storeState: vi.fn(async () => undefined),
      consumeState: vi.fn(async () => { throw new OAuthFlowError('OAUTH_STATE_INVALID', 400, 'invalid'); }),
    };

    const devFlow = new OAuthAuthorizationFlowService({
      env: { DEPLOYMENT_MODE: 'development', PORT: '3000' },
      workspaceConfig,
      resolveRuntime: () => ({ deploymentMode: 'development', providerExecutionMode: 'synthetic', liveProvidersAuthorized: false }),
    });
    const devStatus = await devFlow.getScopedStatus('meta-ads-oauth', ADMIN_A);
    expect(devStatus).toMatchObject({
      configured: true,
      mode: 'interactive_oauth',
      redirectUri: 'http://127.0.0.1:3000/v1/integrations/oauth/meta-ads-oauth/callback',
      authorizationStateDurability: 'postgres_single_use',
      stateStoreDurability: 'process_local_single_instance',
    });
    const started = await devFlow.startScopedAuthorization('meta-ads-oauth', ADMIN_A);
    expect(new URL(started.authorizeUrl).searchParams.get('redirect_uri')).toBe(
      'http://127.0.0.1:3000/v1/integrations/oauth/meta-ads-oauth/callback',
    );

    for (const mode of ['staging', 'production'] as const) {
      const strictFlow = new OAuthAuthorizationFlowService({
        env: { DEPLOYMENT_MODE: mode },
        workspaceConfig,
        resolveRuntime: () => ({ deploymentMode: mode, providerExecutionMode: 'live', liveProvidersAuthorized: true }),
      });
      await expect(strictFlow.getScopedStatus('meta-ads-oauth', ADMIN_A)).resolves.toMatchObject({
        configured: false,
        redirectUri: null,
        missingEnvVars: ['PUBLIC_BASE_URL'],
      });
      await expect(strictFlow.startScopedAuthorization('meta-ads-oauth', ADMIN_A)).rejects.toMatchObject({
        code: 'OAUTH_APP_NOT_CONFIGURED',
        status: 503,
      });
    }
  });
});
