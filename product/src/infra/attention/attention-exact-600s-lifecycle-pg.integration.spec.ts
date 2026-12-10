import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import type { LeadId } from '../../domain/lead/lead';
import type { AuthContext } from '../../ports/auth';
import { createHmacContentDigester, InMemoryWorkspaceKeyring } from '../../ports/content-digester';
import {
  PILOT_ATTENTION_STARTER_POLICY,
  buildPilotDistributionFeatureConfig,
  buildPilotDistributionPolicy,
} from '../../domain/distribution/pilot-starter-policies';
import { ConversationAttentionService } from '../../application/attention/conversation-attention.service';
import { PersistentDistributionProposalService } from '../../application/distribution/persistent-distribution.service';
import { PgDistributionStore } from '../distribution/pg-distribution.store';
import { PgMembershipStore } from '../membership/pg-membership.store';
import { Migrator, loadMigrations } from '../postgres/migrator';
import { PostgresService } from '../postgres/postgres.service';
import { PgSourceIntegrationStore } from '../source-integration/pg-source-integration.store';
import { PgAttentionStore } from './pg-attention.store';
import { PgTimezoneValidator } from './pg-timezone-validator';

const databaseUrl = process.env.TEST_DATABASE_URL;
const integration = databaseUrl ? describe : describe.skip;
const dbName = `att_600s_${randomUUID().replace(/-/g, '')}`;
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
  kr.rotate(wsId, 'att-600-k1', Buffer.alloc(32, 7));
  return createHmacContentDigester(kr);
};

