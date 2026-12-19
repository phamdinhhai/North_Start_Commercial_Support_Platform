import { createHash } from 'node:crypto';

export type DurableRouteProvider = 'pancake' | 'meta-ads' | 'tiktok-ads' | 'google-ads';
export type DurableObjectType =
  | 'conversation_message'
  | 'customer_profile'
  | 'ads_reporting_observation'
  | 'ads_creative'
  | 'lead_form_submission'
  | 'pos_order'
  | 'media_asset'
  | 'page_statistics'
  | 'staff_performance';

export type DurableRouteFamily =
  | 'official_rest_sdk_mcp'
  | 'provider_webhook_push'
  | 'official_event_stream_ws'
  | 'native_bulk_scheduled_export'
  | 'browser_assisted_export'
  | 'managed_oss_elt'
  | 'provider_downstream_destination'
  | 'manual_controlled_import';

export type DurableAcquisitionMode =
  | 'ongoing_events'
  | 'on_demand_enrichment'
  | 'reconciliation'
  | 'backfill'
  | 'manual_import';

export type DurableQualificationState =
  | 'QUALIFIED_OFFLINE'
  | 'QUALIFIED_LIVE'
  | 'RESEARCH_ONLY'
  | 'COMPARATIVE_NOT_ACTIVATED'
  | 'UNSUPPORTED'
  | 'SUSPENDED'
  | 'DENIED'
  | 'EXPIRED';

export type DurableAdaptiveJobStatus =
  | 'queued'
  | 'leased'
  | 'running'
  | 'partial'
  | 'completed'
  | 'failed'
  | 'backpressure_deferred'
  | 'cancelled'
  | 'denied'
  | 'expired';

export const TERMINAL_ADAPTIVE_JOB_STATUSES: ReadonlySet<DurableAdaptiveJobStatus> = new Set([
  'completed',
  'cancelled',
  'denied',
  'expired',
]);

export const VALID_ADAPTIVE_JOB_TRANSITIONS: Readonly<Record<DurableAdaptiveJobStatus, ReadonlySet<DurableAdaptiveJobStatus>>> = {
  queued: new Set(['leased', 'running', 'cancelled', 'denied', 'expired']),
  backpressure_deferred: new Set(['queued', 'cancelled', 'denied', 'expired']),
  leased: new Set(['running', 'queued', 'failed', 'cancelled', 'expired']),
  running: new Set(['running', 'partial', 'completed', 'failed', 'queued', 'cancelled', 'expired', 'denied']),
  partial: new Set(['queued', 'leased', 'running', 'completed', 'failed', 'cancelled']),
  failed: new Set(['queued', 'cancelled']),
  completed: new Set([]),
  cancelled: new Set([]),
  denied: new Set([]),
  expired: new Set([]),
};

export interface DurableAdaptiveRoute {
  readonly workspaceId: string;
  readonly routeId: string;
  readonly connectionId: string | null;
  readonly provider: DurableRouteProvider;
  readonly accountOrResource: string;
  readonly objectType: DurableObjectType;
  readonly routeFamily: DurableRouteFamily;
  readonly acquisitionModes: readonly DurableAcquisitionMode[];
  readonly fieldCoverage: readonly string[];
  readonly allowedScope: readonly string[];
  readonly authorizationGrantRef: string | null;
  readonly credentialId: string | null;
  readonly qualificationState: DurableQualificationState;
  readonly freshnessTargetMinutes: number | null;
  readonly retentionPolicy: string;
  readonly costEstimate: 'zero_native' | 'low_api_quota' | 'medium_compute' | 'paid_external_gated';
  readonly rateLimitBehavior: string;
  readonly replaySupport: string;
  readonly authorityPrecedence: number;
  readonly contentPrivacyBoundary: 'full_authorized_content' | 'metadata_only_adr009' | 'none';
  readonly lastSuccessAt: string | null;
  readonly lastFailureReason: string | null;
  readonly unavailableReason: string | null;
}

