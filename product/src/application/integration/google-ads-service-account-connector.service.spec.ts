import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { AdsReportingObservation, AdsReportingStore } from '../../ports/ads-reporting';
import type { AuthContext } from '../../ports/auth';
import { InMemoryConnectorCheckpointStore } from '../../ports/connector-destination';
import type { SourceConnection } from '../../ports/source-observation';
import { AdsConnectorDestinationBridge } from './ads-connector-destination.bridge';
import { AesGcmCredentialBroker } from './aes-gcm-credential-broker';
import type { GoogleAdsConnectorSourcePort, GoogleAdsHttpFetcher, GoogleAdsLiveBindingRecorder } from './google-ads-oauth-connector.service';
import {
  GOOGLE_ADS_SA_CONNECTOR_ID,
  GoogleAdsServiceAccountConnectorService,
  GoogleAdsServiceAccountSyncHandler,
  resolveAllowedGoogleAdsSaBaseUrl,
  validateServiceAccountPem,
} from './google-ads-service-account-connector.service';

const CONNECTION_ID = '99999999-9999-4999-8999-999999999941';
const SYNTHETIC_URL = 'http://127.0.0.1:49185';
const DEV_TOKEN = 'gads_sa_dev_token_0123456789';
const EXCHANGED_ACCESS_TOKEN = 'ya29.c.exchanged_sa_oauth2_access_token_v1';
const adminCtx: AuthContext = { workspaceId: 'ws-gads-sa', userId: 'u-admin', role: 'admin', isDemo: false };

const { privateKey: KEY_V1 } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
});
const { privateKey: KEY_V2 } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
});

function makeHarness(
  mode: 'disabled' | 'synthetic' | 'live' = 'synthetic',
  withRecorder = true,
  destinationBridge: AdsConnectorDestinationBridge | null = null,
  defaultDevToken: string | null = DEV_TOKEN,
) {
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

  const fetcher = vi.fn<GoogleAdsHttpFetcher>(async (url, init) => {
    expect(init.method).toBe('POST');
    expect(init.redirect).toBe('error');
    if (url.endsWith('/token')) {
      return {
        status: 200,
        ok: true,
        json: async () => ({ access_token: EXCHANGED_ACCESS_TOKEN, token_type: 'Bearer', expires_in: 3600 }),
      };
    }
    return {
      status: 200,
      ok: true,
      json: async () => ({ results: [{ campaign: { id: 'c-1' } }, { campaign: { id: 'c-2' } }] }),
    };
  });

  const recorder: GoogleAdsLiveBindingRecorder | null = withRecorder
    ? { bindReportingAccount: vi.fn(async () => ({ status: 'active' })), revokeBinding: vi.fn(async () => ({ status: 'revoked' })) }
    : null;

  const broker = new AesGcmCredentialBroker(randomBytes(32), () => new Date('2026-12-08T02:00:00.000Z'));
  const service = new GoogleAdsServiceAccountConnectorService(
    source, broker, fetcher,
    () => ({ deploymentMode: mode === 'live' ? 'pilot' : 'test', providerExecutionMode: mode, liveProvidersAuthorized: mode === 'live' }),
    () => new Date('2026-12-08T02:00:00.000Z'),
    recorder,
    destinationBridge,
    () => defaultDevToken ?? undefined,
  );
  const handler = new GoogleAdsServiceAccountSyncHandler(service, broker);
  return { service, handler, source, broker, fetcher, recorder };
}

