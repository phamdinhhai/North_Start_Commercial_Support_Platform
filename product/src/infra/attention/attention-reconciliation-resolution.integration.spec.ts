import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AuthContext } from '../../ports/auth';
import type { SourceLinkAuthorization } from '../../ports/source-episode-link';
import type { SourceReceipt } from '../../ports/source-observation';
import { configuredContentDigester } from '../crypto/configured-content-digester';
import { installContentDigester } from '../../ports/content-digester-runtime';
import { SourceContinuityService } from '../../application/source-continuity/source-continuity.service';
import { ConversationAttentionService } from '../../application/attention/conversation-attention.service';
import { ManagerExceptionsService } from '../../application/pilot/manager-exceptions.service';
import { PgManagerExceptionsReader } from '../postgres/pg-manager-exceptions';
import { PgSourceEpisodeLinkStore } from '../source-continuity/pg-source-episode-link.store';
import { PgSourceIntegrationStore } from '../source-integration/pg-source-integration.store';
import { createAttentionSourceLinkReconciler } from './attention-source-link-reconciler';
import { PgTimezoneValidator } from './pg-timezone-validator';
import {
  createAttentionWiringHarness,
  makeWireObservation,
  type AttentionWiringHarness,
} from './attention-receipt-intake-wiring.test-helpers';

const databaseUrl = process.env.TEST_DATABASE_URL;
const suite = databaseUrl ? describe : describe.skip;

