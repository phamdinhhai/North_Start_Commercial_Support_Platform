import { canonicalizePayload } from '../../domain/envelope/envelope';

export type CrmProvider = 'twenty' | 'erxes' | 'onechat' | 'chatwoot' | 'frappe' | 'hubspot' | 'salesforce';
export type MappingConfidence = 'observed' | 'inferred' | 'unknown' | 'conflicted';
/** ADR-013: canonical Dual-Mode CRM field authority taxonomy. */
export type FieldAuthority = 'north_start_authoritative' | 'external_observed' | 'unknown';
/** Legacy synthetic spike fieldAuthority tokens accepted through the explicit read adapter. */
export type LegacyFieldAuthority = 'north-star' | 'provider';
export type RawFieldAuthority = FieldAuthority | LegacyFieldAuthority;
export type ExternalRelationState = 'active' | 'merged' | 'reparented' | 'deleted';
export type MappingDiagnostic =
  | 'MALFORMED_INPUT'
  | 'DUPLICATE_MAPPING'
  | 'CONFLICTING_MAPPING'
  | 'CROSS_WORKSPACE_MAPPING'
  | 'EXTERNAL_OBJECT_MERGED'
  | 'EXTERNAL_OBJECT_REPARENTED'
  | 'EXTERNAL_OBJECT_DELETED';

export interface RawCrmMapping {
  readonly workspaceId: string;
  readonly provider: CrmProvider;
  readonly objectType: string;
  readonly externalId: string;
  /** Composite IDs preserve all provider identity components (e.g. portalId/orgId + objectId) in order. */
  readonly externalIdentity?: readonly string[];
  readonly internalLeadId: string;
  readonly fieldName: string;
  readonly providerValue: string;
  /** ADR-013 — defaults to 'unknown' when field authority has not been approved. */
  readonly fieldAuthority?: RawFieldAuthority;
  readonly confidence: MappingConfidence;
  readonly observedAt: string;
  readonly sourceEvidenceId: string;
  /** Optional external survivor ID when the CRM merges two contacts/deals externally. */
  readonly mergedIntoExternalId?: string;
  /** Optional parent account/company/deal external ID for reparenting detection. */
  readonly parentExternalId?: string;
  readonly previousParentExternalId?: string;
  /** ADR-013 Part D: soft or hard external CRM object deletion marker (quarantined, never deletes canonical records). */
  readonly externalDeleted?: boolean;
  /** Optional external deletion timestamp when the CRM reports when the record was deleted. */
  readonly deletedAt?: string;
}

export interface CrmMapping extends Omit<RawCrmMapping, 'fieldAuthority'> {
  readonly externalIdentity: readonly string[];
  readonly fieldAuthority: FieldAuthority;
  /** I-01 & ADR-013: external CRM Contact/Opportunity is never assumed equivalent to canonical Customer/Lead. */
  readonly contactLeadEquivalent: false;
  /** I-06 & ADR-012/ADR-013: external CRM merge/reparenting/deletion never triggers automatic canonical Lead/Customer merge. */
  readonly canonicalMergeApplied: false;
  /** I-05, I-12 & ADR-013 Part D: external CRM deletion never deletes canonical Lead/Customer/Evidence/Audit records. */
  readonly canonicalDeletionApplied: false;
  /** ADR-013 Part D: marks external projection stale when external object deletion is observed. */
  readonly externalProjectionStale: boolean;
  readonly relationState: ExternalRelationState;
  readonly provenance: 'synthetic-read-only';
  readonly isSynthetic: true;
}

export interface CrmMappingResult {
  readonly mappings: readonly CrmMapping[];
  readonly diagnostics: readonly MappingDiagnostic[];
}

const providers: readonly CrmProvider[] = ['twenty', 'erxes', 'onechat', 'chatwoot', 'frappe', 'hubspot', 'salesforce'];
const confidences: readonly MappingConfidence[] = ['observed', 'inferred', 'unknown', 'conflicted'];
const canonicalAuthorities: readonly FieldAuthority[] = ['north_start_authoritative', 'external_observed', 'unknown'];
const legacyAuthorityMap: Readonly<Record<LegacyFieldAuthority, FieldAuthority>> = {
  'north-star': 'north_start_authoritative',
  provider: 'external_observed',
};

/**
 * ADR-013 explicit read adapter: normalizes canonical or legacy spike `fieldAuthority` tokens
 * (`'north-star'` -> `'north_start_authoritative'`, `'provider'` -> `'external_observed'`,
 * undefined -> `'unknown'`). Returns `null` for any unrecognized token (fail-closed).
 */
