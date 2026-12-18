import { spawn } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { admitSyncObservation } from '../../application/durable-sync/admission';
import { PgCredentialBroker } from '../integration/pg-credential-broker';
import { PgMembershipStore } from '../membership/pg-membership.store';
import { Migrator, loadMigrations } from '../postgres/migrator';
import { PostgresService } from '../postgres/postgres.service';
import { PgSourceIntegrationStore } from '../source-integration/pg-source-integration.store';
import { PgSyncCheckpointStore } from './pg-sync-checkpoint.store';

const suite = process.env.TEST_DATABASE_URL ? describe : describe.skip;

interface ObservedProviderRequest {
  readonly method: string;
  readonly pathname: string;
  readonly cursor: string | null;
  readonly authenticated: boolean;
}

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

suite('Pancake HTTP incremental synchronization across separate PostgreSQL worker processes (§34)', () => {
  it('verifies AES-256-GCM custody, loopback HTTP requests, PG16 checkpoint resume after abrupt process exit, overlap dedup, and Product readback', async () => {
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
    const expectedPath = `/api/public_api/v1/pages/${pageId}/conversations/${conversationId}/messages`;
    const requests: ObservedProviderRequest[] = [];
    const db = new PostgresService({ connectionString: databaseUrl.href, max: 2 });
    const message = (id: string) => ({
      id, page_id: pageId, conversation_id: conversationId, type: 'INBOX',
      message: `Fabricated restart fixture inquiry (${id})`, observed_at: '2026-12-09T07:00:00Z',
      inserted_at: '2026-12-09T06:59:00Z',
    });
    const server = createServer((request, response) => {
      const url = new URL(request.url ?? '/', 'http://127.0.0.1');
      const authenticated = url.searchParams.get('page_access_token') === token;
      if (request.method !== 'GET' || url.pathname !== expectedPath || !authenticated) {
        response.writeHead(403).end();
        return;
      }
      const cursor = url.searchParams.get('next_cursor');
      requests.push({ method: request.method, pathname: url.pathname, cursor, authenticated });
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
      await db.query('INSERT INTO workspace(id,name) VALUES($1,$2)', [workspaceId, 'Restart Sync Pilot Workspace']);
      const adminMember = await new PgMembershipStore(db).grant({
        workspaceId, issuer: 'https://restart-fixture.invalid', subject: 'restart-fixture-admin', baseRole: 'admin',
      });
      const ctx = { workspaceId, userId: adminMember.userId, role: 'admin' as const, isDemo: false };
      const source = new PgSourceIntegrationStore(db);
      const connection = await source.createConnection(ctx, {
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

      // 1. Seal provider token in PG16 connector_credential using AES-256-GCM custody (no plaintext in DB or worker env).
      const custodyKeyring = `restart-k1:${randomBytes(32).toString('base64')}`;
      const broker = new PgCredentialBroker(db, { CREDENTIAL_CUSTODY_KEYRING: custodyKeyring });
      const storedCredential = await broker.store(ctx, {
        workspaceId,
        connectionId: connection.id,
        connectorId: 'pancake-page-token-api',
        resourceId: pageId,
        bundle: {
          strategy: 'page-access-token',
          pageId,
          pageAccessToken: token,
          baseUrl: `http://127.0.0.1:${address.port}`,
        },
        allowedCapabilities: ['read', 'validate', 'sync'],
        allowedExecutionModes: ['synthetic'],
      });
      expect(storedCredential.algorithmVersion).toBe('aes-256-gcm-v1');
      expect(storedCredential.keyId).toBe('restart-k1');

      const custodyRow = await db.query<{
        algorithm_version: string;
        key_id: string;
        state: string;
        ciphertext: Buffer | null;
      }>(
        `SELECT algorithm_version, key_id, state, ciphertext
           FROM connector_credential
          WHERE workspace_id = $1 AND connection_id = $2::uuid`,
        [workspaceId, connection.id],
      );
      expect(custodyRow.rows).toHaveLength(1);
      expect(custodyRow.rows[0].algorithm_version).toBe('aes-256-gcm-v1');
      expect(custodyRow.rows[0].key_id).toBe('restart-k1');
      expect(custodyRow.rows[0].state).toBe('active');
      expect(Buffer.isBuffer(custodyRow.rows[0].ciphertext)).toBe(true);
      expect(custodyRow.rows[0].ciphertext!.length).toBeGreaterThan(28);
      expect(custodyRow.rows[0].ciphertext!.includes(Buffer.from(token, 'utf8'))).toBe(false);

      const workerEnv: NodeJS.ProcessEnv = {
        ...process.env,
        NODE_ENV: 'test',
        CREDENTIAL_CUSTODY_KEYRING: custodyKeyring,
        PANCAKE_RESTART_FIXTURE_TARGET: JSON.stringify({
          workspaceId, actorUserId: adminMember.userId, connectionId: connection.id,
          streamId: stream.id, pageId, conversationId,
        }),
        CONTENT_DIGEST_KEYS_JSON: JSON.stringify([{
          workspaceId, activeKid: 'restart-fixture',
          keys: [{ kid: 'restart-fixture', secretBase64: randomBytes(32).toString('base64') }],
        }]),
      };
      delete workerEnv.PANCAKE_RESTART_FIXTURE_TOKEN;

      // 2. Child 1 fetches page 1 over loopback HTTP using PG-decrypted credential, commits checkpoint, and exits abruptly (73).
      const initial = await runWorker('commit-and-exit', workerEnv);
      expect(initial.code, initial.diagnostic).toBe(73);
      expect(requests).toEqual([
        { method: 'GET', pathname: expectedPath, cursor: null, authenticated: true },
      ]);
      expect(await checkpoints.getStream(workspaceId, stream.id)).toMatchObject({
        cursor: expect.stringMatching(/:fixture-page-two$/u), cursorVersion: 1, pageCount: 1, completed: false,
      });
      const postCrashReceipts = await db.query<{ message_id: string }>(
        'SELECT message_id FROM source_receipt WHERE workspace_id=$1 AND connection_id=$2 ORDER BY message_id',
        [workspaceId, connection.id],
      );
      expect(postCrashReceipts.rows).toEqual([{ message_id: 'fixture-message-1' }]);

      // 3. New child process (distinct PID) consumes persisted PG checkpoint and resumes with actual HTTP next_cursor.
      const restarted = await runWorker('resume', workerEnv);
      expect(restarted.code, restarted.diagnostic).toBe(0);
      expect(initial.pid).toBeTypeOf('number');
      expect(restarted.pid).toBeTypeOf('number');
      expect(restarted.pid).not.toBe(initial.pid);
      expect(requests).toEqual([
        { method: 'GET', pathname: expectedPath, cursor: null, authenticated: true },
        { method: 'GET', pathname: expectedPath, cursor: nextCursor, authenticated: true },
      ]);

      // 4. Subsequent replay worker performs zero extra provider HTTP requests once stream is completed.
      const replay = await runWorker('replay', workerEnv);
      expect(replay.code, replay.diagnostic).toBe(0);
      expect(requests).toHaveLength(2);

      // 5. Verify PG16 checkpoint completion, overlapping-page deduplication ledger, and durable destination tables.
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
      const receipts = await db.query<{ message_id: string; completeness: string; lead_id: string | null; disposition: string }>(
        `SELECT message_id, observation->>'completeness' AS completeness, lead_id::text AS lead_id, disposition
         FROM source_receipt WHERE workspace_id=$1 AND connection_id=$2 ORDER BY message_id`,
        [workspaceId, connection.id],
      );
      expect(receipts.rows.map((r) => ({ message_id: r.message_id, completeness: r.completeness, disposition: r.disposition, lead_id: r.lead_id }))).toEqual([
        { message_id: 'fixture-message-1', completeness: 'UNKNOWN', disposition: 'conversation_only', lead_id: null },
        { message_id: 'fixture-message-2', completeness: 'UNKNOWN', disposition: 'conversation_only', lead_id: null },
      ]);
      const envelopeCount = await db.query<{ count: number }>(
        'SELECT count(*)::int AS count FROM commercial_envelope WHERE workspace_id=$1',
        [workspaceId],
      );
      expect(envelopeCount.rows[0]?.count).toBe(2);
      // §2.3: Non-commercial sync fixture must NOT fabricate accidental Leads!
      const leadCount = await db.query<{ count: number }>(
        'SELECT count(*)::int AS count FROM lead WHERE workspace_id=$1',
        [workspaceId],
      );
      expect(leadCount.rows[0]?.count).toBe(0);

      // 6. Product readback via PgSourceIntegrationStore (connections, conversationPage, and zero accidental Leads).
      const connections = await source.listConnections(workspaceId);
      const connSummary = connections.find((c) => c.id === connection.id);
      expect(connSummary?.delivery).toMatchObject({ receiptCount: 2, quarantineCount: 0 });
      expect(connSummary?.delivery.lastReceiptAt).toBeTruthy();

      const conversations = await source.conversationPage(workspaceId, ctx.userId, {
        actorRole: 'admin', connectionId: connection.id, conversationId,
      });
      expect(conversations.items).toHaveLength(1);
      expect(conversations.items[0]).toMatchObject({
        conversationId,
        connectionId: connection.id,
        pageId,
        provider: 'pancake',
        completeness: 'UNKNOWN',
        verification: 'UNVERIFIED',
      });
      expect(conversations.items[0].messages.map((m) => m.messageId)).toEqual([
        'fixture-message-1',
        'fixture-message-2',
      ]);
      expect(conversations.items[0].associatedLeads).toHaveLength(0);

      // 7. Distinct explicit-commercial fixture proves legitimate Lead creation + reuse across messages in one conversation!
      const commercialConvId = `conv-commercial-${randomUUID()}`;
      const makeCommercialObs = (msgId: string, occurredAt: string) => ({
        schemaVersion: 1 as const,
        receiptId: `rcpt-comm-${msgId}`,
        provider: 'pancake' as const,
        route: 'pancake-synthetic' as const,
        accountId: pageId,
        sourceAuthority: 'synthetic_fixture' as const,
        displayName: 'Commercial Buyer',
        lifecycle: 'upsert-observed' as const,
        occurredAt,
        observedAt: occurredAt,
        completeness: 'UNKNOWN' as const,
        verification: 'UNVERIFIED' as const,
        synthetic: true,
        native: { system: 'pancake' as const, pageId, conversationId: commercialConvId, messageId: msgId, eventId: null, revision: null },
        rawPayload: {
          utterance: 'Mình muốn đăng ký khóa IELTS ngay hôm nay',
          speaker: 'customer' as const,
          original: { commercialIntakePolicy: 'strict', interactionCategory: 'sales_inquiry', hasExplicitCommercialTrigger: true },
        },
      });
      const firstComm = await source.intake(ctx, connection.id, makeCommercialObs('comm-msg-1', '2026-12-18T08:00:00.000Z'));
      const secondComm = await source.intake(ctx, connection.id, makeCommercialObs('comm-msg-2', '2026-12-18T08:05:00.000Z'));
      expect(firstComm.leadId).toBeTruthy();
      expect(secondComm.leadId).toBe(firstComm.leadId);
      expect(secondComm.disposition).toBe('object_aligned');
      const leadCountAfterCommercial = await db.query<{ count: number }>(
        'SELECT count(*)::int AS count FROM lead WHERE workspace_id=$1',
        [workspaceId],
      );
      expect(leadCountAfterCommercial.rows[0]?.count).toBe(1);

      const evidence = await source.evidence(workspaceId, firstComm.leadId!, ctx.userId);
      expect(evidence).toHaveLength(2);
      expect(evidence[0].receipt.completeness).toBe('UNKNOWN');
      expect(evidence[0].receipt.verification).toBe('UNVERIFIED');
      expect(JSON.stringify(evidence)).not.toContain(token);

      const auditLeak = await db.query(
        'SELECT 1 FROM audit_record WHERE workspace_id=$1 AND new_value::text LIKE $2 LIMIT 1',
        [workspaceId, `%${token}%`],
      );
      expect(auditLeak.rows).toHaveLength(0);
    } finally {
      server.closeAllConnections();
      if (server.listening) await new Promise<void>((done) => { server.close(() => done()); });
      await db.onModuleDestroy();
    }
  }, 70_000);
});
