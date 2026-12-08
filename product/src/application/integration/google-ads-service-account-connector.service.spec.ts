import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { AuthContext } from '../../ports/auth';
import type { SourceConnection } from '../../ports/source-observation';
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
  );
  const handler = new GoogleAdsServiceAccountSyncHandler(service, broker);
  return { service, handler, source, broker, fetcher, recorder };
}

describe('GoogleAdsServiceAccountConnectorService', () => {
  it('validates PEM headers without echoing secrets and enforces SSRF allowlist', () => {
    expect(validateServiceAccountPem(KEY_V1)).toContain('-----BEGIN PRIVATE KEY-----');
    const badSecret = 'not-a-pem-SUPER_SECRET_MATERIAL';
    try {
      validateServiceAccountPem(badSecret);
      expect.unreachable('should have rejected invalid PEM');
    } catch (error) {
      expect((error as Error).message).not.toContain('SUPER_SECRET_MATERIAL');
    }

    expect(resolveAllowedGoogleAdsSaBaseUrl('live')).toBe('https://googleads.googleapis.com');
    expect(resolveAllowedGoogleAdsSaBaseUrl('synthetic', SYNTHETIC_URL)).toBe(SYNTHETIC_URL);
    expect(() => resolveAllowedGoogleAdsSaBaseUrl('live', 'https://evil.invalid')).toThrowError();
    expect(() => resolveAllowedGoogleAdsSaBaseUrl('synthetic', 'https://googleads.googleapis.com')).toThrowError();
  });

  it('connects in live mode with real RSA key, seals ServiceAccountBundle, binds PgLiveAdsAuthority, syncs with RS256 JWT, rotates, and revokes', async () => {
    const { service, handler, source, recorder, fetcher } = makeHarness('live', true);
    const connected = await service.validateAndConnect(adminCtx, {
      customerId: '1234567890',
      clientEmail: 'ads-reader@northstart-prod.iam.gserviceaccount.com',
      projectId: 'northstart-prod',
      privateKeyPem: KEY_V1,
    });

    expect(connected).toMatchObject({
      connectionId: CONNECTION_ID, provider: 'google-ads', connectorId: GOOGLE_ADS_SA_CONNECTOR_ID,
      authStrategy: 'service-account', customerId: '1234567890',
      clientEmail: 'ads-reader@northstart-prod.iam.gserviceaccount.com', projectId: 'northstart-prod',
      credentialVersion: 1, status: 'active', executionMode: 'live', liveBindingRecorded: true,
    });
    expect(JSON.stringify(connected)).not.toContain('PRIVATE KEY');
    expect(recorder!.bindReportingAccount).toHaveBeenCalledWith(adminCtx, {
      connectionId: CONNECTION_ID, provider: 'google-ads', connectorId: GOOGLE_ADS_SA_CONNECTOR_ID,
      accountScope: '1234567890', credentialVersion: 1, executionMode: 'live',
    });

    const synced = await service.syncCampaigns(adminCtx, CONNECTION_ID, { limit: 10 });
    expect(synced).toMatchObject({
      campaignsCount: 2, attributionState: 'UNKNOWN', adMutationsAttempted: 0, completeness: 'UNKNOWN',
    });
    const [, init] = fetcher.mock.calls[0]!;
    expect(init.headers.authorization).toMatch(/^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
    expect(init.headers['x-goog-service-account-email']).toBe('ads-reader@northstart-prod.iam.gserviceaccount.com');

    const conn = await source.connection(adminCtx, CONNECTION_ID);
    expect(await handler.canHandle(adminCtx, conn)).toBe(true);
    expect(await handler.execute(adminCtx, conn)).toMatchObject({
      connectorId: GOOGLE_ADS_SA_CONNECTOR_ID, state: 'COMPLETED', recordsAcquired: 2, completeness: 'UNKNOWN',
    });

    const rotated = await service.rotateCredential(adminCtx, CONNECTION_ID, { privateKeyPem: KEY_V2, expectedVersion: 1 });
    expect(rotated.credentialVersion).toBe(2);

    const revoked = await service.revoke(adminCtx, CONNECTION_ID);
    expect(revoked.status).toBe('revoked');
    expect(recorder!.revokeBinding).toHaveBeenCalledWith(adminCtx, CONNECTION_ID);
  });

  it('uses google-ads-synthetic in synthetic mode without binding live authority', async () => {
    const { service, source, recorder } = makeHarness('synthetic', true);
    const connected = await service.validateAndConnect(adminCtx, {
      customerId: '1234567890',
      clientEmail: 'ads-reader@northstart-dev.iam.gserviceaccount.com',
      projectId: 'northstart-dev',
      privateKeyPem: KEY_V1,
      baseUrl: SYNTHETIC_URL,
    });
    expect(connected.liveBindingRecorded).toBe(false);
    expect(recorder!.bindReportingAccount).not.toHaveBeenCalled();
    expect((await source.connection(adminCtx, CONNECTION_ID)).route).toBe('google-ads-synthetic');
  });
});
