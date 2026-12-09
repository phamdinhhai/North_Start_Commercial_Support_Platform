/**
 * R4.16.4 Native Conversation Attention — Timezone Validation & SLA Policy Snapshot Types.
 *
 * Scope: Proposal-approved bounded semantics for NCB-ATT-02 (policy-gated).
 * Guardrails:
 *   - Policy choices ATT-POL-01..05 are NOT canonical; callers must explicitly supply a
 *     validated PolicySnapshot. Unconfigured/disabled policies fail closed to UNKNOWN.
 *   - Dual-layer POSIX sign-inversion defense: rejects offset literals (`+07:00`, `UTC+7`,
 *     `GMT-7`) and `Etc/GMT*` zones that invert sign in PostgreSQL `AT TIME ZONE`.
 *   - I-08 / I-12: invalid runtime timezone never throws away inbound obligations; callers
 *     surface `deadlineStatus = "UNKNOWN"` (`INVALID_TIMEZONE`).
 */

import {
  AttentionDomainError,
  type AttentionDomainEvent,
  type AttentionObligation,
  type DeadlineStatus,
  type DeadlineUnknownReason,
} from './attention-obligation';

/** Policy enums (governed by Owner decisions ATT-POL-01..05; never treated as canonical). */
export type AttentionClockMode =
  | 'workspace_working_time'
  | 'assignee_working_time'
  | 'elapsed';

export type AttentionRevisionStrategy =
  | 'freeze_snapshot'
  | 'recompute_in_place'
  | 'conflict_manual_review';

export type AttentionDstAmbiguityPolicy =
  | 'reject_unknown'
  | 'earlier_instant'
  | 'later_instant';

/** Guardrail ATT-POL-04: archive is strictly lifecycle_only (never human-reply equivalent). */
export type AttentionArchivePolicy = 'lifecycle_only';

export type AttentionNextResponseMode =
  | 'none'
  | 'after_each_human_reply'
  | 'once_per_cycle';

/** Day-of-week ISO numbering: 1 = Monday .. 7 = Sunday. */
export type IsoWeekday = 1 | 2 | 3 | 4 | 5 | 6 | 7;

/**
 * Local minute-of-day interval.
 * Standard same-day interval: `0 <= startMinute < endMinute <= 1440`.
 * Overnight interval: `0 <= startMinute <= 1439`, `1 <= endMinute <= 1439`, `startMinute > endMinute`
 * (normalized into `[startMinute, 1440)` on day D and `[0, endMinute)` on day D+1).
 */
export interface LocalTimeInterval {
  readonly startMinute: number;
  readonly endMinute: number;
}

export interface HolidayOverride {
  /** YYYY-MM-DD in workspace local calendar. */
  readonly date: string;
  /** Empty array = closed all day; otherwise overrides weekly schedule for this local date. */
  readonly intervals: readonly LocalTimeInterval[];
}

export interface AttentionSlaPolicySnapshot {
  readonly snapshotId: string;
  readonly policyId: string;
  readonly workspaceId: string;
  readonly policyRevision: number;
  readonly enabled: boolean;
  readonly clockMode: AttentionClockMode;
  readonly revisionStrategy: AttentionRevisionStrategy;
  readonly dstAmbiguityPolicy: AttentionDstAmbiguityPolicy;
  readonly archivePolicy: AttentionArchivePolicy;
  readonly nextResponseMode: AttentionNextResponseMode;
  /** 60..2_592_000 seconds (1 minute to 30 days). */
  readonly firstResponseTargetSeconds: number;
  readonly nextResponseTargetSeconds: number | null;
  /** 1..99 percent of target elapsed before warning (fallback when `breachWarningElapsedSeconds` is unset). */
  readonly breachWarningRatioPercent: number;
  /**
   * Optional exact elapsed-seconds warning threshold (e.g. 600s = 10m for a 900s = 15m SLA).
   * When set, takes authoritative precedence over integer `breachWarningRatioPercent` so warning
   * fires with zero rounding drift.
   */
  readonly breachWarningElapsedSeconds?: number | null;
  readonly ianaTimezone: string;
  readonly weeklySchedule: Readonly<Partial<Record<IsoWeekday, readonly LocalTimeInterval[]>>>;
  readonly holidayOverrides: readonly HolidayOverride[];
}

export type TimezoneValidationResult =
  | { readonly valid: true; readonly timezone: string; readonly canonicalTimezone: string }
  | { readonly valid: false; readonly reason: string };

