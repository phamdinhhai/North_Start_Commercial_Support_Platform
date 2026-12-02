import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { describe, expect, it, vi } from 'vitest';
import { AppModule } from '../../app.module';
import { SYNTHETIC_PROVIDER_OAUTH } from '../../ports/synthetic-provider-oauth';
import { PgFixtureCredentialPersistence } from '../auth/pg-fixture-credential-persistence';
import { PgMembershipStore } from '../membership/pg-membership.store';
import { loadMigrations, Migrator } from '../postgres/migrator';
import { PostgresService } from '../postgres/postgres.service';
import { PgSourceIntegrationStore } from '../source-integration/pg-source-integration.store';

async function form(request: IncomingMessage) {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(Buffer.from(chunk));
  return new URLSearchParams(Buffer.concat(chunks).toString());
}

const suite = process.env.TEST_DATABASE_URL ? describe : describe.skip;
suite('managed provider read through OAuth, Nest HTTP and PostgreSQL', () => {
  it.each(['pancake', 'meta-page'] as const)('%s recovers encrypted custody after restart, refreshes and fences in-flight revocation', async providerKind => {
    const db = new PostgresService({ connectionString: process.env.TEST_DATABASE_URL });
    const workspace = 'managed-' + randomUUID();
    const foreignWorkspace = 'foreign-' + randomUUID();
    const meta = providerKind === 'meta-page';
    const account = meta ? '81920' : 'fixture-managed-page';
    const conversation = meta ? 'fixture-t_managed' : 'fixture-managed-conversation';
    const permission = meta ? 'pages_messaging' : 'messages.read';
    const makeToken = () => randomBytes(32).toString('base64url');
    const firstToken = 'oauth-fixture-' + makeToken();
    const nextToken = 'oauth-fixture-' + makeToken();
    const refreshToken = 'oauth-fixture-refresh-' + makeToken();
    const custodyKey = randomBytes(32).toString('base64');
    const { publicKey, privateKey } = await generateKeyPair('RS256');
    const jwk = { ...await exportJWK(publicKey), kid: 'managed-oidc', alg: 'RS256', use: 'sig' };
    const codes = new Map<string, string>();
    let exchangeResult: 'valid' | 'account' | 'scope' = 'valid';
    let refreshCalls = 0;
    let readCalls = 0;
    let releaseRead = () => {};
    let enteredRead = () => {};
    let pauseRead: Promise<void> | undefined;
    let releaseRefresh = () => {};
    let enteredRefresh = () => {};
    let pauseRefresh: Promise<void> | undefined;
    const provider = createServer(async (request, response) => {
      try {
        const url = new URL(request.url ?? '/', 'http://fixture.invalid');
        const send = (value: unknown) => response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(value));
        if (url.pathname === '/jwks') return send({ keys: [jwk] });
        if (url.pathname === '/authorize' && request.method === 'GET') {
          const p = url.searchParams;
          if (p.get('code_challenge_method') !== 'S256' || p.get('scope') !== permission) return response.writeHead(400).end();
          const code = 'oauth-fixture-' + makeToken();
          codes.set(code, p.get('code_challenge') ?? '');
          const target = new URL(p.get('redirect_uri') ?? '');
          target.searchParams.set('state', p.get('state') ?? '');
          target.searchParams.set('code', code);
          return response.writeHead(302, { location: target.toString() }).end();
        }
        if (url.pathname === '/token' && request.method === 'POST') {
          const p = await form(request);
          const isRefresh = p.get('grant_type') === 'refresh_token';
          if (isRefresh) {
            if (p.get('refresh_token') !== refreshToken) return response.writeHead(400).end();
            refreshCalls++;
            await delay(150);
            if (pauseRefresh) { enteredRefresh(); await pauseRefresh; }
          } else {
            const code = p.get('code') ?? '';
            const challenge = codes.get(code);
            codes.delete(code);
            if (!challenge || challenge !== createHash('sha256').update(p.get('code_verifier') ?? '').digest('base64url')) {
              return response.writeHead(400).end();
            }
          }
          return send({ token_type: 'Bearer', expires_in: isRefresh ? 60 : 1,
            account_id: exchangeResult === 'account' ? 'fixture-other' : account,
            scope: exchangeResult === 'scope' ? 'messages.write' : permission,
            access_token: isRefresh ? nextToken : firstToken, refresh_token: refreshToken });
        }
        const bearer = request.method === 'GET' && request.headers.authorization === `Bearer ${nextToken}`;
        const metaQuery = !url.searchParams.has('access_token') && url.searchParams.get('fields') === 'id';
        if (meta && bearer && metaQuery && url.pathname === `/v27.0/${account}/conversations` &&
            url.searchParams.get('platform') === 'messenger') return send({ data: [{ id: 't_managed' }] });
        const validRead = meta
          ? url.pathname === '/v27.0/t_managed/messages' && metaQuery
          : url.pathname === `/api/public_api/v1/pages/${account}/conversations/${conversation}/messages` && !url.search;
        if (bearer && validRead) {
          readCalls++;
          if (pauseRead) { enteredRead(); await pauseRead; }
          return send(meta ? { data: [{ id: 'm_managed', message: 'private-messenger-marker' }] }
            : { success: true, page_id: account, conversation_id: conversation, fixture_label: 'fixture-managed-read' });
        }
        return response.writeHead(403).end();
      } catch {
        response.writeHead(400).end();
      }
    });
    let app: NestFastifyApplication | undefined;
    let peer: NestFastifyApplication | undefined;
    let origin = '';
    try {
      await new Promise<void>(resolve => provider.listen(0, '127.0.0.1', resolve));
      const issuer = 'http://127.0.0.1:' + (provider.address() as AddressInfo).port;
      await new Migrator(db, loadMigrations()).up();
      await db.query('INSERT INTO workspace(id,name) VALUES ($1,$1),($2,$2)', [workspace, foreignWorkspace]);
      const membership = new PgMembershipStore(db);
      const admin = await membership.grant({ workspaceId: workspace, issuer, subject: 'managed-admin', baseRole: 'admin' });
      await membership.grant({ workspaceId: foreignWorkspace, issuer, subject: 'other-admin', baseRole: 'admin' });
      const connection = await new PgSourceIntegrationStore(db).createConnection(
        { workspaceId: workspace, role: 'admin', userId: admin.userId, isDemo: false },
        { provider: providerKind, route: meta ? 'meta-page-synthetic' : 'pancake-synthetic', pageId: account });
      const scope = { workspaceId: workspace, connectionId: connection.id, accountId: account, pageId: account,
        providerSurface: meta ? 'meta-page-message-history' : 'pancake-conversations',
        target: meta ? { conversationId: conversation } : { pageId: account, conversationId: conversation } };
      const config = {
        DEPLOYMENT_MODE: 'test', NODE_ENV: 'test', AUTH_MODE: 'oidc', PILOT_STORE_MODE: 'postgres',
        DATABASE_URL: process.env.TEST_DATABASE_URL!, OIDC_ISSUER: issuer, OIDC_JWKS_URI: issuer + '/jwks',
        OIDC_AUDIENCE: 'managed-test', OIDC_BROWSER_ENABLED: 'false', SOURCE_INTEGRATION_SYNTHETIC_ENABLED: 'true',
        HYBRID_FIXTURE_ENABLED: 'true', AIL_RESEARCH_ENABLED: 'true', AIL_SIGNING_SECRET: randomBytes(32).toString('hex'),
        AIL_SCOPE_ALLOWLIST: JSON.stringify([scope]), HYBRID_API_FIXTURES_JSON: '',
        EXTERNAL_OAUTH_FIXTURE_ENABLED: 'true', EXTERNAL_OAUTH_FIXTURE_CUSTODY_KEY: custodyKey,
        EXTERNAL_OAUTH_FIXTURE_JSON: JSON.stringify({ tokenUrl: issuer + '/token', authorizeUrl: issuer + '/authorize',
          redirectUri: issuer + '/callback', clientId: 'oauth-fixture-client',
          [meta ? 'metaPageReadBaseUrl' : 'pancakeReadBaseUrl']: issuer + '/',
          connections: [{ workspaceId: workspace, connectionId: connection.id, accountId: account, provider: providerKind, scopes: [permission] }] }),
      };
      for (const [key, value] of Object.entries(config)) vi.stubEnv(key, value);
      const sign = (subject: string) => new SignJWT({}).setProtectedHeader({ alg: 'RS256', kid: jwk.kid })
        .setSubject(subject).setIssuer(issuer).setAudience('managed-test').setIssuedAt().setExpirationTime('5m').sign(privateKey);
      const [actor, outsider] = await Promise.all([sign('managed-admin'), sign('other-admin')]);
      const startApp = async () => {
        const module = await Test.createTestingModule({ imports: [AppModule] })
          .overrideProvider(PostgresService).useValue(new PostgresService({ connectionString: process.env.TEST_DATABASE_URL }))
          .compile();
        const next = module.createNestApplication<NestFastifyApplication>(new FastifyAdapter(), { logger: false });
        next.setGlobalPrefix('v1');
        await next.listen(0, '127.0.0.1');
        return next;
      };
      const listen = async () => {
        app = await startApp();
        origin = await app.getUrl();
      };
      const post = async (route: string, payload: object, token = actor, base = origin) => {
        const response = await fetch(base + '/v1/' + route, { method: 'POST', headers: {
          authorization: 'Bearer ' + token, 'content-type': 'application/json',
        }, body: JSON.stringify(payload) });
        const raw = await response.text();
        for (const secret of [firstToken, nextToken, refreshToken, custodyKey]) expect(raw.includes(secret)).toBe(false);
        return { status: response.status, payload: JSON.parse(raw) };
      };
      const oauth = (action: string, body: object, token = actor) => post('integration/oauth-fixture/' + action, body, token);
      await listen();
      const begin = async (base = origin) => {
        const start = await post('integration/oauth-fixture/start', { connectionId: connection.id }, actor, base);
        expect(start.status, JSON.stringify(start.payload)).toBe(201);
        const approval = await fetch(start.payload.authorizationUrl, { redirect: 'manual' });
        expect(approval.status).toBe(302);
        const callback = new URL(approval.headers.get('location')!);
        return { state: callback.searchParams.get('state'), code: callback.searchParams.get('code') };
      };
      const discovery = async () => (await fetch(origin + '/v1/integration/provider-read/targets',
        { headers: { authorization: 'Bearer ' + actor } })).json();
      expect(await discovery()).toMatchObject({ items: [{ credential: { state: 'AUTHORIZATION_REQUIRED' } }] });
      const fake = await begin();
      expect((await oauth('callback', { ...fake, state: makeToken() })).status).toBe(401);
      codes.set(fake.code!, makeToken()); // the authorization server refuses a mismatched PKCE verifier
      expect((await oauth('callback', fake)).status).toBe(502);
      for (const mismatch of ['account', 'scope'] as const) {
        exchangeResult = mismatch;
        expect((await oauth('callback', await begin())).status).toBe(403);
      }
      exchangeResult = 'valid';
      const redirect = await begin();
      const callback = await oauth('callback', redirect);
      expect(callback.status, JSON.stringify(callback.payload)).toBe(201);
      const credentialId = callback.payload.credentialId;
      expect(callback.payload).toMatchObject({ state: 'CONFIGURED', version: 1 });
      expect((await oauth('callback', redirect)).status).toBe(401);
      expect((await oauth('status', { credentialId }, outsider)).status).toBe(404);
      const ciphertext = (await db.query<{ ciphertext: Buffer }>('SELECT ciphertext FROM synthetic_provider_credential WHERE credential_id=$1',
        [credentialId])).rows[0].ciphertext;
      expect(ciphertext.length).toBeGreaterThan(28);
      expect(ciphertext.includes(firstToken) || ciphertext.includes(refreshToken)).toBe(false);

      await app!.close();
      await listen();
      expect(await discovery()).toMatchObject({ items: [{ connectionId: connection.id, target: scope.target }] });
      const enroll = async () => {
        const result = await post('integration/enrollments', { connectionId: connection.id });
        expect(result.status).toBe(201);
        return result.payload as { enrollmentId: string; token: string };
      };
      const read = (grant: Awaited<ReturnType<typeof enroll>>, captureId: string, sequence = 1) => post(
        'hybrid/provider-read', { enrollmentId: grant.enrollmentId, captureId, sequence }, grant.token);
      const [first, second] = await Promise.all([enroll(), enroll()]);
      await vi.waitFor(() => expect(Date.now()).toBeGreaterThan(Date.parse(callback.payload.expiresAt)), { timeout: 2_000 });
      const [firstRead, refresh] = await Promise.all([
        read(first, 'capture-first'), oauth('refresh', { credentialId, expectedVersion: 1 }),
      ]);
      expect(firstRead.status, JSON.stringify(firstRead.payload)).toBe(201);
      expect(firstRead.payload).toMatchObject({ disposition: 'stored', completeness: 'UNKNOWN' });
      expect(refresh.status, JSON.stringify(refresh.payload)).toBe(201);
      expect(refreshCalls).toBe(1);
      expect((await read(second, 'capture-second')).status).toBe(429);
      await delay(1_010);
      expect((await read(second, 'capture-second')).status).toBe(201);
      expect(readCalls).toBe(2);
      expect((await oauth('status', { credentialId })).payload).toMatchObject({ version: 2 });
      expect((await oauth('refresh', { credentialId, expectedVersion: 1 })).status).toBe(409);
      expect(await discovery()).toMatchObject({ items: [{ credential: { state: 'READY', version: 2, scopes: [permission] } }] });

      peer = await startApp();
      const peerOrigin = await peer.getUrl();
      const peerOAuth = (action: string, body: object) => post('integration/oauth-fixture/' + action, body, actor, peerOrigin);
      const staleGrant = await begin(peerOrigin);
      pauseRead = new Promise<void>(resolve => { releaseRead = resolve; });
      const entered = new Promise<void>(resolve => { enteredRead = resolve; });
      await delay(1_010);
      const inFlight = read(first, 'capture-revoked', 2);
      await Promise.race([entered, inFlight.then(() => { throw new Error('Expected a provider read in flight'); })]);
      pauseRefresh = new Promise<void>(resolve => { releaseRefresh = resolve; });
      const refreshing = new Promise<void>(resolve => { enteredRefresh = resolve; });
      const inFlightRefresh = oauth('refresh', { credentialId, expectedVersion: 2 });
      await Promise.race([refreshing, inFlightRefresh.then(() => { throw new Error('Expected a refresh in flight'); })]);
      try {
        expect((await peerOAuth('refresh', { credentialId, expectedVersion: 2 })).status).toBe(409);
        for (const revoke of await Promise.all([oauth('revoke', { credentialId }), oauth('revoke', { credentialId })])) {
          expect(revoke.payload).toMatchObject({ state: 'REVOKED', version: 2 });
        }
      } finally {
        releaseRead();
        releaseRefresh();
      }
      expect((await inFlightRefresh).status).toBe(403);
      expect(refreshCalls).toBe(2);
      expect((await inFlight).status).toBe(403);
      await delay(1_010);
      expect((await read(first, 'capture-revoked', 2)).status).toBe(403);
      expect((await oauth('refresh', { credentialId, expectedVersion: 2 })).status).toBe(403);
      expect((await read(first, 'capture-first')).payload).toMatchObject({ disposition: 'duplicate', receiptId: firstRead.payload.receiptId });
      expect(readCalls).toBe(3);
      const receipts = await db.query<{ metadata: unknown }>('SELECT metadata FROM integration_receipt WHERE enrollment_id=ANY($1::uuid[])',
        [[first.enrollmentId, second.enrollmentId]]);
      expect(receipts.rowCount).toBe(2);
      expect(JSON.stringify(receipts.rows).includes(nextToken)).toBe(false);
      if (meta) {
        expect(JSON.stringify(receipts.rows)).not.toContain('private-messenger-marker');
        expect(receipts.rows[0].metadata).toMatchObject({ observation: { facts: { messages: { m_managed: 'observed' } } } });
      }
      const revoked = await db.query('SELECT ciphertext FROM synthetic_provider_credential WHERE credential_id=$1', [credentialId]);
      expect(revoked.rows[0].ciphertext).toBeNull();
      const audit = await db.query('SELECT new_value FROM audit_record WHERE entity_id=$1 ORDER BY timestamp', [credentialId]);
      expect(audit.rowCount).toBe(3);
      for (const present of [firstToken, nextToken, refreshToken, custodyKey]) expect(JSON.stringify(audit.rows).includes(present)).toBe(false);
      expect(await discovery()).toMatchObject({ items: [{ credential: { state: 'REVOKED' } }] });

      const reconnect = await oauth('callback', await begin());
      expect(reconnect.status, JSON.stringify(reconnect.payload)).toBe(201);
      expect(reconnect.payload).toMatchObject({ credentialId, state: 'CONFIGURED', version: 3 });
      expect((await peerOAuth('callback', staleGrant)).status).toBe(409);

      await app!.close();
      vi.stubEnv('EXTERNAL_OAUTH_FIXTURE_ENABLED', 'false');
      await listen();
      expect(app!.get(SYNTHETIC_PROVIDER_OAUTH)).toBeNull();
      expect((await oauth('status', { credentialId })).status).toBe(404);
      expect(() => new PgFixtureCredentialPersistence(db, { DEPLOYMENT_MODE: 'production',
        EXTERNAL_OAUTH_FIXTURE_ENABLED: 'true', EXTERNAL_OAUTH_FIXTURE_CUSTODY_KEY: custodyKey })).toThrow('CREDENTIALS_TEST_ONLY');
    } finally {
      releaseRead();
      releaseRefresh();
      await peer?.close();
      await app?.close();
      await db.onModuleDestroy();
      provider.closeAllConnections();
      await new Promise<void>(resolve => provider.close(() => resolve()));
      vi.unstubAllEnvs();
    }
  }, 25_000);
});
