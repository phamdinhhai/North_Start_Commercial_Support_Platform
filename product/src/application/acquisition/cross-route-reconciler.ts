import { createHash, randomUUID } from 'node:crypto';
import type { AuthContext } from '../../ports/auth';
import {
  AdaptiveAcquisitionError,
  requireAdaptiveActor,
  type AdaptiveRouteDescriptor,
  type AdaptiveRouteFamily,
} from './adaptive-route-registry';

export interface RouteDeliveryObservation {
  readonly routeId: string;
  readonly routeFamily: AdaptiveRouteFamily;
  readonly authorityPrecedence: number;
  readonly provider: AdaptiveRouteDescriptor['provider'];
  readonly accountOrResource: string;
  readonly objectType: AdaptiveRouteDescriptor['objectType'];
  /** Canonical resource-scoped business key (e.g. `conv-1:msg-42` or `cmp-1:2026-12-10:VND`). */
  readonly nativeKey: string;
  readonly partitionDay: string | null;
  readonly occurredAt: string;
  readonly fields: Readonly<Record<string, string | number | boolean | null>>;
  readonly rawChecksum?: string;
}

export interface ImmutableRouteReceipt {
  readonly receiptId: string;
  readonly workspaceId: string;
  readonly routeId: string;
  readonly routeFamily: AdaptiveRouteFamily;
  readonly authorityPrecedence: number;
  readonly nativeKey: string;
  readonly occurredAt: string;
  readonly ingestedAt: string;
  readonly contentDigest: string;
  readonly disposition: 'admitted' | 'duplicate_cross_route' | 'duplicate_same_route' | 'conflict_visible';
}

export interface FieldProvenanceEntry {
  readonly field: string;
  readonly value: string | number | boolean | null;
  readonly routeId: string;
  readonly routeFamily: AdaptiveRouteFamily;
  readonly receiptId: string;
  readonly authorityPrecedence: number;
  readonly occurredAt: string;
  readonly ingestedAt: string;
}

export interface VisibleFieldConflict {
  readonly field: string;
  readonly winningRouteId: string;
  readonly winningValue: string | number | boolean | null;
  readonly conflictingRouteId: string;
  readonly conflictingValue: string | number | boolean | null;
  readonly status: 'CONFLICT_VISIBLE';
}

export interface CanonicalReconciledRecord {
  readonly canonicalKey: string;
  readonly workspaceId: string;
  readonly provider: AdaptiveRouteDescriptor['provider'];
  readonly accountOrResource: string;
  readonly objectType: AdaptiveRouteDescriptor['objectType'];
  readonly nativeKey: string;
  readonly partitionDay: string | null;
  readonly occurredAt: string;
  readonly firstIngestedAt: string;
  readonly lastIngestedAt: string;
  readonly observedViaRoutes: readonly string[];
  readonly observedViaFamilies: readonly AdaptiveRouteFamily[];
  readonly receiptIds: readonly string[];
  readonly resolvedFields: Readonly<Record<string, string | number | boolean | null>>;
  readonly fieldProvenance: Readonly<Record<string, FieldProvenanceEntry>>;
  readonly conflicts: readonly VisibleFieldConflict[];
  readonly hasVisibleConflict: boolean;
}

export interface BulkCsvParseResult {
  readonly ok: boolean;
  readonly fileSha256: string;
  readonly rows: readonly RouteDeliveryObservation[];
  readonly quarantineReason: string | null;
  readonly missingColumns: readonly string[];
  readonly unexpectedColumns: readonly string[];
}

export interface AcquisitionMetricsSnapshot {
  readonly totalDeliveries: number;
  readonly uniqueCanonicalRecords: number;
  readonly duplicateDeliveries: number;
  readonly duplicateRate: number;
  readonly visibleConflictCount: number;
  readonly backfillCoverage: number | 'UNKNOWN';
  readonly medianEventLagMs: number | null;
  readonly fieldCompletenessRatio: number;
  readonly routeFamilyCounts: Readonly<Record<string, number>>;
}

function stableDigest(value: unknown): string {
  const normalized =
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.keys(value as Record<string, unknown>).sort().map((k) => [k, (value as Record<string, unknown>)[k]]))
      : value;
  return createHash('sha256').update(JSON.stringify(normalized), 'utf8').digest('hex').slice(0, 32);
}

/**
 * §3.4 / §7 Controlled Bulk / Scheduled CSV Export Parser with SHA-256 checksum,
 * schema-drift detection, and explicit refusal of emailed download links masquerading as files.
 */
