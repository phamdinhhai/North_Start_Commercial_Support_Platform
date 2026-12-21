import type { LeadId, LeadStatus } from '../lead/lead';

/**
 * R4.16.4 proposal-only Distribution domain types.
 *
 * Guardrails:
 * - Disabled by default (ADR-007 / LG-1): callers must opt in explicitly.
 * - Proposal-only (DIST-POL-04 / I-03 / I-09): a distribution proposal NEVER mutates
 *   Lead ownership or Lead commercial state; explicit RecipientAcceptance is required.
 * - ADR-006 (PM-1): base roles only (`admin | manager | sales | viewer`), fail-closed
 *   active membership checks, `viewer` is read-only and never eligible as a recipient.
 * - ADR-009: request idempotency digests are workspace-scoped keyed HMAC-SHA256.
 * - ADR-011 (CE-1): commercial state machine is not frozen here and is never mutated.
 */

export type DistributionRole = 'admin' | 'manager' | 'sales' | 'viewer';

export interface DistributionFeatureConfig {
  readonly enabled: boolean;
  readonly allowedWorkspaces?: readonly string[];
  /** Default proposal TTL in seconds (positive integer). Defaults to 3600 (1 hour). */
  readonly proposalTtlSeconds?: number;
}

export function distributionEnabledForWorkspace(config: DistributionFeatureConfig, workspaceId?: string): boolean {
  if (!config.enabled || !workspaceId || workspaceId === 'demo' || workspaceId.startsWith('demo-')) return false;
  return config.allowedWorkspaces?.includes(workspaceId) ?? true;
}

/** Disabled by default until explicitly enabled by an authorized configuration seam. */
export const DEFAULT_DISTRIBUTION_FEATURE_CONFIG: DistributionFeatureConfig = Object.freeze({
  enabled: false,
  proposalTtlSeconds: 3600,
});

export type DistributionProposalStatus = 'proposed' | 'expired' | 'stale';

export type DistributionStaleReason =
  | 'RECIPIENT_MEMBERSHIP_REVOKED'
  | 'RECIPIENT_ROLE_INELIGIBLE'
  | 'LEAD_OWNER_PRESENT'
  | 'LEAD_STATE_INELIGIBLE'
  | 'POLICY_INACTIVE_OR_SUPERSEDED';

export type DistributionAuditEventType =
  | 'POLICY_RECORDED'
  | 'PROPOSAL_CREATED'
  | 'PROPOSAL_REPLAYED'
  | 'PROPOSAL_REFUSED'
  | 'PROPOSAL_EXPIRED'
  | 'PROPOSAL_MARKED_STALE'
  | 'CAPACITY_RESERVED'
  | 'CAPACITY_RELEASED';

export interface DistributionAuditEntry {
  readonly id: string;
  readonly workspaceId: string;
  readonly proposalId: string | null;
  readonly leadId: LeadId | null;
  readonly policyId: string | null;
  readonly policyRevision: number | null;
  readonly eventType: DistributionAuditEventType;
  readonly actorUserId: string;
  readonly idempotencyKey: string | null;
  readonly refusalCode: DistributionRefusalCode | null;
  readonly details: Readonly<Record<string, unknown>>;
  readonly recordedAt: string;
}

// OPEN: DIST-POL-01 — overlapping policy resolution requires explicit owner policy choice.
export type OverlapResolution = 'fail_closed_conflict' | 'explicit_priority';

// OPEN: DIST-POL-02 — capacity bucket scope requires explicit owner policy choice.
export type CapacityScope = 'per_policy' | 'per_recipient' | 'workspace_global';

// OPEN: DIST-POL-03 — fairness algorithm requires explicit owner policy choice and disclosure.
export type FairnessStrategy = 'round_robin' | 'lowest_load' | 'weighted' | 'manager_order';

/** Non-viewer base roles allowed to hold recipient proposals under ADR-006. */
export type EligibleRecipientRole = Exclude<DistributionRole, 'viewer'>;