const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/;
const OFFSET_LITERAL_RE = /^(?:[+-]\d|(?:UTC|GMT|UCT)[+-]|\d{1,2}:\d{2})/i;
const ETC_GMT_RE = /^Etc\/GMT/i;
const DATE_YMD_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function isCalendarValidYmd(value: string): boolean {
  const m = DATE_YMD_RE.exec(value);
  if (!m) return false;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const probe = new Date(Date.UTC(year, month - 1, day));
  return (
    probe.getUTCFullYear() === year &&
    probe.getUTCMonth() + 1 === month &&
    probe.getUTCDate() === day
  );
}

/** Known IANA canonicalization map across Node 22 ICU (CLDR) and PostgreSQL 16 IANA tzdb. */
const EXPLICIT_IANA_ALIASES: Readonly<Record<string, string>> = Object.freeze({
  UTC: 'UTC',
  'Etc/UTC': 'UTC',
  'Asia/Saigon': 'Asia/Ho_Chi_Minh',
  'Asia/Ho_Chi_Minh': 'Asia/Ho_Chi_Minh',
});

let cachedSupportedTimezones: ReadonlySet<string> | null = null;

function getSupportedTimezones(): ReadonlySet<string> {
  if (cachedSupportedTimezones === null) {
    const supported = new Set<string>(Intl.supportedValuesOf('timeZone'));
    supported.add('UTC');
    cachedSupportedTimezones = supported;
  }
  return cachedSupportedTimezones;
}

/**
 * Validate an IANA timezone identifier in Node 22 ICU with strict POSIX sign-inversion defense.
 * Rejects empty strings, control chars, `+07:00`, `UTC+7`, `GMT-7`, `Etc/GMT*`, and unknown zones.
 * Accepts canonical IANA identifiers (e.g. `Asia/Ho_Chi_Minh`, `America/New_York`, `UTC`) and
 * IANA links whose ICU-resolved canonical target is in `Intl.supportedValuesOf("timeZone")`.
 */
export function validateIanaTimezone(raw: unknown): TimezoneValidationResult {
  if (typeof raw !== 'string') {
    return { valid: false, reason: 'TIMEZONE_NOT_STRING' };
  }
  const tz = raw.trim();
  if (tz.length === 0 || tz !== raw || CONTROL_CHAR_RE.test(tz) || tz.length > 64) {
    return { valid: false, reason: 'TIMEZONE_MALFORMED' };
  }
  if (OFFSET_LITERAL_RE.test(tz)) {
    return { valid: false, reason: 'POSIX_OFFSET_FORBIDDEN' };
  }
  if (ETC_GMT_RE.test(tz)) {
    return { valid: false, reason: 'ETC_GMT_FORBIDDEN' };
  }

  let resolved: string;
  try {
    resolved = new Intl.DateTimeFormat('en-US', { timeZone: tz }).resolvedOptions().timeZone;
  } catch {
    return { valid: false, reason: 'ICU_TIMEZONE_REJECTED' };
  }

  // Reject if ICU resolved to an Etc/GMT* or offset zone.
  if (OFFSET_LITERAL_RE.test(resolved) || ETC_GMT_RE.test(resolved)) {
    return { valid: false, reason: 'ETC_GMT_FORBIDDEN' };
  }

  const supported = getSupportedTimezones();
  if (!supported.has(resolved)) {
    return { valid: false, reason: 'IANA_TIMEZONE_UNKNOWN' };
  }

  const canonical = EXPLICIT_IANA_ALIASES[tz] ?? EXPLICIT_IANA_ALIASES[resolved] ?? resolved;
  return { valid: true, timezone: tz, canonicalTimezone: canonical };
}

export function validateLocalTimeInterval(interval: LocalTimeInterval): void {
  const { startMinute, endMinute } = interval;
  if (
    !Number.isInteger(startMinute) ||
    !Number.isInteger(endMinute) ||
    startMinute < 0 ||
    startMinute > 1439 ||
    endMinute < 1 ||
    endMinute > 1440 ||
    startMinute === endMinute
  ) {
    throw new AttentionDomainError(
      'INPUT_INVALID',
      `Invalid LocalTimeInterval: [${startMinute}, ${endMinute})`,
    );
  }
  if (startMinute > endMinute && endMinute === 1440) {
    throw new AttentionDomainError('INPUT_INVALID', 'Overnight interval endMinute cannot be 1440');
  }
}

