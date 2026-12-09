import { randomBytes } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { AdsReportingObservation, AdsReportingStore } from '../../ports/ads-reporting';
import type { AuthContext } from '../../ports/auth';
import { InMemoryConnectorCheckpointStore } from '../../ports/connector-destination';
import type { SourceConnection } from '../../ports/source-observation';
import { AdsConnectorDestinationBridge } from './ads-connector-destination.bridge';
import { AesGcmCredentialBroker } from './aes-gcm-credential-broker';
import {
  GOOGLE_ADS_OAUTH_CONNECTOR_ID,
  GoogleAdsOAuthConnectorService,
  GoogleAdsOAuthSyncHandler,
  normalizeGoogleAdsCustomerId,
  resolveAllowedGoogleAdsBaseUrl,
  type GoogleAdsConnectorSourcePort,
  type GoogleAdsHttpFetcher,
  type GoogleAdsLiveBindingRecorder,
} from './google-ads-oauth-connector.service';

const CONNECTION_ID = '99999999-9999-4999-8999-999999999921';
const DEV_TOKEN = 'gads_dev_token_0123456789';
const ACCESS_V1 = 'ya29_gads_oauth_v1_0123456789';
const ACCESS_V2 = 'ya29_gads_oauth_v2_9876543210';
const SYNTHETIC_URL = 'http://127.0.0.1:49183';
const adminCtx: AuthContext = { workspaceId: 'ws-gads-oauth', userId: 'u-admin', role: 'admin', isDemo: false };

function makeHarness(mode: 'disabled' | 'synthetic' | 'live' = 'synthetic', withRecorder = true) {
  let conn: SourceConnection | null = null;
  const source: GoogleAdsConnectorSourcePort = {
    createConnection: vi.fn(async (ctx, input) => {
      conn = {
        id: CONNECTION_ID, workspaceId: ctx.workspaceId, provider: input.provider, route: input.route,
        pageId: input.pageId, status: 'active',
        health: input.route === 'google-ads-live' ? 'LIVE_READ_ONLY' : 'SYNTHETIC_ONLY',
      };
      return conn;
    }),
    connection: vi.fn(async () => { if (!conn) throw new Error('missing'); return conn; }),
    revokeConnection: vi.fn(async () => { if (!conn) throw new Error('missing'); conn = { ...conn, status: 'revoked' }; return conn; }),
  };

  const fetcher = vi.fn<GoogleAdsHttpFetcher>(async (_url, init) => {
    expect(init.method).toBe('POST');
    expect(init.redirect).toBe('error');
    const parsed = JSON.parse(init.body) as { query: string };
    if (parsed.query.endsWith('LIMIT 1')) {
      return { status: 200, ok: true, json: async () => ({ results: [{ campaign: { id: 'c-1', name: 'Search', status: 'ENABLED' } }] }) };
    }
    return {
      status: 200,
      ok: true,
      json: async () => ({
        results: [
          { campaign: { id: 'c-1', name: 'Search' } },
          { campaign: { id: 'c-2', name: 'Display' } },
        ],
      }),
    };
  });

  const recorder: GoogleAdsLiveBindingRecorder | null = withRecorder
    ? { bindReportingAccount: vi.fn(async () => ({ status: 'active' })), revokeBinding: vi.fn(async () => ({ status: 'revoked' })) }
    : null;

  const broker = new AesGcmCredentialBroker(randomBytes(32), () => new Date('2026-12-08T02:00:00.000Z'));
  const service = new GoogleAdsOAuthConnectorService(
    source, broker, fetcher,
    () => ({ deploymentMode: mode === 'live' ? 'pilot' : 'test', providerExecutionMode: mode, liveProvidersAuthorized: mode === 'live' }),
    () => new Date('2026-12-08T02:00:00.000Z'),
    recorder,
  );
  const handler = new GoogleAdsOAuthSyncHandler(service, broker);
  return { service, handler, source, broker, fetcher, recorder };
}

