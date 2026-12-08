import { randomBytes } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { AuthContext } from '../../ports/auth';
import type { SourceConnection } from '../../ports/source-observation';
import { AesGcmCredentialBroker } from './aes-gcm-credential-broker';
import type { LiveAdsBindingRecorder, MetaGraphHttpFetcher } from './meta-system-user-connector.service';
import {
  META_ADS_OAUTH_CONNECTOR_ID,
  MetaAdsOAuthConnectorService,
  MetaAdsOAuthSyncHandler,
  normalizeMetaAdsAccountId,
  resolveAllowedMetaAdsBaseUrl,
  type MetaAdsOAuthConnectorSourcePort,
} from './meta-ads-oauth-connector.service';

const CONNECTION_ID = '88888888-8888-4888-8888-888888888881';
const TOKEN_V1 = 'EAA_meta_oauth_v1_0123456789';
const TOKEN_V2 = 'EAA_meta_oauth_v2_9876543210';
const SYNTHETIC_URL = 'http://127.0.0.1:49165';
const adminCtx: AuthContext = { workspaceId: 'ws-meta-oauth', userId: 'u-admin', role: 'admin', isDemo: false };

function makeHarness(mode: 'disabled' | 'synthetic' | 'live' = 'synthetic', withRecorder = true) {
  let conn: SourceConnection | null = null;
  const source: MetaAdsOAuthConnectorSourcePort = {
    createConnection: vi.fn(async (ctx, input) => {
      conn = {
        id: CONNECTION_ID,
        workspaceId: ctx.workspaceId,
        provider: input.provider,
        route: input.route,
        pageId: input.pageId,
        status: 'active',
        health: input.route === 'meta-ads-live' ? 'LIVE_READ_ONLY' : 'SYNTHETIC_ONLY',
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

  const fetcher = vi.fn<MetaGraphHttpFetcher>(async (url, init) => {
    expect(init.method).toBe('GET');
    expect(init.redirect).toBe('error');
    if (new URL(url).searchParams.get('limit') === '1') {
      return { status: 200, ok: true, json: async () => ({ data: [{ id: 'cmp-1', name: 'Launch', status: 'ACTIVE' }] }) };
    }
    return {
      status: 200,
      ok: true,
      json: async () => ({
        data: [
          { id: 'cmp-1', name: 'Launch', status: 'ACTIVE' },
          { id: 'cmp-2', name: 'Retarget', status: 'PAUSED' },
        ],
      }),
    };
  });

  const recorder: LiveAdsBindingRecorder | null = withRecorder
    ? {
        bindReportingAccount: vi.fn(async () => ({ status: 'active' })),
        revokeBinding: vi.fn(async () => ({ status: 'revoked' })),
      }
    : null;

  const broker = new AesGcmCredentialBroker(randomBytes(32), () => new Date('2026-12-08T01:00:00.000Z'));
  const service = new MetaAdsOAuthConnectorService(
    source,
    broker,
    fetcher,
    () => ({
      deploymentMode: mode === 'live' ? 'pilot' : 'test',
      providerExecutionMode: mode,
      liveProvidersAuthorized: mode === 'live',
    }),
    () => new Date('2026-12-08T01:00:00.000Z'),
    recorder,
  );
  const handler = new MetaAdsOAuthSyncHandler(service, broker);
  return { service, handler, source, broker, fetcher, recorder };
}

describe('MetaAdsOAuthConnectorService', () => {
  it('normalizes adAccountId and enforces strict Meta Graph SSRF allowlist', () => {
    expect(normalizeMetaAdsAccountId('2000001')).toBe('act_2000001');
    expect(normalizeMetaAdsAccountId('act_2000001')).toBe('act_2000001');
    expect(() => normalizeMetaAdsAccountId('act_bad')).toThrowError();

    expect(resolveAllowedMetaAdsBaseUrl('live')).toBe('https://graph.facebook.com');
    expect(resolveAllowedMetaAdsBaseUrl('synthetic', SYNTHETIC_URL)).toBe(SYNTHETIC_URL);
    expect(() => resolveAllowedMetaAdsBaseUrl('live', 'https://evil.invalid')).toThrowError();
    expect(() => resolveAllowedMetaAdsBaseUrl('synthetic', 'https://graph.facebook.com')).toThrowError();
  });

  it('connects in live mode, registers PgLiveAdsAuthority, syncs campaigns with MM-1 UNKNOWN, rotates, and revokes', async () => {
    const { service, handler, source, recorder, fetcher } = makeHarness('live', true);
    const connected = await service.validateAndConnect(adminCtx, {
      adAccountId: '2000001',
      accessToken: TOKEN_V1,
      businessId: 'biz-42',
    });

    expect(fetcher).toHaveBeenCalledWith(
      'https://graph.facebook.com/v21.0/act_2000001/campaigns?fields=id%2Cname%2Cstatus&limit=1',
      expect.objectContaining({
        method: 'GET',
        headers: expect.objectContaining({ authorization: `Bearer ${TOKEN_V1}` }),
      }),
    );
    expect(connected).toMatchObject({
      connectionId: CONNECTION_ID,
      provider: 'meta-ads',
      connectorId: META_ADS_OAUTH_CONNECTOR_ID,
      authStrategy: 'oauth2-bundle',
      adAccountId: 'act_2000001',
      credentialVersion: 1,
      status: 'active',
      executionMode: 'live',
      liveBindingRecorded: true,
    });
    expect(JSON.stringify(connected)).not.toContain(TOKEN_V1);
    expect(recorder!.bindReportingAccount).toHaveBeenCalledWith(adminCtx, {
      connectionId: CONNECTION_ID,
      provider: 'meta-ads',
      connectorId: META_ADS_OAUTH_CONNECTOR_ID,
      accountScope: 'act_2000001',
      credentialVersion: 1,
      executionMode: 'live',
    });

    const synced = await service.syncCampaigns(adminCtx, CONNECTION_ID, { limit: 10 });
    expect(synced).toMatchObject({
      campaignsCount: 2,
      attributionState: 'UNKNOWN',
      adMutationsAttempted: 0,
      completeness: 'UNKNOWN',
    });

    const conn = await source.connection(adminCtx, CONNECTION_ID);
    expect(await handler.canHandle(adminCtx, conn)).toBe(true);
    const outcome = await handler.execute(adminCtx, conn);
    expect(outcome).toMatchObject({
      connectorId: META_ADS_OAUTH_CONNECTOR_ID,
      state: 'COMPLETED',
      recordsAcquired: 2,
      completeness: 'UNKNOWN',
      credentialVersion: 1,
    });

    const rotated = await service.rotateToken(adminCtx, CONNECTION_ID, { accessToken: TOKEN_V2, expectedVersion: 1 });
    expect(rotated.credentialVersion).toBe(2);

    const revoked = await service.revoke(adminCtx, CONNECTION_ID);
    expect(revoked.status).toBe('revoked');
    expect(recorder!.revokeBinding).toHaveBeenCalledWith(adminCtx, CONNECTION_ID);
  });

  it('uses meta-ads-synthetic in synthetic mode without registering live binding and rejects auth failures', async () => {
    const { service, source, recorder, fetcher } = makeHarness('synthetic', true);
    const connected = await service.validateAndConnect(adminCtx, {
      adAccountId: 'act_3000001',
      accessToken: TOKEN_V1,
      baseUrl: SYNTHETIC_URL,
    });
    expect(connected.liveBindingRecorded).toBe(false);
    expect(recorder!.bindReportingAccount).not.toHaveBeenCalled();
    expect((await source.connection(adminCtx, CONNECTION_ID)).route).toBe('meta-ads-synthetic');

    fetcher.mockResolvedValueOnce({ status: 401, ok: false, json: async () => ({ error: { code: 190 } }) });
    await expect(
      service.rotateToken(adminCtx, CONNECTION_ID, { accessToken: TOKEN_V2 }),
    ).rejects.toMatchObject({ code: 'TOKEN_VALIDATION_FAILED', status: 401 });
  });
});
