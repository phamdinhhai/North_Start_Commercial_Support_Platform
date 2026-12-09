import { randomBytes } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { AdsReportingObservation, AdsReportingStore } from '../../ports/ads-reporting';
import type { AuthContext } from '../../ports/auth';
import { InMemoryConnectorCheckpointStore } from '../../ports/connector-destination';
import type { SourceConnection } from '../../ports/source-observation';
import { AdsConnectorDestinationBridge } from './ads-connector-destination.bridge';
import { AesGcmCredentialBroker } from './aes-gcm-credential-broker';
import {
  META_SYSTEM_USER_CONNECTOR_ID,
  MetaSystemUserConnectorService,
  MetaSystemUserSyncHandler,
  normalizeMetaAdAccountId,
  resolveAllowedMetaGraphBaseUrl,
  type LiveAdsBindingRecorder,
  type MetaGraphHttpFetcher,
  type MetaSystemUserConnectorSourcePort,
} from './meta-system-user-connector.service';

const CONNECTION_ID = '77777777-7777-4777-8777-777777777777';
const TOKEN_V1 = 'EAA_meta_sys_user_v1_0123456789';
const TOKEN_V2 = 'EAA_meta_sys_user_v2_9876543210';
const SYNTHETIC_URL = 'http://127.0.0.1:49155';
const adminCtx: AuthContext = { workspaceId: 'ws-meta', userId: 'u-admin', role: 'admin', isDemo: false };

function makeHarness(mode: 'disabled' | 'synthetic' | 'live' = 'synthetic', withRecorder = true) {
  let conn: SourceConnection | null = null;
  const source: MetaSystemUserConnectorSourcePort = {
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
    if (url.includes('/insights')) {
      return {
        status: 200,
        ok: true,
        json: async () => ({
          data: [
            { campaign_id: 'cmp-1', impressions: '100', clicks: '5', spend: '12.5' },
            { campaign_id: 'cmp-2', impressions: '200', clicks: '9', spend: '22.0' },
          ],
        }),
      };
    }
    return {
      status: 200,
      ok: true,
      json: async () => ({ id: 'act_1000001', name: 'North Start Ads', currency: 'VND' }),
    };
  });

  const recorder: LiveAdsBindingRecorder | null = withRecorder
    ? {
        bindReportingAccount: vi.fn(async () => ({ status: 'active' })),
        revokeBinding: vi.fn(async () => ({ status: 'revoked' })),
      }
    : null;

  const broker = new AesGcmCredentialBroker(randomBytes(32), () => new Date('2026-12-07T10:00:00.000Z'));
  const service = new MetaSystemUserConnectorService(
    source,
    broker,
    fetcher,
    () => ({
      deploymentMode: mode === 'live' ? 'pilot' : 'test',
      providerExecutionMode: mode,
      liveProvidersAuthorized: mode === 'live',
    }),
    () => new Date('2026-12-07T10:00:00.000Z'),
    recorder,
  );
  const handler = new MetaSystemUserSyncHandler(service, broker);
  return { service, handler, source, broker, fetcher, recorder };
}

