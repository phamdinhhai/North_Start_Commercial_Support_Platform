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
import { InMemoryIntegrationSyncJobStore, type ConnectorSyncDispatcherPort } from '../../ports/integration-sync';
import { SourceIntegrationError, type SourceConnection, type SourceReceipt } from '../../ports/source-observation';

const CONNECTION_ID = '11111111-1111-4111-8111-111111111111';
const SECRET_TOKEN = 'pk_sync_dispatch_secret_12345678';
const SYNTHETIC_BASE = 'http://127.0.0.1:49165';
const admin: AuthContext = { workspaceId: 'ws-a', userId: 'u-admin', role: 'admin', isDemo: false };
const otherAdmin: AuthContext = { workspaceId: 'ws-b', userId: 'u-other', role: 'admin', isDemo: false };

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

  it('does not admit a sync or dispatch provider work for a scoped read-only grant', async () => {
    vi.stubEnv('PROVIDER_READ_PILOT_ALLOWLIST_JSON', JSON.stringify([{
      workspaceId: admin.workspaceId,
      connectorIds: [PANCAKE_PAGE_TOKEN_CONNECTOR_ID],
      operations: ['read'],
      expiresAt: '2099-01-01T00:00:00.000Z',
    }]));
    try {
      const connection = vi.fn().mockResolvedValue(makeConnection({
        provider: 'pancake', route: 'pancake-page-api', health: 'LIVE_READ_ONLY',
      }));
      const service = new IntegrationSyncService({ connection }, null, () => ({
        deploymentMode: 'pilot', providerExecutionMode: 'disabled', liveProvidersAuthorized: false,
      }));
      await expect(service.triggerSync(admin, CONNECTION_ID)).rejects.toMatchObject({
        code: 'PROVIDER_EXECUTION_DISABLED', status: 403,
      });
      expect(connection).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllEnvs();
    }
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
    await expect(service.triggerSync(admin, CONNECTION_ID, { syncWindowDays: 0 })).rejects.toMatchObject({ code: 'INPUT_INVALID', status: 400 });
    await expect(service.triggerSync(admin, CONNECTION_ID, { syncWindowDays: 366 })).rejects.toMatchObject({ code: 'INPUT_INVALID', status: 400 });
    await expect(service.triggerSync(admin, CONNECTION_ID, { syncWindowDays: 14.5 })).rejects.toMatchObject({ code: 'INPUT_INVALID', status: 400 });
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
    const store = new InMemoryIntegrationSyncJobStore(() => new Date('2026-12-07T10:00:00.000Z'));
    const service = new IntegrationSyncService(
      { connection },
      null,
      () => ({ deploymentMode: 'test', providerExecutionMode: 'synthetic', liveProvidersAuthorized: false }),
      () => new Date('2026-12-07T10:00:00.000Z'),
      dispatcher,
      store,
    );

    await expect(service.triggerSync(admin, CONNECTION_ID, {
      idempotencyKey: 'sync-key-unsupported',
      mode: 'initial',
    })).rejects.toMatchObject({
      code: 'SYNC_NOT_SUPPORTED',
      status: 501,
    });

    const history = await service.listJobs(admin, CONNECTION_ID);
    expect(history.items).toHaveLength(0);
  });

  it('dispatches Pancake page-access-token connections, persists structured counts, and enforces durable idempotency & conflicts', async () => {
    let currentTime = new Date('2026-12-07T10:00:00.000Z');
    const now = () => currentTime;
    const broker = new AesGcmCredentialBroker(randomBytes(32), now);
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

    let probeDone = false;
    const fetcher = vi.fn<PancakeHttpFetcher>(async (url) => {
      const parsed = new URL(url);
      const msgMatch = parsed.pathname.match(/\/conversations\/([^/]+)\/messages$/);
      if (msgMatch) {
        const convId = decodeURIComponent(msgMatch[1]!);
        return {
          status: 200,
          ok: true,
          json: async () => ({
            success: true,
            messages: [
              { id: `msg-${convId}`, page_id: 'page-sync-1', conversation_id: convId, message: convId === 'conv-1' ? 'Can bao gia' : 'Tu van giup em', inserted_at: '2026-12-07T09:00:00' },
            ],
          }),
        };
      }
      const offset = Number(parsed.searchParams.get('current_count') ?? '0');
      if (!probeDone) {
        probeDone = true;
        return { status: 200, ok: true, json: async () => ({ success: true, conversations: [] }) };
      }
      if (offset > 0) {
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

    const pancakeConnector = new PancakeTokenConnectorService(source, broker, fetcher, runtime, now);
    await pancakeConnector.validateAndConnect(admin, {
      pageId: 'page-sync-1',
      pageAccessToken: SECRET_TOKEN,
      baseUrl: SYNTHETIC_BASE,
    });

    const syncSpy = vi.spyOn(pancakeConnector, 'syncConversations');
    const dispatcher = new CompositeConnectorSyncDispatcher([
      new PancakeTokenSyncHandler(pancakeConnector, broker),
    ]);
    const store = new InMemoryIntegrationSyncJobStore(now);
    const service = new IntegrationSyncService(source, null, runtime, now, dispatcher, store);

    const first = await service.triggerSync(admin, CONNECTION_ID, { idempotencyKey: 'sync-key-1', mode: 'initial', syncWindowDays: 30 });
    expect(syncSpy).toHaveBeenCalledTimes(1);
    expect(first).toMatchObject({
      connectionId: CONNECTION_ID, workspaceId: 'ws-a', provider: 'pancake', connectorId: PANCAKE_PAGE_TOKEN_CONNECTOR_ID,
      mode: 'initial', state: 'COMPLETED', executionMode: 'synthetic', completeness: 'UNKNOWN', recordsAcquired: 2,
      attemptCount: 1, idempotentReplay: false, requestedAt: '2026-12-07T10:00:00.000Z',
      counts: { pagesProcessed: 2, recordsAcquired: 2, recordsPersisted: 2, newlyAdmitted: 2, duplicates: 0, failedRecords: 0 },
    });
    expect(JSON.stringify(first)).not.toContain(SECRET_TOKEN);

    const replay = await service.triggerSync(admin, CONNECTION_ID, { idempotencyKey: 'sync-key-1', mode: 'initial', syncWindowDays: 30 });
    expect(syncSpy).toHaveBeenCalledTimes(1);
    expect(replay.syncJobId).toBe(first.syncJobId);
    expect(replay.idempotentReplay).toBe(true);
    expect(replay.recordsAcquired).toBe(2);

    await expect(service.triggerSync(admin, CONNECTION_ID, { idempotencyKey: 'sync-key-1', mode: 'manual', syncWindowDays: 30 }))
      .rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT', status: 409 });
    await expect(service.triggerSync(admin, CONNECTION_ID, { idempotencyKey: 'sync-key-1', mode: 'initial', syncWindowDays: 7 }))
      .rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT', status: 409 });

    currentTime = new Date('2026-12-07T10:05:00.000Z');
    const second = await service.triggerSync(admin, CONNECTION_ID, { idempotencyKey: 'sync-key-2', mode: 'manual' });
    expect(syncSpy).toHaveBeenCalledTimes(2);
    expect(second.syncJobId).not.toBe(first.syncJobId);
    expect(second.counts).toEqual({
      pagesProcessed: 2, recordsAcquired: 2, recordsPersisted: 2, newlyAdmitted: 0, duplicates: 2, failedRecords: 0,
    });

    const jobList = await service.listJobs(admin, CONNECTION_ID);
    expect(jobList.items).toHaveLength(2);
    expect(jobList.items[0].syncJobId).toBe(second.syncJobId);
    expect(jobList.latestSuccessful?.syncJobId).toBe(second.syncJobId);
    expect(jobList.latestFailed).toBeNull();

    // Cross-workspace GET isolation -> 404
    await expect(service.getJob(otherAdmin, first.syncJobId)).rejects.toMatchObject({
      code: 'SYNC_JOB_NOT_FOUND',
      status: 404,
    });
    await expect(service.listJobs(otherAdmin, CONNECTION_ID)).rejects.toMatchObject({
      code: 'CONNECTION_NOT_FOUND',
      status: 404,
    });
  });

  it('does not let historical DEGRADED or BLOCKED stream health suppress a fresh retry sync (§7)', async () => {
    const connection = vi.fn().mockResolvedValue(makeConnection({
      provider: 'pancake',
      route: 'pancake-synthetic',
      delivery: { receiptCount: 99, quarantineCount: 0, lastReceiptAt: '2026-12-06T00:00:00.000Z' },
    }));
    const dispatch = vi.fn<ConnectorSyncDispatcherPort['dispatch']>().mockResolvedValue({
      connectorId: PANCAKE_PAGE_TOKEN_CONNECTOR_ID,
      state: 'COMPLETED',
      recordsAcquired: 3,
      counts: {
        pagesProcessed: 1,
        recordsAcquired: 3,
        recordsPersisted: 3,
        newlyAdmitted: 1,
        duplicates: 2,
        failedRecords: 0,
      },
      completeness: 'UNKNOWN',
      nextAction: 'Đã đồng bộ 1 bản ghi hội thoại mới từ Pancake.',
    });

    for (const historicalState of ['DEGRADED', 'BLOCKED'] as const) {
      const store = new InMemoryIntegrationSyncJobStore(() => new Date('2026-12-07T11:00:00.000Z'));
      const service = new IntegrationSyncService(
        { connection },
        { report: vi.fn().mockResolvedValue({ items: [{ connectionId: CONNECTION_ID, state: historicalState, localReceiptCount: 99 }] }) },
        () => ({ deploymentMode: 'test', providerExecutionMode: 'synthetic', liveProvidersAuthorized: false }),
        () => new Date('2026-12-07T11:00:00.000Z'),
        { dispatch },
        store,
      );

      const result = await service.triggerSync(admin, CONNECTION_ID, { mode: 'manual' });
      expect(result.state).toBe('COMPLETED');
      // Must reflect THIS execution's count (3), NEVER historical receipt count (99)
      expect(result.recordsAcquired).toBe(3);
      expect(result.counts?.newlyAdmitted).toBe(1);
      expect(result.counts?.duplicates).toBe(2);
    }
    expect(dispatch).toHaveBeenCalledTimes(2);
  });

  it('reuses an active unexpired RUNNING job instead of launching duplicate concurrent work', async () => {
    let currentTime = new Date('2026-12-07T12:00:00.000Z');
    const now = () => currentTime;
    const store = new InMemoryIntegrationSyncJobStore(now);

    const created = await store.createOrReplayJob({
      workspaceId: admin.workspaceId,
      connectionId: CONNECTION_ID,
      provider: 'pancake',
      mode: 'manual',
      executionMode: 'synthetic',
      idempotencyKey: 'in-flight-1',
      requestFingerprint: 'fp-1',
      requestedBy: admin.userId,
    });
    const lease = await store.claimLease(admin.workspaceId, created.job.syncJobId, 'worker-1', 60_000);
    expect(lease).not.toBeNull();

    const dispatch = vi.fn();
    const service = new IntegrationSyncService(
      { connection: vi.fn().mockResolvedValue(makeConnection({ provider: 'pancake', route: 'pancake-synthetic' })) },
      null,
      () => ({ deploymentMode: 'test', providerExecutionMode: 'synthetic', liveProvidersAuthorized: false }),
      now,
      { dispatch },
      store,
    );

    const concurrent = await service.triggerSync(admin, CONNECTION_ID, {
      idempotencyKey: 'in-flight-2',
      mode: 'manual',
    });
    expect(concurrent.syncJobId).toBe(created.job.syncJobId);
    expect(concurrent.state).toBe('RUNNING');
    expect(concurrent.idempotentReplay).toBe(true);
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('enforces stale worker lease fencing and supports crash recovery via recoverExpiredLeases', async () => {
    let currentTime = new Date('2026-12-07T12:00:00.000Z');
    const now = () => currentTime;
    const store = new InMemoryIntegrationSyncJobStore(now);

    const { job } = await store.createOrReplayJob({
      workspaceId: admin.workspaceId,
      connectionId: CONNECTION_ID,
      provider: 'pancake',
      mode: 'initial',
      executionMode: 'synthetic',
      idempotencyKey: 'crash-1',
      requestFingerprint: 'fp-crash',
      requestedBy: admin.userId,
    });

    const lease1 = await store.claimLease(admin.workspaceId, job.syncJobId, 'worker-1', 10_000);
    expect(lease1?.job.attemptCount).toBe(1);
    // Active lease blocks a second worker from stealing it
    expect(await store.claimLease(admin.workspaceId, job.syncJobId, 'worker-2', 10_000)).toBeNull();

    // Advance clock past lease expiration -> crash recovery moves to RETRY_SCHEDULED
    currentTime = new Date('2026-12-07T12:00:20.000Z');
    const recovered = await store.recoverExpiredLeases(currentTime);
    expect(recovered).toHaveLength(1);
    expect(recovered[0].state).toBe('RETRY_SCHEDULED');
    expect(recovered[0].errorCode).toBe('LEASE_EXPIRED');

    // Stale worker-1 attempts to complete with expired lease token -> 409 SYNC_LEASE_CONFLICT
    await expect(store.completeJob(admin.workspaceId, job.syncJobId, lease1!.leaseToken, {
      state: 'COMPLETED',
      counts: { pagesProcessed: 1, recordsAcquired: 1, recordsPersisted: 1, newlyAdmitted: 1, duplicates: 0, failedRecords: 0 },
      nextAction: 'stale write',
    })).rejects.toMatchObject({ code: 'SYNC_LEASE_CONFLICT', status: 409 });

    // Worker-2 claims the recovered job and finishes cleanly
    const lease2 = await store.claimLease(admin.workspaceId, job.syncJobId, 'worker-2', 30_000);
    expect(lease2?.job.attemptCount).toBe(2);
    const done = await store.completeJob(admin.workspaceId, job.syncJobId, lease2!.leaseToken, {
      state: 'COMPLETED',
      counts: { pagesProcessed: 1, recordsAcquired: 5, recordsPersisted: 5, newlyAdmitted: 5, duplicates: 0, failedRecords: 0 },
      nextAction: 'Recovered and completed.',
    });
    expect(done.state).toBe('COMPLETED');
    expect(done.attemptCount).toBe(2);
    expect(done.counts.recordsAcquired).toBe(5);
  });

  it('renews an active lease via heartbeat so long-running TikTok/Pancake syncs do not expire mid-flight', async () => {
    let currentTime = new Date('2026-12-22T06:00:00.000Z');
    const now = () => currentTime;
    const store = new InMemoryIntegrationSyncJobStore(now);

    const { job } = await store.createOrReplayJob({
      workspaceId: admin.workspaceId,
      connectionId: CONNECTION_ID,
      provider: 'tiktok_ads',
      mode: 'initial',
      executionMode: 'live',
      idempotencyKey: 'heartbeat-1',
      requestFingerprint: 'fp-heartbeat',
      requestedBy: admin.userId,
    });

    const lease = await store.claimLease(admin.workspaceId, job.syncJobId, 'worker-hb', 60_000);
    expect(lease).not.toBeNull();

    // Advance 45s and renew lease by 60s -> new expiry at +105s
    currentTime = new Date('2026-12-22T06:00:45.000Z');
    expect(await store.renewLease(admin.workspaceId, job.syncJobId, lease!.leaseToken, 60_000)).toBe('2026-12-22T06:01:45.000Z');

    // At +90s (past original 60s expiry, inside renewed 105s window) lease must remain intact
    currentTime = new Date('2026-12-22T06:01:30.000Z');
    expect(await store.recoverExpiredLeases(currentTime)).toHaveLength(0);

    // Wrong lease token cannot renew
    expect(await store.renewLease(admin.workspaceId, job.syncJobId, 'wrong-token', 60_000)).toBeNull();

    // Completing job succeeds with original lease token
    const done = await store.completeJob(admin.workspaceId, job.syncJobId, lease!.leaseToken, {
      state: 'COMPLETED',
      counts: { pagesProcessed: 4, recordsAcquired: 2500, recordsPersisted: 2500, newlyAdmitted: 2500, duplicates: 0, failedRecords: 0 },
      nextAction: 'Completed without lease conflict.',
    });
    expect(done.state).toBe('COMPLETED');
    expect(done.counts.recordsAcquired).toBe(2500);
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

  it('maps revoked Pancake token errors to 409 REAUTHORIZATION_REQUIRED and records durable job failure', async () => {
    const fixedDate = new Date('2026-12-07T10:00:00.000Z');
    const broker = new AesGcmCredentialBroker(randomBytes(32), () => fixedDate);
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
    const store = new InMemoryIntegrationSyncJobStore(() => fixedDate);
    const service = new IntegrationSyncService(
      { connection: vi.fn().mockResolvedValue(makeConnection({ provider: 'pancake', route: 'pancake-synthetic', pageId: 'page-1' })) },
      null,
      () => ({ deploymentMode: 'test', providerExecutionMode: 'synthetic', liveProvidersAuthorized: false }),
      () => fixedDate,
      dispatcher,
      store,
    );

    await expect(service.triggerSync(admin, CONNECTION_ID, { mode: 'manual' })).rejects.toMatchObject({
      code: 'REAUTHORIZATION_REQUIRED',
      status: 409,
    });

    const jobs = await service.listJobs(admin, CONNECTION_ID);
    expect(jobs.items).toHaveLength(1);
    expect(jobs.items[0].state).toBe('REAUTHORIZATION_REQUIRED');
    expect(jobs.items[0].errorCode).toBe('REAUTHORIZATION_REQUIRED');
    expect(jobs.latestFailed?.syncJobId).toBe(jobs.items[0].syncJobId);
  });
});