export interface TimeWindowMinutes {
  /** Inclusive start minute of day in [0, 1439]. */
  readonly startMinuteOfDay: number;
  /** Exclusive end minute of day in [1, 1440]. Must be > startMinuteOfDay. */
  readonly endMinuteOfDay: number;
}

export interface DistributionEligibilityCriteria {
  /** Optional allowlist of product identifiers; omitted means any product. */
  readonly productIds?: readonly string[];
  /** Optional allowlist of branch identifiers; omitted means any branch. */
  readonly branchIds?: readonly string[];
  /** Optional allowlist of UTC day-of-week values (0 = Sunday .. 6 = Saturday). */
  readonly allowedDaysOfWeek?: readonly number[];
  /** Optional UTC time window within the day. */
  readonly timeWindowUtc?: TimeWindowMinutes;
}

export interface DistributionCandidatePolicyEntry {
  /** Internal platform user ID (ADR-006 R2-P-07). */
  readonly userId: string;
  /** Optional positive integer weight used when `fairnessStrategy === 'weighted'`. */
  readonly weight?: number;
  /** Optional integer rank (lower = earlier) used when `fairnessStrategy === 'manager_order'`. */
  readonly managerOrder?: number;
  /** Optional candidate-level product restriction. */
  readonly productIds?: readonly string[];
  /** Optional candidate-level branch restriction. */
  readonly branchIds?: readonly string[];
  /** Optional per-candidate daily capacity limit overriding policy default. */
  readonly dailyLimitOverride?: number;
}

export interface DistributionPolicy {
  readonly policyId: string;
  readonly workspaceId: string;
  readonly revision: number;
  readonly active: boolean;
  /** Higher number wins when `overlapResolution === 'explicit_priority'`. */
  readonly priority: number;
  readonly overlapResolution: OverlapResolution;
  readonly capacityScope: CapacityScope;
  readonly fairnessStrategy: FairnessStrategy;
  /** Default positive integer daily capacity limit for each bucket. */
  readonly dailyCapacityLimit: number;
  /** Base roles allowed as recipients; `viewer` is always rejected fail-closed (ADR-006). */
  readonly eligibleRoles: readonly DistributionRole[];
  readonly criteria: DistributionEligibilityCriteria;
  readonly candidates: readonly DistributionCandidatePolicyEntry[];
}

/**
 * Immutable read-only snapshot of a Lead evaluated for distribution.
 * ADR-011 (CE-1): Distribution never mutates `status` or ownership.
 */
export interface DistributionLeadSnapshot {
  readonly leadId: LeadId;
  readonly workspaceId: string;
  readonly status: LeadStatus;
  readonly existingOwnerUserId?: string | null;
  /** Optional authoritative `lead.version` observed when the snapshot was captured. */
  readonly leadVersion?: number;
  readonly productId?: string;
  readonly branchId?: string;
}

/** Live runtime state gathered per candidate for deterministic pure evaluation. */
export interface CandidateRuntimeState {
  readonly userId: string;
  readonly membershipActive: boolean;
  readonly membershipWorkspaceId: string | null;
  readonly baseRole: DistributionRole | null;
  readonly bucketKey: string;
  readonly reservedCount: number;
  readonly lastAssignedAt: string | null;
  readonly activeLoad?: number;
}

export type CandidateExclusionReason =
  | 'MEMBERSHIP_MISSING'
  | 'MEMBERSHIP_REVOKED'
  | 'MEMBERSHIP_WORKSPACE_MISMATCH'
  | 'ROLE_INELIGIBLE'
  | 'PRODUCT_MISMATCH'
  | 'BRANCH_MISMATCH'
  | 'CAPACITY_EXHAUSTED'
  | 'INVALID_CAPACITY_LIMIT'
  | 'INVALID_WEIGHT';

export interface CandidateEvaluation {
  readonly userId: string;
  readonly eligible: boolean;
  readonly exclusionReasons: readonly CandidateExclusionReason[];
  readonly bucketKey: string;
  readonly reservedCount: number;
  readonly capacityLimit: number;
  readonly remainingCapacity: number;
}

