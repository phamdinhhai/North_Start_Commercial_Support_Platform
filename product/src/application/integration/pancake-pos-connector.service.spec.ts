import { randomBytes } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { AuthContext } from '../../ports/auth';
import type { SourceConnection } from '../../ports/source-observation';
import { AesGcmCredentialBroker } from './aes-gcm-credential-broker';
import {
  PANCAKE_POS_CONNECTOR_ID,
  PancakePosConnectorService,
  PancakePosSyncHandler,
  resolveAllowedPancakePosBaseUrl,
  type PancakePosConnectorSourcePort,
  type PancakePosHttpFetcher,
} from './pancake-pos-connector.service';

const CONNECTION_ID = '66666666-6666-4666-8666-666666666666';
const KEY_V1 = 'pos_key_secret_v1_0123456789';
const KEY_V2 = 'pos_key_secret_v2_9876543210';
const SYNTHETIC_URL = 'http://127.0.0.1:49154';
const adminCtx: AuthContext = { workspaceId: 'ws-pos', userId: 'u-admin', role: 'admin', isDemo: false };

function makeHarness(mode: 'disabled' | 'synthetic' | 'live' = 'synthetic') {
  let conn: SourceConnection | null = null;
  const source: PancakePosConnectorSourcePort = {
    createConnection: vi.fn(async (ctx, input) => {
      conn = {
        id: CONNECTION_ID,
        workspaceId: ctx.workspaceId,
        provider: input.provider,
        route: input.route,
        pageId: input.pageId,
        status: 'active',
        health: input.route === 'pancake-pos-api' ? 'LIVE_READ_ONLY' : 'SYNTHETIC_ONLY',
      };
      return conn;
    }),
    connection: vi.fn(async () => {
      if (!conn) throw new Error('missing');
      return conn;
    }),
    revokeConnection: vi.fn(async () => {
      if (!conn) throw new Error('missing');
      conn = { ...conn, status: 'revoked' };
      return conn;
    }),
  };

  const fetcher = vi.fn<PancakePosHttpFetcher>(async (url, init) => {
    expect(init.method).toBe('GET');
    expect(init.redirect).toBe('error');
    if (url.includes('/orders')) {
      return { status: 200, ok: true, json: async () => ({ success: true, data: [{ id: 'ord-1' }, { id: 'ord-2' }] }) };
    }
    if (url.includes('/customers')) {
      return { status: 200, ok: true, json: async () => ({ success: true, data: [{ id: 'cust-1' }] }) };
    }
    return { status: 404, ok: false, json: async () => ({}) };
  });

  const broker = new AesGcmCredentialBroker(randomBytes(32), () => new Date('2026-12-07T09:00:00.000Z'));
  const service = new PancakePosConnectorService(
    source,
    broker,
    fetcher,
    () => ({
      deploymentMode: mode === 'live' ? 'pilot' : 'test',
      providerExecutionMode: mode,
      liveProvidersAuthorized: mode === 'live',
    }),
    () => new Date('2026-12-07T09:00:00.000Z'),
  );
  const handler = new PancakePosSyncHandler(service, broker);
  return { service, handler, source, broker, fetcher };
}

describe('PancakePosConnectorService', () => {
  it('enforces strict SSRF allowlist for live (pos.pages.fm) and synthetic loopback', () => {
    expect(resolveAllowedPancakePosBaseUrl('live')).toBe('https://pos.pages.fm');
    expect(resolveAllowedPancakePosBaseUrl('synthetic', SYNTHETIC_URL)).toBe(SYNTHETIC_URL);
    for (const bad of ['https://pages.fm', 'https://evil.invalid', 'http://127.0.0.1:49154', 'https://pos.pages.fm/api']) {
      expect(() => resolveAllowedPancakePosBaseUrl('live', bad)).toThrowError();
    }
    expect(() => resolveAllowedPancakePosBaseUrl('synthetic', 'https://pos.pages.fm')).toThrowError();
  });

  it('connects, syncs read-only order/customer counts without auto-verified revenue, rotates, revokes, and dispatches', async () => {
    const { service, handler, source } = makeHarness('synthetic');
    const connected = await service.validateAndConnect(adminCtx, {
      shopId: 'shop-1001',
      posApiKey: KEY_V1,
      baseUrl: SYNTHETIC_URL,
    });
    expect(connected).toMatchObject({
      connectionId: CONNECTION_ID,
      provider: 'pancake',
      connectorId: PANCAKE_POS_CONNECTOR_ID,
      authStrategy: 'api-key',
      shopId: 'shop-1001',
      credentialVersion: 1,
      status: 'active',
    });
    expect(JSON.stringify(connected)).not.toContain(KEY_V1);

    const synced = await service.syncShopContext(adminCtx, CONNECTION_ID, { limit: 10 });
    expect(synced).toMatchObject({
      ordersCount: 2,
      customersCount: 1,
      totalRecordsAcquired: 3,
      revenueAutoVerified: false,
      posWritesAttempted: 0,
      completeness: 'UNKNOWN',
    });

    const conn = await source.connection(adminCtx, CONNECTION_ID);
    expect(await handler.canHandle(adminCtx, conn)).toBe(true);
    const outcome = await handler.execute(adminCtx, conn);
    expect(outcome).toMatchObject({
      connectorId: PANCAKE_POS_CONNECTOR_ID,
      state: 'COMPLETED',
      recordsAcquired: 3,
      completeness: 'UNKNOWN',
    });

    const rotated = await service.rotateApiKey(adminCtx, CONNECTION_ID, { posApiKey: KEY_V2, expectedVersion: 1 });
    expect(rotated.credentialVersion).toBe(2);
    expect(JSON.stringify(rotated)).not.toContain(KEY_V2);

    const revoked = await service.revoke(adminCtx, CONNECTION_ID);
    expect(revoked.status).toBe('revoked');
  });

  it('probes https://pos.pages.fm in live mode and fails closed on rejected keys or secret echoes', async () => {
    const live = makeHarness('live');
    await live.service.validateAndConnect(adminCtx, { shopId: 'shop-live', posApiKey: KEY_V1 });
    expect(live.fetcher).toHaveBeenCalledWith(
      `https://pos.pages.fm/api/v1/shops/shop-live/orders?page_size=1&api_key=${encodeURIComponent(KEY_V1)}`,
      expect.objectContaining({ method: 'GET' }),
    );

    live.fetcher.mockResolvedValueOnce({ status: 200, ok: true, json: async () => ({ success: false }) });
    await expect(live.service.rotateApiKey(adminCtx, CONNECTION_ID, { posApiKey: KEY_V2 }))
      .rejects.toMatchObject({ code: 'TOKEN_VALIDATION_FAILED', status: 401 });
  });
});
