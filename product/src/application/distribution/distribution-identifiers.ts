import type {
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

export function hasValidPolicyCandidateIds(
  candidates: readonly { readonly userId: unknown }[] | null | undefined,
  maxLen = 256,
): boolean {
  return Array.isArray(candidates) && candidates.every((c) => c != null && isNonEmptyBoundedIdentifier(c.userId, maxLen));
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
    candidates: policy.candidates.map((c) => ({ ...c, userId: normalizeIdentifier(c.userId) })),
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
