import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { describe, expect, it, vi } from 'vitest';
import { AppModule } from '../../app.module';
import { IntegrationIntake } from '../../application/integration/intake';
import { decodePancakeSynthetic, PANCAKE_SYNTHETIC_FIXTURE } from '../../adapters/pancake-synthetic/pancake-synthetic';
import { PANCAKE_J01_CONVERSATION_FIXTURE } from '../../ports/pancake-message-sighting';
import { admitSyncObservation } from '../../application/durable-sync/admission';
import { runPancakeSyntheticSync } from '../../application/durable-sync/pancake-fixture-sync';
import { TestOnlyProviderCredentialStore } from '../../application/provider-credentials/test-only-credential-store';
import { PgSourceIntegrationStore } from '../source-integration/pg-source-integration.store';
import { PgSyncCheckpointStore } from '../sync/pg-sync-checkpoint.store';
import { createPancakeHttpSyncRequest } from '../sync/pancake-http-sync';
import { PgMembershipStore } from '../membership/pg-membership.store';
import { Migrator, loadMigrations } from '../postgres/migrator';
import { PostgresService } from '../postgres/postgres.service';
import { ConfiguredHybridFixtureReader } from '../../adapters/hybrid-sdk/fixture-reader';
import { HYBRID_FIXTURE_READER } from '../../ports/hybrid-fixture-reader';

