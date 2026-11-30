import type {
  DistributionCandidatePolicyEntry,
  DistributionEligibilityCriteria,
  DistributionLeadSnapshot,
  DistributionPolicy,
} from '../../domain/distribution/distribution.types';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const ROUTING_IDENTIFIER_MAX_LEN = 128;

export function isNonEmptyBoundedIdentifier(value: unknown, maxLen = 256): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= maxLen && !/[\x00-\x1f]/.test(value);
}

export function isValidUuidIdentifier(value: unknown, maxLen = 256): value is string {
  return isNonEmptyBoundedIdentifier(value, maxLen) && UUID_PATTERN.test(value.trim());
}

export function isValidOptionalOwnerUserId(value: unknown, maxLen = 256): boolean {
  return value === undefined || value === null || isNonEmptyBoundedIdentifier(value, maxLen);
}

export function isValidOptionalRoutingIdentifier(value: unknown, maxLen = ROUTING_IDENTIFIER_MAX_LEN): boolean {
  return value === undefined || isNonEmptyBoundedIdentifier(value, maxLen);
}

export function isValidOptionalRoutingIdentifierList(
  value: unknown,
  maxLen = ROUTING_IDENTIFIER_MAX_LEN,
): boolean {
  return (
    value === undefined ||
    (Array.isArray(value) && value.every((entry) => isNonEmptyBoundedIdentifier(entry, maxLen)))
  );
}

export function hasValidPolicyCriteriaRoutingIds(
  criteria: DistributionEligibilityCriteria | null | undefined,
  maxLen = ROUTING_IDENTIFIER_MAX_LEN,
): boolean {
  return (
    criteria != null &&
    typeof criteria === 'object' &&
    isValidOptionalRoutingIdentifierList(criteria.productIds, maxLen) &&
    isValidOptionalRoutingIdentifierList(criteria.branchIds, maxLen)
  );
}

export function hasValidPolicyCandidateIds(
  candidates: readonly {
    readonly userId: unknown;
    readonly productIds?: unknown;
    readonly branchIds?: unknown;
  }[] | null | undefined,
  maxLen = 256,
  routingMaxLen = ROUTING_IDENTIFIER_MAX_LEN,
): boolean {
  return (
    Array.isArray(candidates) &&
    candidates.every(
      (c) =>
        c != null &&
        isNonEmptyBoundedIdentifier(c.userId, maxLen) &&
        isValidOptionalRoutingIdentifierList(c.productIds, routingMaxLen) &&
        isValidOptionalRoutingIdentifierList(c.branchIds, routingMaxLen),
    )
  );
}

export function hasValidPolicyRoutingAndCandidateIds(
  policy:
    | {
        readonly criteria?: DistributionEligibilityCriteria | null;
        readonly candidates?: readonly {
          readonly userId: unknown;
          readonly productIds?: unknown;
          readonly branchIds?: unknown;
        }[] | null;
      }
    | null
    | undefined,
): boolean {
  return (
    policy != null &&
    hasValidPolicyCriteriaRoutingIds(policy.criteria) &&
    hasValidPolicyCandidateIds(policy.candidates)
  );
}

export function normalizeIdentifier(value: string): string {
  const trimmed = value.trim();
  return UUID_PATTERN.test(trimmed) ? trimmed.toLowerCase() : trimmed;
}

export function normalizeOptionalIdentifier(value: string | null | undefined): string | null {
  if (value === undefined || value === null) return null;
  const normalized = normalizeIdentifier(value);
  return normalized.length > 0 ? normalized : null;
}

export function normalizeOptionalRoutingIdentifier(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const normalized = normalizeIdentifier(value);
  return normalized.length > 0 ? normalized : undefined;
}

export function normalizeOptionalRoutingIdentifierList(
  values: readonly string[] | undefined,
): readonly string[] | undefined {
  if (values === undefined) return undefined;
  return Object.freeze(values.map((entry) => (typeof entry === 'string' ? normalizeIdentifier(entry) : entry)));
}

