/**
 * R4.16.4 Native Conversation Attention — Archive, Reopen, and Effective-State Helpers.
 *
 * Guardrails:
 *   - ATT-POL-04: archive changes queue visibility ONLY; never advances lastHumanCloseAt.
 *   - I-05: returns immutable next projection + append-only domain event.
 */

import {
  AttentionDomainError,
  RECONCILIATION_DISPOSITIONS,
  assertNonEmptyToken,
  parseStrictIsoInstantMs,
  type AttentionDomainEvent,
  type AttentionLifecycleState,
  type AttentionObligation,
  type AttentionTransitionResult,
  type ReconciliationDisposition,
  isActiveAttentionState,
} from './attention-types';

/** Archive lifecycle action (ATT-POL-04: lifecycle_only; never advances lastHumanCloseAt). */
export function archiveAttentionObligation(input: {
  readonly obligation: AttentionObligation;
  readonly actorId: string;
  readonly reason: string;
}): AttentionTransitionResult {
  assertNonEmptyToken(input.actorId, 'actorId');
  assertNonEmptyToken(input.reason, 'reason');

  const { obligation } = input;
  const next: AttentionObligation = {
    ...obligation,
    revision: obligation.revision + 1,
    lifecycleState: 'CLOSED_ARCHIVED',
    lastHumanCloseAt: obligation.lastHumanCloseAt,
  };
  const event: AttentionDomainEvent = {
    eventKind: 'ArchiveRequested',
    obligationId: obligation.obligationId,
    workspaceId: obligation.workspaceId,
    cycleId: obligation.cycleId,
    connectionId: obligation.conversationRef.connectionId,
    receiptId: null,
    envelopeId: null,
    occurredAt: null,
    sourceSequence: null,
    actorAuthority: 'authorized_operator',
    actorId: input.actorId,
    reasonCode: 'ARCHIVE_LIFECYCLE_ONLY',
    staleRelativeToWatermark: false,
  };
  return { obligation: next, events: [event], requiresDeadlineRecompute: false };
}

/** Reopen a CLOSED_ARCHIVED obligation back to active visibility without altering lastHumanCloseAt. */
export function reopenAttentionObligation(input: {
  readonly obligation: AttentionObligation;
  readonly actorId: string;
  readonly reason: string;
}): AttentionTransitionResult {
  assertNonEmptyToken(input.actorId, 'actorId');
  assertNonEmptyToken(input.reason, 'reason');

  const { obligation } = input;
  if (obligation.lifecycleState !== 'CLOSED_ARCHIVED') {
    throw new AttentionDomainError(
      'INPUT_INVALID',
      `Only CLOSED_ARCHIVED obligations may be reopened directly (current: ${obligation.lifecycleState})`,
    );
  }

  const nextState: AttentionLifecycleState =
    obligation.chronologyStatus === 'UNKNOWN'
      ? 'UNKNOWN'
      : obligation.deadlineStatus === 'COMPUTED' && obligation.dueAt !== null
        ? 'OPEN_SCHEDULED'
        : 'OPEN_UNSCHEDULED';

  const next: AttentionObligation = {
    ...obligation,
    revision: obligation.revision + 1,
    lifecycleState: nextState,
  };
  const event: AttentionDomainEvent = {
    eventKind: 'CycleReopened',
    obligationId: obligation.obligationId,
    workspaceId: obligation.workspaceId,
    cycleId: obligation.cycleId,
    connectionId: obligation.conversationRef.connectionId,
    receiptId: null,
    envelopeId: null,
    occurredAt: null,
    sourceSequence: null,
    actorAuthority: 'authorized_operator',
    actorId: input.actorId,
    reasonCode: 'OPERATOR_REOPEN',
    staleRelativeToWatermark: false,
  };
  return {
    obligation: next,
    events: [event],
    requiresDeadlineRecompute:
      nextState !== 'UNKNOWN' && obligation.deadlineStatus !== 'RECONCILIATION_REQUIRED',
  };
}

/**
 * Reconcile an existing attention obligation when a SourceContinuity link/unlink/reject
 * changes the receipt's commercial association scope.
 *
 * Guardrails:
 *   - I-01 / I-07: Never mutates obligation identity or leadScope fields (scope is immutable).
 *   - I-05: Append-only `AssociationScopeReconciled` event + immutable next projection.
 *   - Never copies or alters `lastHumanCloseAt` watermark.
 *   - Active obligations are flagged `deadlineStatus = 'RECONCILIATION_REQUIRED'` (with
 *     `dueAt` / `breachWarningAt` cleared so stale SLA timers never fire on drifted scope).
 *   - Closed obligations (`CLOSED_HUMAN`, `CLOSED_ARCHIVED`) preserve their closed state,
 *     watermark, and `deadlineStatus` while still recording `AssociationScopeReconciled`.
 */
