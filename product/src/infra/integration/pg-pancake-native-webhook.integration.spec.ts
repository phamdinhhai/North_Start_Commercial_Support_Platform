import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomBytes, randomUUID } from 'node:crypto';
import { PostgresService } from '../postgres/postgres.service';
import { Migrator, loadMigrations } from '../postgres/migrator';
import { PgSourceIntegrationStore } from '../source-integration/pg-source-integration.store';
import { PgAdaptiveGovernanceStore } from '../acquisition/pg-adaptive-governance.store';
import { PgAdaptiveAcquisitionStore } from '../acquisition/pg-adaptive-acquisition.store';
import { PgCrossRouteReconcilerStore } from '../acquisition/pg-cross-route-reconciler.store';
import { AdaptiveConnectorDispatcherService } from '../../application/integration/adaptive-connector-dispatcher.service';
import { PgPancakeWebhookAdmissionStore } from './pg-pancake-webhook-admission.store';
import {
  admitNativePancakeChatWebhook,
  PANCAKE_CHAT_OFFICIAL_SOURCE_IP,
  redactWebhookCallbackPath,
  resolveTrustedWebhookClientIp,
} from '../../api/pancake-webhook.controller';
import type { AuthContext } from '../../ports/auth';

const suite = process.env.TEST_DATABASE_URL ? describe : describe.skip;

