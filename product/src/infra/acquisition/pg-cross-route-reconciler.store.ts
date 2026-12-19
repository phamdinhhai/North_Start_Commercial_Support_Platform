import { randomUUID } from 'node:crypto';
import type { AuthContext } from '../../ports/auth';
import {
  computeDeliveryDigest,
  DurableAdaptiveError,
  reconcileRevisionAwareObservation,
  type ReconciledStateSnapshot,
  type RevisionAwareDelivery,
  type RevisionAwareDisposition,
  type RevisionFieldConflict,
  type RevisionFieldProvenance,
} from '../../ports/adaptive-acquisition';
import type { PostgresService } from '../postgres/postgres.service';

interface ReconciledRow {
  workspace_id: string; canonical_key: string; provider: string; account_or_resource: string;
  object_type: string; native_key: string; partition_day: string | null;
  lifecycle_state: 'active' | 'deleted' | 'revoked';
  latest_effective_at: Date | string; latest_source_version: string | null;
  occurred_at: Date | string; first_ingested_at: Date | string; last_ingested_at: Date | string;
  observed_via_routes: string[]; observed_via_families: string[]; receipt_ids: string[];
  resolved_fields: Record<string, string | number | boolean | null>;
  field_provenance: Record<string, RevisionFieldProvenance>;
  conflicts: RevisionFieldConflict[];
  has_visible_conflict: boolean;
}

export interface DurableReconciledRecordView {
  readonly canonicalKey: string;
  readonly workspaceId: string;
  readonly provider: string;
  readonly accountOrResource: string;
  readonly objectType: string;
  readonly nativeKey: string;
  readonly partitionDay: string | null;
  readonly lifecycleState: 'active' | 'deleted' | 'revoked';
  readonly latestEffectiveAt: string;
  readonly latestSourceVersion: string | null;
  readonly firstIngestedAt: string;
  readonly lastIngestedAt: string;
  readonly observedViaRoutes: readonly string[];
  readonly observedViaFamilies: readonly string[];
  readonly receiptIds: readonly string[];
  readonly resolvedFields: Readonly<Record<string, string | number | boolean | null>>;
  readonly fieldProvenance: Readonly<Record<string, RevisionFieldProvenance>>;
  readonly conflicts: readonly RevisionFieldConflict[];
  readonly hasVisibleConflict: boolean;
}

const iso = (v: Date | string): string => new Date(v).toISOString();

function mapRow(r: ReconciledRow): DurableReconciledRecordView {
  return Object.freeze({
    canonicalKey: r.canonical_key,
    workspaceId: r.workspace_id,
    provider: r.provider,
    accountOrResource: r.account_or_resource,
    objectType: r.object_type,
    nativeKey: r.native_key,
    partitionDay: r.partition_day,
    lifecycleState: r.lifecycle_state,
    latestEffectiveAt: iso(r.latest_effective_at),
    latestSourceVersion: r.latest_source_version,
    firstIngestedAt: iso(r.first_ingested_at),
    lastIngestedAt: iso(r.last_ingested_at),
    observedViaRoutes: Object.freeze([...r.observed_via_routes]),
    observedViaFamilies: Object.freeze([...r.observed_via_families]),
    receiptIds: Object.freeze([...r.receipt_ids]),
    resolvedFields: Object.freeze({ ...r.resolved_fields }),
    fieldProvenance: Object.freeze({ ...r.field_provenance }),
    conflicts: Object.freeze([...r.conflicts]),
    hasVisibleConflict: r.has_visible_conflict,
  });
}

function requireActor(actor: AuthContext | null): AuthContext {
  if (!actor?.workspaceId?.trim() || !actor.userId?.trim()) {
    throw new DurableAdaptiveError('UNAUTHORIZED', 401);
  }
  if (actor.isDemo) throw new DurableAdaptiveError('FORBIDDEN', 403);
  return actor;
}

/**
 * §4 Durable PostgreSQL Revision-Aware Cross-Route Reconciler.
 * Serializes multi-process concurrent deliveries per `(workspace_id, canonical_key)` via advisory lock,
 * appends immutable raw receipts to `adaptive_route_receipt` (DB trigger protected), and persists
 * revision-aware reconciled projections in `adaptive_reconciled_record`.
 */