export interface FairnessDisclosure {
  readonly strategy: FairnessStrategy;
  readonly policyId: string;
  readonly policyRevision: number;
  readonly capacityScope: CapacityScope;
  readonly bucketKey: string;
  readonly tieBreaker: 'user_id_lexicographical';
  readonly selectedUserId: string;
  readonly candidateEvaluations: readonly CandidateEvaluation[];
}

/**
 * Proposal-only output (DIST-POL-04).
 * Never mutates Lead owner or Lead status; requires explicit RecipientAcceptance.
 */
export interface DistributionProposal {
  readonly proposalId: string;
  readonly idempotencyKey: string;
  /** ADR-009 workspace-scoped keyed HMAC-SHA256 digest of canonical request inputs. */
  readonly requestDigest: string;
  readonly workspaceId: string;
  readonly leadId: LeadId;
  readonly proposedRecipientUserId: string;
  readonly proposedByActorId: string;
  readonly policyId: string;
  readonly policyRevision: number;
  readonly bucketKey: string;
  readonly dayKey: string;
  readonly status: DistributionProposalStatus;
  readonly statusReason?: string | null;
  readonly requiresRecipientAcceptance: true;
  readonly ownershipMutated: false;
  readonly leadStateMutated: false;
  readonly fairnessDisclosure: FairnessDisclosure;
  readonly createdAt: string;
  readonly expiresAt?: string;
  readonly resolvedAt?: string | null;
}

export type DistributionRefusalCode =
  | 'DISTRIBUTION_DISABLED'
  | 'INVALID_INPUT'
  | 'WORKSPACE_MISMATCH'
  | 'ACTOR_UNAUTHORIZED'
  | 'ACTOR_MEMBERSHIP_REVOKED'
  | 'EXISTING_OWNER_PRESENT'
  | 'LEAD_STATE_INELIGIBLE'
  | 'LEAD_SNAPSHOT_STALE'
  | 'ACTIVE_PROPOSAL_EXISTS'
  | 'NO_MATCHING_POLICY'
  | 'POLICY_CONFLICT'
  | 'NO_ELIGIBLE_RECIPIENT'
  | 'IDEMPOTENCY_CONFLICT'
  | 'IDEMPOTENCY_DIGEST_UNKNOWN';

/**
 * Lifecycle classification of a replayed inactive proposal (I-08).
 * - `expired`: persisted status is `'expired'`, OR persisted status is `'proposed'` whose
 *   `expiresAt <= evaluatedAt` (clock-elapsed expiry at replay time without mutating state).
 * - `stale`: persisted status is `'stale'`.
 * - `UNKNOWN`: persisted proposal status is unrecognized or a `'proposed'` replay record carries
 *   a malformed/unparseable `expiresAt` (I-08 fail-closed; never classified as active `'proposed'`).
 */
export type DistributionReplayedInactiveStatus = 'expired' | 'stale' | 'UNKNOWN';

export type DistributionOutcome =
  | {
      readonly kind: 'proposed';
      readonly replayed: boolean;
      readonly proposal: DistributionProposal;
    }
  | {
      /**
       * Exact idempotent replay of a stored proposal that is no longer active (`expired`,
       * clock-elapsed past `expiresAt` as of `evaluatedAt`, or `stale`).
       *
       * Kept as a distinct discriminated variant (never `kind: 'proposed'`) so callers cannot
       * mistake an inactive/expired/stale replayed proposal for an active proposed outcome (I-08).
       * Never mutates Lead ownership, CE-1 status, or the stored proposal record.
       */
      readonly kind: 'replayed_inactive';
      readonly replayed: true;
      readonly inactiveStatus: DistributionReplayedInactiveStatus;
      /** True when persisted `proposal.status === 'proposed'` but `proposal.expiresAt <= evaluatedAt`. */
      readonly expiredByClock: boolean;
      readonly proposal: DistributionProposal;
    }
  | {
      readonly kind: 'refused';
      readonly code: DistributionRefusalCode;
      readonly reason: string;
      readonly evaluations?: readonly CandidateEvaluation[];
    };
