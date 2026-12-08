import { randomBytes } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { AuthContext } from '../../ports/auth';
import type { SourceConnection } from '../../ports/source-observation';
import { AesGcmCredentialBroker } from './aes-gcm-credential-broker';
import { ExternalCrmObservationNormalizer } from './external-crm-observation-normalizer';
import {
  HubSpotPrivateAppConnectorService,
  HubSpotPrivateAppSyncHandler,
  type HubSpotConnectorSourcePort,
  type HubSpotHttpFetcher,
} from './hubspot-private-app-connector.service';
import {
  HubSpotOAuthConnectorService,
  HubSpotOAuthSyncHandler,
} from './hubspot-oauth-connector.service';
import {
  MetaAdsOAuthConnectorService,
  MetaAdsOAuthSyncHandler,
} from './meta-ads-oauth-connector.service';
import {
  GoogleAdsOAuthConnectorService,
  GoogleAdsOAuthSyncHandler,
} from './google-ads-oauth-connector.service';
import {
  TikTokAdsConnectorService,
  TikTokAdsSyncHandler,
} from './tiktok-ads-connector.service';

const adminCtx: AuthContext = { workspaceId: 'ws-w8a', userId: 'u-admin', role: 'admin', isDemo: false };
const SYNTHETIC_URL = 'http://127.0.0.1:49199';

