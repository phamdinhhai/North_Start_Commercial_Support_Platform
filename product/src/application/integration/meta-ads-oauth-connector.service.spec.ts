import { randomBytes } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { AdsReportingObservation, AdsReportingStore } from '../../ports/ads-reporting';
import type { AuthContext } from '../../ports/auth';
import { InMemoryConnectorCheckpointStore } from '../../ports/connector-destination';
import type { SourceConnection } from '../../ports/source-observation';
import { AdsConnectorDestinationBridge } from './ads-connector-destination.bridge';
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
      'https://graph.facebook.com/v22.0/act_2000001/campaigns?fields=id%2Cname%2Cstatus&limit=1',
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

  it('persists protocol-faithful /insights reporting rows and falls back truthfully to campaign_discovery_preview when insights are empty', async () => {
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
    const checkpoints = new InMemoryConnectorCheckpointStore();
    const bridge = new AdsConnectorDestinationBridge(store, checkpoints);
    const { source, broker, recorder } = makeHarness('live', true);
    const fetcher = vi.fn<MetaGraphHttpFetcher>(async (url) => {
      if (url.includes('/insights')) {
        expect(url).toContain('level=campaign');
        expect(url).toContain('time_increment=1');
        expect(url).toContain('account_currency');
        expect(url).toContain('actions');
        expect(url).toContain('action_values');
        return {
          status: 200,
          ok: true,
          json: async () => ({
            data: [
              {
                campaign_id: 'cmp-101',
                campaign_name: 'Meta Q4 Launch',
                date_start: '2026-12-07',
                date_stop: '2026-12-07',
                account_currency: 'VND',
                impressions: '4200',
                clicks: '135',
                spend: '850000',
                reach: '3900',
                cpc: '6296.30',
                cpm: '202380.95',
                ctr: '3.21',
              },
            ],
          }),
        };
      }
      return { status: 200, ok: true, json: async () => ({ data: [{ id: 'cmp-101', name: 'Meta Q4 Launch', status: 'ACTIVE' }] }) };
    });

    const service = new MetaAdsOAuthConnectorService(
      source, broker, fetcher,
      () => ({ deploymentMode: 'pilot', providerExecutionMode: 'live', liveProvidersAuthorized: true }),
      () => new Date('2026-12-08T01:00:00.000Z'),
      recorder,
      bridge,
    );
    await service.validateAndConnect(adminCtx, { adAccountId: '2000001', accessToken: TOKEN_V1 });
    const synced = await service.syncCampaigns(adminCtx, CONNECTION_ID, { limit: 10 });
    expect(synced.persistence.recordsPersisted).toBe(1);
    expect(synced.syncOutcome).toBe('persisted_new_records');
    expect(synced.persistence.mode).toBe('reporting_observations');
    expect(synced.cursorWatermark).toBe('meta-ads:period:2026-12-07');
    expect(observations).toHaveLength(1);

    // When /insights returns empty, falls back to /campaigns discovery preview without fabricating metrics
    fetcher.mockImplementation(async (url) => {
      if (url.includes('/insights')) return { status: 200, ok: true, json: async () => ({ data: [] }) };
      return { status: 200, ok: true, json: async () => ({ data: [{ id: 'cmp-101', name: 'Meta Q4 Launch', status: 'ACTIVE' }] }) };
    });
    const preview = await service.syncCampaigns(adminCtx, CONNECTION_ID, { limit: 10 });
    expect(preview.persistence.recordsPersisted).toBe(0);
    expect(preview.persistence.mode).toBe('campaign_discovery_preview');
    expect(preview.syncOutcome).toBe('acquisition_preview');
  });

  it('uses persisted reporting_window checkpoint for incremental time_range across independent restart and fences concurrent checkpoint leases (§8)', async () => {
    const store: AdsReportingStore = {
      record: vi.fn(async (input) => ({ ...input, id: 'obs-inc', observedAt: '2026-12-08T01:00:00.000Z' })),
      recordDelivery: vi.fn(async () => ({ duplicate: false })),
      revise: vi.fn(async () => ({ revision: 1, conflict: false })),
      list: vi.fn(async () => []),
    };
    const checkpoints = new InMemoryConnectorCheckpointStore();
    const { source, broker, recorder } = makeHarness('live', true);
    const insightUrls: string[] = [];
    const fetcher = vi.fn<MetaGraphHttpFetcher>(async (url) => {
      if (url.includes('/insights')) {
        insightUrls.push(url);
        return {
          status: 200,
          ok: true,
          json: async () => ({
            data: [{
              campaign_id: 'cmp-inc', campaign_name: 'Meta Incremental',
              date_start: '2026-12-07', date_stop: '2026-12-07',
              account_currency: 'USD', impressions: '900', clicks: '22', spend: '15.00',
            }],
          }),
        };
      }
      return { status: 200, ok: true, json: async () => ({ data: [{ id: 'cmp-inc', name: 'Meta Incremental', status: 'ACTIVE' }] }) };
    });

    const runtime = () => ({ deploymentMode: 'pilot' as const, providerExecutionMode: 'live' as const, liveProvidersAuthorized: true });
    const service1 = new MetaAdsOAuthConnectorService(
      source, broker, fetcher, runtime, () => new Date('2026-12-08T01:00:00.000Z'), recorder, new AdsConnectorDestinationBridge(store, checkpoints),
    );
    await service1.validateAndConnect(adminCtx, { adAccountId: '2000001', accessToken: TOKEN_V1 });

    // Run 1: cold start (no time_range yet), commits durable checkpoint 2026-12-07
    const run1 = await service1.syncCampaigns(adminCtx, CONNECTION_ID, { limit: 10 });
    expect(run1.cursorWatermark).toBe('meta-ads:period:2026-12-07');
    expect(new URL(insightUrls[0]!).searchParams.get('time_range')).toBeNull();

    // Independent restart: brand-new bridge + connector reading same checkpoint store sends time_range with lookback window
    const service2 = new MetaAdsOAuthConnectorService(
      source, broker, fetcher, runtime, () => new Date('2026-12-09T01:00:00.000Z'), recorder, new AdsConnectorDestinationBridge(store, checkpoints),
    );
    await service2.syncCampaigns(adminCtx, CONNECTION_ID, { limit: 10, lookbackDays: 2 });
    expect(new URL(insightUrls[1]!).searchParams.get('time_range')).toBe(
      JSON.stringify({ since: '2026-12-05', until: '2026-12-09' }),
    );

    // Lease contention: active foreign lease blocks concurrent sync with CHECKPOINT_LEASE_CONFLICT
    const foreignLease = await checkpoints.claimLease(
      { workspaceId: adminCtx.workspaceId, connectionId: CONNECTION_ID, connectorId: META_ADS_OAUTH_CONNECTOR_ID, resourceScope: 'act_2000001' },
      { leaseOwner: 'other-worker', ttlMs: 30_000 },
    );
    expect(foreignLease).not.toBeNull();
    await expect(service2.syncCampaigns(adminCtx, CONNECTION_ID, { limit: 10 }))
      .rejects.toMatchObject({ code: 'CHECKPOINT_LEASE_CONFLICT', status: 409 });
    await checkpoints.releaseLease(
      { workspaceId: adminCtx.workspaceId, connectionId: CONNECTION_ID, connectorId: META_ADS_OAUTH_CONNECTOR_ID, resourceScope: 'act_2000001' },
      foreignLease!.leaseToken,
    );
  });
});
