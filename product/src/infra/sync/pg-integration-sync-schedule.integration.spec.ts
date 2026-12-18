import { randomBytes, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AUTH_CONTEXT_RESOLVER, type AuthContext } from '../../ports/auth';
import { REAUTH_PAUSE_REASON, RECURRING_SYNC_WORKER_SERVICE } from '../../ports/integration-sync-schedule';
import { IntegrationSyncScheduleController } from '../../api/integration-sync-schedule.controller';
import { CompositeConnectorSyncDispatcher, PancakeTokenSyncHandler } from '../../application/integration/connector-sync-dispatcher';
import { PancakeTokenConnectorService } from '../../application/integration/pancake-token-connector.service';
import { RecurringSyncWorkerService } from '../../application/integration/recurring-sync-worker.service';
import { SourceIntegrationService } from '../../application/source-integration/source-integration.service';
import { configuredContentDigester } from '../crypto/configured-content-digester';
import { installContentDigester } from '../../ports/content-digester-runtime';
import { PgCredentialBroker } from '../integration/pg-credential-broker';
import { PgMembershipStore } from '../membership/pg-membership.store';
import { Migrator, loadMigrations } from '../postgres/migrator';
import { PostgresService } from '../postgres/postgres.service';
import { PgSourceIntegrationStore } from '../source-integration/pg-source-integration.store';
import { PgIntegrationSyncJobStore } from './pg-integration-sync-job.store';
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

  it('admits a schedule from the sealed connector over HTTP and revocation fences the next emulator dispatch', async () => {
    installContentDigester(configuredContentDigester({ NODE_ENV: 'test' }));
    const scheduledWorkspace = `sync-sched-http-${randomUUID()}`;
    await db.query('INSERT INTO workspace (id, name) VALUES ($1, $1)', [scheduledWorkspace]);
    const member = await new PgMembershipStore(db).grant({
      workspaceId: scheduledWorkspace, issuer: 'https://fixture.invalid', subject: 'scheduled-http-admin', baseRole: 'admin',
    });
    const actor: AuthContext = { workspaceId: scheduledWorkspace, userId: member.userId, role: 'admin', isDemo: false };
    const foreignActor: AuthContext = { ...actor, workspaceId: foreignWorkspaceId };
    const pageId = 'qa-scheduled-page';
    let providerCalls = 0;
    const server = createServer((req, res) => {
      providerCalls += 1;
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      if (req.method === 'GET' && url.pathname === `/api/public_api/v1/pages/${pageId}/conversations/scheduled-thread/messages`) {
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({
          success: true,
          messages: [{ id: 'scheduled-message', page_id: pageId, conversation_id: 'scheduled-thread', message: 'Fixture history', inserted_at: '2026-12-12T11:00:00Z' }],
        }));
        return;
      }
      if (req.method !== 'GET' || (url.pathname !== `/api/public_api/v2/pages/${pageId}/conversations` && url.pathname !== `/api/public_api/v1/pages/${pageId}/conversations`)) {
        res.writeHead(404).end();
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({
        success: true,
        conversations: [{
          id: 'scheduled-thread', page_id: pageId, customer_name: 'Fabricated customer',
        }],
      }));
    }).listen(0, '127.0.0.1');
    await once(server, 'listening');
    let app: NestFastifyApplication | undefined;
    try {
      let clock = new Date('2026-12-07T00:00:00Z');
      const now = () => clock;
      const runtime = () => ({ deploymentMode: 'test' as const, providerExecutionMode: 'synthetic' as const, liveProvidersAuthorized: false });
      const sources = new SourceIntegrationService(source, async () => undefined, true, { synthetic: true, live: false });
      const broker = new PgCredentialBroker(db, randomBytes(32), now);
      const connector = new PancakeTokenConnectorService(sources, broker, undefined, runtime, now);
      const dispatcher = new CompositeConnectorSyncDispatcher([new PancakeTokenSyncHandler(connector, broker)]);
      const jobs = new PgIntegrationSyncJobStore(db, now);
      const schedules = new PgIntegrationSyncScheduleStore(db, now);
      const worker = new RecurringSyncWorkerService(sources, dispatcher, jobs, schedules, broker, runtime, now);
      const conn = await connector.validateAndConnect(actor, {
        pageId, pageAccessToken: randomUUID(), baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
      });
      const module = await Test.createTestingModule({
        controllers: [IntegrationSyncScheduleController],
        providers: [
          { provide: AUTH_CONTEXT_RESOLVER, useValue: { resolve: ({ headers }: { headers: Record<string, string> }) =>
            headers['x-fixture-actor'] === 'foreign' ? foreignActor : actor } },
          { provide: RECURRING_SYNC_WORKER_SERVICE, useValue: worker },
        ],
      }).compile();
      app = module.createNestApplication<NestFastifyApplication>(new FastifyAdapter(), { logger: false });
      await app.init();
      const http = app.getHttpAdapter().getInstance();
      await http.ready();
      const url = `/integrations/connections/${conn.connectionId}/schedule`;
      const call = (payload: object, actor = 'admin') =>
        http.inject({ method: 'PUT', url, payload, headers: { 'x-fixture-actor': actor } });
      expect((await call({ connectorId: 'pancake-remote-mcp', intervalSeconds: 300 })).statusCode).toBe(400);
      expect((await call({ intervalSeconds: 300 }, 'foreign')).statusCode).toBe(404);
      expect(await schedules.getSchedule(scheduledWorkspace, conn.connectionId)).toBeNull();
      expect(providerCalls).toBe(1);
      const created = await call({ intervalSeconds: 300 });
      expect(created.statusCode).toBe(200);
      expect(created.json()).toMatchObject({ connectorId: 'pancake-page-token-api', intervalSeconds: 300 });
      clock = new Date(new Date(created.json().nextRunAt).getTime() + 1);
      expect(await worker.runTick('qa-schedule')).toMatchObject({ completed: 1 });
      const dispatchedCalls = providerCalls;
      expect(dispatchedCalls).toBeGreaterThan(1);
      expect((await jobs.listConnectionJobs(scheduledWorkspace, conn.connectionId)).items).toMatchObject([
        { state: 'COMPLETED', counts: { newlyAdmitted: 1 }, connectorId: 'pancake-page-token-api' },
      ]);
      const conversations = await sources.conversations(actor, { connectionId: conn.connectionId });
      expect(conversations.items[0]?.messages).toMatchObject([{ messageId: 'scheduled-message' }]);
      await broker.revoke(actor, conn.connectionId);
      clock = new Date(clock.getTime() + 300_001);
      expect(await worker.runTick('qa-schedule')).toMatchObject({ completed: 0, pausedForReauth: 1 });
      expect(providerCalls).toBe(dispatchedCalls);
      expect(await schedules.getSchedule(scheduledWorkspace, conn.connectionId)).toMatchObject({ paused: true, pauseReason: REAUTH_PAUSE_REASON });
    } finally {
      await app?.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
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
