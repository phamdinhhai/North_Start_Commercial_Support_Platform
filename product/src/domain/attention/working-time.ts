/**
 * R4.16.4 Native Conversation Attention — Working-Time Calendar & Deadline Computation.
 *
 * Scope: Proposal-approved bounded semantics for NCB-ATT-02 (policy-gated).
 * Guardrails:
 *   - Pure domain module (zero imports from ports, application, infra, api, @nestjs, pg).
 *   - Outside-hours inbound ALWAYS retains an active obligation; working-time calendars
 *     affect ONLY when the SLA clock starts ticking (ATT-06, Fixture C-05).
 *   - Walk budget bounded at 366 local calendar days -> UNKNOWN (EMPTY_WORKING_SCHEDULE).
 *   - Invalid runtime timezone NEVER throws on inbound intake -> UNKNOWN (INVALID_TIMEZONE).
 */

import {
  parseStrictIsoInstantMs,
  type AttentionDomainEvent,
  type AttentionLifecycleState,
  type AttentionObligation,
  type DeadlineStatus,
  type DeadlineUnknownReason,
} from './attention-types';
import {
  resolveBreachWarningElapsedSeconds,
  validateIanaTimezone,
  type AttentionSlaPolicySnapshot,
  type LocalTimeInterval,
} from './timezone-policy';
import {
  addDays,
  normalizedIntervalsForLocalDate,
  projectDayIntervalsToUtc,
  resolveLocalWallClock,
  toLocalDateTimeParts,
  type LocalDateParts,
} from './wall-clock';

export { resolveLocalWallClock, normalizedIntervalsForLocalDate };

export const MAX_CALENDAR_WALK_DAYS = 366;

export interface DeadlineComputationResult {
  readonly deadlineStatus: DeadlineStatus;
  readonly dueAt: string | null;
  readonly breachWarningAt: string | null;
  readonly unknownReason: DeadlineUnknownReason | null;
  readonly effectiveStartAt: string | null;
}

function unknownResult(reason: DeadlineUnknownReason): DeadlineComputationResult {
  return {
    deadlineStatus: 'UNKNOWN',
    dueAt: null,
    breachWarningAt: null,
    unknownReason: reason,
    effectiveStartAt: null,
  };
}

/**
 * Compute deterministic SLA deadline (`dueAt` and `breachWarningAt`) for an inbound start instant
 * under a supplied `AttentionSlaPolicySnapshot`.
 * Never throws on invalid runtime timezone or DST ambiguity — surfaces honest `UNKNOWN`.
 */
export function computeAttentionDeadline(input: {
  readonly startInstantIso: string | null;
  readonly policy: AttentionSlaPolicySnapshot | null;
  readonly isSubsequentResponse?: boolean;
}): DeadlineComputationResult {
  const { startInstantIso, policy } = input;
  if (startInstantIso === null) return unknownResult('OCCURRED_AT_UNKNOWN');

  const startMs = parseStrictIsoInstantMs(startInstantIso)!;
  if (policy === null) return unknownResult('POLICY_UNCONFIGURED');
  if (!policy.enabled) return unknownResult('POLICY_DISABLED');

  const tzCheck = validateIanaTimezone(policy.ianaTimezone);
  if (!tzCheck.valid) return unknownResult('INVALID_TIMEZONE');

  // ATT-POL-01: assignee_working_time requires an assignee calendar (not in minimal slice);
  // fail closed to UNKNOWN rather than silently substituting workspace hours.
  if (policy.clockMode === 'assignee_working_time') {
    return unknownResult('ASSIGNEE_CLOCK_UNAVAILABLE');
  }

  const targetSeconds =
    input.isSubsequentResponse &&
    policy.nextResponseMode !== 'none' &&
    policy.nextResponseTargetSeconds !== null
      ? policy.nextResponseTargetSeconds
      : policy.firstResponseTargetSeconds;

  const targetMs = targetSeconds * 1000;
  const warningTargetMs = resolveBreachWarningElapsedSeconds(policy, targetSeconds) * 1000;

  if (policy.clockMode === 'elapsed') {
    return {
      deadlineStatus: 'COMPUTED',
      dueAt: new Date(startMs + targetMs).toISOString(),
      breachWarningAt: new Date(startMs + warningTargetMs).toISOString(),
      unknownReason: null,
      effectiveStartAt: new Date(startMs).toISOString(),
    };
  }

  const holidayMap = new Map<string, readonly LocalTimeInterval[]>();
  for (const h of policy.holidayOverrides) {
    holidayMap.set(h.date, h.intervals);
  }

  const startLocal = toLocalDateTimeParts(startMs, tzCheck.canonicalTimezone);
  const startDate: LocalDateParts = {
    year: startLocal.year,
    month: startLocal.month,
    day: startLocal.day,
  };

  let remainingTargetMs = targetMs;
  let remainingWarningMs = warningTargetMs;
  let effectiveStartMs: number | null = null;
  let warningAtMs: number | null = null;
  let dueAtMs: number | null = null;

  for (let dayOffset = 0; dayOffset < MAX_CALENDAR_WALK_DAYS; dayOffset++) {
    const cursorDate = addDays(startDate, dayOffset);
    const localIntervals = normalizedIntervalsForLocalDate(cursorDate, policy, holidayMap);
    if (localIntervals.length === 0) continue;

    const projected = projectDayIntervalsToUtc(
      cursorDate,
      localIntervals,
      tzCheck.canonicalTimezone,
      policy.dstAmbiguityPolicy,
    );
    if (!projected.ok) return unknownResult(projected.reason);

    for (const interval of projected.intervals) {
      if (interval.endMs <= startMs) continue;
      const windowStart = Math.max(interval.startMs, startMs);
      const availableMs = interval.endMs - windowStart;
      if (availableMs <= 0) continue;

      if (effectiveStartMs === null) effectiveStartMs = windowStart;

      if (warningAtMs === null) {
        if (remainingWarningMs <= availableMs) {
          warningAtMs = windowStart + remainingWarningMs;
          remainingWarningMs = 0;
        } else {
          remainingWarningMs -= availableMs;
        }
      }

      if (remainingTargetMs <= availableMs) {
        dueAtMs = windowStart + remainingTargetMs;
        remainingTargetMs = 0;
        break;
      } else {
        remainingTargetMs -= availableMs;
      }
    }

    if (dueAtMs !== null) break;
  }

  if (dueAtMs === null || effectiveStartMs === null) {
    return unknownResult('EMPTY_WORKING_SCHEDULE');
  }

  return {
    deadlineStatus: 'COMPUTED',
    dueAt: new Date(dueAtMs).toISOString(),
    breachWarningAt: new Date(warningAtMs ?? dueAtMs).toISOString(),
    unknownReason: null,
    effectiveStartAt: new Date(effectiveStartMs).toISOString(),
  };
}

