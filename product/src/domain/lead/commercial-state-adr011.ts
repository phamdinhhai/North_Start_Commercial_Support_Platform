import type { LeadStatus } from './lead';

/**
 * ADR-011 (Resolves CE-1; supersedes ADR-001 §1).
 *
 * Canonical 7-state CommercialState enumeration, deterministic governed transition
 * matrix, optimistic concurrency guard, actor/evidence policy, and guided
 * configurable-pipeline hint evaluator.
 *
 * Pure framework-independent domain module (zero Nest/Fastify/pg imports).
 */

export const CANONICAL_COMMERCIAL_STATES = [
  'New',
  'Accepted',
  'Contacting',
  'FollowUp',
  'Won',
  'Lost',
  'Unknown',
] as const;

export type CanonicalCommercialState = (typeof CANONICAL_COMMERCIAL_STATES)[number];

/** Accepts either canonical `FollowUp` or legacy LVP wire/storage `'Follow-up'`. */
export type CommercialStateWireValue = CanonicalCommercialState | LeadStatus;

export type CommercialTransitionActorRole = 'admin' | 'manager' | 'sales' | 'viewer' | 'ai';

export type CommercialTransitionErrorCode =
  | 'INVALID_STATE_TRANSITION'
  | 'NO_OP_TRANSITION_REJECTED'
  | 'AI_MUTATION_FORBIDDEN'
  | 'UNAUTHORIZED_ACTOR'
  | 'EVIDENCE_REQUIRED'
  | 'REASON_REQUIRED'
  | 'LOST_REASON_REQUIRED'
  | 'UNKNOWN_REASON_REQUIRED'
  | 'CORRECTION_REQUIRES_SUPERSESSION'
  | 'STALE_VERSION_CONFLICT';

export class CommercialStateTransitionError extends Error {
  constructor(
    readonly code: CommercialTransitionErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'CommercialStateTransitionError';
  }
}

/**
 * Normalizes canonical `CommercialState` or legacy LVP `'Follow-up'` to the frozen
 * 7-state `ADR-011` enum. Fails closed on unrecognized strings.
 */
export function normalizeCommercialState(raw: string): CanonicalCommercialState {
  if (raw === 'Follow-up' || raw === 'FollowUp') return 'FollowUp';
  if ((CANONICAL_COMMERCIAL_STATES as readonly string[]).includes(raw)) {
    return raw as CanonicalCommercialState;
  }
  throw new CommercialStateTransitionError(
    'INVALID_STATE_TRANSITION',
    `Unrecognized commercial state '${raw}' (ADR-011)`,
  );
}

/** Projects canonical `CommercialState` to the legacy `lead.status` wire/storage enum. */
export function toLegacyLeadStatus(state: CanonicalCommercialState): LeadStatus {
  return state === 'FollowUp' ? 'Follow-up' : state;
}

/**
 * ADR-011 Part B — Deterministic Governed Transition Matrix.
 * Forbidden jumps (e.g., New -> Contacting|FollowUp|Won, Accepted -> FollowUp|Won)
 * fail closed with `INVALID_STATE_TRANSITION`.
 */
export const ADR011_VALID_TRANSITIONS: Readonly<
  Record<CanonicalCommercialState, readonly CanonicalCommercialState[]>
> = {
  New: ['Accepted', 'Lost', 'Unknown'],
  Accepted: ['Contacting', 'Lost', 'Unknown'],
  Contacting: ['FollowUp', 'Won', 'Lost', 'Unknown'],
  FollowUp: ['Contacting', 'Won', 'Lost', 'Unknown'],
  Won: ['FollowUp', 'Lost', 'Unknown'], // Terminal correction / reopen (manager/admin + supersession)
  Lost: ['FollowUp', 'Contacting', 'Won', 'Unknown'], // Terminal correction / reopen (manager/admin + supersession)
  Unknown: ['Unknown', 'New', 'Accepted', 'Contacting', 'FollowUp', 'Won', 'Lost'], // Sticky + audited refinement
} as const;

