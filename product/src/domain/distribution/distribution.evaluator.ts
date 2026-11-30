import type {
  CandidateEvaluation,
  CandidateExclusionReason,
  CandidateRuntimeState,
  CapacityScope,
  DistributionCandidatePolicyEntry,
  DistributionLeadSnapshot,
  DistributionPolicy,
  DistributionRole,
  FairnessDisclosure,
  TimeWindowMinutes,
} from './distribution.types';

/**
 * Pure deterministic eligibility, policy resolution, capacity, and fairness evaluation
 * for R4.16.4 proposal-only Lead Distribution.
 *
 * - No I/O, no clock reads, no random IDs, no Lead/owner mutations.
 * - OPEN: CE-1 — see ADR-001: only checks read-only LeadStatus eligibility (`New` / `Unknown`);
 *   never transitions Lead state.
 * - ADR-006 (PM-1): enforces base roles (`admin | manager | sales | viewer`), rejects `viewer`
 *   as a recipient, and fails closed on missing/revoked/cross-workspace membership.
 */

// OPEN: CE-1 — see ADR-001 — proposal-only distribution does not transition Lead state and
// only evaluates unassigned Leads in non-terminal pre-acceptance states.
const ELIGIBLE_LEAD_STATUSES: ReadonlySet<DistributionLeadSnapshot['status']> = new Set(['New', 'Unknown']);

const ALLOWED_RECIPIENT_ROLES: ReadonlySet<DistributionRole> = new Set(['admin', 'manager', 'sales']);

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

export function isLeadStatusEligibleForProposal(status: DistributionLeadSnapshot['status']): boolean {
  return ELIGIBLE_LEAD_STATUSES.has(status);
}

/** Formats a UTC instant into a deterministic YYYY-MM-DD day bucket key. */
export function utcDayKey(evaluatedAt: Date): string {
  if (!(evaluatedAt instanceof Date) || Number.isNaN(evaluatedAt.getTime())) {
    throw new Error('invalid_evaluated_at');
  }
  return evaluatedAt.toISOString().slice(0, 10);
}

/** Deterministic capacity bucket key reflecting DIST-POL-02 scope choices. */
export function buildCapacityBucketKey(input: {
  readonly workspaceId: string;
  readonly policyId: string;
  readonly scope: CapacityScope;
  readonly userId: string;
  readonly dayKey: string;
}): string {
  switch (input.scope) {
    case 'per_policy':
      return `${input.workspaceId}|policy:${input.policyId}|user:${input.userId}|day:${input.dayKey}`;
    case 'per_recipient':
      return `${input.workspaceId}|recipient:${input.userId}|day:${input.dayKey}`;
    case 'workspace_global':
      return `${input.workspaceId}|global|day:${input.dayKey}`;
  }
}

function isValidTimeWindow(window: TimeWindowMinutes): boolean {
  return (
    Number.isInteger(window.startMinuteOfDay) &&
    Number.isInteger(window.endMinuteOfDay) &&
    window.startMinuteOfDay >= 0 &&
    window.startMinuteOfDay < 1440 &&
    window.endMinuteOfDay > window.startMinuteOfDay &&
    window.endMinuteOfDay <= 1440
  );
}

function matchesTimeWindowUtc(evaluatedAt: Date, window: TimeWindowMinutes): boolean {
  if (!isValidTimeWindow(window)) return false;
  const minuteOfDay = evaluatedAt.getUTCHours() * 60 + evaluatedAt.getUTCMinutes();
  return minuteOfDay >= window.startMinuteOfDay && minuteOfDay < window.endMinuteOfDay;
}

