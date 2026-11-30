/**
 * R4.16.4 Native Conversation Attention — Canonical Identity, Scope, and Domain Types.
 *
 * Guardrails:
 *   - I-01 / I-07: Customer != Lead; native conversation IDs never become LeadId.
 *   - I-08 / I-12: Explicit UNKNOWN states and reasons; never fabricate timestamps.
 *   - OPEN: CE-1 — see ADR-001. AttentionLifecycleState is strictly an operational conversation
 *     attention state, NEVER a canonical CE-1 Commercial State.
 */

export type AttentionSourceSystem = 'pancake' | 'meta';

/** Canonical conversation identity matching PgSourceIntegrationStore.conversationPage (N-01). */
export interface ConversationRef {
  readonly workspaceId: string;
  readonly sourceSystem: AttentionSourceSystem;
  readonly connectionId: string;
  readonly pageId: string | null;
  readonly nativeConversationId: string;
}

export type LeadScopeKind = 'lead' | 'unlinked_conversation';

export interface LeadScope {
  readonly kind: LeadScopeKind;
  readonly key: string;
  readonly effectiveLeadId: string | null;
  readonly originLeadId: string | null;
}

/**
 * Operational conversation-attention lifecycle states.
 * // OPEN: CE-1 — see ADR-001 (not a CE-1 Commercial State; never mutates lead.status or ownership)
 */
export const ATTENTION_LIFECYCLE_STATES = [
  'OPEN_UNSCHEDULED',
  'OPEN_SCHEDULED',
  'BREACHING',
  'CLOSED_HUMAN',
  'CLOSED_ARCHIVED',
  'UNKNOWN',
] as const;

export type AttentionLifecycleState = (typeof ATTENTION_LIFECYCLE_STATES)[number];

export const ACTIVE_ATTENTION_STATES: ReadonlySet<AttentionLifecycleState> = new Set([
  'OPEN_UNSCHEDULED',
  'OPEN_SCHEDULED',
  'BREACHING',
  'UNKNOWN',
]);

export type ChronologyStatus = 'ORDERED' | 'UNKNOWN';

export const DEADLINE_STATUSES = [
  'NOT_APPLICABLE',
  'COMPUTED',
  'UNKNOWN',
  'RECONCILIATION_REQUIRED',
] as const;

export type DeadlineStatus = (typeof DEADLINE_STATUSES)[number];

export const RECONCILIATION_DISPOSITIONS = [
  'hold_unknown',
  'recompute_deadline',
  'archive_superseded',
] as const;

export type ReconciliationDisposition = (typeof RECONCILIATION_DISPOSITIONS)[number];

export type DeadlineUnknownReason =
  | 'POLICY_UNCONFIGURED'
  | 'POLICY_DISABLED'
  | 'OCCURRED_AT_UNKNOWN'
  | 'CHRONOLOGY_UNKNOWN'
  | 'INVALID_TIMEZONE'
  | 'DST_GAP_AMBIGUOUS'
  | 'DST_FOLD_AMBIGUOUS'
  | 'EMPTY_WORKING_SCHEDULE'
  | 'POLICY_REVISION_CONFLICT'
  | 'ASSIGNEE_CLOCK_UNAVAILABLE'
  | 'RECONCILIATION_HELD_UNKNOWN';

export type AttentionEventKind =
  | 'InboundObserved'
  | 'HumanResponseObserved'
  | 'BotResponseObserved'
  | 'ArchiveRequested'
  | 'PolicySnapshotResolved'
  | 'DeadlineComputed'
  | 'EvidenceRejected'
  | 'AssociationScopeReconciled'
  | 'ReconciliationResolved'
  | 'CycleReopened';

export type AttentionActorAuthority =
  | 'verified_customer_receipt'
  | 'verified_staff_receipt'
  | 'verified_bot_receipt'
  | 'authorized_operator'
  | 'system_policy';

export type VerifiedSpeaker = 'customer' | 'staff' | 'bot' | 'unknown';

export type AttentionDomainErrorCode =
  | 'INPUT_INVALID'
  | 'EVIDENCE_UNTRUSTED'
  | 'CHRONOLOGY_UNKNOWN'
  | 'STALE_EVENT'
  | 'CE1_TRANSITION_FORBIDDEN';

export class AttentionDomainError extends Error {
  constructor(
    readonly code: AttentionDomainErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'AttentionDomainError';
  }
}

export interface AttentionObligation {
  readonly obligationId: string;
  readonly workspaceId: string;
  readonly conversationRef: ConversationRef;
  readonly conversationRefKey: string;
  readonly leadScope: LeadScope;
  readonly cycleId: string;
  readonly cycleNo: number;
  readonly revision: number;
  readonly lifecycleState: AttentionLifecycleState;
  readonly chronologyStatus: ChronologyStatus;
  /** Strictly monotonic non-decreasing ISO-8601 instant; only HumanResponseObserved may advance. */
  readonly lastHumanCloseAt: string | null;
  readonly earliestUnansweredAt: string | null;
  readonly latestTrustedInboundAt: string | null;
  readonly latestSourceSequence: string | null;
  readonly policySnapshotId: string | null;
  readonly policyRevision: number | null;
  readonly deadlineStatus: DeadlineStatus;
  readonly dueAt: string | null;
  readonly breachWarningAt: string | null;
  readonly deadlineUnknownReason: DeadlineUnknownReason | null;
  readonly isSynthetic: boolean;
}