suite('Attention RECONCILIATION_REQUIRED Resolution Workflow PG16 Integration', () => {
  let h: AttentionWiringHarness;
  let sourceStore: PgSourceIntegrationStore;
  let linkStore: PgSourceEpisodeLinkStore;
  let continuity: SourceContinuityService;
  let attentionService: ConversationAttentionService;
  let connId: string;
  let managerCtx: AuthContext;
  let salesCtx: AuthContext;
  let viewerCtx: AuthContext;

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
    overrides: Partial<{ expectedVersion: number; action: 'link' | 'unlink' | 'reject' }> = {},
  ) {
    return {
      connectionId: connId,
      receiptId: receipt.receiptId,
      evidenceEnvelopeId: receipt.envelopeId!,
      expectedVersion: overrides.expectedVersion ?? 0,
      idempotencyKey: randomUUID(),
      action: overrides.action ?? 'link',
      reason: 'reconcile_setup',
    };
  }

  async function seedReconciledPair(conversationId: string, occurredAt: string | null = '2026-11-28T10:00:00.000Z') {
    const target = await sourceStore.intake(
      h.adminCtx,
      connId,
      makeWireObservation({ pageId: 'page-res', conversationId, occurredAt }),
      { claimResponsibility: true },
    );
    const origin = await sourceStore.intake(
      h.adminCtx,
      connId,
      makeWireObservation({ pageId: 'page-res', conversationId, occurredAt }),
      { claimResponsibility: true },
    );
    await continuity.command(h.adminCtx, target.leadId!, makeLinkInput(origin, { action: 'link', expectedVersion: 0 }));

    const obs = await attentionService.listObligations(h.adminCtx, {
      conversationId,
      deadlineStatus: 'RECONCILIATION_REQUIRED',
    });
    const originOb = obs.items.find((i) => i.leadScope.effectiveLeadId === origin.leadId)!;
    const targetOb = obs.items.find((i) => i.leadScope.effectiveLeadId === target.leadId)!;
    const history = await attentionService.listLeadObligations(h.adminCtx, origin.leadId!, { includeHistory: true });
    const latestOriginEvent = history.events!.filter((e) => e.eventKind === 'AssociationScopeReconciled').at(-1)!;
    const targetHist = await attentionService.listLeadObligations(h.adminCtx, target.leadId!, { includeHistory: true });
    const latestTargetEvent = targetHist.events!.filter((e) => e.eventKind === 'AssociationScopeReconciled').at(-1)!;
    return { target, origin, originOb, targetOb, latestOriginEvent, latestTargetEvent };
  }

  beforeAll(async () => {
    installContentDigester(configuredContentDigester({ NODE_ENV: 'test' }));
    h = await createAttentionWiringHarness(databaseUrl!);
    managerCtx = { workspaceId: h.wsId, userId: 'u-manager-res', role: 'manager', isDemo: false };
    salesCtx = { workspaceId: h.wsId, userId: 'u-sales-res', role: 'sales', isDemo: false };
    viewerCtx = { workspaceId: h.wsId, userId: 'u-viewer-res', role: 'viewer', isDemo: false };

    const intakeObserver = h.makeEnabledObserver();
    sourceStore = new PgSourceIntegrationStore(h.db, intakeObserver);
    const reconciler = createAttentionSourceLinkReconciler({ enabled: true });
    linkStore = new PgSourceEpisodeLinkStore(h.db, reconciler);
    continuity = new SourceContinuityService(linkStore, ownerAuth, ownerAuth, h.digester, true);

    attentionService = new ConversationAttentionService(
      h.attentionStore,
      async (ctx, leadId) => {
        const res = await h.db.query<{ owner_user_id: string | null }>(
          'SELECT owner_user_id FROM lead WHERE workspace_id = $1 AND id = $2::uuid',
          [ctx.workspaceId, leadId],
        );
        if (!res.rows[0]) throw Object.assign(new Error('not found'), { status: 404 });
        if ((ctx.role === 'sales' || ctx.role === 'viewer') && res.rows[0].owner_user_id !== ctx.userId) {
          throw Object.assign(new Error('denied'), { status: 403 });
        }
      },
      h.digester,
      new PgTimezoneValidator(h.db),
      true,
    );

    const conn = await sourceStore.createConnection(h.adminCtx, {
      provider: 'pancake',
      route: 'pancake-synthetic',
      pageId: 'page-res',
    });
    connId = conn.id;

    // Configure an active elapsed SLA policy for deterministic recompute_deadline assertions.
    await attentionService.configurePolicy(h.adminCtx, {
      expectedRevision: 0,
      idempotencyKey: 'res-policy-r1',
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
      reason: 'synthetic policy',
    });
  }, 45_000);

  afterAll(async () => {
    await h?.teardown();
  }, 30_000);

  it('RR-01: supports hold_unknown, recompute_deadline, and archive_superseded with evidence binding, immutable scope, and zero CE-1/Lead/Handoff/WorkItem mutation', async () => {
    const pair1 = await seedReconciledPair('conv-rr01-a', '2026-11-28T10:00:00.000Z');
    const pair2 = await seedReconciledPair('conv-rr01-b', '2026-11-28T11:00:00.000Z');

    // 1. hold_unknown by manager
    const held = await attentionService.resolveReconciliation(managerCtx, pair1.originOb.obligationId, {
      disposition: 'hold_unknown',
      reconciliationEventId: pair1.latestOriginEvent.eventId!,
      expectedRevision: pair1.originOb.revision,
      idempotencyKey: 'rr01-hold-1',
      reason: 'SECRET_HOLD_REASON_NEVER_AUDIT',
    });
    expect(held.idempotentReplay).toBe(false);
    expect(held.obligation.lifecycleState).toBe('UNKNOWN');
    expect(held.obligation.deadlineStatus).toBe('UNKNOWN');
    expect(held.obligation.deadlineUnknownReason).toBe('RECONCILIATION_HELD_UNKNOWN');
    expect(held.obligation.leadScope).toEqual(pair1.originOb.leadScope);
    expect(held.obligation.lastHumanCloseAt).toBeNull();
    expect(held.events[0]).toMatchObject({
      eventKind: 'ReconciliationResolved',
      reasonCode: 'RECONCILIATION_HOLD_UNKNOWN',
      actorId: managerCtx.userId,
    });

    // 2. recompute_deadline by admin on target obligation
    const recomputed = await attentionService.resolveReconciliation(h.adminCtx, pair1.targetOb.obligationId, {
      disposition: 'recompute_deadline',
      reconciliationEventId: pair1.latestTargetEvent.eventId!,
      expectedRevision: pair1.targetOb.revision,
      idempotencyKey: 'rr01-recompute-1',
      reason: 'SECRET_RECOMPUTE_REASON_NEVER_AUDIT',
    });
    expect(recomputed.obligation.deadlineStatus).toBe('COMPUTED');
    expect(recomputed.obligation.dueAt).toBe('2026-11-28T10:30:00.000Z');
    expect(recomputed.obligation.policyRevision).toBe(1);
    expect(recomputed.obligation.leadScope).toEqual(pair1.targetOb.leadScope);
    expect(recomputed.events.map((e) => e.eventKind)).toEqual(['ReconciliationResolved', 'DeadlineComputed']);

    // 3. archive_superseded by manager on pair2 origin obligation
    const archived = await attentionService.resolveReconciliation(managerCtx, pair2.originOb.obligationId, {
      disposition: 'archive_superseded',
      reconciliationEventId: pair2.latestOriginEvent.eventId!,
      expectedRevision: pair2.originOb.revision,
      idempotencyKey: 'rr01-archive-1',
      reason: 'SECRET_ARCHIVE_REASON_NEVER_AUDIT',
    });
    expect(archived.obligation.lifecycleState).toBe('CLOSED_ARCHIVED');
    expect(archived.obligation.deadlineStatus).toBe('NOT_APPLICABLE');
    expect(archived.obligation.lastHumanCloseAt).toBeNull();
    expect(archived.events[0].reasonCode).toBe('RECONCILIATION_ARCHIVE_SUPERSEDED');

    // Verify deadlineStatus=RECONCILIATION_REQUIRED filter excludes resolved items and keeps unresolved pair2.targetOb
    const remaining = await attentionService.listObligations(h.adminCtx, {
      deadlineStatus: 'RECONCILIATION_REQUIRED',
    });
    const remainingIds = remaining.items.map((i) => i.obligationId);
    expect(remainingIds).not.toContain(pair1.originOb.obligationId);
    expect(remainingIds).not.toContain(pair1.targetOb.obligationId);
    expect(remainingIds).not.toContain(pair2.originOb.obligationId);
    expect(remainingIds).toContain(pair2.targetOb.obligationId);

    // Verify zero Lead/CE-1/Handoff/WorkItem mutation and zero PII/reason text in audit_record
    const leads = await h.db.query<{ status: string; owner_user_id: string | null }>(
      'SELECT status, owner_user_id FROM lead WHERE id = ANY($1::uuid[])',
      [[pair1.origin.leadId, pair1.target.leadId, pair2.origin.leadId, pair2.target.leadId]],
    );
    expect(leads.rows.every((r) => r.status === 'New' && r.owner_user_id === h.adminCtx.userId)).toBe(true);

    const audits = await h.db.query<{ new_value: unknown }>(
      `SELECT new_value FROM audit_record
        WHERE workspace_id = $1 AND event_type = 'attention.reconciliation.resolved'`,
      [h.wsId],
    );
    expect(audits.rows).toHaveLength(3);
    const serializedAudit = JSON.stringify(audits.rows);
    expect(serializedAudit).not.toContain('SECRET_HOLD_REASON_NEVER_AUDIT');
    expect(serializedAudit).not.toContain('SECRET_RECOMPUTE_REASON_NEVER_AUDIT');
    expect(serializedAudit).not.toContain('SECRET_ARCHIVE_REASON_NEVER_AUDIT');
  });

  it('RR-02: enforces latest AssociationScopeReconciled evidence binding, expectedRevision, keyed idempotency, and replay authorization recheck', async () => {
    const pair = await seedReconciledPair('conv-rr02', '2026-11-28T12:00:00.000Z');
    const v1EventId = pair.latestOriginEvent.eventId!;

    // Append a newer link version (v2 unlink) -> v1EventId becomes stale!
    await continuity.command(
      h.adminCtx,
      pair.target.leadId!,
      makeLinkInput(pair.origin, { action: 'unlink', expectedVersion: 1 }),
    );
    const updatedObs = await attentionService.listObligations(h.adminCtx, {
      conversationId: 'conv-rr02',
      deadlineStatus: 'RECONCILIATION_REQUIRED',
    });
    const refreshedOb = updatedObs.items.find((i) => i.obligationId === pair.originOb.obligationId)!;
    const hist = await attentionService.listLeadObligations(h.adminCtx, pair.origin.leadId!, { includeHistory: true });
    const v2Event = hist.events!
      .filter((e) => e.eventKind === 'AssociationScopeReconciled')
      .find((e) => e.sourceSequence === 'source_episode_link:v2')!;
    expect(v2Event.eventId).not.toBe(v1EventId);

    // 1. Stale reconciliationEventId (v1) fails closed with 422 EVIDENCE_UNTRUSTED
    await expect(
      attentionService.resolveReconciliation(managerCtx, refreshedOb.obligationId, {
        disposition: 'hold_unknown',
        reconciliationEventId: v1EventId,
        expectedRevision: refreshedOb.revision,
        idempotencyKey: 'rr02-stale-ev',
        reason: 'using stale event id',
      }),
    ).rejects.toMatchObject({ code: 'EVIDENCE_UNTRUSTED', status: 422 });

    // 2. Stale expectedRevision fails closed with 409 CONCURRENT_UPDATE
    await expect(
      attentionService.resolveReconciliation(managerCtx, refreshedOb.obligationId, {
        disposition: 'hold_unknown',
        reconciliationEventId: v2Event.eventId!,
        expectedRevision: refreshedOb.revision - 1,
        idempotencyKey: 'rr02-stale-rev',
        reason: 'using stale revision',
      }),
    ).rejects.toMatchObject({ code: 'CONCURRENT_UPDATE', status: 409 });

    // 3. Sales and viewer denied with 403 AUTHZ_DENIED
    await expect(
      attentionService.resolveReconciliation(salesCtx, refreshedOb.obligationId, {
        disposition: 'hold_unknown',
        reconciliationEventId: v2Event.eventId!,
        expectedRevision: refreshedOb.revision,
        idempotencyKey: 'rr02-sales-denied',
        reason: 'sales try',
      }),
    ).rejects.toMatchObject({ code: 'AUTHZ_DENIED', status: 403 });
    await expect(
      attentionService.resolveReconciliation(viewerCtx, refreshedOb.obligationId, {
        disposition: 'hold_unknown',
        reconciliationEventId: v2Event.eventId!,
        expectedRevision: refreshedOb.revision,
        idempotencyKey: 'rr02-viewer-denied',
        reason: 'viewer try',
      }),
    ).rejects.toMatchObject({ code: 'AUTHZ_DENIED', status: 403 });

    // 4. Valid manager resolution succeeds and replays idempotently on identical key+payload
    const cmd = {
      disposition: 'hold_unknown',
      reconciliationEventId: v2Event.eventId!,
      expectedRevision: refreshedOb.revision,
      idempotencyKey: 'rr02-valid-hold',
      reason: 'manager hold',
    };
    const first = await attentionService.resolveReconciliation(managerCtx, refreshedOb.obligationId, cmd);
    const replay = await attentionService.resolveReconciliation(managerCtx, refreshedOb.obligationId, cmd);
    expect(replay.idempotentReplay).toBe(true);
    expect(replay.obligation).toEqual(first.obligation);

    // 5. Same idempotencyKey with different disposition/payload fails closed with 409 IDEMPOTENCY_CONFLICT
    await expect(
      attentionService.resolveReconciliation(managerCtx, refreshedOb.obligationId, {
        ...cmd,
        disposition: 'archive_superseded',
      }),
    ).rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT', status: 409 });

    // 6. Replay authorization recheck: if the same userId is downgraded from manager to sales,
    //    replaying the exact same idempotencyKey fails closed with 403 AUTHZ_DENIED BEFORE returning snapshot!
    const demotedCtx: AuthContext = { ...managerCtx, role: 'sales' };
    await expect(
      attentionService.resolveReconciliation(demotedCtx, refreshedOb.obligationId, cmd),
    ).rejects.toMatchObject({ code: 'AUTHZ_DENIED', status: 403 });
  });

  it('RR-03: recompute_deadline fails closed with 422 CHRONOLOGY_UNKNOWN when inbound occurredAt was null, while hold_unknown still succeeds', async () => {
    const pair = await seedReconciledPair('conv-rr03-null', null);

    await expect(
      attentionService.resolveReconciliation(h.adminCtx, pair.originOb.obligationId, {
        disposition: 'recompute_deadline',
        reconciliationEventId: pair.latestOriginEvent.eventId!,
        expectedRevision: pair.originOb.revision,
        idempotencyKey: 'rr03-recompute-fail',
        reason: 'try recompute on null chronology',
      }),
    ).rejects.toMatchObject({ code: 'CHRONOLOGY_UNKNOWN', status: 422 });

    const held = await attentionService.resolveReconciliation(managerCtx, pair.originOb.obligationId, {
      disposition: 'hold_unknown',
      reconciliationEventId: pair.latestOriginEvent.eventId!,
      expectedRevision: pair.originOb.revision,
      idempotencyKey: 'rr03-hold-ok',
      reason: 'hold unknown chronology',
    });
    expect(held.obligation.deadlineStatus).toBe('UNKNOWN');
    expect(held.obligation.deadlineUnknownReason).toBe('RECONCILIATION_HELD_UNKNOWN');
  });

  it('RR-04: projects eligible Attention breach and RECONCILIATION_REQUIRED observations into ManagerExceptions only when enabled, and clears after authorized resolution', async () => {
    const pair = await seedReconciledPair('conv-rr04-mgr-exc', '2020-01-01T10:00:00.000Z');
    const breachingIntake = await sourceStore.intake(
      h.adminCtx,
      connId,
      makeWireObservation({
        pageId: 'page-res',
        conversationId: 'conv-rr04-breach',
        occurredAt: '2020-01-01T10:00:00.000Z',
      }),
      { claimResponsibility: true },
    );

    const disabledService = new ManagerExceptionsService(new PgManagerExceptionsReader(h.db));
    const enabledService = new ManagerExceptionsService(
      new PgManagerExceptionsReader(h.db, { includeAttention: true }),
    );

    const disabledPage = await disabledService.list(managerCtx, {
      classification: 'synthetic',
      limit: 100,
    });
    expect(
      disabledPage.items.some(
        (i) =>
          i.observations.includes('attention_breaching') ||
          i.observations.includes('attention_reconciliation_required'),
      ),
    ).toBe(false);

    const enabledPage = await enabledService.list(managerCtx, {
      classification: 'synthetic',
      limit: 100,
    });
    const reconciledItem = enabledPage.items.find((i) => i.leadId === pair.origin.leadId);
    const breachingItem = enabledPage.items.find((i) => i.leadId === breachingIntake.leadId);
    expect(reconciledItem?.observations).toContain('attention_reconciliation_required');
    expect(reconciledItem?.observations).not.toContain('attention_breaching');
    expect(breachingItem?.observations).toContain('attention_breaching');
    expect(breachingItem?.observations).not.toContain('attention_reconciliation_required');

    // Authorized reconciliation resolution clears attention_reconciliation_required without auto-closing.
    await attentionService.resolveReconciliation(managerCtx, pair.originOb.obligationId, {
      disposition: 'hold_unknown',
      reconciliationEventId: pair.latestOriginEvent.eventId!,
      expectedRevision: pair.originOb.revision,
      idempotencyKey: 'rr04-resolve-hold',
      reason: 'manager held unknown',
    });
    const afterResolve = await enabledService.list(managerCtx, {
      classification: 'synthetic',
      limit: 100,
    });
    const afterOrigin = afterResolve.items.find((i) => i.leadId === pair.origin.leadId);
    expect(afterOrigin?.observations ?? []).not.toContain('attention_reconciliation_required');
    expect(afterOrigin?.observations ?? []).not.toContain('attention_breaching');
  });
});