export function policyMatchesLead(
  policy: DistributionPolicy,
  lead: DistributionLeadSnapshot,
  evaluatedAt: Date,
): boolean {
  if (!policy.active) return false;
  if (policy.workspaceId !== lead.workspaceId) return false;
  if (!policy.criteria || typeof policy.criteria !== 'object' || Array.isArray(policy.criteria)) return false;

  const { productIds, branchIds, allowedDaysOfWeek, timeWindowUtc } = policy.criteria;
  if (productIds !== undefined) {
    if (!Array.isArray(productIds)) return false;
    if (productIds.length > 0 && (!lead.productId || !productIds.includes(lead.productId))) return false;
  }
  if (branchIds !== undefined) {
    if (!Array.isArray(branchIds)) return false;
    if (branchIds.length > 0 && (!lead.branchId || !branchIds.includes(lead.branchId))) return false;
  }
  if (allowedDaysOfWeek !== undefined) {
    if (!Array.isArray(allowedDaysOfWeek)) return false;
    if (allowedDaysOfWeek.length > 0 && !allowedDaysOfWeek.includes(evaluatedAt.getUTCDay())) return false;
  }
  if (timeWindowUtc !== undefined) {
    if (
      !timeWindowUtc ||
      typeof timeWindowUtc !== 'object' ||
      Array.isArray(timeWindowUtc) ||
      !matchesTimeWindowUtc(evaluatedAt, timeWindowUtc)
    ) {
      return false;
    }
  }
  return true;
}

export type PolicyResolutionResult =
  | { readonly kind: 'selected'; readonly policy: DistributionPolicy }
  | { readonly kind: 'none' }
  | { readonly kind: 'conflict'; readonly policyIds: readonly string[] };

/**
 * Resolves matching policies deterministically.
 * - Zero matches -> `none`.
 * - Single match -> `selected`.
 * - Multiple matches:
 *   - If any matching policy specifies `fail_closed_conflict` -> `conflict` (fail-closed).
 *   - If all matching policies specify `explicit_priority` -> highest `priority` wins;
 *     equal top priority -> `conflict` (no silent tie-break across overlapping policies).
 */
export function resolveDistributionPolicy(
  policies: readonly DistributionPolicy[],
  lead: DistributionLeadSnapshot,
  evaluatedAt: Date,
): PolicyResolutionResult {
  const matching = policies.filter((policy) => policyMatchesLead(policy, lead, evaluatedAt));
  if (matching.length === 0) return { kind: 'none' };
  if (matching.length === 1) return { kind: 'selected', policy: matching[0] };

  if (matching.some((policy) => policy.overlapResolution === 'fail_closed_conflict')) {
    return {
      kind: 'conflict',
      policyIds: matching.map((policy) => policy.policyId).sort(),
    };
  }

  const sorted = [...matching].sort((left, right) => {
    if (right.priority !== left.priority) return right.priority - left.priority;
    return left.policyId.localeCompare(right.policyId);
  });
  if (sorted[0].priority === sorted[1].priority) {
    return {
      kind: 'conflict',
      policyIds: sorted.filter((policy) => policy.priority === sorted[0].priority).map((policy) => policy.policyId),
    };
  }
  return { kind: 'selected', policy: sorted[0] };
}

