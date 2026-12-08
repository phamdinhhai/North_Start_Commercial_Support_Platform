import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomBytes, randomUUID, createHmac } from 'node:crypto';
import type { SourceConnection } from '../../ports/source-observation';
import type { PostgresService, SqlExecutor } from '../postgres/postgres.service';
import { PgSourceIntegrationStore } from '../source-integration/pg-source-integration.store';
import { PgSyncCheckpointStore } from '../sync/pg-sync-checkpoint.store';
import { PgFabricatedDeliveryStore } from '../sync/pg-fabricated-delivery.store';
import { admitSyncObservation } from '../../application/durable-sync/admission';
import { TestOnlyProviderCredentialStore } from '../../application/provider-credentials/test-only-credential-store';
import { FabricatedWebhookAdmission } from '../../application/provider-transport/fabricated-webhook';
import { verifyMetaSignature } from '../../adapters/provider-contracts/meta-signature';
import {
  buildAutoObserveCommandId,
  createAttentionReceiptIntakeObserver,
  type SourceReceiptIntakeObserver,
} from './attention-receipt-intake-observer';
import {
  createAttentionWiringHarness,
  makeWireObservation,
  type AttentionWiringHarness,
} from './attention-receipt-intake-wiring.test-helpers';

const databaseUrl = process.env.TEST_DATABASE_URL;
const integration = databaseUrl ? describe : describe.skip;