/** Attach computed deadline metadata onto an open AttentionObligation and emit DeadlineComputed. */
export function applyComputedDeadline(input: {
  readonly obligation: AttentionObligation;
  readonly policy: AttentionSlaPolicySnapshot | null;
  readonly asOfIso: string;
}): { readonly obligation: AttentionObligation; readonly events: readonly AttentionDomainEvent[] } {
  const { obligation, policy, asOfIso } = input;
  if (
    obligation.lifecycleState === 'CLOSED_HUMAN' ||
    obligation.lifecycleState === 'CLOSED_ARCHIVED' ||
    obligation.deadlineStatus === 'RECONCILIATION_REQUIRED'
  ) {
    return { obligation, events: [] };
  }

  if (obligation.chronologyStatus === 'UNKNOWN') {
    const next: AttentionObligation = {
      ...obligation,
      revision: obligation.revision + 1,
      lifecycleState: 'UNKNOWN',
      deadlineStatus: 'UNKNOWN',
      dueAt: null,
      breachWarningAt: null,
      deadlineUnknownReason: obligation.deadlineUnknownReason ?? 'CHRONOLOGY_UNKNOWN',
    };
    return { obligation: next, events: [] };
  }

  const computed = computeAttentionDeadline({
    startInstantIso: obligation.earliestUnansweredAt,
    policy,
  });

  const asOfMs = parseStrictIsoInstantMs(asOfIso)!;
  let nextLifecycle: AttentionLifecycleState;
  if (computed.deadlineStatus === 'COMPUTED' && computed.dueAt !== null) {
    const dueMs = parseStrictIsoInstantMs(computed.dueAt)!;
    nextLifecycle = asOfMs >= dueMs ? 'BREACHING' : 'OPEN_SCHEDULED';
  } else {
    nextLifecycle = 'OPEN_UNSCHEDULED';
  }

  const next: AttentionObligation = {
    ...obligation,
    revision: obligation.revision + 1,
    lifecycleState: nextLifecycle,
    policySnapshotId: policy?.snapshotId ?? obligation.policySnapshotId,
    policyRevision: policy?.policyRevision ?? obligation.policyRevision,
    deadlineStatus: computed.deadlineStatus,
    dueAt: computed.dueAt,
    breachWarningAt: computed.breachWarningAt,
    deadlineUnknownReason: computed.unknownReason,
  };

  const event: AttentionDomainEvent = {
    eventKind: 'DeadlineComputed',
    obligationId: next.obligationId,
    workspaceId: next.workspaceId,
    cycleId: next.cycleId,
    connectionId: next.conversationRef.connectionId,
    receiptId: null,
    envelopeId: null,
    occurredAt: computed.dueAt,
    sourceSequence: null,
    actorAuthority: 'system_policy',
    actorId: null,
    reasonCode: computed.unknownReason ?? 'DEADLINE_COMPUTED',
    staleRelativeToWatermark: false,
  };

  return { obligation: next, events: [event] };
}
