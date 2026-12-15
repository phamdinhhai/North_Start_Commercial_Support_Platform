import { randomBytes } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { AuthContext } from '../../ports/auth';
import { CredentialBrokerError, type PageAccessTokenBundle } from '../../ports/connector-credential-bundle';
import type { ProviderExecutionMode } from '../../ports/runtime-policy';
import type { SourceConnection, SourceObservation, SourceReceipt } from '../../ports/source-observation';
import { SourceIntegrationService } from '../source-integration/source-integration.service';
import {
  AesGcmCredentialBroker,
  PancakeTokenConnectorError,
  PancakeTokenConnectorService,
  resolveAllowedPancakeBaseUrl,
  type PancakeHttpFetcher,
  type PancakeTokenConnectorSourcePort,
} from './pancake-token-connector.service';

const CONNECTION_ID = '11111111-1111-4111-8111-111111111111';
const SECRET_TOKEN = 'pk_secret_page_token_9f8e7d6c5b4a3210';
const ROTATED_TOKEN = 'pk_secret_page_token_rotated_12345678';
const SYNTHETIC_BASE = 'http://127.0.0.1:49152';

const adminCtx: AuthContext = {
  workspaceId: 'ws-alpha',
  userId: 'user-admin-1',
  role: 'admin',
  isDemo: false,
};

function makeInMemorySource() {
  const connections = new Map<string, SourceConnection>();
  const receipts = new Map<string, SourceReceipt>();
  const observations: SourceObservation[] = [];

  const service = new SourceIntegrationService(
    {
      async createConnection(ctx, input) {
        const conn: SourceConnection = {
          id: CONNECTION_ID,
          workspaceId: ctx.workspaceId,
          provider: input.provider,
          route: input.route,
          pageId: input.pageId,
          status: 'active',
          health: input.route === 'pancake-page-api' ? 'LIVE_READ_ONLY' : 'SYNTHETIC_ONLY',
        };
        connections.set(conn.id, conn);
        return conn;
      },
      async revokeConnection(ctx, id) {
        const existing = connections.get(id);
        if (!existing || existing.workspaceId !== ctx.workspaceId) throw new Error('not found');
        const revoked: SourceConnection = { ...existing, status: 'revoked' };
        connections.set(id, revoked);
        return revoked;
      },
      async listConnections(workspaceId) {
        return [...connections.values()].filter((c) => c.workspaceId === workspaceId);
      },
      async getConnection(workspaceId, id) {
        const found = connections.get(id);
        return found && found.workspaceId === workspaceId ? found : null;
      },
      async intake(_ctx, connectionId, observation) {
        const key = `${connectionId}:${observation.receiptId}`;
        if (receipts.has(key)) {
          return {
            receiptId: observation.receiptId,
            connectionId,
            leadId: 'lead-1',
            envelopeId: 'env-1',
            disposition: 'receipt_duplicate',
            quarantineReason: null,
            verification: 'UNVERIFIED',
            completeness: 'UNKNOWN',
          };
        }
        observations.push(observation);
        const receipt: SourceReceipt = {
          receiptId: observation.receiptId,
          connectionId,
          leadId: 'lead-1',
          envelopeId: `env-${observations.length}`,
          disposition: 'stored',
          quarantineReason: null,
          verification: 'UNVERIFIED',
          completeness: 'UNKNOWN',
        };
        receipts.set(key, receipt);
        return receipt;
      },
      async evidence() {
        return [];
      },
    },
    async () => ({}),
    true,
  );

  return { service, connections, receipts, observations };
}

function makeRuntime(mode: ProviderExecutionMode) {
  return () => ({
    deploymentMode: mode === 'live' ? ('pilot' as const) : ('test' as const),
    providerExecutionMode: mode,
    liveProvidersAuthorized: mode === 'live',
  });
}

