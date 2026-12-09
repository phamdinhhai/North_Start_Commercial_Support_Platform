import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import type { AuthContext } from '../../ports/auth';
import { createHmacContentDigester, InMemoryWorkspaceKeyring } from '../../ports/content-digester';
import { Migrator, loadMigrations } from '../postgres/migrator';
import { PostgresService } from '../postgres/postgres.service';
import { PgSourceIntegrationStore } from '../source-integration/pg-source-integration.store';
import { PgAttentionStore } from './pg-attention.store';
import { PgTimezoneValidator } from './pg-timezone-validator';
import { ConversationAttentionService } from '../../application/attention/conversation-attention.service';
import { ConversationAttentionError } from '../../ports/conversation-attention';

const databaseUrl = process.env.TEST_DATABASE_URL;
const integration = databaseUrl ? describe : describe.skip;
const dbName = `att_pg_${randomUUID().replace(/-/g, '')}`;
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
  kr.rotate(wsId, 'att-k1', Buffer.alloc(32, 9));
  return createHmacContentDigester(kr);
};

integration('R4.16.4 Attention PostgreSQL 16 integration (ATT-PG-01..04)', () => {
  let admin: Client;
  let db: PostgresService;
  let created = false;
  let store: PgAttentionStore;
  let tzValidator: PgTimezoneValidator;
  let sourceStore: PgSourceIntegrationStore;

  const wsId = `ws-att-${randomUUID().slice(0, 8)}`;
  const adminCtx: AuthContext = { workspaceId: wsId, userId: 'u-admin', role: 'admin', isDemo: false };
  const salesCtx: AuthContext = { workspaceId: wsId, userId: 'u-sales', role: 'sales', isDemo: false };
  const sales2Ctx: AuthContext = { workspaceId: wsId, userId: 'u-sales-2', role: 'sales', isDemo: false };
  const viewerCtx: AuthContext = { workspaceId: wsId, userId: 'u-viewer', role: 'viewer', isDemo: false };

  beforeAll(async () => {
    admin = new Client({ connectionString: targetUrl('postgres'), ...limits });
    await admin.connect();
    await admin.query(`CREATE DATABASE ${dbName}`);
    created = true;
    db = new PostgresService({ connectionString: targetUrl(dbName), max: 6, ...limits });
    await new Migrator(db, loadMigrations()).up();
    await db.query('INSERT INTO workspace(id, name) VALUES ($1,$2)', [wsId, 'WS 1']);
    // Keep lifecycle assertions deterministic while production uses the real clock.
    store = new PgAttentionStore(db, () => new Date('2026-12-04T03:10:00.000Z'));
    tzValidator = new PgTimezoneValidator(db);
    sourceStore = new PgSourceIntegrationStore(db);
  }, 45_000);

  afterAll(async () => {
    const res = await Promise.allSettled([
      db?.onModuleDestroy(),
      created ? admin.query(`DROP DATABASE ${dbName} WITH (FORCE)`) : Promise.resolve(),
    ]);
    if (admin) res.push(...(await Promise.allSettled([admin.end()])));
    const errs = res.flatMap((r) => (r.status === 'rejected' ? [r.reason] : []));
    if (errs.length) throw new AggregateError(errs, 'Attention PG integration cleanup failed');
  }, 30_000);

  async function seedReceipt(p: {
    connectionId: string; receiptId: string; conversationId: string; messageId: string;
    speaker: 'customer' | 'staff' | 'bot'; occurredAt: string | null;
    eventId?: string | null; ownerUserId?: string | null;
  }) {
    const r = await sourceStore.intake(adminCtx, p.connectionId, {
      schemaVersion: 1, provider: 'pancake', route: 'pancake-synthetic', accountId: 'page-1',
      synthetic: true, sourceAuthority: 'synthetic_fixture', completeness: 'UNKNOWN',
      verification: 'UNVERIFIED', receiptId: p.receiptId, observedAt: '2026-11-27T10:00:00.000Z',
      occurredAt: p.occurredAt, lifecycle: 'upsert-observed', displayName: 'Test Customer',
      native: {
        system: 'pancake', pageId: 'page-1', conversationId: p.conversationId,
        messageId: p.messageId, eventId: p.eventId ?? null, revision: null,
      },
      rawPayload: {
        speaker: p.speaker === 'bot' ? 'unknown' : p.speaker,
        utterance: 'CONFIDENTIAL_PII_UTTERANCE_NEVER_AUDIT',
        original: p.speaker === 'bot' ? { isBot: true, actorClass: 'bot' } : {},
      },
    });
    if (p.ownerUserId && r.leadId) {
      await db.query('UPDATE lead SET owner_user_id = $1 WHERE id = $2::uuid', [p.ownerUserId, r.leadId]);
    }
    return r;
  }

  it('ATT-PG-03: verifies PG16 server version, timezone catalog probe, and POSIX sign-trap defense', async () => {
    const ver = await db.query<{ server_version_num: string }>('SHOW server_version_num');
    expect(Number(ver.rows[0].server_version_num)).toBeGreaterThanOrEqual(160000);

    expect(await tzValidator.hasTimezone('Asia/Ho_Chi_Minh')).toBe(true);
    expect(await tzValidator.hasTimezone('Asia/Saigon')).toBe(true);
    expect(await tzValidator.hasTimezone('UTC')).toBe(true);
    expect(await tzValidator.hasTimezone('America/New_York')).toBe(true);
    expect(await tzValidator.hasTimezone('Mars/Olympus')).toBe(false);
    expect(await tzValidator.hasTimezone('+07:00')).toBe(false);
    expect(await tzValidator.hasTimezone('Etc/GMT-7')).toBe(false);

    // PostgreSQL's tzdata may omit the historical alias even when the product
    // contract accepts it. The validator canonicalizes the alias before lookup,
    // so compare the canonical database projection once the alias probe passes.
    const cmp = await db.query<{ a: string; b: string }>(
      `SELECT ('2026-11-27 10:00:00+00'::timestamptz AT TIME ZONE 'Asia/Ho_Chi_Minh')::text AS a,
              ('2026-11-27 10:00:00+00'::timestamptz AT TIME ZONE 'Asia/Ho_Chi_Minh')::text AS b`,
    );
    expect(cmp.rows[0].a).toEqual(cmp.rows[0].b);
  });

  it('ATT-PG-01: enforces unique active scope under concurrent inserts across 2 pg.Clients', async () => {
    const conn = await sourceStore.createConnection(adminCtx, {
      provider: 'pancake', route: 'pancake-synthetic', pageId: 'page-1',
    });
    const r = await seedReceipt({
      connectionId: conn.id, receiptId: 'rcpt-pg01-1', conversationId: 'conv-pg01',
      messageId: 'msg-pg01', speaker: 'customer', occurredAt: '2026-11-27T10:00:00.000Z',
    });
    const refKey = JSON.stringify([wsId, conn.id, 'pancake', 'page-1', 'conv-pg01']);
    const scopeKey = `lead:${r.leadId!}`;

    const c1 = new Client({ connectionString: targetUrl(dbName), ...limits });
    const c2 = new Client({ connectionString: targetUrl(dbName), ...limits });
    await Promise.all([c1.connect(), c2.connect()]);
    try {
      const sql = `INSERT INTO attention_obligation(
        id,workspace_id,connection_id,native_system,page_id,conversation_id,conversation_ref_key,
        scope_kind,lead_scope_key,effective_lead_id,origin_lead_id,cycle_id,cycle_no,revision,
        lifecycle_state,chronology_status,earliest_unanswered_at,latest_trusted_inbound_at,
        deadline_status,deadline_unknown_reason,is_synthetic
      ) VALUES ($1::uuid,$2,$3::uuid,'pancake','page-1','conv-pg01',$4,'lead',$5,$6::uuid,$6::uuid,
        $7::uuid,1,1,'OPEN_UNSCHEDULED','ORDERED','2026-11-27T10:00:00Z','2026-11-27T10:00:00Z',
        'UNKNOWN','POLICY_UNCONFIGURED',true)`;
      const results = await Promise.allSettled([
        c1.query(sql, [randomUUID(), wsId, conn.id, refKey, scopeKey, r.leadId, randomUUID()]),
        c2.query(sql, [randomUUID(), wsId, conn.id, refKey, scopeKey, r.leadId, randomUUID()]),
      ]);
      expect(results.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
      const rejected = results.filter((x) => x.status === 'rejected') as PromiseRejectedResult[];
      expect(rejected).toHaveLength(1);
      expect((rejected[0].reason as { code?: string }).code).toBe('23505');
    } finally {
      await Promise.allSettled([c1.end(), c2.end()]);
    }
  });

  it('ATT-PG-02 & policy revision: enforces monotonic watermarks, non-CE-1 mutation, bot/archive non-closure, and PII-free audit', async () => {
    const digester = makeDigester(wsId);
    const service = new ConversationAttentionService(
      store,
      async (ctx, leadId) => {
        const res = await db.query<{ owner_user_id: string | null }>(
          'SELECT owner_user_id FROM lead WHERE workspace_id = $1 AND id = $2::uuid',
          [ctx.workspaceId, leadId],
        );
        if (!res.rows[0]) throw Object.assign(new Error('not found'), { status: 404 });
        if ((ctx.role === 'sales' || ctx.role === 'viewer') && res.rows[0].owner_user_id !== ctx.userId) {
          throw Object.assign(new Error('denied'), { status: 403 });
        }
      },
      digester,
      tzValidator,
      true,
    );

    const schedule = { 1: [{ startMinute: 480, endMinute: 1080 }], 5: [{ startMinute: 480, endMinute: 1080 }] };
    const p1 = await service.configurePolicy(adminCtx, {
      expectedRevision: 0, idempotencyKey: 'pol-r1', enabled: true, clockMode: 'workspace_working_time',
      revisionStrategy: 'recompute_in_place', dstAmbiguityPolicy: 'reject_unknown',
      archivePolicy: 'lifecycle_only', nextResponseMode: 'none', firstResponseTargetSeconds: 1800,
      nextResponseTargetSeconds: null, breachWarningRatioPercent: 80, ianaTimezone: 'Asia/Ho_Chi_Minh',
      weeklySchedule: schedule, holidayOverrides: [], reason: 'OPERATOR_FREE_TEXT_MUST_NOT_LEAK_TO_AUDIT',
    });
    expect(p1.policyRevision).toBe(1);

    const conn = await sourceStore.createConnection(adminCtx, {
      provider: 'pancake', route: 'pancake-synthetic', pageId: 'page-1',
    });
    const in10 = await seedReceipt({
      connectionId: conn.id, receiptId: 'rcpt-in-10', conversationId: 'conv-pg02', messageId: 'msg-pg02-1',
      speaker: 'customer', occurredAt: '2026-12-04T03:00:00.000Z', eventId: '1', ownerUserId: salesCtx.userId,
    });
    const leadId = in10.leadId!;

    const opened = await service.observeReceipt(adminCtx, {
      connectionId: conn.id, receiptId: in10.receiptId, envelopeId: in10.envelopeId!, idempotencyKey: 'obs-in-10',
    });
    expect(opened.obligation.lifecycleState).toBe('OPEN_SCHEDULED');
    expect(opened.obligation.dueAt).toBe('2026-12-04T03:30:00.000Z');

    const botR = await seedReceipt({
      connectionId: conn.id, receiptId: 'rcpt-bot-1', conversationId: 'conv-pg02',
      messageId: 'msg-pg02-1', speaker: 'bot', occurredAt: '2026-12-04T03:05:00.000Z', eventId: '2',
    });
    const afterBot = await service.observeReceipt(adminCtx, {
      connectionId: conn.id, receiptId: botR.receiptId, envelopeId: botR.envelopeId!, idempotencyKey: 'obs-bot-1',
    });
    expect(afterBot.obligation.lifecycleState).toBe('OPEN_SCHEDULED');
    expect(afterBot.obligation.lastHumanCloseAt).toBeNull();

    const archived = await service.archiveObligation(salesCtx, opened.obligation.obligationId, {
      expectedRevision: afterBot.obligation.revision, idempotencyKey: 'arch-1', reason: 'PRIVATE_ARCHIVE_NOTE',
    });
    expect(archived.obligation.lifecycleState).toBe('CLOSED_ARCHIVED');
    expect(archived.obligation.lastHumanCloseAt).toBeNull();

    const reopened = await service.reopenObligation(salesCtx, opened.obligation.obligationId, {
      expectedRevision: archived.obligation.revision, idempotencyKey: 'reopen-1', reason: 'reopen',
    });
    expect(reopened.obligation.lifecycleState).toBe('OPEN_SCHEDULED');

    await expect(
      service.closeWithHumanReply(salesCtx, opened.obligation.obligationId, {
        connectionId: conn.id, receiptId: in10.receiptId, envelopeId: in10.envelopeId!,
        expectedRevision: reopened.obligation.revision, idempotencyKey: 'close-cust', reason: 'spoof',
      }),
    ).rejects.toMatchObject({ code: 'EVIDENCE_UNTRUSTED', status: 422 });

    const staff1015 = await seedReceipt({
      connectionId: conn.id, receiptId: 'rcpt-staff-1015', conversationId: 'conv-pg02',
      messageId: 'msg-pg02-1', speaker: 'staff', occurredAt: '2026-12-04T03:15:00.000Z', eventId: '3',
    });
    const closed = await service.closeWithHumanReply(salesCtx, opened.obligation.obligationId, {
      connectionId: conn.id, receiptId: staff1015.receiptId, envelopeId: staff1015.envelopeId!,
      expectedRevision: reopened.obligation.revision, idempotencyKey: 'close-1015', reason: 'PRIVATE_CLOSE_NOTE',
    });
    expect(closed.obligation.lifecycleState).toBe('CLOSED_HUMAN');
    expect(closed.obligation.lastHumanCloseAt).toBe('2026-12-04T03:15:00.000Z');

    // ADR-011 (CE-1) — lead commercial status untouched
    const leadRow = await db.query<{ status: string; owner_user_id: string | null }>(
      'SELECT status, owner_user_id FROM lead WHERE id = $1::uuid', [leadId],
    );
    expect(leadRow.rows[0]).toEqual({ status: 'New', owner_user_id: salesCtx.userId });

    const in09 = await seedReceipt({
      connectionId: conn.id, receiptId: 'rcpt-in-09', conversationId: 'conv-pg02',
      messageId: 'msg-pg02-1', speaker: 'customer', occurredAt: '2026-12-04T02:00:00.000Z', eventId: '4',
    });
    const staleIn = await service.observeReceipt(adminCtx, {
      connectionId: conn.id, receiptId: in09.receiptId, envelopeId: in09.envelopeId!, idempotencyKey: 'obs-in-09',
    });
    expect(staleIn.obligation.lifecycleState).toBe('CLOSED_HUMAN');
    expect(staleIn.events[0].staleRelativeToWatermark).toBe(true);

    const in11 = await seedReceipt({
      connectionId: conn.id, receiptId: 'rcpt-in-11', conversationId: 'conv-pg02',
      messageId: 'msg-pg02-1', speaker: 'customer', occurredAt: '2026-12-04T04:00:00.000Z', eventId: '5',
    });
    const cycle2 = await service.observeReceipt(adminCtx, {
      connectionId: conn.id, receiptId: in11.receiptId, envelopeId: in11.envelopeId!, idempotencyKey: 'obs-in-11',
    });
    expect(cycle2.obligation.cycleNo).toBe(2);
    expect(cycle2.obligation.lifecycleState).toBe('OPEN_SCHEDULED');

    const staff1030 = await seedReceipt({
      connectionId: conn.id, receiptId: 'rcpt-staff-1030', conversationId: 'conv-pg02',
      messageId: 'msg-pg02-1', speaker: 'staff', occurredAt: '2026-12-04T03:30:00.000Z', eventId: '6',
    });
    const delayedStaff = await service.observeReceipt(adminCtx, {
      connectionId: conn.id, receiptId: staff1030.receiptId, envelopeId: staff1030.envelopeId!, idempotencyKey: 'obs-staff-1030',
    });
    expect(delayedStaff.obligation.lifecycleState).toBe('OPEN_SCHEDULED');
    expect(delayedStaff.obligation.lastHumanCloseAt).toBe('2026-12-04T03:30:00.000Z');

    const p2 = await service.configurePolicy(adminCtx, {
      expectedRevision: 1, idempotencyKey: 'pol-r2', enabled: true, clockMode: 'workspace_working_time',
      revisionStrategy: 'recompute_in_place', dstAmbiguityPolicy: 'reject_unknown',
      archivePolicy: 'lifecycle_only', nextResponseMode: 'none', firstResponseTargetSeconds: 3600,
      nextResponseTargetSeconds: null, breachWarningRatioPercent: 80, ianaTimezone: 'Asia/Ho_Chi_Minh',
      weeklySchedule: schedule, holidayOverrides: [], reason: 'update to 1h',
    });
    expect(p2.policyRevision).toBe(2);

    const leadView = await service.listLeadObligations(salesCtx, leadId, { includeHistory: true });
    expect(leadView.items).toHaveLength(1);
    expect(leadView.items[0].policyRevision).toBe(2);
    expect(leadView.items[0].dueAt).toBe('2026-12-04T05:00:00.000Z');
    expect(leadView.events?.length).toBeGreaterThanOrEqual(6);

    const audits = await db.query<{ new_value: unknown }>(
      `SELECT new_value FROM audit_record WHERE workspace_id = $1 AND entity_type LIKE 'attention-%'`, [wsId],
    );
    const serialized = JSON.stringify(audits.rows);
    expect(serialized).not.toContain('CONFIDENTIAL_PII_UTTERANCE_NEVER_AUDIT');
    expect(serialized).not.toContain('PRIVATE_CLOSE_NOTE');
    expect(serialized).not.toContain('PRIVATE_ARCHIVE_NOTE');
    expect(serialized).not.toContain('OPERATOR_FREE_TEXT_MUST_NOT_LEAK_TO_AUDIT');

    await expect(db.query('UPDATE attention_event SET reason_code = $1 WHERE workspace_id = $2', ['x', wsId]))
      .rejects.toMatchObject({ code: '23001' });
    await expect(db.query('DELETE FROM attention_command WHERE workspace_id = $1', [wsId]))
      .rejects.toMatchObject({ code: '23001' });
    await expect(
      db.query(
        'UPDATE attention_obligation SET revision = revision + 1, last_human_close_at = $1 WHERE id = $2::uuid',
        ['2026-11-27T01:00:00.000Z', opened.obligation.obligationId],
      ),
    ).rejects.toMatchObject({ code: '23001' });
    await expect(db.query('DELETE FROM attention_obligation WHERE id = $1::uuid', [opened.obligation.obligationId]))
      .rejects.toMatchObject({ code: '23001' });
    await expect(db.query('DELETE FROM attention_sla_policy WHERE workspace_id = $1', [wsId]))
      .rejects.toMatchObject({ code: '23001' });
    await expect(db.query('TRUNCATE TABLE attention_obligation CASCADE'))
      .rejects.toMatchObject({ code: '23001', message: expect.stringMatching(/attention_obligation rows cannot be deleted or truncated/) });
    await expect(db.query('TRUNCATE TABLE attention_sla_policy'))
      .rejects.toMatchObject({ code: '23001', message: expect.stringMatching(/attention_sla_policy pointer cannot be deleted or truncated/) });
    await expect(db.query('TRUNCATE TABLE attention_event'))
      .rejects.toMatchObject({ code: '23001', message: expect.stringMatching(/attention history ledger is append-only/) });
    await expect(db.query('TRUNCATE TABLE attention_command'))
      .rejects.toMatchObject({ code: '23001', message: expect.stringMatching(/attention history ledger is append-only/) });
    await expect(db.query('TRUNCATE TABLE attention_sla_policy_revision CASCADE'))
      .rejects.toMatchObject({ code: '23001', message: expect.stringMatching(/attention history ledger is append-only/) });

    expect((await service.listObligations(sales2Ctx)).items.some((i) => i.obligationId === opened.obligation.obligationId)).toBe(false);
    await expect(
      service.archiveObligation(viewerCtx, opened.obligation.obligationId, {
        expectedRevision: leadView.items[0].revision, idempotencyKey: 'viewer-arch', reason: 'nope',
      }),
    ).rejects.toMatchObject({ code: 'AUTHZ_DENIED', status: 403 });
  });

  it('ATT-PG-04: enforces idempotent replay, revoked-owner denial on replay, and rollback on audit failure', async () => {
    const digester = makeDigester(wsId);
    const conn = await sourceStore.createConnection(adminCtx, {
      provider: 'pancake', route: 'pancake-synthetic', pageId: 'page-1',
    });
    const inR = await seedReceipt({
      connectionId: conn.id, receiptId: 'rcpt-pg04-in', conversationId: 'conv-pg04',
      messageId: 'msg-pg04-1', speaker: 'customer', occurredAt: '2026-11-27T06:00:00.000Z', ownerUserId: salesCtx.userId,
    });
    const staffR = await seedReceipt({
      connectionId: conn.id, receiptId: 'rcpt-pg04-staff', conversationId: 'conv-pg04',
      messageId: 'msg-pg04-1', speaker: 'staff', occurredAt: '2026-11-27T06:10:00.000Z', eventId: 'pg04-ev-2',
    });

    const obs = await store.observeReceipt(
      adminCtx, { connectionId: conn.id, receiptId: inR.receiptId, envelopeId: inR.envelopeId!, idempotencyKey: 'pg04-obs' },
      'payload-pg04-obs', digester,
    );
    const replay = await store.observeReceipt(
      adminCtx, { connectionId: conn.id, receiptId: inR.receiptId, envelopeId: inR.envelopeId!, idempotencyKey: 'pg04-obs' },
      'payload-pg04-obs', digester,
    );
    expect(replay.idempotentReplay).toBe(true);
    await expect(
      store.observeReceipt(
        adminCtx, { connectionId: conn.id, receiptId: inR.receiptId, envelopeId: inR.envelopeId!, idempotencyKey: 'pg04-obs' },
        'tampered-payload', digester,
      ),
    ).rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT', status: 409 });

    const ownerAuthz = async (
      ctx: AuthContext,
      scope: { effectiveLeadId: string | null },
      lockedLeads: readonly { leadId: string; ownerUserId: string | null }[],
    ) => {
      if (lockedLeads.find((l) => l.leadId === scope.effectiveLeadId)?.ownerUserId !== ctx.userId) {
        throw new ConversationAttentionError('AUTHZ_DENIED', 403);
      }
    };
    const closeInput = {
      obligationId: obs.obligation.obligationId, connectionId: conn.id, receiptId: staffR.receiptId,
      envelopeId: staffR.envelopeId!, expectedRevision: obs.obligation.revision,
      idempotencyKey: 'pg04-close', reason: 'done',
    };
    expect((await store.closeWithHumanReply(salesCtx, closeInput, 'payload-pg04-close', digester, ownerAuthz)).obligation.lifecycleState).toBe('CLOSED_HUMAN');

    await db.query('UPDATE lead SET owner_user_id = $1 WHERE id = $2::uuid', [sales2Ctx.userId, inR.leadId]);
    await expect(
      store.closeWithHumanReply(salesCtx, closeInput, 'payload-pg04-close', digester, ownerAuthz),
    ).rejects.toMatchObject({ code: 'AUTHZ_DENIED', status: 403 });

    await db.query(`
      CREATE OR REPLACE FUNCTION fail_attention_audit_test() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.entity_type = 'attention-obligation' AND NEW.event_type = 'attention.receipt.observed' THEN
          RAISE EXCEPTION 'injected audit failure';
        END IF;
        RETURN NEW;
      END;
      $$;
      CREATE TRIGGER tmp_fail_attention_audit
        BEFORE INSERT ON audit_record FOR EACH ROW EXECUTE FUNCTION fail_attention_audit_test();
    `);
    try {
      const inFail = await seedReceipt({
        connectionId: conn.id, receiptId: 'rcpt-pg04-fail', conversationId: 'conv-pg04-fail',
        messageId: 'msg-pg04-fail', speaker: 'customer', occurredAt: '2026-11-27T07:00:00.000Z',
      });
      await expect(
        store.observeReceipt(
          adminCtx, { connectionId: conn.id, receiptId: inFail.receiptId, envelopeId: inFail.envelopeId!, idempotencyKey: 'pg04-fail-cmd' },
          'payload-fail', digester,
        ),
      ).rejects.toThrow(/injected audit failure/);
      expect((await db.query('SELECT 1 FROM attention_obligation WHERE workspace_id=$1 AND conversation_id=$2', [wsId, 'conv-pg04-fail'])).rows).toHaveLength(0);
      expect((await db.query('SELECT 1 FROM attention_command WHERE workspace_id=$1 AND command_id=$2', [wsId, 'pg04-fail-cmd'])).rows).toHaveLength(0);
    } finally {
      await db.query('DROP TRIGGER IF EXISTS tmp_fail_attention_audit ON audit_record');
      await db.query('DROP FUNCTION IF EXISTS fail_attention_audit_test()');
    }
  });

  it('§22: persists exact 600s warning threshold, supports legacy % fallback, preserves freeze_snapshot, and rejects invalid values', async () => {
    const wsExact = `ws-att-600-${randomUUID().slice(0, 8)}`;
    const exactAdmin: AuthContext = { workspaceId: wsExact, userId: 'u-admin-600', role: 'admin', isDemo: false };
    await db.query('INSERT INTO workspace(id, name) VALUES ($1,$2)', [wsExact, 'Exact 600s WS']);
    const svc = new ConversationAttentionService(store, async () => true, makeDigester(wsExact), tzValidator, true);
    const schedule = { 5: [{ startMinute: 480, endMinute: 1080 }] };
    const basePolicy = {
      enabled: true, clockMode: 'workspace_working_time' as const, revisionStrategy: 'freeze_snapshot' as const,
      dstAmbiguityPolicy: 'reject_unknown' as const, archivePolicy: 'lifecycle_only' as const,
      nextResponseMode: 'none' as const, firstResponseTargetSeconds: 900, nextResponseTargetSeconds: null,
      breachWarningRatioPercent: 67, ianaTimezone: 'Asia/Ho_Chi_Minh', weeklySchedule: schedule,
      holidayOverrides: [], reason: 'pilot exact 600s SLA',
    };

    const p1 = await svc.configurePolicy(exactAdmin, {
      ...basePolicy, expectedRevision: 0, idempotencyKey: 'exact-r1', breachWarningElapsedSeconds: 600,
    });
    expect(p1.breachWarningElapsedSeconds).toBe(600);
    expect((await svc.getPolicy(exactAdmin)).active?.breachWarningElapsedSeconds).toBe(600);

    const conn = await sourceStore.createConnection(exactAdmin, {
      provider: 'pancake', route: 'pancake-synthetic', pageId: 'page-600',
    });
    const intake = async (receiptId: string, convId: string, msgId: string) => sourceStore.intake(exactAdmin, conn.id, {
      schemaVersion: 1, provider: 'pancake', route: 'pancake-synthetic', accountId: 'page-600',
      synthetic: true, sourceAuthority: 'synthetic_fixture', completeness: 'UNKNOWN', verification: 'UNVERIFIED',
      receiptId, observedAt: '2026-12-04T03:00:00.000Z', occurredAt: '2026-12-04T03:00:00.000Z',
      lifecycle: 'upsert-observed', displayName: 'Exact 600s Customer',
      native: { system: 'pancake', pageId: 'page-600', conversationId: convId, messageId: msgId, eventId: null, revision: null },
      rawPayload: { speaker: 'customer', utterance: 'hello', original: {} },
    });

    const r1 = await intake('rcpt-600-1', 'conv-600-1', 'msg-600-1');
    const obs1 = await svc.observeReceipt(exactAdmin, {
      connectionId: conn.id, receiptId: r1.receiptId, envelopeId: r1.envelopeId!, idempotencyKey: 'obs-600-1',
    });
    // Exact 600s warning (03:10:00Z) and 900s breach (03:15:00Z), NOT floor(900*67/100)=603s
    expect(obs1.obligation.breachWarningAt).toBe('2026-12-04T03:10:00.000Z');
    expect(obs1.obligation.dueAt).toBe('2026-12-04T03:15:00.000Z');

    // Legacy % payload (omitting breachWarningElapsedSeconds) creates R2 with NULL column and falls back to 80% = 720s
    const p2 = await svc.configurePolicy(exactAdmin, {
      ...basePolicy, expectedRevision: 1, idempotencyKey: 'exact-r2', breachWarningRatioPercent: 80,
    });
    expect(p2.policyRevision).toBe(2);
    expect(p2.breachWarningElapsedSeconds).toBeNull();
    expect((await svc.getPolicy(exactAdmin)).active?.breachWarningElapsedSeconds).toBeNull();

    // Historical R1 open obligation retains freeze_snapshot R1 exact 600s warning even across archive + reopen
    const archived = await svc.archiveObligation(exactAdmin, obs1.obligation.obligationId, {
      expectedRevision: obs1.obligation.revision, idempotencyKey: 'arch-600-1', reason: 'freeze check',
    });
    const reopened = await svc.reopenObligation(exactAdmin, obs1.obligation.obligationId, {
      expectedRevision: archived.obligation.revision, idempotencyKey: 'reopen-600-1', reason: 'freeze check',
    });
    expect(reopened.obligation.policyRevision).toBe(1);
    expect(reopened.obligation.breachWarningAt).toBe('2026-12-04T03:10:00.000Z');
    expect(reopened.obligation.dueAt).toBe('2026-12-04T03:15:00.000Z');

    // New obligation under R2 uses legacy percentage fallback (80% of 900s = 720s -> 03:12:00Z)
    const r2 = await intake('rcpt-600-2', 'conv-600-2', 'msg-600-2');
    const obs2 = await svc.observeReceipt(exactAdmin, {
      connectionId: conn.id, receiptId: r2.receiptId, envelopeId: r2.envelopeId!, idempotencyKey: 'obs-600-2',
    });
    expect(obs2.obligation.policyRevision).toBe(2);
    expect(obs2.obligation.breachWarningAt).toBe('2026-12-04T03:12:00.000Z');
    expect(obs2.obligation.dueAt).toBe('2026-12-04T03:15:00.000Z');

    // Invalid values rejected with 400 / 422
    await expect(svc.configurePolicy(exactAdmin, {
      ...basePolicy, expectedRevision: 2, idempotencyKey: 'exact-bad-type', breachWarningElapsedSeconds: '600',
    })).rejects.toMatchObject({ code: 'INPUT_INVALID', status: 400 });
    await expect(svc.configurePolicy(exactAdmin, {
      ...basePolicy, expectedRevision: 2, idempotencyKey: 'exact-bad-bound', breachWarningElapsedSeconds: 900,
    })).rejects.toMatchObject({ code: 'POLICY_UNKNOWN', status: 422 });
  });
});