function makeSource(provider: SourceConnection['provider'], route: SourceConnection['route'], pageId: string, id: string) {
  let conn: SourceConnection | null = null;
  const port: HubSpotConnectorSourcePort = {
    createConnection: vi.fn(async (ctx, input) => {
      conn = {
        id,
        workspaceId: ctx.workspaceId,
        provider: input.provider,
        route: input.route,
        pageId: input.pageId,
        status: 'active',
        health: 'SYNTHETIC_ONLY',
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
  return { port, getConn: () => conn! };
}

describe('W8-A (GR05-F01) ExternalCrmObservationNormalizer & Truthful Sync Counts', () => {
  it('normalizes HubSpot objects with ADR-013 invariants and quarantines archived/merged/malformed/duplicate rows', () => {
    const normalizer = new ExternalCrmObservationNormalizer();
    const res = normalizer.normalizeHubSpotBatch({
      workspaceId: 'ws-w8a',
      connectionId: '11111111-1111-4111-8111-111111111111',
      portalId: '45678901',
      connectorId: 'hubspot-private-app',
      observedAt: '2026-12-08T00:00:00.000Z',
      contacts: [
        { id: 'c1', properties: { email: 'a@example.com' } },
        { id: 'c1', properties: { email: 'a@example.com' } }, // duplicate
        { id: 'c2', properties: { hs_merged_object_ids: 'c1' } }, // merged
        { id: '' }, // malformed
      ],
      companies: [{ id: 'co1', archived: true, archivedAt: '2026-12-07T00:00:00.000Z' }],
      deals: [{ id: 'd1', properties: { dealname: 'Trial' } }],
    });

    expect(res.observations).toHaveLength(4);
    expect(res.duplicateCount).toBe(1);
    expect(res.invalidCount).toBe(1);
    expect(res.quarantinedDeletedCount).toBe(1);
    expect(res.diagnostics).toEqual([
      'DUPLICATE_OBSERVATION',
      'EXTERNAL_OBJECT_DELETED',
      'EXTERNAL_OBJECT_MERGED',
      'MALFORMED_INPUT',
    ]);
    for (const obs of res.observations) {
      expect(obs.fieldAuthority).toBe('external_observed');
      expect(obs.contactLeadEquivalent).toBe(false);
      expect(obs.canonicalMergeApplied).toBe(false);
      expect(obs.canonicalDeletionApplied).toBe(false);
    }
    const archivedCompany = res.observations.find((o) => o.externalId === 'co1');
    expect(archivedCompany?.relationState).toBe('deleted');
    expect(archivedCompany?.externalProjectionStale).toBe(true);
  });

  it('wires HubSpotPrivateAppSyncHandler and HubSpotOAuthSyncHandler through ADR-013 normalization with truthful recordsPersisted=0', async () => {
    const broker = new AesGcmCredentialBroker(randomBytes(32), () => new Date('2026-12-08T00:00:00.000Z'));
    const fetcher: HubSpotHttpFetcher = async (url) => {
      if (url.includes('limit=1')) return { status: 200, ok: true, json: async () => ({ results: [{ id: 'c1' }] }) };
      if (url.includes('/contacts')) return { status: 200, ok: true, json: async () => ({ results: [{ id: 'c1' }, { id: 'c1' }, { id: '' }] }) };
      if (url.includes('/companies')) return { status: 200, ok: true, json: async () => ({ results: [{ id: 'co1', archived: true }] }) };
      return { status: 200, ok: true, json: async () => ({ results: [{ id: 'd1' }] }) };
    };
    const runtime = () => ({ deploymentMode: 'test' as const, providerExecutionMode: 'synthetic' as const, liveProvidersAuthorized: false });

    const paSource = makeSource('hubspot', 'hubspot-synthetic', '45678901', '55555555-5555-4555-8555-555555555501');
    const paService = new HubSpotPrivateAppConnectorService(paSource.port, broker, fetcher, runtime);
    await paService.validateAndConnect(adminCtx, { portalId: '45678901', privateAppToken: 'pat-na1-secret-token-v1', baseUrl: SYNTHETIC_URL });
    const paOutcome = await new HubSpotPrivateAppSyncHandler(paService, broker).execute(adminCtx, paSource.getConn());

    expect(paOutcome.recordsAcquired).toBe(5);
    expect(paOutcome.counts).toEqual({
      pagesProcessed: 3,
      recordsAcquired: 5,
      recordsPersisted: 0,
      newlyAdmitted: 0,
      duplicates: 1,
      failedRecords: 1,
    });
    expect(paOutcome.nextAction).toContain('recordsPersisted=0/5');
    expect(paOutcome.nextAction).toContain('ADR-013');

    const oauthSource = makeSource('hubspot', 'hubspot-synthetic', '45678901', '55555555-5555-4555-8555-555555555502');
    const oauthService = new HubSpotOAuthConnectorService(oauthSource.port, broker, fetcher, runtime);
    await oauthService.validateAndConnect(adminCtx, { portalId: '45678901', accessToken: 'hs_oauth_secret_v1', baseUrl: SYNTHETIC_URL });
    const oauthOutcome = await new HubSpotOAuthSyncHandler(oauthService, broker).execute(adminCtx, oauthSource.getConn());

    expect(oauthOutcome.counts).toEqual({
      pagesProcessed: 3,
      recordsAcquired: 5,
      recordsPersisted: 0,
      newlyAdmitted: 0,
      duplicates: 1,
      failedRecords: 1,
    });
    expect(oauthOutcome.nextAction).toContain('recordsPersisted=0/5');
  });

  it('reports truthful recordsPersisted=0 and count-only nextAction for Meta, Google, and TikTok Ads handlers', async () => {
    const broker = new AesGcmCredentialBroker(randomBytes(32), () => new Date('2026-12-08T00:00:00.000Z'));
    const runtime = () => ({ deploymentMode: 'test' as const, providerExecutionMode: 'synthetic' as const, liveProvidersAuthorized: false });

    const metaSource = makeSource('meta-ads', 'meta-ads-synthetic', 'act_1001', '66666666-6666-4666-8666-666666666601');
    const metaService = new MetaAdsOAuthConnectorService(
      metaSource.port,
      broker,
      async () => ({ status: 200, ok: true, json: async () => ({ data: [{ id: 'm1' }, { id: 'm2' }] }) }),
      runtime,
    );
    await metaService.validateAndConnect(adminCtx, { adAccountId: 'act_1001', accessToken: 'EAA_meta_secret_v1', baseUrl: SYNTHETIC_URL });
    const metaOutcome = await new MetaAdsOAuthSyncHandler(metaService, broker).execute(adminCtx, metaSource.getConn());
    expect(metaOutcome.counts).toMatchObject({ recordsAcquired: 2, recordsPersisted: 0, newlyAdmitted: 0 });
    expect(metaOutcome.syncOutcome).toBe('fetch_only');
    expect(metaOutcome.nextAction).toContain('recordsPersisted=0/2');

    const gadsSource = makeSource('google-ads', 'google-ads-synthetic', '1234567890', '66666666-6666-4666-8666-666666666602');
    const gadsService = new GoogleAdsOAuthConnectorService(
      gadsSource.port,
      broker,
      async () => ({ status: 200, ok: true, json: async () => ({ results: [{ campaign: { id: 'g1' } }] }) }),
      runtime,
    );
    await gadsService.validateAndConnect(adminCtx, {
      customerId: '1234567890',
      developerToken: 'dev-token-1234',
      accessToken: 'gads_oauth_secret_v1',
      baseUrl: SYNTHETIC_URL,
    });
    const gadsOutcome = await new GoogleAdsOAuthSyncHandler(gadsService, broker).execute(adminCtx, gadsSource.getConn());
    expect(gadsOutcome.counts).toMatchObject({ recordsAcquired: 1, recordsPersisted: 0, newlyAdmitted: 0 });
    expect(gadsOutcome.syncOutcome).toBe('fetch_only');
    expect(gadsOutcome.nextAction).toContain('recordsPersisted=0/1');

    const ttSource = makeSource('tiktok-ads', 'tiktok-ads-synthetic', '70000001', '66666666-6666-4666-8666-666666666603');
    const ttService = new TikTokAdsConnectorService(
      ttSource.port,
      broker,
      async () => ({ status: 200, ok: true, json: async () => ({ code: 0, data: { list: [{ campaign_id: 't1' }, { campaign_id: 't2' }, { campaign_id: 't3' }] } }) }),
      runtime,
    );
    await ttService.validateAndConnect(adminCtx, { advertiserId: '70000001', accessToken: 'tt_oauth_secret_v1', baseUrl: SYNTHETIC_URL });
    const ttOutcome = await new TikTokAdsSyncHandler(ttService, broker).execute(adminCtx, ttSource.getConn());
    expect(ttOutcome.counts).toMatchObject({ recordsAcquired: 3, recordsPersisted: 0, newlyAdmitted: 0 });
    expect(ttOutcome.syncOutcome).toBe('fetch_only');
    expect(ttOutcome.nextAction).toContain('recordsPersisted=0/3');
  });
});
