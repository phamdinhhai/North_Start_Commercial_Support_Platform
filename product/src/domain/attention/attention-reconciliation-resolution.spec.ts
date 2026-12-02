import { describe, expect, it } from 'vitest';
import {
  AttentionDomainError,
  buildLeadScope,
  evaluateLeadAttentionExceptionFlags,
  reconcileAttentionAssociationScope,
  resolveAttentionReconciliation,
  serializeConversationRef,
  type AttentionObligation,
  type ReconciliationEvidenceBinding,
} from './attention-obligation';
import { applyComputedDeadline } from './working-time';
import type { AttentionSlaPolicySnapshot } from './timezone-policy';

const WS = 'ws-recon-res';
const CONN = '11111111-1111-4111-8111-111111111111';
const LEAD_A = '22222222-2222-4222-8222-222222222222';
const ENV_ID = '44444444-4444-4444-8444-444444444444';
const OB_ID = '55555555-5555-4555-8555-555555555555';
const CYCLE_ID = '66666666-6666-4666-8666-666666666666';
const RECON_EV_ID = '77777777-7777-4777-8777-777777777777';

const evidence: ReconciliationEvidenceBinding = {
  eventId: RECON_EV_ID,
  connectionId: CONN,
  receiptId: 'rcpt-1',
  envelopeId: ENV_ID,
  sourceSequence: 'source_episode_link:v2',
};

function makeReconciledObligation(overrides: Partial<AttentionObligation> = {}): AttentionObligation {
  const conversationRef = {
    workspaceId: WS,
    sourceSystem: 'pancake' as const,
    connectionId: CONN,
    pageId: 'page-1',
    nativeConversationId: 'conv-1',
  };
  const base: AttentionObligation = {
    obligationId: OB_ID,
    workspaceId: WS,
    conversationRef,
    conversationRefKey: serializeConversationRef(conversationRef),
    leadScope: buildLeadScope({ effectiveLeadId: LEAD_A, originLeadId: LEAD_A }),
    cycleId: CYCLE_ID,
    cycleNo: 1,
    revision: 3,
    lifecycleState: 'OPEN_UNSCHEDULED',
    chronologyStatus: 'ORDERED',
    lastHumanCloseAt: '2026-11-28T09:00:00.000Z',
    earliestUnansweredAt: '2026-11-28T10:00:00.000Z',
    latestTrustedInboundAt: '2026-11-28T10:00:00.000Z',
    latestSourceSequence: 'seq-1',
    policySnapshotId: null,
    policyRevision: null,
    deadlineStatus: 'RECONCILIATION_REQUIRED',
    dueAt: null,
    breachWarningAt: null,
    deadlineUnknownReason: null,
    isSynthetic: true,
    ...overrides,
  };
  return base;
}

const elapsedPolicy: AttentionSlaPolicySnapshot = {
  snapshotId: '88888888-8888-4888-8888-888888888888',
  policyId: '99999999-9999-4999-8999-999999999999',
  workspaceId: WS,
  policyRevision: 1,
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
};

