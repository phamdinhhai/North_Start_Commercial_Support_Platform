import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { AuthContext } from '../../ports/auth';
import {
  OAuthAuthorizationFlowService,
  OAuthFlowError,
  STRATEGIC_OAUTH_CONNECTOR_IDS,
  type OAuthFetcher,
} from './oauth-authorization-flow';

const ADMIN_A: AuthContext = { workspaceId: 'ws-alpha', userId: 'u-admin-a', role: 'admin', isDemo: false };
const ADMIN_A2: AuthContext = { workspaceId: 'ws-alpha', userId: 'u-admin-a2', role: 'admin', isDemo: false };
const ADMIN_B: AuthContext = { workspaceId: 'ws-beta', userId: 'u-admin-b', role: 'admin', isDemo: false };
const MANAGER_A: AuthContext = { workspaceId: 'ws-alpha', userId: 'u-mgr-a', role: 'manager', isDemo: false };
const SALES_A: AuthContext = { workspaceId: 'ws-alpha', userId: 'u-sales-a', role: 'sales', isDemo: false };
const DEMO_ADMIN: AuthContext = { workspaceId: 'ws-demo', userId: 'u-demo', role: 'admin', isDemo: true };

const FULL_ENV: NodeJS.ProcessEnv = {
  DEPLOYMENT_MODE: 'production',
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

function okJson(body: unknown): OAuthFetcher {
  return vi.fn(async () => ({ ok: true, status: 200, json: async () => body }));
}

describe('OAuthAuthorizationFlowService', () => {
  it('supports exactly the 5 strategic Native-CRM connectors and rejects deferred hubspot-oauth', () => {
    expect(STRATEGIC_OAUTH_CONNECTOR_IDS).toEqual([
      'meta-ads-oauth',
      'meta-lead-ads-oauth',
      'google-ads-oauth',
      'tiktok-ads-oauth',
      'zalo-oa-oauth',
    ]);
    const service = new OAuthAuthorizationFlowService({ env: FULL_ENV });
    expect(() => service.getStatus('hubspot-oauth')).toThrow(OAuthFlowError);
    try {
      service.getStatus('hubspot-oauth');
    } catch (err) {
      expect(err).toMatchObject({ code: 'UNSUPPORTED_OAUTH_CONNECTOR', status: 404 });
    }
  });

  it('fails closed with OAUTH_APP_NOT_CONFIGURED (503) and discloses token_paste_only honestly when unconfigured', async () => {
    const service = new OAuthAuthorizationFlowService({ env: { DEPLOYMENT_MODE: 'production' } });
    const status = service.getStatus('meta-ads-oauth');
    expect(status.configured).toBe(false);
    expect(status.mode).toBe('token_paste_only');
    expect(status.redirectUri).toBeNull();
    expect(status.fallbackConnectEndpoint).toBe('/v1/integrations/connectors/meta-ads/connect');
    expect(status.missingEnvVars).toEqual(['OAUTH_META_CLIENT_ID', 'OAUTH_META_CLIENT_SECRET', 'PUBLIC_BASE_URL']);
    expect(status.disclosure).toContain('token-paste');

    expect(() => service.startAuthorization('meta-ads-oauth', ADMIN_A)).toThrow(OAuthFlowError);
    try {
      service.startAuthorization('meta-ads-oauth', ADMIN_A);
    } catch (err) {
      expect(err).toMatchObject({ code: 'OAUTH_APP_NOT_CONFIGURED', status: 503 });
    }

    await expect(
      service.handleCallback({ connectorId: 'meta-ads-oauth', code: 'abc', state: 'xyz', actor: ADMIN_A }),
    ).rejects.toMatchObject({ code: 'OAUTH_APP_NOT_CONFIGURED', status: 503 });

    await expect(
      service.refreshAccessToken({ connectorId: 'meta-ads-oauth', refreshToken: 'ref', actor: ADMIN_A }),
    ).rejects.toMatchObject({ code: 'OAUTH_APP_NOT_CONFIGURED', status: 503 });
  });

  it('rejects non-HTTPS PUBLIC_BASE_URL in production mode', () => {
    const service = new OAuthAuthorizationFlowService({
      env: { ...FULL_ENV, DEPLOYMENT_MODE: 'production', PUBLIC_BASE_URL: 'http://127.0.0.1:3410' },
    });
    const status = service.getStatus('google-ads-oauth');
    expect(status.configured).toBe(false);
    expect(status.missingEnvVars).toContain('PUBLIC_BASE_URL');
  });

  it('enforces admin-only non-demo authorization on start, callback, and refresh', async () => {
    const service = new OAuthAuthorizationFlowService({ env: FULL_ENV });
    expect(() => service.startAuthorization('google-ads-oauth', null)).toThrow(
      expect.objectContaining({ code: 'UNAUTHORIZED', status: 401 }),
    );
    expect(() => service.startAuthorization('google-ads-oauth', MANAGER_A)).toThrow(
      expect.objectContaining({ code: 'FORBIDDEN', status: 403 }),
    );
    expect(() => service.startAuthorization('google-ads-oauth', SALES_A)).toThrow(
      expect.objectContaining({ code: 'FORBIDDEN', status: 403 }),
    );
    expect(() => service.startAuthorization('google-ads-oauth', DEMO_ADMIN)).toThrow(
      expect.objectContaining({ code: 'FORBIDDEN', status: 403 }),
    );
    await expect(
      service.handleCallback({ connectorId: 'google-ads-oauth', code: 'c', state: 's', actor: SALES_A }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });
  });

  it('generates official provider authorize URLs with PKCE S256 and read-only scopes for all 5 connectors', () => {
    const now = 1_760_000_000_000;
    const service = new OAuthAuthorizationFlowService({ env: FULL_ENV, now: () => now });

    const metaAds = new URL(service.startAuthorization('meta-ads-oauth', ADMIN_A).authorizeUrl);
    expect(metaAds.origin + metaAds.pathname).toBe('https://www.facebook.com/v21.0/dialog/oauth');
    expect(metaAds.searchParams.get('scope')).toBe('ads_read');
    expect(metaAds.searchParams.get('code_challenge_method')).toBe('S256');
    expect(metaAds.searchParams.get('redirect_uri')).toBe(
      'https://crm.northstart.example/v1/integrations/oauth/meta-ads-oauth/callback',
    );

    const metaLead = new URL(service.startAuthorization('meta-lead-ads-oauth', ADMIN_A).authorizeUrl);
    expect(metaLead.searchParams.get('scope')).toBe('leads_retrieval,pages_read_engagement,pages_show_list');
    expect(metaLead.searchParams.get('scope')).not.toContain('pages_messaging');

    const google = new URL(service.startAuthorization('google-ads-oauth', ADMIN_A).authorizeUrl);
    expect(google.origin + google.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(google.searchParams.get('scope')).toBe('https://www.googleapis.com/auth/adwords');
    expect(google.searchParams.get('access_type')).toBe('offline');
    expect(google.searchParams.get('prompt')).toBe('consent');

    const tiktok = new URL(service.startAuthorization('tiktok-ads-oauth', ADMIN_A).authorizeUrl);
    expect(tiktok.origin + tiktok.pathname).toBe('https://business-api.tiktok.com/portal/auth');
    expect(tiktok.searchParams.get('app_id')).toBe('tiktok-app-789');
    expect(tiktok.searchParams.get('code_challenge_method')).toBe('S256');

    const zalo = new URL(service.startAuthorization('zalo-oa-oauth', ADMIN_A).authorizeUrl);
    expect(zalo.origin + zalo.pathname).toBe('https://oauth.zaloapp.com/v4/oa/permission');
    expect(zalo.searchParams.get('app_id')).toBe('zalo-app-321');
    expect(zalo.searchParams.get('code_challenge')).toMatch(/^[\w-]{43}$/);
  });

  it('verifies PKCE S256 code_verifier on callback and enforces single-use replay protection', async () => {
    let capturedBody = '';
    const fetcher: OAuthFetcher = vi.fn(async (_url, init) => {
      capturedBody = String(init?.body ?? '');
      return {
        ok: true,
        status: 200,
        json: async () => ({
          access_token: 'ya29.test-access',
          refresh_token: '1//test-refresh',
          token_type: 'Bearer',
          expires_in: 3600,
          scope: 'https://www.googleapis.com/auth/adwords',
        }),
      };
    });
    const service = new OAuthAuthorizationFlowService({ env: FULL_ENV, fetcher, now: () => 1_760_000_000_000 });

    const started = service.startAuthorization('google-ads-oauth', ADMIN_A);
    const parsedUrl = new URL(started.authorizeUrl);
    const state = parsedUrl.searchParams.get('state')!;
    const challenge = parsedUrl.searchParams.get('code_challenge')!;

    const exchanged = await service.handleCallback({
      connectorId: 'google-ads-oauth',
      code: 'google-auth-code-001',
      state,
      actor: ADMIN_A,
    });
    expect(exchanged.accessToken).toBe('ya29.test-access');
    expect(exchanged.refreshToken).toBe('1//test-refresh');
    expect(exchanged.workspaceId).toBe('ws-alpha');
    expect(exchanged.expiresAt).toBe(new Date(1_760_000_000_000 + 3600_000).toISOString());

    const params = new URLSearchParams(capturedBody);
    const verifier = params.get('code_verifier')!;
    expect(createHash('sha256').update(verifier, 'utf8').digest('base64url')).toBe(challenge);

    // Replaying the same state must fail closed with OAUTH_STATE_REPLAYED.
    await expect(
      service.handleCallback({ connectorId: 'google-ads-oauth', code: 'google-auth-code-001', state, actor: ADMIN_A }),
    ).rejects.toMatchObject({ code: 'OAUTH_STATE_REPLAYED', status: 400 });
  });

  it('rejects expired state and cross-workspace / wrong-actor / wrong-connector state mismatches', async () => {
    let clock = 1_760_000_000_000;
    const service = new OAuthAuthorizationFlowService({
      env: FULL_ENV,
      fetcher: okJson({ access_token: 'tok' }),
      now: () => clock,
      stateTtlMs: 60_000,
    });

    const expiredState = new URL(service.startAuthorization('meta-ads-oauth', ADMIN_A).authorizeUrl).searchParams.get(
      'state',
    )!;
    clock += 61_000;
    await expect(
      service.handleCallback({ connectorId: 'meta-ads-oauth', code: 'c1', state: expiredState, actor: ADMIN_A }),
    ).rejects.toMatchObject({ code: 'OAUTH_STATE_EXPIRED', status: 400 });

    const crossWsState = new URL(service.startAuthorization('meta-ads-oauth', ADMIN_A).authorizeUrl).searchParams.get(
      'state',
    )!;
    await expect(
      service.handleCallback({ connectorId: 'meta-ads-oauth', code: 'c2', state: crossWsState, actor: ADMIN_B }),
    ).rejects.toMatchObject({ code: 'OAUTH_STATE_MISMATCH', status: 403 });

    const wrongActorState = new URL(service.startAuthorization('meta-ads-oauth', ADMIN_A).authorizeUrl).searchParams.get(
      'state',
    )!;
    await expect(
      service.handleCallback({ connectorId: 'meta-ads-oauth', code: 'c3', state: wrongActorState, actor: ADMIN_A2 }),
    ).rejects.toMatchObject({ code: 'OAUTH_STATE_MISMATCH', status: 403 });

    const wrongConnectorState = new URL(
      service.startAuthorization('meta-ads-oauth', ADMIN_A).authorizeUrl,
    ).searchParams.get('state')!;
    await expect(
      service.handleCallback({
        connectorId: 'meta-lead-ads-oauth',
        code: 'c4',
        state: wrongConnectorState,
        actor: ADMIN_A,
      }),
    ).rejects.toMatchObject({ code: 'OAUTH_STATE_MISMATCH', status: 403 });
  });

  it('supports TikTok JSON envelope and Zalo OA secret_key header for callback and token refresh', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const fetcher: OAuthFetcher = vi.fn(async (url, init) => {
      calls.push({ url, init });
      if (url.includes('tiktok.com')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ code: 0, data: { access_token: 'tt-access', refresh_token: 'tt-ref', expires_in: 7200 } }),
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ access_token: 'zalo-access', refresh_token: 'zalo-ref', expires_in: '90000' }),
      };
    });
    const service = new OAuthAuthorizationFlowService({ env: FULL_ENV, fetcher, now: () => 1_760_000_000_000 });

    const ttState = new URL(service.startAuthorization('tiktok-ads-oauth', ADMIN_A).authorizeUrl).searchParams.get(
      'state',
    )!;
    const ttRes = await service.handleCallback({
      connectorId: 'tiktok-ads-oauth',
      code: 'tt-code',
      state: ttState,
      actor: ADMIN_A,
    });
    expect(ttRes.accessToken).toBe('tt-access');
    expect(JSON.parse(String(calls[0].init?.body))).toMatchObject({ app_id: 'tiktok-app-789', auth_code: 'tt-code' });

    const zaloState = new URL(service.startAuthorization('zalo-oa-oauth', ADMIN_A).authorizeUrl).searchParams.get(
      'state',
    )!;
    const zaloRes = await service.handleCallback({
      connectorId: 'zalo-oa-oauth',
      code: 'zalo-code',
      state: zaloState,
      actor: ADMIN_A,
    });
    expect(zaloRes.accessToken).toBe('zalo-access');
    expect((calls[1].init?.headers as Record<string, string>).secret_key).toBe('zalo-secret-xyz');

    const refreshed = await service.refreshAccessToken({
      connectorId: 'zalo-oa-oauth',
      refreshToken: 'zalo-ref',
      actor: ADMIN_A,
    });
    expect(refreshed.accessToken).toBe('zalo-access');
    expect(String(calls[2].init?.body)).toContain('grant_type=refresh_token');
  });

  it('supports Meta fb_exchange_token refresh and fails closed on upstream 5xx errors', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const fetcher: OAuthFetcher = vi.fn(async (url, init) => {
      calls.push({ url, init });
      return { ok: true, status: 200, json: async () => ({ access_token: 'meta-long-lived', expires_in: 5184000 }) };
    });
    const service = new OAuthAuthorizationFlowService({ env: FULL_ENV, fetcher });
    const refreshed = await service.refreshAccessToken({
      connectorId: 'meta-ads-oauth',
      refreshToken: 'meta-prev-token',
      actor: ADMIN_A,
    });
    expect(refreshed.accessToken).toBe('meta-long-lived');
    expect(String(calls[0].init?.body)).toContain('grant_type=fb_exchange_token');

    const failing = new OAuthAuthorizationFlowService({
      env: FULL_ENV,
      fetcher: vi.fn(async () => ({ ok: false, status: 500, json: async () => ({}) })),
    });
    await expect(
      failing.refreshAccessToken({ connectorId: 'google-ads-oauth', refreshToken: 'r1', actor: ADMIN_A }),
    ).rejects.toMatchObject({ code: 'OAUTH_TOKEN_REFRESH_FAILED', status: 502 });
  });
});