export function normalizePolicyCriteriaRoutingIds(
  criteria: DistributionEligibilityCriteria,
): DistributionEligibilityCriteria {
  const productIds = normalizeOptionalRoutingIdentifierList(criteria.productIds);
  const branchIds = normalizeOptionalRoutingIdentifierList(criteria.branchIds);
  return Object.freeze({
    ...criteria,
    ...(productIds !== undefined ? { productIds } : {}),
    ...(branchIds !== undefined ? { branchIds } : {}),
  });
}

export function normalizePolicyCandidateEntry(
  candidate: DistributionCandidatePolicyEntry,
): DistributionCandidatePolicyEntry {
  const productIds = normalizeOptionalRoutingIdentifierList(candidate.productIds);
  const branchIds = normalizeOptionalRoutingIdentifierList(candidate.branchIds);
  return Object.freeze({
    ...candidate,
    userId: typeof candidate.userId === 'string' ? normalizeIdentifier(candidate.userId) : candidate.userId,
    ...(productIds !== undefined ? { productIds } : {}),
    ...(branchIds !== undefined ? { branchIds } : {}),
  });
}

export function normalizeLeadSnapshot(lead: DistributionLeadSnapshot): DistributionLeadSnapshot {
  const productId = normalizeOptionalRoutingIdentifier(lead.productId);
  const branchId = normalizeOptionalRoutingIdentifier(lead.branchId);
  return {
    ...lead,
    leadId: normalizeIdentifier(lead.leadId) as DistributionLeadSnapshot['leadId'],
    ...(lead.existingOwnerUserId !== undefined
      ? { existingOwnerUserId: normalizeOptionalIdentifier(lead.existingOwnerUserId) }
      : {}),
    ...(productId !== undefined ? { productId } : {}),
    ...(branchId !== undefined ? { branchId } : {}),
  };
}

export function normalizePolicyCandidateIds(policy: DistributionPolicy): DistributionPolicy {
  return {
    ...policy,
    criteria: normalizePolicyCriteriaRoutingIds(policy.criteria),
    candidates: Object.freeze(policy.candidates.map(normalizePolicyCandidateEntry)),
  };
}

export function normalizeLeadIdForComparison(leadId: string): string {
  return normalizeIdentifier(leadId);
}

/**
 * Deterministic canonical comparator for lock ordering across capacity buckets.
 * Uses raw UTF-16 code-unit comparison (`<` / `>`) — independent of runtime locale and
 * identical to `Array.prototype.sort()` default string ordering.
 */
export function compareBucketKeys(left: string, right: string): number {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

export const EXPIRATION_SWEEP_DEFAULT_LIMIT = 100;
export const EXPIRATION_SWEEP_MIN_LIMIT = 1;
export const EXPIRATION_SWEEP_MAX_LIMIT = 500;

export function isValidOptionalExpirationSweepLimit(value: unknown): boolean {
  return (
    value === undefined ||
    (typeof value === 'number' &&
      Number.isInteger(value) &&
      value >= EXPIRATION_SWEEP_MIN_LIMIT &&
      value <= EXPIRATION_SWEEP_MAX_LIMIT)
  );
}

export function resolveExpirationSweepLimit(value: unknown): number | null {
  if (value === undefined) return EXPIRATION_SWEEP_DEFAULT_LIMIT;
  if (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= EXPIRATION_SWEEP_MIN_LIMIT &&
    value <= EXPIRATION_SWEEP_MAX_LIMIT
  ) {
    return value;
  }
  return null;
}

export function isValidOptionalLeadVersion(value: unknown): boolean {
  return value === undefined || (typeof value === 'number' && Number.isInteger(value) && value >= 1);
}

export function resolveProposalTtlSeconds(
  cmdTtl: number | undefined,
  cfgTtl: number | undefined,
  defaultTtlSeconds = 3600,
): number | null {
  const value = cmdTtl ?? cfgTtl ?? defaultTtlSeconds;
  if (!Number.isInteger(value) || value <= 0 || value > 86400 * 30) return null;
  return value;
}

export function sortDistinctBucketKeys(bucketKeys: Iterable<string>): string[] {
  return Array.from(new Set(bucketKeys)).sort(compareBucketKeys);
}
