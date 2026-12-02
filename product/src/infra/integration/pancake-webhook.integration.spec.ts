import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { describe, expect, it, vi } from 'vitest';
import { AppModule } from '../../app.module';
import { IntegrationIntake } from '../../application/integration/intake';
import { PANCAKE_SYNTHETIC_FIXTURE } from '../../adapters/pancake-synthetic/pancake-synthetic';
import { PgMembershipStore } from '../membership/pg-membership.store';
import { Migrator, loadMigrations } from '../postgres/migrator';
import { PostgresService } from '../postgres/postgres.service';

const suite = process.env.TEST_DATABASE_URL ? describe : describe.skip;
suite('Pancake message webhook fixture', () => {
  it('records only minimized message evidence and rejects replay changes, scope failures and revocation', async () => {
    const db = new PostgresService({ connectionString: process.env.TEST_DATABASE_URL });
    const workspaceId = 'qa-inbound-' + randomUUID();
    const pageId = 'fixture-pancake-page';
    const conversationId = 'fixture-pancake-conversation';
    const connectionId = randomUUID();
    const secret = randomBytes(32).toString('hex');
    const scope = { workspaceId, connectionId, pageId, accountId: pageId, providerSurface: 'pancake-conversations', target: { pageId, conversationId } };
    let app: NestFastifyApplication | undefined;
    try {
      await new Migrator(db, loadMigrations()).up();
      await db.query('INSERT INTO workspace(id,name) VALUES ($1,$1)', [workspaceId]);
      const membership = await new PgMembershipStore(db).grant({ workspaceId, issuer: 'https://fixture.invalid', subject: 'inbound-admin', baseRole: 'admin' });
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
      const ctx = { workspaceId, userId: membership.userId, role: 'admin' as const, isDemo: false };
      const enrollment = await intake.enrollAsPrincipal(ctx, { connectionId });
      const { originalMeta: _originalMeta, ...fixture } = structuredClone(PANCAKE_SYNTHETIC_FIXTURE);
      fixture.payload.page_id = pageId;
      fixture.payload.data.conversation.id = conversationId;
      fixture.payload.data.message.page_id = pageId;
      fixture.payload.data.message.conversation_id = conversationId;
      fixture.payload.data.message.message = 'Fabricated webhook content excluded from receipts';
      const send = (body: unknown = fixture, correctSignature = true) => {
        const raw = Buffer.from(JSON.stringify(body, null, 2));
        return app!.inject({
          method: 'POST', url: '/hybrid/pancake/webhook',
          headers: { authorization: 'Bearer ' + enrollment.token,
            'x-pancake-signature': 'sha256=' + createHmac('sha256', secret).update(correctSignature ? raw : 'other-bytes').digest('hex') },
          payload: { enrollmentId: enrollment.enrollmentId, captureId: 'fixture-delivery', sequence: 1, payloadBase64: raw.toString('base64') },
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
        authority: 'official_webhook', fixture: true, native: { objectType: 'message', objectId: 'synthetic-message-1', parentId: conversationId },
        payload: { facts: { hasText: 'yes', lifecycle: 'upsert-observed' } },
      });
      expect(JSON.stringify(receipts.rows)).not.toContain(fixture.payload.data.message.message);
      expect((await db.query('SELECT id FROM lead WHERE workspace_id=$1', [workspaceId])).rows).toHaveLength(0);
      await intake.revokeAsPrincipal(ctx, { enrollmentId: enrollment.enrollmentId });
      expect((await send()).statusCode).toBe(401);
      vi.stubEnv('PANCAKE_WEBHOOK_FIXTURE_ENABLED', 'false');
      expect((await send()).statusCode).toBe(404);
    } finally {
      await app?.close();
      await db.onModuleDestroy();
      vi.unstubAllEnvs();
    }
  }, 15_000);
});
