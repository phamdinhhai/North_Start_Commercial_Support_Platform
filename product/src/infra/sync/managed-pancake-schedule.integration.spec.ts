import { randomBytes, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';
import { decodePancakeSynthetic } from '../../adapters/pancake-synthetic/pancake-synthetic';
import { admitSyncObservation } from '../../application/durable-sync/admission';
import { createPancakeScheduledAcquisition } from '../../application/durable-sync/pancake-scheduled-acquisition';
import { SyntheticProviderOAuthService } from '../../application/provider-credentials/synthetic-provider-oauth.service';
import { TestOnlyProviderCredentialStore } from '../../application/provider-credentials/test-only-credential-store';
import { LoopbackSyntheticOAuthExchange } from '../auth/loopback-synthetic-oauth-exchange';
import { PgFixtureCredentialPersistence } from '../auth/pg-fixture-credential-persistence';
import { PgMembershipStore } from '../membership/pg-membership.store';
import { PgOperatorSyncHealthReader } from '../observability/pg-operator-sync-health.reader';
import { Migrator, loadMigrations } from '../postgres/migrator';
import { PostgresService } from '../postgres/postgres.service';
import { PgSourceIntegrationStore } from '../source-integration/pg-source-integration.store';
import { createManagedPancakeHttpSyncRequest } from './pancake-http-sync';
import { PgSyncCheckpointStore } from './pg-sync-checkpoint.store';

const suite = process.env.TEST_DATABASE_URL ? describe : describe.skip;
const access = () => 'oauth-fixture-' + randomBytes(32).toString('base64url');
const deferred = () => {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { promise, resolve };
};

suite('managed Pancake recurring acquisition with one pooled client', () => {
  it('refreshes after lease and fences late responses while retaining committed overlap', async () => {
    const env = { DEPLOYMENT_MODE: 'test', EXTERNAL_OAUTH_FIXTURE_ENABLED: 'true', PILOT_STORE_MODE: 'postgres',
      DATABASE_URL: process.env.TEST_DATABASE_URL, EXTERNAL_OAUTH_FIXTURE_CUSTODY_KEY: randomBytes(32).toString('base64'),
      PANCAKE_SCHEDULE_FIXTURE_ENABLED: 'true', PANCAKE_HTTP_SYNC_FIXTURE_ENABLED: 'true' };
    const db = new PostgresService({ connectionString: env.DATABASE_URL, max: 1, connectionTimeoutMillis: 800 });
    const workspaceId = 'fixture-managed-' + randomUUID();
    const pageId = 'fixture-page';
    const conversationId = 'fixture-conversation';
    const refreshSecret = 'oauth-fixture-refresh-' + randomBytes(32).toString('base64url');
    let bearer = access(), refreshCount = 0, pageCount = 0;
    let rateLimit = true, late: (() => Promise<void>) | undefined, holdRefresh: (() => Promise<void>) | undefined;
    let observedAt = '2026-12-02T01:00:00Z';
    let includeNewMessage = false, failWrite = false;
    let emptyContinuation = false;
    const server = createServer((req, res) => {
      void (async () => {
        const url = new URL(req.url ?? '/', 'http://127.0.0.1');
        const reply = (body: object) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(body));
        if (url.pathname === '/token' && req.method === 'POST') {
          const chunks: Buffer[] = [];
          for await (const chunk of req) chunks.push(Buffer.from(chunk));
          const body = new URLSearchParams(Buffer.concat(chunks).toString());
          if (body.get('grant_type') !== 'refresh_token' || body.get('refresh_token') !== refreshSecret) return res.writeHead(403).end();
          refreshCount++;
          await holdRefresh?.();
          return reply({ token_type: 'Bearer', account_id: pageId, scope: 'messages.read', access_token: bearer, expires_in: 60 });
        }
        if (url.pathname !== '/api/public_api/v1/pages/' + pageId + '/conversations/' + conversationId + '/messages' ||
            url.searchParams.has('page_access_token') || req.headers.authorization !== 'Bearer ' + bearer) return res.writeHead(403).end();
        pageCount++;
        await late?.();
        if (rateLimit) return res.writeHead(429, { 'retry-after': '1' }).end();
        const emptyFirstPage = emptyContinuation && !url.searchParams.has('next_cursor');
        return reply({ success: true, page_id: pageId, conversation_id: conversationId, next_cursor: emptyFirstPage ? 'fixture-next' : null,
          messages: (emptyFirstPage ? [] : ['fixture-first', ...(includeNewMessage ? ['fixture-new'] : [])]).map(id => ({
            id, page_id: pageId, conversation_id: conversationId, observed_at: observedAt,
            message: 'Fabricated history', inserted_at: '2026-12-02T00:00:00Z',
          })) });
      })().catch(() => res.destroy());
    });
    try {
      await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
      const origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
      await new Migrator(db, loadMigrations()).up();
      await db.query('INSERT INTO workspace(id,name) VALUES ($1,$1)', [workspaceId]);
      const membership = new PgMembershipStore(db);
      const member = await membership.grant({ workspaceId, issuer: 'https://fixture.invalid', subject: 'managed-worker', baseRole: 'admin' });
      const ctx = { workspaceId, role: 'admin' as const, userId: member.userId, isDemo: false };
      const sources = new PgSourceIntegrationStore(db);
      const source = await sources.createConnection(ctx, { provider: 'pancake', route: 'pancake-synthetic', pageId });
      const identity = { workspaceId, provider: 'pancake' as const, connectionId: source.id, accountId: pageId, scopes: ['messages.read'] };
      const config = { authorizeUrl: origin + '/authorize', redirectUri: origin + '/callback', tokenUrl: origin + '/token',
        clientId: 'oauth-fixture-schedule', pancakeReadBaseUrl: origin + '/', connections: [identity] };
      const custody = () => new TestOnlyProviderCredentialStore('test', true, new PgFixtureCredentialPersistence(db, env));
      const creds = custody();
      const issued = await creds.configure(ctx, { ...identity, expiresAt: '2020-01-01T00:00:00.000Z' }, access(), refreshSecret);
      const managed = () => new SyntheticProviderOAuthService(config, custody(), new LoopbackSyntheticOAuthExchange(config), env).managedReader!;
      const checkpoint = () => new PgSyncCheckpointStore(db, admitSyncObservation, { managedActorId: ctx.userId }, {
        async onReceiptAppendedInTx() { if (failWrite) throw new Error('fixture rollback'); },
      });
      const check = async () => (await membership.listActive(member.userId)).some(row =>
        row.workspaceId === workspaceId && row.baseRole === 'admin') ? ctx : undefined;
      const stream = await checkpoint().createStream(workspaceId, source.id);
      const binding = { workspaceId, pageId, conversationId, connectionId: source.id };
      const request = (reader = managed()) => createManagedPancakeHttpSyncRequest(binding, reader, check, decodePancakeSynthetic, env);
      const once = async (read = request()) => {
        const abort = new AbortController();
        let status = '';
        const worker = createPancakeScheduledAcquisition([{ streamId: stream.id, request: read, cadenceMs: 100, rescanCompleted: true,
          managed: { ...binding, actorId: ctx.userId } }], {
          checkpointStore: authorize => new PgSyncCheckpointStore(db, admitSyncObservation, authorize),
          managedCheckpointStore: () => checkpoint(),
          getConnection: (w, c) => sources.getConnection(w, c), credentials: creds,
        }, env);
        await worker.run(abort.signal, 50, value => { status = value.status; abort.abort(); });
        return status;
      };
      const streamState = () => checkpoint().getStream(workspaceId, stream.id);
      const health = async () => (await new PgOperatorSyncHealthReader(db).list(workspaceId, 10)).items[0];
      // Advance fixture-only time state explicitly. Production uses clock_timestamp and cadence.
      const due = () => db.query("UPDATE sync_stream SET last_attempted_at=clock_timestamp()-interval '1 minute', next_retry_at=NULL WHERE id=$1", [stream.id]);
      const receipts = () => db.query("SELECT message_id, observation->>'observedAt' AS observed FROM source_receipt WHERE connection_id=$1 ORDER BY message_id", [source.id]);
      const pages = () => db.query('SELECT accepted_count,duplicate_count FROM sync_page_commit WHERE stream_id=$1 ORDER BY version', [stream.id]);

      const legacy = new PgSyncCheckpointStore(db, admitSyncObservation, async () => {});
      const legacyLease = await legacy.claimLease(workspaceId, stream.id, 'fixture-legacy', 2_000);
      expect(legacyLease).toBeTruthy();
      await expect(legacy.commitPage(workspaceId, stream.id, legacyLease!.token, {
        expectedCursor: null, expectedVersion: 0, nextCursor: null, completed: true, observations: [], pageKey: 'fixture-legacy',
      })).rejects.toMatchObject({ code: 'SYNC_MANAGED_CREDENTIAL_REQUIRED' });
      await legacy.releaseLease(workspaceId, stream.id, legacyLease!.token);
      await due();

      const entering = deferred(), release = deferred();
      holdRefresh = async () => { entering.resolve(); await release.promise; };
      const first = once();
      try {
        await Promise.race([entering.promise, first.then(status => { throw new Error(status); })]);
        expect((await streamState())?.leaseOwner).toBeTruthy();
        expect(await once()).toBe('lease-unavailable');
        await expect(managed().resolve({ workspaceId, connectionId: source.id, providerSurface: 'pancake-conversations',
          accountId: pageId, pageId, target: { pageId, conversationId } }, check))
          .rejects.toMatchObject({ code: 'CREDENTIAL_VERSION_CONFLICT' });
        expect(refreshCount).toBe(1);
      } finally { release.resolve(); holdRefresh = undefined; }
      expect(await first).toBe('rate-limited');
      expect(await streamState()).toMatchObject({ cursorVersion: 0, retryCount: 1, failureCode: 'RATE_LIMITED' });
      expect(await health()).toMatchObject({ lastAttemptedAt: expect.any(String), lastCommittedAt: null,
        lastObservationCommittedAt: null, nextRetryAt: expect.any(String), retryCount: 1 });
      expect(await once()).toBe('lease-unavailable');
      expect(pageCount).toBe(1);
      expect((await creds.inspect(ctx, issued.credentialId)).version).toBe(2);

      rateLimit = false;
      await due();
      expect(await once()).toBe('complete');
      expect(await streamState()).toMatchObject({ cursorVersion: 1, completed: true, retryCount: 0 });
      observedAt = '2026-12-02T02:00:00Z';
      includeNewMessage = true;
      await due();
      failWrite = true;
      expect(await once()).toBe('persistence-failed');
      expect((await receipts()).rowCount).toBe(1);
      expect((await pages()).rowCount).toBe(1);
      expect(await streamState()).toMatchObject({ cursorVersion: 1, completed: true });
      failWrite = false;
      await due();
      expect(await once()).toBe('complete');
      expect((await pages()).rows).toEqual([{ accepted_count: 1, duplicate_count: 0 }, { accepted_count: 1, duplicate_count: 1 }]);
      expect((await receipts()).rows).toEqual([{ message_id: 'fixture-first', observed: '2026-12-02T01:00:00Z' },
        { message_id: 'fixture-new', observed: '2026-12-02T02:00:00Z' }]);
      const lastObservation = (await health()).lastObservationCommittedAt;
      expect(lastObservation).toEqual(expect.any(String));
      emptyContinuation = true;
      await due();
      expect(await once()).toBe('bounded');
      expect(await streamState()).toMatchObject({ cursorVersion: 3, completed: false,
        cursor: expect.stringMatching(/^pancake-http:[0-9a-f]{64}:fixture-next$/u) });
      await due();
      expect(await once()).toBe('complete');
      expect(await streamState()).toMatchObject({ cursorVersion: 4, completed: true, cursor: null });
      expect(await health()).toMatchObject({ lastObservationCommittedAt: lastObservation, status: 'active', nextRetryAt: null });
      expect((await health()).lastCommittedAt! > lastObservation!).toBe(true);
      expect((await pages()).rows.slice(2)).toEqual([{ accepted_count: 0, duplicate_count: 0 }, { accepted_count: 0, duplicate_count: 2 }]);
      emptyContinuation = false;

      const whileFetching = async (change: () => Promise<unknown>, expected: string) => {
        await due();
        const inFetch = deferred(), send = deferred();
        late = async () => { inFetch.resolve(); await send.promise; };
        const run = once();
        try {
          await Promise.race([inFetch.promise, run.then(status => { throw new Error(status); })]);
          await change();
        } finally { send.resolve(); late = undefined; }
        expect(await run).toBe(expected);
        expect(await streamState()).toMatchObject({ cursorVersion: 4 });
        expect((await pages()).rowCount).toBe(4);
        expect((await receipts()).rowCount).toBe(2);
      };
      await whileFetching(async () => { bearer = access(); await creds.rotate(ctx, issued.credentialId, bearer, 2); }, 'credential-changed');
      await whileFetching(() => db.query("UPDATE sync_stream SET lease_until=clock_timestamp()-interval '1 second' WHERE id=$1", [stream.id]), 'unavailable');
      await whileFetching(() => creds.revoke(ctx, issued.credentialId), 'auth-revoked');
      expect((await streamState())?.status).toBe('revoked');
    } finally {
      server.closeAllConnections();
      await new Promise<void>(resolve => server.close(() => resolve()));
      await db.onModuleDestroy();
    }
  }, 20_000);
});
