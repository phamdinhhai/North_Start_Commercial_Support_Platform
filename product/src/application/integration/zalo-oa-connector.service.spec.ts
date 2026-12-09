import { randomBytes } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { AuthContext } from '../../ports/auth';
import type { SourceConnection, SourceObservation, SourceReceipt } from '../../ports/source-observation';
import { validateSourceObservation } from '../source-integration/validation';
import { assertSourceAdmission, assertSourceNativeIdentity } from '../source-trust/source-trust';
import { AesGcmCredentialBroker } from './aes-gcm-credential-broker';
import {
  ZALO_OA_CONNECTOR_ID,
  ZaloOaConnectorService,
  ZaloOaSyncHandler,
  resolveAllowedZaloOaBaseUrl,
  type ZaloOaConnectorSourcePort,
  type ZaloOaHttpFetcher,
} from './zalo-oa-connector.service';

const CONNECTION_ID = '99999999-9999-4999-8999-999999999901';
const TOKEN_V1 = 'zalo_oa_token_v1_0123456789';
const TOKEN_V2 = 'zalo_oa_token_v2_9876543210';
const SYNTHETIC_URL = 'http://127.0.0.1:49181';
const adminCtx: AuthContext = { workspaceId: 'ws-zalo-oa', userId: 'u-admin', role: 'admin', isDemo: false };

