import 'reflect-metadata';
import { HttpException } from '@nestjs/common';
import { HEADERS_METADATA } from '@nestjs/common/constants';
import { describe, expect, it, vi } from 'vitest';
import type { AuthContextResolver } from '../ports/auth';
import {
  UniversalMcpError,
  type UniversalMcpConnectResult,
  type UniversalMcpDiscoverResult,
  type UniversalMcpOAuthCallbackResult,
  type UniversalMcpOAuthStartResult,
  type UniversalMcpProfileSummary,
  type UniversalRemoteMcpService,
} from '../application/integration/universal-remote-mcp.service';
import { UniversalMcpController, type UniversalMcpRedirectReply } from './universal-mcp.controller';

const ADMIN_RESOLVER: AuthContextResolver = {
  resolve: () => ({ workspaceId: 'ws-1', userId: 'u-admin', role: 'admin', isDemo: false }),
};
const SALES_RESOLVER: AuthContextResolver = {
  resolve: () => ({ workspaceId: 'ws-1', userId: 'u-sales', role: 'sales', isDemo: false }),
};
const DEMO_RESOLVER: AuthContextResolver = {
  resolve: () => ({ workspaceId: 'demo:1', userId: 'u-demo', role: 'admin', isDemo: true }),
};
const UNAUTH_RESOLVER: AuthContextResolver = { resolve: () => null };

const SAMPLE_PROFILES: readonly UniversalMcpProfileSummary[] = [
  {
    connectorId: 'meta-ads-mcp', providerId: 'meta', displayName: 'Meta Ads · Official Remote MCP',
    configured: true, oauthConfigured: true, supportsOAuth: true, supportsDcr: false, supportsDirectToken: true,
    canonicalEndpoints: ['https://mcp.facebook.com/ads'], allowSelfHostedHttps: false,
    authHeaderModes: ['authorization-bearer'], defaultAuthHeaderMode: 'authorization-bearer',
    readOnlyToolCount: 14, source: 'workspace', redirectUri: 'https://app.example.com/v1/integrations/mcp/meta-ads-mcp/oauth/callback',
  },
];

function makeMockService() {
  return {
    listProfiles: vi.fn(async () => ({ profiles: SAMPLE_PROFILES })),
    discover: vi.fn(async (): Promise<UniversalMcpDiscoverResult> => ({
      connectorId: 'pancake-pos-mcp', endpointUrl: 'https://mcp-pos.pancake.biz/mcp', authHeaderMode: 'x-api-key',
      allowedReadOnlyTools: [{ name: 'pos_shop', description: 'List shops', readOnly: true }],
      blockedToolNames: ['create_order'],
      resources: [{ resourceId: 'shop-1', resourceName: 'Main Shop', displayName: 'Main Shop', resourceType: 'pancake_pos_shop', metadata: {} }],
    })),
    connect: vi.fn(async (): Promise<UniversalMcpConnectResult> => ({
      connectionId: '11111111-1111-4111-8111-111111111111', provider: 'pancake', connectorId: 'pancake-pos-mcp',
      authStrategy: 'mcp-token', resourceId: 'shop-1', shopId: 'shop-1', endpointUrl: 'https://mcp-pos.pancake.biz/mcp',
      credentialVersion: 1, status: 'active', executionMode: 'synthetic', validatedAt: '2026-12-09T00:00:00.000Z',
    })),
    startOAuth: vi.fn(async (): Promise<UniversalMcpOAuthStartResult> => ({
      connectorId: 'tiktok-ads-mcp', endpointUrl: 'https://business-api.tiktok.com/open_mcp/tt-ads-mcp-layer',
      authorizeUrl: 'https://business-api.tiktok.com/open_mcp/tt-ads-mcp-layer/oauth/authorize/?state=abc',
      redirectUri: 'https://app.example.com/v1/integrations/mcp/tiktok-ads-mcp/oauth/callback',
      stateExpiresAt: '2026-12-09T00:10:00.000Z', dcrUsed: true,
    })),
    handleOAuthCallback: vi.fn(async (): Promise<UniversalMcpOAuthCallbackResult> => ({
      ok: true, connectorId: 'tiktok-ads-mcp', grantId: 'grant-xyz',
      redirectUrl: '/v1/app/#/integrations?oauthGrant=grant-xyz&connectorId=tiktok-ads-mcp',
    })),
    getPendingGrant: vi.fn(() => ({
      grantId: 'grant-xyz', connectorId: 'tiktok-ads-mcp' as const,
      endpointUrl: 'https://business-api.tiktok.com/open_mcp/tt-ads-mcp-layer',
      resources: [], grantExpiresAt: '2026-12-09T00:15:00.000Z',
    })),
    activatePendingGrant: vi.fn(async (): Promise<UniversalMcpConnectResult> => ({
      connectionId: '22222222-2222-4222-8222-222222222222', provider: 'tiktok-ads', connectorId: 'tiktok-ads-mcp',
      authStrategy: 'mcp-token', resourceId: '70001', advertiserId: '70001',
      endpointUrl: 'https://business-api.tiktok.com/open_mcp/tt-ads-mcp-layer',
      credentialVersion: 1, status: 'active', executionMode: 'synthetic', validatedAt: '2026-12-09T00:00:00.000Z',
    })),
  };
}

