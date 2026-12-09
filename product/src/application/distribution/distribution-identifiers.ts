export {
  hasValidPolicyCandidateIds,
  hasValidPolicyCriteriaRoutingIds,
  hasValidPolicyRoutingAndCandidateIds,
  isNonEmptyBoundedIdentifier,
  isValidOptionalAllowedDaysOfWeek,
  isValidOptionalOwnerUserId,
  isValidOptionalPositiveInteger,
  isValidOptionalRoutingIdentifier,
  isValidOptionalRoutingIdentifierList,
  isValidOptionalSafeInteger,
  isValidOptionalTimeWindowUtc,
  isValidUuidIdentifier,
  normalizeIdentifier,
  normalizeLeadIdForComparison,
  normalizeLeadSnapshot,
  normalizeOptionalIdentifier,
  normalizeOptionalRoutingIdentifier,
  normalizeOptionalRoutingIdentifierList,
  normalizePersistedPolicyJsonb,
  normalizePolicyCandidateEntry,
  normalizePolicyCandidateIds,
  normalizePolicyCriteriaRoutingIds,
  ROUTING_IDENTIFIER_MAX_LEN,
  type PersistedPolicyNormalizationResult,
} from '../../domain/distribution/distribution-identifiers';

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