export function canTransitionCanonicalState(
  from: CommercialStateWireValue,
  to: CommercialStateWireValue,
): boolean {
  const fromCanonical = normalizeCommercialState(from);
  const toCanonical = normalizeCommercialState(to);
  return ADR011_VALID_TRANSITIONS[fromCanonical].includes(toCanonical);
}

export interface GovernedTransitionInput {
  readonly leadId: string;
  readonly workspaceId: string;
  readonly currentState: CommercialStateWireValue;
  readonly currentStateVersion: number;
  readonly expectedStateVersion: number;
  readonly toState: CommercialStateWireValue;
  readonly actorUserId: string;
  readonly actorRole: CommercialTransitionActorRole;
  /** True when `actorRole === 'sales'` is the assigned Lead owner or active handoff recipient (I-09). */
  readonly isAssignedOwnerOrRecipient?: boolean;
  readonly reason: string;
  readonly evidenceRefs?: readonly string[];
  readonly lostReasonCode?: string | null;
  readonly unknownReason?: string | null;
  readonly outcomeAssertionRef?: string | null;
  readonly supersedesTransitionId?: string | null;
  readonly correctionReason?: string | null;
  readonly occurredAt?: string;
}

export interface GovernedLeadTransitionRecord {
  readonly leadId: string;
  readonly workspaceId: string;
  readonly fromState: CanonicalCommercialState;
  readonly toState: CanonicalCommercialState;
  readonly stateVersion: number;
  readonly actorUserId: string;
  readonly actorRole: Exclude<CommercialTransitionActorRole, 'ai' | 'viewer'>;
  readonly reason: string;
  readonly evidenceRefs: readonly string[];
  readonly lostReasonCode: string | null;
  readonly unknownReason: string | null;
  readonly outcomeAssertionRef: string | null;
  readonly supersedesTransitionId: string | null;
  readonly correctionReason: string | null;
  readonly requiresAttributionRecalculation: boolean;
  readonly occurredAt: string;
  readonly recordedAt: string;
}

const TERMINAL_STATES: ReadonlySet<CanonicalCommercialState> = new Set(['Won', 'Lost']);

function cleanStrings(list?: readonly string[]): readonly string[] {
  if (!list) return [];
  return list.map((s) => s.trim()).filter((s) => s.length > 0);
}

function nonEmpty(value?: string | null): string | null {
  if (typeof value !== 'string') return null;
  const t = value.trim();
  return t.length > 0 ? t : null;
}

/**
 * Evaluates and produces an immutable `GovernedLeadTransitionRecord` strictly
 * enforcing every guard in `ADR-011` Part B.
 */