suite('§5 Durable PostgreSQL Pancake Chat Native Webhook Admission (PG16)', () => {
  let db: PostgresService;
  let dbRestart: PostgresService;
  const workspaceId = `pk-wh-pg-${randomUUID()}`;
  const admin: AuthContext = { workspaceId, userId: 'wh-admin', role: 'admin', isDemo: false };

  beforeAll(async () => {
    db = new PostgresService({ connectionString: process.env.TEST_DATABASE_URL, max: 6 });
    dbRestart = new PostgresService({ connectionString: process.env.TEST_DATABASE_URL, max: 4 });
    await new Migrator(db, loadMigrations()).up();
    await db.query('INSERT INTO workspace(id,name) VALUES($1,$1)', [workspaceId]);
  });

  afterAll(async () => {
    await Promise.allSettled([db?.onModuleDestroy(), dbRestart?.onModuleDestroy()]);
  });

  it('admits all 5 official events atomically in PG16, deduplicates concurrent/stale versions, survives restart, enforces trusted-proxy IP & redacts callback secret', async () => {
    const source = new PgSourceIntegrationStore(db);
    const conn = await source.createConnection(admin, {
      provider: 'pancake',
      route: 'pancake-page-api',
      pageId: 'pg-wh-100',
    });
    const secret = randomBytes(32).toString('hex');
    const store = new PgPancakeWebhookAdmissionStore(db);
    store.registerBinding({
      connectionId: conn.id,
      workspaceId,
      boundPageId: 'pg-wh-100',
      callbackPathSecret: secret,
      status: 'active',
      enforceSourceIpAllowlist: true,
      allowedSourceIps: [PANCAKE_CHAT_OFFICIAL_SOURCE_IP],
      trustedProxyIps: ['10.0.0.10'],
    });

    // 1. Callback path secret redaction + trusted-proxy IP spoofing refusal
    expect(redactWebhookCallbackPath(`/v1/hybrid/pancake/chat-webhook/${conn.id}/${secret}`)).toBe(
      `/v1/hybrid/pancake/chat-webhook/${conn.id}/[REDACTED]`,
    );
    expect(resolveTrustedWebhookClientIp('198.51.100.7', '203.171.22.6', ['10.0.0.10'])).toBe('198.51.100.7');
    expect(resolveTrustedWebhookClientIp('10.0.0.10', '203.171.22.6', ['10.0.0.10'])).toBe('203.171.22.6');

    await expect(
      admitNativePancakeChatWebhook({
        store,
        connectionId: conn.id,
        callbackSecret: secret,
        sourceIp: '198.51.100.7',
        forwardedFor: PANCAKE_CHAT_OFFICIAL_SOURCE_IP,
        payload: { type: 'messaging', page_id: 'pg-wh-100', request_id: 'req-spoof' },
      }),
    ).rejects.toMatchObject({ code: 'WEBHOOK_SOURCE_IP_DENIED', status: 403 });

    // 2. All 5 official webhook.yaml event types admitted durably within <5s ACK via trusted proxy
    const events: Array<{ type: string; extra: Record<string, unknown> }> = [
      { type: 'messaging', extra: { conversation_id: 'c-1', request_id: 'req-msg-1', data: { message: { id: 'm1' } } } },
      { type: 'conversation', extra: { id: 'c-1', version: 5, request_id: 'req-conv-v5' } },
      { type: 'post', extra: { request_id: 'req-post-1', data: { post_id: 'p1' } } },
      { type: 'subscription', extra: { request_id: 'req-sub-1', data: { plan: 'pro' } } },
      { type: 'connect_status', extra: { request_id: 'req-conn-1', data: { connected: true } } },
    ];
    for (const ev of events) {
      const res = await admitNativePancakeChatWebhook({
        store,
        connectionId: conn.id,
        callbackSecret: secret,
        sourceIp: '10.0.0.10',
        forwardedFor: PANCAKE_CHAT_OFFICIAL_SOURCE_IP,
        payload: { type: ev.type, page_id: 'pg-wh-100', ...ev.extra },
      });
      expect(res.accepted).toBe(true);
      expect(res.disposition).toBe('admitted');
      expect(res.queuedJobId).toBeTruthy();
      expect(res.ackWithinMs).toBeLessThan(4500);
    }

    // 3. Concurrent duplicate request_id delivery serializes cleanly via advisory lock -> exactly 1 admitted
    const concurrent = await Promise.all([1, 2, 3].map(() =>
      admitNativePancakeChatWebhook({
        store,
        connectionId: conn.id,
        callbackSecret: secret,
        sourceIp: PANCAKE_CHAT_OFFICIAL_SOURCE_IP,
        payload: { type: 'messaging', page_id: 'pg-wh-100', conversation_id: 'c-2', request_id: 'req-race-1' },
      }),
    ));
    expect(concurrent.filter((r) => r.disposition === 'admitted')).toHaveLength(1);
    expect(concurrent.filter((r) => r.disposition === 'duplicate_request_id')).toHaveLength(2);

    // 4. Stale conversation version (<= 5) ignored without mutating latest watermark; newer (6) succeeds
    const stale = await admitNativePancakeChatWebhook({
      store,
      connectionId: conn.id,
      callbackSecret: secret,
      sourceIp: PANCAKE_CHAT_OFFICIAL_SOURCE_IP,
      payload: { type: 'conversation', page_id: 'pg-wh-100', id: 'c-1', version: 4, request_id: 'req-conv-v4' },
    });
    expect(stale.disposition).toBe('stale_version_ignored');
    expect(stale.lastProcessedVersion).toBe(5);
    expect(await store.getConversationVersion(workspaceId, conn.id, 'c-1')).toBe(5);

    // 5. Restart survival via a fresh second PostgresService pool!
    const restartedStore = new PgPancakeWebhookAdmissionStore(dbRestart);
    restartedStore.registerBinding({
      connectionId: conn.id, workspaceId, boundPageId: 'pg-wh-100', callbackPathSecret: secret, status: 'active',
    });
    expect(await restartedStore.hasRequestId(workspaceId, conn.id, 'req-msg-1')).toBe(true);
    expect(await restartedStore.getConversationVersion(workspaceId, conn.id, 'c-1')).toBe(5);
    const jobs = await dbRestart.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM adaptive_acquisition_job WHERE workspace_id=$1 AND mode='ongoing_events' AND execution_receipt->>'source'='pancake_native_webhook'`,
      [workspaceId],
    );
    expect(jobs.rows[0]!.n).toBe(6);

    // 6. Suspension risk monitor detects approaching Pancake >80% & >=300/30m threshold
    const nowIso = new Date().toISOString();
    for (let i = 0; i < 260; i += 1) await restartedStore.recordDeliveryHealth(conn.id, false, nowIso);
    for (let i = 0; i < 10; i += 1) await restartedStore.recordDeliveryHealth(conn.id, true, nowIso);
    expect(restartedStore.getSuspensionHealth(conn.id).suspensionRisk).toBe('critical_auto_suspend_imminent');
  });

  it('§5 real worker claims & executes webhook-admitted durable adaptive_acquisition_job through AdaptiveConnectorDispatcherService across restart, persists source_receipt & fails closed on revocation', async () => {
    const source = new PgSourceIntegrationStore(db);
    const conn = await source.createConnection(admin, {
      provider: 'pancake', route: 'pancake-synthetic', pageId: 'pg-wh-worker-1',
    });
    const secret = randomBytes(24).toString('hex');
    const whStore = new PgPancakeWebhookAdmissionStore(db);
    whStore.registerBinding({
      connectionId: conn.id, workspaceId, boundPageId: 'pg-wh-worker-1',
      callbackPathSecret: secret, status: 'active',
    });

    // 1. Admit webhook event -> atomically creates durable adaptive_acquisition_job in PG16
    const admitted = await admitNativePancakeChatWebhook({
      store: whStore, connectionId: conn.id, callbackSecret: secret,
      sourceIp: PANCAKE_CHAT_OFFICIAL_SOURCE_IP,
      payload: { type: 'messaging', page_id: 'pg-wh-worker-1', conversation_id: 'conv-wh-9', request_id: 'req-wh-worker-1' },
    });
    expect(admitted.accepted).toBe(true);
    expect(admitted.queuedJobId).toBeTruthy();

    // 2. Simulate process restart: a fresh worker pool (dbRestart) claims & executes the exact queuedJobId via AdaptiveConnectorDispatcherService!
    const govRestart = new PgAdaptiveGovernanceStore(dbRestart);
    const acqRestart = new PgAdaptiveAcquisitionStore(dbRestart, () => new Date(), 8, govRestart);
    const recRestart = new PgCrossRouteReconcilerStore(dbRestart);
    const srcRestart = new PgSourceIntegrationStore(dbRestart);
    const fixtureFetcher: typeof fetch = async (input) => {
      const u = new URL(String(input));
      if (u.pathname.endsWith('/conversations')) {
        return new Response(JSON.stringify({ conversations: [{ id: 'conv-wh-9', page_id: 'pg-wh-worker-1', message_count: 1 }] }), { status: 200 });
      }
      if (u.pathname.endsWith('/conversations/conv-wh-9/messages')) {
        return new Response(JSON.stringify({
          messages: [{ id: 'msg-wh-9', conversation_id: 'conv-wh-9', page_id: 'pg-wh-worker-1', inserted_at: '2026-12-17T08:00:00Z', message: 'Reconciled after webhook' }],
          hasMore: false,
        }), { status: 200 });
      }
      return new Response('{}', { status: 200 });
    };
    const dispatcher = new AdaptiveConnectorDispatcherService(acqRestart, govRestart, recRestart, srcRestart, { fetcher: fixtureFetcher });
    const exec = await dispatcher.dispatchConnectorJob(admin, {
      routeId: `pk-webhook:${conn.id}`, connectionId: conn.id, workerId: 'worker-restart-1',
      baseUrl: 'http://127.0.0.1:41999', executionMode: 'offline_fixture',
      existingJobId: admitted.queuedJobId!,
    });
    expect(exec.jobId).toBe(admitted.queuedJobId);
    expect(exec.recordsAcquired).toBe(1);
    expect(exec.recordsPersisted).toBe(1);
    expect(exec.leadsCreated).toBe(0);

    // 3. Verify job transitioned queued -> completed in PG16 & source_receipt persisted
    const jobRow = (await dbRestart.query<{ status: string }>(
      `SELECT status FROM adaptive_acquisition_job WHERE workspace_id=$1 AND job_id=$2`,
      [workspaceId, admitted.queuedJobId!],
    )).rows[0]!;
    expect(jobRow.status).toBe('completed');
    const rcpt = await dbRestart.query<{ message_id: string }>(
      `SELECT message_id FROM source_receipt WHERE workspace_id=$1 AND message_id='msg-wh-9'`,
      [workspaceId],
    );
    expect(rcpt.rows).toHaveLength(1);

    // 4. Revoked webhook binding fails closed with 403 immediately
    whStore.registerBinding({
      connectionId: conn.id, workspaceId, boundPageId: 'pg-wh-worker-1',
      callbackPathSecret: secret, status: 'revoked',
    });
    await expect(admitNativePancakeChatWebhook({
      store: whStore, connectionId: conn.id, callbackSecret: secret,
      sourceIp: PANCAKE_CHAT_OFFICIAL_SOURCE_IP,
      payload: { type: 'messaging', page_id: 'pg-wh-worker-1', conversation_id: 'conv-wh-10', request_id: 'req-wh-revoked' },
    })).rejects.toMatchObject({ code: 'WEBHOOK_BINDING_NOT_FOUND', status: 404 });
  });
});
