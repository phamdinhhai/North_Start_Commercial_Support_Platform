import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AuthContext } from '../../ports/auth';
import type { ConnectorCredentialMetadata } from '../../ports/connector-credential-bundle';
import {
  InMemoryIntegrationSyncJobStore,
  IntegrationSyncError,
  type ConnectorSyncDispatcherPort,
} from '../../ports/integration-sync';
import {
  InMemoryIntegrationSyncScheduleStore,
  REAUTH_PAUSE_REASON,
} from '../../ports/integration-sync-schedule';
import type { SourceConnection } from '../../ports/source-observation';
import { PROVIDER_READ_PILOT_ALLOWLIST_ENV, type ScopedReadPilotEntry } from './provider-scoped-activation';
import { RecurringSyncWorkerService } from './recurring-sync-worker.service';

const CONN_A = '11111111-1111-4111-8111-111111111111';
const CONN_B = '22222222-2222-4222-8222-222222222222';
const ADMIN_CTX: AuthContext = { workspaceId: 'ws-ops', userId: 'admin-user-1', role: 'admin', isDemo: false };

const makeConn = (id: string, status: 'active' | 'revoked' = 'active'): SourceConnection => ({
  id,
  workspaceId: 'ws-ops',
  provider: 'pancake',
  route: 'pancake-page-api',
  pageId: `page-${id.slice(0, 4)}`,
  status,
  health: 'LIVE_READ_ONLY',
});

const makeCredMeta = (
  connectionId: string,
  state: ConnectorCredentialMetadata['state'] = 'active',
  expiresAt: string | null = null,
): ConnectorCredentialMetadata => ({
  workspaceId: 'ws-ops',
  connectionId,
  connectorId: 'pancake-page-token-api',
  authStrategy: 'page-access-token',
  resourceId: `page-${connectionId.slice(0, 4)}`,
  credentialVersion: 1,
  state,
  allowedCapabilities: ['read', 'validate', 'sync'],
  allowedExecutionModes: ['live'],
  createdAt: '2026-12-07T09:00:00.000Z',
  rotatedAt: '2026-12-07T09:00:00.000Z',
  revokedAt: state === 'revoked' ? '2026-12-07T09:30:00.000Z' : null,
  expiresAt,
  keyId: 'k1',
  algorithmVersion: 'aes-256-gcm-v1',
});

