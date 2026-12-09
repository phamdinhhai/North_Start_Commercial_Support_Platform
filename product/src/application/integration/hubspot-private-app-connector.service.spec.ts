import { randomBytes } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { AuthContext } from '../../ports/auth';
import type { SourceConnection } from '../../ports/source-observation';
import { AesGcmCredentialBroker } from './aes-gcm-credential-broker';
import {
  HUBSPOT_PRIVATE_APP_CONNECTOR_ID,
  HubSpotPrivateAppConnectorService,
  HubSpotPrivateAppSyncHandler,
  resolveAllowedHubSpotBaseUrl,
  type HubSpotConnectorSourcePort,
  type HubSpotHttpFetcher,
} from './hubspot-private-app-connector.service';

const CONNECTION_ID = '55555555-5555-4555-8555-555555555555';
const TOKEN_V1 = 'pat-na1-secret-token-v1-0123456789';
const TOKEN_V2 = 'pat-na1-secret-token-v2-9876543210';
const SYNTHETIC_URL = 'http://127.0.0.1:49153';
const adminCtx: AuthContext = { workspaceId: 'ws-hs', userId: 'u-admin', role: 'admin', isDemo: false };

function makeHarness(mode: 'disabled' | 'synthetic' | 'live' = 'synthetic') {
  let conn: SourceConnection | null = null;
  const source: HubSpotConnectorSourcePort = {
    createConnection: vi.fn(async (ctx, input) => {
      conn = {
        id: CONNECTION_ID,
        workspaceId: ctx.workspaceId,
        provider: input.provider,
        route: input.route,
        pageId: input.pageId,
        status: 'active',
        health: input.route === 'hubspot-private-app' ? 'LIVE_READ_ONLY' : 'SYNTHETIC_ONLY',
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

  const fetcher = vi.fn<HubSpotHttpFetcher>(async (url, init) => {
    expect(init.method).toBe('GET');
    expect(init.redirect).toBe('error');
    if (url.includes('/crm/v3/objects/contacts')) {
      return { status: 200, ok: true, json: async () => ({ results: [{ id: 'c1' }, { id: 'c2' }] }) };
    }
    if (url.includes('/crm/v3/objects/companies')) {
      return { status: 200, ok: true, json: async () => ({ results: [{ id: 'co1' }] }) };
    }
    if (url.includes('/crm/v3/objects/deals')) {
      return { status: 200, ok: true, json: async () => ({ results: [{ id: 'd1' }, { id: 'd2' }, { id: 'd3' }] }) };
    }
    return { status: 404, ok: false, json: async () => ({}) };
  });

  const broker = new AesGcmCredentialBroker(randomBytes(32), () => new Date('2026-12-07T08:00:00.000Z'));
  const service = new HubSpotPrivateAppConnectorService(
    source,
    broker,
    fetcher,
    () => ({
      deploymentMode: mode === 'live' ? 'pilot' : 'test',
      providerExecutionMode: mode,
      liveProvidersAuthorized: mode === 'live',
    }),
    () => new Date('2026-12-07T08:00:00.000Z'),
  );
  const handler = new HubSpotPrivateAppSyncHandler(service, broker);
  return { service, handler, source, broker, fetcher };
}

describe('HubSpotPrivateAppConnectorService', () => {
  it('enforces strict SSRF allowlist for live and synthetic modes', () => {
    expect(resolveAllowedHubSpotBaseUrl('live')).toBe('https://api.hubapi.com');
    expect(resolveAllowedHubSpotBaseUrl('live', 'https://api.hubapi.com')).toBe('https://api.hubapi.com');
    expect(resolveAllowedHubSpotBaseUrl('synthetic', SYNTHETIC_URL)).toBe(SYNTHETIC_URL);

    for (const bad of ['https://evil.invalid', 'http://169.254.169.254', 'http://127.0.0.1:49153', 'https://api.hubapi.com/v3']) {
      expect(() => resolveAllowedHubSpotBaseUrl('live', bad)).toThrowError(/BASE_URL_NOT_ALLOWED|Live mode/);
    }
    expect(() => resolveAllowedHubSpotBaseUrl('synthetic', 'https://api.hubapi.com')).toThrowError();
    expect(() => resolveAllowedHubSpotBaseUrl('synthetic')).toThrowError();
  });

  it('connects, syncs read-only counts preserving I-10/ID-2, rotates, revokes, and dispatches via sync handler', async () => {
    const { service, handler, source } = makeHarness('synthetic');

    const connected = await service.validateAndConnect(adminCtx, {
      portalId: '45678901',
      privateAppToken: TOKEN_V1,
      baseUrl: SYNTHETIC_URL,
    });
    expect(connected).toMatchObject({
      connectionId: CONNECTION_ID,
      provider: 'hubspot',
      connectorId: HUBSPOT_PRIVATE_APP_CONNECTOR_ID,
      authStrategy: 'private-app-token',
      portalId: '45678901',
      credentialVersion: 1,
      status: 'active',
      executionMode: 'synthetic',
    });
    expect(JSON.stringify(connected)).not.toContain(TOKEN_V1);

    const synced = await service.syncCrmContext(adminCtx, CONNECTION_ID, { limit: 10 });
    expect(synced).toMatchObject({
      contactsCount: 2,
      companiesCount: 1,
      dealsCount: 3,
      totalRecordsAcquired: 6,
      contactLeadEquivalent: false,
      canonicalMergeApplied: false,
      crmWritesAttempted: 0,
      completeness: 'UNKNOWN',
    });
    expect(JSON.stringify(synced)).not.toContain(TOKEN_V1);

    const conn = await source.connection(adminCtx, CONNECTION_ID);
    expect(await handler.canHandle(adminCtx, conn)).toBe(true);
    const outcome = await handler.execute(adminCtx, conn);
    expect(outcome).toMatchObject({
      connectorId: HUBSPOT_PRIVATE_APP_CONNECTOR_ID,
      state: 'COMPLETED',
      recordsAcquired: 6,
      completeness: 'UNKNOWN',
      credentialVersion: 1,
    });

    const rotated = await service.rotateToken(adminCtx, CONNECTION_ID, {
      privateAppToken: TOKEN_V2,
      expectedVersion: 1,
    });
    expect(rotated.credentialVersion).toBe(2);
    expect(JSON.stringify(rotated)).not.toContain(TOKEN_V2);

    const revoked = await service.revoke(adminCtx, CONNECTION_ID);
    expect(revoked.status).toBe('revoked');
    await expect(service.syncCrmContext(adminCtx, CONNECTION_ID)).rejects.toMatchObject({ code: 'CONNECTION_REVOKED', status: 409 });
  });

  it('rejects live mode crossover, disabled execution, and token echo responses', async () => {
    const disabled = makeHarness('disabled');
    await expect(
      disabled.service.validateAndConnect(adminCtx, { portalId: '45678901', privateAppToken: TOKEN_V1, baseUrl: SYNTHETIC_URL }),
    ).rejects.toMatchObject({ code: 'PROVIDER_EXECUTION_DISABLED', status: 403 });

    const live = makeHarness('live');
    const connected = await live.service.validateAndConnect(adminCtx, {
      portalId: '45678901',
      privateAppToken: TOKEN_V1,
    });
    expect(connected.executionMode).toBe('live');
    expect(live.fetcher).toHaveBeenCalledWith(
      'https://api.hubapi.com/crm/v3/objects/contacts?limit=1',
      expect.objectContaining({ method: 'GET' }),
    );

    live.fetcher.mockResolvedValueOnce({
      status: 200,
      ok: true,
      json: async () => ({ results: [{ leaked: TOKEN_V2 }] }),
    });
    await expect(
      live.service.rotateToken(adminCtx, CONNECTION_ID, { privateAppToken: TOKEN_V2 }),
    ).rejects.toMatchObject({ code: 'PROVIDER_RESPONSE_INVALID', status: 502 });
  });
});
