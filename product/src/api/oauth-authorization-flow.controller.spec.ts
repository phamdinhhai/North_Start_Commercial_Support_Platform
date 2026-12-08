import { HttpException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import type { AuthContext, AuthContextResolver } from '../ports/auth';
import { OAuthAuthorizationFlowService, type OAuthFetcher } from '../application/integration/oauth-authorization-flow';
import { OAuthAuthorizationFlowController } from './oauth-authorization-flow.controller';

const ADMIN_CTX: AuthContext = { workspaceId: 'ws-1', userId: 'u-admin', role: 'admin', isDemo: false };
const SALES_CTX: AuthContext = { workspaceId: 'ws-1', userId: 'u-sales', role: 'sales', isDemo: false };
const DEMO_CTX: AuthContext = { workspaceId: 'ws-demo', userId: 'u-demo', role: 'admin', isDemo: true };

const CONFIGURED_ENV: NodeJS.ProcessEnv = {
  DEPLOYMENT_MODE: 'production',
  PUBLIC_BASE_URL: 'https://crm.northstart.example',
  OAUTH_META_CLIENT_ID: 'meta-id-1',
  OAUTH_META_CLIENT_SECRET: 'super-secret-meta-value',
  OAUTH_GOOGLE_ADS_CLIENT_ID: 'google-id-1',
  OAUTH_GOOGLE_ADS_CLIENT_SECRET: 'super-secret-google-value',
  OAUTH_TIKTOK_ADS_CLIENT_ID: 'tiktok-id-1',
  OAUTH_TIKTOK_ADS_CLIENT_SECRET: 'super-secret-tiktok-value',
  OAUTH_ZALO_OA_CLIENT_ID: 'zalo-id-1',
  OAUTH_ZALO_OA_CLIENT_SECRET: 'super-secret-zalo-value',
};

function resolverFor(ctx: AuthContext | null): AuthContextResolver {
  return { resolve: () => ctx };
}

describe('OAuthAuthorizationFlowController', () => {
  it('GET /status truthfully discloses configured vs token_paste_only and never leaks client secrets', () => {
    const unconfigured = new OAuthAuthorizationFlowController(
      resolverFor(SALES_CTX),
      new OAuthAuthorizationFlowService({ env: { DEPLOYMENT_MODE: 'production' } }),
    );
    const unconfStatus = unconfigured.status({}, 'meta-ads-oauth');
    expect(unconfStatus.configured).toBe(false);
    expect(unconfStatus.mode).toBe('token_paste_only');
    expect(unconfStatus.missingEnvVars).toContain('OAUTH_META_CLIENT_ID');

    const configured = new OAuthAuthorizationFlowController(
      resolverFor(SALES_CTX),
      new OAuthAuthorizationFlowService({ env: CONFIGURED_ENV }),
    );
    const confStatus = configured.status({}, 'google-ads-oauth');
    expect(confStatus.configured).toBe(true);
    expect(confStatus.mode).toBe('interactive_oauth');
    expect(confStatus.redirectUri).toBe(
      'https://crm.northstart.example/v1/integrations/oauth/google-ads-oauth/callback',
    );
    expect(JSON.stringify(confStatus)).not.toContain('super-secret-google-value');

    // Deferred hubspot-oauth is rejected with 404.
    expect(() => configured.status({}, 'hubspot-oauth')).toThrow(HttpException);
    try {
      configured.status({}, 'hubspot-oauth');
    } catch (err) {
      expect((err as HttpException).getStatus()).toBe(404);
    }
  });

  it('rejects unauthenticated and demo callers on status, and enforces admin-only on start/callback', async () => {
    const service = new OAuthAuthorizationFlowService({ env: CONFIGURED_ENV });

    const unauth = new OAuthAuthorizationFlowController(resolverFor(null), service);
    expect(() => unauth.status({}, 'meta-ads-oauth')).toThrow(HttpException);
    expect(() => unauth.start({}, 'meta-ads-oauth')).toThrow(HttpException);
    await expect(unauth.callback({}, 'meta-ads-oauth', { code: 'c', state: 's' })).rejects.toThrow(HttpException);

    const demo = new OAuthAuthorizationFlowController(resolverFor(DEMO_CTX), service);
    expect(() => demo.status({}, 'meta-ads-oauth')).toThrow(HttpException);

    const sales = new OAuthAuthorizationFlowController(resolverFor(SALES_CTX), service);
    expect(() => sales.start({}, 'meta-ads-oauth')).toThrow(HttpException);
    try {
      sales.start({}, 'meta-ads-oauth');
    } catch (err) {
      expect((err as HttpException).getStatus()).toBe(403);
    }
    await expect(sales.callback({}, 'meta-ads-oauth', { code: 'c', state: 's' })).rejects.toMatchObject({
      status: 403,
    });
  });

  it('POST /start returns PKCE S256 authorizeUrl and POST /callback exchanges code without echoing raw tokens', async () => {
    const fetcher: OAuthFetcher = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        access_token: 'RAW_SECRET_ACCESS_TOKEN_DO_NOT_ECHO',
        refresh_token: 'RAW_SECRET_REFRESH_TOKEN_DO_NOT_ECHO',
        token_type: 'Bearer',
        expires_in: 3600,
        scope: 'ads_read',
      }),
    }));
    const controller = new OAuthAuthorizationFlowController(
      resolverFor(ADMIN_CTX),
      new OAuthAuthorizationFlowService({ env: CONFIGURED_ENV, fetcher }),
    );

    const started = controller.start({}, 'meta-ads-oauth');
    expect(started.pkceMethod).toBe('S256');
    expect(started.scopes).toEqual(['ads_read']);
    expect(started.stateExpiresAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(JSON.stringify(started)).not.toContain('super-secret-meta-value');

    const state = new URL(started.authorizeUrl).searchParams.get('state')!;
    const response = await controller.callback({}, 'meta-ads-oauth', { code: 'auth-code-123', state });
    expect(response).toEqual({
      status: 'authorized',
      connectorId: 'meta-ads-oauth',
      providerFamily: 'meta',
      workspaceId: 'ws-1',
      tokenType: 'Bearer',
      expiresAt: expect.any(String),
      hasRefreshToken: true,
      scopes: ['ads_read'],
    });
    const serialized = JSON.stringify(response);
    expect(serialized).not.toContain('RAW_SECRET_ACCESS_TOKEN_DO_NOT_ECHO');
    expect(serialized).not.toContain('RAW_SECRET_REFRESH_TOKEN_DO_NOT_ECHO');
    expect(serialized).not.toContain('super-secret-meta-value');

    // Replay rejected with 400 OAUTH_STATE_REPLAYED.
    await expect(controller.callback({}, 'meta-ads-oauth', { code: 'auth-code-123', state })).rejects.toMatchObject({
      status: 400,
    });
  });

  it('rejects unexpected or malformed callback body fields with 400 and unconfigured start with 503', async () => {
    const unconfigured = new OAuthAuthorizationFlowController(
      resolverFor(ADMIN_CTX),
      new OAuthAuthorizationFlowService({ env: { DEPLOYMENT_MODE: 'production' } }),
    );
    try {
      unconfigured.start({}, 'zalo-oa-oauth');
      expect.unreachable('should have thrown');
    } catch (err) {
      expect((err as HttpException).getStatus()).toBe(503);
      expect((err as HttpException).getResponse()).toMatchObject({ code: 'OAUTH_APP_NOT_CONFIGURED' });
    }

    const configured = new OAuthAuthorizationFlowController(
      resolverFor(ADMIN_CTX),
      new OAuthAuthorizationFlowService({ env: CONFIGURED_ENV }),
    );
    await expect(
      configured.callback({}, 'meta-ads-oauth', { code: 'c', state: 's', extraField: 'nope' }),
    ).rejects.toMatchObject({ status: 400 });
    await expect(configured.callback({}, 'meta-ads-oauth', { code: '', state: 's' })).rejects.toMatchObject({
      status: 400,
    });
  });
});
