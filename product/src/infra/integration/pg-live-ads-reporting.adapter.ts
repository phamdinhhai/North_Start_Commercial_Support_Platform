import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type {
  AdsEntityMetadataInput,
  AdsReportingAdmission,
  AdsReportingObservation,
  AdsReportingObservationInput,
  AdsReportingProjection,
  AdsReportingStore,
} from '../../ports/ads-reporting';
import type { PostgresService, SqlExecutor } from '../postgres/postgres.service';
import {
  effectiveDataOriginSql,
  extractEntityMetadataFromObservation,
  mapAdsReportingProjectionRow,
  reportingDay,
  resolveInputDataOrigin,
  upsertAdsEntityMetadata,
} from '../postgres/pg-ads-reporting-entities.helper';

/**
 * Live/UIF Ads Reporting Store adapter over the EXISTING canonical
 * `ads_reporting_observation` / `ads_reporting_delivery` tables (migration 032).
 *
 * Enforces credential fencing against `live_ads_provider_binding` +
 * `connector_credential` (migration 043) WITHOUT ever creating synthetic
 * credentials or competing reporting tables.
 */
export class PgLiveAdsReportingAdapter implements AdsReportingStore {
  constructor(private readonly db: PostgresService) {}

  async upsertEntityMetadata(entries: readonly AdsEntityMetadataInput[]): Promise<number> {
    return upsertAdsEntityMetadata(this.db, entries);
  }

  async record(input: AdsReportingObservationInput): Promise<AdsReportingObservation> {
    return this.db.withTransaction(async (tx) => {
      await this.assertLiveBindingAuthority(tx, input);
      return this.recordObservation(tx, input);
    });
  }

  async admitReportingRow(
    input: AdsReportingObservationInput, nativeDeliveryId: string, provenance: Record<string, unknown>,
  ): Promise<AdsReportingAdmission> {
    return this.db.withTransaction(async (tx) => {
      await this.assertLiveBindingAuthority(tx, input);
      const observation = await this.recordObservation(tx, input);
      const { duplicate } = await this.insertDelivery(tx, observation.id, input.workspaceId, nativeDeliveryId, provenance);
      const meta = extractEntityMetadataFromObservation(input, provenance);
      if (meta) {
        await upsertAdsEntityMetadata(tx, [meta]);
      }
      if (duplicate) return { duplicate, revised: false, contextConflict: false };
      const metricsChanged = !isDeepStrictEqual(observation.metrics, input.metrics);
      if (!metricsChanged && isDeepStrictEqual(observation.contextDigest, input.contextDigest)) {
        return { duplicate, revised: false, contextConflict: false };
      }
      const revision = await this.appendRevision(tx, observation.id, input.metrics, input.contextDigest);
      return { duplicate, revised: metricsChanged && revision.revision > 0, contextConflict: revision.conflict };
    });
  }

