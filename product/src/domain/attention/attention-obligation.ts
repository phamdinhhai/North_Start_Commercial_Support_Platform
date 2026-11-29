/**
 * R4.16.4 Native Conversation Attention — Lifecycle Transitions & Monotonic Watermarks.
 *
 * Scope: NCB-ATT-01 (operational conversation-attention projection).
 * Guardrails:
 *   - I-03 / I-04: Bot/AI/system receipts and archive toggles never prove human closure
 *     or mutate Commercial State.
 *   - I-05: Every transition returns an immutable next projection + append-only domain event(s).
 *   - I-08 / I-12: Chronology gaps and unsequenced ties surface explicit UNKNOWN.
 *   - OPEN: CE-1 — see ADR-001 (never mutates lead.status or ownership).
 */

import {
  AttentionDomainError,
  assertNonEmptyToken,
  parseStrictIsoInstantMs,
  serializeConversationRef,
  type AttentionDomainEvent,
  type AttentionObligation,
  type AttentionTransitionResult,
  type VerifiedReceiptEvidence,
} from './attention-types';

export * from './attention-types';
export {
  archiveAttentionObligation,
  reopenAttentionObligation,
  reconcileAttentionAssociationScope,
  evaluateEffectiveLifecycleState,
} from './attention-actions';

function compareSequence(a: string | null, b: string | null): number | null {
  if (a === null || b === null || a === b) return null;
  if (/^\d+$/.test(a) && /^\d+$/.test(b)) {
    const ai = BigInt(a);
    const bi = BigInt(b);
    return ai > bi ? 1 : ai < bi ? -1 : 0;
  }
  return a > b ? 1 : -1;
}

function assertEvidenceScopeMatch(
  obligation: AttentionObligation,
  evidence: VerifiedReceiptEvidence,
): void {
  const refKey = serializeConversationRef(evidence.conversationRef);
  if (
    evidence.conversationRef.workspaceId !== obligation.workspaceId ||
    refKey !== obligation.conversationRefKey ||
    evidence.leadScope.key !== obligation.leadScope.key
  ) {
    throw new AttentionDomainError(
      'EVIDENCE_UNTRUSTED',
      'Receipt evidence does not match obligation workspace, ConversationRef, and LeadScope',
    );
  }
}

function maxIsoInstant(a: string | null, b: string | null): string | null {
  if (a === null) return b;
  if (b === null) return a;
  return parseStrictIsoInstantMs(a)! >= parseStrictIsoInstantMs(b)! ? a : b;
}

function minIsoInstant(a: string | null, b: string | null): string | null {
  if (a === null) return b;
  if (b === null) return a;
  return parseStrictIsoInstantMs(a)! <= parseStrictIsoInstantMs(b)! ? a : b;
}

function buildReceiptEvent(
  eventKind: AttentionDomainEvent['eventKind'],
  obligation: AttentionObligation,
  evidence: VerifiedReceiptEvidence,
  actorAuthority: AttentionDomainEvent['actorAuthority'],
  actorId: string | null,
  reasonCode: string | null,
  staleRelativeToWatermark: boolean,
): AttentionDomainEvent {
  return {
    eventKind,
    obligationId: obligation.obligationId,
    workspaceId: obligation.workspaceId,
    cycleId: obligation.cycleId,
    connectionId: evidence.conversationRef.connectionId,
    receiptId: evidence.receiptId,
    envelopeId: evidence.envelopeId,
    occurredAt: evidence.occurredAt,
    sourceSequence: evidence.sourceSequence,
    actorAuthority,
    actorId,
    reasonCode,
    staleRelativeToWatermark,
  };
}

