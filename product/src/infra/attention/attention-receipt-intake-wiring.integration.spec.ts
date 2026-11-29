import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomBytes, randomUUID, createHmac } from 'node:crypto';
import { Client } from 'pg';
import type { AuthContext } from '../../ports/auth';
import { createHmacContentDigester, InMemoryWorkspaceKeyring } from '../../ports/content-digester';
import type { SourceConnection, SourceObservation } from '../../ports/source-observation';
import { Migrator, loadMigrations } from '../postgres/migrator';
import { PostgresService, type SqlExecutor } from '../postgres/postgres.service';
import { PgSourceIntegrationStore } from '../source-integration/pg-source-integration.store';
import { PgSyncCheckpointStore } from '../sync/pg-sync-checkpoint.store';
import { PgFabricatedDeliveryStore } from '../sync/pg-fabricated-delivery.store';
import { admitSyncObservation } from '../../application/durable-sync/admission';
import { TestOnlyProviderCredentialStore } from '../../application/provider-credentials/test-only-credential-store';
import { FabricatedWebhookAdmission } from '../../application/provider-transport/fabricated-webhook';
import { verifyMetaSignature } from '../../adapters/provider-contracts/meta-signature';
import { PgAttentionStore } from './pg-attention.store';
import {
  buildAutoObserveCommandId,
  createAttentionReceiptIntakeObserver,
  type SourceReceiptIntakeObserver,
} from './attention-receipt-intake-observer';

const databaseUrl = process.env.TEST_DATABASE_URL;
const integration = databaseUrl ? describe : describe.skip;
const dbName = `att_wire_${randomUUID().replace(/-/g, '')}`;
const baseUrl = new URL(databaseUrl ?? 'postgres://localhost:5432/postgres');
const limits = {
  connectionTimeoutMillis: 5_000,
  query_timeout: 12_000,
  options: '-c statement_timeout=10000 -c lock_timeout=3000 -c idle_in_transaction_session_timeout=15000',
};
const targetUrl = (name: string) => {
  const u = new URL(baseUrl.toString());
  u.pathname = `/${name}`;
  return u.toString();
};
const makeDigester = (wsId: string) => {
  const kr = new InMemoryWorkspaceKeyring();
  kr.rotate(wsId, 'wire-k1', Buffer.alloc(32, 5));
  return createHmacContentDigester(kr);
};