export interface DurableAdaptiveJob {
  readonly jobId: string;
  readonly workspaceId: string;
  readonly routeId: string;
  readonly idempotencyKey: string;
  readonly provider: DurableRouteProvider;
  readonly accountOrResource: string;
  readonly objectType: DurableObjectType;
  readonly mode: DurableAcquisitionMode;
  readonly priorityRank: number;
  readonly status: DurableAdaptiveJobStatus;
  readonly requestedBy: 'human_operator' | 'system_scheduler' | 'ai_agent_proposal';
  readonly partitionStart: string | null;
  readonly partitionEnd: string | null;
  readonly checkpointCursor: string | null;
  readonly attemptCount: number;
  readonly maxRetries: number;
  readonly fencingToken: number;
  readonly leaseOwner: string | null;
  readonly leaseExpiresAt: string | null;
  readonly executionReceipt: Readonly<Record<string, unknown>> | null;
  readonly lastError: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly finishedAt: string | null;
}

export type RevisionFieldValue = string | number | boolean | null | '__UNKNOWN__';

export type RevisionAwareDisposition =
  | 'admitted'
  | 'exact_duplicate'
  | 'complementary_enriched'
  | 'authoritative_revision'
  | 'late_older_ignored'
  | 'conflict_visible'
  | 'deleted_or_revoked';

export interface RevisionAwareDelivery {
  readonly routeId: string;
  readonly routeFamily: DurableRouteFamily;
  readonly authorityPrecedence: number;
  readonly provider: DurableRouteProvider;
  readonly accountOrResource: string;
  readonly objectType: DurableObjectType;
  readonly nativeKey: string;
  readonly partitionDay: string | null;
  readonly occurredAt: string;
  /** Report snapshot or provider update timestamp; defaults to occurredAt when omitted. */
  readonly effectiveAt?: string;
  /** Optional provider revision/version string (lexicographically or numerically comparable). */
  readonly sourceVersion?: string | null;
  readonly lifecycleAction?: 'upsert' | 'delete' | 'revoke';
  readonly fields: Readonly<Record<string, RevisionFieldValue>>;
  readonly rawPayload?: Readonly<Record<string, unknown>>;
}

export interface RevisionFieldProvenance {
  readonly field: string;
  readonly value: string | number | boolean | null;
  readonly isExplicitNull: boolean;
  readonly routeId: string;
  readonly routeFamily: DurableRouteFamily;
  readonly receiptId: string;
  readonly authorityPrecedence: number;
  readonly effectiveAt: string;
  readonly sourceVersion: string | null;
  readonly ingestedAt: string;
}

export interface RevisionFieldConflict {
  readonly field: string;
  readonly winningRouteId: string;
  readonly winningValue: string | number | boolean | null;
  readonly conflictingRouteId: string;
  readonly conflictingValue: string | number | boolean | null;
  readonly effectiveAt: string;
  readonly status: 'CONFLICT_VISIBLE';
}

export interface ReconciledStateSnapshot {
  readonly lifecycleState: 'active' | 'deleted' | 'revoked';
  readonly latestEffectiveAt: string;
  readonly latestSourceVersion: string | null;
  readonly resolvedFields: Readonly<Record<string, string | number | boolean | null>>;
  readonly fieldProvenance: Readonly<Record<string, RevisionFieldProvenance>>;
  readonly conflicts: readonly RevisionFieldConflict[];
}

export class DurableAdaptiveError extends Error {
  constructor(readonly code: string, readonly status: number, message?: string) {
    super(message ? `${code}: ${message}` : code);
    this.name = 'DurableAdaptiveError';
  }
}

export function compareRevisionOrder(
  incoming: { readonly effectiveAt: string; readonly sourceVersion: string | null },
  prior: { readonly effectiveAt: string; readonly sourceVersion: string | null },
): 'newer' | 'older' | 'same' {
  if (incoming.sourceVersion !== null && prior.sourceVersion !== null && incoming.sourceVersion !== prior.sourceVersion) {
    const aNum = Number(incoming.sourceVersion);
    const bNum = Number(prior.sourceVersion);
    if (Number.isFinite(aNum) && Number.isFinite(bNum)) {
      return aNum > bNum ? 'newer' : 'older';
    }
    return incoming.sourceVersion > prior.sourceVersion ? 'newer' : 'older';
  }
  const incMs = Date.parse(incoming.effectiveAt);
  const priMs = Date.parse(prior.effectiveAt);
  if (incMs > priMs) return 'newer';
  if (incMs < priMs) return 'older';
  return 'same';
}