  private async recordObservation(tx: SqlExecutor, input: AdsReportingObservationInput): Promise<AdsReportingObservation> {
    const id = randomUUID();
    const dataOrigin = resolveInputDataOrigin(input);
    const inserted = await tx.query<Record<string, unknown>>(
      `INSERT INTO ads_reporting_observation
        (id, workspace_id, connection_id, provider, purpose, credential_version,
         native_resource_id, advertiser_scope, period_start, period_end,
         account_timezone, currency, units, query_shape, dimensions, metrics,
         context_digest, completeness, data_origin)
      VALUES ($1, $2, $3::uuid, $4, 'acquisition-reporting', $5, $6, $7, $8, $9, $10, $11, $12, $13, $14::jsonb, $15::jsonb, $16::jsonb, $17, $18)
      ON CONFLICT (workspace_id, connection_id, provider, purpose, native_resource_id, period_start, period_end, query_shape, dimensions)
      DO NOTHING RETURNING *`,
      [
        id, input.workspaceId, input.connectionId, input.provider, input.credentialVersion,
        input.nativeResourceId, input.advertiserScope, input.periodStart, input.periodEnd,
        input.accountTimezone, input.currency, input.units, input.queryShape,
        JSON.stringify(input.dimensions), JSON.stringify(input.metrics),
        JSON.stringify(input.contextDigest), input.completeness, dataOrigin,
      ],
    );
    const row = inserted.rows[0] ?? (await tx.query<Record<string, unknown>>(
      `SELECT o.*,
         COALESCE(
           (SELECT metrics FROM ads_reporting_metric_revision WHERE observation_id = o.id ORDER BY revision DESC LIMIT 1),
           o.metrics
         ) AS latest_metrics
         FROM ads_reporting_observation o
        WHERE o.workspace_id = $1 AND o.connection_id = $2::uuid AND o.provider = $3
          AND o.purpose = 'acquisition-reporting' AND o.native_resource_id = $4
          AND o.period_start = $5 AND o.period_end = $6 AND o.query_shape = $7 AND o.dimensions = $8::jsonb`,
      [
        input.workspaceId, input.connectionId, input.provider, input.nativeResourceId,
        input.periodStart, input.periodEnd, input.queryShape, JSON.stringify(input.dimensions),
      ],
    )).rows[0];
    if (!row) throw new Error('OBSERVATION_NOT_FOUND');
    return this.mapObservation(row, (row.latest_metrics as Record<string, unknown> | undefined) ?? undefined);
  }

  async recordDelivery(
    observationId: string,
    workspaceId: string,
    nativeDeliveryId: string,
    provenance: Record<string, unknown> = {},
  ): Promise<{ duplicate: boolean }> {
    return this.db.withTransaction((tx) => this.insertDelivery(tx, observationId, workspaceId, nativeDeliveryId, provenance));
  }

  private async insertDelivery(
    tx: SqlExecutor, observationId: string, workspaceId: string, nativeDeliveryId: string, provenance: Record<string, unknown>,
  ): Promise<{ duplicate: boolean }> {
    const inserted = await tx.query(
      `INSERT INTO ads_reporting_delivery (id, observation_id, workspace_id, native_delivery_id, provenance)
       SELECT $1, $2::uuid, $3, $4, $5::jsonb
        WHERE EXISTS (SELECT 1 FROM ads_reporting_observation WHERE id = $2::uuid AND workspace_id = $3)
       ON CONFLICT (workspace_id, native_delivery_id) DO NOTHING`,
      [randomUUID(), observationId, workspaceId, nativeDeliveryId, JSON.stringify(provenance)],
    );
    if (inserted.rowCount === 1) return { duplicate: false };
    const existing = await tx.query<{ observation_id: string; provenance: Record<string, unknown> }>(
      'SELECT observation_id, provenance FROM ads_reporting_delivery WHERE workspace_id = $1 AND native_delivery_id = $2 FOR UPDATE',
      [workspaceId, nativeDeliveryId],
    );
    if (existing.rows[0]) {
      if (String(existing.rows[0].observation_id) !== observationId || !isDeepStrictEqual(existing.rows[0].provenance, provenance)) {
        throw new Error('DELIVERY_PAYLOAD_CONFLICT');
      }
      return { duplicate: true };
    }
    throw new Error('OBSERVATION_NOT_FOUND');
  }

  async revise(
    observationId: string,
    metrics: Record<string, unknown>,
    contextDigest: Record<string, unknown>,
  ): Promise<{ revision: number; conflict: boolean }> {
    return this.db.withTransaction((tx) => this.appendRevision(tx, observationId, metrics, contextDigest));
  }