const suite = process.env.TEST_DATABASE_URL ? describe : describe.skip;
suite('Pancake message webhook fixture', () => {
  it('acquires and reconciles technical history without seeding any commercial records', async () => {
    const db = new PostgresService({ connectionString: process.env.TEST_DATABASE_URL });
    const workspaceId = 'qa-technical-' + randomUUID();
    const pageId = 'fixture-technical-page', conversationId = 'fixture-technical-thread';
    const token = 'pancake-fixture-' + randomBytes(32).toString('hex');
    const secret = randomBytes(32).toString('hex');
    const providerTime = '2026-12-01T01:00:00Z';
    let calls = 0, wrongScope = false;
    const provider = createServer((req, res) => {
      const url = new URL(req.url ?? '/', 'http://fixture.invalid');
      if (url.pathname !== '/api/public_api/v1/pages/' + pageId + '/conversations/' + conversationId + '/messages' ||
          url.searchParams.get('page_access_token') !== token) return res.writeHead(403).end();
      calls++;
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({
        success: true, page_id: pageId, conversation_id: conversationId, next_cursor: 'fixture-continuation',
        messages: [{ id: 'fixture-native-message', page_id: pageId, conversation_id: wrongScope ? 'fixture-other' : conversationId,
          inserted_at: providerTime, message: 'fixture-history-private', from: { name: 'fixture-private-sender' },
          type: 'INBOX', has_phone: false, attachments: [] },
          { id: 'fixture-second-message', page_id: pageId, conversation_id: conversationId }],
      }));
    });
    let app: NestFastifyApplication | undefined;
    try {
      await new Migrator(db, loadMigrations()).up();
      await db.query('INSERT INTO workspace(id,name) VALUES($1,$1)', [workspaceId]);
      const member = await new PgMembershipStore(db).grant({ workspaceId, issuer: 'https://fixture.invalid',
        subject: 'technical-admin', baseRole: 'admin' });
      const ctx = { workspaceId, userId: member.userId, role: 'admin' as const, isDemo: false };
      const source = new PgSourceIntegrationStore(db);
      const connection = await source.createConnection(ctx, { provider: 'pancake', route: 'pancake-synthetic', pageId });
      const scope = { workspaceId, connectionId: connection.id, pageId, accountId: pageId,
        providerSurface: 'pancake-conversations', target: { pageId, conversationId } };
      await new Promise<void>((resolve, reject) => { provider.once('error', reject); provider.listen(0, '127.0.0.1', resolve); });
      const baseUrl = 'http://127.0.0.1:' + (provider.address() as AddressInfo).port + '/';
      const env = { DEPLOYMENT_MODE: 'test', AIL_RESEARCH_ENABLED: 'true', AIL_SCOPE_ALLOWLIST: JSON.stringify([scope]),
        AIL_SIGNING_SECRET: randomBytes(32).toString('hex'), HYBRID_FIXTURE_ENABLED: 'true', AUTH_MODE: 'legacy', PILOT_STORE_MODE: 'memory',
        PANCAKE_WEBHOOK_FIXTURE_ENABLED: 'true', PANCAKE_WEBHOOK_FIXTURE_SECRET: secret, PANCAKE_TECHNICAL_HISTORY_ENABLED: 'true',
        PANCAKE_J01_CONTACT_FIXTURE_ENABLED: 'true' };
      for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
      const reader = new ConfiguredHybridFixtureReader(JSON.stringify([{ ...scope, baseUrl, accessToken: token, expiresAt: '2099-01-01T00:00:00Z' }]));
      const composition = await Test.createTestingModule({ imports: [AppModule] })
        .overrideProvider(PostgresService).useValue(new PostgresService({ connectionString: process.env.TEST_DATABASE_URL }))
        .overrideProvider(HYBRID_FIXTURE_READER).useValue(reader).compile();
      app = composition.createNestApplication<NestFastifyApplication>(new FastifyAdapter(), { logger: false });
      app.setGlobalPrefix('v1');
      await app.init();
      const enrollment = await app.get(IntegrationIntake).enrollAsPrincipal(ctx, { connectionId: connection.id });
      const headers = { authorization: 'Bearer ' + enrollment.token };
      const counts = async () => (await db.query(`SELECT
          (SELECT count(*) FROM lead WHERE workspace_id=$1)::int AS leads,
          (SELECT count(*) FROM customer WHERE workspace_id=$1)::int AS customers,
          (SELECT count(*) FROM handoff WHERE workspace_id=$1)::int AS handoffs,
          (SELECT count(*) FROM source_native_message WHERE workspace_id=$1)::int AS mappings,
          (SELECT count(*) FROM source_receipt WHERE workspace_id=$1)::int AS source_receipts,
          (SELECT count(*) FROM commercial_envelope WHERE workspace_id=$1)::int AS envelopes,
          (SELECT count(*) FROM attention_obligation WHERE workspace_id=$1)::int AS attention,
          (SELECT count(*) FROM pilot_work_item WHERE workspace_id=$1)::int AS work`, [workspaceId])).rows[0];
      const before = await counts();
      expect(Object.values(before)).toEqual(Array<number>(8).fill(0));
      const { originalMeta: _originalMeta, ...fixture } = structuredClone(PANCAKE_SYNTHETIC_FIXTURE);
      fixture.payload.page_id = pageId;
      fixture.payload.data.conversation.id = conversationId;
      Object.assign(fixture.payload.data.message, { id: 'fixture-native-message', page_id: pageId, conversation_id: conversationId,
        inserted_at: providerTime, message: PANCAKE_J01_CONVERSATION_FIXTURE.message, type: 'INBOX', has_phone: true, attachments: [] });
      const raw = Buffer.from(JSON.stringify(fixture));
      const webhook = await app.inject({ method: 'POST', url: '/v1/hybrid/pancake/webhook',
        headers: { ...headers, 'x-pancake-signature': 'sha256=' + createHmac('sha256', secret).update(raw).digest('hex') },
        payload: { enrollmentId: enrollment.enrollmentId, captureId: 'fixture-webhook', sequence: 1, payloadBase64: raw.toString('base64') } });
      expect(webhook.statusCode, webhook.body).toBe(201);
      expect(await counts()).toEqual(before);
      const acquire = (sequence = 2) => app!.inject({ method: 'POST', url: '/v1/hybrid/pancake/technical-history', headers,
        payload: { enrollmentId: enrollment.enrollmentId, captureId: 'fixture-history-' + sequence, sequence } });
      const history = await acquire();
      expect(history.statusCode, history.body).toBe(201);
      expect((await acquire()).json()).toMatchObject({ disposition: 'duplicate', receiptId: history.json().receiptId });
      expect(calls).toBe(1);
      expect(await counts()).toEqual(before);
      const reconcile = () => app!.inject({ method: 'GET', url: '/v1/hybrid/pancake/technical-message-reconciliation', headers });
      const view = await reconcile();
      expect(view.statusCode, view.body).toBe(200);
      expect(view.json()).toMatchObject({ completeness: 'UNKNOWN', coverage: { inspected: 3, providerContinuation: 'PRESENT' },
        items: [{ identity: { messageId: 'fixture-native-message' }, status: 'matched',
          metadataAgreement: { phoneDetection: { status: 'DISAGREEMENT' } }, deliveries: [
          { receiptId: webhook.json().receiptId, receiptStore: 'integration_receipt', delivery: 'webhook', acquisition: 'SIGNED_WEBHOOK' },
          { receiptId: history.json().receiptId, receiptStore: 'integration_receipt', delivery: 'history', acquisition: 'ON_DEMAND_HISTORY' },
        ] }, { identity: { messageId: 'fixture-second-message' }, status: 'history_only', unknownFacts: ['occurredAt'] }] });
      expect(view.body).not.toMatch(/fixture-private-sender|fixture-history-private|fixture-continuation|learner@example.invalid/u);
      const resolveReceipt = (receiptId: string, messageId: string) =>
        app!.get(IntegrationIntake).resolvePancakeTechnicalReceipt(headers.authorization, { receiptId, messageId });
      await expect(resolveReceipt(history.json().receiptId, 'fixture-native-message')).resolves.toMatchObject({
        workspaceId, connectionId: connection.id, pageId, conversationId, completeness: 'UNKNOWN',
        receipt: { receiptId: history.json().receiptId, captureId: 'fixture-history-2',
          originalEnrollmentId: enrollment.enrollmentId, payloadDigest: expect.stringMatching(/^[a-f0-9]{64}$/u), delivery: 'history' },
        qualificationFacts: { textPresence: 'UNKNOWN', contactPresence: 'UNKNOWN',
          channel: 'INBOX', phoneDetection: 'NOT_DETECTED', attachmentMetadata: 'ABSENT', parentCommentId: null,
          provenance: { receiptId: history.json().receiptId, delivery: 'history', textPresence: 'UNKNOWN',
            historyMetadata: 'HISTORY_MESSAGE_FIELDS' } },
      });
      const webhookObservation = await resolveReceipt(webhook.json().receiptId, 'fixture-native-message');
      expect(webhookObservation.qualificationFacts).toEqual({
        senderRole: 'UNKNOWN', direction: 'UNKNOWN', echo: 'UNKNOWN', textPresence: 'PRESENT', originalTextAvailability: 'UNKNOWN',
        contactPresence: 'PRESENT', contactOrigin: 'UNKNOWN', replyToMessageId: 'UNKNOWN', channel: 'INBOX', parentCommentId: null,
        phoneDetection: 'DETECTED', attachmentMetadata: 'ABSENT',
        provenance: { receiptId: webhook.json().receiptId, delivery: 'webhook', textPresence: 'WEBHOOK_HAS_TEXT',
          contactPresence: 'SIGNED_J01_CONVERSATION_FIXTURE', webhookMetadata: 'WEBHOOK_MESSAGE_FIELDS', acquisition: 'SIGNED_WEBHOOK' },
      });
      const ref = { receiptId: webhook.json().receiptId, messageId: 'fixture-native-message' };
      const resolveContext = () => app!.get(IntegrationIntake).resolvePancakeSyntheticConversation(headers.authorization, ref);
      await expect(resolveContext()).resolves.toMatchObject({ ...PANCAKE_J01_CONVERSATION_FIXTURE,
        provenance: { workspaceId, pageId, conversationId, ...ref } });
      expect(JSON.stringify(webhookObservation)).not.toContain(PANCAKE_J01_CONVERSATION_FIXTURE.contact.value);
      const persisted = await db.query('SELECT metadata FROM integration_receipt WHERE id=$1', [webhook.json().receiptId]);
      expect(JSON.stringify(persisted.rows)).not.toContain(PANCAKE_J01_CONVERSATION_FIXTURE.contact.value);
      await expect(resolveReceipt(webhook.json().receiptId, 'fixture-second-message'))
        .rejects.toMatchObject({ code: 'OBSERVATION_NOT_FOUND' });
      expect(await counts()).toEqual(before);
      await new Promise(resolve => setTimeout(resolve, 1050));
      wrongScope = true;
      expect((await acquire(3)).statusCode).toBe(502);
      await source.revokeConnection(ctx, connection.id);
      expect((await reconcile()).statusCode).toBe(403);
      expect((await acquire()).statusCode).toBe(403);
      await expect(resolveReceipt(history.json().receiptId, 'fixture-native-message'))
        .rejects.toMatchObject({ code: 'SOURCE_CONNECTION_UNAVAILABLE' });
      await expect(resolveContext()).rejects.toMatchObject({ code: 'SOURCE_CONNECTION_UNAVAILABLE' });
      expect((await db.query('SELECT id FROM integration_receipt WHERE enrollment_id=$1', [enrollment.enrollmentId])).rowCount).toBe(2);
    } finally {
      await app?.close();
      provider.closeAllConnections();
      if (provider.listening) await new Promise<void>(resolve => provider.close(() => resolve()));
      await db.onModuleDestroy();
      vi.unstubAllEnvs();
    }
  }, 15_000);

  it('reconciles signed inbound and two history pages without creating additional commercial observations', async () => {
    const db = new PostgresService({ connectionString: process.env.TEST_DATABASE_URL });
    const workspaceId = 'qa-inbound-' + randomUUID();
    const pageId = 'fixture-pancake-page';
    const conversationId = 'fixture-pancake-conversation';
    const secret = randomBytes(32).toString('hex');
    let app: NestFastifyApplication | undefined;
    try {
      await new Migrator(db, loadMigrations()).up();
      await db.query('INSERT INTO workspace(id,name) VALUES ($1,$1)', [workspaceId]);
      const membership = await new PgMembershipStore(db).grant({ workspaceId, issuer: 'https://fixture.invalid', subject: 'inbound-admin', baseRole: 'admin' });
      const ctx = { workspaceId, userId: membership.userId, role: 'admin' as const, isDemo: false };
      const sources = new PgSourceIntegrationStore(db);
      const { id: connectionId } = await sources.createConnection(ctx, { provider: 'pancake', route: 'pancake-synthetic', pageId });
      const scope = { workspaceId, connectionId, pageId, accountId: pageId, providerSurface: 'pancake-conversations', target: { pageId, conversationId } };
      const env = {
        AIL_RESEARCH_ENABLED: 'true', AIL_SIGNING_SECRET: randomBytes(32).toString('hex'), AIL_SCOPE_ALLOWLIST: JSON.stringify([scope]),
        DEPLOYMENT_MODE: 'test', HYBRID_FIXTURE_ENABLED: 'true', PILOT_STORE_MODE: 'memory', AUTH_MODE: 'legacy',
        PANCAKE_WEBHOOK_FIXTURE_ENABLED: 'true', PANCAKE_WEBHOOK_FIXTURE_SECRET: secret,
      };
      for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
      const module = await Test.createTestingModule({ imports: [AppModule] })
        .overrideProvider(PostgresService).useValue(new PostgresService({ connectionString: process.env.TEST_DATABASE_URL })).compile();
      app = module.createNestApplication<NestFastifyApplication>(new FastifyAdapter(), { logger: false });
      await app.init();
      const intake = app.get(IntegrationIntake);
      const enrollment = await intake.enrollAsPrincipal(ctx, { connectionId });
      const { originalMeta: _originalMeta, ...fixture } = structuredClone(PANCAKE_SYNTHETIC_FIXTURE);
      fixture.payload.page_id = pageId;
      fixture.payload.data.conversation.id = conversationId;
      fixture.payload.data.message.page_id = pageId;
      fixture.payload.data.message.conversation_id = conversationId;
      fixture.payload.data.message.id = 'fixture-message-1';
      fixture.payload.data.message.message = 'Fabricated webhook content excluded from receipts';
      const send = (body: unknown = fixture, correctSignature = true, sequence = 1) => {
        const raw = Buffer.from(JSON.stringify(body, null, 2));
        return app!.inject({
          method: 'POST', url: '/hybrid/pancake/webhook',
          headers: { authorization: 'Bearer ' + enrollment.token,
            'x-pancake-signature': 'sha256=' + createHmac('sha256', secret).update(correctSignature ? raw : 'other-bytes').digest('hex') },
          payload: { enrollmentId: enrollment.enrollmentId, captureId: sequence === 1 ? 'fixture-delivery' : 'fixture-delivery-' + sequence,
            sequence, payloadBase64: raw.toString('base64') },
        });
      };
      expect((await send(fixture, false)).statusCode).toBe(401);
      const wrongScope = structuredClone(fixture);
      wrongScope.payload.data.conversation.id = 'fixture-other-conversation';
      wrongScope.payload.data.message.conversation_id = 'fixture-other-conversation';
      expect((await send(wrongScope)).statusCode).toBe(403);
      const first = await send();
      expect(first.statusCode, first.body).toBe(201);
      expect(first.json()).toMatchObject({ disposition: 'stored', completeness: 'UNKNOWN', verification: 'UNVERIFIED' });
      expect((await send()).json()).toMatchObject({ disposition: 'duplicate', receiptId: first.json().receiptId });
      const edited = structuredClone(fixture);
      Object.assign(edited.payload.data.message, { is_removed: true });
      expect((await send(edited)).statusCode).toBe(409);
      const receipts = await db.query('SELECT metadata FROM integration_receipt WHERE enrollment_id=$1', [enrollment.enrollmentId]);
      expect(receipts.rows).toHaveLength(1);
      expect(receipts.rows[0].metadata.observation.hybridEnvelope).toMatchObject({
        authority: 'official_webhook', fixture: true, native: { objectType: 'message', objectId: 'fixture-message-1', parentId: conversationId },
        payload: { facts: { hasText: 'yes', lifecycle: 'upsert-observed' } },
      });
      expect(JSON.stringify(receipts.rows)).not.toContain(fixture.payload.data.message.message);
      expect((await db.query('SELECT id FROM lead WHERE workspace_id=$1', [workspaceId])).rows).toHaveLength(0);

      const reconcile = () => app!.inject({ method: 'GET', url: '/hybrid/pancake/message-reconciliation',
        headers: { authorization: 'Bearer ' + enrollment.token } });
      expect((await reconcile()).json()).toMatchObject({ completeness: 'UNKNOWN',
        coverage: { basis: 'COMMITTED_DELIVERIES', inspected: 1, limit: 100, truncated: false }, items: [{ status: 'webhook_only' }] });
      const token = 'pancake-fixture-' + randomBytes(32).toString('hex');
      const workerEnv = { DEPLOYMENT_MODE: 'test', PANCAKE_HTTP_SYNC_FIXTURE_ENABLED: 'true' };
      const credentials = new TestOnlyProviderCredentialStore('test', true);
      const { credentialId } = await credentials.configure(ctx, { workspaceId, connectionId, provider: 'pancake',
        accountId: pageId, scopes: ['messages.read'] }, token);
      const principal = await credentials.issuePrincipal(ctx, credentialId);
      const offsets: (string | null)[] = [];
      const server = createServer((request, response) => {
        const url = new URL(request.url ?? '/', 'http://127.0.0.1');
        if (url.pathname !== `/api/public_api/v1/pages/${pageId}/conversations/${conversationId}/messages` ||
            url.searchParams.get('page_access_token') !== token) { response.writeHead(403).end(); return; }
        const cursor = url.searchParams.get('next_cursor');
        offsets.push(cursor);
        response.setHeader('Content-Type', 'application/json');
        response.end(JSON.stringify({ success: true, page_id: pageId, conversation_id: conversationId,
          next_cursor: cursor === null ? 'next' : null, messages: [{ id: cursor === null ? 'fixture-message-1' : 'fixture-missed',
            page_id: pageId, conversation_id: conversationId, message: 'Fabricated history content excluded from view',
            observed_at: '2026-11-21T00:00:00Z', inserted_at: '2026-11-20T00:00:00Z' }] }));
      });
      try {
        await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
        const request = createPancakeHttpSyncRequest(principal, { baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
          workspaceId, connectionId, pageId, conversationId }, credentials, decodePancakeSynthetic, workerEnv);
        const outcome = await runPancakeSyntheticSync(principal, 'fixture-worker', {
          maxPages: 2, maxItems: 20, requestTimeoutMs: 2_000, leaseMs: 5_000,
        }, {
          checkpointStore: authorize => new PgSyncCheckpointStore(db, admitSyncObservation, authorize),
          getConnection: (workspace, connection) => sources.getConnection(workspace, connection), credentials,
        }, request);
        expect(outcome.status).toBe('complete');
      } finally {
        server.closeAllConnections();
        await new Promise<void>(resolve => server.close(() => resolve()));
      }
      expect(offsets).toEqual([null, 'next']);
      const before = await db.query('SELECT count(*)::int AS count FROM lead WHERE workspace_id=$1', [workspaceId]);
      const reconciled = await reconcile();
      expect(reconciled.statusCode, reconciled.body).toBe(200);
      expect(reconciled.json()).toMatchObject({ workspaceId, connectionId, providerSurface: 'pancake-conversations',
        completeness: 'UNKNOWN', verification: 'UNVERIFIED', items: [
        { identity: { messageId: 'fixture-message-1' }, status: 'matched', deliveries: [
          { delivery: 'webhook', receiptId: first.json().receiptId, captureId: 'fixture-delivery', observedAt: fixture.observedAt, hasText: 'yes' },
          { delivery: 'history', captureId: null, observedAt: '2026-11-21T00:00:00Z', hasText: null },
        ] },
        { identity: { messageId: 'fixture-missed' }, status: 'history_only' },
      ] });
      expect(reconciled.body).not.toContain('Fabricated history content');
      expect(reconciled.body).not.toContain(token);
      expect(before.rows).toEqual([{ count: 0 }]); // Conversation history is retained without fabricating commercial Leads.
      for (let sequence = 2; sequence <= 99; sequence++) {
        expect((await send(fixture, true, sequence)).statusCode).toBe(201);
      }
      const bounded = await reconcile();
      expect(bounded.statusCode).toBe(200);
      expect(bounded.json()).toMatchObject({ contentEligibility: 'METADATA_ONLY', completeness: 'UNKNOWN',
        coverage: { basis: 'COMMITTED_DELIVERIES', inspected: 100, limit: 100, truncated: true },
        items: [{ presence: 'matched' }, { presence: 'history_only' }],
      });
      expect((await db.query('SELECT count(*)::int AS count FROM lead WHERE workspace_id=$1', [workspaceId])).rows).toEqual(before.rows);
      await sources.revokeConnection(ctx, connectionId);
      expect((await reconcile()).statusCode).toBe(403);
      await intake.revokeAsPrincipal(ctx, { enrollmentId: enrollment.enrollmentId });
      expect((await send()).statusCode).toBe(401);
      expect((await reconcile()).statusCode).toBe(401);
      vi.stubEnv('PANCAKE_WEBHOOK_FIXTURE_ENABLED', 'false');
      expect((await send()).statusCode).toBe(404);
      expect((await reconcile()).statusCode).toBe(404);
    } finally {
      await app?.close();
      await db.onModuleDestroy();
      vi.unstubAllEnvs();
    }
  }, 15_000);
});