export function evaluateGovernedCommercialTransition(
  input: GovernedTransitionInput,
): GovernedLeadTransitionRecord {
  // 1. I-03 / ADR-005: AI may never execute a CommercialState mutation.
  if (input.actorRole === 'ai') {
    throw new CommercialStateTransitionError(
      'AI_MUTATION_FORBIDDEN',
      'AI actors may only emit draft CommercialEvents and cannot transition CommercialState (I-03, ADR-011).',
    );
  }

  // 2. ADR-006 / I-09: Viewer has zero transition rights; sales must own/receive the Lead.
  if (input.actorRole === 'viewer') {
    throw new CommercialStateTransitionError(
      'UNAUTHORIZED_ACTOR',
      'Viewer role cannot transition CommercialState (ADR-006, ADR-011).',
    );
  }
  if (!nonEmpty(input.actorUserId)) {
    throw new CommercialStateTransitionError('UNAUTHORIZED_ACTOR', 'actorUserId is required.');
  }

  const from = normalizeCommercialState(input.currentState);
  const to = normalizeCommercialState(input.toState);
  const isTerminalCorrection = TERMINAL_STATES.has(from);

  if (input.actorRole === 'sales') {
    if (!input.isAssignedOwnerOrRecipient) {
      throw new CommercialStateTransitionError(
        'UNAUTHORIZED_ACTOR',
        'Sales may transition only assigned Leads or active handoff recipients (I-09, ADR-011).',
      );
    }
    if (isTerminalCorrection) {
      throw new CommercialStateTransitionError(
        'UNAUTHORIZED_ACTOR',
        'Terminal state corrections (Won/Lost) require manager or admin authority (ADR-011).',
      );
    }
    if (from === 'Unknown' && TERMINAL_STATES.has(to)) {
      throw new CommercialStateTransitionError(
        'UNAUTHORIZED_ACTOR',
        'Resolving Unknown directly to Won/Lost requires manager or admin authority (ADR-011).',
      );
    }
  }

  // 3. Optimistic concurrency check (ADR-011 Part A).
  if (
    !Number.isInteger(input.currentStateVersion) ||
    !Number.isInteger(input.expectedStateVersion) ||
    input.expectedStateVersion !== input.currentStateVersion
  ) {
    throw new CommercialStateTransitionError(
      'STALE_VERSION_CONFLICT',
      `Expected stateVersion ${input.expectedStateVersion} does not match current ${input.currentStateVersion}.`,
    );
  }

  // 4. Self-transitions forbidden except audited Unknown -> Unknown reason refinement.
  if (from === to && from !== 'Unknown') {
    throw new CommercialStateTransitionError(
      'NO_OP_TRANSITION_REJECTED',
      `No-op transition ${from} -> ${to} rejected (ADR-011).`,
    );
  }

  // 5. Matrix membership check.
  if (!ADR011_VALID_TRANSITIONS[from].includes(to)) {
    throw new CommercialStateTransitionError(
      'INVALID_STATE_TRANSITION',
      `Invalid transition ${from} -> ${to} (ADR-011).`,
    );
  }

  // 6. Mandatory reason & evidence guards per ADR-011 Part B table.
  const reason = nonEmpty(input.reason);
  if (!reason) {
    throw new CommercialStateTransitionError('REASON_REQUIRED', 'A non-empty transition reason is required.');
  }

  const evidenceRefs = cleanStrings(input.evidenceRefs);
  const lostReasonCode = nonEmpty(input.lostReasonCode);
  const unknownReason = nonEmpty(input.unknownReason);
  const outcomeAssertionRef = nonEmpty(input.outcomeAssertionRef);
  const supersedesTransitionId = nonEmpty(input.supersedesTransitionId);
  const correctionReason = nonEmpty(input.correctionReason);

  if (to === 'Unknown' && !unknownReason) {
    throw new CommercialStateTransitionError(
      'UNKNOWN_REASON_REQUIRED',
      'Transitioning to Unknown requires an explicit unknownReason (I-08, ADR-011).',
    );
  }

  if (to === 'Lost' && !lostReasonCode) {
    throw new CommercialStateTransitionError(
      'LOST_REASON_REQUIRED',
      'Transitioning to Lost requires a structured lostReasonCode (ADR-011).',
    );
  }

  if (isTerminalCorrection) {
    if (!supersedesTransitionId || !correctionReason) {
      throw new CommercialStateTransitionError(
        'CORRECTION_REQUIRES_SUPERSESSION',
        'Terminal state correction requires supersedesTransitionId and correctionReason (I-05, ADR-011).',
      );
    }
    if (to !== 'Unknown' && evidenceRefs.length === 0) {
      throw new CommercialStateTransitionError(
        'EVIDENCE_REQUIRED',
        'Terminal state correction to non-Unknown requires >= 1 immutable evidenceRef (ADR-011).',
      );
    }
  } else if (from === 'Unknown') {
    if (to !== 'Unknown' && evidenceRefs.length === 0) {
      throw new CommercialStateTransitionError(
        'EVIDENCE_REQUIRED',
        'Resolving Unknown requires >= 1 resolution evidenceRef (ADR-011).',
      );
    }
  } else {
    const requiresEvidence =
      (from === 'Accepted' && to === 'Contacting') ||
      (from === 'Contacting' && (to === 'FollowUp' || to === 'Won')) ||
      (from === 'FollowUp' && (to === 'Contacting' || to === 'Won'));
    if (requiresEvidence && evidenceRefs.length === 0) {
      throw new CommercialStateTransitionError(
        'EVIDENCE_REQUIRED',
        `Transition ${from} -> ${to} requires >= 1 evidenceRef (ADR-011).`,
      );
    }
    if (to === 'Won' && !outcomeAssertionRef) {
      throw new CommercialStateTransitionError(
        'EVIDENCE_REQUIRED',
        'Transition to Won requires an explicit outcomeAssertionRef (ADR-005, ADR-011).',
      );
    }
  }

  const now = new Date().toISOString();
  return Object.freeze({
    leadId: input.leadId,
    workspaceId: input.workspaceId,
    fromState: from,
    toState: to,
    stateVersion: input.currentStateVersion + 1,
    actorUserId: input.actorUserId.trim(),
    actorRole: input.actorRole,
    reason,
    evidenceRefs: Object.freeze(evidenceRefs),
    lostReasonCode,
    unknownReason,
    outcomeAssertionRef,
    supersedesTransitionId,
    correctionReason,
    requiresAttributionRecalculation: from === 'Won',
    occurredAt: nonEmpty(input.occurredAt) ?? now,
    recordedAt: now,
  });
}