describe('domain/attention/resolveAttentionReconciliation', () => {
  it('hold_unknown clears RECONCILIATION_REQUIRED into UNKNOWN with RECONCILIATION_HELD_UNKNOWN without mutating scope or watermark', () => {
    const ob = makeReconciledObligation();
    const res = resolveAttentionReconciliation({
      obligation: ob,
      disposition: 'hold_unknown',
      actorId: 'u-mgr',
      reason: 'awaiting manual sales audit',
      evidence,
    });

    expect(res.obligation.leadScope).toEqual(ob.leadScope);
    expect(res.obligation.conversationRefKey).toBe(ob.conversationRefKey);
    expect(res.obligation.lastHumanCloseAt).toBe(ob.lastHumanCloseAt);
    expect(res.obligation.revision).toBe(ob.revision + 1);
    expect(res.obligation.lifecycleState).toBe('UNKNOWN');
    expect(res.obligation.deadlineStatus).toBe('UNKNOWN');
    expect(res.obligation.deadlineUnknownReason).toBe('RECONCILIATION_HELD_UNKNOWN');
    expect(res.obligation.dueAt).toBeNull();
    expect(res.obligation.breachWarningAt).toBeNull();
    expect(res.requiresDeadlineRecompute).toBe(false);
    expect(res.events).toEqual([
      {
        eventKind: 'ReconciliationResolved',
        obligationId: OB_ID,
        workspaceId: WS,
        cycleId: CYCLE_ID,
        connectionId: CONN,
        receiptId: 'rcpt-1',
        envelopeId: ENV_ID,
        occurredAt: null,
        sourceSequence: `reconciliation_event:${RECON_EV_ID}:source_episode_link:v2`,
        actorAuthority: 'authorized_operator',
        actorId: 'u-mgr',
        reasonCode: 'RECONCILIATION_HOLD_UNKNOWN',
        staleRelativeToWatermark: false,
      },
    ]);
  });

  it('archive_superseded moves obligation to CLOSED_ARCHIVED without advancing lastHumanCloseAt (ATT-POL-04)', () => {
    const ob = makeReconciledObligation({ lastHumanCloseAt: null });
    const res = resolveAttentionReconciliation({
      obligation: ob,
      disposition: 'archive_superseded',
      actorId: 'u-admin',
      reason: 'superseded by reassigned lead scope',
      evidence,
    });

    expect(res.obligation.lifecycleState).toBe('CLOSED_ARCHIVED');
    expect(res.obligation.deadlineStatus).toBe('NOT_APPLICABLE');
    expect(res.obligation.deadlineUnknownReason).toBeNull();
    expect(res.obligation.lastHumanCloseAt).toBeNull();
    expect(res.obligation.leadScope).toEqual(ob.leadScope);
    expect(res.requiresDeadlineRecompute).toBe(false);
    expect(res.events[0].reasonCode).toBe('RECONCILIATION_ARCHIVE_SUPERSEDED');
  });

  it('recompute_deadline clears RECONCILIATION_REQUIRED and allows applyComputedDeadline to compute dueAt under active policy', () => {
    const ob = makeReconciledObligation();
    const res = resolveAttentionReconciliation({
      obligation: ob,
      disposition: 'recompute_deadline',
      actorId: 'u-admin',
      reason: 'scope confirmed; resume SLA clock',
      evidence,
    });

    expect(res.obligation.lifecycleState).toBe('OPEN_UNSCHEDULED');
    expect(res.obligation.deadlineStatus).toBe('UNKNOWN');
    expect(res.obligation.deadlineUnknownReason).toBe('POLICY_UNCONFIGURED');
    expect(res.obligation.lastHumanCloseAt).toBe(ob.lastHumanCloseAt);
    expect(res.requiresDeadlineRecompute).toBe(true);
    expect(res.events[0].reasonCode).toBe('RECONCILIATION_RECOMPUTE_DEADLINE');

    const computed = applyComputedDeadline({
      obligation: res.obligation,
      policy: elapsedPolicy,
      asOfIso: '2026-11-28T10:10:00.000Z',
    });
    expect(computed.obligation.lifecycleState).toBe('OPEN_SCHEDULED');
    expect(computed.obligation.deadlineStatus).toBe('COMPUTED');
    expect(computed.obligation.dueAt).toBe('2026-11-28T10:30:00.000Z');
    expect(computed.events[0].eventKind).toBe('DeadlineComputed');
  });

  it('recompute_deadline fails closed with CHRONOLOGY_UNKNOWN when chronologyStatus is UNKNOWN or earliestUnansweredAt is null', () => {
    const unknownChronology = makeReconciledObligation({ chronologyStatus: 'UNKNOWN' });
    expect(() =>
      resolveAttentionReconciliation({
        obligation: unknownChronology,
        disposition: 'recompute_deadline',
        actorId: 'u-admin',
        reason: 'try recompute',
        evidence,
      }),
    ).toThrow(AttentionDomainError);
    try {
      resolveAttentionReconciliation({
        obligation: unknownChronology,
        disposition: 'recompute_deadline',
        actorId: 'u-admin',
        reason: 'try recompute',
        evidence,
      });
    } catch (err) {
      expect((err as AttentionDomainError).code).toBe('CHRONOLOGY_UNKNOWN');
    }

    const nullEarliest = makeReconciledObligation({ earliestUnansweredAt: null });
    expect(() =>
      resolveAttentionReconciliation({
        obligation: nullEarliest,
        disposition: 'recompute_deadline',
        actorId: 'u-admin',
        reason: 'try recompute',
        evidence,
      }),
    ).toThrow(AttentionDomainError);
  });

  it('rejects non-RECONCILIATION_REQUIRED or closed obligations and invalid disposition/evidence', () => {
    const normalOpen = makeReconciledObligation({ deadlineStatus: 'COMPUTED' });
    expect(() =>
      resolveAttentionReconciliation({
        obligation: normalOpen,
        disposition: 'hold_unknown',
        actorId: 'u-admin',
        reason: 'not reconciled',
        evidence,
      }),
    ).toThrow(AttentionDomainError);

    const closed = makeReconciledObligation({
      lifecycleState: 'CLOSED_HUMAN',
      deadlineStatus: 'NOT_APPLICABLE',
    });
    expect(() =>
      resolveAttentionReconciliation({
        obligation: closed,
        disposition: 'archive_superseded',
        actorId: 'u-admin',
        reason: 'already closed',
        evidence,
      }),
    ).toThrow(AttentionDomainError);

    // Subsequent AssociationScopeReconciled re-flags a previously held obligation back to RECONCILIATION_REQUIRED.
    const held = resolveAttentionReconciliation({
      obligation: makeReconciledObligation(),
      disposition: 'hold_unknown',
      actorId: 'u-mgr',
      reason: 'hold',
      evidence,
    }).obligation;
    const reReconciled = reconcileAttentionAssociationScope({
      obligation: held,
      connectionId: CONN,
      receiptId: 'rcpt-2',
      envelopeId: ENV_ID,
      actorId: 'u-admin',
      action: 'unlink',
      linkVersion: 3,
    });
    expect(reReconciled.obligation.deadlineStatus).toBe('RECONCILIATION_REQUIRED');
    expect(reReconciled.obligation.deadlineUnknownReason).toBeNull();
  });
});

