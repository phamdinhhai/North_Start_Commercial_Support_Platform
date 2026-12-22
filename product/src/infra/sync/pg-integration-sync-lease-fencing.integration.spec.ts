import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AuthContext } from '../../ports/auth';
import type { ConnectorSyncDispatcherPort } from '../../ports/integration-sync';
import { IntegrationSyncService } from '../../application/integration/integration-sync.service';
import { RecurringSyncWorkerService } from '../../application/integration/recurring-sync-worker.service';
import { PgMembershipStore } from '../membership/pg-membership.store';
import { Migrator, loadMigrations } from '../postgres/migrator';
import { PostgresService } from '../postgres/postgres.service';
import { PgSourceIntegrationStore } from '../source-integration/pg-source-integration.store';
import { PgIntegrationSyncJobStore } from './pg-integration-sync-job.store';
import { PgIntegrationSyncScheduleStore } from './pg-integration-sync-schedule.store';

const suite = process.env.TEST_DATABASE_URL ? describe : describe.skip;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

suite('PG16 Sync Lease Heartbeat, Stale Worker Fencing & Recovery (Losa247 Sec 2)', () => {
  const workspaceId = `sync-fencing-${randomUUID().slice(0, 8)}`;
  const foreignWorkspaceId = `sync-fencing-other-${randomUUID().slice(0, 8)}`;
  let db: PostgresService;
  let source: PgSourceIntegrationStore;
  let adminCtx: AuthContext;
  const connReader = {
    connection: async (ctx: AuthContext, id: string) => {
      const found = await source.getConnection(ctx.workspaceId, id);
      if (!found) throw new Error('CONNECTION_NOT_FOUND');
      return found;
    },
  };

  const syntheticRuntime = () => ({
    deploymentMode: 'development' as const,
    providerExecutionMode: 'synthetic' as const,
    liveProvidersAuthorized: false,
  });

  beforeAll(async () => {
    db = new PostgresService({ connectionString: process.env.TEST_DATABASE_URL, max: 6 });
    await new Migrator(db, loadMigrations()).up();
    await db.query('INSERT INTO workspace (id, name) VALUES ($1, $1), ($2, $2)', [workspaceId, foreignWorkspaceId]);
    const members = new PgMembershipStore(db);
    const admin = await members.grant({
      workspaceId,
      issuer: 'https://fixture.invalid',
      subject: 'fencing-admin',
      baseRole: 'admin',
    });
    adminCtx = { workspaceId, userId: admin.userId, role: 'admin', isDemo: false };
    source = new PgSourceIntegrationStore(db);
  }, 60_000);

  afterAll(async () => {
    await db?.onModuleDestroy();
  });

  it('renews lease across multiple heartbeat intervals so long-running TikTok/Pancake sync survives recoverExpiredLeases and enforces workspace/token matching', async () => {
    const conn = await source.createConnection(adminCtx, {
      provider: 'tiktok-ads',
      route: 'tiktok-ads-live',
      pageId: `adv_${randomUUID().slice(0, 8)}`,
    });
    const jobStore = new PgIntegrationSyncJobStore(db);
    let renewCount = 0;
    const origRenew = jobStore.renewLease.bind(jobStore);
    jobStore.renewLease = async (wsId, jId, tok, ttl) => {
      const res = await origRenew(wsId, jId, tok, ttl);
      if (res) renewCount += 1;
      return res;
    };

    let activeJobId = '';
    const dispatcher: ConnectorSyncDispatcherPort = {
      resolveConnectorId: async () => 'tiktok-ads-mcp',
      dispatch: async () => {
        // Run longer than leaseTtlMs (240ms) across multiple heartbeat ticks (80ms)
        await sleep(160);
        // Periodic recovery sweep MUST NOT expire an actively renewed lease
        const swept1 = await jobStore.recoverExpiredLeases(new Date());
        const listed = await jobStore.listConnectionJobs(workspaceId, conn.id, 1);
        activeJobId = listed.items[0]!.syncJobId;
        expect(swept1.some((j) => j.syncJobId === activeJobId)).toBe(false);

        // Wrong workspace or wrong token MUST fail renewLease atomically
        expect(await origRenew(foreignWorkspaceId, activeJobId, 'wrong-token', 500)).toBeNull();
        expect(await origRenew(workspaceId, activeJobId, 'wrong-token', 500)).toBeNull();

        await sleep(220);
        const swept2 = await jobStore.recoverExpiredLeases(new Date());
        expect(swept2.some((j) => j.syncJobId === activeJobId)).toBe(false);

        return {
          connectorId: 'tiktok-ads-mcp',
          state: 'COMPLETED',
          recordsAcquired: 1200,
          completeness: 'COMPLETE',
          counts: {
            pagesProcessed: 12,
            recordsAcquired: 1200,
            recordsPersisted: 1200,
            newlyAdmitted: 1200,
            duplicates: 0,
            failedRecords: 0,
          },
          nextAction: 'Đã hoàn tất đồng bộ đa trang sau nhiều chu kỳ heartbeat.',
        };
      },
    };

    const svc = new IntegrationSyncService(
      connReader,
      null,
      syntheticRuntime,
      () => new Date(),
      dispatcher,
      jobStore,
      'worker-heartbeat-ok',
      240,
    );

    const res = await svc.triggerSync(adminCtx, conn.id, { mode: 'manual', idempotencyKey: `hb-${randomUUID().slice(0, 8)}` });
    expect(res.state).toBe('COMPLETED');
    expect(res.counts?.recordsPersisted).toBe(1200);
    expect(renewCount).toBeGreaterThanOrEqual(2);
  });

  it('fences a stale manual worker when its lease is stolen/expired mid-flight and allows Worker-2 to recover and complete cleanly', async () => {
    const conn = await source.createConnection(adminCtx, {
      provider: 'pancake',
      route: 'pancake-page-api',
      pageId: `ttm_${randomUUID().slice(0, 8)}`,
    });
    const jobStore = new PgIntegrationSyncJobStore(db);

    let capturedJobId = '';
    const staleDispatcher: ConnectorSyncDispatcherPort = {
      resolveConnectorId: async () => 'pancake-page-token-api',
      dispatch: async () => {
        const listed = await jobStore.listConnectionJobs(workspaceId, conn.id, 1);
        capturedJobId = listed.items[0]!.syncJobId;
        // Simulate lease expiration + takeover by another worker while Worker-1 is hung
        await db.query(
          `UPDATE integration_sync_job
              SET lease_until = now() - interval '10 seconds'
            WHERE workspace_id = $1 AND id = $2::uuid`,
          [workspaceId, capturedJobId],
        );
        const recovered = await jobStore.recoverExpiredLeases(new Date());
        expect(recovered.some((j) => j.syncJobId === capturedJobId && j.errorCode === 'LEASE_EXPIRED')).toBe(true);

        // Wait for Worker-1 heartbeat to detect renewLease === null
        await sleep(160);
        return {
          connectorId: 'pancake-page-token-api',
          state: 'COMPLETED',
          recordsAcquired: 9999,
          nextAction: 'STALE WORKER RESULT MUST NEVER BE COMMITTED',
        };
      },
    };

    const worker1 = new IntegrationSyncService(
      connReader,
      null,
      syntheticRuntime,
      () => new Date(),
      staleDispatcher,
      jobStore,
      'worker-1-stale',
      180,
    );

    await expect(
      worker1.triggerSync(adminCtx, conn.id, { mode: 'manual', idempotencyKey: `fence-${randomUUID().slice(0, 8)}` }),
    ).rejects.toMatchObject({ code: 'SYNC_LEASE_CONFLICT', status: 409 });

    // Stale result 9999 MUST NOT have been written to PG
    const afterFencing = await jobStore.getJob(workspaceId, capturedJobId);
    expect(afterFencing?.state).toBe('RETRY_SCHEDULED');
    expect(afterFencing?.counts.recordsPersisted).not.toBe(9999);

    // Worker-2 claims the recovered job (simulating process restart with a fresh store instance) and completes idempotently
    const freshStore = new PgIntegrationSyncJobStore(db);
    const lease2 = await freshStore.claimLease(workspaceId, capturedJobId, 'worker-2-recovery', 30_000);
    expect(lease2).not.toBeNull();
    expect(lease2!.job.attemptCount).toBe(2);
    const done = await freshStore.completeJob(workspaceId, capturedJobId, lease2!.leaseToken, {
      state: 'COMPLETED',
      connectorId: 'pancake-page-token-api',
      counts: {
        pagesProcessed: 4,
        recordsAcquired: 150,
        recordsPersisted: 150,
        newlyAdmitted: 120,
        duplicates: 30,
        failedRecords: 0,
      },
      completeness: 'PARTIAL',
      nextAction: 'Worker-2 phục hồi checkpoint và hoàn tất an toàn.',
    });
    expect(done.state).toBe('COMPLETED');
    expect(done.counts.newlyAdmitted).toBe(120);
    expect(done.counts.duplicates).toBe(30);
  });

  it('prevents recurring worker lease loss from poisoning schedule failure backoff or reauth state', async () => {
    const conn = await source.createConnection(adminCtx, {
      provider: 'tiktok-ads',
      route: 'tiktok-ads-live',
      pageId: `adv_sched_${randomUUID().slice(0, 8)}`,
    });
    const jobStore = new PgIntegrationSyncJobStore(db);
    const schedStore = new PgIntegrationSyncScheduleStore(db);

    const dispatcher: ConnectorSyncDispatcherPort = {
      resolveConnectorId: async () => 'tiktok-ads-mcp',
      dispatch: async () => {
        const listed = await jobStore.listConnectionJobs(workspaceId, conn.id, 1);
        const jId = listed.items[0]!.syncJobId;
        await db.query(
          `UPDATE integration_sync_job
              SET lease_until = now() - interval '10 seconds'
            WHERE workspace_id = $1 AND id = $2::uuid`,
          [workspaceId, jId],
        );
        await jobStore.recoverExpiredLeases(new Date());
        await sleep(140);
        return {
          connectorId: 'tiktok-ads-mcp',
          state: 'COMPLETED',
          recordsAcquired: 777,
          nextAction: 'Stale scheduled result',
        };
      },
    };

    const worker = new RecurringSyncWorkerService(
      connReader,
      dispatcher,
      jobStore,
      schedStore,
      null,
      syntheticRuntime,
      () => new Date(),
      180,
    );

    await worker.upsertSchedule(adminCtx, conn.id, {
      connectorId: 'tiktok-ads-mcp',
      intervalSeconds: 300,
      enabled: true,
    });
    await db.query(
      `UPDATE integration_sync_schedule SET next_run_at = now() - interval '1 minute' WHERE workspace_id = $1 AND connection_id = $2::uuid`,
      [workspaceId, conn.id],
    );

    const summary = await worker.runTick('worker-sched-fence', 5);
    expect(summary.claimedSchedules).toBe(1);
    expect(summary.skipped).toBe(1);
    expect(summary.failed).toBe(0);
    expect(summary.pausedForReauth).toBe(0);

    const schedAfter = await schedStore.getSchedule(workspaceId, conn.id);
    expect(schedAfter?.paused).toBe(false);
    expect(schedAfter?.consecutiveFailures).toBe(0);
  });
});