integration('R4.16.4 Attention receipt-intake wiring PG16 (W-01..W-07, W-09, W-10)', () => {
  let h: AttentionWiringHarness;

  beforeAll(async () => {
    h = await createAttentionWiringHarness(databaseUrl!);
  }, 45_000);

  afterAll(async () => {
    if (h) await h.teardown();
  }, 30_000);

  it('W-01: feature OFF executes zero Attention queries/writes during receipt intake', async () => {
    const executedSql: string[] = [];
    const spyingDb = {
      withTransaction: <T>(fn: (tx: SqlExecutor) => Promise<T>) =>
        h.db.withTransaction((tx) =>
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
      attentionStore: h.attentionStore,
      digester: () => h.digester,
    });
    expect(offObserver).toBeUndefined();

    const store = new PgSourceIntegrationStore(spyingDb, offObserver);
    const conn = await store.createConnection(h.adminCtx, {
      provider: 'pancake', route: 'pancake-synthetic', pageId: 'page-w1',
    });
    const r = await store.intake(h.adminCtx, conn.id, makeWireObservation({ conversationId: 'conv-w01' }));
    expect(r.disposition).toBe('stored');

    expect(executedSql.some((s) => /attention_/i.test(s))).toBe(false);
    const count = await h.db.query<{ n: number }>(
      'SELECT count(*)::int AS n FROM attention_obligation WHERE workspace_id = $1 AND connection_id = $2::uuid',
      [h.wsId, conn.id],
    );
    expect(count.rows[0].n).toBe(0);
  });

  it('W-02: customer intake opens obligation with policy-unconfigured UNKNOWN, deterministic auto command digest, and no CE-1/ownership mutation', async () => {
    const store = new PgSourceIntegrationStore(h.db, h.makeEnabledObserver());
    const conn = await store.createConnection(h.adminCtx, {
      provider: 'pancake', route: 'pancake-synthetic', pageId: 'page-w1',
    });
    const receiptId = `rcpt-w02-${randomUUID().slice(0, 8)}`;
    const obs = makeWireObservation({ receiptId, conversationId: 'conv-w02', occurredAt: '2026-11-28T10:00:00.000Z' });
    const r = await store.intake(h.adminCtx, conn.id, obs);
    expect(r.disposition).toBe('stored');
    expect(r.leadId).not.toBeNull();

    const obligations = await h.db.query<{
      id: string; lifecycle_state: string; deadline_status: string; deadline_unknown_reason: string;
      effective_lead_id: string; origin_lead_id: string;
    }>(
      `SELECT id::text, lifecycle_state, deadline_status, deadline_unknown_reason,
              effective_lead_id::text, origin_lead_id::text
         FROM attention_obligation
        WHERE workspace_id = $1 AND connection_id = $2::uuid`,
      [h.wsId, conn.id],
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
    const cmds = await h.db.query<{ command_id: string; operation: string; command_digest: { alg: string; kid: string } }>(
      `SELECT command_id, operation, command_digest FROM attention_command
        WHERE workspace_id = $1 AND command_id = $2`,
      [h.wsId, expectedCmdId],
    );
    expect(cmds.rows).toHaveLength(1);
    expect(cmds.rows[0].operation).toBe('observe_receipt');
    expect(cmds.rows[0].command_digest.alg).toBe('HMAC-SHA256');
    expect(cmds.rows[0].command_digest.kid).toBe('wire-k1');

    const eventsBeforeReplay = await h.db.query<{ event_kind: string }>(
      'SELECT event_kind FROM attention_event WHERE workspace_id = $1 AND obligation_id = $2::uuid ORDER BY recorded_at, id',
      [h.wsId, obligations.rows[0].id],
    );
    // `recorded_at` is statement time and `id` is UUID; same-transaction event order is not
    // a causal contract. Verify the persisted event set without inferring UUID chronology.
    expect(eventsBeforeReplay.rows.map((e) => e.event_kind).sort()).toEqual(['DeadlineComputed', 'InboundObserved']);

    // Duplicate intake replay is idempotent and creates no extra obligation/events.
    const dup = await store.intake(h.adminCtx, conn.id, obs);
    expect(dup.disposition).toBe('receipt_duplicate');
    const eventCount = await h.db.query<{ n: number }>(
      'SELECT count(*)::int AS n FROM attention_event WHERE workspace_id = $1 AND obligation_id = $2::uuid',
      [h.wsId, obligations.rows[0].id],
    );
    expect(eventCount.rows[0].n).toBe(eventsBeforeReplay.rows.length);

    // ADR-011 (CE-1) — lead status and ownership untouched.
    const lead = await h.db.query<{ status: string; owner_user_id: string | null }>(
      'SELECT status, owner_user_id FROM lead WHERE id = $1::uuid',
      [r.leadId],
    );
    expect(lead.rows[0]).toEqual({ status: 'New', owner_user_id: null });
  });

  it('W-03: skips cleanly quarantined, missing/whitespace ConversationRef, deletion-labelled, unknown speaker, and staff/bot without existing obligation', async () => {
    const store = new PgSourceIntegrationStore(h.db, h.makeEnabledObserver());
    const conn = await store.createConnection(h.adminCtx, {
      provider: 'pancake', route: 'pancake-synthetic', pageId: 'page-w1',
    });

    const quarantined = await store.intake(h.adminCtx, conn.id, makeWireObservation({ messageId: null, conversationId: 'conv-w03-q' }));
    expect(quarantined.quarantineReason).toBe('UNKNOWN_NATIVE_ID');
    expect(quarantined.envelopeId).toBeNull();

    const noConv = await store.intake(h.adminCtx, conn.id, makeWireObservation({ conversationId: null }));
    expect(noConv.disposition).toBe('stored');

    const wsConv = await store.intake(h.adminCtx, conn.id, makeWireObservation({ conversationId: '   ' }));
    expect(wsConv.disposition).toBe('stored');

    const wsPageConn = await store.createConnection(h.adminCtx, {
      provider: 'pancake', route: 'pancake-synthetic', pageId: '   ',
    });
    const wsPage = await store.intake(h.adminCtx, wsPageConn.id, makeWireObservation({ pageId: '   ', conversationId: 'conv-w03-wspage' }));
    expect(wsPage.disposition).toBe('stored');

    const deleted = await store.intake(h.adminCtx, conn.id, makeWireObservation({ conversationId: 'conv-w03-del', lifecycle: 'deletion-labelled' }));
    expect(deleted.disposition).toBe('stored');

    const unknownSpeaker = await store.intake(h.adminCtx, conn.id, makeWireObservation({ conversationId: 'conv-w03-unk', speaker: 'unknown' }));
    expect(unknownSpeaker.disposition).toBe('stored');

    const orphanStaff = await store.intake(h.adminCtx, conn.id, makeWireObservation({ conversationId: 'conv-w03-staff', speaker: 'staff' }));
    expect(orphanStaff.disposition).toBe('stored');

    const orphanBot = await store.intake(h.adminCtx, conn.id, makeWireObservation({
      conversationId: 'conv-w03-bot', speaker: 'unknown', original: { isBot: true },
    }));
    expect(orphanBot.disposition).toBe('stored');

    const count = await h.db.query<{ n: number }>(
      'SELECT count(*)::int AS n FROM attention_obligation WHERE workspace_id = $1 AND connection_id = ANY($2::uuid[])',
      [h.wsId, [conn.id, wsPageConn.id]],
    );
    expect(count.rows[0].n).toBe(0);
    const evCount = await h.db.query<{ n: number }>(
      'SELECT count(*)::int AS n FROM attention_event WHERE workspace_id = $1 AND connection_id = ANY($2::uuid[])',
      [h.wsId, [conn.id, wsPageConn.id]],
    );
    expect(evCount.rows[0].n).toBe(0);
  });

  it('W-04: skips sameEvent and eventId=null object_aligned cross-route redeliveries cleanly without duplicate Attention obligations/events', async () => {
    const store = new PgSourceIntegrationStore(h.db, h.makeEnabledObserver());
    const connP = await store.createConnection(h.adminCtx, {
      provider: 'pancake', route: 'pancake-synthetic', pageId: 'page-w4',
    });
    const connM = await store.createConnection(h.adminCtx, {
      provider: 'meta-page', route: 'meta-page-synthetic', pageId: 'page-w4',
    });

    // (a) Explicit sameEvent redelivery across routes
    const msgId = `msg-w04-${randomUUID().slice(0, 8)}`;
    const r1 = await store.intake(h.adminCtx, connP.id, makeWireObservation({
      provider: 'pancake', route: 'pancake-synthetic', pageId: 'page-w4',
      system: 'meta', conversationId: 'conv-w04', messageId: msgId,
      eventId: 'ev-w04-1', revision: '1', occurredAt: '2026-11-28T10:00:00.000Z',
    }));
    expect(r1.disposition).toBe('stored');

    const r2 = await store.intake(h.adminCtx, connM.id, makeWireObservation({
      provider: 'meta-page', route: 'meta-page-synthetic', pageId: 'page-w4',
      system: 'meta', conversationId: 'conv-w04', messageId: msgId,
      eventId: 'ev-w04-1', revision: '1', occurredAt: '2026-11-28T10:00:00.000Z',
      original: { otherRoute: true },
    }));
    expect(r2.disposition).toBe('object_aligned');
    expect(r2.leadId).toBe(r1.leadId);

    const obExplicit = await h.db.query<{ connection_id: string }>(
      'SELECT connection_id::text FROM attention_obligation WHERE workspace_id = $1 AND effective_lead_id = $2::uuid',
      [h.wsId, r1.leadId],
    );
    expect(obExplicit.rows).toEqual([{ connection_id: connP.id }]);

    // (b) object_aligned redelivery with eventId === null across routes
    const nullEvMsgId = `msg-w04-nullev-${randomUUID().slice(0, 8)}`;
    const r3 = await store.intake(h.adminCtx, connP.id, makeWireObservation({
      provider: 'pancake', route: 'pancake-synthetic', pageId: 'page-w4',
      system: 'meta', conversationId: 'conv-w04-nullev', messageId: nullEvMsgId,
      eventId: null, occurredAt: '2026-11-28T10:10:00.000Z',
    }));
    expect(r3.disposition).toBe('stored');

    const r4 = await store.intake(h.adminCtx, connM.id, makeWireObservation({
      provider: 'meta-page', route: 'meta-page-synthetic', pageId: 'page-w4',
      system: 'meta', conversationId: 'conv-w04-nullev', messageId: nullEvMsgId,
      eventId: null, occurredAt: '2026-11-28T10:10:00.000Z',
      original: { otherRoute: true },
    }));
    expect(r4.disposition).toBe('object_aligned');
    expect(r4.leadId).toBe(r3.leadId);

    const obNullEv = await h.db.query<{ connection_id: string }>(
      'SELECT connection_id::text FROM attention_obligation WHERE workspace_id = $1 AND effective_lead_id = $2::uuid',
      [h.wsId, r3.leadId],
    );
    expect(obNullEv.rows).toEqual([{ connection_id: connP.id }]);
    const evNullEv = await h.db.query<{ event_kind: string; receipt_id: string }>(
      `SELECT event_kind, receipt_id FROM attention_event
        WHERE workspace_id = $1 AND obligation_id = (
          SELECT id FROM attention_obligation WHERE workspace_id = $1 AND effective_lead_id = $2::uuid
        ) AND event_kind = 'InboundObserved'`,
      [h.wsId, r3.leadId],
    );
    expect(evNullEv.rows).toEqual([{ event_kind: 'InboundObserved', receipt_id: r3.receiptId }]);
  });

  it('W-05: staff and bot receipts against an existing obligation update Attention via shared observeReceiptInTx (bot non-closing, staff closing, null occurredAt staff non-closing UNKNOWN without rollback)', async () => {
    const store = new PgSourceIntegrationStore(h.db, h.makeEnabledObserver());
    const conn = await store.createConnection(h.adminCtx, {
      provider: 'pancake', route: 'pancake-synthetic', pageId: 'page-w5',
    });
    const msgId = `msg-w05-${randomUUID().slice(0, 8)}`;

    const rIn = await store.intake(h.adminCtx, conn.id, makeWireObservation({
      pageId: 'page-w5', conversationId: 'conv-w05', messageId: msgId,
      eventId: 'ev-1', occurredAt: '2026-11-28T10:00:00.000Z', speaker: 'customer',
    }));
    const rBot = await store.intake(h.adminCtx, conn.id, makeWireObservation({
      pageId: 'page-w5', conversationId: 'conv-w05', messageId: msgId,
      eventId: 'ev-2', occurredAt: '2026-11-28T10:02:00.000Z', speaker: 'unknown', original: { isBot: true },
    }));
    expect(rBot.leadId).toBe(rIn.leadId);

    const afterBot = await h.db.query<{ lifecycle_state: string; last_human_close_at: string | null }>(
      'SELECT lifecycle_state, last_human_close_at FROM attention_obligation WHERE workspace_id = $1 AND effective_lead_id = $2::uuid',
      [h.wsId, rIn.leadId],
    );
    expect(afterBot.rows[0]).toEqual({ lifecycle_state: 'OPEN_UNSCHEDULED', last_human_close_at: null });

    await store.intake(h.adminCtx, conn.id, makeWireObservation({
      pageId: 'page-w5', conversationId: 'conv-w05', messageId: msgId,
      eventId: 'ev-3', occurredAt: '2026-11-28T10:05:00.000Z', speaker: 'staff',
    }));

    const afterStaff = await h.db.query<{ lifecycle_state: string; last_human_close_at: Date }>(
      'SELECT lifecycle_state, last_human_close_at FROM attention_obligation WHERE workspace_id = $1 AND effective_lead_id = $2::uuid',
      [h.wsId, rIn.leadId],
    );
    expect(afterStaff.rows[0].lifecycle_state).toBe('CLOSED_HUMAN');
    expect(new Date(afterStaff.rows[0].last_human_close_at).toISOString()).toBe('2026-11-28T10:05:00.000Z');

    // Passive staff receipt with occurredAt === null on an existing obligation must NOT rollback intake;
    // it preserves UNKNOWN / non-closing semantics (I-08/I-12) without fabricating a watermark.
    const msgNullTs = `msg-w05-nullts-${randomUUID().slice(0, 8)}`;
    const rIn2 = await store.intake(h.adminCtx, conn.id, makeWireObservation({
      pageId: 'page-w5', conversationId: 'conv-w05-nullts', messageId: msgNullTs,
      eventId: 'ev-null-1', occurredAt: '2026-11-28T10:00:00.000Z', speaker: 'customer',
    }));
    const rStaffNullTs = await store.intake(h.adminCtx, conn.id, makeWireObservation({
      pageId: 'page-w5', conversationId: 'conv-w05-nullts', messageId: msgNullTs,
      eventId: 'ev-null-2', occurredAt: null, speaker: 'staff',
    }));
    expect(rStaffNullTs.disposition).toBe('distinct_event');
    expect(rStaffNullTs.leadId).toBe(rIn2.leadId);

    const obNullTs = await h.db.query<{
      id: string; lifecycle_state: string; chronology_status: string;
      deadline_status: string; deadline_unknown_reason: string; last_human_close_at: string | null;
    }>(
      `SELECT id::text, lifecycle_state, chronology_status, deadline_status,
              deadline_unknown_reason, last_human_close_at
         FROM attention_obligation WHERE workspace_id = $1 AND effective_lead_id = $2::uuid`,
      [h.wsId, rIn2.leadId],
    );
    expect(obNullTs.rows[0]).toEqual({
      id: obNullTs.rows[0].id,
      lifecycle_state: 'UNKNOWN',
      chronology_status: 'UNKNOWN',
      deadline_status: 'UNKNOWN',
      deadline_unknown_reason: 'OCCURRED_AT_UNKNOWN',
      last_human_close_at: null,
    });
    const evNullTs = await h.db.query<{ event_kind: string; reason_code: string | null; occurred_at: string | null }>(
      `SELECT event_kind, reason_code, occurred_at FROM attention_event
        WHERE workspace_id = $1 AND obligation_id = $2::uuid AND event_kind = 'HumanResponseObserved'`,
      [h.wsId, obNullTs.rows[0].id],
    );
    expect(evNullTs.rows).toEqual([{
      event_kind: 'HumanResponseObserved',
      reason_code: 'OCCURRED_AT_UNKNOWN_NON_CLOSING',
      occurred_at: null,
    }]);
  });

  it('W-06: atomic rollback — when observer fails inside intake transaction, receipt, envelope, lead, and Attention rows all roll back', async () => {
    const failingObserver: SourceReceiptIntakeObserver = {
      async onReceiptAppendedInTx(tx, event) {
        await h.makeEnabledObserver().onReceiptAppendedInTx(tx, event);
        throw new Error('INJECTED_ATTENTION_OBSERVER_FAILURE');
      },
    };
    const store = new PgSourceIntegrationStore(h.db, failingObserver);
    const conn = await store.createConnection(h.adminCtx, {
      provider: 'pancake', route: 'pancake-synthetic', pageId: 'page-w6',
    });
    const receiptId = `rcpt-w06-${randomUUID().slice(0, 8)}`;

    await expect(
      store.intake(h.adminCtx, conn.id, makeWireObservation({ receiptId, pageId: 'page-w6', conversationId: 'conv-w06' })),
    ).rejects.toThrow('INJECTED_ATTENTION_OBSERVER_FAILURE');

    expect(
      (await h.db.query<{ n: number }>('SELECT count(*)::int AS n FROM source_receipt WHERE workspace_id = $1 AND receipt_id = $2', [h.wsId, receiptId])).rows[0].n,
    ).toBe(0);
    expect(
      (await h.db.query<{ n: number }>('SELECT count(*)::int AS n FROM commercial_envelope WHERE workspace_id = $1 AND external_record_id = $2', [h.wsId, receiptId])).rows[0].n,
    ).toBe(0);
    expect(
      (await h.db.query<{ n: number }>('SELECT count(*)::int AS n FROM attention_obligation WHERE workspace_id = $1 AND connection_id = $2::uuid', [h.wsId, conn.id])).rows[0].n,
    ).toBe(0);
    expect(
      (await h.db.query<{ n: number }>('SELECT count(*)::int AS n FROM attention_event WHERE workspace_id = $1 AND connection_id = $2::uuid', [h.wsId, conn.id])).rows[0].n,
    ).toBe(0);
  });

  it('W-07: PgSyncCheckpointStore wires observer atomically and does not attribute sync-worker as human actor on staff receipt', async () => {
    const observer = h.makeEnabledObserver();
    const sourceStore = new PgSourceIntegrationStore(h.db, observer);
    const conn = await sourceStore.createConnection(h.adminCtx, {
      provider: 'pancake', route: 'pancake-synthetic', pageId: 'page-w7',
    });
    const syncStore = new PgSyncCheckpointStore(h.db, admitSyncObservation, async () => {}, observer);
    const stream = await syncStore.createStream(h.wsId, conn.id);
    const lease = await syncStore.claimLease(h.wsId, stream.id, 'worker-w7', 5_000);
    expect(lease).not.toBeNull();

    const msgId = `msg-w07-${randomUUID().slice(0, 8)}`;
    const obsIn = makeWireObservation({
      pageId: 'page-w7', conversationId: 'conv-w07', messageId: msgId,
      eventId: 'ev-w7-1', occurredAt: '2026-11-28T11:00:00.000Z', speaker: 'customer',
    });
    const obsStaff = makeWireObservation({
      pageId: 'page-w7', conversationId: 'conv-w07', messageId: msgId,
      eventId: 'ev-w7-2', occurredAt: '2026-11-28T11:05:00.000Z', speaker: 'staff',
    });

    const pageRes = await syncStore.commitPage(h.wsId, stream.id, lease!.token, {
      pageKey: 'page-w07-1',
      expectedVersion: 0,
      expectedCursor: null,
      nextCursor: null,
      completed: true,
      observations: [obsIn, obsStaff],
    });
    expect(pageRes.accepted).toBe(2);

    const ob = await h.db.query<{ id: string; lifecycle_state: string }>(
      'SELECT id::text, lifecycle_state FROM attention_obligation WHERE workspace_id = $1 AND connection_id = $2::uuid',
      [h.wsId, conn.id],
    );
    expect(ob.rows).toHaveLength(1);
    expect(ob.rows[0].lifecycle_state).toBe('CLOSED_HUMAN');

    const staffEvents = await h.db.query<{ actor_authority: string; actor_id: string | null }>(
      `SELECT actor_authority, actor_id FROM attention_event
        WHERE workspace_id = $1 AND obligation_id = $2::uuid AND event_kind = 'HumanResponseObserved'`,
      [h.wsId, ob.rows[0].id],
    );
    expect(staffEvents.rows).toEqual([{ actor_authority: 'verified_staff_receipt', actor_id: null }]);
  });

  it('W-09: PgFabricatedDeliveryStore wires observer atomically and does not attribute fabricated-service as human actor', async () => {
    const observer = h.makeEnabledObserver();
    const sourceStore = new PgSourceIntegrationStore(h.db, observer);
    const conn = await sourceStore.createConnection(h.adminCtx, {
      provider: 'pancake', route: 'pancake-synthetic', pageId: 'page-w9',
    });
    const credentials = new TestOnlyProviderCredentialStore('test', true);
    const secret = randomBytes(48).toString('base64');
    const configured = await credentials.configure(
      h.adminCtx,
      { workspaceId: h.wsId, connectionId: conn.id, provider: 'pancake', accountId: 'page-w9', scopes: ['messages.read'] },
      secret,
    );
    const principal = await credentials.issuePrincipal(h.adminCtx, configured.credentialId);
    const admit = (v: unknown, w: string, c: SourceConnection) => admitSyncObservation(v, w, c);
    const deliveryStore = new PgFabricatedDeliveryStore(h.db, credentials, admit, observer);
    const webhook = new FabricatedWebhookAdmission(credentials, deliveryStore, verifyMetaSignature, true);

    const msgId = `msg-w09-${randomUUID().slice(0, 8)}`;
    const body = {
      protocol: 'north-start-fabricated-delivery/v1',
      deliveryId: randomUUID(),
      events: [
        makeWireObservation({
          pageId: 'page-w9', conversationId: 'conv-w09', messageId: msgId,
          eventId: 'ev-w9-1', occurredAt: '2026-11-28T12:00:00.000Z', speaker: 'customer',
        }),
        makeWireObservation({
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

    const ob = await h.db.query<{ id: string; lifecycle_state: string }>(
      'SELECT id::text, lifecycle_state FROM attention_obligation WHERE workspace_id = $1 AND connection_id = $2::uuid',
      [h.wsId, conn.id],
    );
    expect(ob.rows).toHaveLength(1);
    expect(ob.rows[0].lifecycle_state).toBe('CLOSED_HUMAN');

    const staffEvents = await h.db.query<{ actor_id: string | null }>(
      `SELECT actor_id FROM attention_event
        WHERE workspace_id = $1 AND obligation_id = $2::uuid AND event_kind = 'HumanResponseObserved'`,
      [h.wsId, ob.rows[0].id],
    );
    expect(staffEvents.rows).toEqual([{ actor_id: null }]);
  });

  it('W-10: audit records remain PII-free and SourceContinuity reconciliation remains explicitly deferred without mutating existing obligation scope', async () => {
    const audits = await h.db.query<{ new_value: unknown }>(
      `SELECT new_value FROM audit_record WHERE workspace_id = $1 AND entity_type = 'attention-obligation'`,
      [h.wsId],
    );
    expect(audits.rows.length).toBeGreaterThan(0);
    expect(JSON.stringify(audits.rows)).not.toContain('WIRE_CONFIDENTIAL_UTTERANCE_NEVER_AUDIT');

    const reconciled = await h.db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM attention_event
        WHERE workspace_id = $1 AND event_kind = 'AssociationScopeReconciled'`,
      [h.wsId],
    );
    expect(reconciled.rows[0].n).toBe(0);
  });
});
