import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHash, randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { AUTH_CONTEXT_RESOLVER, type AuthContext, type AuthContextResolver } from '../../ports/auth';
import { ADAPTIVE_ACQUISITION_STORE, ADAPTIVE_RECONCILER_STORE } from '../../ports/adaptive-runtime-ports';
import { OidcAuthModule } from '../auth/oidc-auth.module';
import { ConnectorsModule } from '../../scripts/connectors.module';
import { Migrator, loadMigrations } from '../postgres/migrator';
import { PostgresService } from '../postgres/postgres.service';
import { PgSourceIntegrationStore } from '../source-integration/pg-source-integration.store';
import { fetchMediaWithRedirectGuard } from '../media/pg-media-asset.store';
import { PancakeDurableHistoryService } from '../../application/integration/pancake-durable-history.service';
import type { PancakeHistoricalPageSource } from '../../application/integration/pancake-resumable-history';
import type { AdaptiveAcquisitionStorePort, CrossRouteReconcilerPort } from '../../ports/adaptive-runtime-ports';

const suite = process.env.TEST_DATABASE_URL ? describe : describe.skip;

// Valid minimal 1x1 PNG binary
const REAL_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
);

// Valid playable 0.25s 8kHz mono 8-bit PCM WAV binary (44-byte RIFF/WAVE header + 2000 samples)
function makePlayableWav(): Buffer {
  const sampleRate = 8000;
  const numSamples = 2000;
  const buf = Buffer.alloc(44 + numSamples);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + numSamples, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(1, 22); // mono
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate, 28);
  buf.writeUInt16LE(1, 32);
  buf.writeUInt16LE(8, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(numSamples, 40);
  for (let i = 0; i < numSamples; i += 1) {
    buf[44 + i] = Math.round(128 + 60 * Math.sin((2 * Math.PI * 440 * i) / sampleRate));
  }
  return buf;
}

const REAL_WAV = makePlayableWav();
const REAL_PDF = Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\n%%EOF\n', 'utf8');