integration('CONTROLLED-PILOT-03 §6 — Exact 600s Attention & Distribution PG16 Lifecycle', () => {
  let admin: Client;
  let db: PostgresService;
  let created = false;
  let nowIso = '2026-12-05T03:00:00.000Z';
  let store: PgAttentionStore;
  let tzValidator: PgTimezoneValidator;
  let sourceStore: PgSourceIntegrationStore;
  let distStore: PgDistributionStore;
  let memberships: PgMembershipStore;

  const wsId = `ws-cp03-600s-${randomUUID().slice(0, 8)}`;
  let adminCtx: AuthContext;
  let mgrCtx: AuthContext;
  let sales1Ctx: AuthContext;
  let sales2Ctx: AuthContext;

  beforeAll(async () => {
    admin = new Client({ connectionString: targetUrl('postgres'), ...limits });
    await admin.connect();
    await admin.query(`CREATE DATABASE ${dbName}`);
    created = true;
    db = new PostgresService({ connectionString: targetUrl(dbName), max: 6, ...limits });
    await new Migrator(db, loadMigrations()).up();
    await db.query('INSERT INTO workspace(id, name) VALUES ($1,$2)', [wsId, 'CP03 600s Lifecycle WS']);

    memberships = new PgMembershipStore(db);
    const grant = async (sub: string, role: 'admin' | 'manager' | 'sales') => {
      const m = await memberships.grant({
        workspaceId: wsId,
        issuer: 'https://cp03.local',
        subject: sub,
        baseRole: role,
      });
      return { workspaceId: wsId, userId: m.userId, role, isDemo: false } satisfies AuthContext;
    };
    adminCtx = await grant('cp03-admin', 'admin');
    mgrCtx = await grant('cp03-mgr', 'manager');
    sales1Ctx = await grant('cp03-sales-1', 'sales');
    sales2Ctx = await grant('cp03-sales-2', 'sales');

    store = new PgAttentionStore(db, () => new Date(nowIso));
    tzValidator = new PgTimezoneValidator(db);
    sourceStore = new PgSourceIntegrationStore(db);
    distStore = new PgDistributionStore(db);
  }, 45_000);

  afterAll(async () => {
    const res = await Promise.allSettled([
      db?.onModuleDestroy(),
      created ? admin.query(`DROP DATABASE ${dbName} WITH (FORCE)`) : Promise.resolve(),
    ]);
    if (admin) res.push(...(await Promise.allSettled([admin.end()])));
    const errs = res.flatMap((r) => (r.status === 'rejected' ? [r.reason] : []));
    if (errs.length) throw new AggregateError(errs, 'Attention 600s lifecycle PG cleanup failed');
  }, 30_000);

  async function seedReceipt(p: {
    connectionId: string;
    receiptId: string;
    conversationId: string;
    messageId: string;
    speaker: 'customer' | 'staff' | 'bot';
    occurredAt: string;
    eventId?: string | null;
    ownerUserId?: string | null;
  }) {
    const r = await sourceStore.intake(adminCtx, p.connectionId, {
      schemaVersion: 1,
      provider: 'pancake',
      route: 'pancake-synthetic',
      accountId: 'page-cp03',
      synthetic: true,
      sourceAuthority: 'synthetic_fixture',
      completeness: 'UNKNOWN',
      verification: 'UNVERIFIED',
      receiptId: p.receiptId,
      observedAt: p.occurredAt,
      occurredAt: p.occurredAt,
      lifecycle: 'upsert-observed',
      displayName: 'CP03 Pilot Customer',
      native: {
        system: 'pancake',
        pageId: 'page-cp03',
        conversationId: p.conversationId,
        messageId: p.messageId,
        eventId: p.eventId ?? null,
        revision: null,
      },
      rawPayload: {
        speaker: p.speaker === 'bot' ? 'unknown' : p.speaker,
        utterance: 'Hỏi tư vấn lịch khai giảng',
        original: p.speaker === 'bot' ? { isBot: true, actorClass: 'bot' } : {},
      },
    });
    if (p.ownerUserId && r.leadId) {
      await db.query('UPDATE lead SET owner_user_id = $1 WHERE id = $2::uuid', [p.ownerUserId, r.leadId]);
    }
    return r;
  }

  it('verifies exact 600s warning, 900s breach, out-of-hours pause after 18:00 & Sunday (Asia/Ho_Chi_Minh), freeze_snapshot across revision, Distribution proposal, and verified human closure', async () => {
    const digester = makeDigester(wsId);
    const attention = new ConversationAttentionService(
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

    // 1. Configure Pilot Starter Attention policy: Mon–Sat 08:30–18:00 Asia/Ho_Chi_Minh, Sunday closed,
    // exact 600s warning, 900s breach, freeze_snapshot revision strategy.
    const monToSat = Object.fromEntries(
      PILOT_ATTENTION_STARTER_POLICY.workingDaysIso.map((d) => [
        d,
        [{ startMinute: 510, endMinute: 1_080 }],
      ]),
    );
    const policyR1 = await attention.configurePolicy(adminCtx, {
      expectedRevision: 0,
      idempotencyKey: 'cp03-att-r1',
      enabled: true,
      clockMode: 'workspace_working_time',
      revisionStrategy: 'freeze_snapshot',
      dstAmbiguityPolicy: 'reject_unknown',
      archivePolicy: 'lifecycle_only',
      nextResponseMode: 'none',
      firstResponseTargetSeconds: 900,
      nextResponseTargetSeconds: null,
      breachWarningElapsedSeconds: 600,
      breachWarningRatioPercent: 67,
      ianaTimezone: 'Asia/Ho_Chi_Minh',
      weeklySchedule: monToSat,
      holidayOverrides: [],
      reason: 'CP03 exact 600s warning / 900s breach pilot SLA',
    });
    expect(policyR1.policyRevision).toBe(1);
    expect(policyR1.breachWarningElapsedSeconds).toBe(600);

    const conn = await sourceStore.createConnection(adminCtx, {
      provider: 'pancake',
      route: 'pancake-synthetic',
      pageId: 'page-cp03',
    });

    // 2. Working-hours inbound (Sat 2026-12-05 10:00:00 ICT = 03:00:00Z) -> exact +600s warning & +900s breach
    nowIso = '2026-12-05T03:00:00.000Z';
    const rWork = await seedReceipt({
      connectionId: conn.id,
      receiptId: 'rcpt-work-in-1',
      conversationId: 'conv-work-1',
      messageId: 'msg-work-1',
      speaker: 'customer',
      occurredAt: '2026-12-05T03:00:00.000Z',
      eventId: 'w-1',
    });
    const workLeadId = rWork.leadId! as LeadId;

    // 3. Distribution starter policy -> propose to sales-1 (explicit acceptance boundary: lead owner stays NULL until accepted)
    const distService = new PersistentDistributionProposalService({
      config: buildPilotDistributionFeatureConfig({ enabled: true }),
      membershipReader: memberships,
      store: distStore,
      contentDigester: digester,
    });
    const distPolicy = buildPilotDistributionPolicy({
      workspaceId: wsId,
      candidates: [{ userId: sales1Ctx.userId }, { userId: sales2Ctx.userId }],
    });
    const recordedDist = await distService.recordPolicyRevision({
      workspaceId: wsId,
      actorUserId: mgrCtx.userId,
      policy: distPolicy,
    });
    expect(recordedDist.kind).toBe('recorded');

    const proposed = await distService.propose({
      workspaceId: wsId,
      idempotencyKey: 'cp03-dist-prop-1',
      actorUserId: mgrCtx.userId,
      lead: { leadId: workLeadId, workspaceId: wsId, status: 'New' },
      evaluatedAt: new Date(nowIso),
    });
    expect(proposed.kind).toBe('proposed');
    if (proposed.kind !== 'proposed') throw new Error('expected proposed');
    expect([sales1Ctx.userId, sales2Ctx.userId]).toContain(proposed.proposal.proposedRecipientUserId);
    const assignedSalesCtx =
      proposed.proposal.proposedRecipientUserId === sales1Ctx.userId ? sales1Ctx : sales2Ctx;

    // Proposal alone never mutates Lead ownership (DIST-POL-04 / I-03)
    const beforeAcceptOwner = await db.query<{ owner_user_id: string | null }>(
      'SELECT owner_user_id FROM lead WHERE id = $1::uuid',
      [workLeadId],
    );
    expect(beforeAcceptOwner.rows[0].owner_user_id).toBeNull();
    // Simulate explicit recipient acceptance assigning the proposed Sales user as Lead owner
    await db.query('UPDATE lead SET owner_user_id = $1 WHERE id = $2::uuid', [
      assignedSalesCtx.userId,
      workLeadId,
    ]);

    const obsWork = await attention.observeReceipt(adminCtx, {
      connectionId: conn.id,
      receiptId: rWork.receiptId,
      envelopeId: rWork.envelopeId!,
      idempotencyKey: 'obs-work-1',
    });
    expect(obsWork.obligation.breachWarningAt).toBe('2026-12-05T03:10:00.000Z'); // exact +600s
    expect(obsWork.obligation.dueAt).toBe('2026-12-05T03:15:00.000Z'); // exact +900s

    const checkAt = async (leadId: string, isoTime: string) => {
      nowIso = isoTime;
      const view = await attention.listLeadObligations(adminCtx, leadId, { asOfIso: isoTime });
      const item = view.items[0];
      const warningActive =
        item.effectiveLifecycleState === 'OPEN_SCHEDULED'
        && item.breachWarningAt !== null
        && Date.parse(isoTime) >= Date.parse(item.breachWarningAt);
      return { effective: item.effectiveLifecycleState, warningActive };
    };
    expect(await checkAt(workLeadId, '2026-12-05T03:09:59.000Z')).toEqual({ effective: 'OPEN_SCHEDULED', warningActive: false });
    expect(await checkAt(workLeadId, '2026-12-05T03:10:00.000Z')).toEqual({ effective: 'OPEN_SCHEDULED', warningActive: true });
    expect(await checkAt(workLeadId, '2026-12-05T03:14:59.000Z')).toEqual({ effective: 'OPEN_SCHEDULED', warningActive: true });
    expect(await checkAt(workLeadId, '2026-12-05T03:15:00.000Z')).toEqual({ effective: 'BREACHING', warningActive: false });

    // Bot reply does NOT close the obligation
    const botReply = await seedReceipt({
      connectionId: conn.id,
      receiptId: 'rcpt-work-bot',
      conversationId: 'conv-work-1',
      messageId: 'msg-work-1',
      speaker: 'bot',
      occurredAt: '2026-12-05T03:16:00.000Z',
      eventId: 'w-2',
    });
    const afterBot = await attention.observeReceipt(adminCtx, {
      connectionId: conn.id,
      receiptId: botReply.receiptId,
      envelopeId: botReply.envelopeId!,
      idempotencyKey: 'obs-work-bot',
    });
    expect(afterBot.obligation.lifecycleState).toBe('OPEN_SCHEDULED');
    expect(afterBot.obligation.lastHumanCloseAt).toBeNull();

    // Verified human staff reply closes cleanly -> CLOSED_HUMAN without mutating Lead commercial status (CE-1)
    const humanReply = await seedReceipt({
      connectionId: conn.id,
      receiptId: 'rcpt-work-staff',
      conversationId: 'conv-work-1',
      messageId: 'msg-work-1',
      speaker: 'staff',
      occurredAt: '2026-12-05T03:17:00.000Z',
      eventId: 'w-3',
    });
    const closed = await attention.closeWithHumanReply(assignedSalesCtx, obsWork.obligation.obligationId, {
      connectionId: conn.id,
      receiptId: humanReply.receiptId,
      envelopeId: humanReply.envelopeId!,
      expectedRevision: afterBot.obligation.revision,
      idempotencyKey: 'close-work-human',
      reason: 'Sales responded directly on Pancake',
    });
    expect(closed.obligation.lifecycleState).toBe('CLOSED_HUMAN');
    expect(closed.obligation.lastHumanCloseAt).toBe('2026-12-05T03:17:00.000Z');
    expect(await checkAt(workLeadId, '2026-12-05T03:20:00.000Z')).toEqual({ effective: 'CLOSED_HUMAN', warningActive: false });
    const leadRow = await db.query<{ status: string }>('SELECT status FROM lead WHERE id = $1::uuid', [workLeadId]);
    expect(leadRow.rows[0].status).toBe('New');

    // 4. Out-of-hours pause after 18:00 Saturday AND across Sunday (Asia/Ho_Chi_Minh):
    // Inbound at Sat 2026-12-05 17:55:00 ICT (10:55:00Z -> 300s before 18:00 close).
    // Sunday 2026-12-06 is closed; Monday 2026-12-07 resumes at 08:30:00 ICT (01:30:00Z).
    // Remaining warning = 300s -> Mon 08:35:00 ICT (01:35:00Z); remaining breach = 600s -> Mon 08:40:00 ICT (01:40:00Z).
    nowIso = '2026-12-05T10:55:00.000Z';
    const rPause = await seedReceipt({
      connectionId: conn.id,
      receiptId: 'rcpt-pause-in',
      conversationId: 'conv-pause-1',
      messageId: 'msg-pause-1',
      speaker: 'customer',
      occurredAt: '2026-12-05T10:55:00.000Z',
      eventId: 'p-1',
      ownerUserId: sales1Ctx.userId,
    });
    const pauseLeadId = rPause.leadId!;
    const obsPause = await attention.observeReceipt(adminCtx, {
      connectionId: conn.id,
      receiptId: rPause.receiptId,
      envelopeId: rPause.envelopeId!,
      idempotencyKey: 'obs-pause-1',
    });
    expect(obsPause.obligation.breachWarningAt).toBe('2026-12-07T01:35:00.000Z');
    expect(obsPause.obligation.dueAt).toBe('2026-12-07T01:40:00.000Z');

    // Clock paused Saturday evening (18:30 ICT), Sunday noon (12:00 ICT), Monday 08:34:59 ICT
    expect(await checkAt(pauseLeadId, '2026-12-05T11:30:00.000Z')).toEqual({ effective: 'OPEN_SCHEDULED', warningActive: false });
    expect(await checkAt(pauseLeadId, '2026-12-06T05:00:00.000Z')).toEqual({ effective: 'OPEN_SCHEDULED', warningActive: false });
    expect(await checkAt(pauseLeadId, '2026-12-07T01:34:59.000Z')).toEqual({ effective: 'OPEN_SCHEDULED', warningActive: false });
    expect(await checkAt(pauseLeadId, '2026-12-07T01:35:00.000Z')).toEqual({ effective: 'OPEN_SCHEDULED', warningActive: true });
    expect(await checkAt(pauseLeadId, '2026-12-07T01:40:00.000Z')).toEqual({ effective: 'BREACHING', warningActive: false });

    // 5. Policy revision R2 (1800s target / 1200s warning) preserves freeze_snapshot on R1 open obligation
    nowIso = '2026-12-07T01:32:00.000Z';
    const policyR2 = await attention.configurePolicy(adminCtx, {
      expectedRevision: 1,
      idempotencyKey: 'cp03-att-r2',
      enabled: true,
      clockMode: 'workspace_working_time',
      revisionStrategy: 'freeze_snapshot',
      dstAmbiguityPolicy: 'reject_unknown',
      archivePolicy: 'lifecycle_only',
      nextResponseMode: 'none',
      firstResponseTargetSeconds: 1800,
      nextResponseTargetSeconds: null,
      breachWarningElapsedSeconds: 1200,
      breachWarningRatioPercent: 67,
      ianaTimezone: 'Asia/Ho_Chi_Minh',
      weeklySchedule: monToSat,
      holidayOverrides: [],
      reason: 'Revise to 30m SLA / 20m warning',
    });
    expect(policyR2.policyRevision).toBe(2);

    // Existing R1 obligation keeps R1 freeze_snapshot even across archive + reopen
    const archived = await attention.archiveObligation(sales1Ctx, obsPause.obligation.obligationId, {
      expectedRevision: obsPause.obligation.revision,
      idempotencyKey: 'cp03-arch-r1',
      reason: 'freeze verification',
    });
    const reopened = await attention.reopenObligation(sales1Ctx, obsPause.obligation.obligationId, {
      expectedRevision: archived.obligation.revision,
      idempotencyKey: 'cp03-reopen-r1',
      reason: 'freeze verification',
    });
    expect(reopened.obligation.policyRevision).toBe(1);
    expect(reopened.obligation.breachWarningAt).toBe('2026-12-07T01:35:00.000Z');
    expect(reopened.obligation.dueAt).toBe('2026-12-07T01:40:00.000Z');

    // New obligation under R2 gets R2's 1200s warning / 1800s breach
    nowIso = '2026-12-07T02:00:00.000Z'; // Mon 09:00:00 ICT
    const rNewR2 = await seedReceipt({
      connectionId: conn.id,
      receiptId: 'rcpt-r2-in',
      conversationId: 'conv-r2-1',
      messageId: 'msg-r2-1',
      speaker: 'customer',
      occurredAt: '2026-12-07T02:00:00.000Z',
      eventId: 'r2-1',
      ownerUserId: sales1Ctx.userId,
    });
    const obsR2 = await attention.observeReceipt(adminCtx, {
      connectionId: conn.id,
      receiptId: rNewR2.receiptId,
      envelopeId: rNewR2.envelopeId!,
      idempotencyKey: 'obs-r2-1',
    });
    expect(obsR2.obligation.policyRevision).toBe(2);
    expect(obsR2.obligation.breachWarningAt).toBe('2026-12-07T02:20:00.000Z'); // exact +1200s
    expect(obsR2.obligation.dueAt).toBe('2026-12-07T02:30:00.000Z'); // exact +1800s
  }, 45_000);
});