describe('RecurringSyncWorkerService', () => {
  describe('ECD-02 scoped worker admission', () => {
    const workerId = 'ops-worker-1';
    const connectorId = 'pancake-page-token-api';
    const tickAt = '2026-12-11T10:00:00.000Z';
    const expiresAt = '2026-12-11T11:00:00.000Z';
    const grant: ScopedReadPilotEntry = {
      workspaceId: ADMIN_CTX.workspaceId,
      connectorIds: [connectorId],
      operations: ['sync'],
      expiresAt,
    };

    afterEach(() => vi.unstubAllEnvs());

    async function setup(options: {
      grants?: readonly ScopedReadPilotEntry[];
      deploymentMode?: 'pilot' | 'sandbox';
      credential?: ConnectorCredentialMetadata;
    } = {}) {
      vi.stubEnv(PROVIDER_READ_PILOT_ALLOWLIST_ENV, JSON.stringify(options.grants ?? [grant]));
      const clock = () => new Date(tickAt);
      const schedules = new InMemoryIntegrationSyncScheduleStore(clock);
      const jobs = new InMemoryIntegrationSyncJobStore(clock);
      const connection = makeConn(CONN_A);
      const loadConnection = vi.fn().mockResolvedValue(connection);
      const inspect = vi.fn().mockResolvedValue(options.credential ?? makeCredMeta(CONN_A, 'active', expiresAt));
      const canHandle = vi.fn().mockResolvedValue(true);
      const dispatch = vi.fn<ConnectorSyncDispatcherPort['dispatch']>().mockResolvedValue({
        connectorId, state: 'COMPLETED', recordsAcquired: 1, credentialVersion: 1, nextAction: 'Sync complete.',
      });
      const due = await schedules.upsertSchedule({
        workspaceId: ADMIN_CTX.workspaceId, connectionId: CONN_A, connectorId, intervalSeconds: 300,
        managedActorId: ADMIN_CTX.userId, actorId: ADMIN_CTX.userId,
        enabled: true, nextRunAt: '2026-12-11T09:59:00.000Z',
      });
      const service = new RecurringSyncWorkerService(
        { connection: loadConnection }, { canHandle, dispatch }, jobs, schedules, { inspect },
        () => ({ deploymentMode: options.deploymentMode ?? 'pilot', providerExecutionMode: 'disabled', liveProvidersAuthorized: false }),
        clock,
      );
      return {
        tick: () => service.runTick(workerId), connection, loadConnection, inspect, canHandle, dispatch,
        claimDue: vi.spyOn(schedules, 'claimDueSchedules'), due,
        schedule: () => schedules.getSchedule(ADMIN_CTX.workspaceId, CONN_A),
        jobs: async () => (await jobs.listConnectionJobs(ADMIN_CTX.workspaceId, CONN_A)).items,
      };
    }

    it('dispatches exactly one live scheduled job for a matching active sync grant', async () => {
      const worker = await setup();
      expect(await worker.tick()).toMatchObject({ claimedSchedules: 1, completed: 1, skipped: 0 });
      expect(worker.inspect.mock.calls).toEqual([[ADMIN_CTX, CONN_A], [ADMIN_CTX, CONN_A]]);
      expect(worker.dispatch).toHaveBeenCalledExactlyOnceWith(
        ADMIN_CTX, worker.connection, { mode: 'scheduled', executionMode: 'live', expectedConnectorId: connectorId },
      );
      const jobs = await worker.jobs();
      expect(jobs).toMatchObject([{
        connectionId: CONN_A, connectorId, executionMode: 'live', mode: 'scheduled',
        state: 'COMPLETED', credentialVersion: 1, requestedBy: `worker:${workerId}`,
      }]);
      expect(await worker.schedule()).toMatchObject({ lastJobId: jobs[0].syncJobId, lastRunAt: tickAt });
    });

    it('does not dispatch when the credential version changes after job claim', async () => {
      const worker = await setup();
      worker.inspect.mockResolvedValueOnce(makeCredMeta(CONN_A))
        .mockResolvedValueOnce({ ...makeCredMeta(CONN_A), credentialVersion: 2 });
      expect(await worker.tick()).toMatchObject({ claimedSchedules: 1, completed: 0, skipped: 1 });
      expect(worker.dispatch).not.toHaveBeenCalled();
      expect(await worker.jobs()).toMatchObject([{ state: 'FAILED', errorCode: 'SCHEDULE_AUTHORITY_CHANGED' }]);
    });

    it.each([
      { name: 'read without sync', grants: [{ ...grant, operations: ['read'] }] },
      { name: 'grant expiring at tick time', grants: [{ ...grant, expiresAt: tickAt }] },
      { name: 'hard-disabled pilot with no grants', grants: [] },
    ] satisfies { name: string; grants: readonly ScopedReadPilotEntry[] }[])(
      'does not claim due work for $name', async ({ grants }) => {
        const worker = await setup({ grants });
        expect(await worker.tick()).toMatchObject({ claimedSchedules: 0, completed: 0 });
        expect(worker.claimDue).not.toHaveBeenCalled();
        expect(worker.dispatch).not.toHaveBeenCalled();
        expect(await worker.jobs()).toEqual([]);
        expect(await worker.schedule()).toEqual(worker.due);
      },
    );

    it.each([
      { name: 'wrong connector', grants: [{ ...grant, connectorIds: ['meta-ads-oauth'] }] },
      { name: 'wrong workspace', grants: [{ ...grant, workspaceId: 'ws-other' }] },
      { name: 'sandbox runtime despite a matching grant', deploymentMode: 'sandbox' as const },
    ])('skips claimed work with $name before loading provider metadata', async (options) => {
      const worker = await setup(options);
      expect(await worker.tick()).toMatchObject({ claimedSchedules: 1, completed: 0, skipped: 1 });
      expect(worker.loadConnection).not.toHaveBeenCalled();
      expect(worker.inspect).not.toHaveBeenCalled();
      expect(worker.canHandle).not.toHaveBeenCalled();
      expect(worker.dispatch).not.toHaveBeenCalled();
      expect(await worker.jobs()).toEqual([]);
    });

    it.each([
      ['revoked', makeCredMeta(CONN_A, 'revoked', expiresAt)],
      ['expired', makeCredMeta(CONN_A, 'active', tickAt)],
    ] as const)('pauses due work when the credential is %s despite a valid grant', async (_case, credential) => {
      const worker = await setup({ credential });
      expect(await worker.tick()).toMatchObject({ claimedSchedules: 1, completed: 0, pausedForReauth: 1 });
      expect(worker.inspect).toHaveBeenCalledExactlyOnceWith(ADMIN_CTX, CONN_A);
      expect(worker.canHandle).not.toHaveBeenCalled();
      expect(worker.dispatch).not.toHaveBeenCalled();
      expect(await worker.jobs()).toEqual([]);
      expect(await worker.schedule()).toMatchObject({ paused: true, pauseReason: REAUTH_PAUSE_REASON });
    });
  });

  it('executes due scheduled sync cleanly after human admin logs out, and recovers expired leases', async () => {
    let clock = new Date('2026-12-07T10:00:00.000Z');
    const activeSessions = new Set<string>(['admin-browser-session-1']);
    const jobStore = new InMemoryIntegrationSyncJobStore(() => clock);
    const scheduleStore = new InMemoryIntegrationSyncScheduleStore(() => clock);
    const connA = makeConn(CONN_A);
    const dispatcher: ConnectorSyncDispatcherPort = {
      canHandle: vi.fn().mockResolvedValue(true),
      dispatch: vi.fn().mockResolvedValue({
        connectorId: 'pancake-page-token-api',
        state: 'COMPLETED',
        recordsAcquired: 5,
        completeness: 'UNKNOWN',
        nextAction: 'Đã đồng bộ định kỳ 5 hội thoại.',
      }),
    };

    const service = new RecurringSyncWorkerService(
      { connection: vi.fn().mockResolvedValue(connA) },
      dispatcher,
      jobStore,
      scheduleStore,
      { inspect: vi.fn().mockResolvedValue(makeCredMeta(CONN_A, 'active')) },
      () => ({ deploymentMode: 'development', providerExecutionMode: 'live', liveProvidersAuthorized: true }),
      () => clock,
    );

    // Admin sets schedule while logged in
    await service.upsertSchedule(ADMIN_CTX, CONN_A, {
      connectorId: 'pancake-page-token-api',
      intervalSeconds: 300,
    });

    // Seed an expired RUNNING job on CONN_B to prove recoverExpiredLeases runs on tick
    const crashed = await jobStore.createOrReplayJob({
      workspaceId: 'ws-ops',
      connectionId: CONN_B,
      provider: 'pancake',
      connectorId: 'pancake-page-token-api',
      mode: 'scheduled',
      executionMode: 'live',
      requestFingerprint: 'fp-crashed',
      requestedBy: 'worker:crashed',
    });
    await jobStore.claimLease('ws-ops', crashed.job.syncJobId, 'worker:crashed', 5_000);

    // Human admin logs out completely
    activeSessions.clear();
    expect(activeSessions.size).toBe(0);

    // Advance clock past expired lease; schedule is due
    clock = new Date('2026-12-07T10:00:10.000Z');
    const summary = await service.runTick('ops-worker-1');

    expect(summary.recoveredLeases).toBe(1);
    expect(summary.claimedSchedules).toBe(1);
    expect(summary.completed).toBe(1);
    expect(summary.failed).toBe(0);
    expect(summary.pausedForReauth).toBe(0);

    const recoveredJob = await jobStore.getJob('ws-ops', crashed.job.syncJobId);
    expect(recoveredJob?.state).toBe('RETRY_SCHEDULED');
    expect(recoveredJob?.errorCode).toBe('LEASE_EXPIRED');

    const updatedSchedule = await scheduleStore.getSchedule('ws-ops', CONN_A);
    expect(updatedSchedule?.consecutiveFailures).toBe(0);
    expect(updatedSchedule?.lastJobId).not.toBeNull();
    expect(Date.parse(updatedSchedule!.nextRunAt)).toBe(clock.getTime() + 300 * 1000);

    const jobs = await jobStore.listConnectionJobs('ws-ops', CONN_A);
    expect(jobs.items).toHaveLength(1);
    expect(jobs.items[0].mode).toBe('scheduled');
    expect(jobs.items[0].state).toBe('COMPLETED');
    expect(jobs.items[0].requestedBy).toBe('worker:ops-worker-1');
  });

  it('auto-pauses with REAUTHORIZATION_REQUIRED when credential is revoked or connection is revoked', async () => {
    const clock = new Date('2026-12-07T11:00:00.000Z');
    const jobStore = new InMemoryIntegrationSyncJobStore(() => clock);
    const scheduleStore = new InMemoryIntegrationSyncScheduleStore(() => clock);
    const dispatchSpy = vi.fn();

    const service = new RecurringSyncWorkerService(
      {
        connection: vi.fn().mockImplementation(async (_ctx, id) =>
          id === CONN_A ? makeConn(CONN_A, 'active') : makeConn(CONN_B, 'revoked'),
        ),
      },
      { canHandle: vi.fn().mockResolvedValue(true), dispatch: dispatchSpy },
      jobStore,
      scheduleStore,
      {
        inspect: vi.fn().mockImplementation(async (_ctx, id) =>
          id === CONN_A ? makeCredMeta(CONN_A, 'revoked') : makeCredMeta(CONN_B, 'active'),
        ),
      },
      () => ({ deploymentMode: 'development', providerExecutionMode: 'live', liveProvidersAuthorized: true }),
      () => clock,
    );

    await scheduleStore.upsertSchedule({
      workspaceId: 'ws-ops', connectionId: CONN_A, connectorId: 'pancake-page-token-api',
      intervalSeconds: 300, managedActorId: ADMIN_CTX.userId, actorId: ADMIN_CTX.userId,
    });
    await scheduleStore.upsertSchedule({
      workspaceId: 'ws-ops', connectionId: CONN_B, connectorId: 'pancake-page-token-api',
      intervalSeconds: 300, managedActorId: ADMIN_CTX.userId, actorId: ADMIN_CTX.userId,
    });

    const summary = await service.runTick('ops-worker-2');
    expect(summary.claimedSchedules).toBe(2);
    expect(summary.pausedForReauth).toBe(2);
    expect(dispatchSpy).not.toHaveBeenCalled();

    const schedA = await scheduleStore.getSchedule('ws-ops', CONN_A);
    const schedB = await scheduleStore.getSchedule('ws-ops', CONN_B);
    expect(schedA?.paused).toBe(true);
    expect(schedA?.pauseReason).toBe(REAUTH_PAUSE_REASON);
    expect(schedB?.paused).toBe(true);
    expect(schedB?.pauseReason).toBe(REAUTH_PAUSE_REASON);
  });

  it('isolates per-connection failures so one failing connection never crashes the tick loop and applies exponential backoff', async () => {
    const clock = new Date('2026-12-07T12:00:00.000Z');
    const jobStore = new InMemoryIntegrationSyncJobStore(() => clock);
    const scheduleStore = new InMemoryIntegrationSyncScheduleStore(() => clock);

    const dispatcher: ConnectorSyncDispatcherPort = {
      canHandle: vi.fn().mockResolvedValue(true),
      dispatch: vi.fn().mockImplementation(async (_ctx, conn) => {
        if (conn.id === CONN_A) {
          throw new IntegrationSyncError('SYNC_UNAVAILABLE', 503, 'Upstream timeout');
        }
        return {
          connectorId: 'pancake-page-token-api',
          state: 'COMPLETED',
          recordsAcquired: 1,
          completeness: 'UNKNOWN',
          nextAction: 'OK',
        };
      }),
    };

    const service = new RecurringSyncWorkerService(
      { connection: vi.fn().mockImplementation(async (_ctx, id) => makeConn(id, 'active')) },
      dispatcher,
      jobStore,
      scheduleStore,
      { inspect: vi.fn().mockImplementation(async (_ctx, id) => makeCredMeta(id, 'active')) },
      () => ({ deploymentMode: 'development', providerExecutionMode: 'live', liveProvidersAuthorized: true }),
      () => clock,
    );

    await scheduleStore.upsertSchedule({
      workspaceId: 'ws-ops', connectionId: CONN_A, connectorId: 'pancake-page-token-api',
      intervalSeconds: 120, maxBackoffSeconds: 600, managedActorId: ADMIN_CTX.userId, actorId: ADMIN_CTX.userId,
    });
    await scheduleStore.upsertSchedule({
      workspaceId: 'ws-ops', connectionId: CONN_B, connectorId: 'pancake-page-token-api',
      intervalSeconds: 120, maxBackoffSeconds: 600, managedActorId: ADMIN_CTX.userId, actorId: ADMIN_CTX.userId,
    });

    const summary = await service.runTick('ops-worker-3');
    expect(summary.claimedSchedules).toBe(2);
    expect(summary.failed).toBe(1);
    expect(summary.completed).toBe(1);

    const schedA = await scheduleStore.getSchedule('ws-ops', CONN_A);
    expect(schedA?.consecutiveFailures).toBe(1);
    expect(Date.parse(schedA!.nextRunAt)).toBe(clock.getTime() + 240 * 1000);
    expect(schedA?.paused).toBe(false);

    const schedB = await scheduleStore.getSchedule('ws-ops', CONN_B);
    expect(schedB?.consecutiveFailures).toBe(0);
    expect(Date.parse(schedB!.nextRunAt)).toBe(clock.getTime() + 120 * 1000);
  });

  it('skips claiming schedules when provider execution mode is disabled', async () => {
    const scheduleStore = new InMemoryIntegrationSyncScheduleStore();
    await scheduleStore.upsertSchedule({
      workspaceId: 'ws-ops', connectionId: CONN_A, connectorId: 'pancake-page-token-api',
      intervalSeconds: 120, managedActorId: ADMIN_CTX.userId, actorId: ADMIN_CTX.userId,
    });

    const service = new RecurringSyncWorkerService(
      { connection: vi.fn().mockResolvedValue(makeConn(CONN_A)) },
      { dispatch: vi.fn() },
      new InMemoryIntegrationSyncJobStore(),
      scheduleStore,
      null,
      () => ({ deploymentMode: 'development', providerExecutionMode: 'disabled', liveProvidersAuthorized: false }),
    );

    const summary = await service.runTick('ops-worker-4');
    expect(summary.claimedSchedules).toBe(0);
    expect(summary.completed).toBe(0);
  });
});