suite('AG-01/AG-02/AG-03/AG-05/AG-06/AG-07 Composed NestJS + PG16 Vertical Slice Acceptance', () => {
  let db: PostgresService;
  const wsId = `composed-ag-${randomUUID()}`;
  const adminCtx: AuthContext = { workspaceId: wsId, userId: 'u-composed-admin', role: 'admin', isDemo: false };
  const salesCtx: AuthContext = { workspaceId: wsId, userId: 'u-composed-sales', role: 'sales', isDemo: false };

  const bootNestApp = async (): Promise<NestFastifyApplication> => {
    const resolver: AuthContextResolver = {
      resolve: (req) => {
        const h = (req as { headers?: Record<string, string | undefined> }).headers ?? {};
        const role = h['x-test-role'];
        if (role === 'admin') return adminCtx;
        if (role === 'sales') return salesCtx;
        return null;
      },
    };
    const mod = await Test.createTestingModule({
      imports: [OidcAuthModule, ConnectorsModule],
    })
      .overrideProvider(PostgresService)
      .useValue(db)
      .overrideProvider(AUTH_CONTEXT_RESOLVER)
      .useValue(resolver)
      .compile();
    const app = mod.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    app.setGlobalPrefix('v1');
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    return app;
  };

  let prevStoreMode: string | undefined;
  let prevDbUrl: string | undefined;

  beforeAll(async () => {
    prevStoreMode = process.env.PILOT_STORE_MODE;
    prevDbUrl = process.env.DATABASE_URL;
    process.env.PILOT_STORE_MODE = 'postgres';
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    db = new PostgresService({ connectionString: process.env.TEST_DATABASE_URL });
    await new Migrator(db, loadMigrations()).up();
    await db.query('INSERT INTO workspace(id,name) VALUES($1,$1)', [wsId]);
  });

  afterAll(async () => {
    if (prevStoreMode === undefined) delete process.env.PILOT_STORE_MODE;
    else process.env.PILOT_STORE_MODE = prevStoreMode;
    if (prevDbUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = prevDbUrl;
    await db?.onModuleDestroy();
  });

  it('proves AG-01/AG-06 real NestJS HTTP adaptive routes, durable repair proposals across full app restart, independent approval & synthetic dispatch', async () => {
    const app1 = await bootNestApp();
    let proposalId = '';
    try {
      // Unauthenticated request fails closed (401)
      const unauth = await app1.inject({ method: 'GET', url: '/v1/integrations/adaptive/routes' });
      expect(unauth.statusCode).toBe(401);

      // Register durable route through real NestJS HTTP controller
      const upserted = await app1.inject({
        method: 'POST',
        url: '/v1/integrations/adaptive/routes',
        headers: { 'x-test-role': 'admin' },
        payload: {
          routeId: 'pk-composed-route',
          connectionId: null,
          provider: 'pancake',
          accountOrResource: 'page-composed-1',
          objectType: 'conversation_message',
          routeFamily: 'official_rest_sdk_mcp',
          acquisitionModes: ['backfill', 'reconciliation'],
          fieldCoverage: ['conversationId', 'messageId', 'occurredAt'],
          allowedScope: ['messages.read'],
          authorizationGrantRef: null,
          credentialId: null,
          qualificationState: 'QUALIFIED_OFFLINE',
          freshnessTargetMinutes: 15,
          retentionPolicy: 'immutable_365d',
          costEstimate: 'low_api_quota',
          rateLimitBehavior: 'backoff',
          replaySupport: 'cursor',
          authorityPrecedence: 100,
          contentPrivacyBoundary: 'full_authorized_content',
          lastSuccessAt: null,
          lastFailureReason: null,
          unavailableReason: 'Pending OD-04-ADAPTIVE-PAN-META',
        },
      });
      expect(upserted.statusCode).toBe(201);

      // Create durable repair proposal via HTTP
      const propRes = await app1.inject({
        method: 'POST',
        url: '/v1/integrations/adaptive/proposals',
        headers: { 'x-test-role': 'admin' },
        payload: {
          routeId: 'pk-composed-route',
          provider: 'pancake',
          objectType: 'conversation_message',
          requestedScope: { partitionStart: '2026-12-10', partitionEnd: '2026-12-16' },
          evidenceSummary: 'Missing 2-day partition detected in offline audit',
          riskLevel: 'low',
        },
      });
      expect(propRes.statusCode).toBe(201);
      proposalId = propRes.json().proposalId;
    } finally {
      await app1.close();
    }

    // Full NestJS application restart (brand-new instance) -> proposal MUST persist & survive!
    const app2 = await bootNestApp();
    try {
      const overview = await app2.inject({ method: 'GET', url: '/v1/integrations/adaptive/routes', headers: { 'x-test-role': 'admin' } });
      expect(overview.statusCode).toBe(200);
      const body = overview.json();
      expect(body.routes.some((r: { routeId: string }) => r.routeId === 'pk-composed-route')).toBe(true);
      expect(body.proposals.some((p: { proposalId: string; status: string }) => p.proposalId === proposalId && p.status === 'proposed')).toBe(true);

      // Dispatching BEFORE approval fails closed (409)
      const premature = await app2.inject({
        method: 'POST',
        url: `/v1/integrations/adaptive/proposals/${proposalId}/dispatch-synthetic`,
        headers: { 'x-test-role': 'admin' },
        payload: {},
      });
      expect(premature.statusCode).toBe(409);

      // Approve -> then Dispatch synthetic -> real durable job + reconciled receipt!
      const approved = await app2.inject({
        method: 'POST',
        url: `/v1/integrations/adaptive/proposals/${proposalId}/approve`,
        headers: { 'x-test-role': 'admin' },
        payload: {},
      });
      expect(approved.statusCode).toBe(201);
      expect(approved.json().status).toBe('approved');

      const dispatched = await app2.inject({
        method: 'POST',
        url: `/v1/integrations/adaptive/proposals/${proposalId}/dispatch-synthetic`,
        headers: { 'x-test-role': 'admin' },
        payload: {},
      });
      expect(dispatched.statusCode).toBe(201);
      expect(dispatched.json().proposal.status).toBe('completed');
      expect(dispatched.json().job.status).toBe('completed');
      expect(dispatched.json().syntheticControlPlaneOnly).toBe(true);
      expect(dispatched.json().operationalCoverageMutated).toBe(false);
      expect(dispatched.json().reconciled.resolvedFields.syntheticControlPlaneOnly).toBe(true);
    } finally {
      await app2.close();
    }
  });

  it('proves AG-05 real NestJS media HTTP binary streaming (PNG/WAV/PDF), RBAC, 410 revocation, proactive TTL purge & streaming byte cap + DNS rebind block', async () => {
    // 1. Streaming hard cap aborts BEFORE reading full stream & DNS rebind to 127.0.0.1 is blocked
    let chunksRead = 0;
    let cancelled = false;
    await expect(
      fetchMediaWithRedirectGuard(
        'https://content.pancake.vn/huge.bin',
        async () => ({
          status: 200,
          headers: { get: () => null },
          body: {
            getReader: () => ({
              read: async () => {
                chunksRead += 1;
                return { done: false, value: new Uint8Array(600) };
              },
              cancel: async () => { cancelled = true; },
            }),
          },
        }),
        { maxBytes: 1000, dnsLookup: async () => [{ address: '104.21.10.20' }] },
      ),
    ).rejects.toMatchObject({ code: 'MEDIA_SIZE_EXCEEDED', status: 413 });
    expect(chunksRead).toBe(2);
    expect(cancelled).toBe(true);

    await expect(
      fetchMediaWithRedirectGuard(
        'https://content.pancake.vn/rebind.jpg',
        async () => ({ status: 200, headers: { get: () => 'image/jpeg' }, arrayBuffer: async () => new ArrayBuffer(0) }),
        { maxBytes: 1000, dnsLookup: async () => [{ address: '127.0.0.1' }] },
      ),
    ).rejects.toMatchObject({ code: 'SSRF_DNS_REBIND_PRIVATE_IP_BLOCKED', status: 400 });

    // 2. Real NestJS HTTP binary media ingest -> stream -> RBAC -> revoke (410) -> proactive TTL purge
    const app = await bootNestApp();
    try {
      const ingestAsset = async (buf: Buffer, mime: string, ref: string, storageMode: 'durable_storage' | 'temporary_cache' = 'durable_storage') => {
        const res = await app.inject({
          method: 'POST',
          url: '/v1/media/ingest',
          headers: { 'x-test-role': 'admin' },
          payload: {
            domain: 'conversation_attachment',
            storageMode,
            provider: 'pancake',
            sourceObjectRef: ref,
            mimeType: mime,
            contentBase64: buf.toString('base64'),
            ttlSeconds: 60,
          },
        });
        expect(res.statusCode).toBe(201);
        return res.json();
      };

      const pngAsset = await ingestAsset(REAL_PNG, 'image/png', 'conv-media-1:png');
      const wavAsset = await ingestAsset(REAL_WAV, 'audio/wav', 'conv-media-1:wav');
      const pdfAsset = await ingestAsset(REAL_PDF, 'application/pdf', 'conv-media-1:pdf');

      // Verify actual binary bytes & security headers over HTTP
      const pngStream = await app.inject({ method: 'GET', url: pngAsset.streamUrl, headers: { 'x-test-role': 'admin' } });
      expect(pngStream.statusCode).toBe(200);
      expect(pngStream.headers['content-type']).toBe('image/png');
      expect(pngStream.headers['x-content-type-options']).toBe('nosniff');
      expect(pngStream.headers['cache-control']).toBe('private, no-store');
      expect(createHash('sha256').update(pngStream.rawPayload).digest('hex')).toBe(pngAsset.sha256);

      const wavStream = await app.inject({ method: 'GET', url: wavAsset.streamUrl, headers: { 'x-test-role': 'admin' } });
      expect(wavStream.statusCode).toBe(200);
      expect(wavStream.headers['content-type']).toBe('audio/wav');
      expect(wavStream.rawPayload.equals(REAL_WAV)).toBe(true);

      const pdfStream = await app.inject({ method: 'GET', url: pdfAsset.streamUrl, headers: { 'x-test-role': 'admin' } });
      expect(pdfStream.statusCode).toBe(200);
      expect(pdfStream.headers['content-type']).toBe('application/pdf');
      expect(String(pdfStream.headers['content-disposition'])).toContain('attachment');
      expect(pdfStream.rawPayload.equals(REAL_PDF)).toBe(true);

      // Unauthorized sales rep cannot access media outside scope (403)
      const denied = await app.inject({ method: 'GET', url: pngAsset.streamUrl, headers: { 'x-test-role': 'sales' } });
      expect(denied.statusCode).toBe(403);

      // Revocation permanently returns 410 MEDIA_REVOKED
      const rev = await app.inject({ method: 'POST', url: `/v1/media/${pngAsset.assetId}/revoke`, headers: { 'x-test-role': 'admin' }, payload: {} });
      expect(rev.statusCode).toBe(201);
      const afterRev = await app.inject({ method: 'GET', url: pngAsset.streamUrl, headers: { 'x-test-role': 'admin' } });
      expect(afterRev.statusCode).toBe(410);

      // Proactive TTL purge scrubs expired cache WITHOUT user accessing it!
      const tempAsset = await ingestAsset(REAL_PNG, 'image/png', 'conv-media-1:temp', 'temporary_cache');
      await db.query(`UPDATE media_asset_record SET retention_expires_at = now() - interval '5 minutes' WHERE asset_id=$1`, [tempAsset.assetId]);
      const purgeRes = await app.inject({ method: 'POST', url: '/v1/media/purge-expired', headers: { 'x-test-role': 'admin' }, payload: {} });
      expect(purgeRes.statusCode).toBe(201);
      expect(purgeRes.json().purgedCount).toBeGreaterThanOrEqual(1);
      const scrubbed = (await db.query<{ state: string; cached_content_b64: string | null }>(`SELECT state, cached_content_b64 FROM media_asset_record WHERE asset_id=$1`, [tempAsset.assetId])).rows[0]!;
      expect(scrubbed.state).toBe('expired');
      expect(scrubbed.cached_content_b64).toBeNull();
    } finally {
      await app.close();
    }
  });

  it('proves AG-02/AG-03/AG-07 strict commercial intake inside PgSourceIntegrationStore, 250-msg resumable Pancake history across worker restart & latest-activity DESC Inbox chronology', async () => {
    const app = await bootNestApp();
    try {
      const acquisition = app.get<AdaptiveAcquisitionStorePort>(ADAPTIVE_ACQUISITION_STORE);
      const reconciler = app.get<CrossRouteReconcilerPort>(ADAPTIVE_RECONCILER_STORE);
      const sourceStore = new PgSourceIntegrationStore(db);

      const conn = await sourceStore.createConnection(adminCtx, { provider: 'pancake', route: 'pancake-synthetic', pageId: 'pg-hist-250' });
      await acquisition.upsertRoute(adminCtx, {
        routeId: 'pk-hist-250-route', connectionId: conn.id, provider: 'pancake', accountOrResource: 'pg-hist-250',
        objectType: 'conversation_message', routeFamily: 'official_rest_sdk_mcp', acquisitionModes: ['backfill'],
        fieldCoverage: ['conversationId', 'messageId', 'occurredAt'], allowedScope: ['messages.read'],
        authorizationGrantRef: null, credentialId: null, qualificationState: 'QUALIFIED_OFFLINE',
        freshnessTargetMinutes: 15, retentionPolicy: 'immutable', costEstimate: 'low_api_quota',
        rateLimitBehavior: 'backoff', replaySupport: 'cursor', authorityPrecedence: 100,
        contentPrivacyBoundary: 'full_authorized_content', lastSuccessAt: null, lastFailureReason: null, unavailableReason: null,
      });

      const msgs = Array.from({ length: 250 }, (_, idx) => ({
        id: `m-${String(idx + 1).padStart(3, '0')}`,
        from: { id: 'cust-support-1', name: 'Hoang Thu Trang' },
        is_from_page: false,
        inserted_at: new Date(Date.UTC(2026, 11, 17, 1, 0, idx)).toISOString(),
        message: `Hỗ trợ kỹ thuật tin #${idx + 1}`,
      }));
      const source: PancakeHistoricalPageSource = {
        fetchConversationDirectory: async (offset, limit) =>
          offset === 0 ? [{ id: 'conv-support-250', channel: 'messenger', customers: [{ id: 'cust-support-1', name: 'Hoang Thu Trang' }], tags: [{ text: 'CSKH' }] }].slice(0, limit) : [],
        fetchConversationMessages: async (_convId, offset, limit) => {
          const slice = msgs.slice(offset, offset + limit);
          return { messages: slice, hasMore: offset + slice.length < msgs.length };
        },
      };

      const historySvc = new PancakeDurableHistoryService(acquisition, reconciler, sourceStore);

      // Run 1 (worker-1): processes ONLY batch 1 (100 messages) then stops -> simulates worker restart!
      const run1 = await historySvc.executeResumableHistoryJob(adminCtx, {
        routeId: 'pk-hist-250-route', connectionId: conn.id, pageId: 'pg-hist-250',
        workerId: 'worker-1', source, maxMessagesPerBatch: 100, maxBatchesThisRun: 1,
        interactionCategory: 'customer_service', idempotencySalt: 'hist-250',
      });
      expect(run1.totalReceiptsPersisted).toBe(100);
      expect(run1.totalLeadsCreated).toBe(0); // AG-02: customer_service NEVER fabricates Leads!
      expect(run1.finalCursor?.activeMessageOffset).toBe(100);

      // Simulate lease expiry so worker-2 can take over after crash/restart
      await db.query(`UPDATE adaptive_acquisition_job SET lease_expires_at = now() - interval '5 minutes' WHERE job_id=$1`, [run1.jobId]);

      // Run 2 (worker-2): resumes from durable PG checkpoint cursor & completes remaining 150 messages!
      const run2 = await historySvc.executeResumableHistoryJob(adminCtx, {
        routeId: 'pk-hist-250-route', connectionId: conn.id, pageId: 'pg-hist-250',
        workerId: 'worker-2', source, maxMessagesPerBatch: 100, maxBatchesThisRun: 5,
        interactionCategory: 'customer_service', existingJobId: run1.jobId,
      });
      expect(run2.fencingToken).toBe(run1.fencingToken + 1);
      expect(run2.totalReceiptsPersisted).toBe(150);
      expect(run2.totalLeadsCreated).toBe(0);
      expect(run2.finalCursor).toBeNull();

      // Verify ALL 250 receipts persisted with ZERO Leads created!
      const receiptCount = Number((await db.query<{ c: string }>(`SELECT COUNT(*)::text AS c FROM source_receipt WHERE workspace_id=$1 AND conversation_id='conv-support-250'`, [wsId])).rows[0]!.c);
      const leadCount = Number((await db.query<{ c: string }>(`SELECT COUNT(*)::text AS c FROM lead WHERE workspace_id=$1`, [wsId])).rows[0]!.c);
      expect(receiptCount).toBe(250);
      expect(leadCount).toBe(0);

      // Ingest a NEWER sales conversation to verify AG-07 latest-activity DESC chronology + 1 legitimate Lead!
      await sourceStore.intake(adminCtx, conn.id, {
        schemaVersion: 1, receiptId: 'rcpt-newer-sales-1', provider: 'pancake', route: 'pancake-synthetic',
        accountId: 'pg-hist-250', sourceAuthority: 'synthetic_fixture', displayName: 'Khach Hang Moi Hon',
        lifecycle: 'upsert-observed', occurredAt: '2026-12-18T05:00:00.000Z', observedAt: '2026-12-18T05:00:01.000Z',
        completeness: 'UNKNOWN', verification: 'UNVERIFIED', synthetic: true,
        native: { system: 'pancake', pageId: 'pg-hist-250', conversationId: 'conv-newer-sales', messageId: 'ms-1', eventId: null, revision: null },
        rawPayload: {
          utterance: 'Em muốn đăng ký khóa IELTS ngay hôm nay', speaker: 'customer',
          original: { commercialIntakePolicy: 'strict', interactionCategory: 'sales_inquiry', hasExplicitCommercialTrigger: true },
        },
      });

      const page = await sourceStore.conversationPage(wsId, adminCtx.userId, { actorRole: 'admin', connectionId: conn.id });
      // AG-07: Latest activity conversation FIRST (conv-newer-sales at 2026-12-18 before conv-support-250 at 2026-12-17)!
      expect(page.items.map((c) => c.conversationId)).toEqual(['conv-newer-sales', 'conv-support-250']);
      expect(page.items[0]!.associatedLeads?.length).toBe(1);
      // AG-02: Support conversation visible WITHOUT any Lead!
      expect(page.items[1]!.associatedLeads?.length).toBe(0);
      // AG-07: Newest 100 messages returned (m-151 .. m-250, NOT oldest m-001 .. m-100!)
      expect(page.items[1]!.messages.length).toBe(100);
      expect(page.items[1]!.messages[0]!.messageId).toBe('m-151');
      expect(page.items[1]!.messages.at(-1)!.messageId).toBe('m-250');
      expect(page.items[1]!.messageHistoryTruncated).toBe(true);
      // P03 ID02: Unassigned leadless support conversations FAIL CLOSED for unassigned sales & viewer,
      // while explicitly assigned sales staff CAN access their assigned leadless conversation!
      const unassignedSalesPage = await sourceStore.conversationPage(wsId, 'sales-staff-1', { actorRole: 'sales', connectionId: conn.id });
      expect(unassignedSalesPage.items.map((c) => c.conversationId)).not.toContain('conv-support-250');
      await sourceStore.intake(adminCtx, conn.id, {
        schemaVersion: 1,
        receiptId: `rcpt-assigned-support-${randomUUID()}`,
        provider: 'pancake',
        route: 'pancake-synthetic',
        accountId: 'pg-hist-250',
        sourceAuthority: 'synthetic_fixture',
        displayName: 'Assigned Support User',
        lifecycle: 'upsert-observed',
        occurredAt: '2026-12-18T11:00:00.000Z',
        observedAt: '2026-12-18T11:00:01.000Z',
        completeness: 'UNKNOWN',
        verification: 'UNVERIFIED',
        synthetic: true,
        native: { system: 'pancake', pageId: 'pg-hist-250', conversationId: 'conv-support-assigned-1', messageId: 'm-assign-1', eventId: null, revision: null },
        rawPayload: { utterance: 'Hỗ trợ tài khoản', speaker: 'customer', original: { commercialIntakePolicy: 'strict', interactionCategory: 'customer_service', assigneeUserId: 'sales-assigned-1' } },
      });
      const assignedSalesPage = await sourceStore.conversationPage(wsId, 'sales-assigned-1', { actorRole: 'sales', connectionId: conn.id });
      expect(assignedSalesPage.items.map((c) => c.conversationId)).toEqual(['conv-support-assigned-1']);
      const otherSalesPage = await sourceStore.conversationPage(wsId, 'sales-other-2', { actorRole: 'sales', connectionId: conn.id });
      expect(otherSalesPage.items.length).toBe(0);
      const viewerPage = await sourceStore.conversationPage(wsId, 'viewer-staff-1', { actorRole: 'viewer', connectionId: conn.id });
      expect(viewerPage.items.length).toBe(0);
    } finally {
      await app.close();
    }
  }, 20_000);
});