/** Observe a server-verified inbound customer receipt. */
export function observeCustomerInbound(input: {
  readonly existing: AttentionObligation | null;
  readonly obligationId: string;
  readonly cycleId: string;
  readonly evidence: VerifiedReceiptEvidence;
}): AttentionTransitionResult {
  const { existing, evidence } = input;
  if (evidence.speaker !== 'customer' || evidence.lifecycle !== 'upsert-observed') {
    throw new AttentionDomainError(
      'EVIDENCE_UNTRUSTED',
      'Inbound observation requires verified customer speaker and upsert-observed lifecycle',
    );
  }

  const conversationRefKey = serializeConversationRef(evidence.conversationRef);
  const occurredMs = parseStrictIsoInstantMs(evidence.occurredAt);

  if (existing === null) {
    const obligation: AttentionObligation = {
      obligationId: assertNonEmptyToken(input.obligationId, 'obligationId'),
      workspaceId: evidence.conversationRef.workspaceId,
      conversationRef: evidence.conversationRef,
      conversationRefKey,
      leadScope: evidence.leadScope,
      cycleId: assertNonEmptyToken(input.cycleId, 'cycleId'),
      cycleNo: 1,
      revision: 1,
      lifecycleState: 'OPEN_UNSCHEDULED',
      chronologyStatus: occurredMs === null ? 'UNKNOWN' : 'ORDERED',
      lastHumanCloseAt: null,
      earliestUnansweredAt: evidence.occurredAt,
      latestTrustedInboundAt: evidence.occurredAt,
      latestSourceSequence: evidence.sourceSequence,
      policySnapshotId: null,
      policyRevision: null,
      deadlineStatus: 'UNKNOWN',
      dueAt: null,
      breachWarningAt: null,
      deadlineUnknownReason: occurredMs === null ? 'OCCURRED_AT_UNKNOWN' : 'POLICY_UNCONFIGURED',
      isSynthetic: evidence.isSynthetic,
    };
    const event = buildReceiptEvent(
      'InboundObserved',
      obligation,
      evidence,
      'verified_customer_receipt',
      null,
      occurredMs === null ? 'OCCURRED_AT_UNKNOWN' : null,
      false,
    );
    return { obligation, events: [event], requiresDeadlineRecompute: occurredMs !== null };
  }

  assertEvidenceScopeMatch(existing, evidence);
  const closeMs = parseStrictIsoInstantMs(existing.lastHumanCloseAt);

  // Rule 1: Stale inbound strictly older than lastHumanCloseAt.
  if (occurredMs !== null && closeMs !== null && occurredMs < closeMs) {
    const next: AttentionObligation = { ...existing, revision: existing.revision + 1 };
    const event = buildReceiptEvent(
      'InboundObserved',
      next,
      evidence,
      'verified_customer_receipt',
      null,
      'STALE_RELATIVE_TO_WATERMARK',
      true,
    );
    return { obligation: next, events: [event], requiresDeadlineRecompute: false };
  }

  // Rule 4: Equal timestamp tie against lastHumanCloseAt.
  if (occurredMs !== null && closeMs !== null && occurredMs === closeMs) {
    const seqCmp = compareSequence(evidence.sourceSequence, existing.latestSourceSequence);
    if (seqCmp === null) {
      const next: AttentionObligation = {
        ...existing,
        revision: existing.revision + 1,
        lifecycleState: 'UNKNOWN',
        chronologyStatus: 'UNKNOWN',
        latestTrustedInboundAt: maxIsoInstant(existing.latestTrustedInboundAt, evidence.occurredAt),
        deadlineStatus: 'UNKNOWN',
        dueAt: null,
        breachWarningAt: null,
        deadlineUnknownReason: 'CHRONOLOGY_UNKNOWN',
      };
      const event = buildReceiptEvent(
        'InboundObserved',
        next,
        evidence,
        'verified_customer_receipt',
        null,
        'CHRONOLOGY_TIE_UNKNOWN',
        false,
      );
      return { obligation: next, events: [event], requiresDeadlineRecompute: false };
    }
    if (seqCmp < 0) {
      const next: AttentionObligation = { ...existing, revision: existing.revision + 1 };
      const event = buildReceiptEvent(
        'InboundObserved',
        next,
        evidence,
        'verified_customer_receipt',
        null,
        'STALE_RELATIVE_TO_WATERMARK',
        true,
      );
      return { obligation: next, events: [event], requiresDeadlineRecompute: false };
    }
  }

  const isNewCycle =
    existing.lifecycleState === 'CLOSED_HUMAN' || existing.lifecycleState === 'CLOSED_ARCHIVED';
  const nextCycleId = isNewCycle ? assertNonEmptyToken(input.cycleId, 'cycleId') : existing.cycleId;
  const nextCycleNo = isNewCycle ? existing.cycleNo + 1 : existing.cycleNo;

  const nextEarliest = isNewCycle
    ? evidence.occurredAt
    : minIsoInstant(existing.earliestUnansweredAt, evidence.occurredAt);
  const nextLatest = isNewCycle
    ? evidence.occurredAt
    : maxIsoInstant(existing.latestTrustedInboundAt, evidence.occurredAt);

  const earliestMovedEarlier =
    !isNewCycle &&
    occurredMs !== null &&
    existing.earliestUnansweredAt !== null &&
    occurredMs < parseStrictIsoInstantMs(existing.earliestUnansweredAt)!;

  const chronologyUnknown =
    occurredMs === null || (!isNewCycle && existing.chronologyStatus === 'UNKNOWN');

  const next: AttentionObligation = {
    ...existing,
    cycleId: nextCycleId,
    cycleNo: nextCycleNo,
    revision: existing.revision + 1,
    lifecycleState: isNewCycle ? 'OPEN_UNSCHEDULED' : existing.lifecycleState,
    chronologyStatus: chronologyUnknown ? 'UNKNOWN' : 'ORDERED',
    earliestUnansweredAt: nextEarliest,
    latestTrustedInboundAt: nextLatest,
    latestSourceSequence: evidence.sourceSequence ?? existing.latestSourceSequence,
    deadlineStatus:
      existing.deadlineStatus === 'RECONCILIATION_REQUIRED'
        ? 'RECONCILIATION_REQUIRED'
        : chronologyUnknown || isNewCycle
          ? 'UNKNOWN'
          : existing.deadlineStatus,
    dueAt:
      existing.deadlineStatus === 'RECONCILIATION_REQUIRED' || chronologyUnknown || isNewCycle
        ? null
        : existing.dueAt,
    breachWarningAt:
      existing.deadlineStatus === 'RECONCILIATION_REQUIRED' || chronologyUnknown || isNewCycle
        ? null
        : existing.breachWarningAt,
    deadlineUnknownReason:
      existing.deadlineStatus === 'RECONCILIATION_REQUIRED'
        ? existing.deadlineUnknownReason
        : occurredMs === null
          ? 'OCCURRED_AT_UNKNOWN'
          : chronologyUnknown
            ? existing.deadlineUnknownReason ?? 'CHRONOLOGY_UNKNOWN'
            : isNewCycle
              ? 'POLICY_UNCONFIGURED'
              : existing.deadlineUnknownReason,
  };

  const event = buildReceiptEvent(
    'InboundObserved',
    next,
    evidence,
    'verified_customer_receipt',
    null,
    occurredMs === null ? 'OCCURRED_AT_UNKNOWN' : null,
    false,
  );

  return {
    obligation: next,
    events: [event],
    requiresDeadlineRecompute: !chronologyUnknown && (isNewCycle || earliestMovedEarlier),
  };
}