export interface GuidedPipelineHintSuggestion {
  readonly canonicalStateMutated: false;
  readonly currentState: CanonicalCommercialState;
  readonly targetHint: CanonicalCommercialState;
  readonly suggestedTransition: null | {
    readonly from: CanonicalCommercialState;
    readonly to: CanonicalCommercialState;
    readonly allowedByMatrix: boolean;
    readonly requiredInputs: readonly string[];
  };
}

/**
 * ADR-011 Part C — Evaluates an advisory `canonicalStateHint` when a Deal moves
 * between configurable business pipeline stages. NEVER mutates `CommercialState`.
 */
export function evaluateGuidedPipelineHint(
  currentState: CommercialStateWireValue,
  targetStageHint: CommercialStateWireValue,
): GuidedPipelineHintSuggestion {
  const current = normalizeCommercialState(currentState);
  const target = normalizeCommercialState(targetStageHint);

  if (current === target) {
    return Object.freeze({
      canonicalStateMutated: false,
      currentState: current,
      targetHint: target,
      suggestedTransition: null,
    });
  }

  const allowedByMatrix = ADR011_VALID_TRANSITIONS[current].includes(target);
  const requiredInputs: string[] = ['reason', 'expectedStateVersion'];
  if (target === 'Lost') requiredInputs.push('lostReasonCode');
  if (target === 'Unknown') requiredInputs.push('unknownReason');
  if (target === 'Won') requiredInputs.push('outcomeAssertionRef', 'evidenceRefs');
  else if (
    (current === 'Accepted' && target === 'Contacting') ||
    (current === 'Contacting' && target === 'FollowUp') ||
    (current === 'FollowUp' && target === 'Contacting') ||
    current === 'Unknown'
  ) {
    requiredInputs.push('evidenceRefs');
  }
  if (TERMINAL_STATES.has(current)) {
    requiredInputs.push('supersedesTransitionId', 'correctionReason');
    if (target !== 'Unknown') requiredInputs.push('evidenceRefs');
  }

  return Object.freeze({
    canonicalStateMutated: false,
    currentState: current,
    targetHint: target,
    suggestedTransition: Object.freeze({
      from: current,
      to: target,
      allowedByMatrix,
      requiredInputs: Object.freeze(Array.from(new Set(requiredInputs))),
    }),
  });
}
