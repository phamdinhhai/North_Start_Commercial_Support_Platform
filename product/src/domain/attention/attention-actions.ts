/**
 * R4.16.4 Native Conversation Attention — Archive, Reopen, and Effective-State Helpers.
 *
 * Guardrails:
 *   - ATT-POL-04: archive changes queue visibility ONLY; never advances lastHumanCloseAt.
 *   - I-05: returns immutable next projection + append-only domain event.
 */

import {
  AttentionDomainError,
  assertNonEmptyToken,
  parseStrictIsoInstantMs,
  type AttentionDomainEvent,
  type AttentionLifecycleState,
  type AttentionObligation,
  type AttentionTransitionResult,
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

/** Deterministic evaluation of BREACHING status against `asOf`. */
export function evaluateEffectiveLifecycleState(
  obligation: AttentionObligation,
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