describe('GoogleAdsOAuthConnectorService', () => {
  it('normalizes 10-digit customerId and enforces strict Google Ads SSRF allowlist', () => {
    expect(normalizeGoogleAdsCustomerId('123-456-7890')).toBe('1234567890');
    expect(normalizeGoogleAdsCustomerId('1234567890')).toBe('1234567890');
    expect(() => normalizeGoogleAdsCustomerId('12345')).toThrowError();

    expect(resolveAllowedGoogleAdsBaseUrl('live')).toBe('https://googleads.googleapis.com');
    expect(resolveAllowedGoogleAdsBaseUrl('synthetic', SYNTHETIC_URL)).toBe(SYNTHETIC_URL);
    expect(() => resolveAllowedGoogleAdsBaseUrl('live', 'https://evil.invalid')).toThrowError();
    expect(() => resolveAllowedGoogleAdsBaseUrl('synthetic', 'https://googleads.googleapis.com')).toThrowError();
  });

  it('connects in live mode, registers PgLiveAdsAuthority, syncs campaigns with MM-1 UNKNOWN, rotates, and revokes', async () => {
    const { service, handler, source, recorder, fetcher } = makeHarness('live', true);
    const connected = await service.validateAndConnect(adminCtx, {
      customerId: '123-456-7890',
      loginCustomerId: '987-654-3210',
      developerToken: DEV_TOKEN,
      accessToken: ACCESS_V1,
    });

    expect(fetcher).toHaveBeenCalledWith(
      'https://googleads.googleapis.com/v21/customers/1234567890/googleAds:search',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          authorization: `Bearer ${ACCESS_V1}`,
          'developer-token': DEV_TOKEN,
          'login-customer-id': '9876543210',
        }),
      }),
    );
    expect(connected).toMatchObject({
      connectionId: CONNECTION_ID, provider: 'google-ads', connectorId: GOOGLE_ADS_OAUTH_CONNECTOR_ID,
      authStrategy: 'oauth2-bundle', customerId: '1234567890', loginCustomerId: '9876543210',
      credentialVersion: 1, status: 'active', executionMode: 'live', liveBindingRecorded: true,
    });
    expect(JSON.stringify(connected)).not.toContain(ACCESS_V1);
    expect(JSON.stringify(connected)).not.toContain(DEV_TOKEN);
    expect(recorder!.bindReportingAccount).toHaveBeenCalledWith(adminCtx, {
      connectionId: CONNECTION_ID, provider: 'google-ads', connectorId: GOOGLE_ADS_OAUTH_CONNECTOR_ID,
      accountScope: '1234567890', credentialVersion: 1, executionMode: 'live',
    });

    const synced = await service.syncCampaigns(adminCtx, CONNECTION_ID, { limit: 10 });
    expect(synced).toMatchObject({
      campaignsCount: 2, attributionState: 'UNKNOWN', adMutationsAttempted: 0, completeness: 'UNKNOWN',
    });

    const conn = await source.connection(adminCtx, CONNECTION_ID);
    expect(await handler.canHandle(adminCtx, conn)).toBe(true);
    expect(await handler.execute(adminCtx, conn)).toMatchObject({
      connectorId: GOOGLE_ADS_OAUTH_CONNECTOR_ID, state: 'COMPLETED', recordsAcquired: 2, completeness: 'UNKNOWN', credentialVersion: 1,
    });

    const rotated = await service.rotateToken(adminCtx, CONNECTION_ID, { accessToken: ACCESS_V2, expectedVersion: 1 });
    expect(rotated.credentialVersion).toBe(2);

    const revoked = await service.revoke(adminCtx, CONNECTION_ID);
    expect(revoked.status).toBe('revoked');
    expect(recorder!.revokeBinding).toHaveBeenCalledWith(adminCtx, CONNECTION_ID);
  });

  it('uses google-ads-synthetic in synthetic mode without registering live binding and rejects 401', async () => {
    const { service, source, recorder, fetcher } = makeHarness('synthetic', true);
    const connected = await service.validateAndConnect(adminCtx, {
      customerId: '1234567890', developerToken: DEV_TOKEN, accessToken: ACCESS_V1, baseUrl: SYNTHETIC_URL,
    });
    expect(connected.liveBindingRecorded).toBe(false);
    expect(recorder!.bindReportingAccount).not.toHaveBeenCalled();
    expect((await source.connection(adminCtx, CONNECTION_ID)).route).toBe('google-ads-synthetic');

    fetcher.mockResolvedValueOnce({ status: 401, ok: false, json: async () => ({ error: { status: 'UNAUTHENTICATED' } }) });
    await expect(service.rotateToken(adminCtx, CONNECTION_ID, { accessToken: ACCESS_V2 }))
      .rejects.toMatchObject({ code: 'TOKEN_VALIDATION_FAILED', status: 401 });
  });

  it('selects segments.date + customer.currency_code + metrics.conversions in reporting GAQL, persists reporting rows, and classifies discovery-only rows truthfully', async () => {
    const observations: AdsReportingObservation[] = [];
    const store: AdsReportingStore = {
      record: vi.fn(async (input) => {
        const created: AdsReportingObservation = { ...input, id: `obs-${observations.length + 1}`, observedAt: '2026-12-08T02:00:00.000Z' };
        observations.push(created);
        return created;
      }),
      recordDelivery: vi.fn(async () => ({ duplicate: false })),
      revise: vi.fn(async () => ({ revision: 1, conflict: false })),
      list: vi.fn(async () => []),
    };
    const bridge = new AdsConnectorDestinationBridge(store, new InMemoryConnectorCheckpointStore());
    const { source, broker, recorder } = makeHarness('live', true);
    const queries: string[] = [];
    const fetcher = vi.fn<GoogleAdsHttpFetcher>(async (_url, init) => {
      const parsed = JSON.parse(init.body) as { query: string };
      queries.push(parsed.query);
      if (parsed.query.endsWith('LIMIT 1')) {
        return { status: 200, ok: true, json: async () => ({ results: [{ campaign: { id: 'c-1', name: 'Search', status: 'ENABLED' } }] }) };
      }
      return {
        status: 200,
        ok: true,
        json: async () => ({
          results: [
            {
              campaign: { id: 'c-1', name: 'Search Brand', status: 'ENABLED' },
              segments: { date: '2026-12-07' },
              customer: { currencyCode: 'USD', timeZone: 'America/Los_Angeles' },
              metrics: { impressions: '500', clicks: '25', costMicros: '1850000', conversions: '4' },
            },
          ],
        }),
      };
    });

    const service = new GoogleAdsOAuthConnectorService(
      source, broker, fetcher,
      () => ({ deploymentMode: 'pilot', providerExecutionMode: 'live', liveProvidersAuthorized: true }),
      () => new Date('2026-12-08T02:00:00.000Z'),
      recorder,
      bridge,
    );
    await service.validateAndConnect(adminCtx, { customerId: '1234567890', developerToken: DEV_TOKEN, accessToken: ACCESS_V1 });
    const synced = await service.syncCampaigns(adminCtx, CONNECTION_ID, { limit: 10 });
    expect(queries[1]).toContain('segments.date');
    expect(queries[1]).toContain('customer.currency_code');
    expect(queries[1]).toContain('customer.time_zone');
    expect(queries[1]).toContain('metrics.conversions');
    expect(queries[1]).toContain('metrics.conversions_value');
    expect(queries[1]).toContain('PARAMETERS omit_unselected_resource_names=true');
    expect(synced.persistence.recordsPersisted).toBe(1);
    expect(synced.syncOutcome).toBe('persisted_new_records');
    expect(synced.persistence.mode).toBe('reporting_observations');
    expect(observations).toHaveLength(1);

    // Discovery-only rows (missing segments.date / currency) -> campaign_discovery_preview with 0 persisted
    fetcher.mockResolvedValueOnce({
      status: 200,
      ok: true,
      json: async () => ({ results: [{ campaign: { id: 'c-2', name: 'Draft Only', status: 'PAUSED' } }] }),
    });
    const preview = await service.syncCampaigns(adminCtx, CONNECTION_ID, { limit: 10 });
    expect(preview.persistence.recordsPersisted).toBe(0);
    expect(preview.persistence.mode).toBe('campaign_discovery_preview');
    expect(preview.syncOutcome).toBe('acquisition_preview');
  });

  it('scopes GAQL segments.date BETWEEN finite window on incremental restart and fences concurrent checkpoint leases (§8)', async () => {
    const store: AdsReportingStore = {
      record: vi.fn(async (input) => ({ ...input, id: 'obs-g-inc', observedAt: '2026-12-08T02:00:00.000Z' })),
      recordDelivery: vi.fn(async () => ({ duplicate: false })),
      revise: vi.fn(async () => ({ revision: 1, conflict: false })),
      list: vi.fn(async () => []),
    };
    const checkpoints = new InMemoryConnectorCheckpointStore();
    const { source, broker, recorder } = makeHarness('live', true);
    const queries: string[] = [];
    const fetcher = vi.fn<GoogleAdsHttpFetcher>(async (_url, init) => {
      const parsed = JSON.parse(init.body) as { query: string };
      queries.push(parsed.query);
      if (parsed.query.endsWith('LIMIT 1')) {
        return { status: 200, ok: true, json: async () => ({ results: [{ campaign: { id: 'c-1', name: 'Search', status: 'ENABLED' } }] }) };
      }
      return {
        status: 200,
        ok: true,
        json: async () => ({
          results: [{
            campaign: { id: 'c-1', name: 'Search Brand', status: 'ENABLED' },
            segments: { date: '2026-12-07' },
            customer: { currencyCode: 'USD', timeZone: 'UTC' },
            metrics: { impressions: '500', clicks: '25', costMicros: '1850000', conversions: '4' },
          }],
        }),
      };
    });

    const runtime = () => ({ deploymentMode: 'pilot' as const, providerExecutionMode: 'live' as const, liveProvidersAuthorized: true });
    const service1 = new GoogleAdsOAuthConnectorService(
      source, broker, fetcher, runtime, () => new Date('2026-12-08T02:00:00.000Z'), recorder, new AdsConnectorDestinationBridge(store, checkpoints),
    );
    await service1.validateAndConnect(adminCtx, { customerId: '1234567890', developerToken: DEV_TOKEN, accessToken: ACCESS_V1 });

    // Run 1: cold start GAQL without WHERE segments.date BETWEEN
    const run1 = await service1.syncCampaigns(adminCtx, CONNECTION_ID, { limit: 10 });
    expect(run1.cursorWatermark).toBe('google-ads:period:2026-12-07');
    expect(queries[1]).not.toContain('WHERE segments.date');

    // Independent restart: new connector + bridge instance reads persisted checkpoint -> finite GAQL BETWEEN + PARAMETERS
    const service2 = new GoogleAdsOAuthConnectorService(
      source, broker, fetcher, runtime, () => new Date('2026-12-09T02:00:00.000Z'), recorder, new AdsConnectorDestinationBridge(store, checkpoints),
    );
    await service2.syncCampaigns(adminCtx, CONNECTION_ID, { limit: 10, lookbackDays: 2 });
    expect(queries[2]).toContain("WHERE segments.date BETWEEN '2026-12-05' AND '2026-12-09'");
    expect(queries[2]).toContain('PARAMETERS omit_unselected_resource_names=true');

    // Concurrent lease contention -> fenced with CHECKPOINT_LEASE_CONFLICT
    const foreignLease = await checkpoints.claimLease(
      { workspaceId: adminCtx.workspaceId, connectionId: CONNECTION_ID, connectorId: GOOGLE_ADS_OAUTH_CONNECTOR_ID, resourceScope: '1234567890' },
      { leaseOwner: 'other-worker', ttlMs: 30_000 },
    );
    expect(foreignLease).not.toBeNull();
    await expect(service2.syncCampaigns(adminCtx, CONNECTION_ID, { limit: 10 }))
      .rejects.toMatchObject({ code: 'CHECKPOINT_LEASE_CONFLICT', status: 409 });
  });
});
