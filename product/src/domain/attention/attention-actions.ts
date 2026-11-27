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
  return { obligation: next, events: [event], requiresDeadlineRecompute: nextState !== 'UNKNOWN' };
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