export function computeDeliveryDigest(delivery: RevisionAwareDelivery): string {
  const sortedFields = Object.fromEntries(
    Object.keys(delivery.fields).sort().map((k) => [k, delivery.fields[k]]),
  );
  return createHash('sha256')
    .update(JSON.stringify({
      nativeKey: delivery.nativeKey,
      effectiveAt: delivery.effectiveAt ?? delivery.occurredAt,
      sourceVersion: delivery.sourceVersion ?? null,
      lifecycleAction: delivery.lifecycleAction ?? 'upsert',
      fields: sortedFields,
    }), 'utf8')
    .digest('hex')
    .slice(0, 32);
}

/**
 * §4 Revision-Aware Cross-Route Reconciliation Engine.
 * Correctly distinguishes all 8 semantic cases:
 * exact_duplicate, complementary_enriched, authoritative_revision (including equal precedence!),
 * late_older_ignored, conflict_visible, deleted_or_revoked, unknown_value, and explicit_source_null.
 */
export function reconcileRevisionAwareObservation(
  prior: ReconciledStateSnapshot | null,
  delivery: RevisionAwareDelivery,
  receiptId: string,
  ingestedAt: string,
): { readonly disposition: RevisionAwareDisposition; readonly next: ReconciledStateSnapshot } {
  const effectiveAt = delivery.effectiveAt ?? delivery.occurredAt;
  const sourceVersion = delivery.sourceVersion ?? null;
  const lifecycleAction = delivery.lifecycleAction ?? 'upsert';

  if (!prior) {
    const resolved: Record<string, string | number | boolean | null> = {};
    const prov: Record<string, RevisionFieldProvenance> = {};
    for (const [field, rawVal] of Object.entries(delivery.fields)) {
      if (rawVal === undefined || rawVal === '__UNKNOWN__') continue;
      resolved[field] = rawVal;
      prov[field] = {
        field, value: rawVal, isExplicitNull: rawVal === null,
        routeId: delivery.routeId, routeFamily: delivery.routeFamily, receiptId,
        authorityPrecedence: delivery.authorityPrecedence, effectiveAt, sourceVersion, ingestedAt,
      };
    }
    const lifecycleState = lifecycleAction === 'delete' ? 'deleted' : lifecycleAction === 'revoke' ? 'revoked' : 'active';
    return {
      disposition: lifecycleState === 'active' ? 'admitted' : 'deleted_or_revoked',
      next: {
        lifecycleState,
        latestEffectiveAt: effectiveAt,
        latestSourceVersion: sourceVersion,
        resolvedFields: resolved,
        fieldProvenance: prov,
        conflicts: [],
      },
    };
  }

  // Deletion or revocation with same or newer effective time transitions lifecycle cleanly while preserving raw receipts.
  const recordOrder = compareRevisionOrder(
    { effectiveAt, sourceVersion },
    { effectiveAt: prior.latestEffectiveAt, sourceVersion: prior.latestSourceVersion },
  );
  if (lifecycleAction === 'delete' || lifecycleAction === 'revoke') {
    if (recordOrder === 'older') {
      return { disposition: 'late_older_ignored', next: prior };
    }
    return {
      disposition: 'deleted_or_revoked',
      next: {
        ...prior,
        lifecycleState: lifecycleAction === 'delete' ? 'deleted' : 'revoked',
        latestEffectiveAt: recordOrder === 'newer' ? effectiveAt : prior.latestEffectiveAt,
        latestSourceVersion: recordOrder === 'newer' && sourceVersion !== null ? sourceVersion : prior.latestSourceVersion,
      },
    };
  }

  const nextFields: Record<string, string | number | boolean | null> = { ...prior.resolvedFields };
  const nextProv: Record<string, RevisionFieldProvenance> = { ...prior.fieldProvenance };
  const nextConflicts: RevisionFieldConflict[] = [...prior.conflicts];

  let enrichedAny = false;
  let revisedAny = false;
  let ignoredOlderAny = false;
  let conflictAny = false;

  for (const [field, rawVal] of Object.entries(delivery.fields)) {
    // Unknown sentinel or omitted value NEVER overwrites a known field.
    if (rawVal === undefined || rawVal === '__UNKNOWN__') continue;

    const existing = nextProv[field];
    if (!existing) {
      // Complementary observation fills a previously absent/unknown field.
      nextFields[field] = rawVal;
      nextProv[field] = {
        field, value: rawVal, isExplicitNull: rawVal === null,
        routeId: delivery.routeId, routeFamily: delivery.routeFamily, receiptId,
        authorityPrecedence: delivery.authorityPrecedence, effectiveAt, sourceVersion, ingestedAt,
      };
      enrichedAny = true;
      continue;
    }

    const fieldOrder = compareRevisionOrder(
      { effectiveAt, sourceVersion },
      { effectiveAt: existing.effectiveAt, sourceVersion: existing.sourceVersion },
    );

    if (existing.value === rawVal) {
      // Same value: if incoming is a newer authoritative revision, refresh provenance metadata without conflict.
      if (fieldOrder === 'newer' && delivery.authorityPrecedence <= existing.authorityPrecedence) {
        nextProv[field] = {
          field, value: rawVal, isExplicitNull: rawVal === null,
          routeId: delivery.routeId, routeFamily: delivery.routeFamily, receiptId,
          authorityPrecedence: delivery.authorityPrecedence, effectiveAt, sourceVersion, ingestedAt,
        };
      }
      continue;
    }

    // Values differ! Check revision chronology & authority precedence:
    if (fieldOrder === 'older') {
      // Late older observation MUST NOT regress canonical state!
      ignoredOlderAny = true;
      continue;
    }

    if (fieldOrder === 'newer' && delivery.authorityPrecedence <= existing.authorityPrecedence) {
      // New authoritative revision (equal OR higher authority precedence!) updates stale value (including explicit source null!).
      nextFields[field] = rawVal;
      nextProv[field] = {
        field, value: rawVal, isExplicitNull: rawVal === null,
        routeId: delivery.routeId, routeFamily: delivery.routeFamily, receiptId,
        authorityPrecedence: delivery.authorityPrecedence, effectiveAt, sourceVersion, ingestedAt,
      };
      revisedAny = true;
      continue;
    }

    // Same effective snapshot (or lower-authority route disagreeing) -> genuine visible conflict!
    conflictAny = true;
    const incomingWins = delivery.authorityPrecedence < existing.authorityPrecedence;
    if (incomingWins) {
      nextFields[field] = rawVal;
      nextProv[field] = {
        field, value: rawVal, isExplicitNull: rawVal === null,
        routeId: delivery.routeId, routeFamily: delivery.routeFamily, receiptId,
        authorityPrecedence: delivery.authorityPrecedence, effectiveAt, sourceVersion, ingestedAt,
      };
      nextConflicts.push({
        field, winningRouteId: delivery.routeId, winningValue: rawVal,
        conflictingRouteId: existing.routeId, conflictingValue: existing.value, effectiveAt, status: 'CONFLICT_VISIBLE',
      });
    } else {
      nextConflicts.push({
        field, winningRouteId: existing.routeId, winningValue: existing.value,
        conflictingRouteId: delivery.routeId, conflictingValue: rawVal, effectiveAt, status: 'CONFLICT_VISIBLE',
      });
    }
  }

  const disposition: RevisionAwareDisposition = conflictAny
    ? 'conflict_visible'
    : revisedAny
      ? 'authoritative_revision'
      : enrichedAny
        ? 'complementary_enriched'
        : ignoredOlderAny
          ? 'late_older_ignored'
          : 'exact_duplicate';

  return {
    disposition,
    next: {
      lifecycleState: prior.lifecycleState,
      latestEffectiveAt: recordOrder === 'newer' ? effectiveAt : prior.latestEffectiveAt,
      latestSourceVersion: recordOrder === 'newer' && sourceVersion !== null ? sourceVersion : prior.latestSourceVersion,
      resolvedFields: nextFields,
      fieldProvenance: nextProv,
      conflicts: nextConflicts,
    },
  };
}