export class PgCrossRouteReconcilerStore {
  constructor(
    private readonly db: PostgresService,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async ingest(
    actor: AuthContext | null,
    delivery: RevisionAwareDelivery,
  ): Promise<{ readonly receiptId: string; readonly disposition: RevisionAwareDisposition; readonly record: DurableReconciledRecordView }> {
    const auth = requireActor(actor);
    const effectiveAt = delivery.effectiveAt ?? delivery.occurredAt;
    if (!Number.isFinite(Date.parse(delivery.occurredAt)) || !Number.isFinite(Date.parse(effectiveAt))) {
      throw new DurableAdaptiveError('INPUT_INVALID', 400, 'Invalid occurredAt or effectiveAt timestamp');
    }
    const canonicalKey = `${delivery.provider}|${delivery.objectType}|${delivery.accountOrResource}|${delivery.nativeKey}`;
    const receiptId = randomUUID();
    const ingestedAt = this.now().toISOString();
    const digest = computeDeliveryDigest(delivery);

    return this.db.withTransaction(async (tx) => {
      await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`reconcile:${auth.workspaceId}:${canonicalKey}`]);
      const existing = (await tx.query<ReconciledRow>(
        `SELECT * FROM adaptive_reconciled_record WHERE workspace_id=$1 AND canonical_key=$2 FOR UPDATE`,
        [auth.workspaceId, canonicalKey],
      )).rows[0];

      const priorSnapshot: ReconciledStateSnapshot | null = existing
        ? {
            lifecycleState: existing.lifecycle_state,
            latestEffectiveAt: iso(existing.latest_effective_at),
            latestSourceVersion: existing.latest_source_version,
            resolvedFields: existing.resolved_fields,
            fieldProvenance: existing.field_provenance,
            conflicts: existing.conflicts,
          }
        : null;

      const { disposition, next } = reconcileRevisionAwareObservation(priorSnapshot, delivery, receiptId, ingestedAt);

      await tx.query(
        `INSERT INTO adaptive_route_receipt (
           receipt_id, workspace_id, canonical_key, route_id, route_family, authority_precedence,
           provider, account_or_resource, object_type, native_key, source_version,
           effective_at, occurred_at, ingested_at, content_digest, raw_payload, disposition
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16::jsonb,$17)`,
        [
          receiptId, auth.workspaceId, canonicalKey, delivery.routeId, delivery.routeFamily,
          delivery.authorityPrecedence, delivery.provider, delivery.accountOrResource,
          delivery.objectType, delivery.nativeKey, delivery.sourceVersion ?? null,
          effectiveAt, delivery.occurredAt, ingestedAt, digest,
          JSON.stringify(delivery.rawPayload ?? { fields: delivery.fields, lifecycleAction: delivery.lifecycleAction ?? 'upsert' }),
          disposition,
        ],
      );

      const routes = existing
        ? (existing.observed_via_routes.includes(delivery.routeId) ? existing.observed_via_routes : [...existing.observed_via_routes, delivery.routeId])
        : [delivery.routeId];
      const families = existing
        ? (existing.observed_via_families.includes(delivery.routeFamily) ? existing.observed_via_families : [...existing.observed_via_families, delivery.routeFamily])
        : [delivery.routeFamily];
      const receipts = existing ? [...existing.receipt_ids, receiptId] : [receiptId];

      const saved = (await tx.query<ReconciledRow>(
        `INSERT INTO adaptive_reconciled_record (
           workspace_id, canonical_key, provider, account_or_resource, object_type, native_key,
           partition_day, lifecycle_state, latest_effective_at, latest_source_version,
           occurred_at, first_ingested_at, last_ingested_at, observed_via_routes,
           observed_via_families, receipt_ids, resolved_fields, field_provenance,
           conflicts, has_visible_conflict
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$12,$13,$14,$15,$16::jsonb,$17::jsonb,$18::jsonb,$19)
         ON CONFLICT (workspace_id, canonical_key) DO UPDATE SET
           lifecycle_state=EXCLUDED.lifecycle_state,
           latest_effective_at=EXCLUDED.latest_effective_at,
           latest_source_version=EXCLUDED.latest_source_version,
           last_ingested_at=EXCLUDED.last_ingested_at,
           observed_via_routes=EXCLUDED.observed_via_routes,
           observed_via_families=EXCLUDED.observed_via_families,
           receipt_ids=EXCLUDED.receipt_ids,
           resolved_fields=EXCLUDED.resolved_fields,
           field_provenance=EXCLUDED.field_provenance,
           conflicts=EXCLUDED.conflicts,
           has_visible_conflict=EXCLUDED.has_visible_conflict
         RETURNING *`,
        [
          auth.workspaceId, canonicalKey, delivery.provider, delivery.accountOrResource,
          delivery.objectType, delivery.nativeKey, delivery.partitionDay,
          next.lifecycleState, next.latestEffectiveAt, next.latestSourceVersion,
          delivery.occurredAt, ingestedAt, routes, families, receipts,
          JSON.stringify(next.resolvedFields), JSON.stringify(next.fieldProvenance),
          JSON.stringify(next.conflicts), next.conflicts.length > 0,
        ],
      )).rows[0]!;

      return { receiptId, disposition, record: mapRow(saved) };
    });
  }

  async listCanonical(actor: AuthContext | null, provider?: string): Promise<readonly DurableReconciledRecordView[]> {
    const auth = requireActor(actor);
    const res = provider
      ? await this.db.query<ReconciledRow>(
          `SELECT * FROM adaptive_reconciled_record WHERE workspace_id=$1 AND provider=$2 ORDER BY last_ingested_at DESC`,
          [auth.workspaceId, provider],
        )
      : await this.db.query<ReconciledRow>(
          `SELECT * FROM adaptive_reconciled_record WHERE workspace_id=$1 ORDER BY last_ingested_at DESC`,
          [auth.workspaceId],
        );
    return Object.freeze(res.rows.map(mapRow));
  }

  async countReceipts(actor: AuthContext | null, canonicalKey: string): Promise<number> {
    const auth = requireActor(actor);
    const res = await this.db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM adaptive_route_receipt WHERE workspace_id=$1 AND canonical_key=$2`,
      [auth.workspaceId, canonicalKey],
    );
    return res.rows[0]?.n ?? 0;
  }

  async getRecord(actor: AuthContext | null, canonicalKey: string): Promise<DurableReconciledRecordView | null> {
    const auth = requireActor(actor);
    const res = await this.db.query<ReconciledRow>(
      `SELECT * FROM adaptive_reconciled_record WHERE workspace_id=$1 AND canonical_key=$2 LIMIT 1`,
      [auth.workspaceId, canonicalKey],
    );
    return res.rows[0] ? mapRow(res.rows[0]) : null;
  }
}
