import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AuthContext } from '../../ports/auth';
import type { SourceLinkAuthorization } from '../../ports/source-episode-link';
import type { SourceReceipt } from '../../ports/source-observation';
import { configuredContentDigester } from '../../infra/crypto/configured-content-digester';
import { installContentDigester } from '../../ports/content-digester-runtime';
import { SourceContinuityService } from '../../application/source-continuity/source-continuity.service';
import type { PostgresService } from '../postgres/postgres.service';
import { PgSourceEpisodeLinkStore } from '../source-continuity/pg-source-episode-link.store';
import { PgSourceIntegrationStore } from '../source-integration/pg-source-integration.store';
import { createAttentionSourceLinkReconciler } from './attention-source-link-reconciler';
import {
  createAttentionWiringHarness,
  makeWireObservation,
  type AttentionWiringHarness,
} from './attention-receipt-intake-wiring.test-helpers';

const databaseUrl = process.env.TEST_DATABASE_URL;
const suite = databaseUrl ? describe : describe.skip;

suite('SourceContinuity -> Attention Reconciliation PG16 Integration', () => {
  let h: AttentionWiringHarness;
  let sourceStore: PgSourceIntegrationStore;
  let linkStore: PgSourceEpisodeLinkStore;
  let continuity: SourceContinuityService;
  let connId: string;

  const ownerAuth: SourceLinkAuthorization = async (ctx, leadId, locked) => {
    const row = locked
      ? { workspace_id: locked.workspaceId, owner_user_id: locked.ownerUserId }
      : (
          await h.db.query<{ workspace_id: string; owner_user_id: string | null }>(
            'SELECT workspace_id, owner_user_id FROM lead WHERE workspace_id = $1 AND id = $2::uuid',
            [ctx.workspaceId, leadId],
          )
        ).rows[0];
    if (!row || row.workspace_id !== ctx.workspaceId || row.owner_user_id !== ctx.userId) {
      throw new Error('NOT_OWNER');
    }
  };

  function makeLinkInput(
    receipt: SourceReceipt,
    overrides: Partial<{
      expectedVersion: number;
      idempotencyKey: string;
      action: 'link' | 'unlink' | 'reject';
      reason: string;
    }> = {},
  ) {
    return {
      connectionId: connId,
      receiptId: receipt.receiptId,
      evidenceEnvelopeId: receipt.envelopeId!,
      expectedVersion: overrides.expectedVersion ?? 0,
      idempotencyKey: overrides.idempotencyKey ?? randomUUID(),
      action: overrides.action ?? 'link',
      reason: overrides.reason ?? 'CONFIDENTIAL_RECON_REASON_NEVER_AUDIT',
    };
  }

  beforeAll(async () => {
    installContentDigester(configuredContentDigester({ NODE_ENV: 'test' }));
    h = await createAttentionWiringHarness(databaseUrl!);
    const intakeObserver = h.makeEnabledObserver();
    sourceStore = new PgSourceIntegrationStore(h.db, intakeObserver);
    const reconciler = createAttentionSourceLinkReconciler({ enabled: true });
    linkStore = new PgSourceEpisodeLinkStore(h.db, reconciler);
    continuity = new SourceContinuityService(linkStore, ownerAuth, ownerAuth, h.digester, true);

    const conn = await sourceStore.createConnection(h.adminCtx, {
      provider: 'pancake',
      route: 'pancake-synthetic',
      pageId: 'page-rec',
    });
    connId = conn.id;
  }, 30_000);

  afterAll(async () => {
    await h?.teardown();
  }, 30_000);

  it('R-01: flag OFF leaves zero Attention queries/events; link without existing obligation is a clean no-op', async () => {
    const plainSource = new PgSourceIntegrationStore(h.db);
    const rA = await plainSource.intake(
      h.adminCtx,
      connId,
      makeWireObservation({ pageId: 'page-rec', conversationId: 'conv-r01' }),
      { claimResponsibility: true },
    );
    const rB = await plainSource.intake(
      h.adminCtx,
      connId,
      makeWireObservation({ pageId: 'page-rec', conversationId: 'conv-r01' }),
      { claimResponsibility: true },
    );

    // Flag-OFF store
    const offContinuity = new SourceContinuityService(
      new PgSourceEpisodeLinkStore(h.db, createAttentionSourceLinkReconciler({ enabled: false })),
      ownerAuth,
      ownerAuth,
      h.digester,
      true,
    );
    const link1 = await offContinuity.command(h.adminCtx, rA.leadId!, makeLinkInput(rB));
    expect(link1.version).toBe(1);

    // Flag-ON reconciler on a receipt with zero existing Attention obligations
    const link2 = await continuity.command(
      h.adminCtx,
      rA.leadId!,
      makeLinkInput(rB, { action: 'unlink', expectedVersion: 1 }),
    );
    expect(link2.version).toBe(2);

    const obCount = await h.db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM attention_obligation
        WHERE workspace_id = $1 AND conversation_id = 'conv-r01'`,
      [h.wsId],
    );
    expect(obCount.rows[0].n).toBe(0);
    const evCount = await h.db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM attention_event
        WHERE workspace_id = $1 AND receipt_id = $2`,
      [h.wsId, rB.receiptId],
    );
    expect(evCount.rows[0].n).toBe(0);
  });

  it('R-02: active obligation link -> unlink -> reject appends AssociationScopeReconciled, flags RECONCILIATION_REQUIRED, preserves immutable scope/watermark/evidence', async () => {
    await h.attentionStore.configurePolicy(h.adminCtx, {
      expectedRevision: 0,
      idempotencyKey: 'reconciliation-policy-r1',
      enabled: true,
      clockMode: 'elapsed',
      revisionStrategy: 'recompute_in_place',
      dstAmbiguityPolicy: 'reject_unknown',
      archivePolicy: 'lifecycle_only',
      nextResponseMode: 'none',
      firstResponseTargetSeconds: 1800,
      nextResponseTargetSeconds: null,
      breachWarningRatioPercent: 80,
      ianaTimezone: 'UTC',
      weeklySchedule: {},
      holidayOverrides: [],
      reason: 'synthetic reconciliation policy',
    }, JSON.stringify({ policy: 'reconciliation-r1' }), h.digester);

    const target = await sourceStore.intake(
      h.adminCtx,
      connId,
      makeWireObservation({ pageId: 'page-rec', conversationId: 'conv-r02', occurredAt: '2026-11-28T10:00:00.000Z' }),
      { claimResponsibility: true },
    );
    const origin = await sourceStore.intake(
      h.adminCtx,
      connId,
      makeWireObservation({ pageId: 'page-rec', conversationId: 'conv-r02', occurredAt: '2026-11-28T10:05:00.000Z' }),
      { claimResponsibility: true },
    );

    const beforeObs = await h.db.query<{
      id: string;
      effective_lead_id: string | null;
      origin_lead_id: string | null;
      lead_scope_key: string;
      last_human_close_at: string | null;
      deadline_status: string;
      due_at: string | null;
      revision: number;
    }>(
      `SELECT id::text, effective_lead_id::text, origin_lead_id::text, lead_scope_key,
              last_human_close_at, deadline_status, due_at, revision
         FROM attention_obligation
        WHERE workspace_id = $1 AND conversation_id = 'conv-r02'
        ORDER BY id`,
      [h.wsId],
    );
    expect(beforeObs.rows).toHaveLength(2);
    const originObBefore = beforeObs.rows.find((r) => r.effective_lead_id === origin.leadId)!;
    const targetObBefore = beforeObs.rows.find((r) => r.effective_lead_id === target.leadId)!;
    expect(originObBefore.deadline_status).toBe('COMPUTED');
    expect(originObBefore.due_at).not.toBeNull();
    expect(targetObBefore.deadline_status).toBe('COMPUTED');
    expect(targetObBefore.due_at).not.toBeNull();

    // 1. link origin receipt -> target lead
    const linkCmd = makeLinkInput(origin, { action: 'link', expectedVersion: 0 });
    const linkRes = await continuity.command(h.adminCtx, target.leadId!, linkCmd);
    expect(linkRes.version).toBe(1);

    // 2. idempotent replay of the exact same link command must NOT append a duplicate event
    const replayRes = await continuity.command(h.adminCtx, target.leadId!, linkCmd);
    expect(replayRes).toEqual(linkRes);

    // 3. unlink
    const unlinkRes = await continuity.command(
      h.adminCtx,
      target.leadId!,
      makeLinkInput(origin, { action: 'unlink', expectedVersion: 1 }),
    );
    expect(unlinkRes.version).toBe(2);

    // 4. reject
    const rejectRes = await continuity.command(
      h.adminCtx,
      target.leadId!,
      makeLinkInput(origin, { action: 'reject', expectedVersion: 2 }),
    );
    expect(rejectRes.version).toBe(3);

    // Verify immutable scope and watermark on both obligations, plus RECONCILIATION_REQUIRED
    const afterObs = await h.db.query<{
      id: string;
      effective_lead_id: string | null;
      origin_lead_id: string | null;
      lead_scope_key: string;
      last_human_close_at: string | null;
      deadline_status: string;
      due_at: string | null;
      revision: number;
    }>(
      `SELECT id::text, effective_lead_id::text, origin_lead_id::text, lead_scope_key,
              last_human_close_at, deadline_status, due_at, revision
         FROM attention_obligation
        WHERE workspace_id = $1 AND conversation_id = 'conv-r02'
        ORDER BY id`,
      [h.wsId],
    );
    const originObAfter = afterObs.rows.find((r) => r.id === originObBefore.id)!;
    const targetObAfter = afterObs.rows.find((r) => r.id === targetObBefore.id)!;

    expect(originObAfter.effective_lead_id).toBe(originObBefore.effective_lead_id);
    expect(originObAfter.origin_lead_id).toBe(originObBefore.origin_lead_id);
    expect(originObAfter.lead_scope_key).toBe(originObBefore.lead_scope_key);
    expect(originObAfter.last_human_close_at).toBeNull();
    expect(originObAfter.deadline_status).toBe('RECONCILIATION_REQUIRED');
    expect(originObAfter.due_at).toBeNull();

    expect(targetObAfter.effective_lead_id).toBe(targetObBefore.effective_lead_id);
    expect(targetObAfter.last_human_close_at).toBeNull();
    expect(targetObAfter.deadline_status).toBe('RECONCILIATION_REQUIRED');

    // Origin obligation observed `origin` receipt, so it sees the inbound deadline plus all 3
    // reconciliation transitions (v1 link, v2 unlink, v3 reject). DeadlineComputed is expected:
    // intake emits the policy-gated deadline observation even when policy is unconfigured.
    const originEvents = await h.db.query<{
      event_kind: string;
      reason_code: string | null;
      source_sequence: string | null;
      actor_id: string | null;
    }>(
      `SELECT event_kind, reason_code, source_sequence, actor_id
         FROM attention_event
        WHERE workspace_id = $1 AND obligation_id = $2::uuid
        ORDER BY recorded_at ASC, id ASC`,
      [h.wsId, originObBefore.id],
    );
    expect(originEvents.rows.map((r) => r.event_kind).sort()).toEqual([
      'AssociationScopeReconciled',
      'AssociationScopeReconciled',
      'AssociationScopeReconciled',
      'DeadlineComputed',
      'InboundObserved',
    ]);
    // `recorded_at` is transaction time and `id` is UUID, so persistence order is not
    // a causal contract for events emitted in one transaction. Assert each immutable sequence
    // marker instead of relying on UUID ordering.
    expect(originEvents.rows.filter((r) => r.event_kind === 'AssociationScopeReconciled')).toEqual([
      { event_kind: 'AssociationScopeReconciled', reason_code: 'SOURCE_LINK_REASSIGNED', source_sequence: 'source_episode_link:v1', actor_id: h.adminCtx.userId },
      { event_kind: 'AssociationScopeReconciled', reason_code: 'SOURCE_LINK_UNLINKED', source_sequence: 'source_episode_link:v2', actor_id: h.adminCtx.userId },
      { event_kind: 'AssociationScopeReconciled', reason_code: 'SOURCE_LINK_REJECTED', source_sequence: 'source_episode_link:v3', actor_id: h.adminCtx.userId },
    ]);

    // Historical source_receipt and lead.status remain untouched (no CE-1 mutation, no watermark copying)
    const leadRows = await h.db.query<{ status: string }>(
      'SELECT status FROM lead WHERE id = ANY($1::uuid[])',
      [[target.leadId, origin.leadId]],
    );
    expect(leadRows.rows.every((r) => r.status === 'New')).toBe(true);

    // Audit records never leak free-text reason
    const audits = await h.db.query<{ new_value: unknown }>(
      `SELECT new_value FROM audit_record
        WHERE workspace_id = $1 AND event_type = 'attention.association_scope.reconciled'`,
      [h.wsId],
    );
    expect(audits.rows.length).toBeGreaterThan(0);
    expect(JSON.stringify(audits.rows)).not.toContain('CONFIDENTIAL_RECON_REASON_NEVER_AUDIT');
  });

  it('R-03: closed obligation preserves CLOSED_HUMAN state and lastHumanCloseAt watermark without copying to target', async () => {
    const target = await sourceStore.intake(
      h.adminCtx,
      connId,
      makeWireObservation({ pageId: 'page-rec', conversationId: 'conv-r03', occurredAt: '2026-11-28T11:00:00.000Z' }),
      { claimResponsibility: true },
    );
    const origin = await sourceStore.intake(
      h.adminCtx,
      connId,
      makeWireObservation({ pageId: 'page-rec', conversationId: 'conv-r03', occurredAt: '2026-11-28T11:05:00.000Z' }),
      { claimResponsibility: true },
    );
    // Close origin obligation with a verified staff reply on the same origin message/lead
    const staffClose = await sourceStore.intake(
      h.adminCtx,
      connId,
      makeWireObservation({
        pageId: 'page-rec',
        conversationId: 'conv-r03',
        messageId: origin.receiptId, // distinct messageId doesn't match origin; use same native messageId via direct observation
        occurredAt: '2026-11-28T11:10:00.000Z',
        speaker: 'staff',
      }),
      { claimResponsibility: true },
    );
    // Link staff reply to origin lead? Instead, close origin obligation directly via observeReceipt on a staff receipt linked to origin
    await continuity.command(h.adminCtx, origin.leadId!, makeLinkInput(staffClose));
    await h.attentionStore.observeReceipt(
      h.adminCtx,
      {
        connectionId: connId,
        receiptId: staffClose.receiptId,
        envelopeId: staffClose.envelopeId!,
        idempotencyKey: `close-r03-${randomUUID()}`,
      },
      JSON.stringify(['attention-observe', connId, staffClose.receiptId, staffClose.envelopeId]),
      h.digester,
    );

    const originClosed = (
      await h.db.query<{ id: string; lifecycle_state: string; last_human_close_at: Date | null }>(
        `SELECT id::text, lifecycle_state, last_human_close_at
           FROM attention_obligation
          WHERE workspace_id = $1 AND effective_lead_id = $2::uuid`,
        [h.wsId, origin.leadId],
      )
    ).rows[0];
    expect(originClosed.lifecycle_state).toBe('CLOSED_HUMAN');
    expect(originClosed.last_human_close_at).not.toBeNull();

    // Now link origin receipt to target lead
    await continuity.command(h.adminCtx, target.leadId!, makeLinkInput(origin));

    const originAfter = (
      await h.db.query<{ lifecycle_state: string; deadline_status: string; last_human_close_at: Date | null }>(
        'SELECT lifecycle_state, deadline_status, last_human_close_at FROM attention_obligation WHERE id = $1::uuid',
        [originClosed.id],
      )
    ).rows[0];
    expect(originAfter.lifecycle_state).toBe('CLOSED_HUMAN');
    expect(originAfter.deadline_status).toBe('NOT_APPLICABLE');
    expect(originAfter.last_human_close_at?.toISOString()).toBe(originClosed.last_human_close_at?.toISOString());

    const targetAfter = (
      await h.db.query<{ last_human_close_at: Date | null; deadline_status: string }>(
        `SELECT last_human_close_at, deadline_status FROM attention_obligation
          WHERE workspace_id = $1 AND effective_lead_id = $2::uuid`,
        [h.wsId, target.leadId],
      )
    ).rows[0];
    // Watermark is NEVER copied from origin to target
    expect(targetAfter.last_human_close_at).toBeNull();
    expect(targetAfter.deadline_status).toBe('RECONCILIATION_REQUIRED');
  });

  it('R-04: workspace isolation & Lead RBAC fail closed before any reconciliation event is appended', async () => {
    const a = await sourceStore.intake(
      h.adminCtx,
      connId,
      makeWireObservation({ pageId: 'page-rec', conversationId: 'conv-r04' }),
      { claimResponsibility: true },
    );
    const b = await sourceStore.intake(
      h.adminCtx,
      connId,
      makeWireObservation({ pageId: 'page-rec', conversationId: 'conv-r04' }),
      { claimResponsibility: true },
    );

    // Foreign workspace fails closed
    const foreignCtx: AuthContext = { workspaceId: 'ws-foreign-r04', userId: 'u-admin', role: 'admin', isDemo: false };
    await expect(
      linkStore.command(foreignCtx, a.leadId!, makeLinkInput(b), 'payload', h.digester, async () => undefined),
    ).rejects.toMatchObject({ code: 'SOURCE_RECEIPT_NOT_FOUND', status: 404 });

    // Non-owner fails closed
    await h.db.query('UPDATE lead SET owner_user_id = $1 WHERE id = $2::uuid', ['other-owner', b.leadId]);
    await expect(continuity.command(h.adminCtx, a.leadId!, makeLinkInput(b))).rejects.toThrow('NOT_OWNER');

    const ev = await h.db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM attention_event
        WHERE workspace_id = $1 AND receipt_id = $2 AND event_kind = 'AssociationScopeReconciled'`,
      [h.wsId, b.receiptId],
    );
    expect(ev.rows[0].n).toBe(0);
  });

  it('R-05: concurrent intake + reconciliation completes cleanly without deadlock or scope corruption', async () => {
    const target = await sourceStore.intake(
      h.adminCtx,
      connId,
      makeWireObservation({ pageId: 'page-rec', conversationId: 'conv-r05', occurredAt: '2026-11-28T12:00:00.000Z' }),
      { claimResponsibility: true },
    );
    const origin = await sourceStore.intake(
      h.adminCtx,
      connId,
      makeWireObservation({ pageId: 'page-rec', conversationId: 'conv-r05', occurredAt: '2026-11-28T12:01:00.000Z' }),
      { claimResponsibility: true },
    );

    const results = await Promise.allSettled([
      continuity.command(h.adminCtx, target.leadId!, makeLinkInput(origin)),
      sourceStore.intake(
        h.adminCtx,
        connId,
        makeWireObservation({
          pageId: 'page-rec',
          conversationId: 'conv-r05',
          occurredAt: '2026-11-28T12:02:00.000Z',
        }),
        { claimResponsibility: true },
      ),
    ]);
    expect(results.every((r) => r.status === 'fulfilled')).toBe(true);

    const reconciled = await h.db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM attention_event
        WHERE workspace_id = $1 AND receipt_id = $2 AND event_kind = 'AssociationScopeReconciled'`,
      [h.wsId, origin.receiptId],
    );
    expect(reconciled.rows[0].n).toBe(2);
  });

  it('R-06: rollback atomicity — injected reconciliation failure rolls back source_episode_link and allows clean retry', async () => {
    const a = await sourceStore.intake(
      h.adminCtx,
      connId,
      makeWireObservation({ pageId: 'page-rec', conversationId: 'conv-r06' }),
      { claimResponsibility: true },
    );
    const b = await sourceStore.intake(
      h.adminCtx,
      connId,
      makeWireObservation({ pageId: 'page-rec', conversationId: 'conv-r06' }),
      { claimResponsibility: true },
    );

    const failingStore = new PgSourceEpisodeLinkStore(h.db as PostgresService, {
      async onLinkAppendedInTx() {
        throw new Error('injected reconciliation failure');
      },
    });
    const failingService = new SourceContinuityService(failingStore, ownerAuth, ownerAuth, h.digester, true);

    const cmd = makeLinkInput(b);
    await expect(failingService.command(h.adminCtx, a.leadId!, cmd)).rejects.toThrow(
      'injected reconciliation failure',
    );

    // Neither source_episode_link nor AssociationScopeReconciled was persisted
    expect(await linkStore.list(h.wsId, a.leadId!)).toHaveLength(0);
    const evBeforeRetry = await h.db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM attention_event
        WHERE workspace_id = $1 AND receipt_id = $2 AND event_kind = 'AssociationScopeReconciled'`,
      [h.wsId, b.receiptId],
    );
    expect(evBeforeRetry.rows[0].n).toBe(0);

    // Retry with working reconciler succeeds atomically
    const retried = await continuity.command(h.adminCtx, a.leadId!, cmd);
    expect(retried.version).toBe(1);
    const evAfterRetry = await h.db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM attention_event
        WHERE workspace_id = $1 AND receipt_id = $2 AND event_kind = 'AssociationScopeReconciled'`,
      [h.wsId, b.receiptId],
    );
    expect(evAfterRetry.rows[0].n).toBe(2);
  });
});
