import { randomBytes } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { HttpException } from '@nestjs/common';
import type { AuthContextResolver } from '../ports/auth';
import type { SourceConnection } from '../ports/source-observation';
import { AesGcmCredentialBroker } from '../application/integration/aes-gcm-credential-broker';
import {
  META_SYSTEM_USER_CONNECTOR_ID,
  MetaSystemUserConnectorService,
  type MetaGraphHttpFetcher,
  type MetaSystemUserConnectorSourcePort,
} from '../application/integration/meta-system-user-connector.service';
import { MetaSystemUserConnectorController } from './meta-system-user-connector.controller';

const CONNECTION_ID = '77777777-7777-4777-8777-777777777777';
const TOKEN_V1 = 'EAA_ctrl_meta_v1_01234567';
const TOKEN_V2 = 'EAA_ctrl_meta_v2_98765432';
const SYNTHETIC_URL = 'http://127.0.0.1:49155';

function makeController(
  mode: 'disabled' | 'synthetic' | 'live' = 'synthetic',
  authResolver: AuthContextResolver = {
    resolve: () => ({ workspaceId: 'ws-meta', userId: 'u-admin', role: 'admin', isDemo: false }),
  },
) {
  let conn: SourceConnection | null = null;
  const source: MetaSystemUserConnectorSourcePort = {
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
  const fetcher = vi.fn<MetaGraphHttpFetcher>(async (url) => {
    if (url.includes('/insights')) {
      return { status: 200, ok: true, json: async () => ({ data: [{ campaign_id: 'cmp-1' }] }) };
    }
    return { status: 200, ok: true, json: async () => ({ id: 'act_1000001', name: 'Demo Ads', currency: 'USD' }) };
  });
  const service = new MetaSystemUserConnectorService(
    source,
    new AesGcmCredentialBroker(randomBytes(32)),
    fetcher,
    () => ({ deploymentMode: mode === 'live' ? 'pilot' : 'test', providerExecutionMode: mode, liveProvidersAuthorized: mode === 'live' }),
  );
  return { controller: new MetaSystemUserConnectorController(authResolver, service) };
}

describe('MetaSystemUserConnectorController', () => {
  it('enforces RBAC and strict body parsing', async () => {
    const unauth = makeController('synthetic', { resolve: () => null }).controller;
    const sales = makeController('synthetic', { resolve: () => ({ workspaceId: 'ws-meta', userId: 'u-s', role: 'sales', isDemo: false }) }).controller;
    await expect(unauth.connect({}, { adAccountId: 'act_1000001', systemUserToken: TOKEN_V1, baseUrl: SYNTHETIC_URL })).rejects.toMatchObject({ status: 401 });
    await expect(sales.sync({}, CONNECTION_ID, {})).rejects.toMatchObject({ status: 403 });

    const { controller } = makeController('synthetic');
    await expect(controller.connect({}, { adAccountId: 'act_1000001', systemUserToken: TOKEN_V1, extra: true })).rejects.toMatchObject({ status: 400 });
    await expect(controller.sync({}, CONNECTION_ID, { limit: -1 })).rejects.toMatchObject({ status: 400 });
  });

  it('executes connect, sync, rotate, and revoke without echoing tokens', async () => {
    const { controller } = makeController('synthetic');
    const connected = await controller.connect({}, { adAccountId: 'act_1000001', systemUserToken: TOKEN_V1, baseUrl: SYNTHETIC_URL });
    expect(connected).toMatchObject({ connectionId: CONNECTION_ID, connectorId: META_SYSTEM_USER_CONNECTOR_ID, credentialVersion: 1 });
    expect(JSON.stringify(connected)).not.toContain(TOKEN_V1);

    const synced = await controller.sync({}, CONNECTION_ID, { limit: 5 });
    expect(synced).toMatchObject({ insightsCount: 1, attributionState: 'UNKNOWN', adMutationsAttempted: 0, completeness: 'UNKNOWN' });

    const rotated = await controller.rotate({}, CONNECTION_ID, { systemUserToken: TOKEN_V2, expectedVersion: 1 });
    expect(rotated.credentialVersion).toBe(2);
    expect(JSON.stringify(rotated)).not.toContain(TOKEN_V2);

    const revoked = await controller.revoke({}, CONNECTION_ID);
    expect(revoked.status).toBe('revoked');

    const disabled = makeController('disabled').controller;
    const err = await disabled.connect({}, { adAccountId: 'act_1000001', systemUserToken: TOKEN_V1, baseUrl: SYNTHETIC_URL }).catch((e) => e);
    expect(err).toBeInstanceOf(HttpException);
    expect(err.getStatus()).toBe(403);
    expect(JSON.stringify(err.getResponse())).not.toContain(TOKEN_V1);
  });
});
