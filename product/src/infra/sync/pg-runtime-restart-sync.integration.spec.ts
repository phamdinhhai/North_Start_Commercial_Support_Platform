import { spawn } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { admitSyncObservation } from '../../application/durable-sync/admission';
import { Migrator, loadMigrations } from '../postgres/migrator';
import { PostgresService } from '../postgres/postgres.service';
import { PgSourceIntegrationStore } from '../source-integration/pg-source-integration.store';
import { PgSyncCheckpointStore } from './pg-sync-checkpoint.store';

const suite = process.env.TEST_DATABASE_URL ? describe : describe.skip;

function runWorker(phase: string, env: NodeJS.ProcessEnv): Promise<{ code: number | null; pid: number | undefined; diagnostic: string }> {
  return new Promise((complete, reject) => {
    const child = spawn(process.execPath, [resolve('scripts/runtime-restart-sync-fixture.cjs'), phase], {
      env, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'], timeout: 20_000,
    });
    let diagnostic = '';
    child.stderr.on('data', (chunk: Buffer) => { diagnostic = (diagnostic + chunk.toString()).slice(-4_096); });
    child.once('error', reject);
    child.once('close', (code) => complete({ code, pid: child.pid, diagnostic }));
  });
}

suite('Pancake HTTP incremental synchronization across separate PostgreSQL worker processes', () => {
  it('reopens the committed continuation and deduplicates an overlapping page after abrupt process exit', async () => {
    const databaseUrl = new URL(process.env.TEST_DATABASE_URL!);
    expect(['postgres:', 'postgresql:']).toContain(databaseUrl.protocol);
    expect(['127.0.0.1', 'localhost']).toContain(databaseUrl.hostname);
    expect(databaseUrl.pathname).toMatch(/^\/(?:north_start_ci(?:_[a-f0-9]{12}_\d+)?|qa_pancake_restart_[a-f0-9]+)$/u);
    expect(process.env.DATABASE_URL).toBeFalsy();

    const workspaceId = `pancake-process-${randomUUID()}`;
    const pageId = 'fixture-restart-page';
    const conversationId = 'fixture-restart-conversation';
    const token = `pancake-fixture-${randomBytes(32).toString('hex')}`;
    const nextCursor = 'fixture-page-two';
    const requests: (string | null)[] = [];
    const db = new PostgresService({ connectionString: databaseUrl.href, max: 2 });
    const message = (id: string) => ({
      id, page_id: pageId, conversation_id: conversationId, type: 'INBOX',
      message: 'Fabricated restart fixture inquiry', observed_at: '2026-12-09T07:00:00Z',
      inserted_at: '2026-12-09T06:59:00Z',
    });
    const server = createServer((request, response) => {
      const url = new URL(request.url ?? '/', 'http://127.0.0.1');
      if (request.method !== 'GET' || url.pathname !== `/api/public_api/v1/pages/${pageId}/conversations/${conversationId}/messages` ||
          url.searchParams.get('page_access_token') !== token) {
        response.writeHead(403).end();
        return;
      }
      const cursor = url.searchParams.get('next_cursor');
      requests.push(cursor);
      if (cursor !== null && cursor !== nextCursor) {
        response.writeHead(400).end();
        return;
      }
      response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({
        success: true, page_id: pageId, conversation_id: conversationId, next_cursor: cursor === null ? nextCursor : null,
        messages: cursor === null ? [message('fixture-message-1')] : [message('fixture-message-1'), message('fixture-message-2')],
      }));
    });

    try {
      await new Migrator(db, loadMigrations()).up();
      await db.query('INSERT INTO workspace(id,name) VALUES($1,$1)', [workspaceId]);
      const ctx = { workspaceId, userId: 'fixture-owner', role: 'admin' as const, isDemo: false };
      const connection = await new PgSourceIntegrationStore(db).createConnection(ctx, {
        provider: 'pancake', route: 'pancake-synthetic', pageId,
      });
      const checkpoints = new PgSyncCheckpointStore(db, admitSyncObservation, async () => {});
      const stream = await checkpoints.createStream(workspaceId, connection.id);
      await new Promise<void>((done, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', done);
      });
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('Pancake loopback fixture did not start');
      const env = {
        ...process.env, NODE_ENV: 'test',
        PANCAKE_RESTART_FIXTURE_TOKEN: token,
        PANCAKE_RESTART_FIXTURE_TARGET: JSON.stringify({
          workspaceId, connectionId: connection.id, streamId: stream.id, pageId, conversationId,
          baseUrl: `http://127.0.0.1:${address.port}`,
        }),
        CONTENT_DIGEST_KEYS_JSON: JSON.stringify([{
          workspaceId, activeKid: 'restart-fixture',
          keys: [{ kid: 'restart-fixture', secretBase64: randomBytes(32).toString('base64') }],
        }]),
      };
      const initial = await runWorker('commit-and-exit', env);
      expect(initial.code, initial.diagnostic).toBe(73);
      expect(requests).toEqual([null]);
      expect(await checkpoints.getStream(workspaceId, stream.id)).toMatchObject({
        cursor: expect.stringMatching(/:fixture-page-two$/u), cursorVersion: 1, pageCount: 1, completed: false,
      });

      const restarted = await runWorker('resume', env);
      expect(restarted.code, restarted.diagnostic).toBe(0);
      expect(initial.pid).toBeTypeOf('number');
      expect(restarted.pid).toBeTypeOf('number');
      expect(restarted.pid).not.toBe(initial.pid);
      expect(requests).toEqual([null, nextCursor]);
      const replay = await runWorker('replay', env);
      expect(replay.code, replay.diagnostic).toBe(0);
      expect(requests).toEqual([null, nextCursor]);

      expect(await checkpoints.getStream(workspaceId, stream.id)).toMatchObject({
        cursor: null, cursorVersion: 2, pageCount: 2, completed: true,
      });
      const ledger = await db.query(
        'SELECT version, accepted_count, duplicate_count FROM sync_page_commit WHERE stream_id=$1 ORDER BY version', [stream.id],
      );
      expect(ledger.rows).toEqual([
        { version: 1, accepted_count: 1, duplicate_count: 0 },
        { version: 2, accepted_count: 1, duplicate_count: 1 },
      ]);
      const receipts = await db.query(
        `SELECT message_id, observation->>'completeness' AS completeness
         FROM source_receipt WHERE workspace_id=$1 AND connection_id=$2 ORDER BY message_id`, [workspaceId, connection.id],
      );
      expect(receipts.rows).toEqual([
        { message_id: 'fixture-message-1', completeness: 'UNKNOWN' },
        { message_id: 'fixture-message-2', completeness: 'UNKNOWN' },
      ]);
    } finally {
      server.closeAllConnections();
      if (server.listening) await new Promise<void>((done) => { server.close(() => done()); });
      await db.onModuleDestroy();
    }
  }, 70_000);
});