describe('GoogleAdsServiceAccountConnectorService (§13 / W8-E)', () => {
  it('validates PEM cryptographically, rejects raw JSON service account keys without echoing secrets, and enforces SSRF allowlist', () => {
    expect(validateServiceAccountPem(KEY_V1)).toContain('-----BEGIN PRIVATE KEY-----');

    const rawJsonKey = JSON.stringify({
      type: 'service_account',
      client_email: 'ads@proj.iam.gserviceaccount.com',
      private_key: 'SUPER_SECRET_RAW_JSON_KEY',
    });
    expect(() => validateServiceAccountPem(rawJsonKey)).toThrowError(/Raw JSON service account key/);

    const badSecret = 'not-a-pem-SUPER_SECRET_MATERIAL';
    try {
      validateServiceAccountPem(badSecret);
      expect.unreachable('should have rejected invalid PEM');
    } catch (error) {
      expect((error as Error).message).not.toContain('SUPER_SECRET_MATERIAL');
    }

    const fakePem = '-----BEGIN PRIVATE KEY-----\nQUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVo=\n-----END PRIVATE KEY-----';
    expect(() => validateServiceAccountPem(fakePem)).toThrowError(/cryptographic validation/);

    expect(resolveAllowedGoogleAdsSaBaseUrl('live')).toBe('https://googleads.googleapis.com');
    expect(resolveAllowedGoogleAdsSaBaseUrl('synthetic', SYNTHETIC_URL)).toBe(SYNTHETIC_URL);
    expect(() => resolveAllowedGoogleAdsSaBaseUrl('live', 'https://evil.invalid')).toThrowError();
    expect(() => resolveAllowedGoogleAdsSaBaseUrl('synthetic', 'https://googleads.googleapis.com')).toThrowError();
  });

  it('connects, syncs, and rotates without developerToken (post-Sept 9, 2026 sunset) while rejecting malformed optional developerToken', async () => {
    const { service, fetcher } = makeHarness('live', true, null, null);
    const connected = await service.validateAndConnect(adminCtx, {
      customerId: '1234567890',
      clientEmail: 'ads-reader@northstart-prod.iam.gserviceaccount.com',
      projectId: 'northstart-prod',
      privateKeyPem: KEY_V1,
    });
    expect(connected.status).toBe('active');
    expect(connected.credentialVersion).toBe(1);

    const synced = await service.syncCampaigns(adminCtx, CONNECTION_ID, { limit: 5 });
    expect(synced.campaignsCount).toBe(2);
    const [, adsInit] = fetcher.mock.calls[1]!;
    expect(adsInit.headers['developer-token']).toBeUndefined();
    expect(adsInit.headers['x-goog-user-project']).toBe('northstart-prod');

    const rotated = await service.rotateCredential(adminCtx, CONNECTION_ID, { privateKeyPem: KEY_V2, expectedVersion: 1 });
    expect(rotated.credentialVersion).toBe(2);

    await expect(
      service.validateAndConnect(adminCtx, {
        customerId: '1234567890',
        clientEmail: 'ads-reader@northstart-prod.iam.gserviceaccount.com',
        projectId: 'northstart-prod',
        privateKeyPem: KEY_V1,
        developerToken: '{"type":"service_account"}',
      }),
    ).rejects.toMatchObject({ code: 'INPUT_INVALID', status: 400 });
  });

  it('connects in live mode, exchanges RS256 JWT assertion for OAuth2 access token, sends developer-token header, rotates, and revokes', async () => {
    const { service, handler, source, recorder, fetcher } = makeHarness('live', true);
    const connected = await service.validateAndConnect(adminCtx, {
      customerId: '1234567890',
      clientEmail: 'ads-reader@northstart-prod.iam.gserviceaccount.com',
      projectId: 'northstart-prod',
      privateKeyPem: KEY_V1,
      developerToken: DEV_TOKEN,
    });

    expect(connected).toMatchObject({
      connectionId: CONNECTION_ID, provider: 'google-ads', connectorId: GOOGLE_ADS_SA_CONNECTOR_ID,
      authStrategy: 'service-account', customerId: '1234567890',
      clientEmail: 'ads-reader@northstart-prod.iam.gserviceaccount.com', projectId: 'northstart-prod',
      credentialVersion: 1, status: 'active', executionMode: 'live', liveBindingRecorded: true,
    });
    expect(JSON.stringify(connected)).not.toContain('PRIVATE KEY');
    expect(JSON.stringify(connected)).not.toContain(DEV_TOKEN);
    expect(recorder!.bindReportingAccount).toHaveBeenCalledWith(adminCtx, {
      connectionId: CONNECTION_ID, provider: 'google-ads', connectorId: GOOGLE_ADS_SA_CONNECTOR_ID,
      accountScope: '1234567890', credentialVersion: 1, executionMode: 'live',
    });

    const synced = await service.syncCampaigns(adminCtx, CONNECTION_ID, { limit: 10 });
    expect(synced).toMatchObject({
      campaignsCount: 2, attributionState: 'UNKNOWN', adMutationsAttempted: 0, completeness: 'UNKNOWN',
      syncOutcome: 'fetch_only',
    });

    // Call 0: OAuth2 JWT-bearer token exchange at https://oauth2.googleapis.com/token
    const [tokenUrl, tokenInit] = fetcher.mock.calls[0]!;
    expect(tokenUrl).toBe('https://oauth2.googleapis.com/token');
    expect(tokenInit.headers['content-type']).toBe('application/x-www-form-urlencoded');
    expect(tokenInit.body).toContain('grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer');
    expect(tokenInit.body).toContain('assertion=');

    // Call 1: Google Ads API search uses exchanged OAuth2 access_token + mandatory developer-token header
    const [adsUrl, adsInit] = fetcher.mock.calls[1]!;
    expect(adsUrl).toBe('https://googleads.googleapis.com/v24/customers/1234567890/googleAds:search');
    expect(adsInit.headers.authorization).toBe(`Bearer ${EXCHANGED_ACCESS_TOKEN}`);
    expect(adsInit.headers['developer-token']).toBe(DEV_TOKEN);
    expect(adsInit.headers['x-goog-user-project']).toBe('northstart-prod');

    const conn = await source.connection(adminCtx, CONNECTION_ID);
    expect(await handler.canHandle(adminCtx, conn)).toBe(true);
    expect(await handler.execute(adminCtx, conn)).toMatchObject({
      connectorId: GOOGLE_ADS_SA_CONNECTOR_ID, state: 'COMPLETED', recordsAcquired: 2,
      completeness: 'UNKNOWN', syncOutcome: 'fetch_only',
    });

    const rotated = await service.rotateCredential(adminCtx, CONNECTION_ID, { privateKeyPem: KEY_V2, expectedVersion: 1 });
    expect(rotated.credentialVersion).toBe(2);

    const revoked = await service.revoke(adminCtx, CONNECTION_ID);
    expect(revoked.status).toBe('revoked');
    expect(recorder!.revokeBinding).toHaveBeenCalledWith(adminCtx, CONNECTION_ID);
  });

  it('persists typed Google Ads reporting rows through AdsConnectorDestinationBridge and fails closed if OAuth2 token exchange fails', async () => {
    const observations: AdsReportingObservation[] = [];
    const store: AdsReportingStore = {
      record: vi.fn(async (input) => {
        const created: AdsReportingObservation = { ...input, id: 'obs-sa-1', observedAt: '2026-12-08T02:00:00.000Z' };
        observations.push(created);
        return created;
      }),
      recordDelivery: vi.fn(async () => ({ duplicate: false })),
      revise: vi.fn(async () => ({ revision: 1, conflict: false })),
      list: vi.fn(async () => []),
    };
    const checkpoints = new InMemoryConnectorCheckpointStore();
    const bridge = new AdsConnectorDestinationBridge(store, checkpoints);
    const { service, source, recorder, fetcher } = makeHarness('synthetic', true, bridge);

    fetcher.mockImplementation(async (url) => {
      if (url.endsWith('/oauth2/token')) {
        return { status: 200, ok: true, json: async () => ({ access_token: EXCHANGED_ACCESS_TOKEN }) };
      }
      return {
        status: 200,
        ok: true,
        json: async () => ({
          results: [
            {
              campaign: { id: 'cmp-9', name: 'SA Search', status: 'ENABLED' },
              segments: { date: '2026-12-07' },
              customer: { currencyCode: 'USD', timeZone: 'UTC' },
              metrics: { impressions: '300', clicks: '15', costMicros: '900000' },
            },
          ],
        }),
      };
    });

    const connected = await service.validateAndConnect(adminCtx, {
      customerId: '1234567890',
      clientEmail: 'ads-reader@northstart-dev.iam.gserviceaccount.com',
      projectId: 'northstart-dev',
      privateKeyPem: KEY_V1,
      developerToken: DEV_TOKEN,
      baseUrl: SYNTHETIC_URL,
    });
    expect(connected.liveBindingRecorded).toBe(false);
    expect(recorder!.bindReportingAccount).not.toHaveBeenCalled();
    expect((await source.connection(adminCtx, CONNECTION_ID)).route).toBe('google-ads-synthetic');

    const synced = await service.syncCampaigns(adminCtx, CONNECTION_ID);
    const searchCall = fetcher.mock.calls.find(([u]) => u.includes('googleAds:search'));
    expect(searchCall?.[1].body).toContain('segments.date');
    expect(searchCall?.[1].body).toContain('customer.currency_code');
    expect(searchCall?.[1].body).toContain('customer.time_zone');
    expect(searchCall?.[1].body).toContain('metrics.conversions');
    expect(searchCall?.[1].body).toContain('metrics.conversions_value');
    expect(searchCall?.[1].body).toContain('PARAMETERS omit_unselected_resource_names=true');
    expect(synced.syncOutcome).toBe('persisted_new_records');
    expect(synced.persistence.recordsPersisted).toBe(1);
    expect(synced.persistence.mode).toBe('reporting_observations');
    expect(synced.cursorWatermark).toBe('google-ads:period:2026-12-07');
    expect(observations).toHaveLength(1);

    // Discovery-only response -> campaign_discovery_preview without fabricating date/currency
    fetcher.mockImplementationOnce(async () => ({ status: 200, ok: true, json: async () => ({ access_token: EXCHANGED_ACCESS_TOKEN }) }))
      .mockImplementationOnce(async () => ({ status: 200, ok: true, json: async () => ({ results: [{ campaign: { id: 'cmp-10', name: 'No Metrics', status: 'PAUSED' } }] }) }));
    const preview = await service.syncCampaigns(adminCtx, CONNECTION_ID);
    expect(preview.persistence.recordsPersisted).toBe(0);
    expect(preview.persistence.mode).toBe('campaign_discovery_preview');
    expect(preview.syncOutcome).toBe('acquisition_preview');

    fetcher.mockResolvedValueOnce({ status: 401, ok: false, json: async () => ({ error: 'invalid_grant' }) });
    await expect(service.syncCampaigns(adminCtx, CONNECTION_ID)).rejects.toMatchObject({
      code: 'TOKEN_VALIDATION_FAILED',
      status: 401,
    });
  });
});