export function parseControlledAdsBulkCsvExport(input: {
  readonly csvText: string;
  readonly provider: 'meta-ads' | 'tiktok-ads';
  readonly accountOrResource: string;
  readonly routeId: string;
  readonly authorityPrecedence?: number;
  readonly expectedColumns?: readonly string[];
}): BulkCsvParseResult {
  const trimmed = input.csvText.trim();
  const fileSha256 = createHash('sha256').update(trimmed, 'utf8').digest('hex');

  // §3.4: Never represent an emailed download URL as an automatically accessible file attachment.
  if (/^https?:\/\//i.test(trimmed) || (!trimmed.includes('\n') && /https?:\/\/\S+/i.test(trimmed))) {
    return {
      ok: false,
      fileSha256,
      rows: [],
      quarantineReason: 'EMAILED_LINK_NOT_FILE_ATTACHMENT',
      missingColumns: [],
      unexpectedColumns: [],
    };
  }

  const lines = trimmed.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length < 2) {
    return { ok: false, fileSha256, rows: [], quarantineReason: 'EMPTY_EXPORT_FILE', missingColumns: [], unexpectedColumns: [] };
  }

  const headers = lines[0]!.split(',').map((h) => h.trim());
  const required = input.expectedColumns ?? ['campaign_id', 'campaign_name', 'date', 'currency', 'impressions', 'clicks', 'spend'];
  const missingColumns = required.filter((col) => !headers.includes(col));
  const allowedSet = new Set([...required, 'conversions', 'leads', 'reach', 'frequency', 'timezone']);
  const unexpectedColumns = headers.filter((col) => !allowedSet.has(col));

  if (missingColumns.length > 0 || unexpectedColumns.length > 0) {
    return {
      ok: false,
      fileSha256,
      rows: [],
      quarantineReason: 'SCHEMA_DRIFT_QUARANTINED',
      missingColumns,
      unexpectedColumns,
    };
  }

  const rows: RouteDeliveryObservation[] = [];
  for (let i = 1; i < lines.length; i += 1) {
    const cells = lines[i]!.split(',').map((c) => c.trim());
    if (cells.length !== headers.length) {
      return { ok: false, fileSha256, rows: [], quarantineReason: 'ROW_COLUMN_COUNT_MISMATCH', missingColumns: [], unexpectedColumns: [] };
    }
    const rec: Record<string, string> = {};
    headers.forEach((h, idx) => { rec[h] = cells[idx] ?? ''; });
    const campaignId = rec.campaign_id;
    const day = rec.date;
    const currency = rec.currency?.toUpperCase();
    const impressions = Number(rec.impressions);
    const clicks = Number(rec.clicks);
    const spend = Number(rec.spend);
    if (!campaignId || !/^\d{4}-\d{2}-\d{2}$/.test(day ?? '') || !/^[A-Z]{3}$/.test(currency ?? '') ||
      !Number.isFinite(impressions) || impressions < 0 || !Number.isFinite(clicks) || clicks < 0 || !Number.isFinite(spend) || spend < 0) {
      return { ok: false, fileSha256, rows: [], quarantineReason: 'MALFORMED_EXPORT_ROW', missingColumns: [], unexpectedColumns: [] };
    }
    rows.push({
      routeId: input.routeId,
      routeFamily: 'native_bulk_scheduled_export',
      authorityPrecedence: input.authorityPrecedence ?? 2,
      provider: input.provider,
      accountOrResource: input.accountOrResource,
      objectType: 'ads_reporting_observation',
      nativeKey: `${input.accountOrResource}/campaigns/${campaignId}:${day}:${currency}`,
      partitionDay: day,
      occurredAt: `${day}T00:00:00.000Z`,
      rawChecksum: fileSha256,
      fields: {
        campaignId,
        campaignName: rec.campaign_name || null,
        currency,
        impressions,
        clicks,
        spend,
        ...(rec.conversions !== undefined && rec.conversions !== '' ? { conversions: Number(rec.conversions) } : {}),
      },
    });
  }
  return { ok: true, fileSha256, rows: Object.freeze(rows), quarantineReason: null, missingColumns: [], unexpectedColumns: [] };
}

/**
 * §5 / §7 Multi-Route Reconciler & Immutable Receipt Ledger.
 * Guarantees zero double-counting across distinct route families, field-level provenance,
 * explicit visible conflict retention (`CONFLICT_VISIBLE`), and workspace isolation.
 */
export class CrossRouteReconciler {
  private readonly records = new Map<string, CanonicalReconciledRecord>();
  private readonly receipts: ImmutableRouteReceipt[] = [];
  private readonly eventLagsMs: number[] = [];

  constructor(private readonly now: () => Date = () => new Date()) {}