function makeHarness(mode: 'disabled' | 'synthetic' | 'live' = 'synthetic') {
  let conn: SourceConnection | null = null;
  const seenReceipts = new Set<string>();
  const admittedObservations: SourceObservation[] = [];

  const source: ZaloOaConnectorSourcePort = {
    createConnection: vi.fn(async (ctx, input) => {
      conn = {
        id: CONNECTION_ID,
        workspaceId: ctx.workspaceId,
        provider: input.provider,
        route: input.route,
        pageId: input.pageId,
        status: 'active',
        health: input.route === 'zalo-oa-api' ? 'LIVE_READ_ONLY' : 'SYNTHETIC_ONLY',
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
    intake: vi.fn(async (ctx, connectionId, value, options) => {
      expect(options).toEqual({ claimResponsibility: false });
      const obs = validateSourceObservation(value);
      assertSourceNativeIdentity(obs);
      assertSourceAdmission(obs, { workspaceId: ctx.workspaceId, connection: conn! });
      admittedObservations.push(obs);
      const duplicate = seenReceipts.has(obs.receiptId);
      seenReceipts.add(obs.receiptId);
      const receipt: SourceReceipt = {
        receiptId: obs.receiptId,
        connectionId,
        leadId: 'lead-1',
        envelopeId: 'env-1',
        disposition: duplicate ? 'receipt_duplicate' : 'stored',
        quarantineReason: null,
        verification: 'UNVERIFIED',
        completeness: 'UNKNOWN',
      };
      return receipt;
    }),
  };

  const fetcher = vi.fn<ZaloOaHttpFetcher>(async (url, init) => {
    expect(init.method).toBe('GET');
    expect(init.redirect).toBe('error');
    expect(url).not.toContain(TOKEN_V1);
    expect(url).not.toContain(TOKEN_V2);
    expect(init.headers.access_token).toBeTruthy();

    const parsed = new URL(url);
    if (parsed.pathname === '/v2.0/oa/getoa') {
      return {
        status: 200,
        ok: true,
        json: async () => ({ error: 0, message: 'Success', data: { oa_id: '2345678901', name: 'North Start Academy OA' } }),
      };
    }
    return {
      status: 200,
      ok: true,
      json: async () => ({
        error: 0,
        message: 'Success',
        data: [
          { message_id: 'zmsg-1', from_id: 'user-101', to_id: '2345678901', from_display_name: 'Minh Anh', message: 'Tu van khoa IELTS', src: 0, time: 1733620000000 },
          { message_id: 'zmsg-2', from_id: '2345678901', to_id: 'user-101', from_display_name: 'OA Support', message: 'Chao ban', src: 1, time: 1733620060000 },
        ],
      }),
    };
  });

  const broker = new AesGcmCredentialBroker(randomBytes(32), () => new Date('2026-12-08T02:00:00.000Z'));
  const service = new ZaloOaConnectorService(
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
  const handler = new ZaloOaSyncHandler(service, broker);
  return { service, handler, source, broker, fetcher, admittedObservations };
}

describe('ZaloOaConnectorService', () => {
  it('enforces strict Zalo OA SSRF allowlist', () => {
    expect(resolveAllowedZaloOaBaseUrl('live')).toBe('https://openapi.zalo.me');
    expect(resolveAllowedZaloOaBaseUrl('synthetic', SYNTHETIC_URL)).toBe(SYNTHETIC_URL);
    expect(() => resolveAllowedZaloOaBaseUrl('live', 'https://evil.invalid')).toThrowError();
    expect(() => resolveAllowedZaloOaBaseUrl('synthetic', 'https://openapi.zalo.me')).toThrowError();
    expect(() => resolveAllowedZaloOaBaseUrl('synthetic')).toThrowError();
  });

  it('probes getoa via header, connects, syncs recent chats into SourceIntegrationService, rotates, and revokes', async () => {
    const { service, handler, source, fetcher, admittedObservations } = makeHarness('live');
    const connected = await service.validateAndConnect(adminCtx, { oaId: '2345678901', accessToken: TOKEN_V1 });

    expect(fetcher).toHaveBeenCalledWith(
      'https://openapi.zalo.me/v2.0/oa/getoa',
      expect.objectContaining({ method: 'GET', headers: expect.objectContaining({ access_token: TOKEN_V1 }) }),
    );
    expect(connected).toMatchObject({
      connectionId: CONNECTION_ID,
      provider: 'zalo-oa',
      connectorId: ZALO_OA_CONNECTOR_ID,
      authStrategy: 'oauth2-bundle',
      oaId: '2345678901',
      oaName: 'North Start Academy OA',
      credentialVersion: 1,
      status: 'active',
      executionMode: 'live',
    });
    expect(JSON.stringify(connected)).not.toContain(TOKEN_V1);

    const synced = await service.syncConversations(adminCtx, CONNECTION_ID);
    expect(synced).toMatchObject({
      fetchedConversations: 2,
      acquiredReceipts: 2,
      duplicateReceipts: 0,
      completeness: 'UNKNOWN',
    });
    expect(admittedObservations).toHaveLength(2);
    expect(admittedObservations[0]).toMatchObject({
      provider: 'zalo-oa',
      route: 'zalo-oa-api',
      synthetic: false,
      sourceAuthority: 'authorized_live_api',
      native: { system: 'zalo-oa', pageId: '2345678901', conversationId: 'zalo-user:user-101', messageId: 'zmsg-1' },
      rawPayload: { speaker: 'customer', utterance: 'Tu van khoa IELTS' },
    });

    const conn = await source.connection(adminCtx, CONNECTION_ID);
    expect(await handler.canHandle(adminCtx, conn)).toBe(true);
    const secondRun = await handler.execute(adminCtx, conn);
    expect(secondRun).toMatchObject({
      connectorId: ZALO_OA_CONNECTOR_ID,
      state: 'COMPLETED',
      counts: expect.objectContaining({ newlyAdmitted: 0, duplicates: 2 }),
      completeness: 'UNKNOWN',
      credentialVersion: 1,
    });

    const rotated = await service.rotateToken(adminCtx, CONNECTION_ID, { accessToken: TOKEN_V2, expectedVersion: 1 });
    expect(rotated.credentialVersion).toBe(2);

    const revoked = await service.revoke(adminCtx, CONNECTION_ID);
    expect(revoked.status).toBe('revoked');
  });

  it('uses zalo-oa-synthetic in synthetic mode and maps Zalo error -216 to TOKEN_VALIDATION_FAILED', async () => {
    const { service, source, fetcher } = makeHarness('synthetic');
    await service.validateAndConnect(adminCtx, { oaId: '2345678901', accessToken: TOKEN_V1, baseUrl: SYNTHETIC_URL });
    expect((await source.connection(adminCtx, CONNECTION_ID)).route).toBe('zalo-oa-synthetic');

    fetcher.mockResolvedValueOnce({ status: 200, ok: true, json: async () => ({ error: -216, message: 'Access token invalid' }) });
    await expect(service.rotateToken(adminCtx, CONNECTION_ID, { accessToken: TOKEN_V2 }))
      .rejects.toMatchObject({ code: 'TOKEN_VALIDATION_FAILED', status: 401 });
  });
});
