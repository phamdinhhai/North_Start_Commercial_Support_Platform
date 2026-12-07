import { randomBytes } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { IntegrationSyncService } from './integration-sync.service';
import {
  CompositeConnectorSyncDispatcher,
  PancakeTokenSyncHandler,
} from './connector-sync-dispatcher';
import {
  AesGcmCredentialBroker,
  PANCAKE_PAGE_TOKEN_CONNECTOR_ID,
  PancakeTokenConnectorError,
  PancakeTokenConnectorService,
  type PancakeHttpFetcher,
} from './pancake-token-connector.service';
import type { AuthContext } from '../../ports/auth';
import { SourceIntegrationError, type SourceConnection, type SourceReceipt } from '../../ports/source-observation';

const CONNECTION_ID = '11111111-1111-4111-8111-111111111111';
const SECRET_TOKEN = 'pk_sync_dispatch_secret_12345678';
const SYNTHETIC_BASE = 'http://127.0.0.1:49165';
const admin: AuthContext = { workspaceId: 'ws-a', userId: 'u-admin', role: 'admin', isDemo: false };

function makeConnection(overrides: Partial<SourceConnection> = {}): SourceConnection {
  return {
    id: CONNECTION_ID,
    workspaceId: 'ws-a',
    provider: 'google-ads',
    route: 'google-ads-reporting',
    pageId: '1234567890',
    status: 'active',
    health: 'SYNTHETIC_ONLY',
    delivery: { receiptCount: 4, quarantineCount: 0, lastReceiptAt: '2026-12-07T00:00:00.000Z' },
    ...overrides,
  };
}