  private async appendRevision(
    tx: SqlExecutor, observationId: string, metrics: Record<string, unknown>, contextDigest: Record<string, unknown>,
  ): Promise<{ revision: number; conflict: boolean }> {
    const current = await tx.query<{
      context_digest: Record<string, unknown>;
      latest_metrics: Record<string, unknown>;
      revision: number;
      conflict: boolean;
    }>(
      `SELECT context_digest,
         COALESCE((SELECT metrics FROM ads_reporting_metric_revision WHERE observation_id = $1::uuid ORDER BY revision DESC LIMIT 1), metrics) AS latest_metrics,
         COALESCE((SELECT max(revision) FROM ads_reporting_metric_revision WHERE observation_id = $1::uuid), 0)::int AS revision,
         context_digest IS DISTINCT FROM $2::jsonb AS conflict
        FROM ads_reporting_observation WHERE id = $1::uuid FOR UPDATE`,
      [observationId, JSON.stringify(contextDigest)],
    );
    const row = current.rows[0];
    if (!row) throw new Error('OBSERVATION_NOT_FOUND');
    if (isDeepStrictEqual(row.latest_metrics, metrics)) {
      if (row.conflict) {
        await tx.query(
          'INSERT INTO ads_reporting_context_conflict (id, observation_id, expected_context, actual_context) VALUES ($1, $2::uuid, $3::jsonb, $4::jsonb)',
          [randomUUID(), observationId, JSON.stringify(row.context_digest), JSON.stringify(contextDigest)],
        );
      }
      return { revision: row.revision, conflict: row.conflict };
    }
    const nextRev = row.revision + 1;
    await tx.query(
      'INSERT INTO ads_reporting_metric_revision (id, observation_id, revision, metrics, context_digest) VALUES ($1, $2::uuid, $3, $4::jsonb, $5::jsonb)',
      [randomUUID(), observationId, nextRev, JSON.stringify(metrics), JSON.stringify(contextDigest)],
    );
    if (row.conflict) {
      await tx.query(
        'INSERT INTO ads_reporting_context_conflict (id, observation_id, expected_context, actual_context) VALUES ($1, $2::uuid, $3::jsonb, $4::jsonb)',
        [randomUUID(), observationId, JSON.stringify(row.context_digest), JSON.stringify(contextDigest)],
      );
    }
    return { revision: nextRev, conflict: row.conflict };
  }

