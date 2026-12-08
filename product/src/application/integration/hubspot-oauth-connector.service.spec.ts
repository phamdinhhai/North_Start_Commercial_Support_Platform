import { randomBytes } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { AuthContext } from '../../ports/auth';
import type { SourceConnection } from '../../ports/source-observation';
import { AesGcmCredentialBroker } from './aes-gcm-credential-broker';
import type { HubSpotConnectorSourcePort, HubSpotHttpFetcher } from './hubspot-private-app-connector.service';
import {
  HUBSPOT_OAUTH_CONNECTOR_ID,
  HubSpotOAuthConnectorService,
  HubSpotOAuthSyncHandler,
  resolveAllowedHubSpotOAuthBaseUrl,
} from './hubspot-oauth-connector.service';

const CONNECTION_ID = '99999999-9999-4999-8999-999999999911';
const TOKEN_V1 = 'hs_oauth_v1_0123456789';
const TOKEN_V2 = 'hs_oauth_v2_9876543210';
const SYNTHETIC_URL = 'http://127.0.0.1:49182';
const adminCtx: AuthContext = { workspaceId: 'ws-hs-oauth', userId: 'u-admin', role: 'admin', isDemo: false };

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
        health: input.route === 'hubspot-oauth' ? 'LIVE_READ_ONLY' : 'SYNTHETIC_ONLY',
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
    const parsed = new URL(url);
    if (parsed.searchParams.get('limit') === '1') {
      return { status: 200, ok: true, json: async () => ({ results: [{ id: 'c-1' }] }) };
    }
    if (parsed.pathname.endsWith('/contacts')) return { status: 200, ok: true, json: async () => ({ results: [{ id: 'c-1' }, { id: 'c-2' }] }) };
    if (parsed.pathname.endsWith('/companies')) return { status: 200, ok: true, json: async () => ({ results: [{ id: 'co-1' }] }) };
    return { status: 200, ok: true, json: async () => ({ results: [{ id: 'd-1' }, { id: 'd-2' }, { id: 'd-3' }] }) };
  });

  const broker = new AesGcmCredentialBroker(randomBytes(32), () => new Date('2026-12-08T02:00:00.000Z'));
  const service = new HubSpotOAuthConnectorService(
    source,
    broker,
    fetcher,
    () => ({
      deploymentMode: mode === 'live' ? 'pilot' : 'test',
      providerExecutionMode: mode,
      liveProvidersAuthorized: mode === 'live',
    }),
    () => new Date('2026-12-08T02:00:00.000Z'),
  );
  const handler = new HubSpotOAuthSyncHandler(service, broker);
  return { service, handler, source, broker, fetcher };
}

describe('HubSpotOAuthConnectorService', () => {
  it('enforces strict HubSpot API SSRF allowlist', () => {
    expect(resolveAllowedHubSpotOAuthBaseUrl('live')).toBe('https://api.hubapi.com');
    expect(resolveAllowedHubSpotOAuthBaseUrl('synthetic', SYNTHETIC_URL)).toBe(SYNTHETIC_URL);
    expect(() => resolveAllowedHubSpotOAuthBaseUrl('live', 'https://evil.invalid')).toThrowError();
    expect(() => resolveAllowedHubSpotOAuthBaseUrl('synthetic', 'https://api.hubapi.com')).toThrowError();
  });

  it('connects with hubspot-oauth route in live mode, syncs honoring ADR-013/ID-2, rotates, and revokes', async () => {
    const { service, handler, source, fetcher } = makeHarness('live');
    const connected = await service.validateAndConnect(adminCtx, { portalId: '45678901', accessToken: TOKEN_V1 });

    expect(fetcher).toHaveBeenCalledWith(
      'https://api.hubapi.com/crm/v3/objects/contacts?limit=1',
      expect.objectContaining({ method: 'GET', headers: expect.objectContaining({ authorization: `Bearer ${TOKEN_V1}` }) }),
    );
    expect(connected).toMatchObject({
      connectionId: CONNECTION_ID,
      provider: 'hubspot',
      connectorId: HUBSPOT_OAUTH_CONNECTOR_ID,
      authStrategy: 'oauth2-bundle',
      portalId: '45678901',
      credentialVersion: 1,
      status: 'active',
      executionMode: 'live',
    });
    expect((await source.connection(adminCtx, CONNECTION_ID)).route).toBe('hubspot-oauth');
    expect(JSON.stringify(connected)).not.toContain(TOKEN_V1);

    const synced = await service.syncCrmContext(adminCtx, CONNECTION_ID, { limit: 10 });
    expect(synced).toMatchObject({
      contactsCount: 2,
      companiesCount: 1,
      dealsCount: 3,
      totalRecordsAcquired: 6,
      fieldAuthority: 'external_observed',
      contactLeadEquivalent: false,
      canonicalMergeApplied: false,
      crmWritesAttempted: 0,
      completeness: 'UNKNOWN',
    });

    const conn = await source.connection(adminCtx, CONNECTION_ID);
    expect(await handler.canHandle(adminCtx, conn)).toBe(true);
    const outcome = await handler.execute(adminCtx, conn);
    expect(outcome).toMatchObject({
      connectorId: HUBSPOT_OAUTH_CONNECTOR_ID,
      state: 'COMPLETED',
      recordsAcquired: 6,
      completeness: 'UNKNOWN',
      credentialVersion: 1,
    });

    const rotated = await service.rotateToken(adminCtx, CONNECTION_ID, { accessToken: TOKEN_V2, expectedVersion: 1 });
    expect(rotated.credentialVersion).toBe(2);

    const revoked = await service.revoke(adminCtx, CONNECTION_ID);
    expect(revoked.status).toBe('revoked');
  });

  it('uses hubspot-synthetic in synthetic mode and rejects unauthorized tokens', async () => {
    const { service, source, fetcher } = makeHarness('synthetic');
    await service.validateAndConnect(adminCtx, { portalId: '45678901', accessToken: TOKEN_V1, baseUrl: SYNTHETIC_URL });
    expect((await source.connection(adminCtx, CONNECTION_ID)).route).toBe('hubspot-synthetic');

    fetcher.mockResolvedValueOnce({ status: 401, ok: false, json: async () => ({ status: 'error' }) });
    await expect(service.rotateToken(adminCtx, CONNECTION_ID, { accessToken: TOKEN_V2 }))
      .rejects.toMatchObject({ code: 'TOKEN_VALIDATION_FAILED', status: 401 });
  });
});
