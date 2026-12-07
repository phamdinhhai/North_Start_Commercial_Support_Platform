import { randomBytes } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { HttpException } from '@nestjs/common';
import type { AuthContextResolver } from '../ports/auth';
import type { SourceConnection } from '../ports/source-observation';
import { AesGcmCredentialBroker } from '../application/integration/aes-gcm-credential-broker';
import {
  PANCAKE_POS_CONNECTOR_ID,
  PancakePosConnectorService,
  type PancakePosConnectorSourcePort,
  type PancakePosHttpFetcher,
} from '../application/integration/pancake-pos-connector.service';
import { PancakePosConnectorController } from './pancake-pos-connector.controller';

const CONNECTION_ID = '66666666-6666-4666-8666-666666666666';
const KEY_V1 = 'pos_ctrl_key_v1_01234567';
const KEY_V2 = 'pos_ctrl_key_v2_98765432';
const SYNTHETIC_URL = 'http://127.0.0.1:49154';

function makeController(
  mode: 'disabled' | 'synthetic' | 'live' = 'synthetic',
  authResolver: AuthContextResolver = {
    resolve: () => ({ workspaceId: 'ws-pos', userId: 'u-admin', role: 'admin', isDemo: false }),
  },
) {
  let conn: SourceConnection | null = null;
  const source: PancakePosConnectorSourcePort = {
    createConnection: vi.fn(async (ctx, input) => {
      conn = { id: CONNECTION_ID, workspaceId: ctx.workspaceId, provider: input.provider, route: input.route, pageId: input.pageId, status: 'active', health: 'SYNTHETIC_ONLY' };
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
  const fetcher = vi.fn<PancakePosHttpFetcher>(async () => ({
    status: 200,
    ok: true,
    json: async () => ({ success: true, data: [{ id: 'item-1' }] }),
  }));
  const service = new PancakePosConnectorService(
    source,
    new AesGcmCredentialBroker(randomBytes(32)),
    fetcher,
    () => ({ deploymentMode: mode === 'live' ? 'pilot' : 'test', providerExecutionMode: mode, liveProvidersAuthorized: mode === 'live' }),
  );
  return { controller: new PancakePosConnectorController(authResolver, service) };
}

describe('PancakePosConnectorController', () => {
  it('enforces RBAC and strict body parsing', async () => {
    const unauth = makeController('synthetic', { resolve: () => null }).controller;
    const demo = makeController('synthetic', { resolve: () => ({ workspaceId: 'demo:1', userId: 'u-d', role: 'admin', isDemo: true }) }).controller;
    await expect(unauth.connect({}, { shopId: 'shop-1', posApiKey: KEY_V1, baseUrl: SYNTHETIC_URL })).rejects.toMatchObject({ status: 401 });
    await expect(demo.connect({}, { shopId: 'shop-1', posApiKey: KEY_V1, baseUrl: SYNTHETIC_URL })).rejects.toMatchObject({ status: 403 });

    const { controller } = makeController('synthetic');
    await expect(controller.connect({}, { shopId: 'shop-1', posApiKey: KEY_V1, bad: true })).rejects.toMatchObject({ status: 400 });
    await expect(controller.rotate({}, CONNECTION_ID, { posApiKey: KEY_V2, expectedVersion: 0 })).rejects.toMatchObject({ status: 400 });
  });

  it('executes connect, sync, rotate, and revoke without echoing API keys', async () => {
    const { controller } = makeController('synthetic');
    const connected = await controller.connect({}, { shopId: 'shop-1001', posApiKey: KEY_V1, baseUrl: SYNTHETIC_URL });
    expect(connected).toMatchObject({ connectionId: CONNECTION_ID, connectorId: PANCAKE_POS_CONNECTOR_ID, credentialVersion: 1 });
    expect(JSON.stringify(connected)).not.toContain(KEY_V1);

    const synced = await controller.sync({}, CONNECTION_ID, { limit: 10 });
    expect(synced).toMatchObject({ ordersCount: 1, customersCount: 1, revenueAutoVerified: false, posWritesAttempted: 0, completeness: 'UNKNOWN' });

    const rotated = await controller.rotate({}, CONNECTION_ID, { posApiKey: KEY_V2, expectedVersion: 1 });
    expect(rotated.credentialVersion).toBe(2);
    expect(JSON.stringify(rotated)).not.toContain(KEY_V2);

    const revoked = await controller.revoke({}, CONNECTION_ID);
    expect(revoked.status).toBe('revoked');

    const disabled = makeController('disabled').controller;
    const err = await disabled.connect({}, { shopId: 'shop-1001', posApiKey: KEY_V1, baseUrl: SYNTHETIC_URL }).catch((e) => e);
    expect(err).toBeInstanceOf(HttpException);
    expect(err.getStatus()).toBe(403);
    expect(JSON.stringify(err.getResponse())).not.toContain(KEY_V1);
  });
});