integration('R4.16.4 Attention receipt-intake wiring PG16 (W-01..W-07, W-09, W-10)', () => {
  let admin: Client;
  let db: PostgresService;
  let created = false;
  let attentionStore: PgAttentionStore;

  const wsId = `ws-wire-${randomUUID().slice(0, 8)}`;
  const adminCtx: AuthContext = { workspaceId: wsId, userId: 'u-admin', role: 'admin', isDemo: false };
  const digester = makeDigester(wsId);

  const makeObs = (overrides: {
    receiptId?: string;
    provider?: 'pancake' | 'meta-page';
    route?: 'pancake-synthetic' | 'meta-page-synthetic';
    pageId?: string;
    system?: 'pancake' | 'meta' | null;
    conversationId?: string | null;
    messageId?: string | null;
    eventId?: string | null;
    revision?: string | null;
    occurredAt?: string | null;
    lifecycle?: 'upsert-observed' | 'deletion-labelled';
    speaker?: 'customer' | 'staff' | 'unknown';
    original?: Record<string, unknown>;
  } = {}): SourceObservation => {
    const provider = overrides.provider ?? 'pancake';
    const route = overrides.route ?? (provider === 'pancake' ? 'pancake-synthetic' : 'meta-page-synthetic');
    const pageId = overrides.pageId ?? 'page-w1';
    return {
      schemaVersion: 1,
      provider,
      route,
      accountId: pageId,
      synthetic: true,
      sourceAuthority: 'synthetic_fixture',
      completeness: 'UNKNOWN',
      verification: 'UNVERIFIED',
      receiptId: overrides.receiptId ?? randomUUID(),
      native: {
        system: overrides.system !== undefined ? overrides.system : 'pancake',
        pageId,
        conversationId: overrides.conversationId !== undefined ? overrides.conversationId : 'conv-w1',
        messageId: overrides.messageId !== undefined ? overrides.messageId : randomUUID(),
        eventId: overrides.eventId ?? null,
        revision: overrides.revision ?? null,
      },
      observedAt: '2026-11-28T10:00:00.000Z',
      occurredAt: overrides.occurredAt !== undefined ? overrides.occurredAt : '2026-11-28T10:00:00.000Z',
      lifecycle: overrides.lifecycle ?? 'upsert-observed',
      displayName: 'Wire Customer',
      rawPayload: {
        utterance: 'WIRE_CONFIDENTIAL_UTTERANCE_NEVER_AUDIT',
        speaker: overrides.speaker ?? 'customer',
        original: overrides.original ?? {},
      },
    };
  };

  beforeAll(async () => {
    admin = new Client({ connectionString: targetUrl('postgres'), ...limits });
    await admin.connect();
    await admin.query(`CREATE DATABASE ${dbName}`);
    created = true;
    db = new PostgresService({ connectionString: targetUrl(dbName), max: 6, ...limits });
    await new Migrator(db, loadMigrations()).up();
    await db.query('INSERT INTO workspace(id, name) VALUES ($1,$2)', [wsId, 'Wire WS']);
    attentionStore = new PgAttentionStore(db);
  }, 45_000);

  afterAll(async () => {
    const res = await Promise.allSettled([
      db?.onModuleDestroy(),
      created ? admin.query(`DROP DATABASE ${dbName} WITH (FORCE)`) : Promise.resolve(),
    ]);
    if (admin) res.push(...(await Promise.allSettled([admin.end()])));
    const errs = res.flatMap((r) => (r.status === 'rejected' ? [r.reason] : []));
    if (errs.length) throw new AggregateError(errs, 'Attention wiring PG integration cleanup failed');
  }, 30_000);

  function makeEnabledObserver(): SourceReceiptIntakeObserver {
    return createAttentionReceiptIntakeObserver({
      enabled: true,
      attentionStore,
      digester: () => digester,
    })!;
  }

  it('W-01: feature OFF executes zero Attention queries/writes during receipt intake', async () => {
    const executedSql: string[] = [];
    const spyingDb = {
      withTransaction: <T>(fn: (tx: SqlExecutor) => Promise<T>) =>
        db.withTransaction((tx) =>
          fn({
            query: async (sql: string, params?: unknown[]) => {
              executedSql.push(sql);
              return tx.query(sql, params);
            },
          } as SqlExecutor),
        ),
    } as unknown as PostgresService;

    const offObserver = createAttentionReceiptIntakeObserver({
      enabled: false,
      attentionStore,
      digester: () => digester,
    });
    expect(offObserver).toBeUndefined();

    const store = new PgSourceIntegrationStore(spyingDb, offObserver);
    const conn = await store.createConnection(adminCtx, {
      provider: 'pancake', route: 'pancake-synthetic', pageId: 'page-w1',
    });
    const r = await store.intake(adminCtx, conn.id, makeObs({ conversationId: 'conv-w01' }));
    expect(r.disposition).toBe('stored');

    expect(executedSql.some((s) => /attention_/i.test(s))).toBe(false);
    const count = await db.query<{ n: number }>(
      'SELECT count(*)::int AS n FROM attention_obligation WHERE workspace_id = $1 AND connection_id = $2::uuid',
      [wsId, conn.id],
    );
    expect(count.rows[0].n).toBe(0);
  });

  it('W-02: customer intake opens obligation with policy-unconfigured UNKNOWN, deterministic auto command digest, and no CE-1/ownership mutation', async () => {
    const store = new PgSourceIntegrationStore(db, makeEnabledObserver());
    const conn = await store.createConnection(adminCtx, {
      provider: 'pancake', route: 'pancake-synthetic', pageId: 'page-w1',
    });
    const receiptId = `rcpt-w02-${randomUUID().slice(0, 8)}`;
    const obs = makeObs({ receiptId, conversationId: 'conv-w02', occurredAt: '2026-11-28T10:00:00.000Z' });
    const r = await store.intake(adminCtx, conn.id, obs);
    expect(r.disposition).toBe('stored');
    expect(r.leadId).not.toBeNull();

    const obligations = await db.query<{
      id: string; lifecycle_state: string; deadline_status: string; deadline_unknown_reason: string;
      effective_lead_id: string; origin_lead_id: string;
    }>(
      `SELECT id::text, lifecycle_state, deadline_status, deadline_unknown_reason,
              effective_lead_id::text, origin_lead_id::text
         FROM attention_obligation
        WHERE workspace_id = $1 AND connection_id = $2::uuid`,
      [wsId, conn.id],
    );
    expect(obligations.rows).toHaveLength(1);
    expect(obligations.rows[0]).toMatchObject({
      lifecycle_state: 'OPEN_UNSCHEDULED',
      deadline_status: 'UNKNOWN',
      deadline_unknown_reason: 'POLICY_UNCONFIGURED',
      effective_lead_id: r.leadId,
      origin_lead_id: r.leadId,
    });

    const expectedCmdId = buildAutoObserveCommandId(conn.id, receiptId);
    const cmds = await db.query<{ command_id: string; operation: string; command_digest: { alg: string; kid: string } }>(
      `SELECT command_id, operation, command_digest FROM attention_command
        WHERE workspace_id = $1 AND command_id = $2`,
      [wsId, expectedCmdId],
    );
    expect(cmds.rows).toHaveLength(1);
    expect(cmds.rows[0].operation).toBe('observe_receipt');
    expect(cmds.rows[0].command_digest.alg).toBe('HMAC-SHA256');
    expect(cmds.rows[0].command_digest.kid).toBe('wire-k1');

    const eventsBeforeReplay = await db.query<{ event_kind: string }>(
      'SELECT event_kind FROM attention_event WHERE workspace_id = $1 AND obligation_id = $2::uuid ORDER BY recorded_at, id',
      [wsId, obligations.rows[0].id],
    );
    expect(eventsBeforeReplay.rows.map((e) => e.event_kind)).toEqual(['InboundObserved', 'DeadlineComputed']);

    // Duplicate intake replay is idempotent and creates no extra obligation/events.
    const dup = await store.intake(adminCtx, conn.id, obs);
    expect(dup.disposition).toBe('receipt_duplicate');
    const eventCount = await db.query<{ n: number }>(
      'SELECT count(*)::int AS n FROM attention_event WHERE workspace_id = $1 AND obligation_id = $2::uuid',
      [wsId, obligations.rows[0].id],
    );
    expect(eventCount.rows[0].n).toBe(eventsBeforeReplay.rows.length);

    // OPEN: CE-1 — lead status and ownership untouched.
    const lead = await db.query<{ status: string; owner_user_id: string | null }>(
      'SELECT status, owner_user_id FROM lead WHERE id = $1::uuid',
      [r.leadId],
    );
    expect(lead.rows[0]).toEqual({ status: 'New', owner_user_id: null });
  });

  it('W-03: skips cleanly quarantined, missing ConversationRef, deletion-labelled, unknown speaker, and staff/bot without existing obligation', async () => {
    const store = new PgSourceIntegrationStore(db, makeEnabledObserver());
    const conn = await store.createConnection(adminCtx, {
      provider: 'pancake', route: 'pancake-synthetic', pageId: 'page-w1',
    });

    // 1. Quarantined (missing messageId -> no envelope)
    const quarantined = await store.intake(adminCtx, conn.id, makeObs({ messageId: null, conversationId: 'conv-w03-q' }));
    expect(quarantined.quarantineReason).toBe('UNKNOWN_NATIVE_ID');
    expect(quarantined.envelopeId).toBeNull();

    // 2. Missing ConversationRef (conversationId === null)
    const noConv = await store.intake(adminCtx, conn.id, makeObs({ conversationId: null }));
    expect(noConv.disposition).toBe('stored');

    // 3. Deletion-labelled
    const deleted = await store.intake(adminCtx, conn.id, makeObs({ conversationId: 'conv-w03-del', lifecycle: 'deletion-labelled' }));
    expect(deleted.disposition).toBe('stored');

    // 4. Unknown speaker (non-bot)
    const unknownSpeaker = await store.intake(adminCtx, conn.id, makeObs({ conversationId: 'conv-w03-unk', speaker: 'unknown' }));
    expect(unknownSpeaker.disposition).toBe('stored');

    // 5. Staff without existing obligation
    const orphanStaff = await store.intake(adminCtx, conn.id, makeObs({ conversationId: 'conv-w03-staff', speaker: 'staff' }));
    expect(orphanStaff.disposition).toBe('stored');

    // 6. Bot without existing obligation
    const orphanBot = await store.intake(adminCtx, conn.id, makeObs({
      conversationId: 'conv-w03-bot', speaker: 'unknown', original: { isBot: true },
    }));
    expect(orphanBot.disposition).toBe('stored');

    const count = await db.query<{ n: number }>(
      'SELECT count(*)::int AS n FROM attention_obligation WHERE workspace_id = $1 AND connection_id = $2::uuid',
      [wsId, conn.id],
    );
    expect(count.rows[0].n).toBe(0);
    const evCount = await db.query<{ n: number }>(
      'SELECT count(*)::int AS n FROM attention_event WHERE workspace_id = $1 AND connection_id = $2::uuid',
      [wsId, conn.id],
    );
    expect(evCount.rows[0].n).toBe(0);
  });

  it('W-04: skips sameEvent cross-route redelivery cleanly without duplicate Attention events or failure', async () => {
    const store = new PgSourceIntegrationStore(db, makeEnabledObserver());
    const connP = await store.createConnection(adminCtx, {
      provider: 'pancake', route: 'pancake-synthetic', pageId: 'page-w4',
    });
    const connM = await store.createConnection(adminCtx, {
      provider: 'meta-page', route: 'meta-page-synthetic', pageId: 'page-w4',
    });

    const msgId = `msg-w04-${randomUUID().slice(0, 8)}`;
    const base = makeObs({
      provider: 'pancake', route: 'pancake-synthetic', pageId: 'page-w4',
      system: 'meta', conversationId: 'conv-w04', messageId: msgId,
      eventId: 'ev-w04-1', revision: '1', occurredAt: '2026-11-28T10:00:00.000Z',
    });
    const r1 = await store.intake(adminCtx, connP.id, base);
    expect(r1.disposition).toBe('stored');

    // Redeliver same native event across another route/connection with a new receiptId
    const redelivered = makeObs({
      provider: 'meta-page', route: 'meta-page-synthetic', pageId: 'page-w4',
      system: 'meta', conversationId: 'conv-w04', messageId: msgId,
      eventId: 'ev-w04-1', revision: '1', occurredAt: '2026-11-28T10:00:00.000Z',
      original: { otherRoute: true },
    });
    const r2 = await store.intake(adminCtx, connM.id, redelivered);
    expect(r2.disposition).toBe('object_aligned');
    expect(r2.leadId).toBe(r1.leadId);

    // Only the first connection opened an obligation; the sameEvent redelivery skipped cleanly.
    const obligations = await db.query<{ connection_id: string }>(
      'SELECT connection_id::text FROM attention_obligation WHERE workspace_id = $1 AND effective_lead_id = $2::uuid',
      [wsId, r1.leadId],
    );
    expect(obligations.rows).toEqual([{ connection_id: connP.id }]);
  });

  it('W-05: staff and bot receipts against an existing obligation update Attention via shared observeReceiptInTx (bot non-closing, staff closing)', async () => {
    const store = new PgSourceIntegrationStore(db, makeEnabledObserver());
    const conn = await store.createConnection(adminCtx, {
      provider: 'pancake', route: 'pancake-synthetic', pageId: 'page-w5',
    });
    const msgId = `msg-w05-${randomUUID().slice(0, 8)}`;

    const rIn = await store.intake(adminCtx, conn.id, makeObs({
      pageId: 'page-w5', conversationId: 'conv-w05', messageId: msgId,
      eventId: 'ev-1', occurredAt: '2026-11-28T10:00:00.000Z', speaker: 'customer',
    }));
    const rBot = await store.intake(adminCtx, conn.id, makeObs({
      pageId: 'page-w5', conversationId: 'conv-w05', messageId: msgId,
      eventId: 'ev-2', occurredAt: '2026-11-28T10:02:00.000Z', speaker: 'unknown', original: { isBot: true },
    }));
    expect(rBot.leadId).toBe(rIn.leadId);

    const afterBot = await db.query<{ lifecycle_state: string; last_human_close_at: string | null }>(
      'SELECT lifecycle_state, last_human_close_at FROM attention_obligation WHERE workspace_id = $1 AND effective_lead_id = $2::uuid',
      [wsId, rIn.leadId],
    );
    expect(afterBot.rows[0]).toEqual({ lifecycle_state: 'OPEN_UNSCHEDULED', last_human_close_at: null });

    await store.intake(adminCtx, conn.id, makeObs({
      pageId: 'page-w5', conversationId: 'conv-w05', messageId: msgId,
      eventId: 'ev-3', occurredAt: '2026-11-28T10:05:00.000Z', speaker: 'staff',
    }));

    const afterStaff = await db.query<{ lifecycle_state: string; last_human_close_at: Date }>(
      'SELECT lifecycle_state, last_human_close_at FROM attention_obligation WHERE workspace_id = $1 AND effective_lead_id = $2::uuid',
      [wsId, rIn.leadId],
    );
    expect(afterStaff.rows[0].lifecycle_state).toBe('CLOSED_HUMAN');
    expect(new Date(afterStaff.rows[0].last_human_close_at).toISOString()).toBe('2026-11-28T10:05:00.000Z');
  });

  it('W-06: atomic rollback — when observer fails inside intake transaction, receipt, envelope, lead, and Attention rows all roll back', async () => {
    const failingObserver: SourceReceiptIntakeObserver = {
      async onReceiptAppendedInTx(tx, event) {
        await makeEnabledObserver().onReceiptAppendedInTx(tx, event);
        throw new Error('INJECTED_ATTENTION_OBSERVER_FAILURE');
      },
    };
    const store = new PgSourceIntegrationStore(db, failingObserver);
    const conn = await store.createConnection(adminCtx, {
      provider: 'pancake', route: 'pancake-synthetic', pageId: 'page-w6',
    });
    const receiptId = `rcpt-w06-${randomUUID().slice(0, 8)}`;

    await expect(
      store.intake(adminCtx, conn.id, makeObs({ receiptId, pageId: 'page-w6', conversationId: 'conv-w06' })),
    ).rejects.toThrow('INJECTED_ATTENTION_OBSERVER_FAILURE');

    expect(
      (await db.query<{ n: number }>('SELECT count(*)::int AS n FROM source_receipt WHERE workspace_id = $1 AND receipt_id = $2', [wsId, receiptId])).rows[0].n,
    ).toBe(0);
    expect(
      (await db.query<{ n: number }>('SELECT count(*)::int AS n FROM commercial_envelope WHERE workspace_id = $1 AND external_record_id = $2', [wsId, receiptId])).rows[0].n,
    ).toBe(0);
    expect(
      (await db.query<{ n: number }>('SELECT count(*)::int AS n FROM attention_obligation WHERE workspace_id = $1 AND connection_id = $2::uuid', [wsId, conn.id])).rows[0].n,
    ).toBe(0);
    expect(
      (await db.query<{ n: number }>('SELECT count(*)::int AS n FROM attention_event WHERE workspace_id = $1 AND connection_id = $2::uuid', [wsId, conn.id])).rows[0].n,
    ).toBe(0);
  });

  it('W-07: PgSyncCheckpointStore wires observer atomically and does not attribute sync-worker as human actor on staff receipt', async () => {
    const observer = makeEnabledObserver();
    const sourceStore = new PgSourceIntegrationStore(db, observer);
    const conn = await sourceStore.createConnection(adminCtx, {
      provider: 'pancake', route: 'pancake-synthetic', pageId: 'page-w7',
    });
    const syncStore = new PgSyncCheckpointStore(db, admitSyncObservation, async () => {}, observer);
    const stream = await syncStore.createStream(wsId, conn.id);
    const lease = await syncStore.claimLease(wsId, stream.id, 'worker-w7', 5_000);
    expect(lease).not.toBeNull();

    const msgId = `msg-w07-${randomUUID().slice(0, 8)}`;
    const obsIn = makeObs({
      pageId: 'page-w7', conversationId: 'conv-w07', messageId: msgId,
      eventId: 'ev-w7-1', occurredAt: '2026-11-28T11:00:00.000Z', speaker: 'customer',
    });
    const obsStaff = makeObs({
      pageId: 'page-w7', conversationId: 'conv-w07', messageId: msgId,
      eventId: 'ev-w7-2', occurredAt: '2026-11-28T11:05:00.000Z', speaker: 'staff',
    });

    const pageRes = await syncStore.commitPage(wsId, stream.id, lease!.token, {
      pageKey: 'page-w07-1',
      expectedVersion: 0,
      expectedCursor: null,
      nextCursor: null,
      completed: true,
      observations: [obsIn, obsStaff],
    });
    expect(pageRes.accepted).toBe(2);

    const ob = await db.query<{ id: string; lifecycle_state: string }>(
      'SELECT id::text, lifecycle_state FROM attention_obligation WHERE workspace_id = $1 AND connection_id = $2::uuid',
      [wsId, conn.id],
    );
    expect(ob.rows).toHaveLength(1);
    expect(ob.rows[0].lifecycle_state).toBe('CLOSED_HUMAN');

    const staffEvents = await db.query<{ actor_authority: string; actor_id: string | null }>(
      `SELECT actor_authority, actor_id FROM attention_event
        WHERE workspace_id = $1 AND obligation_id = $2::uuid AND event_kind = 'HumanResponseObserved'`,
      [wsId, ob.rows[0].id],
    );
    expect(staffEvents.rows).toEqual([{ actor_authority: 'verified_staff_receipt', actor_id: null }]);
  });

  it('W-09: PgFabricatedDeliveryStore wires observer atomically and does not attribute fabricated-service as human actor', async () => {
    const observer = makeEnabledObserver();
    const sourceStore = new PgSourceIntegrationStore(db, observer);
    const conn = await sourceStore.createConnection(adminCtx, {
      provider: 'pancake', route: 'pancake-synthetic', pageId: 'page-w9',
    });
    const credentials = new TestOnlyProviderCredentialStore('test', true);
    const secret = randomBytes(48).toString('base64');
    const configured = await credentials.configure(
      adminCtx,
      { workspaceId: wsId, connectionId: conn.id, provider: 'pancake', accountId: 'page-w9', scopes: ['messages.read'] },
      secret,
    );
    const principal = await credentials.issuePrincipal(adminCtx, configured.credentialId);
    const admit = (v: unknown, w: string, c: SourceConnection) => admitSyncObservation(v, w, c);
    const deliveryStore = new PgFabricatedDeliveryStore(db, credentials, admit, observer);
    const webhook = new FabricatedWebhookAdmission(credentials, deliveryStore, verifyMetaSignature, true);

    const msgId = `msg-w09-${randomUUID().slice(0, 8)}`;
    const body = {
      protocol: 'north-start-fabricated-delivery/v1',
      deliveryId: randomUUID(),
      events: [
        makeObs({
          pageId: 'page-w9', conversationId: 'conv-w09', messageId: msgId,
          eventId: 'ev-w9-1', occurredAt: '2026-11-28T12:00:00.000Z', speaker: 'customer',
        }),
        makeObs({
          pageId: 'page-w9', conversationId: 'conv-w09', messageId: msgId,
          eventId: 'ev-w9-2', occurredAt: '2026-11-28T12:03:00.000Z', speaker: 'staff',
        }),
      ],
    };
    const raw = Buffer.from(JSON.stringify(body));
    const sig = 'sha256=' + createHmac('sha256', secret).update(raw).digest('hex');

    const prevMode = process.env.DEPLOYMENT_MODE;
    process.env.DEPLOYMENT_MODE = 'test';
    try {
      const res = await webhook.accept(principal, raw, 'application/json', sig);
      expect(res.accepted).toBe(2);
    } finally {
      if (prevMode === undefined) delete process.env.DEPLOYMENT_MODE;
      else process.env.DEPLOYMENT_MODE = prevMode;
    }

    const ob = await db.query<{ id: string; lifecycle_state: string }>(
      'SELECT id::text, lifecycle_state FROM attention_obligation WHERE workspace_id = $1 AND connection_id = $2::uuid',
      [wsId, conn.id],
    );
    expect(ob.rows).toHaveLength(1);
    expect(ob.rows[0].lifecycle_state).toBe('CLOSED_HUMAN');

    const staffEvents = await db.query<{ actor_id: string | null }>(
      `SELECT actor_id FROM attention_event
        WHERE workspace_id = $1 AND obligation_id = $2::uuid AND event_kind = 'HumanResponseObserved'`,
      [wsId, ob.rows[0].id],
    );
    expect(staffEvents.rows).toEqual([{ actor_id: null }]);
  });

  it('W-10: audit records remain PII-free and SourceContinuity reconciliation remains explicitly deferred without mutating existing obligation scope', async () => {
    const audits = await db.query<{ new_value: unknown }>(
      `SELECT new_value FROM audit_record WHERE workspace_id = $1 AND entity_type = 'attention-obligation'`,
      [wsId],
    );
    expect(audits.rows.length).toBeGreaterThan(0);
    expect(JSON.stringify(audits.rows)).not.toContain('WIRE_CONFIDENTIAL_UTTERANCE_NEVER_AUDIT');

    const reconciled = await db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM attention_event
        WHERE workspace_id = $1 AND event_kind = 'AssociationScopeReconciled'`,
      [wsId],
    );
    expect(reconciled.rows[0].n).toBe(0);
  });
});