export function evaluateCandidate(input: {
  readonly policy: DistributionPolicy;
  readonly candidate: DistributionCandidatePolicyEntry;
  readonly lead: DistributionLeadSnapshot;
  readonly runtime: CandidateRuntimeState | undefined;
  readonly dayKey: string;
}): CandidateEvaluation {
  const { policy, candidate, lead, runtime, dayKey } = input;
  const reasons: CandidateExclusionReason[] = [];

  if (!isPlainRecord(policy) || !isPlainRecord(candidate) || typeof candidate.userId !== 'string' || candidate.userId.trim().length === 0) {
    return Object.freeze({
      userId: '',
      eligible: false,
      exclusionReasons: Object.freeze<CandidateExclusionReason[]>(['INVALID_CAPACITY_LIMIT']),
      bucketKey: '',
      reservedCount: 0,
      capacityLimit: 0,
      remainingCapacity: 0,
    });
  }

  const candidateUserId = candidate.userId;
  const hasDailyLimitOverride = candidate.dailyLimitOverride !== undefined;
  const capacityLimit = hasDailyLimitOverride ? candidate.dailyLimitOverride : policy.dailyCapacityLimit;
  const validLimit = isPositiveInteger(capacityLimit);
  if (!validLimit) {
    reasons.push('INVALID_CAPACITY_LIMIT');
  }

  if (policy.fairnessStrategy === 'weighted') {
    const weight = candidate.weight === undefined ? 1 : candidate.weight;
    if (!isPositiveInteger(weight)) {
      reasons.push('INVALID_WEIGHT');
    }
  }

  const eligibleRoles = Array.isArray(policy.eligibleRoles) ? policy.eligibleRoles : [];

  if (!runtime) {
    reasons.push('MEMBERSHIP_MISSING');
  } else {
    if (!runtime.membershipActive) {
      reasons.push('MEMBERSHIP_REVOKED');
    }
    if (runtime.membershipWorkspaceId !== policy.workspaceId) {
      reasons.push('MEMBERSHIP_WORKSPACE_MISMATCH');
    }
    // ADR-006: `viewer` is read-only and never eligible as a recipient, even if misconfigured in policy.
    if (
      !runtime.baseRole ||
      !ALLOWED_RECIPIENT_ROLES.has(runtime.baseRole) ||
      !eligibleRoles.includes(runtime.baseRole)
    ) {
      reasons.push('ROLE_INELIGIBLE');
    }
  }

  if (candidate.productIds !== undefined) {
    if (!Array.isArray(candidate.productIds) || (candidate.productIds.length > 0 && (!lead.productId || !candidate.productIds.includes(lead.productId)))) {
      reasons.push('PRODUCT_MISMATCH');
    }
  }
  if (candidate.branchIds !== undefined) {
    if (!Array.isArray(candidate.branchIds) || (candidate.branchIds.length > 0 && (!lead.branchId || !candidate.branchIds.includes(lead.branchId)))) {
      reasons.push('BRANCH_MISMATCH');
    }
  }

  const reservedCount = runtime && isNonNegativeInteger(runtime.reservedCount)
    ? runtime.reservedCount
    : 0;
  const remainingCapacity = validLimit ? Math.max(0, capacityLimit - reservedCount) : 0;
  if (validLimit && reservedCount >= capacityLimit) {
    reasons.push('CAPACITY_EXHAUSTED');
  }

  const bucketKey =
    runtime?.bucketKey ??
    buildCapacityBucketKey({
      workspaceId: policy.workspaceId,
      policyId: policy.policyId,
      scope: policy.capacityScope,
      userId: candidateUserId,
      dayKey,
    });

  return Object.freeze({
    userId: candidateUserId,
    eligible: reasons.length === 0,
    exclusionReasons: Object.freeze(reasons),
    bucketKey,
    reservedCount,
    capacityLimit: validLimit ? capacityLimit : 0,
    remainingCapacity,
  });
}

function compareNullableIsoAsc(left: string | null, right: string | null): number {
  if (left === right) return 0;
  if (left === null) return -1;
  if (right === null) return 1;
  return left.localeCompare(right);
}

interface RankedCandidate {
  readonly entry: DistributionCandidatePolicyEntry;
  readonly evaluation: CandidateEvaluation;
  readonly runtime: CandidateRuntimeState;
}

function compareByFairness(strategy: DistributionPolicy['fairnessStrategy'], left: RankedCandidate, right: RankedCandidate): number {
  switch (strategy) {
    case 'round_robin': {
      const byLastAssigned = compareNullableIsoAsc(left.runtime.lastAssignedAt, right.runtime.lastAssignedAt);
      if (byLastAssigned !== 0) return byLastAssigned;
      if (left.evaluation.reservedCount !== right.evaluation.reservedCount) {
        return left.evaluation.reservedCount - right.evaluation.reservedCount;
      }
      return left.entry.userId.localeCompare(right.entry.userId);
    }
    case 'lowest_load': {
      const leftLoad = isNonNegativeInteger(left.runtime.activeLoad)
        ? left.runtime.activeLoad
        : left.evaluation.reservedCount;
      const rightLoad = isNonNegativeInteger(right.runtime.activeLoad)
        ? right.runtime.activeLoad
        : right.evaluation.reservedCount;
      if (leftLoad !== rightLoad) return leftLoad - rightLoad;
      const byLastAssigned = compareNullableIsoAsc(left.runtime.lastAssignedAt, right.runtime.lastAssignedAt);
      if (byLastAssigned !== 0) return byLastAssigned;
      return left.entry.userId.localeCompare(right.entry.userId);
    }
    case 'weighted': {
      // Exact cross-multiplied ratio comparison: reservedCount / weight (no floating-point drift).
      const leftWeight = isPositiveInteger(left.entry.weight) ? left.entry.weight : 1;
      const rightWeight = isPositiveInteger(right.entry.weight) ? right.entry.weight : 1;
      const leftScaled = left.evaluation.reservedCount * rightWeight;
      const rightScaled = right.evaluation.reservedCount * leftWeight;
      if (leftScaled !== rightScaled) return leftScaled - rightScaled;
      if (rightWeight !== leftWeight) return rightWeight - leftWeight;
      const byLastAssigned = compareNullableIsoAsc(left.runtime.lastAssignedAt, right.runtime.lastAssignedAt);
      if (byLastAssigned !== 0) return byLastAssigned;
      return left.entry.userId.localeCompare(right.entry.userId);
    }
    case 'manager_order': {
      const leftOrder = typeof left.entry.managerOrder === 'number' && Number.isSafeInteger(left.entry.managerOrder)
        ? left.entry.managerOrder
        : Number.MAX_SAFE_INTEGER;
      const rightOrder = typeof right.entry.managerOrder === 'number' && Number.isSafeInteger(right.entry.managerOrder)
        ? right.entry.managerOrder
        : Number.MAX_SAFE_INTEGER;
      if (leftOrder !== rightOrder) return leftOrder - rightOrder;
      return left.entry.userId.localeCompare(right.entry.userId);
    }
  }
}