describe('MetaSystemUserConnectorService', () => {
  it('normalizes adAccountId and enforces strict Meta Graph SSRF allowlist', () => {
    expect(normalizeMetaAdAccountId('1000001')).toBe('act_1000001');
    expect(normalizeMetaAdAccountId('act_1000001')).toBe('act_1000001');
    expect(() => normalizeMetaAdAccountId('act_abc')).toThrowError();

    expect(resolveAllowedMetaGraphBaseUrl('live')).toBe('https://graph.facebook.com');
    expect(resolveAllowedMetaGraphBaseUrl('synthetic', SYNTHETIC_URL)).toBe(SYNTHETIC_URL);
    for (const bad of ['https://evil.invalid', 'http://127.0.0.1:49155', 'https://graph.facebook.com/v22.0']) {
      expect(() => resolveAllowedMetaGraphBaseUrl('live', bad)).toThrowError();
    }
    expect(() => resolveAllowedMetaGraphBaseUrl('synthetic', 'https://graph.facebook.com')).toThrowError();
  });

  it('connects, records live_ads_provider_binding, syncs insights preserving MM-1 UNKNOWN, rotates, and revokes', async () => {
    const { service, handler, source, recorder, fetcher } = makeHarness('live', true);
    const connected = await service.validateAndConnect(adminCtx, {
      adAccountId: '1000001',
      systemUserToken: TOKEN_V1,
      businessId: 'biz-99',
    });
    expect(fetcher).toHaveBeenCalledWith(
      'https://graph.facebook.com/v22.0/act_1000001?fields=id%2Cname%2Ccurrency',
      expect.objectContaining({ method: 'GET' }),
    );
    expect(connected).toMatchObject({
      connectionId: CONNECTION_ID,
      provider: 'meta-ads',
      connectorId: META_SYSTEM_USER_CONNECTOR_ID,
      authStrategy: 'system-user-token',
      adAccountId: 'act_1000001',
      accountName: 'North Start Ads',
      currency: 'VND',
      credentialVersion: 1,
      status: 'active',
      executionMode: 'live',
      liveBindingRecorded: true,
    });
    expect(JSON.stringify(connected)).not.toContain(TOKEN_V1);
    expect(recorder!.bindReportingAccount).toHaveBeenCalledWith(adminCtx, {
      connectionId: CONNECTION_ID,
      provider: 'meta-ads',
      connectorId: META_SYSTEM_USER_CONNECTOR_ID,
      accountScope: 'act_1000001',
      credentialVersion: 1,
      executionMode: 'live',
    });

    const synced = await service.syncInsights(adminCtx, CONNECTION_ID, { limit: 10 });
    expect(synced).toMatchObject({
      insightsCount: 2,
      attributionState: 'UNKNOWN',
      adMutationsAttempted: 0,
      completeness: 'UNKNOWN',
    });

    const conn = await source.connection(adminCtx, CONNECTION_ID);
    expect(await handler.canHandle(adminCtx, conn)).toBe(true);
    const outcome = await handler.execute(adminCtx, conn);
    expect(outcome).toMatchObject({
      connectorId: META_SYSTEM_USER_CONNECTOR_ID,
      state: 'COMPLETED',
      recordsAcquired: 2,
      completeness: 'UNKNOWN',
      credentialVersion: 1,
    });

    const rotated = await service.rotateToken(adminCtx, CONNECTION_ID, {
      systemUserToken: TOKEN_V2,
      expectedVersion: 1,
    });
    expect(rotated.credentialVersion).toBe(2);
    expect(recorder!.bindReportingAccount).toHaveBeenLastCalledWith(
      adminCtx,
      expect.objectContaining({ credentialVersion: 2 }),
    );

    const revoked = await service.revoke(adminCtx, CONNECTION_ID);
    expect(revoked.status).toBe('revoked');
    expect(recorder!.revokeBinding).toHaveBeenCalledWith(adminCtx, CONNECTION_ID);
  });

  it('rejects adAccountId mismatch from provider probe and Graph auth errors', async () => {
    const { service, fetcher } = makeHarness('synthetic', false);
    fetcher.mockResolvedValueOnce({
      status: 200,
      ok: true,
      json: async () => ({ id: 'act_9999999', name: 'Wrong', currency: 'USD' }),
    });
    await expect(
      service.validateAndConnect(adminCtx, { adAccountId: 'act_1000001', systemUserToken: TOKEN_V1, baseUrl: SYNTHETIC_URL }),
    ).rejects.toMatchObject({ code: 'PROVIDER_RESPONSE_INVALID', status: 502 });

    fetcher.mockResolvedValueOnce({
      status: 200,
      ok: true,
      json: async () => ({ error: { code: 190, message: 'Invalid OAuth access token' } }),
    });
    await expect(
      service.validateAndConnect(adminCtx, { adAccountId: 'act_1000001', systemUserToken: TOKEN_V1, baseUrl: SYNTHETIC_URL }),
    ).rejects.toMatchObject({ code: 'TOKEN_VALIDATION_FAILED', status: 401 });
  });

  it('persists protocol-faithful /insights reporting rows and classifies discovery-only fallback truthfully', async () => {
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
                campaign_id: 'cmp-201',
                campaign_name: 'SysUser Q4',
                date_start: '2026-12-07',
                date_stop: '2026-12-07',
                account_currency: 'VND',
                impressions: '900',
                clicks: '33',
                spend: '120000',
                reach: '800',
              },
            ],
          }),
        };
      }
      if (url.includes('/campaigns')) {
        return { status: 200, ok: true, json: async () => ({ data: [{ id: 'cmp-201', name: 'SysUser Q4', status: 'ACTIVE' }] }) };
      }
      return { status: 200, ok: true, json: async () => ({ id: 'act_1000001', name: 'North Start Ads', currency: 'VND' }) };
    });

    const service = new MetaSystemUserConnectorService(
      source, broker, fetcher,
      () => ({ deploymentMode: 'pilot', providerExecutionMode: 'live', liveProvidersAuthorized: true }),
      () => new Date('2026-12-08T01:00:00.000Z'),
      recorder,
      bridge,
    );
    await service.validateAndConnect(adminCtx, { adAccountId: '1000001', systemUserToken: TOKEN_V1 });
    const synced = await service.syncInsights(adminCtx, CONNECTION_ID, { limit: 10 });
    expect(synced.persistence.recordsPersisted).toBe(1);
    expect(synced.syncOutcome).toBe('persisted_new_records');
    expect(synced.persistence.mode).toBe('reporting_observations');
    expect(observations).toHaveLength(1);

    fetcher.mockImplementation(async (url) => {
      if (url.includes('/insights')) return { status: 200, ok: true, json: async () => ({ data: [] }) };
      return { status: 200, ok: true, json: async () => ({ data: [{ id: 'cmp-201', name: 'SysUser Q4', status: 'ACTIVE' }] }) };
    });
    const preview = await service.syncInsights(adminCtx, CONNECTION_ID, { limit: 10 });
    expect(preview.persistence.recordsPersisted).toBe(0);
    expect(preview.persistence.mode).toBe('campaign_discovery_preview');
    expect(preview.syncOutcome).toBe('acquisition_preview');
  });
});