export function reconcileAttentionAssociationScope(input: {
  readonly obligation: AttentionObligation;
  readonly connectionId: string;
  readonly receiptId: string;
  readonly envelopeId: string;
  readonly actorId: string;
  readonly action: 'link' | 'unlink' | 'reject';
  readonly linkVersion: number;
}): AttentionTransitionResult {
  assertNonEmptyToken(input.connectionId, 'connectionId');
  assertNonEmptyToken(input.receiptId, 'receiptId');
  assertNonEmptyToken(input.envelopeId, 'envelopeId');
  assertNonEmptyToken(input.actorId, 'actorId');
  if (!Number.isSafeInteger(input.linkVersion) || input.linkVersion < 1) {
    throw new AttentionDomainError('INPUT_INVALID', 'linkVersion must be a positive integer');
  }

  const { obligation } = input;
  const reasonCode =
    input.action === 'link'
      ? 'SOURCE_LINK_REASSIGNED'
      : input.action === 'unlink'
        ? 'SOURCE_LINK_UNLINKED'
        : 'SOURCE_LINK_REJECTED';

  const next: AttentionObligation = isActiveAttentionState(obligation.lifecycleState)
    ? {
        ...obligation,
        revision: obligation.revision + 1,
        lifecycleState:
          obligation.lifecycleState === 'OPEN_SCHEDULED' || obligation.lifecycleState === 'BREACHING'
            ? 'OPEN_UNSCHEDULED'
            : obligation.lifecycleState,
        deadlineStatus: 'RECONCILIATION_REQUIRED',
        dueAt: null,
        breachWarningAt: null,
        deadlineUnknownReason: null,
      }
    : {
        ...obligation,
        revision: obligation.revision + 1,
      };

  const event: AttentionDomainEvent = {
    eventKind: 'AssociationScopeReconciled',
    obligationId: obligation.obligationId,
    workspaceId: obligation.workspaceId,
    cycleId: obligation.cycleId,
    connectionId: input.connectionId,
    receiptId: input.receiptId,
    envelopeId: input.envelopeId,
    occurredAt: null,
    sourceSequence: `source_episode_link:v${input.linkVersion}`,
    actorAuthority: 'authorized_operator',
    actorId: input.actorId,
    reasonCode,
    staleRelativeToWatermark: false,
  };

  return { obligation: next, events: [event], requiresDeadlineRecompute: false };
}

export interface ReconciliationEvidenceBinding {
  readonly eventId: string;
  readonly connectionId: string;
  readonly receiptId: string;
  readonly envelopeId: string;
  readonly sourceSequence: string;
}

const DISPOSITION_REASON_CODES: Readonly<Record<ReconciliationDisposition, string>> = {
  hold_unknown: 'RECONCILIATION_HOLD_UNKNOWN',
  recompute_deadline: 'RECONCILIATION_RECOMPUTE_DEADLINE',
  archive_superseded: 'RECONCILIATION_ARCHIVE_SUPERSEDED',
};

/**
 * Resolve an active `RECONCILIATION_REQUIRED` obligation with an explicit operator disposition
 * bound to the latest `AssociationScopeReconciled` event evidence.
 *
 * Guardrails:
 *   - I-01 / I-07: Never mutates obligation identity or leadScope fields (scope is immutable).
 *   - I-05: Append-only `ReconciliationResolved` event; never mutates `lastHumanCloseAt` watermark.
 *   - I-08: `hold_unknown` clears `RECONCILIATION_REQUIRED` into honest `UNKNOWN` (`RECONCILIATION_HELD_UNKNOWN`);
 *     `recompute_deadline` fails closed when chronology is `UNKNOWN`.
 *   - ATT-POL-04: `archive_superseded` transitions to `CLOSED_ARCHIVED` without advancing `lastHumanCloseAt`.
 *   - OPEN: CE-1 — see ADR-001 (never mutates lead.status, ownerUserId, Handoff, or WorkItem).
 */