describe('IntegrationSyncService', () => {
  it('fails closed with 403 PROVIDER_EXECUTION_DISABLED when providerExecutionMode is disabled', async () => {
    const connection = vi.fn().mockResolvedValue(makeConnection());
    const service = new IntegrationSyncService(
      { connection },
      null,
      () => ({ deploymentMode: 'production', providerExecutionMode: 'disabled', liveProvidersAuthorized: false }),
    );

    await expect(service.triggerSync(admin, CONNECTION_ID, { mode: 'initial' })).rejects.toMatchObject({
      code: 'PROVIDER_EXECUTION_DISABLED',
      status: 403,
    });
    expect(connection).not.toHaveBeenCalled();
  });

  it('rejects unauthenticated, non-admin, demo, and malformed connectionId requests', async () => {
    const service = new IntegrationSyncService(
      { connection: vi.fn().mockResolvedValue(makeConnection()) },
      null,
      () => ({ deploymentMode: 'test', providerExecutionMode: 'synthetic', liveProvidersAuthorized: false }),
    );

    await expect(service.triggerSync(null, CONNECTION_ID)).rejects.toMatchObject({ code: 'UNAUTHORIZED', status: 401 });
    await expect(service.triggerSync({ ...admin, role: 'manager' }, CONNECTION_ID)).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });
    await expect(service.triggerSync({ ...admin, isDemo: true }, CONNECTION_ID)).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });
    await expect(service.triggerSync(admin, 'not-a-uuid')).rejects.toMatchObject({ code: 'INPUT_INVALID', status: 400 });
    await expect(service.triggerSync(admin, CONNECTION_ID, { idempotencyKey: 'bad key with spaces' })).rejects.toMatchObject({ code: 'INPUT_INVALID', status: 400 });
  });

  it('returns 409 REAUTHORIZATION_REQUIRED for revoked connections and 404 for missing or cross-workspace connections', async () => {
    const revokedService = new IntegrationSyncService(
      { connection: vi.fn().mockResolvedValue(makeConnection({ status: 'revoked' })) },
      null,
      () => ({ deploymentMode: 'test', providerExecutionMode: 'synthetic', liveProvidersAuthorized: false }),
    );
    await expect(revokedService.triggerSync(admin, CONNECTION_ID)).rejects.toMatchObject({
      code: 'REAUTHORIZATION_REQUIRED',
      status: 409,
    });

    const missingService = new IntegrationSyncService(
      { connection: vi.fn().mockRejectedValue(new SourceIntegrationError('CONNECTION_NOT_FOUND', 404)) },
      null,
      () => ({ deploymentMode: 'test', providerExecutionMode: 'synthetic', liveProvidersAuthorized: false }),
    );
    await expect(missingService.triggerSync(admin, CONNECTION_ID)).rejects.toMatchObject({
      code: 'CONNECTION_NOT_FOUND',
      status: 404,
    });

    const foreignService = new IntegrationSyncService(
      { connection: vi.fn().mockResolvedValue(makeConnection({ workspaceId: 'ws-other' })) },
      null,
      () => ({ deploymentMode: 'test', providerExecutionMode: 'synthetic', liveProvidersAuthorized: false }),
    );
    await expect(foreignService.triggerSync(admin, CONNECTION_ID)).rejects.toMatchObject({
      code: 'CONNECTION_NOT_FOUND',
      status: 404,
    });
  });

  it('fails explicitly with 501 SYNC_NOT_SUPPORTED for unsupported connectors instead of fabricating QUEUED', async () => {
    const connection = vi.fn().mockResolvedValue(makeConnection({ provider: 'google-ads' }));
    const dispatcher = new CompositeConnectorSyncDispatcher([]);
    const service = new IntegrationSyncService(
      { connection },
      null,
      () => ({ deploymentMode: 'test', providerExecutionMode: 'synthetic', liveProvidersAuthorized: false }),
      () => new Date('2026-12-07T10:00:00.000Z'),
      dispatcher,
    );

    await expect(service.triggerSync(admin, CONNECTION_ID, {
      idempotencyKey: 'sync-key-unsupported',
      mode: 'initial',
    })).rejects.toMatchObject({
      code: 'SYNC_NOT_SUPPORTED',
      status: 501,
    });
  });

  it('dispatches Pancake page-access-token connections to actual syncConversations and supports idempotent replay', async () => {
    const fixedDate = new Date('2026-12-07T10:00:00.000Z');
    const broker = new AesGcmCredentialBroker(randomBytes(32), () => fixedDate);
    let storedConn: SourceConnection | null = null;
    const seenReceipts = new Set<string>();

    const source = {
      createConnection: vi.fn(async (ctx: AuthContext, input: Pick<SourceConnection, 'provider' | 'route' | 'pageId'>) => {
        storedConn = {
          id: CONNECTION_ID,
          workspaceId: ctx.workspaceId,
          provider: input.provider,
          route: input.route,
          pageId: input.pageId,
          status: 'active',
          health: 'SYNTHETIC_ONLY',
        };
        return storedConn;
      }),
      connection: vi.fn(async () => {
        if (!storedConn) throw new SourceIntegrationError('CONNECTION_NOT_FOUND', 404);
        return storedConn;
      }),
      revokeConnection: vi.fn(async () => {
        if (!storedConn) throw new SourceIntegrationError('CONNECTION_NOT_FOUND', 404);
        storedConn = { ...storedConn, status: 'revoked' };
        return storedConn;
      }),
      intake: vi.fn(async (_ctx: AuthContext, connectionId: string, value: unknown): Promise<SourceReceipt> => {
        const obs = value as { receiptId: string };
        const dup = seenReceipts.has(obs.receiptId);
        seenReceipts.add(obs.receiptId);
        return {
          receiptId: obs.receiptId,
          connectionId,
          leadId: 'lead-sync-1',
          envelopeId: 'env-sync-1',
          disposition: dup ? 'receipt_duplicate' : 'stored',
          quarantineReason: null,
          verification: 'UNVERIFIED',
          completeness: 'UNKNOWN',
        };
      }),
    };

    const fetcher = vi.fn<PancakeHttpFetcher>(async (url) => {
      if (new URL(url).searchParams.get('current_count') === '1') {
        return { status: 200, ok: true, json: async () => ({ success: true, conversations: [] }) };
      }
      return {
        status: 200,
        ok: true,
        json: async () => ({
          success: true,
          conversations: [
            { id: 'conv-1', page_id: 'page-sync-1', customer_name: 'Nguyen A', snippet: 'Can bao gia' },
            { id: 'conv-2', page_id: 'page-sync-1', customer_name: 'Tran B', snippet: 'Tu van giup em' },
          ],
        }),
      };
    });

    const runtime = () => ({
      deploymentMode: 'test' as const,
      providerExecutionMode: 'synthetic' as const,
      liveProvidersAuthorized: false,
    });

    const pancakeConnector = new PancakeTokenConnectorService(source, broker, fetcher, runtime, () => fixedDate);
    await pancakeConnector.validateAndConnect(admin, {
      pageId: 'page-sync-1',
      pageAccessToken: SECRET_TOKEN,
      baseUrl: SYNTHETIC_BASE,
    });

    const syncSpy = vi.spyOn(pancakeConnector, 'syncConversations');
    const dispatcher = new CompositeConnectorSyncDispatcher([
      new PancakeTokenSyncHandler(pancakeConnector, broker),
    ]);
    const service = new IntegrationSyncService(source, null, runtime, () => fixedDate, dispatcher);

    const first = await service.triggerSync(admin, CONNECTION_ID, {
      idempotencyKey: 'sync-key-1',
      mode: 'initial',
    });
    expect(syncSpy).toHaveBeenCalledTimes(1);
    expect(first.connectionId).toBe(CONNECTION_ID);
    expect(first.workspaceId).toBe('ws-a');
    expect(first.provider).toBe('pancake');
    expect(first.connectorId).toBe(PANCAKE_PAGE_TOKEN_CONNECTOR_ID);
    expect(first.mode).toBe('initial');
    expect(first.state).toBe('COMPLETED');
    expect(first.executionMode).toBe('synthetic');
    expect(first.completeness).toBe('UNKNOWN');
    expect(first.recordsAcquired).toBe(2);
    expect(first.idempotentReplay).toBe(false);
    expect(first.requestedAt).toBe('2026-12-07T10:00:00.000Z');
    expect(JSON.stringify(first)).not.toContain(SECRET_TOKEN);

    const replay = await service.triggerSync(admin, CONNECTION_ID, {
      idempotencyKey: 'sync-key-1',
      mode: 'initial',
    });
    expect(syncSpy).toHaveBeenCalledTimes(1);
    expect(replay.syncJobId).toBe(first.syncJobId);
    expect(replay.idempotentReplay).toBe(true);
    expect(replay.recordsAcquired).toBe(2);
  });

  it('does not dispatch plain pancake connections without page-access-token credentials (fails with 501 SYNC_NOT_SUPPORTED)', async () => {
    const broker = new AesGcmCredentialBroker(randomBytes(32));
    const syncConversations = vi.fn();
    const dispatcher = new CompositeConnectorSyncDispatcher([
      new PancakeTokenSyncHandler({ syncConversations }, broker),
    ]);
    const service = new IntegrationSyncService(
      { connection: vi.fn().mockResolvedValue(makeConnection({ provider: 'pancake', route: 'pancake-synthetic' })) },
      null,
      () => ({ deploymentMode: 'test', providerExecutionMode: 'synthetic', liveProvidersAuthorized: false }),
      () => new Date('2026-12-07T10:00:00.000Z'),
      dispatcher,
    );

    await expect(service.triggerSync(admin, CONNECTION_ID, { mode: 'manual' })).rejects.toMatchObject({
      code: 'SYNC_NOT_SUPPORTED',
      status: 501,
    });
    expect(syncConversations).not.toHaveBeenCalled();
  });

  it('maps revoked Pancake token errors from handler to 409 REAUTHORIZATION_REQUIRED', async () => {
    const broker = new AesGcmCredentialBroker(randomBytes(32));
    await broker.store(admin, {
      workspaceId: admin.workspaceId,
      connectionId: CONNECTION_ID,
      connectorId: PANCAKE_PAGE_TOKEN_CONNECTOR_ID,
      resourceId: 'page-1',
      bundle: {
        strategy: 'page-access-token',
        pageId: 'page-1',
        pageAccessToken: SECRET_TOKEN,
        baseUrl: SYNTHETIC_BASE,
      },
      allowedCapabilities: ['read', 'validate', 'sync'],
      allowedExecutionModes: ['synthetic'],
    });
    const dispatcher = new CompositeConnectorSyncDispatcher([
      new PancakeTokenSyncHandler(
        {
          syncConversations: vi.fn().mockRejectedValue(new PancakeTokenConnectorError('CREDENTIAL_REVOKED', 403)),
        },
        broker,
      ),
    ]);
    const service = new IntegrationSyncService(
      { connection: vi.fn().mockResolvedValue(makeConnection({ provider: 'pancake', route: 'pancake-synthetic', pageId: 'page-1' })) },
      null,
      () => ({ deploymentMode: 'test', providerExecutionMode: 'synthetic', liveProvidersAuthorized: false }),
      () => new Date('2026-12-07T10:00:00.000Z'),
      dispatcher,
    );

    await expect(service.triggerSync(admin, CONNECTION_ID, { mode: 'manual' })).rejects.toMatchObject({
      code: 'REAUTHORIZATION_REQUIRED',
      status: 409,
    });
  });

  it('reflects observed sync health states honestly (RUNNING, FAILED, REAUTHORIZATION_REQUIRED)', async () => {
    const connection = vi.fn().mockResolvedValue(makeConnection({ provider: 'pancake', route: 'pancake-synthetic', delivery: undefined }));

    const runningService = new IntegrationSyncService(
      { connection },
      { report: vi.fn().mockResolvedValue({ items: [{ connectionId: CONNECTION_ID, state: 'SYNCING', localReceiptCount: 12 }] }) },
      () => ({ deploymentMode: 'pilot', providerExecutionMode: 'live', liveProvidersAuthorized: true }),
    );
    const running = await runningService.triggerSync(admin, CONNECTION_ID, { mode: 'manual' });
    expect(running.state).toBe('RUNNING');
    expect(running.executionMode).toBe('live');
    expect(running.recordsAcquired).toBe(12);
    expect(running.completeness).toBe('UNKNOWN');

    const degradedService = new IntegrationSyncService(
      { connection },
      { report: vi.fn().mockResolvedValue({ items: [{ connectionId: CONNECTION_ID, state: 'DEGRADED', localReceiptCount: 3 }] }) },
      () => ({ deploymentMode: 'test', providerExecutionMode: 'synthetic', liveProvidersAuthorized: false }),
    );
    const failed = await degradedService.triggerSync(admin, CONNECTION_ID);
    expect(failed.state).toBe('FAILED');
    expect(failed.recordsAcquired).toBe(3);

    const pendingAuthService = new IntegrationSyncService(
      { connection },
      { report: vi.fn().mockResolvedValue({ items: [{ connectionId: CONNECTION_ID, state: 'AUTHORIZATION_PENDING', localReceiptCount: null }] }) },
      () => ({ deploymentMode: 'test', providerExecutionMode: 'synthetic', liveProvidersAuthorized: false }),
    );
    const reauth = await pendingAuthService.triggerSync(admin, CONNECTION_ID);
    expect(reauth.state).toBe('REAUTHORIZATION_REQUIRED');
    expect(reauth.recordsAcquired).toBeNull();
  });
});