function makeReply() {
  const headers: Record<string, string> = {};
  let statusCode = 200;
  const reply: UniversalMcpRedirectReply = {
    header(name, value) { headers[name.toLowerCase()] = value; return reply; },
    code(status) { statusCode = status; return reply; },
    send() { return { statusCode, headers }; },
  };
  return { reply, getResult: () => ({ statusCode, headers }) };
}

describe('UniversalMcpController', () => {
  it('declares Cache-Control: no-store and Referrer-Policy: no-referrer headers on JSON endpoints', () => {
    for (const method of ['profiles', 'getPendingGrant', 'activatePendingGrant', 'discover', 'connect', 'oauthStart'] as const) {
      const meta = Reflect.getMetadata(HEADERS_METADATA, UniversalMcpController.prototype[method]) as Array<{ name: string; value: string }>;
      expect(meta).toEqual(expect.arrayContaining([
        { name: 'Cache-Control', value: 'no-store' },
        { name: 'Referrer-Policy', value: 'no-referrer' },
      ]));
    }
  });

  it('enforces 401 unauthenticated, 403 non-admin, and 403 demo callers on all protected routes', async () => {
    const svc = makeMockService();
    const unauth = new UniversalMcpController(UNAUTH_RESOLVER, svc as unknown as UniversalRemoteMcpService);
    const sales = new UniversalMcpController(SALES_RESOLVER, svc as unknown as UniversalRemoteMcpService);
    const demo = new UniversalMcpController(DEMO_RESOLVER, svc as unknown as UniversalRemoteMcpService);

    await expect(unauth.profiles({})).rejects.toMatchObject({ status: 401 });
    await expect(sales.profiles({})).rejects.toMatchObject({ status: 403 });
    await expect(demo.profiles({})).rejects.toMatchObject({ status: 403 });
    await expect(sales.discover({}, 'meta-ads-mcp', { token: 'tok_12345678' })).rejects.toMatchObject({ status: 403 });
    await expect(demo.connect({}, 'meta-ads-mcp', { token: 'tok_12345678', resourceId: 'act_1' })).rejects.toMatchObject({ status: 403 });
    await expect(sales.oauthStart({}, 'tiktok-ads-mcp', {})).rejects.toMatchObject({ status: 403 });
    await expect(demo.getPendingGrant({}, 'grant-xyz')).rejects.toMatchObject({ status: 403 });
    await expect(sales.activatePendingGrant({}, 'grant-xyz', { resourceId: '70001' })).rejects.toMatchObject({ status: 403 });
    expect(svc.listProfiles).not.toHaveBeenCalled();
  });

  it('handles profiles, discover, connect (resourceId & provider aliases), oauthStart, and 302 oauthCallback cleanly', async () => {
    const svc = makeMockService();
    const ctrl = new UniversalMcpController(ADMIN_RESOLVER, svc as unknown as UniversalRemoteMcpService);

    await expect(ctrl.profiles({})).resolves.toEqual({ profiles: SAMPLE_PROFILES });

    const disc = await ctrl.discover({}, 'pancake-pos-mcp', { token: 'pos_key_12345678', authHeaderMode: 'x-api-key' });
    expect(disc.resources[0].resourceId).toBe('shop-1');

    const conn = await ctrl.connect({}, 'pancake-pos-mcp', { token: 'pos_key_12345678', shopId: 'shop-1', authHeaderMode: 'x-api-key' });
    expect(conn.status).toBe('active');
    expect(svc.connect).toHaveBeenCalledWith(expect.objectContaining({ role: 'admin' }), 'pancake-pos-mcp', expect.objectContaining({ resourceId: 'shop-1' }));

    const started = await ctrl.oauthStart({}, 'tiktok-ads-mcp', {});
    expect(started.dcrUsed).toBe(true);

    const { reply, getResult } = makeReply();
    await ctrl.oauthCallback({}, 'tiktok-ads-mcp', { code: 'c-1', state: 's-1' }, reply);
    expect(getResult()).toEqual({
      statusCode: 302,
      headers: {
        'cache-control': 'no-store',
        'referrer-policy': 'no-referrer',
        location: '/v1/app/#/integrations?oauthGrant=grant-xyz&connectorId=tiktok-ads-mcp',
      },
    });
  });

  it('rejects unknown fields, invalid authHeaderMode, and propagates UniversalMcpError without leaking tokens', async () => {
    const svc = makeMockService();
    svc.discover.mockRejectedValueOnce(new UniversalMcpError('TOKEN_VALIDATION_FAILED', 401, 'MCP rejected token'));
    const ctrl = new UniversalMcpController(ADMIN_RESOLVER, svc as unknown as UniversalRemoteMcpService);

    await expect(ctrl.discover({}, 'meta-ads-mcp', { token: 'tok_12345678', rogue: true }))
      .rejects.toMatchObject({ status: 400, response: expect.objectContaining({ code: 'INPUT_INVALID' }) });
    await expect(ctrl.connect({}, 'pancake-pos-mcp', { token: 'tok_12345678', resourceId: 's1', authHeaderMode: 'basic' }))
      .rejects.toMatchObject({ status: 400, response: expect.objectContaining({ code: 'INPUT_INVALID' }) });

    const secret = 'ultra_secret_token_999999';
    const err = await ctrl.discover({}, 'meta-ads-mcp', { token: secret }).catch((e) => e);
    expect(err).toBeInstanceOf(HttpException);
    expect(err.getStatus()).toBe(401);
    expect(JSON.stringify(err.getResponse())).not.toContain(secret);
  });
});
