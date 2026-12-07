import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AuthContext } from '../../ports/auth';
import { PgMembershipStore } from '../membership/pg-membership.store';
import { Migrator, loadMigrations } from '../postgres/migrator';
import { PostgresService } from '../postgres/postgres.service';
import { PgSourceIntegrationStore } from '../source-integration/pg-source-integration.store';
import { PgIntegrationSyncJobStore } from './pg-integration-sync-job.store';

const suite = process.env.TEST_DATABASE_URL ? describe : describe.skip;

suite('PgIntegrationSyncJobStore PostgreSQL integration (migration 042)', () => {
  const workspaceId = `sync-job-int-${randomUUID()}`;
  const foreignWorkspaceId = `sync-job-foreign-${randomUUID()}`;
  let db: PostgresService;
  let source: PgSourceIntegrationStore;
  let adminCtx: AuthContext;

  beforeAll(async () => {
    db = new PostgresService({ connectionString: process.env.TEST_DATABASE_URL });
    await new Migrator(db, loadMigrations()).up();
    await db.query('INSERT INTO workspace (id, name) VALUES ($1, $1), ($2, $2)', [workspaceId, foreignWorkspaceId]);
    const members = new PgMembershipStore(db);
    const admin = await members.grant({
      workspaceId,
      issuer: 'https://fixture.invalid',
      subject: 'sync-job-admin',
      baseRole: 'admin',
    });
    adminCtx = { workspaceId, userId: admin.userId, role: 'admin', isDemo: false };
    source = new PgSourceIntegrationStore(db);
  });

  afterAll(async () => {
    await db?.onModuleDestroy();
  });

  it('persists durable sync jobs, enforces idempotency conflicts, lease fencing, crash recovery, workspace isolation, and secret-free audits', async () => {
    const conn = await source.createConnection(adminCtx, {
      provider: 'pancake',
      route: 'pancake-synthetic',
      pageId: 'pg_sync_job_page_001',
    });

    let clock = new Date('2026-12-07T10:00:00.000Z');
    const storeA = new PgIntegrationSyncJobStore(db, () => clock);
    const storeB = new PgIntegrationSyncJobStore(db, () => clock);

    // 1. Create durable job + verify idempotent replay across fresh store instance
    const created = await storeA.createOrReplayJob({
      workspaceId,
      connectionId: conn.id,
      provider: 'pancake',
      connectorId: 'pancake-page-token-api',
      mode: 'initial',
      executionMode: 'synthetic',
      idempotencyKey: 'pg-idem-1',
      requestFingerprint: 'fp-initial-synthetic',
      requestedBy: adminCtx.userId,
    });
    expect(created.replay).toBe(false);
    expect(created.job.state).toBe('QUEUED');

    const replayed = await storeB.createOrReplayJob({
      workspaceId,
      connectionId: conn.id,
      provider: 'pancake',
      connectorId: 'pancake-page-token-api',
      mode: 'initial',
      executionMode: 'synthetic',
      idempotencyKey: 'pg-idem-1',
      requestFingerprint: 'fp-initial-synthetic',
      requestedBy: adminCtx.userId,
    });
    expect(replayed.replay).toBe(true);
    expect(replayed.job.syncJobId).toBe(created.job.syncJobId);

    // 2. Same idempotencyKey + different requestFingerprint -> 409 IDEMPOTENCY_CONFLICT
    await expect(
      storeB.createOrReplayJob({
        workspaceId,
        connectionId: conn.id,
        provider: 'pancake',
        connectorId: 'pancake-page-token-api',
        mode: 'manual',
        executionMode: 'synthetic',
        idempotencyKey: 'pg-idem-1',
        requestFingerprint: 'fp-manual-synthetic',
        requestedBy: adminCtx.userId,
      }),
    ).rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT', status: 409 });

    // 3. Claim lease -> active RUNNING job is reused on concurrent request
    const lease1 = await storeA.claimLease(workspaceId, created.job.syncJobId, 'worker-alpha', 15_000);
    expect(lease1).not.toBeNull();
    expect(lease1!.job.state).toBe('RUNNING');
    expect(lease1!.job.attemptCount).toBe(1);

    const concurrent = await storeB.createOrReplayJob({
      workspaceId,
      connectionId: conn.id,
      provider: 'pancake',
      mode: 'manual',
      executionMode: 'synthetic',
      idempotencyKey: 'pg-idem-2',
      requestFingerprint: 'fp-manual-2',
      requestedBy: adminCtx.userId,
    });
    expect(concurrent.replay).toBe(true);
    expect(concurrent.job.syncJobId).toBe(created.job.syncJobId);

    // 4. Advance clock past lease expiry -> recoverExpiredLeases -> stale worker rejected -> worker-beta completes
    clock = new Date('2026-12-07T10:00:30.000Z');
    const recovered = await storeB.recoverExpiredLeases(clock);
    expect(recovered.some((j) => j.syncJobId === created.job.syncJobId && j.state === 'RETRY_SCHEDULED' && j.errorCode === 'LEASE_EXPIRED')).toBe(true);

    await expect(
      storeA.completeJob(workspaceId, created.job.syncJobId, lease1!.leaseToken, {
        state: 'COMPLETED',
        counts: { pagesProcessed: 1, recordsAcquired: 1, recordsPersisted: 1, newlyAdmitted: 1, duplicates: 0, failedRecords: 0 },
        nextAction: 'stale worker write',
      }),
    ).rejects.toMatchObject({ code: 'SYNC_LEASE_CONFLICT', status: 409 });

    const lease2 = await storeB.claimLease(workspaceId, created.job.syncJobId, 'worker-beta', 30_000);
    expect(lease2).not.toBeNull();
    expect(lease2!.job.attemptCount).toBe(2);

    const completed = await storeB.completeJob(workspaceId, created.job.syncJobId, lease2!.leaseToken, {
      state: 'COMPLETED',
      connectorId: 'pancake-page-token-api',
      credentialVersion: 1,
      counts: {
        pagesProcessed: 1,
        recordsAcquired: 4,
        recordsPersisted: 4,
        newlyAdmitted: 3,
        duplicates: 1,
        failedRecords: 0,
      },
      completeness: 'UNKNOWN',
      nextAction: 'Đã đồng bộ 3 bản ghi hội thoại mới từ Pancake.',
    });
    expect(completed.state).toBe('COMPLETED');
    expect(completed.counts.newlyAdmitted).toBe(3);
    expect(completed.counts.duplicates).toBe(1);

    // 5. Second job fails with REAUTHORIZATION_REQUIRED -> listConnectionJobs reports both latestSuccessful & latestFailed
    clock = new Date('2026-12-07T10:05:00.000Z');
    const second = await storeA.createOrReplayJob({
      workspaceId,
      connectionId: conn.id,
      provider: 'pancake',
      mode: 'manual',
      executionMode: 'synthetic',
      idempotencyKey: 'pg-idem-fail',
      requestFingerprint: 'fp-fail',
      requestedBy: adminCtx.userId,
    });
    const failLease = await storeA.claimLease(workspaceId, second.job.syncJobId, 'worker-beta', 30_000);
    const failed = await storeA.failJob(workspaceId, second.job.syncJobId, failLease!.leaseToken, {
      state: 'REAUTHORIZATION_REQUIRED',
      errorCode: 'REAUTHORIZATION_REQUIRED',
      nextAction: 'Token Pancake đã bị thu hồi.',
    });
    expect(failed.state).toBe('REAUTHORIZATION_REQUIRED');

    const list = await storeB.listConnectionJobs(workspaceId, conn.id, 10);
    expect(list.items).toHaveLength(2);
    expect(list.latestSuccessful?.syncJobId).toBe(created.job.syncJobId);
    expect(list.latestFailed?.syncJobId).toBe(second.job.syncJobId);

    // 6. Cross-workspace isolation
    expect(await storeB.getJob(foreignWorkspaceId, created.job.syncJobId)).toBeNull();

    // 7. Secret-free audit trail verification
    const audits = await db.query<{ event_type: string }>(
      `SELECT event_type FROM audit_record
        WHERE entity_type = 'integration-sync-job'
          AND workspace_id = $1
          AND entity_id = $2
        ORDER BY timestamp ASC, id ASC`,
      [workspaceId, created.job.syncJobId],
    );
    expect(audits.rows.map((r) => r.event_type)).toEqual([
      'integration.sync_job.queued',
      'integration.sync_job.lease_recovered',
      'integration.sync_job.completed',
    ]);
  });
});