export function adaptFieldAuthorityForRead(raw: unknown): FieldAuthority | null {
  if (raw === undefined) return 'unknown';
  if (typeof raw !== 'string') return null;
  if ((canonicalAuthorities as readonly string[]).includes(raw)) {
    return raw as FieldAuthority;
  }
  if (Object.prototype.hasOwnProperty.call(legacyAuthorityMap, raw)) {
    return legacyAuthorityMap[raw as LegacyFieldAuthority];
  }
  return null;
}

export function mapSyntheticCrmExternalIds(expectedWorkspaceId: string, rows: readonly RawCrmMapping[]): CrmMappingResult {
  const mappings: CrmMapping[] = [];
  const diagnostics = new Set<MappingDiagnostic>();
  const seen = new Map<string, string>();
  const objectLeadBindings = new Map<string, string>();
  const objectParentBindings = new Map<string, string>();

  for (const row of rows) {
    if (!isValid(row)) {
      diagnostics.add('MALFORMED_INPUT');
      continue;
    }
    if (row.workspaceId !== expectedWorkspaceId) {
      diagnostics.add('CROSS_WORKSPACE_MAPPING');
      continue;
    }

    const externalIdentity = row.externalIdentity ?? [row.externalId];
    const fieldAuthority = adaptFieldAuthorityForRead(row.fieldAuthority);
    if (fieldAuthority === null) {
      diagnostics.add('MALFORMED_INPUT');
      continue;
    }
    const objectKey = JSON.stringify([row.workspaceId, row.provider, row.objectType, externalIdentity]);
    const key = JSON.stringify([row.workspaceId, row.provider, row.objectType, externalIdentity, row.fieldName]);
    const fingerprint = canonicalizePayload({ ...row, externalIdentity, fieldAuthority });

    const prior = seen.get(key);
    if (prior !== undefined) {
      diagnostics.add(prior === fingerprint ? 'DUPLICATE_MAPPING' : 'CONFLICTING_MAPPING');
      continue;
    }

    const existingLead = objectLeadBindings.get(objectKey);
    if (existingLead !== undefined && existingLead !== row.internalLeadId) {
      diagnostics.add('CONFLICTING_MAPPING');
      continue;
    }
    objectLeadBindings.set(objectKey, row.internalLeadId);

    let relationState: ExternalRelationState = 'active';
    const priorParent = objectParentBindings.get(objectKey);
    if (row.parentExternalId !== undefined) {
      if ((priorParent !== undefined && priorParent !== row.parentExternalId)
        || (row.previousParentExternalId !== undefined && row.previousParentExternalId !== row.parentExternalId)) {
        relationState = 'reparented';
        diagnostics.add('EXTERNAL_OBJECT_REPARENTED');
      }
      objectParentBindings.set(objectKey, row.parentExternalId);
    }
    if (row.mergedIntoExternalId !== undefined) {
      relationState = 'merged';
      diagnostics.add('EXTERNAL_OBJECT_MERGED');
    }
    const isExternalDeleted = row.externalDeleted === true || row.deletedAt !== undefined;
    if (isExternalDeleted) {
      relationState = 'deleted';
      diagnostics.add('EXTERNAL_OBJECT_DELETED');
    }

    seen.set(key, fingerprint);
    mappings.push({
      ...row,
      externalIdentity,
      fieldAuthority,
      contactLeadEquivalent: false,
      canonicalMergeApplied: false,
      canonicalDeletionApplied: false,
      externalProjectionStale: isExternalDeleted,
      relationState,
      provenance: 'synthetic-read-only',
      isSynthetic: true,
    });
  }
  return { mappings, diagnostics: [...diagnostics].sort() };
}

function isValid(row: RawCrmMapping): boolean {
  if (!row || typeof row !== 'object' || !providers.includes(row.provider)) return false;
  for (const field of ['workspaceId', 'objectType', 'externalId', 'internalLeadId', 'fieldName', 'providerValue', 'observedAt', 'sourceEvidenceId'] as const) {
    if (typeof row[field] !== 'string' || row[field].trim().length === 0) return false;
  }
  if (row.externalIdentity !== undefined && (!Array.isArray(row.externalIdentity)
    || row.externalIdentity.length === 0
    || row.externalIdentity.some((part) => typeof part !== 'string' || part.trim().length === 0))) return false;
  for (const optionalField of ['mergedIntoExternalId', 'parentExternalId', 'previousParentExternalId', 'deletedAt'] as const) {
    const val = row[optionalField];
    if (val !== undefined && (typeof val !== 'string' || val.trim().length === 0)) return false;
  }
  if (row.externalDeleted !== undefined && typeof row.externalDeleted !== 'boolean') return false;
  if (row.externalDeleted === false && row.deletedAt !== undefined) return false;
  if (row.mergedIntoExternalId !== undefined && row.mergedIntoExternalId === row.externalId) return false;
  return adaptFieldAuthorityForRead(row.fieldAuthority) !== null
    && confidences.includes(row.confidence);
}