  ingest(actor: AuthContext | null, obs: RouteDeliveryObservation): { readonly receipt: ImmutableRouteReceipt; readonly record: CanonicalReconciledRecord } {
    const auth = requireAdaptiveActor(actor);
    const occurredMs = Date.parse(obs.occurredAt);
    if (!Number.isFinite(occurredMs)) {
      throw new AdaptiveAcquisitionError('INPUT_INVALID', 400, 'occurredAt must be a valid ISO timestamp');
    }
    const ingestedAt = this.now().toISOString();
    const lagMs = Math.max(0, Date.parse(ingestedAt) - occurredMs);
    this.eventLagsMs.push(lagMs);

    const canonicalKey = `${auth.workspaceId}|${obs.provider}|${obs.objectType}|${obs.accountOrResource}|${obs.nativeKey}`;
    const contentDigest = stableDigest(obs.fields);
    const receiptId = randomUUID();
    const existing = this.records.get(canonicalKey);

    if (!existing) {
      const provenance: Record<string, FieldProvenanceEntry> = {};
      for (const [field, value] of Object.entries(obs.fields)) {
        if (value === null || value === undefined) continue;
        provenance[field] = Object.freeze({
          field, value, routeId: obs.routeId, routeFamily: obs.routeFamily,
          receiptId, authorityPrecedence: obs.authorityPrecedence, occurredAt: obs.occurredAt, ingestedAt,
        });
      }
      const receipt: ImmutableRouteReceipt = Object.freeze({
        receiptId, workspaceId: auth.workspaceId, routeId: obs.routeId, routeFamily: obs.routeFamily,
        authorityPrecedence: obs.authorityPrecedence, nativeKey: obs.nativeKey, occurredAt: obs.occurredAt,
        ingestedAt, contentDigest, disposition: 'admitted',
      });
      this.receipts.push(receipt);
      const record: CanonicalReconciledRecord = Object.freeze({
        canonicalKey, workspaceId: auth.workspaceId, provider: obs.provider, accountOrResource: obs.accountOrResource,
        objectType: obs.objectType, nativeKey: obs.nativeKey, partitionDay: obs.partitionDay,
        occurredAt: obs.occurredAt, firstIngestedAt: ingestedAt, lastIngestedAt: ingestedAt,
        observedViaRoutes: Object.freeze([obs.routeId]),
        observedViaFamilies: Object.freeze([obs.routeFamily]),
        receiptIds: Object.freeze([receiptId]),
        resolvedFields: Object.freeze({ ...obs.fields }),
        fieldProvenance: Object.freeze(provenance),
        conflicts: Object.freeze([]),
        hasVisibleConflict: false,
      });
      this.records.set(canonicalKey, record);
      return { receipt, record };
    }

    const nextFields: Record<string, string | number | boolean | null> = { ...existing.resolvedFields };
    const nextProv: Record<string, FieldProvenanceEntry> = { ...existing.fieldProvenance };
    const nextConflicts: VisibleFieldConflict[] = [...existing.conflicts];
    let conflictDetected = false;

    for (const [field, incomingValue] of Object.entries(obs.fields)) {
      if (incomingValue === null || incomingValue === undefined) continue;
      const priorEntry = nextProv[field];
      if (!priorEntry) {
        // Enrichment from a complementary route fills missing fields without conflict.
        nextFields[field] = incomingValue;
        nextProv[field] = Object.freeze({
          field, value: incomingValue, routeId: obs.routeId, routeFamily: obs.routeFamily,
          receiptId, authorityPrecedence: obs.authorityPrecedence, occurredAt: obs.occurredAt, ingestedAt,
        });
        continue;
      }
      if (priorEntry.value === incomingValue) continue;

      // Conflicting values across routes are ALWAYS preserved visibly (never silently overwritten!).
      conflictDetected = true;
      const incomingWins = obs.authorityPrecedence < priorEntry.authorityPrecedence;
      if (incomingWins) {
        nextFields[field] = incomingValue;
        nextProv[field] = Object.freeze({
          field, value: incomingValue, routeId: obs.routeId, routeFamily: obs.routeFamily,
          receiptId, authorityPrecedence: obs.authorityPrecedence, occurredAt: obs.occurredAt, ingestedAt,
        });
        nextConflicts.push(Object.freeze({
          field, winningRouteId: obs.routeId, winningValue: incomingValue,
          conflictingRouteId: priorEntry.routeId, conflictingValue: priorEntry.value, status: 'CONFLICT_VISIBLE',
        }));
      } else {
        nextConflicts.push(Object.freeze({
          field, winningRouteId: priorEntry.routeId, winningValue: priorEntry.value,
          conflictingRouteId: obs.routeId, conflictingValue: incomingValue, status: 'CONFLICT_VISIBLE',
        }));
      }
    }

    const sameRoute = existing.observedViaRoutes.includes(obs.routeId);
    const disposition: ImmutableRouteReceipt['disposition'] = conflictDetected
      ? 'conflict_visible'
      : sameRoute
        ? 'duplicate_same_route'
        : 'duplicate_cross_route';
    const receipt: ImmutableRouteReceipt = Object.freeze({
      receiptId, workspaceId: auth.workspaceId, routeId: obs.routeId, routeFamily: obs.routeFamily,
      authorityPrecedence: obs.authorityPrecedence, nativeKey: obs.nativeKey, occurredAt: obs.occurredAt,
      ingestedAt, contentDigest, disposition,
    });
    this.receipts.push(receipt);

    const routes = sameRoute ? existing.observedViaRoutes : Object.freeze([...existing.observedViaRoutes, obs.routeId]);
    const families = existing.observedViaFamilies.includes(obs.routeFamily)
      ? existing.observedViaFamilies
      : Object.freeze([...existing.observedViaFamilies, obs.routeFamily]);
    const updated: CanonicalReconciledRecord = Object.freeze({
      ...existing,
      lastIngestedAt: ingestedAt,
      observedViaRoutes: routes,
      observedViaFamilies: families,
      receiptIds: Object.freeze([...existing.receiptIds, receiptId]),
      resolvedFields: Object.freeze(nextFields),
      fieldProvenance: Object.freeze(nextProv),
      conflicts: Object.freeze(nextConflicts),
      hasVisibleConflict: nextConflicts.length > 0,
    });
    this.records.set(canonicalKey, updated);
    return { receipt, record: updated };
  }