describe('domain/attention/evaluateLeadAttentionExceptionFlags', () => {
  const AS_OF = '2026-11-28T11:00:00.000Z';

  it('projects active BREACHING (stored or computed dueAt <= asOf) and RECONCILIATION_REQUIRED for matching lead scope only', () => {
    const duePassed = makeReconciledObligation({
      lifecycleState: 'OPEN_SCHEDULED',
      deadlineStatus: 'COMPUTED',
      dueAt: '2026-11-28T10:30:00.000Z',
    });
    const reconciled = makeReconciledObligation({
      lifecycleState: 'OPEN_UNSCHEDULED',
      deadlineStatus: 'RECONCILIATION_REQUIRED',
      dueAt: null,
    });
    const otherLead = makeReconciledObligation({
      leadScope: buildLeadScope({
        effectiveLeadId: '33333333-3333-4333-8333-333333333333',
        originLeadId: '33333333-3333-4333-8333-333333333333',
      }),
      lifecycleState: 'BREACHING',
      deadlineStatus: 'RECONCILIATION_REQUIRED',
    });
    const unlinked = makeReconciledObligation({
      leadScope: buildLeadScope({ effectiveLeadId: null, originLeadId: LEAD_A }),
      lifecycleState: 'BREACHING',
      deadlineStatus: 'RECONCILIATION_REQUIRED',
    });

    expect(evaluateLeadAttentionExceptionFlags(LEAD_A, [duePassed], AS_OF)).toEqual({
      attentionBreaching: true,
      attentionReconciliationRequired: false,
    });
    expect(evaluateLeadAttentionExceptionFlags(LEAD_A, [reconciled], AS_OF)).toEqual({
      attentionBreaching: false,
      attentionReconciliationRequired: true,
    });
    expect(evaluateLeadAttentionExceptionFlags(LEAD_A, [duePassed, reconciled], AS_OF)).toEqual({
      attentionBreaching: true,
      attentionReconciliationRequired: true,
    });
    expect(evaluateLeadAttentionExceptionFlags(LEAD_A, [otherLead, unlinked], AS_OF)).toEqual({
      attentionBreaching: false,
      attentionReconciliationRequired: false,
    });
  });

  it('excludes closed, future-due, and UNKNOWN/unscheduled obligations without reconciliation', () => {
    const futureScheduled = makeReconciledObligation({
      lifecycleState: 'OPEN_SCHEDULED',
      deadlineStatus: 'COMPUTED',
      dueAt: '2026-11-28T12:00:00.000Z',
    });
    const unknownDeadline = makeReconciledObligation({
      lifecycleState: 'OPEN_UNSCHEDULED',
      deadlineStatus: 'UNKNOWN',
      dueAt: null,
      deadlineUnknownReason: 'POLICY_UNCONFIGURED',
    });
    const closedHuman = makeReconciledObligation({
      lifecycleState: 'CLOSED_HUMAN',
      deadlineStatus: 'RECONCILIATION_REQUIRED',
      dueAt: '2026-11-28T09:00:00.000Z',
    });
    const closedArchived = makeReconciledObligation({
      lifecycleState: 'CLOSED_ARCHIVED',
      deadlineStatus: 'RECONCILIATION_REQUIRED',
      dueAt: '2026-11-28T09:00:00.000Z',
    });

    expect(
      evaluateLeadAttentionExceptionFlags(
        LEAD_A,
        [futureScheduled, unknownDeadline, closedHuman, closedArchived],
        AS_OF,
      ),
    ).toEqual({
      attentionBreaching: false,
      attentionReconciliationRequired: false,
    });
  });
});