/** Observe a verified staff/human outbound response receipt. */
export function observeHumanResponse(input: {
  readonly obligation: AttentionObligation;
  readonly evidence: VerifiedReceiptEvidence;
  readonly actorId: string | null;
  readonly requireClosure?: boolean;
}): AttentionTransitionResult {
  const { obligation, evidence } = input;
  if (evidence.speaker !== 'staff' || evidence.lifecycle !== 'upsert-observed') {
    throw new AttentionDomainError(
      'EVIDENCE_UNTRUSTED',
      'Human closure requires a verified staff receipt with upsert-observed lifecycle',
    );
  }
  assertEvidenceScopeMatch(obligation, evidence);

  const responseMs = parseStrictIsoInstantMs(evidence.occurredAt);
  if (responseMs === null) {
    if (input.requireClosure) {
      throw new AttentionDomainError(
        'CHRONOLOGY_UNKNOWN',
        'Cannot prove human response ordering when receipt occurredAt is null',
      );
    }
    const next: AttentionObligation = {
      ...obligation,
      revision: obligation.revision + 1,
      lifecycleState: 'UNKNOWN',
      chronologyStatus: 'UNKNOWN',
      deadlineStatus: 'UNKNOWN',
      dueAt: null,
      breachWarningAt: null,
      deadlineUnknownReason: 'OCCURRED_AT_UNKNOWN',
    };
    const event = buildReceiptEvent(
      'HumanResponseObserved',
      next,
      evidence,
      'verified_staff_receipt',
      input.actorId,
      'OCCURRED_AT_UNKNOWN_NON_CLOSING',
      false,
    );
    return { obligation: next, events: [event], requiresDeadlineRecompute: false };
  }

  const priorCloseMs = parseStrictIsoInstantMs(obligation.lastHumanCloseAt);
  const nextCloseAt =
    priorCloseMs === null || responseMs > priorCloseMs
      ? evidence.occurredAt!
      : obligation.lastHumanCloseAt!;

  const latestInboundMs = parseStrictIsoInstantMs(obligation.latestTrustedInboundAt);
  const inboundChronologyUnknown =
    latestInboundMs === null ||
    obligation.chronologyStatus === 'UNKNOWN' ||
    obligation.deadlineUnknownReason === 'OCCURRED_AT_UNKNOWN';

  // A closure requires a trusted, ordered inbound watermark. When chronologyStatus is
  // UNKNOWN or latestTrustedInboundAt is null / OCCURRED_AT_UNKNOWN, fail closed:
  // explicit close throws CHRONOLOGY_UNKNOWN; passive observation records the event
  // without closing and surfaces explicit UNKNOWN (I-08).
  if (inboundChronologyUnknown) {
    if (input.requireClosure) {
      throw new AttentionDomainError(
        'CHRONOLOGY_UNKNOWN',
        'Cannot prove human response ordering when inbound chronology is UNKNOWN',
      );
    }
    const next: AttentionObligation = {
      ...obligation,
      revision: obligation.revision + 1,
      lifecycleState: 'UNKNOWN',
      chronologyStatus: 'UNKNOWN',
      lastHumanCloseAt: nextCloseAt,
      deadlineStatus: 'UNKNOWN',
      dueAt: null,
      breachWarningAt: null,
      deadlineUnknownReason:
        obligation.deadlineUnknownReason === 'OCCURRED_AT_UNKNOWN'
          ? 'OCCURRED_AT_UNKNOWN'
          : 'CHRONOLOGY_UNKNOWN',
    };
    const event = buildReceiptEvent(
      'HumanResponseObserved',
      next,
      evidence,
      'verified_staff_receipt',
      input.actorId,
      'CHRONOLOGY_UNKNOWN_NON_CLOSING',
      priorCloseMs !== null && responseMs < priorCloseMs,
    );
    return { obligation: next, events: [event], requiresDeadlineRecompute: false };
  }

  // Rule 3: Delayed human response older than latest unanswered inbound cannot close.
  if (latestInboundMs !== null && responseMs < latestInboundMs) {
    if (input.requireClosure) {
      throw new AttentionDomainError(
        'STALE_EVENT',
        'Human response occurredAt is older than latestTrustedInboundAt',
      );
    }
    const next: AttentionObligation = {
      ...obligation,
      revision: obligation.revision + 1,
      lastHumanCloseAt: nextCloseAt,
      earliestUnansweredAt: obligation.latestTrustedInboundAt,
    };
    const event = buildReceiptEvent(
      'HumanResponseObserved',
      next,
      evidence,
      'verified_staff_receipt',
      input.actorId,
      'DELAYED_RESPONSE_INBOUND_STILL_OPEN',
      priorCloseMs !== null && responseMs < priorCloseMs,
    );
    return {
      obligation: next,
      events: [event],
      requiresDeadlineRecompute: obligation.deadlineStatus !== 'RECONCILIATION_REQUIRED',
    };
  }

  // Rule 4: Equal timestamp tie requires deterministic sequence ordering.
  if (latestInboundMs !== null && responseMs === latestInboundMs) {
    const seqCmp = compareSequence(evidence.sourceSequence, obligation.latestSourceSequence);
    if (seqCmp === null) {
      if (input.requireClosure) {
        throw new AttentionDomainError(
          'CHRONOLOGY_UNKNOWN',
          'Equal inbound and human response timestamps without deterministic source sequence',
        );
      }
      const next: AttentionObligation = {
        ...obligation,
        revision: obligation.revision + 1,
        lifecycleState: 'UNKNOWN',
        chronologyStatus: 'UNKNOWN',
        deadlineStatus: 'UNKNOWN',
        dueAt: null,
        breachWarningAt: null,
        deadlineUnknownReason: 'CHRONOLOGY_UNKNOWN',
      };
      const event = buildReceiptEvent(
        'HumanResponseObserved',
        next,
        evidence,
        'verified_staff_receipt',
        input.actorId,
        'CHRONOLOGY_TIE_UNKNOWN',
        false,
      );
      return { obligation: next, events: [event], requiresDeadlineRecompute: false };
    }
    if (seqCmp < 0) {
      if (input.requireClosure) {
        throw new AttentionDomainError(
          'STALE_EVENT',
          'Human response sequence precedes latestTrustedInboundAt sequence',
        );
      }
      const next: AttentionObligation = {
        ...obligation,
        revision: obligation.revision + 1,
        lastHumanCloseAt: nextCloseAt,
      };
      const event = buildReceiptEvent(
        'HumanResponseObserved',
        next,
        evidence,
        'verified_staff_receipt',
        input.actorId,
        'DELAYED_RESPONSE_INBOUND_STILL_OPEN',
        false,
      );
      return { obligation: next, events: [event], requiresDeadlineRecompute: false };
    }
  }

  const next: AttentionObligation = {
    ...obligation,
    revision: obligation.revision + 1,
    lifecycleState: 'CLOSED_HUMAN',
    chronologyStatus: 'ORDERED',
    lastHumanCloseAt: nextCloseAt,
    earliestUnansweredAt: null,
    latestSourceSequence: evidence.sourceSequence ?? obligation.latestSourceSequence,
    deadlineStatus: 'NOT_APPLICABLE',
    dueAt: null,
    breachWarningAt: null,
    deadlineUnknownReason: null,
  };
  const event = buildReceiptEvent(
    'HumanResponseObserved',
    next,
    evidence,
    'verified_staff_receipt',
    input.actorId,
    null,
    false,
  );
  return { obligation: next, events: [event], requiresDeadlineRecompute: false };
}

/** Rule 5: Bot/system responses are audited only; never close or advance lastHumanCloseAt (I-03). */
export function observeBotResponse(input: {
  readonly obligation: AttentionObligation;
  readonly evidence: VerifiedReceiptEvidence;
}): AttentionTransitionResult {
  const { obligation, evidence } = input;
  if (evidence.speaker !== 'bot' || evidence.lifecycle !== 'upsert-observed') {
    throw new AttentionDomainError(
      'EVIDENCE_UNTRUSTED',
      'Bot observation requires verified bot speaker and upsert-observed lifecycle',
    );
  }
  assertEvidenceScopeMatch(obligation, evidence);
  parseStrictIsoInstantMs(evidence.occurredAt);

  const next: AttentionObligation = { ...obligation, revision: obligation.revision + 1 };
  const event = buildReceiptEvent(
    'BotResponseObserved',
    next,
    evidence,
    'verified_bot_receipt',
    null,
    'BOT_NON_CLOSING',
    false,
  );
  return { obligation: next, events: [event], requiresDeadlineRecompute: false };
}