export function validatePolicySnapshot(policy: AttentionSlaPolicySnapshot): void {
  if (!Number.isInteger(policy.policyRevision) || policy.policyRevision < 1) {
    throw new AttentionDomainError('INPUT_INVALID', 'policyRevision must be an integer >= 1');
  }
  if (policy.archivePolicy !== 'lifecycle_only') {
    throw new AttentionDomainError(
      'INPUT_INVALID',
      'archivePolicy must be lifecycle_only (ATT-POL-04 guardrail)',
    );
  }
  if (
    !Number.isInteger(policy.firstResponseTargetSeconds) ||
    policy.firstResponseTargetSeconds < 60 ||
    policy.firstResponseTargetSeconds > 2_592_000
  ) {
    throw new AttentionDomainError(
      'INPUT_INVALID',
      'firstResponseTargetSeconds must be an integer in 60..2592000',
    );
  }
  if (
    policy.nextResponseTargetSeconds !== null &&
    (!Number.isInteger(policy.nextResponseTargetSeconds) ||
      policy.nextResponseTargetSeconds < 60 ||
      policy.nextResponseTargetSeconds > 2_592_000)
  ) {
    throw new AttentionDomainError(
      'INPUT_INVALID',
      'nextResponseTargetSeconds must be null or an integer in 60..2592000',
    );
  }
  if (
    !Number.isInteger(policy.breachWarningRatioPercent) ||
    policy.breachWarningRatioPercent < 1 ||
    policy.breachWarningRatioPercent > 99
  ) {
    throw new AttentionDomainError(
      'INPUT_INVALID',
      'breachWarningRatioPercent must be an integer in 1..99',
    );
  }
  if (policy.breachWarningElapsedSeconds !== undefined && policy.breachWarningElapsedSeconds !== null) {
    const minTarget =
      policy.nextResponseTargetSeconds !== null
        ? Math.min(policy.firstResponseTargetSeconds, policy.nextResponseTargetSeconds)
        : policy.firstResponseTargetSeconds;
    if (
      !Number.isInteger(policy.breachWarningElapsedSeconds) ||
      policy.breachWarningElapsedSeconds < 1 ||
      policy.breachWarningElapsedSeconds >= minTarget
    ) {
      throw new AttentionDomainError(
        'INPUT_INVALID',
        `breachWarningElapsedSeconds must be an integer in 1..${minTarget - 1}`,
      );
    }
  }

  const tzCheck = validateIanaTimezone(policy.ianaTimezone);
  if (!tzCheck.valid) {
    throw new AttentionDomainError(
      'INPUT_INVALID',
      `Invalid ianaTimezone "${policy.ianaTimezone}": ${tzCheck.reason}`,
    );
  }

  for (const dayKey of Object.keys(policy.weeklySchedule)) {
    const dayNum = Number(dayKey);
    if (!Number.isInteger(dayNum) || dayNum < 1 || dayNum > 7) {
      throw new AttentionDomainError('INPUT_INVALID', `Invalid ISO weekday key: ${dayKey}`);
    }
    const intervals = policy.weeklySchedule[dayNum as IsoWeekday] ?? [];
    for (const iv of intervals) {
      validateLocalTimeInterval(iv);
    }
  }

  const seenDates = new Set<string>();
  for (const holiday of policy.holidayOverrides) {
    if (!isCalendarValidYmd(holiday.date) || seenDates.has(holiday.date)) {
      throw new AttentionDomainError(
        'INPUT_INVALID',
        `Invalid or duplicate holiday override date: ${holiday.date}`,
      );
    }
    seenDates.add(holiday.date);
    for (const iv of holiday.intervals) {
      validateLocalTimeInterval(iv);
    }
  }
}

/**
 * Single authoritative calculation for SLA breach warning elapsed seconds (§13).
 * Uses exact `breachWarningElapsedSeconds` when configured (zero rounding drift, e.g. 600s for 10m
 * on a 900s/15m SLA); otherwise falls back to integer `breachWarningRatioPercent`.
 */
export function resolveBreachWarningElapsedSeconds(
  policy: Pick<AttentionSlaPolicySnapshot, 'breachWarningRatioPercent' | 'breachWarningElapsedSeconds'>,
  targetSeconds: number,
): number {
  if (
    typeof policy.breachWarningElapsedSeconds === 'number' &&
    Number.isInteger(policy.breachWarningElapsedSeconds) &&
    policy.breachWarningElapsedSeconds >= 1 &&
    policy.breachWarningElapsedSeconds < targetSeconds
  ) {
    return policy.breachWarningElapsedSeconds;
  }
  return Math.max(1, Math.floor((targetSeconds * policy.breachWarningRatioPercent) / 100));
}

export interface PolicyRevisionApplicationResult {
  readonly obligation: AttentionObligation;
  readonly events: readonly AttentionDomainEvent[];
  readonly recomputeRequired: boolean;
}