describe('AesGcmCredentialBroker', () => {
  it('seals bundles with AES-256-GCM, returns secret-free metadata, and enforces scope/capability/mode/revocation', async () => {
    const broker = new AesGcmCredentialBroker(randomBytes(32), () => new Date('2026-12-07T00:00:00.000Z'));
    const bundle: PageAccessTokenBundle = {
      strategy: 'page-access-token',
      pageId: 'page-101',
      pageAccessToken: SECRET_TOKEN,
      baseUrl: SYNTHETIC_BASE,
    };

    const meta = await broker.store(adminCtx, {
      workspaceId: adminCtx.workspaceId,
      connectionId: CONNECTION_ID,
      connectorId: 'pancake-page-token-api',
      resourceId: 'page-101',
      bundle,
      allowedCapabilities: ['read', 'validate', 'sync'],
      allowedExecutionModes: ['synthetic'],
    });
    expect(meta.credentialVersion).toBe(1);
    expect(meta.connectorId).toBe('pancake-page-token-api');
    expect(meta.authStrategy).toBe('page-access-token');
    expect(JSON.stringify(meta)).not.toContain(SECRET_TOKEN);
    expect(JSON.stringify(await broker.inspect(adminCtx, CONNECTION_ID))).not.toContain(SECRET_TOKEN);

    const baseReq = {
      workspaceId: adminCtx.workspaceId,
      connectionId: CONNECTION_ID,
      connectorId: 'pancake-page-token-api',
      resourceId: 'page-101',
      capability: 'sync' as const,
      executionMode: 'synthetic' as const,
      connectionStatus: 'active' as const,
    };
    const lease = await broker.resolve<PageAccessTokenBundle>(baseReq);
    expect(lease.bundle.pageAccessToken).toBe(SECRET_TOKEN);

    await expect(broker.resolve({ ...baseReq, workspaceId: 'ws-other' })).rejects.toMatchObject({ code: 'CREDENTIAL_NOT_FOUND' });
    await expect(broker.resolve({ ...baseReq, connectorId: 'other' })).rejects.toMatchObject({ code: 'CREDENTIAL_SCOPE_MISMATCH' });
    await expect(broker.resolve({ ...baseReq, resourceId: 'page-999' })).rejects.toMatchObject({ code: 'CREDENTIAL_SCOPE_MISMATCH' });
    await expect(broker.resolve({ ...baseReq, capability: 'write' })).rejects.toMatchObject({ code: 'CREDENTIAL_CAPABILITY_DENIED' });
    await expect(broker.resolve({ ...baseReq, executionMode: 'live' })).rejects.toMatchObject({ code: 'CREDENTIAL_EXECUTION_MODE_DENIED' });
    await expect(broker.resolve({ ...baseReq, connectionStatus: 'revoked' })).rejects.toMatchObject({ code: 'CREDENTIAL_CONNECTION_INACTIVE' });

    const revoked = await broker.revoke(adminCtx, CONNECTION_ID);
    expect(revoked.state).toBe('revoked');
    await expect(broker.resolve(baseReq)).rejects.toThrow(CredentialBrokerError);
  });
});

describe('resolveAllowedPancakeBaseUrl (SSRF protection)', () => {
  it('allows only loopback http://127.0.0.1 in synthetic mode', () => {
    expect(resolveAllowedPancakeBaseUrl('synthetic', 'http://127.0.0.1:4123')).toBe('http://127.0.0.1:4123');
    expect(() => resolveAllowedPancakeBaseUrl('synthetic')).toThrow(PancakeTokenConnectorError);
    expect(() => resolveAllowedPancakeBaseUrl('synthetic', 'https://pages.fm')).toThrow(PancakeTokenConnectorError);
    expect(() => resolveAllowedPancakeBaseUrl('synthetic', 'http://169.254.169.254')).toThrow(PancakeTokenConnectorError);
    expect(() => resolveAllowedPancakeBaseUrl('synthetic', 'http://localhost:4123')).toThrow(PancakeTokenConnectorError);
    expect(() => resolveAllowedPancakeBaseUrl('synthetic', 'http://127.0.0.1:4123/evil')).toThrow(PancakeTokenConnectorError);
  });

  it('allows only official HTTPS Pancake origins in live mode', () => {
    expect(resolveAllowedPancakeBaseUrl('live')).toBe('https://pages.fm');
    expect(resolveAllowedPancakeBaseUrl('live', 'https://pos.pages.fm')).toBe('https://pos.pages.fm');
    expect(resolveAllowedPancakeBaseUrl('live', 'https://api.pancake.vn')).toBe('https://api.pancake.vn');
    expect(() => resolveAllowedPancakeBaseUrl('live', 'http://127.0.0.1:8080')).toThrow(PancakeTokenConnectorError);
    expect(() => resolveAllowedPancakeBaseUrl('live', 'https://evil.pages.fm.attacker.test')).toThrow(PancakeTokenConnectorError);
    expect(() => resolveAllowedPancakeBaseUrl('live', 'http://pages.fm')).toThrow(PancakeTokenConnectorError);
    expect(() => resolveAllowedPancakeBaseUrl('live', 'https://user:pass@pages.fm')).toThrow(PancakeTokenConnectorError);
  });
});

