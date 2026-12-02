import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { randomBytes, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { AppModule } from '../../app.module';
import { IntegrationIntake } from '../../application/integration/intake';
import { PgMembershipStore } from '../membership/pg-membership.store';
import { Migrator, loadMigrations } from '../postgres/migrator';
import { PostgresService } from '../postgres/postgres.service';

const suite = process.env.TEST_DATABASE_URL ? describe : describe.skip;
suite('Meta Messenger fixture discovery and history', () => {
  const workspaceId = 'messenger-' + randomUUID();
  const pageId = '98543';
  const accountId = pageId;
  const target = { conversationId: 'fixture-t_allowed' };
  const scopes = ['meta-page-conversations', 'meta-page-message-history', 'meta-page-message-history'].map((providerSurface, index) =>
    ({ workspaceId, accountId, pageId, connectionId: 'fixture-messenger-' + index, providerSurface, target }));
  const calls: string[] = [];
  let allowConversation = true;
  const token = 'meta-fixture-' + randomBytes(16).toString('hex');
  const emulator = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://fixture.invalid');
    calls.push(url.pathname);
    if (req.method !== 'GET' || url.searchParams.get('access_token') !== token || url.searchParams.get('fields') !== 'id') {
      res.writeHead(403).end();
      return;
    }
    const send = (value: unknown) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(value));
    if (url.pathname === '/v27.0/' + pageId + '/conversations' && url.searchParams.get('platform') === 'messenger') {
      if (!url.searchParams.has('after')) return send({ data: [{ id: 't_other' }],
        paging: { next: 'https://fixture.invalid/never-follow', cursors: { after: 'page-next' } } });
      return send({ data: allowConversation ? [{ id: 't_allowed', snippet: 'private-message-marker' }] : [] });
    }
    if (url.pathname === '/v27.0/t_allowed/messages') return send({
      data: [{ id: 'm_observed', message: 'private-message-marker', from: { id: 'private-participant-marker' } }],
      paging: { next: 'https://fixture.invalid/never-follow', cursors: { after: 'private-cursor-marker' } },
    });
    res.writeHead(404).end();
  });

  let db: PostgresService | undefined;
  let app: NestFastifyApplication | undefined;
  let actor = '';
  let origin = '';
  beforeAll(async () => {
    db = new PostgresService({ connectionString: process.env.TEST_DATABASE_URL });
    await new Migrator(db, loadMigrations()).up();
    await db.query('INSERT INTO workspace(id,name) VALUES($1,$1)', [workspaceId]);
    actor = (await new PgMembershipStore(db).grant({ workspaceId, issuer: 'https://fixture.invalid',
      subject: 'fixture-admin', baseRole: 'admin' })).userId;
    await new Promise<void>(resolve => emulator.listen(0, '127.0.0.1', resolve));
    const baseUrl = 'http://127.0.0.1:' + (emulator.address() as AddressInfo).port;
    const config = { DEPLOYMENT_MODE: 'test', NODE_ENV: 'test', PILOT_STORE_MODE: 'memory', AUTH_MODE: 'legacy',
      AIL_RESEARCH_ENABLED: 'true', HYBRID_FIXTURE_ENABLED: 'true', AIL_SIGNING_SECRET: randomBytes(32).toString('hex'),
      AIL_SCOPE_ALLOWLIST: JSON.stringify(scopes), HYBRID_API_FIXTURES_JSON: JSON.stringify(scopes.map(scope => ({
        ...scope, baseUrl, accessToken: token, expiresAt: '2099-01-01T00:00:00Z',
      }))) };
    for (const [key, value] of Object.entries(config)) vi.stubEnv(key, value);
    const module = await Test.createTestingModule({ imports: [AppModule] }).overrideProvider(PostgresService)
      .useValue(new PostgresService({ connectionString: process.env.TEST_DATABASE_URL })).compile();
    app = module.createNestApplication<NestFastifyApplication>(new FastifyAdapter(), { logger: false });
    app.setGlobalPrefix('v1');
    await app.listen(0, '127.0.0.1');
    origin = await app.getUrl();
  }, 20_000);

  afterAll(async () => {
    await app?.close();
    await db?.onModuleDestroy();
    emulator.closeAllConnections();
    await new Promise<void>(resolve => emulator.close(() => resolve()));
    vi.unstubAllEnvs();
  });

  async function grant(index: number) {
    return app!.get(IntegrationIntake).enrollAsPrincipal({ workspaceId, userId: actor, role: 'admin', isDemo: false },
      { connectionId: scopes[index].connectionId });
  }
  async function read(enrollment: Awaited<ReturnType<typeof grant>>, captureId: string) {
    const response = await fetch(origin + '/v1/hybrid/provider-read', { method: 'POST', headers: {
      authorization: 'Bearer ' + enrollment.token, 'content-type': 'application/json',
    }, body: JSON.stringify({ enrollmentId: enrollment.enrollmentId, captureId, sequence: 1 }) });
    return { status: response.status, body: await response.json() as { receiptId?: string } };
  }

  it('finds a Page-scoped conversation and stores a bounded metadata-only message page with receipt replay', async () => {
    const conversation = await grant(0);
    const history = await grant(1);
    expect(await read(conversation, 'fixture-conversation')).toMatchObject({ status: 201, body: { disposition: 'stored' } });
    const first = await read(history, 'fixture-history');
    expect(first).toMatchObject({ status: 201, body: { disposition: 'stored', completeness: 'UNKNOWN' } });
    expect(await read(history, 'fixture-history')).toMatchObject({ status: 201,
      body: { disposition: 'duplicate', receiptId: first.body.receiptId } });
    expect(calls).toEqual(Array<string>(4).fill('/v27.0/' + pageId + '/conversations').concat('/v27.0/t_allowed/messages'));
    const { rows: [receipt] } = await db!.query('SELECT metadata FROM integration_receipt WHERE id=$1', [first.body.receiptId]);
    expect(receipt.metadata.observation.facts).toEqual({ messageCount: 1, morePages: 'true', messages: { m_observed: 'observed' } });
    const stored = JSON.stringify(receipt.metadata);
    for (const marker of ['private-message-marker', 'private-participant-marker', 'private-cursor-marker', token]) {
      expect(stored.includes(marker)).toBe(false);
    }
    const view = await fetch(origin + '/v1/hybrid/reconciliation', { headers: { authorization: 'Bearer ' + history.token } });
    expect(view.status).toBe(200);
    expect(await view.json()).toMatchObject({ observations: [expect.objectContaining({
      native: expect.objectContaining({ system: 'meta_page_messaging', objectType: 'conversation', parentId: pageId }),
    })] });
  });

  it('will not fetch messages or store a receipt for a conversation absent from the bound Page', async () => {
    allowConversation = false;
    calls.length = 0;
    const history = await grant(2);
    expect(await read(history, 'fixture-missing')).toMatchObject({ status: 404, body: { code: 'PROVIDER_TARGET_NOT_FOUND' } });
    expect(calls).toEqual(Array<string>(2).fill('/v27.0/' + pageId + '/conversations'));
    expect((await db!.query('SELECT id FROM integration_receipt WHERE enrollment_id=$1', [history.enrollmentId])).rowCount).toBe(0);
  });
});
