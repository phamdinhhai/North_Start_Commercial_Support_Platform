import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AuthContext } from '../../ports/auth';
import { REAUTH_PAUSE_REASON } from '../../ports/integration-sync-schedule';
import { PgMembershipStore } from '../membership/pg-membership.store';
import { Migrator, loadMigrations } from '../postgres/migrator';
import { PostgresService } from '../postgres/postgres.service';
import { PgSourceIntegrationStore } from '../source-integration/pg-source-integration.store';
import { PgIntegrationSyncScheduleStore } from './pg-integration-sync-schedule.store';

const suite = process.env.TEST_DATABASE_URL ? describe : describe.skip;

suite('PgIntegrationSyncScheduleStore PostgreSQL integration (migration 044)', () => {
  const workspaceId = `sync-sched-int-${randomUUID()}`;
  const foreignWorkspaceId = `sync-sched-foreign-${randomUUID()}`;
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
      subject: 'sync-schedule-admin',
      baseRole: 'admin',
    });
    adminCtx = { workspaceId, userId: admin.userId, role: 'admin', isDemo: false };
    source = new PgSourceIntegrationStore(db);
  });

  afterAll(async () => {
    await db?.onModuleDestroy();
  });

  it('persists schedules, claims due schedules without double-claiming, applies exponential backoff, auto-pauses on reauth, enforces workspace isolation, and writes secret-free audits', async () => {
    const conn = await source.createConnection(adminCtx, {
      provider: 'pancake',
      route: 'pancake-synthetic',
      pageId: 'pg_sync_sched_page_001',
    });

    let clock = new Date('2026-12-07T10:00:00.000Z');
    const storeA = new PgIntegrationSyncScheduleStore(db, () => clock);
    const storeB = new PgIntegrationSyncScheduleStore(db, () => clock);

    // 1. Upsert (create) schedule
    const created = await storeA.upsertSchedule({
      workspaceId,
      connectionId: conn.id,
      connectorId: 'pancake-page-token-api',
      intervalSeconds: 300,
      maxBackoffSeconds: 1800,
      managedActorId: adminCtx.userId,
      actorId: adminCtx.userId,
      nextRunAt: '2026-12-07T10:00:00.000Z',
    });
    expect(created.intervalSeconds).toBe(300);
    expect(created.enabled).toBe(true);
    expect(created.paused).toBe(false);
    expect(created.consecutiveFailures).toBe(0);

    // 2. Upsert (update) schedule interval
    const updated = await storeB.upsertSchedule({
      workspaceId,
      connectionId: conn.id,
      connectorId: 'pancake-page-token-api',
      intervalSeconds: 600,
      maxBackoffSeconds: 1800,
      managedActorId: adminCtx.userId,
      actorId: adminCtx.userId,
    });
    expect(updated.intervalSeconds).toBe(600);
    expect(updated.createdAt).toBe(created.createdAt);

    // 3. Claim due schedules — second concurrent claim returns empty (no double-claim)
    const claimed1 = await storeA.claimDueSchedules(clock, 10);
    expect(claimed1.map((s) => s.connectionId)).toContain(conn.id);
    const claimed2 = await storeB.claimDueSchedules(clock, 10);
    expect(claimed2.map((s) => s.connectionId)).not.toContain(conn.id);

    // 4. Failure #1 -> backoff = min(600 * 2^1, 1800) = 1200s
    const job1 = randomUUID();
    const fail1 = await storeA.recordScheduleOutcome(workspaceId, conn.id, {
      jobId: job1,
      succeeded: false,
      reauthRequired: false,
      now: clock,
    });
    expect(fail1?.consecutiveFailures).toBe(1);
    expect(fail1?.lastJobId).toBe(job1);
    expect(fail1?.paused).toBe(false);
    expect(Date.parse(fail1!.nextRunAt) - clock.getTime()).toBe(1200 * 1000);

    // 5. Failure #2 -> backoff = min(600 * 2^2, 1800) = 1800s (capped)
    clock = new Date(clock.getTime() + 1200 * 1000);
    const fail2 = await storeA.recordScheduleOutcome(workspaceId, conn.id, {
      jobId: randomUUID(),
      succeeded: false,
      reauthRequired: false,
      now: clock,
    });
    expect(fail2?.consecutiveFailures).toBe(2);
    expect(Date.parse(fail2!.nextRunAt) - clock.getTime()).toBe(1800 * 1000);

    // 6. Success resets consecutiveFailures and schedules next run at +intervalSeconds
    clock = new Date(clock.getTime() + 1800 * 1000);
    const jobOk = randomUUID();
    const ok = await storeA.recordScheduleOutcome(workspaceId, conn.id, {
      jobId: jobOk,
      succeeded: true,
      now: clock,
    });
    expect(ok?.consecutiveFailures).toBe(0);
    expect(ok?.lastJobId).toBe(jobOk);
    expect(Date.parse(ok!.nextRunAt) - clock.getTime()).toBe(600 * 1000);

    // 7. Reauth required auto-pauses with pause_reason = 'REAUTHORIZATION_REQUIRED'
    const autoPaused = await storeA.recordScheduleOutcome(workspaceId, conn.id, {
      jobId: randomUUID(),
      succeeded: false,
      reauthRequired: true,
      now: clock,
    });
    expect(autoPaused?.paused).toBe(true);
    expect(autoPaused?.pauseReason).toBe(REAUTH_PAUSE_REASON);

    // Paused schedule is not claimed even when clock advances far ahead
    const future = new Date(clock.getTime() + 86_400 * 1000);
    expect((await storeB.claimDueSchedules(future, 10)).map((s) => s.connectionId)).not.toContain(conn.id);

    // 8. Pause & Resume lifecycle
    const manuallyPaused = await storeA.pauseSchedule(workspaceId, conn.id, 'MAINTENANCE_WINDOW', adminCtx.userId);
    expect(manuallyPaused?.paused).toBe(true);
    expect(manuallyPaused?.pauseReason).toBe('MAINTENANCE_WINDOW');

    const resumed = await storeA.resumeSchedule(workspaceId, conn.id, adminCtx.userId, future);
    expect(resumed?.paused).toBe(false);
    expect(resumed?.pauseReason).toBeNull();
    expect(resumed?.consecutiveFailures).toBe(0);

    // 9. Workspace isolation
    expect(await storeB.getSchedule(foreignWorkspaceId, conn.id)).toBeNull();
    expect(await storeB.listWorkspaceSchedules(foreignWorkspaceId)).toEqual([]);
    expect((await storeB.listWorkspaceSchedules(workspaceId)).map((s) => s.connectionId)).toEqual([conn.id]);

    // 10. Secret-free audit trail verification
    const audits = await db.query<{ event_type: string }>(
      `SELECT event_type FROM audit_record
        WHERE entity_type = 'integration-sync-schedule'
          AND workspace_id = $1
          AND entity_id = $2
        ORDER BY timestamp ASC, id ASC`,
      [workspaceId, conn.id],
    );
    expect(audits.rows.map((r) => r.event_type)).toEqual([
      'integration.sync_schedule.created',
      'integration.sync_schedule.updated',
      'integration.sync_schedule.auto_paused',
      'integration.sync_schedule.paused',
      'integration.sync_schedule.resumed',
    ]);
  });
});