export interface AttentionDomainEvent {
  readonly eventId?: string;
  readonly eventKind: AttentionEventKind;
  readonly obligationId: string;
  readonly workspaceId: string;
  readonly cycleId: string;
  readonly connectionId: string | null;
  readonly receiptId: string | null;
  readonly envelopeId: string | null;
  readonly occurredAt: string | null;
  readonly sourceSequence: string | null;
  readonly actorAuthority: AttentionActorAuthority;
  readonly actorId: string | null;
  readonly reasonCode: string | null;
  readonly staleRelativeToWatermark: boolean;
}

export interface VerifiedReceiptEvidence {
  readonly conversationRef: ConversationRef;
  readonly leadScope: LeadScope;
  readonly receiptId: string;
  readonly envelopeId: string;
  readonly speaker: VerifiedSpeaker;
  readonly lifecycle: 'upsert-observed' | 'deletion-labelled';
  readonly occurredAt: string | null;
  readonly sourceSequence: string | null;
  readonly isSynthetic: boolean;
}

export interface AttentionTransitionResult {
  readonly obligation: AttentionObligation;
  readonly events: readonly AttentionDomainEvent[];
  readonly requiresDeadlineRecompute: boolean;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_INSTANT_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,9})?(?:Z|([+-])(\d{2}):(\d{2}))$/;

export function isCalendarValidIsoInstant(value: string): boolean {
  const m = ISO_INSTANT_RE.exec(value);
  if (!m) return false;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const hour = Number(m[4]);
  const minute = Number(m[5]);
  const second = Number(m[6]);
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) {
    return false;
  }
  if (m[7] !== undefined) {
    const offH = Number(m[8]);
    const offM = Number(m[9]);
    if (offH > 23 || offM > 59) return false;
  }
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() + 1 !== month ||
    probe.getUTCDate() !== day
  ) {
    return false;
  }
  return Number.isFinite(Date.parse(value));
}

export function assertNonEmptyToken(value: string, field: string): string {
  if (typeof value !== 'string' || value.trim().length === 0 || /[\x00-\x1f]/.test(value)) {
    throw new AttentionDomainError('INPUT_INVALID', `${field} must be a non-empty printable string`);
  }
  return value;
}

export function parseStrictIsoInstantMs(value: string | null): number | null {
  if (value === null) return null;
  if (typeof value !== 'string' || !isCalendarValidIsoInstant(value)) {
    throw new AttentionDomainError('INPUT_INVALID', `Invalid ISO-8601 instant: ${String(value)}`);
  }
  return Date.parse(value);
}

/** Deterministic canonical ConversationRef serialization matching PgSourceIntegrationStore.conversationPage. */
export function serializeConversationRef(ref: ConversationRef): string {
  assertNonEmptyToken(ref.workspaceId, 'workspaceId');
  assertNonEmptyToken(ref.connectionId, 'connectionId');
  assertNonEmptyToken(ref.nativeConversationId, 'nativeConversationId');
  if (ref.sourceSystem !== 'pancake' && ref.sourceSystem !== 'meta') {
    throw new AttentionDomainError('INPUT_INVALID', `Unsupported sourceSystem: ${String(ref.sourceSystem)}`);
  }
  if (ref.pageId !== null) {
    assertNonEmptyToken(ref.pageId, 'pageId');
  }
  return JSON.stringify([
    ref.workspaceId,
    ref.connectionId,
    ref.sourceSystem,
    ref.pageId,
    ref.nativeConversationId,
  ]);
}

/** Typed commercial scope key; never collapses Lead identity into native conversation IDs (I-01, I-07). */
export function buildLeadScope(input: {
  readonly effectiveLeadId: string | null;
  readonly originLeadId: string | null;
}): LeadScope {
  if (input.originLeadId !== null && !UUID_RE.test(input.originLeadId)) {
    throw new AttentionDomainError('INPUT_INVALID', 'originLeadId must be a valid UUID or null');
  }
  if (input.effectiveLeadId === null) {
    return {
      kind: 'unlinked_conversation',
      key: 'unlinked:conversation',
      effectiveLeadId: null,
      originLeadId: input.originLeadId,
    };
  }
  if (!UUID_RE.test(input.effectiveLeadId)) {
    throw new AttentionDomainError('INPUT_INVALID', 'effectiveLeadId must be a valid UUID');
  }
  return {
    kind: 'lead',
    key: `lead:${input.effectiveLeadId}`,
    effectiveLeadId: input.effectiveLeadId,
    originLeadId: input.originLeadId,
  };
}

export function isActiveAttentionState(state: AttentionLifecycleState): boolean {
  return ACTIVE_ATTENTION_STATES.has(state);
}

/**
 * Explicit fail-closed seam for OPEN CE-1.
 * Attention transitions must never be mapped to Lead Commercial State transitions.
 */
export function assertNoCe1CommercialStateMutation(attemptedLeadStatusMutation: unknown): void {
  // OPEN: CE-1 — see ADR-001
  if (attemptedLeadStatusMutation !== undefined && attemptedLeadStatusMutation !== null) {
    throw new AttentionDomainError(
      'CE1_TRANSITION_FORBIDDEN',
      'Conversation Attention cannot mutate Lead commercial status (OPEN: CE-1 — see ADR-001)',
    );
  }
}
