import { randomBytes } from 'node:crypto';
import { HttpException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import type { AuthContext, AuthContextResolver } from '../ports/auth';
import { AesGcmCredentialBroker } from '../ports/connector-credential-crypto';
import type { SourceConnection } from '../ports/source-observation';
import {
  OAuthAuthorizationFlowService,
  type OAuthFetcher,
  type OAuthSourceConnectionPort,
} from '../application/integration/oauth-authorization-flow';
import { OAuthAuthorizationFlowController, type OAuthRedirectReply } from './oauth-authorization-flow.controller';

const ADMIN_CTX: AuthContext = { workspaceId: 'ws-1', userId: 'u-admin', role: 'admin', isDemo: false };
const SALES_CTX: AuthContext = { workspaceId: 'ws-1', userId: 'u-sales', role: 'sales', isDemo: false };
const DEMO_CTX: AuthContext = { workspaceId: 'ws-demo', userId: 'u-demo', role: 'admin', isDemo: true };

const CONFIGURED_ENV: NodeJS.ProcessEnv = {
  DEPLOYMENT_MODE: 'production',
  PROVIDER_EXECUTION_MODE: 'live',
  LIVE_PROVIDERS_AUTHORIZED: 'true',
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

const LIVE_RUNTIME = () => ({ deploymentMode: 'production' as const, providerExecutionMode: 'live' as const, liveProvidersAuthorized: true });

function resolverFor(ctx: AuthContext | null): AuthContextResolver {
  return { resolve: () => ctx };
}

function createMockReply(): OAuthRedirectReply & { readonly headers: Record<string, string>; statusCode: number } {
  const state = {
    headers: {} as Record<string, string>,
    statusCode: 0,
    header(name: string, value: string) {
      this.headers[name.toLowerCase()] = value;
      return this;
    },
    code(status: number) {
      this.statusCode = status;
      return this;
    },
    send() {
      return this;
    },
  };
  return state;
}

function createFakeSource(): OAuthSourceConnectionPort {
  let seq = 0;
  const items = new Map<string, SourceConnection>();
  return {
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
      const found = items.get(id)!;
      const revoked = { ...found, status: 'revoked' as const };
      items.set(id, revoked);
      return revoked;
    },
  };
}

describe('OAuthAuthorizationFlowController', () => {
  it('GET /status truthfully discloses configured vs token_paste_only, Google Ads non-read-only boundary, and rejects hubspot-oauth', async () => {
    const unconfigured = new OAuthAuthorizationFlowController(
      resolverFor(SALES_CTX),
      new OAuthAuthorizationFlowService({ env: { DEPLOYMENT_MODE: 'production' } }),
    );
    await expect(unconfigured.status({}, 'meta-ads-oauth')).resolves.toMatchObject({ configured: false, mode: 'token_paste_only' });

    const configured = new OAuthAuthorizationFlowController(
      resolverFor(SALES_CTX),
      new OAuthAuthorizationFlowService({ env: CONFIGURED_ENV }),
    );
    const gadsStatus = await configured.status({}, 'google-ads-oauth');
    expect(gadsStatus).toMatchObject({
      configured: true,
      mode: 'interactive_oauth',
      providerScopeIsReadOnly: false,
      readOnlyEnforcement: 'north_start_capability_boundary',
      additionalCredentialsRequired: ['developerToken'],
      stateStoreDurability: 'process_local_single_instance',
    });
    expect(JSON.stringify(gadsStatus)).not.toContain('super-secret-google-value');

    await expect(configured.status({}, 'hubspot-oauth')).rejects.toBeInstanceOf(HttpException);
  });

  it('enforces auth & admin-only RBAC across status, start, callback, discovery, activate, cancel, and refresh', async () => {
    const service = new OAuthAuthorizationFlowService({ env: CONFIGURED_ENV });
    const unauth = new OAuthAuthorizationFlowController(resolverFor(null), service);
    await expect(unauth.status({}, 'meta-ads-oauth')).rejects.toBeInstanceOf(HttpException);
    await expect(unauth.start({}, 'meta-ads-oauth')).rejects.toBeInstanceOf(HttpException);
    await expect(unauth.discoverGrantResources({}, 'g1')).rejects.toMatchObject({ status: 401 });
    await expect(unauth.activateGrant({}, 'g1', { resourceId: 'act_1' })).rejects.toMatchObject({ status: 401 });
    expect(() => unauth.cancelGrant({}, 'g1')).toThrow(HttpException);
    await expect(unauth.refreshConnection({}, 'meta-ads-oauth', 'conn-1')).rejects.toMatchObject({ status: 401 });

    const demo = new OAuthAuthorizationFlowController(resolverFor(DEMO_CTX), service);
    await expect(demo.status({}, 'meta-ads-oauth')).rejects.toBeInstanceOf(HttpException);

    const sales = new OAuthAuthorizationFlowController(resolverFor(SALES_CTX), service);
    await expect(sales.start({}, 'meta-ads-oauth')).rejects.toBeInstanceOf(HttpException);
    await expect(sales.callback({}, 'meta-ads-oauth', { code: 'c', state: 's' })).rejects.toMatchObject({ status: 403 });
    await expect(sales.refreshConnection({}, 'meta-ads-oauth', 'conn-1')).rejects.toMatchObject({ status: 403 });
  });

  it('GET /:connectorId/callback redirects to /v1/app/#/integrations?oauthGrant=... with Cache-Control: no-store and zero raw tokens', async () => {
    const fetcher: OAuthFetcher = vi.fn(async (url) => {
      if (url.includes('oauth/access_token')) {
        return {
          ok: true, status: 200,
          json: async () => ({ access_token: 'RAW_ACCESS_SECRET_DO_NOT_LEAK', expires_in: 5184000 }),
        };
      }
      if (url.includes('/me/adaccounts')) {
        return { ok: true, status: 200, json: async () => ({ data: [{ id: 'act_777', name: 'Main Account' }] }) };
      }
      throw new Error(`Unexpected URL ${url}`);
    });
    const source = createFakeSource();
    const broker = new AesGcmCredentialBroker(randomBytes(32), () => new Date(1_760_000_000_000));
    const service = new OAuthAuthorizationFlowService({
      env: CONFIGURED_ENV, fetcher, now: () => 1_760_000_000_000,
      sourceIntegration: source, credentialBroker: broker, resolveRuntime: LIVE_RUNTIME,
    });
    const controller = new OAuthAuthorizationFlowController(resolverFor(ADMIN_CTX), service);

    const started = await controller.start({}, 'meta-ads-oauth');
    const state = new URL(started.authorizeUrl).searchParams.get('state')!;
    const reply = createMockReply();

    await controller.browserCallback({}, 'meta-ads-oauth', { code: 'RAW_AUTH_CODE_777', state }, reply);
    expect(reply.statusCode).toBe(302);
    expect(reply.headers['cache-control']).toBe('no-store');
    expect(reply.headers['referrer-policy']).toBe('no-referrer');
    expect(reply.headers.location).toMatch(/^\/v1\/app\/#\/integrations\?oauthGrant=[\w-]+&connectorId=meta-ads-oauth$/);
    expect(reply.headers.location).not.toContain('RAW_ACCESS_SECRET_DO_NOT_LEAK');
    expect(reply.headers.location).not.toContain('RAW_AUTH_CODE_777');

    const grantId = new URLSearchParams(reply.headers.location.split('?')[1]).get('oauthGrant')!;
    const discovered = await controller.discoverGrantResources({}, grantId);
    expect(discovered.resources).toHaveLength(1);
    expect(discovered.resources[0].resourceId).toBe('act_777');

    const activated = await controller.activateGrant({}, grantId, { resourceId: 'act_777' });
    expect(activated).toMatchObject({ status: 'ACTIVE', connectorId: 'meta-ads-oauth', resourceId: 'act_777', credentialVersion: 1 });
    expect(JSON.stringify(activated)).not.toContain('RAW_ACCESS_SECRET_DO_NOT_LEAK');

    // Refresh connection via POST /:connectorId/connections/:connectionId/refresh
    const refreshed = await controller.refreshConnection({}, 'meta-ads-oauth', activated.connectionId);
    expect(refreshed).toMatchObject({ status: 'refreshed', connectorId: 'meta-ads-oauth', credentialVersion: 2 });
    expect(JSON.stringify(refreshed)).not.toContain('RAW_ACCESS_SECRET_DO_NOT_LEAK');
  });

  it('supports POST /:connectorId/callback programmatic parity with TikTok auth_code, DELETE /grants/:grantId, and strict body validation', async () => {
    const fetcher: OAuthFetcher = vi.fn(async () => ({
      ok: true, status: 200,
      json: async () => ({ code: 0, data: { access_token: 'TT_RAW_SECRET', expires_in: 86400 } }),
    }));
    const controller = new OAuthAuthorizationFlowController(
      resolverFor(ADMIN_CTX),
      new OAuthAuthorizationFlowService({ env: CONFIGURED_ENV, fetcher }),
    );
    const started = await controller.start({}, 'tiktok-ads-oauth');
    const state = new URL(started.authorizeUrl).searchParams.get('state')!;
    const response = await controller.callback({}, 'tiktok-ads-oauth', { auth_code: 'tt-code-123', state });
    expect(response).toMatchObject({
      status: 'authorized',
      connectorId: 'tiktok-ads-oauth',
      providerFamily: 'tiktok',
      workspaceId: 'ws-1',
      grantedScopes: [],
    });
    expect(response.grantId).toBeTruthy();
    expect(JSON.stringify(response)).not.toContain('TT_RAW_SECRET');

    expect(controller.cancelGrant({}, response.grantId)).toEqual({
      cancelled: true, grantId: response.grantId, connectorId: 'tiktok-ads-oauth',
    });

    // Reject unknown fields on callback and activate.
    await expect(controller.callback({}, 'meta-ads-oauth', { code: 'c', state: 's', bogus: 1 })).rejects.toMatchObject({ status: 400 });
    await expect(controller.activateGrant({}, 'g1', { resourceId: 'r1', bogus: 1 })).rejects.toMatchObject({ status: 400 });
    await expect(
      controller.activateGrant({}, 'g1', { resourceId: 'r1', additionalCredentials: { unknownKey: 'x' } }),
    ).rejects.toMatchObject({ status: 400 });
  });
});
