import { canonicalizePayload } from '../../domain/envelope/envelope';

export type HubSpotCrmObjectType = 'contact' | 'company' | 'deal';

/** ADR-013: canonical Dual-Mode CRM field authority taxonomy. */
export type CrmObservationFieldAuthority = 'north_start_authoritative' | 'external_observed' | 'unknown';

export type CrmObservationRelationState = 'active' | 'merged' | 'reparented' | 'deleted';

export type CrmObservationDiagnostic =
  | 'MALFORMED_INPUT'
  | 'DUPLICATE_OBSERVATION'
  | 'EXTERNAL_OBJECT_MERGED'
  | 'EXTERNAL_OBJECT_REPARENTED'
  | 'EXTERNAL_OBJECT_DELETED';

export interface HubSpotRawObjectRow {
  readonly id?: unknown;
  readonly archived?: unknown;
  readonly properties?: unknown;
  readonly createdAt?: unknown;
  readonly updatedAt?: unknown;
  readonly archivedAt?: unknown;
}

export interface NormalizedHubSpotCrmObservation {
  readonly workspaceId: string;
  readonly connectionId: string;
  readonly portalId: string;
  readonly provider: 'hubspot';
  readonly connectorId: string;
  readonly objectType: HubSpotCrmObjectType;
  readonly externalId: string;
  readonly externalIdentity: readonly [string, string];
  readonly fieldAuthority: 'external_observed';
  readonly contactLeadEquivalent: false;
  readonly canonicalMergeApplied: false;
  readonly canonicalDeletionApplied: false;
  readonly externalProjectionStale: boolean;
  readonly relationState: CrmObservationRelationState;
  readonly observedAt: string;
  readonly propertiesDigest: string;
  readonly archived: boolean;
}

export interface HubSpotNormalizationResult {
  readonly observations: readonly NormalizedHubSpotCrmObservation[];
  readonly diagnostics: readonly CrmObservationDiagnostic[];
  readonly invalidCount: number;
  readonly duplicateCount: number;
  readonly quarantinedDeletedCount: number;
}

const VALID_ID_RE = /^[A-Za-z0-9._:-]{1,128}$/;

/**
 * ADR-013 read-only normalizer for HubSpot CRM objects (contacts/companies/deals).
 * - Enforces `fieldAuthority: 'external_observed'`
 * - Preserves `contactLeadEquivalent: false`, `canonicalMergeApplied: false`, `canonicalDeletionApplied: false`
 * - Quarantines archived/deleted external objects with `externalProjectionStale: true` without mutating canonical records
 */
export class ExternalCrmObservationNormalizer {
  normalizeHubSpotBatch(input: {
    readonly workspaceId: string;
    readonly connectionId: string;
    readonly portalId: string;
    readonly connectorId: string;
    readonly observedAt: string;
    readonly contacts: readonly unknown[];
    readonly companies: readonly unknown[];
    readonly deals: readonly unknown[];
  }): HubSpotNormalizationResult {
    const observations: NormalizedHubSpotCrmObservation[] = [];
    const diagnostics = new Set<CrmObservationDiagnostic>();
    const seen = new Set<string>();
    let invalidCount = 0;
    let duplicateCount = 0;
    let quarantinedDeletedCount = 0;

    const groups: readonly [HubSpotCrmObjectType, readonly unknown[]][] = [
      ['contact', input.contacts],
      ['company', input.companies],
      ['deal', input.deals],
    ];

    for (const [objectType, rows] of groups) {
      for (const raw of rows) {
        if (!isRecord(raw) || typeof raw.id !== 'string' || !VALID_ID_RE.test(raw.id.trim())) {
          invalidCount += 1;
          diagnostics.add('MALFORMED_INPUT');
          continue;
        }
        const externalId = raw.id.trim();
        const dedupeKey = `${objectType}:${input.portalId}:${externalId}`;
        if (seen.has(dedupeKey)) {
          duplicateCount += 1;
          diagnostics.add('DUPLICATE_OBSERVATION');
          continue;
        }
        seen.add(dedupeKey);

        const props = isRecord(raw.properties) ? raw.properties : {};
        const archived = raw.archived === true || (typeof raw.archivedAt === 'string' && raw.archivedAt.trim().length > 0);
        const mergedInto = typeof props.hs_merged_object_ids === 'string' && props.hs_merged_object_ids.trim().length > 0;
        let relationState: CrmObservationRelationState = 'active';
        if (mergedInto) {
          relationState = 'merged';
          diagnostics.add('EXTERNAL_OBJECT_MERGED');
        }
        if (archived) {
          relationState = 'deleted';
          quarantinedDeletedCount += 1;
          diagnostics.add('EXTERNAL_OBJECT_DELETED');
        }

        observations.push({
          workspaceId: input.workspaceId,
          connectionId: input.connectionId,
          portalId: input.portalId,
          provider: 'hubspot',
          connectorId: input.connectorId,
          objectType,
          externalId,
          externalIdentity: [input.portalId, externalId],
          fieldAuthority: 'external_observed',
          contactLeadEquivalent: false,
          canonicalMergeApplied: false,
          canonicalDeletionApplied: false,
          externalProjectionStale: archived,
          relationState,
          observedAt: input.observedAt,
          propertiesDigest: canonicalizePayload(props),
          archived,
        });
      }
    }

    return {
      observations,
      diagnostics: [...diagnostics].sort(),
      invalidCount,
      duplicateCount,
      quarantinedDeletedCount,
    };
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
