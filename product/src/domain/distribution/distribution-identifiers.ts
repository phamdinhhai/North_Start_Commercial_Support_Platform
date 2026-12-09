import type {
  DistributionCandidatePolicyEntry,
  DistributionEligibilityCriteria,
  DistributionLeadSnapshot,
  DistributionPolicy,
  TimeWindowMinutes,
} from './distribution.types';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const ROUTING_IDENTIFIER_MAX_LEN = 128;

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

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

export function isValidOptionalAllowedDaysOfWeek(value: unknown): boolean {
  return (
    value === undefined ||
    (Array.isArray(value) &&
      value.every((entry) => typeof entry === 'number' && Number.isInteger(entry) && entry >= 0 && entry <= 6))
  );
}

export function isValidOptionalTimeWindowUtc(value: unknown): boolean {
  if (value === undefined) return true;
  if (!isPlainRecord(value)) return false;
  const start = value.startMinuteOfDay;
  const end = value.endMinuteOfDay;
  return (
    typeof start === 'number' &&
    typeof end === 'number' &&
    Number.isInteger(start) &&
    Number.isInteger(end) &&
    start >= 0 &&
    start < 1440 &&
    end > start &&
    end <= 1440
  );
}

export function hasValidPolicyCriteriaRoutingIds(
  criteria: unknown,
  maxLen = ROUTING_IDENTIFIER_MAX_LEN,
): boolean {
  if (!isPlainRecord(criteria)) return false;
  return (
    isValidOptionalRoutingIdentifierList(criteria.productIds, maxLen) &&
    isValidOptionalRoutingIdentifierList(criteria.branchIds, maxLen) &&
    isValidOptionalAllowedDaysOfWeek(criteria.allowedDaysOfWeek) &&
    isValidOptionalTimeWindowUtc(criteria.timeWindowUtc)
  );
}

export function isValidOptionalPositiveInteger(value: unknown): boolean {
  return value === undefined || (typeof value === 'number' && Number.isSafeInteger(value) && value > 0);
}

export function isValidOptionalSafeInteger(value: unknown): boolean {
  return value === undefined || (typeof value === 'number' && Number.isSafeInteger(value));
}

export function hasValidPolicyCandidateIds(
  candidates: unknown,
  maxLen = 256,
  routingMaxLen = ROUTING_IDENTIFIER_MAX_LEN,
): boolean {
  return (
    Array.isArray(candidates) &&
    candidates.every(
      (c) =>
        isPlainRecord(c) &&
        isNonEmptyBoundedIdentifier(c.userId, maxLen) &&
        isValidOptionalRoutingIdentifierList(c.productIds, routingMaxLen) &&
        isValidOptionalRoutingIdentifierList(c.branchIds, routingMaxLen) &&
        isValidOptionalPositiveInteger(c.weight) &&
        isValidOptionalSafeInteger(c.managerOrder) &&
        isValidOptionalPositiveInteger(c.dailyLimitOverride),
    )
  );
}

