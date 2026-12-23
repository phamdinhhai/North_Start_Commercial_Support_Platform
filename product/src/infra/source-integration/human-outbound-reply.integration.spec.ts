import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PancakeOutboundSenderAdapter } from '../../adapters/pancake/pancake-outbound-sender.adapter';
import { HumanOutboundReplyService } from '../../application/source-integration/human-outbound-reply.service';
import { SourceIntegrationService } from '../../application/source-integration/source-integration.service';
import type { AuthContext } from '../../ports/auth';
import { PgCredentialBroker } from '../integration/pg-credential-broker';
import { loadMigrations, Migrator } from '../postgres/migrator';
import { PostgresService } from '../postgres/postgres.service';
import { PgOutboundDispatchStore } from './pg-outbound-dispatch.store';
import { PgSourceIntegrationStore } from './pg-source-integration.store';

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const describePg = TEST_DATABASE_URL ? describe : describe.skip;

interface RecordedMockRequest {
  readonly method: string;
  readonly url: string;
  readonly body: Record<string, unknown>;
}

describePg('HumanOutboundReply PG16 + Loopback Mock Pancake Server (Migration 107)', () => {
  let db: PostgresService;
  let server: ReturnType<typeof createServer>;
  let mockBaseUrl = '';
  let mockMode: 'confirm' | 'fail400' | 'ambiguous503' = 'confirm';
  const mockRequests: RecordedMockRequest[] = [];

  const workspaceId = `ws-outbound-${randomUUID().slice(0, 8)}`;
  const adminUserId = randomUUID();
  const salesUserId = randomUUID();
  const viewerUserId = randomUUID();
  const adminCtx: AuthContext = { userId: adminUserId, role: 'admin', workspaceId, isDemo: false };
  const salesCtx: AuthContext = { userId: salesUserId, role: 'sales', workspaceId, isDemo: false };
  const viewerCtx: AuthContext = { userId: viewerUserId, role: 'viewer', workspaceId, isDemo: false };
  const pageId = 'pg_mock_8811';
  const conversationId = 'conv_mock_9922';
  const custodyKey = randomBytes(32);

  let connectionId = '';
  let sourceService: SourceIntegrationService;
  let broker: PgCredentialBroker;
  let dispatchStore: PgOutboundDispatchStore;

  beforeAll(async () => {
    db = new PostgresService({ connectionString: TEST_DATABASE_URL! });
    await new Migrator(db, loadMigrations()).up();

    server = createServer((req: IncomingMessage, res: ServerResponse) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8');
        let parsed: Record<string, unknown> = {};
        try {
          parsed = JSON.parse(raw) as Record<string, unknown>;
        } catch {}
        mockRequests.push({ method: req.method ?? '', url: req.url ?? '', body: parsed });

        if (mockMode === 'confirm') {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ success: true, message: { id: `m_loopback_${mockRequests.length}` } }));
          return;
        }
        if (mockMode === 'fail400') {
          res.writeHead(400, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ success: false, message: 'Outside messaging window' }));
          return;
        }
        res.writeHead(503, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ success: false, message: 'Upstream timeout' }));
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Mock server failed to bind');
    mockBaseUrl = `http://127.0.0.1:${address.port}`;

    await db.query(`INSERT INTO workspace (id, name) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [workspaceId, 'Outbound Test WS']);
    for (const [uid, email, role] of [
      [adminUserId, `admin-${workspaceId}@test.local`, 'admin'],
      [salesUserId, `sales-${workspaceId}@test.local`, 'sales'],
      [viewerUserId, `viewer-${workspaceId}@test.local`, 'viewer'],
    ] as const) {
      const extId = randomUUID();
      await db.query(
        `INSERT INTO platform_user (id, status) VALUES ($1::uuid, 'active')`,
        [uid],
      );
      await db.query(
        `INSERT INTO external_identity (id, issuer, subject, user_id) VALUES ($1::uuid, 'https://idp.test.local', $2, $3::uuid)`,
        [extId, email, uid],
      );
      await db.query(
        `INSERT INTO memberships (id, workspace_id, user_id, identity_id, base_role, status) VALUES ($1::uuid, $2, $3::uuid, $4::uuid, $5, 'active')`,
        [randomUUID(), workspaceId, uid, extId, role],
      );
    }

    const sourceStore = new PgSourceIntegrationStore(db);
    sourceService = new SourceIntegrationService(sourceStore, async () => true, true, { synthetic: true, live: true });
    broker = new PgCredentialBroker(db, custodyKey);
    dispatchStore = new PgOutboundDispatchStore(db);

    const conn = await sourceService.createConnection(adminCtx, {
      provider: 'pancake',
      route: 'pancake-page-api',
      pageId,
      pageName: 'Mock Test Page',
      pagePlatform: 'facebook',
    });
    connectionId = conn.id;

    // Seed read-only Pancake credential initially (matches existing Losa247 connections).
    await broker.store(adminCtx, {
      workspaceId,
      connectionId,
      connectorId: 'pancake-page-token-api',
      resourceId: pageId,
      bundle: {
        strategy: 'page-access-token',
        pageId,
        pageAccessToken: 'mock_page_token_abcdef123456',
        baseUrl: mockBaseUrl,
      },
      allowedCapabilities: ['read', 'validate', 'sync'],
      allowedExecutionModes: ['live'],
    });

    // Seed one synced Pancake conversation receipt so protectedConversation resolves canonically.
    const nowIso = new Date().toISOString();
    await sourceService.intake(
      adminCtx,
      connectionId,
      {
        schemaVersion: 1,
        provider: 'pancake',
        route: 'pancake-page-api',
        sourceAuthority: 'authorized_live_api',
        synthetic: false,
        verification: 'UNVERIFIED',
        completeness: 'UNKNOWN',
        accountId: pageId,
        receiptId: 'rcpt-outbound-seed-1',
        displayName: 'Khách hàng thử nghiệm',
        observedAt: nowIso,
        occurredAt: nowIso,
        lifecycle: 'upsert-observed',
        native: {
          system: 'pancake',
          pageId,
          conversationId,
          messageId: 'm_customer_seed_1',
          eventId: null,
          revision: null,
        },
        rawPayload: {
          speaker: 'customer',
          utterance: 'Xin tư vấn khóa học N3',
          original: { id: 'm_customer_seed_1', message: 'Xin tư vấn khóa học N3' },
        },
      },
      { claimResponsibility: false, retainWithoutLead: true },
    );
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server?.close(() => resolve()));
    await db?.onModuleDestroy();
  });

  function makeService(env: NodeJS.ProcessEnv) {
    return new HumanOutboundReplyService(
      dispatchStore,
      sourceService,
      broker,
      new PancakeOutboundSenderAdapter({ allowLoopbackForTest: true }),
      env,
      () => ({ providerExecutionMode: 'live' }),
    );
  }

  it('stays fail-closed when runtime gate is disabled and blocks read-only connections', async () => {
    const lockedSvc = makeService({ NORTH_START_PANCAKE_HUMAN_SEND_ENABLED: 'false' });
    const capsLocked = await lockedSvc.getCapabilities(adminCtx, { connectionId, conversationId });
    expect(capsLocked.enabled).toBe(false);
    expect(capsLocked.reasonCode).toBe('RUNTIME_GATE_DISABLED');
    await expect(
      lockedSvc.sendReply(adminCtx, {
        connectionId,
        conversationId,
        messageText: 'Should never send',
        idempotencyKey: 'ns-pg-locked-001',
      }),
    ).rejects.toMatchObject({ code: 'OUTBOUND_SEND_DISABLED', status: 403 });
    expect(mockRequests.length).toBe(0);

    const enabledSvc = makeService({
      NORTH_START_PANCAKE_HUMAN_SEND_ENABLED: 'true',
      NORTH_START_PANCAKE_HUMAN_SEND_WORKSPACES: workspaceId,
      NORTH_START_PANCAKE_HUMAN_SEND_CONVERSATIONS: conversationId,
    });
    const capsRo = await enabledSvc.getCapabilities(adminCtx, { connectionId, conversationId });
    expect(capsRo.enabled).toBe(false);
    expect(capsRo.reasonCode).toBe('CONNECTION_WRITE_DISABLED');
    await expect(
      enabledSvc.sendReply(adminCtx, {
        connectionId,
        conversationId,
        messageText: 'Blocked by read-only credential',
        idempotencyKey: 'ns-pg-ro-001',
      }),
    ).rejects.toMatchObject({ code: 'OUTBOUND_CONNECTION_WRITE_DISABLED', status: 403 });
    expect(mockRequests.length).toBe(0);
  });

  it('enables write policy without re-entering token, dispatches once via loopback, replays idempotently, and handles AMBIGUOUS & FAILED safely', async () => {
    const svc = makeService({
      NORTH_START_PANCAKE_HUMAN_SEND_ENABLED: 'true',
      NORTH_START_PANCAKE_HUMAN_SEND_WORKSPACES: workspaceId,
      NORTH_START_PANCAKE_HUMAN_SEND_CONVERSATIONS: conversationId,
    });

    // Viewer cannot toggle write policy or list dispatches.
    await expect(svc.setConnectionWritePolicy(viewerCtx, connectionId, true)).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });
    await expect(svc.listDispatches(viewerCtx, { connectionId, conversationId })).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });

    // Admin enables write capability atomically (existing ciphertext remains decryptable!).
    const policyRes = await svc.setConnectionWritePolicy(adminCtx, connectionId, true);
    expect(policyRes.writeEnabled).toBe(true);
    expect(policyRes.allowedCapabilities).toContain('write');

    const capsReady = await svc.getCapabilities(adminCtx, { connectionId, conversationId });
    expect(capsReady.enabled).toBe(true);
    expect(capsReady.reasonCode).toBe('READY');

    // 1. Confirmed dispatch + idempotent replay (exact 1 HTTP POST).
    mockMode = 'confirm';
    const sent = await svc.sendReply(adminCtx, {
      connectionId,
      conversationId,
      messageText: 'Chào bạn, khóa N3 khai giảng tuần sau ạ!',
      idempotencyKey: 'ns-pg-confirm-001',
    });
    expect(sent.replayed).toBe(false);
    expect(sent.dispatch.state).toBe('CONFIRMED');
    expect(sent.dispatch.providerMessageId).toBe('m_loopback_1');
    expect(mockRequests.length).toBe(1);
    expect(mockRequests[0]!.url).toContain(`/api/public_api/v1/pages/${pageId}/conversations/${conversationId}/messages?page_access_token=`);
    expect(mockRequests[0]!.body).toEqual({ action: 'reply_inbox', message: 'Chào bạn, khóa N3 khai giảng tuần sau ạ!' });

    const replay = await svc.sendReply(adminCtx, {
      connectionId,
      conversationId,
      messageText: 'Chào bạn, khóa N3 khai giảng tuần sau ạ!',
      idempotencyKey: 'ns-pg-confirm-001',
    });
    expect(replay.replayed).toBe(true);
    expect(replay.dispatch.id).toBe(sent.dispatch.id);
    expect(mockRequests.length).toBe(1);

    // Verify 4 durable append-only SendLedger events + audit_record.
    const eventsRes = await db.query<{ event_state: string }>(
      `SELECT event_state FROM outbound_message_dispatch_event WHERE dispatch_id = $1::uuid ORDER BY sequence ASC`,
      [sent.dispatch.id],
    );
    expect(eventsRes.rows.map((r) => r.event_state)).toEqual(['PLANNED', 'RESERVED', 'DISPATCH_STARTED', 'CONFIRMED']);

    // 2. AMBIGUOUS 503 never auto-retries on duplicate key.
    mockMode = 'ambiguous503';
    await expect(
      svc.sendReply(adminCtx, {
        connectionId,
        conversationId,
        messageText: 'Tin nhắn bị timeout 503',
        idempotencyKey: 'ns-pg-ambig-001',
      }),
    ).rejects.toMatchObject({ code: 'PROVIDER_AMBIGUOUS', status: 502 });
    expect(mockRequests.length).toBe(2);

    await expect(
      svc.sendReply(adminCtx, {
        connectionId,
        conversationId,
        messageText: 'Tin nhắn bị timeout 503',
        idempotencyKey: 'ns-pg-ambig-001',
      }),
    ).rejects.toMatchObject({ code: 'SEND_IN_FLIGHT_OR_AMBIGUOUS', status: 409 });
    expect(mockRequests.length).toBe(2);

    // 3. Deterministic 400 -> FAILED.
    mockMode = 'fail400';
    await expect(
      svc.sendReply(adminCtx, {
        connectionId,
        conversationId,
        messageText: 'Tin nhắn bị từ chối 400',
        idempotencyKey: 'ns-pg-fail-001',
      }),
    ).rejects.toMatchObject({ code: 'PROVIDER_REJECTED', status: 422 });
    expect(mockRequests.length).toBe(3);

    // 4. Database-level I-03 CHECK constraint forbids non-human origin & I-05 trigger forbids mutating events.
    await expect(
      db.query(
        `INSERT INTO outbound_message_dispatch (
           workspace_id, connection_id, provider, page_id, conversation_id,
           idempotency_key, actor_user_id, actor_role, origin, message_text, payload_sha256, state
         ) VALUES ($1, $2::uuid, 'pancake', $3, $4, 'raw-ai-attempt', $5, 'admin', 'ai_agent', 'hi', 'abc', 'RESERVED')`,
        [workspaceId, connectionId, pageId, conversationId, adminUserId],
      ),
    ).rejects.toThrow(/check constraint/i);
    await expect(
      db.query(`DELETE FROM outbound_message_dispatch_event WHERE dispatch_id = $1::uuid`, [sent.dispatch.id]),
    ).rejects.toThrow(/append-only/i);

    // 5. Concurrent reserve() with identical key serializes deterministically (0 PG 23505 errors).
    const concurrentInput = {
      workspaceId,
      connectionId,
      provider: 'pancake' as const,
      pageId,
      conversationId,
      idempotencyKey: 'ns-pg-concurrent-001',
      actorUserId: adminUserId,
      actorRole: 'admin' as const,
      messageText: 'Concurrent race test',
      replyToMessageId: null,
      payloadSha256: 'sha256-concurrent-race-001',
    };
    const [r1, r2] = await Promise.all([dispatchStore.reserve(concurrentInput), dispatchStore.reserve(concurrentInput)]);
    expect([r1.status, r2.status].sort()).toEqual(['CONFLICT_IN_FLIGHT_OR_AMBIGUOUS', 'RESERVED']);

    // 6. Unassigned sales operator cannot send on an unlinked conversation (I-09).
    await expect(
      svc.sendReply(salesCtx, {
        connectionId,
        conversationId,
        messageText: 'Unassigned sales attempt',
        idempotencyKey: 'ns-pg-sales-unassigned-001',
      }),
    ).rejects.toMatchObject({ status: 404 });

    // 7. History listing returns recorded dispatches (3 sent + 1 concurrent RESERVED).
    const list = await svc.listDispatches(adminCtx, { connectionId, conversationId });
    expect(list.items.map((i) => i.state).sort()).toEqual(['AMBIGUOUS', 'CONFIRMED', 'FAILED', 'RESERVED']);
  });
});