describe('PancakeTokenConnectorService', () => {
  it('enforces admin-only non-demo auth and fails closed with 403 PROVIDER_EXECUTION_DISABLED when disabled', async () => {
    const { service: source } = makeInMemorySource();
    const fetcher = vi.fn<PancakeHttpFetcher>();
    const disabledService = new PancakeTokenConnectorService(
      source,
      new AesGcmCredentialBroker(randomBytes(32)),
      fetcher,
      makeRuntime('disabled'),
    );

    await expect(
      disabledService.validateAndConnect(null, { pageId: 'page-1', pageAccessToken: SECRET_TOKEN }),
    ).rejects.toMatchObject({ code: 'UNAUTHORIZED', status: 401 });
    await expect(
      disabledService.validateAndConnect({ ...adminCtx, role: 'sales' }, { pageId: 'page-1', pageAccessToken: SECRET_TOKEN }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });
    await expect(
      disabledService.validateAndConnect({ ...adminCtx, isDemo: true }, { pageId: 'page-1', pageAccessToken: SECRET_TOKEN }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });
    await expect(
      disabledService.validateAndConnect(adminCtx, { pageId: 'page-1', pageAccessToken: SECRET_TOKEN, baseUrl: SYNTHETIC_BASE }),
    ).rejects.toMatchObject({ code: 'PROVIDER_EXECUTION_DISABLED', status: 403 });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('validates token against bounded read-only endpoint, stores AES-256-GCM bundle, and returns secret-free metadata', async () => {
    const { service: source } = makeInMemorySource();
    const broker = new AesGcmCredentialBroker(randomBytes(32), () => new Date('2026-12-07T01:00:00.000Z'));
    const fetcher = vi.fn<PancakeHttpFetcher>().mockResolvedValue({
      status: 200,
      ok: true,
      json: async () => ({ success: true, conversations: [] }),
    });
    const connector = new PancakeTokenConnectorService(
      source,
      broker,
      fetcher,
      makeRuntime('synthetic'),
      () => new Date('2026-12-07T01:00:00.000Z'),
    );

    const result = await connector.validateAndConnect(adminCtx, {
      pageId: 'page-vn-01',
      pageAccessToken: SECRET_TOKEN,
      baseUrl: SYNTHETIC_BASE,
    });
    expect(result).toEqual({
      connectionId: CONNECTION_ID,
      provider: 'pancake',
      authStrategy: 'page-access-token',
      pageId: 'page-vn-01',
      credentialVersion: 1,
      status: 'active',
      executionMode: 'synthetic',
      validatedAt: '2026-12-07T01:00:00.000Z',
    });
    expect(JSON.stringify(result)).not.toContain(SECRET_TOKEN);
    const inspected = await broker.inspect(adminCtx, CONNECTION_ID);
    expect(inspected?.connectorId).toBe('pancake-page-token-api');

    const [calledUrl, init] = fetcher.mock.calls[0];
    expect(calledUrl).toBe(`${SYNTHETIC_BASE}/api/public_api/v1/pages/page-vn-01/conversations?page_access_token=${SECRET_TOKEN}&current_count=0`);
    expect(init.method).toBe('GET');
    expect(init.redirect).toBe('error');
  });

  it('rejects invalid tokens or secret-echoing provider responses without leaking the token', async () => {
    const { service: source } = makeInMemorySource();
    const rejectFetcher = vi.fn<PancakeHttpFetcher>().mockResolvedValue({
      status: 401,
      ok: false,
      json: async () => ({ error: `invalid token ${SECRET_TOKEN}` }),
    });
    const connector = new PancakeTokenConnectorService(source, new AesGcmCredentialBroker(randomBytes(32)), rejectFetcher, makeRuntime('live'));
    const err = await connector.validateAndConnect(adminCtx, { pageId: 'page-live-1', pageAccessToken: SECRET_TOKEN }).catch((e) => e);
    expect(err).toBeInstanceOf(PancakeTokenConnectorError);
    expect(err.code).toBe('TOKEN_VALIDATION_FAILED');
    // §12 Provider Error Isolation: upstream provider token rejection returns 422, never North Start 401.
    expect(err.status).toBe(422);
    expect(err.message).not.toContain(SECRET_TOKEN);

    const echoFetcher = vi.fn<PancakeHttpFetcher>().mockResolvedValue({
      status: 200,
      ok: true,
      json: async () => ({ success: true, debug: SECRET_TOKEN }),
    });
    const echoConnector = new PancakeTokenConnectorService(source, new AesGcmCredentialBroker(randomBytes(32)), echoFetcher, makeRuntime('live'));
    await expect(
      echoConnector.validateAndConnect(adminCtx, { pageId: 'page-live-1', pageAccessToken: SECRET_TOKEN }),
    ).rejects.toMatchObject({ code: 'PROVIDER_RESPONSE_INVALID', status: 502 });
  });

  it('supports rotateToken, syncConversations with Inbox intake + deduplication, and revoke', async () => {
    const { service: source, observations } = makeInMemorySource();
    const broker = new AesGcmCredentialBroker(randomBytes(32), () => new Date('2026-12-07T02:00:00.000Z'));
    let syncEnabled = false;
    const fetcher = vi.fn<PancakeHttpFetcher>(async (url) => {
      const offset = Number(new URL(url).searchParams.get('current_count') ?? '0');
      if (!syncEnabled || offset > 0) {
        return { status: 200, ok: true, json: async () => ({ success: true, conversations: [] }) };
      }
      return {
        status: 200,
        ok: true,
        json: async () => ({
          success: true,
          conversations: [{
            id: 'conv-100',
            page_id: 'page-vn-01',
            customer_name: 'Nguyen Van A',
            messages: [
              { id: 'msg-1', message: 'Cho minh hoi gia goi Enterprise', from: { id: 'cust-1' }, inserted_at: '2026-12-07T01:55:00Z' },
              { id: 'msg-2', message: 'Da em gui bang gia ngay a', from: { id: 'page-vn-01' }, inserted_at: '2026-12-07T01:56:00Z' },
            ],
          }],
        }),
      };
    });

    const connector = new PancakeTokenConnectorService(
      source,
      broker,
      fetcher,
      makeRuntime('synthetic'),
      () => new Date('2026-12-07T02:00:00.000Z'),
    );

    const connected = await connector.validateAndConnect(adminCtx, {
      pageId: 'page-vn-01',
      pageAccessToken: SECRET_TOKEN,
      baseUrl: SYNTHETIC_BASE,
    });
    expect(connected.credentialVersion).toBe(1);

    await expect(
      connector.rotateToken(adminCtx, CONNECTION_ID, { pageAccessToken: ROTATED_TOKEN, expectedVersion: 99 }),
    ).rejects.toMatchObject({ code: 'CREDENTIAL_VERSION_CONFLICT', status: 409 });

    const rotated = await connector.rotateToken(adminCtx, CONNECTION_ID, { pageAccessToken: ROTATED_TOKEN, expectedVersion: 1 });
    expect(rotated.credentialVersion).toBe(2);
    expect(JSON.stringify(rotated)).not.toContain(ROTATED_TOKEN);

    syncEnabled = true;
    const firstSync = await connector.syncConversations(adminCtx, CONNECTION_ID, { limit: 10 });
    expect(firstSync.fetchedConversations).toBe(1);
    expect(firstSync.acquiredReceipts).toBe(2);
    expect(firstSync.duplicateReceipts).toBe(0);
    expect(firstSync.completeness).toBe('UNKNOWN');
    expect(observations).toHaveLength(2);
    expect(observations[0].native.conversationId).toBe('conv-100');
    expect(observations[0].rawPayload.speaker).toBe('customer');
    expect(observations[1].rawPayload.speaker).toBe('staff');
    expect(JSON.stringify(observations)).not.toContain(ROTATED_TOKEN);

    const syncCallUrl = fetcher.mock.calls.find(([u]) => u.includes(`page_access_token=${ROTATED_TOKEN}`) && u.includes('current_count=0'))?.[0];
    expect(syncCallUrl).toContain(`page_access_token=${ROTATED_TOKEN}`);

    const secondSync = await connector.syncConversations(adminCtx, CONNECTION_ID, { limit: 10 });
    expect(secondSync.acquiredReceipts).toBe(0);
    expect(secondSync.duplicateReceipts).toBe(2);

    const revoked = await connector.revoke(adminCtx, CONNECTION_ID);
    expect(revoked.status).toBe('revoked');
    await expect(connector.syncConversations(adminCtx, CONNECTION_ID)).rejects.toMatchObject({
      code: 'CONNECTION_REVOKED',
      status: 409,
    });
  });

  it('rejects foreign page_id returned by upstream provider during sync', async () => {
    const { service: source } = makeInMemorySource();
    let callIdx = 0;
    const fetcher = vi.fn<PancakeHttpFetcher>(async () => {
      callIdx += 1;
      if (callIdx === 1) {
        return { status: 200, ok: true, json: async () => ({ success: true, conversations: [] }) };
      }
      return {
        status: 200,
        ok: true,
        json: async () => ({
          success: true,
          conversations: [{ id: 'conv-foreign', page_id: 'foreign-page-999', snippet: 'hi' }],
        }),
      };
    });

    const connector = new PancakeTokenConnectorService(
      source as PancakeTokenConnectorSourcePort,
      new AesGcmCredentialBroker(randomBytes(32)),
      fetcher,
      makeRuntime('synthetic'),
    );
    await connector.validateAndConnect(adminCtx, { pageId: 'page-vn-01', pageAccessToken: SECRET_TOKEN, baseUrl: SYNTHETIC_BASE });
    await expect(connector.syncConversations(adminCtx, CONNECTION_ID, { limit: 5 })).rejects.toMatchObject({
      code: 'PROVIDER_RESPONSE_INVALID',
      status: 502,
    });
  });

  it('enforces conversation-targeted pilot bounds before acquisition', async () => {
    const { service: source } = makeInMemorySource();
    const fetcher = vi.fn<PancakeHttpFetcher>(async () => ({
      status: 200, ok: true,
      json: async () => ({ success: true, conversations: [{ id: 'approved-conversation', page_id: 'page-vn-01', messages: [] }] }),
    }));
    const connector = new PancakeTokenConnectorService(source, new AesGcmCredentialBroker(randomBytes(32)), fetcher, makeRuntime('synthetic'));
    await connector.validateAndConnect(adminCtx, { pageId: 'page-vn-01', pageAccessToken: SECRET_TOKEN, baseUrl: SYNTHETIC_BASE });
    await expect(connector.syncConversations(adminCtx, CONNECTION_ID, { limit: 2, conversationId: 'approved-conversation' }))
      .rejects.toMatchObject({ code: 'INPUT_INVALID', status: 400 });
    await expect(connector.syncConversations(adminCtx, CONNECTION_ID, { limit: 1, conversationId: 'wrong-conversation' }))
      .rejects.toMatchObject({ code: 'PROVIDER_RESPONSE_INVALID', status: 502 });
    expect(fetcher.mock.calls.some(([url]) => url.includes('current_count=0'))).toBe(true);
  });

  it('uses the exact conversation endpoint with 0-based current_count offset for a bounded pilot read', async () => {
    const { service: source, observations } = makeInMemorySource();
    const fetcher = vi.fn<PancakeHttpFetcher>(async (url) => {
      const parsed = new URL(url);
      if (fetcher.mock.calls.length === 1) return { status: 200, ok: true, json: async () => ({ success: true, conversations: [] }) };
      expect(parsed.pathname).toBe('/api/public_api/v1/pages/page-vn-01/conversations/approved-conversation/messages');
      const offset = Number(parsed.searchParams.get('current_count'));
      if (offset === 0) {
        return { status: 200, ok: true, json: async () => ({ success: true, messages: [
          { id: 'approved-message', message: 'bounded', from: { id: 'customer-1' }, inserted_at: '2026-12-07T01:00:00Z' },
        ] }) };
      }
      return { status: 200, ok: true, json: async () => ({ success: true, messages: [] }) };
    });
    const connector = new PancakeTokenConnectorService(source, new AesGcmCredentialBroker(randomBytes(32)), fetcher, makeRuntime('synthetic'));
    await connector.validateAndConnect(adminCtx, { pageId: 'page-vn-01', pageAccessToken: SECRET_TOKEN, baseUrl: SYNTHETIC_BASE });
    const result = await connector.syncConversations(adminCtx, CONNECTION_ID, {
      limit: 1, conversationId: 'approved-conversation', maxMessages: 2,
    });
    expect(result.fetchedConversations).toBe(1);
    expect(result.acquiredReceipts).toBe(1);
    expect(observations[0]?.native.conversationId).toBe('approved-conversation');
    expect(fetcher.mock.calls[1][0]).toContain('/conversations/approved-conversation/messages');
    expect(new URL(fetcher.mock.calls[1][0]).searchParams.get('current_count')).toBe('0');
  });

  it('connects and syncs in live mode using default https://pages.fm, pancake-page-api route, authorized_live_api authority, and rejects route/mode crossover', async () => {
    const { service: source, connections, observations } = makeInMemorySource();
    const broker = new AesGcmCredentialBroker(randomBytes(32), () => new Date('2026-12-07T03:00:00.000Z'));
    let liveCall = 0;
    const fetcher = vi.fn<PancakeHttpFetcher>(async (url) => {
      liveCall += 1;
      const offset = Number(new URL(url).searchParams.get('current_count') ?? '0');
      if (liveCall === 1 || offset > 0) {
        return { status: 200, ok: true, json: async () => ({ success: true, conversations: [] }) };
      }
      return {
        status: 200,
        ok: true,
        json: async () => ({
          success: true,
          conversations: [{
            id: 'conv-live-1',
            page_id: 'page-live-vn',
            customer_name: 'Tran Thi B',
            messages: [
              { id: 'msg-live-1', message: 'Tu van giup minh voi', from: { id: 'cust-live' }, inserted_at: '2026-12-07T02:59:00Z' },
            ],
          }],
        }),
      };
    });

    const liveConnector = new PancakeTokenConnectorService(
      source,
      broker,
      fetcher,
      makeRuntime('live'),
      () => new Date('2026-12-07T03:00:00.000Z'),
    );

    // Ordinary live users do not supply baseUrl — defaults to https://pages.fm
    const connected = await liveConnector.validateAndConnect(adminCtx, {
      pageId: 'page-live-vn',
      pageAccessToken: SECRET_TOKEN,
    });
    expect(connected.executionMode).toBe('live');
    expect(connections.get(CONNECTION_ID)?.route).toBe('pancake-page-api');
    expect(connections.get(CONNECTION_ID)?.health).toBe('LIVE_READ_ONLY');
    expect(fetcher.mock.calls[0][0]).toMatch(/^https:\/\/pages\.fm\/api\/public_api\/v1\/pages\/page-live-vn\/conversations\?/);

    const synced = await liveConnector.syncConversations(adminCtx, CONNECTION_ID, { limit: 5 });
    expect(synced.executionMode).toBe('live');
    expect(synced.acquiredReceipts).toBe(1);
    expect(observations).toHaveLength(1);
    expect(observations[0]).toMatchObject({
      provider: 'pancake',
      route: 'pancake-page-api',
      synthetic: false,
      sourceAuthority: 'authorized_live_api',
      verification: 'UNVERIFIED',
    });

    // Crossover rejection: syncing a live pancake-page-api connection in synthetic mode -> 403 PROVIDER_EXECUTION_DISABLED
    const synthConnector = new PancakeTokenConnectorService(source, broker, fetcher, makeRuntime('synthetic'));
    await expect(synthConnector.syncConversations(adminCtx, CONNECTION_ID, { limit: 5 })).rejects.toMatchObject({
      code: 'PROVIDER_EXECUTION_DISABLED',
      status: 403,
    });

    // Crossover rejection: syncing a pancake-synthetic connection in live mode -> 403 PROVIDER_EXECUTION_DISABLED
    connections.set(CONNECTION_ID, {
      ...connections.get(CONNECTION_ID)!,
      route: 'pancake-synthetic',
      health: 'SYNTHETIC_ONLY',
    });
    await expect(liveConnector.syncConversations(adminCtx, CONNECTION_ID, { limit: 5 })).rejects.toMatchObject({
      code: 'PROVIDER_EXECUTION_DISABLED',
      status: 403,
    });
  });
});