  listCanonical(actor: AuthContext | null, filter: { readonly provider?: AdaptiveRouteDescriptor['provider']; readonly objectType?: AdaptiveRouteDescriptor['objectType'] } = {}): readonly CanonicalReconciledRecord[] {
    const auth = requireAdaptiveActor(actor);
    return Object.freeze(
      [...this.records.values()].filter(
        (r) => r.workspaceId === auth.workspaceId && (!filter.provider || r.provider === filter.provider) && (!filter.objectType || r.objectType === filter.objectType),
      ),
    );
  }

  listReceipts(actor: AuthContext | null): readonly ImmutableRouteReceipt[] {
    const auth = requireAdaptiveActor(actor);
    return Object.freeze(this.receipts.filter((r) => r.workspaceId === auth.workspaceId));
  }

  computeMetrics(
    actor: AuthContext | null,
    options: { readonly requiredFields: readonly string[]; readonly upstreamDenominator: number | null },
  ): AcquisitionMetricsSnapshot {
    const auth = requireAdaptiveActor(actor);
    const wsReceipts = this.listReceipts(auth);
    const wsRecords = this.listCanonical(auth);
    const duplicateDeliveries = wsReceipts.filter((r) => r.disposition === 'duplicate_same_route' || r.disposition === 'duplicate_cross_route').length;
    const conflictCount = wsRecords.reduce((sum, r) => sum + r.conflicts.length, 0);
    const routeFamilyCounts: Record<string, number> = {};
    for (const r of wsReceipts) {
      routeFamilyCounts[r.routeFamily] = (routeFamilyCounts[r.routeFamily] ?? 0) + 1;
    }

    let filledCells = 0;
    const totalCells = wsRecords.length * options.requiredFields.length;
    for (const rec of wsRecords) {
      for (const f of options.requiredFields) {
        const val = rec.resolvedFields[f];
        if (val !== null && val !== undefined && val !== '') filledCells += 1;
      }
    }

    const sortedLags = [...this.eventLagsMs].sort((a, b) => a - b);
    const medianEventLagMs = sortedLags.length > 0 ? sortedLags[Math.floor(sortedLags.length / 2)]! : null;

    return Object.freeze({
      totalDeliveries: wsReceipts.length,
      uniqueCanonicalRecords: wsRecords.length,
      duplicateDeliveries,
      duplicateRate: wsReceipts.length > 0 ? duplicateDeliveries / wsReceipts.length : 0,
      visibleConflictCount: conflictCount,
      backfillCoverage: options.upstreamDenominator !== null && options.upstreamDenominator > 0
        ? Math.min(1, wsRecords.length / options.upstreamDenominator)
        : 'UNKNOWN',
      medianEventLagMs,
      fieldCompletenessRatio: totalCells > 0 ? filledCells / totalCells : 0,
      routeFamilyCounts: Object.freeze(routeFamilyCounts),
    });
  }
}