  async list(
    workspaceId: string,
    options: {
      readonly provider?: AdsReportingObservationInput['provider'];
      readonly periodStart?: string;
      readonly periodEnd?: string;
      readonly limit?: number;
      readonly offset?: number;
    } = {},
  ): Promise<readonly AdsReportingProjection[]> {
    const boundedLimit = Math.min(2000, Math.max(1, Math.trunc(options.limit ?? 500)));
    const boundedOffset = Math.max(0, Math.trunc(options.offset ?? 0));
    const values: unknown[] = [workspaceId];
    const filters = ['o.workspace_id = $1'];
    if (options.provider) { values.push(options.provider); filters.push(`o.provider = $${values.length}`); }
    if (options.periodStart) { values.push(options.periodStart); filters.push(`o.period_start >= $${values.length}`); }
    if (options.periodEnd) { values.push(options.periodEnd); filters.push(`o.period_end <= $${values.length}`); }
    values.push(boundedLimit, boundedOffset);
    const limitIdx = values.length - 1;
    const offsetIdx = values.length;
    const originExpr = effectiveDataOriginSql('o', 'sc');
    const result = await this.db.query<Record<string, unknown>>(
      `SELECT o.*,
         (${originExpr}) AS effective_data_origin,
         COALESCE(r.metrics, o.metrics) AS latest_metrics,
         COALESCE(r.revision, 0)::int AS revision,
         d.provenance AS latest_provenance,
         m.entity_name AS meta_entity_name,
         m.status AS meta_status,
         m.objective AS meta_objective,
         m.campaign_type AS meta_campaign_type,
         m.parent_entity_id AS meta_parent_entity_id
         FROM ads_reporting_observation o
         LEFT JOIN source_connection sc ON sc.workspace_id = o.workspace_id AND sc.id = o.connection_id
         LEFT JOIN LATERAL (
           SELECT metrics, revision FROM ads_reporting_metric_revision
            WHERE observation_id = o.id ORDER BY revision DESC LIMIT 1
         ) r ON true
         LEFT JOIN LATERAL (
           SELECT provenance FROM ads_reporting_delivery
            WHERE observation_id = o.id ORDER BY received_at DESC LIMIT 1
         ) d ON true
         LEFT JOIN LATERAL (
           SELECT entity_name, status, objective, campaign_type, parent_entity_id
             FROM ads_entity_metadata
            WHERE workspace_id = o.workspace_id AND provider = o.provider AND native_resource_id = o.native_resource_id
            ORDER BY updated_at DESC LIMIT 1
         ) m ON true
        WHERE ${filters.join(' AND ')}
        ORDER BY o.period_start DESC, o.observed_at DESC, o.id DESC
        LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
      values,
    );
    return result.rows.map(mapAdsReportingProjectionRow);
  }

  private async assertLiveBindingAuthority(tx: SqlExecutor, input: AdsReportingObservationInput): Promise<void> {
    const auth = await tx.query<{ credential_version: number }>(
      `SELECT b.credential_version
         FROM live_ads_provider_binding b
         JOIN source_connection c
           ON c.workspace_id = b.workspace_id AND c.id = b.connection_id
          AND c.status = 'active' AND c.provider = b.provider AND c.page_id = b.account_scope
          AND ((b.execution_mode = 'live' AND c.route = b.provider || '-live')
            OR (b.execution_mode = 'synthetic' AND c.route IN (b.provider || '-reporting', b.provider || '-synthetic')))
         JOIN connector_credential v
           ON v.workspace_id = b.workspace_id AND v.connection_id = b.connection_id
          AND v.connector_id = b.connector_id AND v.resource_id = b.account_scope
          AND v.credential_version = b.credential_version AND v.state = 'active'
          AND v.revoked_at IS NULL AND (v.expires_at IS NULL OR v.expires_at > clock_timestamp())
          AND 'read' = ANY(v.allowed_capabilities) AND b.execution_mode = ANY(v.allowed_execution_modes)
        WHERE b.workspace_id = $1 AND b.connection_id = $2::uuid AND b.provider = $3
          AND b.purpose = 'acquisition-reporting' AND b.account_scope = $4
          AND b.credential_version = $5 AND b.status = 'active' AND b.revoked_at IS NULL
        FOR SHARE OF b, c, v`,
      [input.workspaceId, input.connectionId, input.provider, input.advertiserScope, input.credentialVersion],
    );
    if (auth.rows.length !== 1) {
      throw new Error('CREDENTIAL_FENCE_CONFLICT');
    }
  }

  private mapObservation(row: Record<string, unknown>, overrideMetrics?: Record<string, unknown>): AdsReportingObservation {
    return {
      id: String(row.id),
      workspaceId: String(row.workspace_id),
      connectionId: String(row.connection_id),
      provider: row.provider as AdsReportingObservationInput['provider'],
      credentialVersion: Number(row.credential_version),
      nativeResourceId: String(row.native_resource_id),
      advertiserScope: String(row.advertiser_scope),
      periodStart: reportingDay(row.period_start),
      periodEnd: reportingDay(row.period_end),
      accountTimezone: String(row.account_timezone),
      currency: String(row.currency),
      units: String(row.units),
      queryShape: String(row.query_shape),
      dimensions: row.dimensions as Record<string, unknown>,
      metrics: overrideMetrics ?? (row.metrics as Record<string, unknown>),
      contextDigest: row.context_digest as Record<string, unknown>,
      completeness: row.completeness as AdsReportingObservationInput['completeness'],
      observedAt: new Date(String(row.observed_at)).toISOString(),
      ...(typeof row.data_origin === 'string' ? { dataOrigin: row.data_origin as AdsReportingObservationInput['dataOrigin'] } : {}),
    };
  }
}