export function hasValidPolicyRoutingAndCandidateIds(policy: unknown): boolean {
  if (!isPlainRecord(policy)) return false;
  return hasValidPolicyCriteriaRoutingIds(policy.criteria) && hasValidPolicyCandidateIds(policy.candidates);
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

/**
 * Safely normalizes an optional routing identifier array.
 * - `undefined` stays `undefined` (omitted restriction).
 * - Valid string array trims synthetic IDs (preserving case) and trims+lowercases UUIDs;
 *   non-string/invalid elements are preserved without throwing so strict validators can detect them.
 * - Malformed non-array values (e.g. legacy/corrupted JSONB `null`, string, number, object)
 *   never throw `TypeError` and return `undefined`; for fail-closed persisted JSONB readback, use
 *   `normalizePersistedPolicyJsonb`.
 */
export function normalizeOptionalRoutingIdentifierList(
  values: unknown,
): readonly string[] | undefined {
  if (values === undefined) return undefined;
  if (!Array.isArray(values)) return undefined;
  return Object.freeze(values.map((entry) => (typeof entry === 'string' ? normalizeIdentifier(entry) : entry)));
}

/**
 * Normalizes criteria routing lists safely without throwing `TypeError` on malformed inputs.
 * Note: for persisted JSONB readback that must fail closed on corrupted legacy inner shapes,
 * use `normalizePersistedPolicyJsonb`.
 */
export function normalizePolicyCriteriaRoutingIds(
  criteria: unknown,
): DistributionEligibilityCriteria {
  if (!isPlainRecord(criteria)) {
    return Object.freeze({});
  }
  const hasProductIds = criteria.productIds !== undefined;
  const hasBranchIds = criteria.branchIds !== undefined;
  const productIds = Array.isArray(criteria.productIds)
    ? normalizeOptionalRoutingIdentifierList(criteria.productIds)
    : undefined;
  const branchIds = Array.isArray(criteria.branchIds)
    ? normalizeOptionalRoutingIdentifierList(criteria.branchIds)
    : undefined;
  return Object.freeze({
    ...(criteria as DistributionEligibilityCriteria),
    ...(hasProductIds ? { productIds: productIds ?? (criteria.productIds as readonly string[]) } : {}),
    ...(hasBranchIds ? { branchIds: branchIds ?? (criteria.branchIds as readonly string[]) } : {}),
  });
}

/**
 * Normalizes a candidate entry safely without throwing `TypeError` on malformed inputs.
 * Returns a frozen empty-userId sentinel `{ userId: '' }` when `candidate` is not a plain object
 * (e.g. `null`, primitive, array); for fail-closed persisted JSONB readback, use
 * `normalizePersistedPolicyJsonb`.
 */
export function normalizePolicyCandidateEntry(
  candidate: DistributionCandidatePolicyEntry,
): DistributionCandidatePolicyEntry {
  if (!isPlainRecord(candidate)) {
    return Object.freeze({ userId: '' });
  }
  const hasProductIds = candidate.productIds !== undefined;
  const hasBranchIds = candidate.branchIds !== undefined;
  const productIds = Array.isArray(candidate.productIds)
    ? normalizeOptionalRoutingIdentifierList(candidate.productIds)
    : undefined;
  const branchIds = Array.isArray(candidate.branchIds)
    ? normalizeOptionalRoutingIdentifierList(candidate.branchIds)
    : undefined;
  const weight = candidate.weight;
  const managerOrder = candidate.managerOrder;
  const dailyLimitOverride = candidate.dailyLimitOverride;
  return Object.freeze({
    ...(candidate as DistributionCandidatePolicyEntry),
    userId: typeof candidate.userId === 'string' ? normalizeIdentifier(candidate.userId) : (candidate.userId as string),
    ...(hasProductIds ? { productIds: productIds ?? (candidate.productIds as readonly string[]) } : {}),
    ...(hasBranchIds ? { branchIds: branchIds ?? (candidate.branchIds as readonly string[]) } : {}),
    ...(weight !== undefined ? { weight } : {}),
    ...(managerOrder !== undefined ? { managerOrder } : {}),
    ...(dailyLimitOverride !== undefined ? { dailyLimitOverride } : {}),
  });
}

export interface PersistedPolicyNormalizationResult {
  readonly valid: boolean;
  readonly criteria: DistributionEligibilityCriteria;
  readonly candidates: readonly DistributionCandidatePolicyEntry[];
}

function normalizeTimeWindowForReadback(value: unknown): TimeWindowMinutes | undefined {
  if (value === undefined) return undefined;
  if (!isPlainRecord(value)) return undefined;
  const start = value.startMinuteOfDay;
  const end = value.endMinuteOfDay;
  if (
    typeof start === 'number' &&
    typeof end === 'number' &&
    Number.isInteger(start) &&
    Number.isInteger(end) &&
    start >= 0 &&
    start < 1440 &&
    end > start &&
    end <= 1440
  ) {
    return Object.freeze({ startMinuteOfDay: start, endMinuteOfDay: end });
  }
  return undefined;
}

function normalizeCandidateForReadback(
  candidate: DistributionCandidatePolicyEntry,
): DistributionCandidatePolicyEntry {
  const productIds = normalizeOptionalRoutingIdentifierList(candidate.productIds);
  const branchIds = normalizeOptionalRoutingIdentifierList(candidate.branchIds);
  return Object.freeze({
    userId: normalizeIdentifier(candidate.userId),
    ...(candidate.weight !== undefined ? { weight: candidate.weight } : {}),
    ...(candidate.managerOrder !== undefined ? { managerOrder: candidate.managerOrder } : {}),
    ...(productIds !== undefined ? { productIds } : {}),
    ...(branchIds !== undefined ? { branchIds } : {}),
    ...(candidate.dailyLimitOverride !== undefined ? { dailyLimitOverride: candidate.dailyLimitOverride } : {}),
  });
}

/**
 * Normalizes persisted policy `criteria` and `candidates` JSONB payloads read from storage.
 *
 * Fail-closed semantics for malformed legacy/corrupted JSONB inner shapes (null/non-object criteria,
 * array-as-object criteria, non-array `productIds`/`branchIds`/`allowedDaysOfWeek`, invalid
 * `timeWindowUtc`, non-array `candidates`, null/non-object candidate element, invalid candidate
 * `userId`/`productIds`/`branchIds`/`weight`/`managerOrder`/`dailyLimitOverride`):
 * - Never throws `TypeError` on readback.
 * - Returns `{ valid: false, criteria: Object.freeze({}), candidates: Object.freeze([]) }` when
 *   persisted `criteria` or `candidates` violates expected inner shapes, so callers can fail closed
 *   (e.g., marking the readback policy `active: false` with empty candidates so it can never match
 *   or select a recipient while remaining inspectable without crashing).
 * - For valid legacy unnormalized strings (padded/uppercase UUIDs or padded synthetic IDs),
 *   normalizes them identically to Lead routing identifiers.
 */
export function normalizePersistedPolicyJsonb(
  rawCriteria: unknown,
  rawCandidates: unknown,
): PersistedPolicyNormalizationResult {
  if (!hasValidPolicyCriteriaRoutingIds(rawCriteria) || !hasValidPolicyCandidateIds(rawCandidates)) {
    return Object.freeze({
      valid: false,
      criteria: Object.freeze({}),
      candidates: Object.freeze([]),
    });
  }

  const criteriaObj = rawCriteria as DistributionEligibilityCriteria;
  const productIds = normalizeOptionalRoutingIdentifierList(criteriaObj.productIds);
  const branchIds = normalizeOptionalRoutingIdentifierList(criteriaObj.branchIds);
  const allowedDaysOfWeek = Array.isArray(criteriaObj.allowedDaysOfWeek)
    ? Object.freeze([...criteriaObj.allowedDaysOfWeek])
    : undefined;
  const timeWindowUtc = normalizeTimeWindowForReadback(criteriaObj.timeWindowUtc);

  const normalizedCriteria: DistributionEligibilityCriteria = Object.freeze({
    ...(productIds !== undefined ? { productIds } : {}),
    ...(branchIds !== undefined ? { branchIds } : {}),
    ...(allowedDaysOfWeek !== undefined ? { allowedDaysOfWeek } : {}),
    ...(timeWindowUtc !== undefined ? { timeWindowUtc } : {}),
  });

  const normalizedCandidates = Object.freeze(
    (rawCandidates as readonly DistributionCandidatePolicyEntry[]).map(normalizeCandidateForReadback),
  );

  return Object.freeze({
    valid: true,
    criteria: normalizedCriteria,
    candidates: normalizedCandidates,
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
  if (!hasValidPolicyRoutingAndCandidateIds(policy)) {
    return Object.freeze({
      ...policy,
      active: false,
      criteria: Object.freeze({}),
      candidates: Object.freeze([]),
    });
  }
  const normalized = normalizePersistedPolicyJsonb(policy.criteria, policy.candidates);
  return {
    ...policy,
    criteria: normalized.criteria,
    candidates: normalized.candidates,
  };
}

export function normalizeLeadIdForComparison(leadId: string): string {
  return normalizeIdentifier(leadId);
}