export type CandidateSelectionResult =
  | {
      readonly kind: 'selected';
      readonly selectedUserId: string;
      readonly bucketKey: string;
      readonly disclosure: FairnessDisclosure;
    }
  | {
      readonly kind: 'none_eligible';
      readonly evaluations: readonly CandidateEvaluation[];
    };

/**
 * Pure deterministic selection over policy candidates.
 * Evaluates every candidate (deduplicated by userId, first policy entry wins), filters to
 * eligible candidates, ranks by the declared fairness strategy with deterministic lexicographical
 * `userId` tie-break, and returns explicit `FairnessDisclosure`.
 */
export function selectDistributionCandidate(input: {
  readonly policy: DistributionPolicy;
  readonly lead: DistributionLeadSnapshot;
  readonly runtimeByUserId: ReadonlyMap<string, CandidateRuntimeState>;
  readonly dayKey: string;
}): CandidateSelectionResult {
  const { policy, lead, runtimeByUserId, dayKey } = input;
  if (!isPlainRecord(policy) || !Array.isArray(policy.candidates) || !Array.isArray(policy.eligibleRoles)) {
    return {
      kind: 'none_eligible',
      evaluations: Object.freeze([]),
    };
  }

  const seen = new Set<string>();
  const evaluations: CandidateEvaluation[] = [];
  const ranked: RankedCandidate[] = [];

  for (const rawCandidate of policy.candidates) {
    if (!isPlainRecord(rawCandidate)) continue;
    if (typeof rawCandidate.userId !== 'string' || rawCandidate.userId.trim().length === 0) {
      continue;
    }
    const candidate = rawCandidate as unknown as DistributionCandidatePolicyEntry;
    if (seen.has(candidate.userId)) continue;
    seen.add(candidate.userId);

    const runtime = runtimeByUserId.get(candidate.userId);
    const evaluation = evaluateCandidate({
      policy,
      candidate,
      lead,
      runtime,
      dayKey,
    });
    evaluations.push(evaluation);
    if (evaluation.eligible && runtime) {
      ranked.push({ entry: candidate, evaluation, runtime });
    }
  }

  if (ranked.length === 0) {
    return {
      kind: 'none_eligible',
      evaluations: Object.freeze(evaluations),
    };
  }

  ranked.sort((left, right) => compareByFairness(policy.fairnessStrategy, left, right));
  const winner = ranked[0];

  return {
    kind: 'selected',
    selectedUserId: winner.entry.userId,
    bucketKey: winner.evaluation.bucketKey,
    disclosure: Object.freeze({
      strategy: policy.fairnessStrategy,
      policyId: policy.policyId,
      policyRevision: policy.revision,
      capacityScope: policy.capacityScope,
      bucketKey: winner.evaluation.bucketKey,
      tieBreaker: 'user_id_lexicographical',
      selectedUserId: winner.entry.userId,
      candidateEvaluations: Object.freeze(evaluations),
    }),
  };
}