export function resolveAttentionReconciliation(input: {
  readonly obligation: AttentionObligation;
  readonly disposition: ReconciliationDisposition;
  readonly actorId: string;
  readonly reason: string;
  readonly evidence: ReconciliationEvidenceBinding;
}): AttentionTransitionResult {
  assertNonEmptyToken(input.actorId, 'actorId');
  assertNonEmptyToken(input.reason, 'reason');
  if (!(RECONCILIATION_DISPOSITIONS as readonly string[]).includes(input.disposition)) {
    throw new AttentionDomainError('INPUT_INVALID', `Unsupported reconciliation disposition: ${String(input.disposition)}`);
  }
  assertNonEmptyToken(input.evidence.eventId, 'evidence.eventId');
  assertNonEmptyToken(input.evidence.connectionId, 'evidence.connectionId');
  assertNonEmptyToken(input.evidence.receiptId, 'evidence.receiptId');
  assertNonEmptyToken(input.evidence.envelopeId, 'evidence.envelopeId');
  assertNonEmptyToken(input.evidence.sourceSequence, 'evidence.sourceSequence');

  const { obligation, disposition, evidence } = input;
  if (
    !isActiveAttentionState(obligation.lifecycleState) ||
    obligation.deadlineStatus !== 'RECONCILIATION_REQUIRED'
  ) {
    throw new AttentionDomainError(
      'INPUT_INVALID',
      `Only active RECONCILIATION_REQUIRED obligations may be resolved (lifecycle=${obligation.lifecycleState}, deadlineStatus=${obligation.deadlineStatus})`,
    );
  }

  let next: AttentionObligation;
  let requiresDeadlineRecompute = false;

  if (disposition === 'hold_unknown') {
    next = {
      ...obligation,
      revision: obligation.revision + 1,
      lifecycleState: 'UNKNOWN',
      deadlineStatus: 'UNKNOWN',
      dueAt: null,
      breachWarningAt: null,
      deadlineUnknownReason: 'RECONCILIATION_HELD_UNKNOWN',
    };
  } else if (disposition === 'archive_superseded') {
    next = {
      ...obligation,
      revision: obligation.revision + 1,
      lifecycleState: 'CLOSED_ARCHIVED',
      lastHumanCloseAt: obligation.lastHumanCloseAt,
      deadlineStatus: 'NOT_APPLICABLE',
      dueAt: null,
      breachWarningAt: null,
      deadlineUnknownReason: null,
    };
  } else {
    // recompute_deadline: requires ordered chronology and known earliestUnansweredAt.
    if (obligation.chronologyStatus === 'UNKNOWN' || obligation.earliestUnansweredAt === null) {
      throw new AttentionDomainError(
        'CHRONOLOGY_UNKNOWN',
        'Cannot recompute deadline after reconciliation when chronologyStatus is UNKNOWN or earliestUnansweredAt is null',
      );
    }
    next = {
      ...obligation,
      revision: obligation.revision + 1,
      lifecycleState: 'OPEN_UNSCHEDULED',
      deadlineStatus: 'UNKNOWN',
      dueAt: null,
      breachWarningAt: null,
      deadlineUnknownReason: 'POLICY_UNCONFIGURED',
    };
    requiresDeadlineRecompute = true;
  }

  const event: AttentionDomainEvent = {
    eventKind: 'ReconciliationResolved',
    obligationId: obligation.obligationId,
    workspaceId: obligation.workspaceId,
    cycleId: obligation.cycleId,
    connectionId: evidence.connectionId,
    receiptId: evidence.receiptId,
    envelopeId: evidence.envelopeId,
    occurredAt: null,
    sourceSequence: `reconciliation_event:${evidence.eventId}:${evidence.sourceSequence}`,
    actorAuthority: 'authorized_operator',
    actorId: input.actorId,
    reasonCode: DISPOSITION_REASON_CODES[disposition],
    staleRelativeToWatermark: false,
  };

  return { obligation: next, events: [event], requiresDeadlineRecompute };
}

/** Deterministic evaluation of BREACHING status against `asOf`. */
export function evaluateEffectiveLifecycleState(
  obligation: Pick<AttentionObligation, 'lifecycleState' | 'deadlineStatus' | 'dueAt'>,
  asOfIso: string,
): AttentionLifecycleState {
  const asOfMs = parseStrictIsoInstantMs(asOfIso)!;
  if (
    obligation.lifecycleState === 'OPEN_SCHEDULED' &&
    obligation.deadlineStatus === 'COMPUTED' &&
    obligation.dueAt !== null
  ) {
    if (asOfMs >= parseStrictIsoInstantMs(obligation.dueAt)!) {
      return 'BREACHING';
    }
  }
  return obligation.lifecycleState;
}

export interface AttentionManagerExceptionProjection {
  readonly attentionBreaching: boolean;
  readonly attentionReconciliationRequired: boolean;
}

/**
 * Pure projection of eligible lead-scoped Attention obligations into Manager Exception flags.
 *
 * Eligibility authority & guardrails:
 *   - Source authority: persisted `attention_obligation` rows (never a second exception authority).
 *   - I-01 / I-07: Only `scope_kind = 'lead'` obligations bound to `leadId` project onto a Lead;
 *     `unlinked_conversation` rows are excluded rather than collapsed into Lead identity.
 *   - I-08: `UNKNOWN` or `OPEN_UNSCHEDULED` obligations without a computed dueAt never project as
 *     breaching; `CLOSED_HUMAN` and `CLOSED_ARCHIVED` never project as active breaches or pending
 *     reconciliation.
 *   - OPEN: CE-1 — see ADR-001 (operational observation only; never mutates Lead state or resolves).
 */
export function evaluateLeadAttentionExceptionFlags(
  leadId: string,
  obligations: readonly Pick<
    AttentionObligation,
    'leadScope' | 'lifecycleState' | 'deadlineStatus' | 'dueAt'
  >[],
  asOfIso: string,
): AttentionManagerExceptionProjection {
  let attentionBreaching = false;
  let attentionReconciliationRequired = false;

  for (const ob of obligations) {
    if (ob.leadScope.kind !== 'lead' || ob.leadScope.effectiveLeadId !== leadId) {
      continue;
    }
    if (!isActiveAttentionState(ob.lifecycleState)) {
      continue;
    }
    if (ob.deadlineStatus === 'RECONCILIATION_REQUIRED') {
      attentionReconciliationRequired = true;
    }
    if (evaluateEffectiveLifecycleState(ob, asOfIso) === 'BREACHING') {
      attentionBreaching = true;
    }
  }

  return { attentionBreaching, attentionReconciliationRequired };
}
