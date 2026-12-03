import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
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
suite('Scoped messaging channel fixtures', () => {
  const workspaceId = 'messenger-' + randomUUID();
  const pageId = '98543';
  const accountId = pageId;
  const target = { conversationId: 'fixture-t_allowed' };
  const scopes = ['meta-page-conversations', 'meta-page-message-history', 'meta-page-message-history'].map((providerSurface, index) =>
    ({ workspaceId, accountId, pageId, connectionId: 'fixture-messenger-' + index, providerSurface, target }));
  const zaloScope = { workspaceId, accountId: '789', pageId: '789', connectionId: 'fixture-zalo-webhook',
    providerSurface: 'zalo-oa', target: { oaId: 'fixture-789', profileRef: 'fixture-9007199254740994' } };
  const zaloApp = 'fixture-zalo-app';
  const zaloSecret = randomBytes(32).toString('hex');
  const calls: string[] = [];
  let allowConversation = true;
  const token = 'meta-fixture-' + randomBytes(16).toString('hex');
  const secret = randomBytes(32).toString('hex');
  const participantId = 'fixture-messenger-participant';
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
    if (url.pathname === '/v27.0/t_allowed/messages') {
      const after = url.searchParams.get('after');
      const page = (data: object[], cursor: string) => send({data,
        paging:{next:'https://fixture.invalid/never-follow',cursors:{after:cursor}}});
      if (after === null) return page([{id:'m_observed',message:'private-message-marker',from:{id:'private-participant-marker'}}],
        'private-cursor-marker');
      if (after === 'private-cursor-marker') return page([{id:'m_echo'},{id:'m_observed'}],'history-page-three');
      if (after === 'history-page-three') return page([{id:'m_earlier'}],'history-beyond-cap');
    }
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
      MESSENGER_WEBHOOK_FIXTURE_ENABLED: 'true', MESSENGER_WEBHOOK_FIXTURE_SECRET: secret,
      MESSENGER_FIXTURE_PARTICIPANTS_JSON: JSON.stringify([{ ...scopes[1], conversationId: target.conversationId, participantId }]),
      ZALO_OA_WEBHOOK_FIXTURE_ENABLED: 'true', ZALO_OA_FIXTURE_APP_ID: zaloApp, ZALO_OA_WEBHOOK_FIXTURE_SECRET: zaloSecret,
      AIL_SCOPE_ALLOWLIST: JSON.stringify([...scopes, zaloScope]), HYBRID_API_FIXTURES_JSON: JSON.stringify(scopes.map(scope => ({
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

  it('finds a Page-scoped conversation and stores up to three metadata-only message pages with receipt replay', async () => {
    const conversation = await grant(0);
    const history = await grant(1);
    expect(await read(conversation, 'fixture-conversation')).toMatchObject({ status: 201, body: { disposition: 'stored' } });
    const first = await read(history, 'fixture-history');
    expect(first).toMatchObject({ status: 201, body: { disposition: 'stored', completeness: 'UNKNOWN' } });
    expect(await read(history, 'fixture-history')).toMatchObject({ status: 201,
      body: { disposition: 'duplicate', receiptId: first.body.receiptId } });
    expect(calls).toEqual(Array<string>(4).fill('/v27.0/' + pageId + '/conversations')
      .concat(Array<string>(3).fill('/v27.0/t_allowed/messages')));
    const { rows: [receipt] } = await db!.query('SELECT metadata FROM integration_receipt WHERE id=$1', [first.body.receiptId]);
    expect(receipt.metadata.observation.facts).toEqual({ messageCount:3,pagesInspected:3,morePages:'true',
      messages:{m_observed:'observed',m_echo:'observed',m_earlier:'observed'} });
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

  it('groups signed inbound and out-of-order echoes with history and preserves delivery/read markers', async () => {
    allowConversation = true;
    const history = await grant(1);
    const foreignScope = await grant(2);
    const timestamp = Date.parse('2026-12-02T01:00:00Z');
    const inbound = { sender: { id: participantId }, recipient: { id: pageId }, timestamp,
      message: { mid: 'm_observed', reply_to: { mid: 'm_earlier' }, text: 'private-event-text',
        attachments: [{ payload: { url: 'https://fixture.invalid/never-fetch' } }] } };
    const submit = (event: object, sequence: number, options: { wrongSignature?: boolean; standby?: boolean; reader?: typeof history } = {}) => {
      const enrollment = options.reader ?? history;
      const raw = Buffer.from(JSON.stringify({ object: 'page', entry: [{ id: pageId,
        [options.standby ? 'standby' : 'messaging']: [event] }] }, null, 2));
      return app!.inject({ method: 'POST', url: '/v1/hybrid/messenger/webhook', headers: {
        authorization: 'Bearer ' + enrollment.token,
        'x-hub-signature-256': 'sha256=' + createHmac('sha256', secret).update(options.wrongSignature ? 'other-bytes' : raw).digest('hex'),
      }, payload: { enrollmentId: enrollment.enrollmentId, captureId: 'fixture-event-' + sequence,
        sequence, payloadBase64: raw.toString('base64') } });
    };
    const reconciliation = (enrollment = history) => app!.inject({ method: 'GET', url: '/v1/hybrid/messenger/reconciliation',
      headers: { authorization: 'Bearer ' + enrollment.token } });
    expect((await submit(inbound, 1, { wrongSignature: true })).statusCode).toBe(401);
    expect((await submit(inbound, 1, { reader: foreignScope })).statusCode).toBe(403);
    expect((await submit({ ...inbound, sender: { id: 'fixture-foreign-user' } }, 1)).statusCode).toBe(403);
    expect((await submit(inbound, 2)).statusCode).toBe(409);
    const first = await submit(inbound, 1);
    expect(first.statusCode, first.body).toBe(201);
    expect((await submit(inbound, 1)).json()).toMatchObject({ disposition: 'duplicate', receiptId: first.json().receiptId });
    expect((await submit(inbound, 2)).statusCode).toBe(201);
    const echo = { sender: { id: pageId }, recipient: { id: participantId }, timestamp: timestamp - 1000,
      message: { mid: 'm_echo', is_echo: true, reply_to: { mid: 'm_observed' } } };
    expect((await submit(echo, 3, { standby: true })).statusCode).toBe(201);
    const delivery = { sender: inbound.sender, recipient: inbound.recipient, timestamp,
      delivery: { watermark: timestamp, mids: ['m_echo'] } };
    expect((await submit(delivery, 4)).statusCode).toBe(201);
    expect((await submit({ sender: inbound.sender, recipient: inbound.recipient, timestamp, read: { watermark: timestamp } }, 5)).statusCode).toBe(201);
    const reader = await grant(1);
    await new Promise(resolve => setTimeout(resolve, 1050));
    expect(await read(reader, 'fixture-messenger-overlap')).toMatchObject({ status: 201 });
    const view = await reconciliation();
    expect(view.statusCode, view.body).toBe(200);
    expect(view.json()).toMatchObject({
      completeness: 'UNKNOWN', coverage: { providerContinuation: 'PRESENT', truncated: false },
      messages: expect.arrayContaining([
        { messageId: 'm_observed', presence: 'matched', conflict: false, deliveryState: 'UNKNOWN',
          history: expect.any(Array), webhook: [
            { receipt: expect.objectContaining({ receiptId: first.json().receiptId }),
              fact: expect.objectContaining({ kind: 'INBOUND_MESSAGE', replyToMessageId: 'm_earlier' }) },
            expect.any(Object),
          ] },
        { messageId: 'm_echo', presence: 'matched', conflict: false, deliveryState: 'UNKNOWN', history:expect.any(Array),
          webhook: [{ receipt: expect.any(Object), fact: expect.objectContaining({ kind: 'MESSAGE_ECHO', feed: 'STANDBY' }) }] },
      ]),
      markers: [{ receipt: expect.any(Object), fact: expect.objectContaining({ kind: 'DELIVERY_WATERMARK', messageIds: ['m_echo'] }) },
        { receipt: expect.any(Object), fact: expect.objectContaining({ kind: 'READ_WATERMARK', messageIds: [] }) }],
    });
    expect(view.body).not.toMatch(/private-event-text|never-fetch|fixture-messenger-participant/u);
    expect((await reconciliation(foreignScope)).json()).toMatchObject({ messages: [], markers: [] });
    const message = (id: string, enrollment = history) => app!.inject({ method: 'GET',
      url: '/v1/hybrid/messenger/messages/' + encodeURIComponent(id), headers: { authorization: 'Bearer ' + enrollment.token } });
    const detail = await message('m_observed');
    expect(detail.statusCode).toBe(200);
    expect(detail.json()).toMatchObject({ messageId:'m_observed', completeness:'UNKNOWN',
      coverage:{ basis:'MATCHING_COMMITTED_DELIVERIES', truncated:false },
      message:{ presence:'matched', deliveryState:'UNKNOWN', webhook:[
        { fact:{ replyToMessageId:'m_earlier' } }, { fact:{ replyToMessageId:'m_earlier' } },
      ] } });
    expect(detail.body).not.toMatch(/m_echo|private-event-text|never-fetch|fixture-messenger-participant/u);
    expect((await message('m_observed',foreignScope)).json()).toMatchObject({ message:null, completeness:'UNKNOWN' });
    expect((await message('m_missing')).json()).toMatchObject({ message:null, completeness:'UNKNOWN' });
    expect((await message('invalid-id')).statusCode).toBe(400);
    await app!.get(IntegrationIntake).revokeAsPrincipal({ workspaceId, userId: actor, role: 'admin', isDemo: false },
      { enrollmentId: history.enrollmentId });
    expect((await reconciliation()).statusCode).toBe(401);
    expect((await message('m_observed')).statusCode).toBe(401);
    expect((await submit(inbound, 6)).statusCode).toBe(401);
    vi.stubEnv('MESSENGER_WEBHOOK_FIXTURE_ENABLED', 'false');
    expect((await submit(inbound, 6)).statusCode).toBe(404);
  });

  it('stores authenticated Zalo OA message, echo and delivery/read metadata under the OA profile scope', async () => {
    const ctx = { workspaceId, userId: actor, role: 'admin' as const, isDemo: false };
    const intake = app!.get(IntegrationIntake);
    const enrollment = await intake.enrollAsPrincipal(ctx, { connectionId: zaloScope.connectionId });
    const participant = '9007199254740994';
    const ts = String(Date.now());
    const inbound = { app_id: zaloApp, timestamp: ts, event_name: 'user_send_image', sender: { id: participant },
      recipient: { id: zaloScope.accountId }, message: { msg_id: 'fixture-zalo-inbound', text: 'private-zalo-text',
        attachments: [{ type: 'image', payload: { url: 'https://fixture.invalid/never-fetch' } }] } };
    const send = (event: typeof inbound, sequence: number, invalidSignature = false) => {
      const raw = Buffer.from(JSON.stringify(event, null, 2));
      const mac = createHash('sha256').update(zaloApp).update(invalidSignature ? Buffer.from('other-bytes') : raw)
        .update(event.timestamp).update(zaloSecret).digest('hex');
      return app!.inject({ method: 'POST', url: '/v1/hybrid/zalo-oa/webhook', headers: {
        authorization: 'Bearer ' + enrollment.token, 'x-zevent-signature': 'mac=' + mac,
      }, payload: { enrollmentId: enrollment.enrollmentId, captureId: 'fixture-zalo-event-' + sequence,
        sequence, payloadBase64: raw.toString('base64') } });
    };
    expect((await send(inbound, 1, true)).statusCode).toBe(401);
    expect((await send({ ...inbound, timestamp: String(Number(ts) - 600_000) }, 1)).statusCode).toBe(401);
    expect((await send({ ...inbound, sender: { id: '9' } }, 1)).statusCode).toBe(403);
    const first = await send(inbound, 1);
    expect(first.statusCode, first.body).toBe(201);
    expect((await send(inbound, 1)).json()).toMatchObject({ receiptId: first.json().receiptId, disposition: 'duplicate' });
    const outgoing = { ...inbound, event_name: 'oa_send_image', sender: inbound.recipient, recipient: inbound.sender,
      message: { ...inbound.message, msg_id: 'fixture-zalo-echo' } };
    expect((await send(outgoing, 2)).statusCode).toBe(201);
    expect((await send({ ...outgoing, event_name: 'user_received_message' }, 3)).statusCode).toBe(201);
    expect((await send({ ...outgoing, event_name: 'user_seen_message' }, 4)).statusCode).toBe(201);
    expect((await send({ ...outgoing, event_name: 'user_seen_message', recipient: { id: '9' },
      ...{ user_id_by_app: participant } }, 5)).statusCode).toBe(403);
    const { rows } = await db!.query('SELECT metadata FROM integration_receipt WHERE enrollment_id=$1 ORDER BY sequence',
      [enrollment.enrollmentId]);
    expect(rows.map(row => row.metadata.observation.facts)).toMatchObject([
      { kind: 'INBOUND_MESSAGE', messageId: 'fixture-zalo-inbound', attachmentTypes: ['image'] },
      { kind: 'MESSAGE_ECHO', messageId: 'fixture-zalo-echo' },
      { kind: 'DELIVERY_OBSERVATION', messageId: 'fixture-zalo-echo' },
      { kind: 'READ_OBSERVATION', messageId: 'fixture-zalo-echo' },
    ]);
    expect(JSON.stringify(rows)).not.toMatch(/private-zalo-text|never-fetch/u);
    await intake.revokeAsPrincipal(ctx, { enrollmentId: enrollment.enrollmentId });
    expect((await send(inbound, 5)).statusCode).toBe(401);
  });
});
