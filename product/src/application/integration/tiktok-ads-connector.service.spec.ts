import { randomBytes } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { AuthContext } from '../../ports/auth';
import type { SourceConnection } from '../../ports/source-observation';
import { AesGcmCredentialBroker } from './aes-gcm-credential-broker';
import {
  TIKTOK_ADS_CONNECTOR_ID,
  TikTokAdsConnectorService,
  TikTokAdsSyncHandler,
  resolveAllowedTikTokAdsBaseUrl,
  type TikTokAdsConnectorSourcePort,
  type TikTokAdsHttpFetcher,
  type TikTokLiveAdsBindingRecorder,
} from './tiktok-ads-connector.service';

const CONNECTION_ID = 'aaaa1111-1111-4111-8111-111111111111';
const TOKEN_V1 = 'tt_oauth_secret_v1_0123456789';
const TOKEN_V2 = 'tt_oauth_secret_v2_9876543210';
const SYNTHETIC_URL = 'http://127.0.0.1:49170';
const adminCtx: AuthContext = { workspaceId: 'ws-tt', userId: 'u-admin', role: 'admin', isDemo: false };

function makeHarness(mode: 'disabled' | 'synthetic' | 'live' = 'synthetic', withRecorder = true) {
  let conn: SourceConnection | null = null;
  const source: TikTokAdsConnectorSourcePort = {
    createConnection: vi.fn(async (ctx, input) => {
      conn = {
        id: CONNECTION_ID,
        workspaceId: ctx.workspaceId,
        provider: input.provider,
        route: input.route,
        pageId: input.pageId,
        status: 'active',
        health: input.route === 'tiktok-ads-live' ? 'LIVE_READ_ONLY' : 'SYNTHETIC_ONLY',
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

  const fetcher = vi.fn<TikTokAdsHttpFetcher>(async (url, init) => {
    expect(init.method).toBe('GET');
    expect(init.redirect).toBe('error');
    if (new URL(url).searchParams.get('page_size') === '1') {
      return { status: 200, ok: true, json: async () => ({ code: 0, message: 'OK', data: { list: [{ campaign_id: 'c1' }] } }) };
    }
    return {
      status: 200,
      ok: true,
      json: async () => ({
        code: 0,
        message: 'OK',
        data: { list: [{ campaign_id: 'c1' }, { campaign_id: 'c2' }, { campaign_id: 'c3' }] },
      }),
    };
  });

  const recorder: TikTokLiveAdsBindingRecorder | null = withRecorder
    ? {
        bindReportingAccount: vi.fn(async () => ({ status: 'active' })),
        revokeBinding: vi.fn(async () => ({ status: 'revoked' })),
      }
    : null;

  const broker = new AesGcmCredentialBroker(randomBytes(32), () => new Date('2026-12-08T01:00:00.000Z'));
  const service = new TikTokAdsConnectorService(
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
  const handler = new TikTokAdsSyncHandler(service, broker);
  return { service, handler, source, broker, fetcher, recorder };
}

describe('TikTokAdsConnectorService', () => {
  it('enforces strict TikTok Marketing API SSRF origin allowlist', () => {
    expect(resolveAllowedTikTokAdsBaseUrl('live')).toBe('https://business-api.tiktok.com');
    expect(resolveAllowedTikTokAdsBaseUrl('synthetic', SYNTHETIC_URL)).toBe(SYNTHETIC_URL);
    expect(() => resolveAllowedTikTokAdsBaseUrl('live', 'https://evil.tiktok.invalid')).toThrowError();
    expect(() => resolveAllowedTikTokAdsBaseUrl('synthetic', 'https://business-api.tiktok.com')).toThrowError();
  });

  it('connects in live mode with Access-Token header, registers PgLiveAdsAuthority, syncs campaigns with MM-1 UNKNOWN, rotates, and revokes', async () => {
    const { service, handler, source, recorder, fetcher } = makeHarness('live', true);
    const connected = await service.validateAndConnect(adminCtx, {
      advertiserId: '7000000001',
      accessToken: TOKEN_V1,
    });

    expect(fetcher).toHaveBeenCalledWith(
      'https://business-api.tiktok.com/open_api/v1.3/campaign/get/?advertiser_id=7000000001&page_size=1',
      expect.objectContaining({
        method: 'GET',
        headers: expect.objectContaining({ 'Access-Token': TOKEN_V1 }),
      }),
    );
    expect(connected).toMatchObject({
      connectionId: CONNECTION_ID,
      provider: 'tiktok-ads',
      connectorId: TIKTOK_ADS_CONNECTOR_ID,
      authStrategy: 'oauth2-bundle',
      advertiserId: '7000000001',
      credentialVersion: 1,
      status: 'active',
      executionMode: 'live',
      liveBindingRecorded: true,
    });
    expect(JSON.stringify(connected)).not.toContain(TOKEN_V1);
    expect(recorder!.bindReportingAccount).toHaveBeenCalledWith(adminCtx, {
      connectionId: CONNECTION_ID,
      provider: 'tiktok-ads',
      connectorId: TIKTOK_ADS_CONNECTOR_ID,
      accountScope: '7000000001',
      credentialVersion: 1,
      executionMode: 'live',
    });

    const synced = await service.syncCampaigns(adminCtx, CONNECTION_ID, { limit: 10 });
    expect(synced).toMatchObject({
      campaignsCount: 3,
      attributionState: 'UNKNOWN',
      adMutationsAttempted: 0,
      completeness: 'UNKNOWN',
    });

    const conn = await source.connection(adminCtx, CONNECTION_ID);
    expect(await handler.canHandle(adminCtx, conn)).toBe(true);
    const outcome = await handler.execute(adminCtx, conn);
    expect(outcome).toMatchObject({
      connectorId: TIKTOK_ADS_CONNECTOR_ID,
      state: 'COMPLETED',
      recordsAcquired: 3,
      completeness: 'UNKNOWN',
      credentialVersion: 1,
    });

    const rotated = await service.rotateToken(adminCtx, CONNECTION_ID, { accessToken: TOKEN_V2, expectedVersion: 1 });
    expect(rotated.credentialVersion).toBe(2);

    const revoked = await service.revoke(adminCtx, CONNECTION_ID);
    expect(revoked.status).toBe('revoked');
    expect(recorder!.revokeBinding).toHaveBeenCalledWith(adminCtx, CONNECTION_ID);
  });

  it('rejects TikTok auth error codes and keeps synthetic mode free of live binding', async () => {
    const { service, recorder, fetcher } = makeHarness('synthetic', true);
    fetcher.mockResolvedValueOnce({
      status: 200,
      ok: true,
      json: async () => ({ code: 40105, message: 'Access token invalid' }),
    });
    await expect(
      service.validateAndConnect(adminCtx, { advertiserId: '7000000001', accessToken: TOKEN_V1, baseUrl: SYNTHETIC_URL }),
    ).rejects.toMatchObject({ code: 'TOKEN_VALIDATION_FAILED', status: 401 });

    const connected = await service.validateAndConnect(adminCtx, {
      advertiserId: '7000000001',
      accessToken: TOKEN_V1,
      baseUrl: SYNTHETIC_URL,
    });
    expect(connected.liveBindingRecorded).toBe(false);
    expect(recorder!.bindReportingAccount).not.toHaveBeenCalled();
  });
});
