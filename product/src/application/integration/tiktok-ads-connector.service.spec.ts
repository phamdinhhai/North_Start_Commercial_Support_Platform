import { randomBytes } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { AdsReportingObservation, AdsReportingStore } from '../../ports/ads-reporting';
import type { AuthContext } from '../../ports/auth';
import { InMemoryConnectorCheckpointStore } from '../../ports/connector-destination';
import type { SourceConnection } from '../../ports/source-observation';
import { AdsConnectorDestinationBridge } from './ads-connector-destination.bridge';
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

  it('fetches /open_api/v1.3/report/integrated/get/ reporting rows, persists them, and falls back truthfully to campaign_discovery_preview when report is empty', async () => {
    const observations: AdsReportingObservation[] = [];
    const store: AdsReportingStore = {
      record: vi.fn(async (input) => {
        const created: AdsReportingObservation = { ...input, id: `obs-${observations.length + 1}`, observedAt: '2026-12-08T01:00:00.000Z' };
        observations.push(created);
        return created;
      }),
      recordDelivery: vi.fn(async () => ({ duplicate: false })),
      revise: vi.fn(async () => ({ revision: 1, conflict: false })),
      list: vi.fn(async () => []),
    };
    const bridge = new AdsConnectorDestinationBridge(store, new InMemoryConnectorCheckpointStore());
    const { source, broker, recorder } = makeHarness('live', true);
    const fetcher = vi.fn<TikTokAdsHttpFetcher>(async (url) => {
      if (url.includes('/open_api/v1.3/report/integrated/get/')) {
        const parsed = new URL(url);
        expect(parsed.searchParams.get('dimensions')).toBe(JSON.stringify(['campaign_id', 'stat_time_day']));
        expect(parsed.searchParams.get('metrics')).toBe(
          JSON.stringify(['campaign_name', 'currency', 'impressions', 'clicks', 'spend', 'conversion', 'total_complete_payment_value', 'cpc', 'cpm', 'ctr']),
        );
        return {
          status: 200,
          ok: true,
          json: async () => ({
            code: 0,
            message: 'OK',
            data: {
              currency: 'VND',
              timezone: 'Asia/Ho_Chi_Minh',
              list: [
                {
                  dimensions: { campaign_id: 'tt-c1', stat_time_day: '2026-12-07 00:00:00', campaign_name: 'TikTok Launch' },
                  metrics: { impressions: '1200', clicks: '45', spend: '350000', conversion: '6', cpc: '7777.78', cpm: '291666.67', ctr: '3.75' },
                },
              ],
            },
          }),
        };
      }
      return { status: 200, ok: true, json: async () => ({ code: 0, message: 'OK', data: { list: [{ campaign_id: 'tt-c1', campaign_name: 'TikTok Launch' }] } }) };
    });

    const service = new TikTokAdsConnectorService(
      source, broker, fetcher,
      () => ({ deploymentMode: 'pilot', providerExecutionMode: 'live', liveProvidersAuthorized: true }),
      () => new Date('2026-12-08T01:00:00.000Z'),
      recorder,
      bridge,
    );
    await service.validateAndConnect(adminCtx, { advertiserId: '7000000001', accessToken: TOKEN_V1 });
    const synced = await service.syncCampaigns(adminCtx, CONNECTION_ID, { limit: 10 });
    expect(synced.persistence.recordsPersisted).toBe(1);
    expect(synced.syncOutcome).toBe('persisted_new_records');
    expect(synced.persistence.mode).toBe('reporting_observations');
    expect(synced.cursorWatermark).toBe('tiktok-ads:period:2026-12-07');
    expect(observations).toHaveLength(1);

    fetcher.mockImplementation(async (url) => {
      if (url.includes('/open_api/v1.3/report/integrated/get/')) {
        return { status: 200, ok: true, json: async () => ({ code: 0, message: 'OK', data: { list: [] } }) };
      }
      return { status: 200, ok: true, json: async () => ({ code: 0, message: 'OK', data: { list: [{ campaign_id: 'tt-c1', campaign_name: 'TikTok Launch' }] } }) };
    });
    const preview = await service.syncCampaigns(adminCtx, CONNECTION_ID, { limit: 10 });
    expect(preview.persistence.recordsPersisted).toBe(0);
    expect(preview.persistence.mode).toBe('campaign_discovery_preview');
    expect(preview.syncOutcome).toBe('acquisition_preview');
  });

  it('scopes start_date from persisted reporting_window checkpoint on incremental restart and fences concurrent checkpoint leases (§8)', async () => {
    const store: AdsReportingStore = {
      record: vi.fn(async (input) => ({ ...input, id: 'obs-tt-inc', observedAt: '2026-12-08T01:00:00.000Z' })),
      recordDelivery: vi.fn(async () => ({ duplicate: false })),
      revise: vi.fn(async () => ({ revision: 1, conflict: false })),
      list: vi.fn(async () => []),
    };
    const checkpoints = new InMemoryConnectorCheckpointStore();
    const { source, broker, recorder } = makeHarness('live', true);
    const reportUrls: string[] = [];
    const fetcher = vi.fn<TikTokAdsHttpFetcher>(async (url) => {
      if (url.includes('/open_api/v1.3/report/integrated/get/')) {
        reportUrls.push(url);
        return {
          status: 200,
          ok: true,
          json: async () => ({
            code: 0,
            message: 'OK',
            data: {
              currency: 'VND',
              timezone: 'Asia/Ho_Chi_Minh',
              list: [{
                dimensions: { campaign_id: 'tt-inc', stat_time_day: '2026-12-07 00:00:00', campaign_name: 'TikTok Inc' },
                metrics: { impressions: '1200', clicks: '45', spend: '350000' },
              }],
            },
          }),
        };
      }
      return { status: 200, ok: true, json: async () => ({ code: 0, message: 'OK', data: { list: [{ campaign_id: 'tt-inc' }] } }) };
    });

    const runtime = () => ({ deploymentMode: 'pilot' as const, providerExecutionMode: 'live' as const, liveProvidersAuthorized: true });
    const service1 = new TikTokAdsConnectorService(
      source, broker, fetcher, runtime, () => new Date('2026-12-08T01:00:00.000Z'), recorder, new AdsConnectorDestinationBridge(store, checkpoints),
    );
    await service1.validateAndConnect(adminCtx, { advertiserId: '7000000001', accessToken: TOKEN_V1 });

    // Run 1: cold start uses 6-day default window (2026-12-02..2026-12-08)
    const run1 = await service1.syncCampaigns(adminCtx, CONNECTION_ID, { limit: 10 });
    expect(run1.cursorWatermark).toBe('tiktok-ads:period:2026-12-07');
    expect(new URL(reportUrls[0]!).searchParams.get('start_date')).toBe('2026-12-02');

    // Independent restart: new instance scopes start_date from persisted checkpoint (2026-12-07 - 2d = 2026-12-05)
    const service2 = new TikTokAdsConnectorService(
      source, broker, fetcher, runtime, () => new Date('2026-12-09T01:00:00.000Z'), recorder, new AdsConnectorDestinationBridge(store, checkpoints),
    );
    await service2.syncCampaigns(adminCtx, CONNECTION_ID, { limit: 10, lookbackDays: 2 });
    expect(new URL(reportUrls[1]!).searchParams.get('start_date')).toBe('2026-12-05');
    expect(new URL(reportUrls[1]!).searchParams.get('end_date')).toBe('2026-12-09');

    // Concurrent lease contention -> fenced with CHECKPOINT_LEASE_CONFLICT
    const foreignLease = await checkpoints.claimLease(
      { workspaceId: adminCtx.workspaceId, connectionId: CONNECTION_ID, connectorId: TIKTOK_ADS_CONNECTOR_ID, resourceScope: '7000000001' },
      { leaseOwner: 'other-worker', ttlMs: 30_000 },
    );
    expect(foreignLease).not.toBeNull();
    await expect(service2.syncCampaigns(adminCtx, CONNECTION_ID, { limit: 10 }))
      .rejects.toMatchObject({ code: 'CHECKPOINT_LEASE_CONFLICT', status: 409 });
  });
});