/**
 * Apply a new workspace SLA policy revision (R1 -> R2) to an existing open obligation.
 * Never creates a duplicate active obligation (ATT-05, Fixture C-08).
 * Follows policy.revisionStrategy (ATT-POL-02):
 *   - freeze_snapshot: open cycle retains R1 snapshot & dueAt; no mutation.
 *   - recompute_in_place: attaches R2 on the SAME obligation row and marks recomputeRequired=true.
 *   - conflict_manual_review: marks deadlineStatus=UNKNOWN (POLICY_REVISION_CONFLICT) on same row.
 */
export function applyPolicyRevisionToOpenObligation(input: {
  readonly obligation: AttentionObligation;
  readonly nextPolicy: AttentionSlaPolicySnapshot;
  readonly actorId: string | null;
}): PolicyRevisionApplicationResult {
  const { obligation, nextPolicy } = input;
  if (
    obligation.lifecycleState === 'CLOSED_HUMAN' ||
    obligation.lifecycleState === 'CLOSED_ARCHIVED' ||
    obligation.deadlineStatus === 'RECONCILIATION_REQUIRED'
  ) {
    return { obligation, events: [], recomputeRequired: false };
  }

  // First-time attachment when no policy snapshot was bound yet.
  if (obligation.policySnapshotId === null || obligation.policyRevision === null) {
    const next: AttentionObligation = {
      ...obligation,
      revision: obligation.revision + 1,
      policySnapshotId: nextPolicy.snapshotId,
      policyRevision: nextPolicy.policyRevision,
    };
    const event: AttentionDomainEvent = {
      eventKind: 'PolicySnapshotResolved',
      obligationId: obligation.obligationId,
      workspaceId: obligation.workspaceId,
      cycleId: obligation.cycleId,
      connectionId: obligation.conversationRef.connectionId,
      receiptId: null,
      envelopeId: null,
      occurredAt: null,
      sourceSequence: null,
      actorAuthority: 'system_policy',
      actorId: input.actorId,
      reasonCode: `POLICY_ATTACHED_R${nextPolicy.policyRevision}`,
      staleRelativeToWatermark: false,
    };
    return { obligation: next, events: [event], recomputeRequired: true };
  }

  if (nextPolicy.policyRevision <= obligation.policyRevision) {
    return { obligation, events: [], recomputeRequired: false };
  }

  if (nextPolicy.revisionStrategy === 'freeze_snapshot') {
    return { obligation, events: [], recomputeRequired: false };
  }

  if (nextPolicy.revisionStrategy === 'recompute_in_place') {
    const next: AttentionObligation = {
      ...obligation,
      revision: obligation.revision + 1,
      policySnapshotId: nextPolicy.snapshotId,
      policyRevision: nextPolicy.policyRevision,
    };
    const event: AttentionDomainEvent = {
      eventKind: 'PolicySnapshotResolved',
      obligationId: obligation.obligationId,
      workspaceId: obligation.workspaceId,
      cycleId: obligation.cycleId,
      connectionId: obligation.conversationRef.connectionId,
      receiptId: null,
      envelopeId: null,
      occurredAt: null,
      sourceSequence: null,
      actorAuthority: 'system_policy',
      actorId: input.actorId,
      reasonCode: `POLICY_RECOMPUTE_R${nextPolicy.policyRevision}`,
      staleRelativeToWatermark: false,
    };
    return { obligation: next, events: [event], recomputeRequired: true };
  }

  // conflict_manual_review
  const deadlineStatus: DeadlineStatus = 'UNKNOWN';
  const reason: DeadlineUnknownReason = 'POLICY_REVISION_CONFLICT';
  const next: AttentionObligation = {
    ...obligation,
    revision: obligation.revision + 1,
    lifecycleState: 'UNKNOWN',
    deadlineStatus,
    dueAt: null,
    breachWarningAt: null,
    deadlineUnknownReason: reason,
  };
  const event: AttentionDomainEvent = {
    eventKind: 'PolicySnapshotResolved',
    obligationId: obligation.obligationId,
    workspaceId: obligation.workspaceId,
    cycleId: obligation.cycleId,
    connectionId: obligation.conversationRef.connectionId,
    receiptId: null,
    envelopeId: null,
    occurredAt: null,
    sourceSequence: null,
    actorAuthority: 'system_policy',
    actorId: input.actorId,
    reasonCode: 'POLICY_REVISION_CONFLICT',
    staleRelativeToWatermark: false,
  };
  return { obligation: next, events: [event], recomputeRequired: false };
}
