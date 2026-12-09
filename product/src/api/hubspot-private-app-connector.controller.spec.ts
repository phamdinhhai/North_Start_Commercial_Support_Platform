import { randomBytes } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { HttpException } from '@nestjs/common';
import type { AuthContextResolver } from '../ports/auth';
import type { SourceConnection } from '../ports/source-observation';
import { AesGcmCredentialBroker } from '../application/integration/aes-gcm-credential-broker';
import {
  HUBSPOT_PRIVATE_APP_CONNECTOR_ID,
  HubSpotPrivateAppConnectorService,
  type HubSpotConnectorSourcePort,
  type HubSpotHttpFetcher,
} from '../application/integration/hubspot-private-app-connector.service';
import { HubSpotPrivateAppConnectorController } from './hubspot-private-app-connector.controller';

const CONNECTION_ID = '55555555-5555-4555-8555-555555555555';
const TOKEN_V1 = 'pat-na1-ctrl-secret-v1-01234567';
const TOKEN_V2 = 'pat-na1-ctrl-secret-v2-98765432';
const SYNTHETIC_URL = 'http://127.0.0.1:49153';

function makeController(
  mode: 'disabled' | 'synthetic' | 'live' = 'synthetic',
  authResolver: AuthContextResolver = {
    resolve: () => ({ workspaceId: 'ws-hs', userId: 'u-admin', role: 'admin', isDemo: false }),
  },
) {
  let conn: SourceConnection | null = null;
  const source: HubSpotConnectorSourcePort = {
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
  const fetcher = vi.fn<HubSpotHttpFetcher>(async () => ({
    status: 200,
    ok: true,
    json: async () => ({ results: [{ id: 'obj-1' }] }),
  }));
  const service = new HubSpotPrivateAppConnectorService(
    source,
    new AesGcmCredentialBroker(randomBytes(32)),
    fetcher,
    () => ({ deploymentMode: mode === 'live' ? 'pilot' : 'test', providerExecutionMode: mode, liveProvidersAuthorized: mode === 'live' }),
  );
  return { controller: new HubSpotPrivateAppConnectorController(authResolver, service), service };
}

describe('HubSpotPrivateAppConnectorController', () => {
  it('enforces 401/403 RBAC and strict body validation', async () => {
    const unauth = makeController('synthetic', { resolve: () => null }).controller;
    const sales = makeController('synthetic', { resolve: () => ({ workspaceId: 'ws-hs', userId: 'u-s', role: 'sales', isDemo: false }) }).controller;
    const demo = makeController('synthetic', { resolve: () => ({ workspaceId: 'demo:1', userId: 'u-d', role: 'admin', isDemo: true }) }).controller;

    await expect(unauth.connect({}, { portalId: '456', privateAppToken: TOKEN_V1, baseUrl: SYNTHETIC_URL })).rejects.toMatchObject({ status: 401 });
    await expect(sales.connect({}, { portalId: '456', privateAppToken: TOKEN_V1, baseUrl: SYNTHETIC_URL })).rejects.toMatchObject({ status: 403 });
    await expect(demo.revoke({}, CONNECTION_ID)).rejects.toMatchObject({ status: 403 });

    const { controller } = makeController('synthetic');
    await expect(controller.connect({}, { portalId: '456', privateAppToken: TOKEN_V1, extra: 1 })).rejects.toMatchObject({ status: 400 });
    await expect(controller.sync({}, CONNECTION_ID, { limit: 0 })).rejects.toMatchObject({ status: 400 });
  });

  it('executes connect, sync, rotate, and revoke without echoing tokens', async () => {
    const { controller } = makeController('synthetic');
    const connected = await controller.connect({}, { portalId: '45678901', privateAppToken: TOKEN_V1, baseUrl: SYNTHETIC_URL });
    expect(connected).toMatchObject({ connectionId: CONNECTION_ID, connectorId: HUBSPOT_PRIVATE_APP_CONNECTOR_ID, credentialVersion: 1, status: 'active' });
    expect(JSON.stringify(connected)).not.toContain(TOKEN_V1);

    const synced = await controller.sync({}, CONNECTION_ID, { limit: 5 });
    expect(synced).toMatchObject({ contactsCount: 1, companiesCount: 1, dealsCount: 1, contactLeadEquivalent: false, canonicalMergeApplied: false, completeness: 'UNKNOWN' });

    const rotated = await controller.rotate({}, CONNECTION_ID, { privateAppToken: TOKEN_V2, expectedVersion: 1 });
    expect(rotated.credentialVersion).toBe(2);
    expect(JSON.stringify(rotated)).not.toContain(TOKEN_V2);

    const revoked = await controller.revoke({}, CONNECTION_ID);
    expect(revoked.status).toBe('revoked');

    const disabled = makeController('disabled').controller;
    const err = await disabled.connect({}, { portalId: '45678901', privateAppToken: TOKEN_V1, baseUrl: SYNTHETIC_URL }).catch((e) => e);
    expect(err).toBeInstanceOf(HttpException);
    expect(err.getStatus()).toBe(403);
    expect(JSON.stringify(err.getResponse())).not.toContain(TOKEN_V1);
  });
});
