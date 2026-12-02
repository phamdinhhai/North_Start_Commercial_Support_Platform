import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { describe, expect, it, vi } from 'vitest';
import { AppModule } from '../../app.module';
import { IntegrationIntake } from '../../application/integration/intake';
import { decodePancakeSynthetic, PANCAKE_SYNTHETIC_FIXTURE } from '../../adapters/pancake-synthetic/pancake-synthetic';
import { admitSyncObservation } from '../../application/durable-sync/admission';
import { runPancakeSyntheticSync } from '../../application/durable-sync/pancake-fixture-sync';
import { TestOnlyProviderCredentialStore } from '../../application/provider-credentials/test-only-credential-store';
import { PgSourceIntegrationStore } from '../source-integration/pg-source-integration.store';
import { PgSyncCheckpointStore } from '../sync/pg-sync-checkpoint.store';
import { createPancakeHttpSyncRequest } from '../sync/pancake-http-sync';
import { PgMembershipStore } from '../membership/pg-membership.store';
import { Migrator, loadMigrations } from '../postgres/migrator';
import { PostgresService } from '../postgres/postgres.service';

const suite = process.env.TEST_DATABASE_URL ? describe : describe.skip;
suite('Pancake message webhook fixture', () => {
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
      expect(before.rows).toEqual([{ count: 2 }]); // History still uses native intake and can seed.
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
