import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { PostgresService, type SqlExecutor } from './postgres.service';
import type { AdsObservationSummary, AdsReportingFilters, AdsReportingObservation, AdsReportingObservationInput, AdsReportingPageStore, AdsReportingStore, AdsSummaryBucket } from '../../ports/ads-reporting';

function reportingDay(value: unknown): string {
  if (!(value instanceof Date)) return String(value);
  // pg decodes a DATE as local midnight. Keep its calendar day across process time zones.
  const year = String(value.getFullYear()).padStart(4, '0');
  const month = String(value.getMonth() + 1).padStart(2, '0');
  const day = String(value.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export class PgAdsReportingStore implements AdsReportingStore, AdsReportingPageStore {
  constructor(private readonly db: PostgresService) {}

  async recordWithDelivery(
    input: AdsReportingObservationInput,
    nativeDeliveryId: string,
    provenance: Record<string, unknown> = {},
  ): Promise<AdsReportingObservation> {
    return this.db.withTransaction(async tx => (await this.recordWithDeliveryInTx(tx, input, nativeDeliveryId, provenance)).observation);
  }

  async recordWithDeliveryInTx(
    tx: SqlExecutor,
    input: AdsReportingObservationInput,
    nativeDeliveryId: string,
    provenance: Record<string, unknown> = {},
  ): Promise<{ observation: AdsReportingObservation; duplicate: boolean }> {
    const authority = await tx.query(
      `SELECT b.credential_version
        FROM ads_provider_binding b
        JOIN source_connection c ON c.workspace_id=b.workspace_id AND c.id=b.connection_id AND c.status='active'
          AND c.provider=b.provider AND c.page_id=b.advertiser_scope AND c.route=b.provider || '-reporting'
        JOIN synthetic_provider_credential v ON v.workspace_id=b.workspace_id AND v.connection_id=b.connection_id
          AND v.provider=b.provider AND v.account_id=b.advertiser_scope AND v.version=b.credential_version
          AND v.revoked_at IS NULL AND v.expires_at>clock_timestamp()
        WHERE b.workspace_id=$1 AND b.connection_id=$2 AND b.provider=$3
          AND b.purpose='acquisition-reporting' AND b.advertiser_scope=$4 AND b.credential_version=$5
        FOR SHARE OF b, c, v`,
      [input.workspaceId, input.connectionId, input.provider, input.advertiserScope, input.credentialVersion],
    );
    if (authority.rows.length !== 1) throw new Error('CREDENTIAL_FENCE_CONFLICT');

    const existing = await this.findExistingDelivery(tx, input.workspaceId, nativeDeliveryId);
    if (existing) {
      if (!this.matchesExistingDelivery(existing, input, provenance)) throw new Error('DELIVERY_PAYLOAD_CONFLICT');
      return { observation: this.mapObservation(existing, existing.latest_metrics as Record<string, unknown>), duplicate: true };
    }

    const id = randomUUID();
    const inserted = await tx.query<Record<string, unknown>>(
      `INSERT INTO ads_reporting_observation
        (id,workspace_id,connection_id,provider,purpose,credential_version,native_resource_id,advertiser_scope,period_start,period_end,account_timezone,currency,units,query_shape,dimensions,metrics,context_digest,completeness)
        VALUES ($1,$2,$3,$4,'acquisition-reporting',$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb,$15::jsonb,$16::jsonb,$17)
        ON CONFLICT (workspace_id,connection_id,provider,purpose,native_resource_id,period_start,period_end,query_shape,dimensions)
        DO NOTHING RETURNING *`,
      [
        id, input.workspaceId, input.connectionId, input.provider, input.credentialVersion,
        input.nativeResourceId, input.advertiserScope, input.periodStart, input.periodEnd,
        input.accountTimezone, input.currency, input.units, input.queryShape,
        JSON.stringify(input.dimensions), JSON.stringify(input.metrics),
        JSON.stringify(input.contextDigest), input.completeness,
      ],
    );
    const row = inserted.rows[0] ?? (await tx.query<Record<string, unknown>>(
      `SELECT * FROM ads_reporting_observation
        WHERE workspace_id=$1 AND connection_id=$2 AND provider=$3 AND purpose='acquisition-reporting'
          AND native_resource_id=$4 AND period_start=$5 AND period_end=$6 AND query_shape=$7 AND dimensions=$8::jsonb
        FOR UPDATE`,
      [
        input.workspaceId, input.connectionId, input.provider, input.nativeResourceId,
        input.periodStart, input.periodEnd, input.queryShape, JSON.stringify(input.dimensions),
      ],
    )).rows[0];
    if (!row) throw new Error('OBSERVATION_NOT_FOUND');

    const deliveryInserted = await tx.query(
      `INSERT INTO ads_reporting_delivery(id,observation_id,workspace_id,native_delivery_id,provenance)
        VALUES($1,$2,$3,$4,$5::jsonb)
        ON CONFLICT (workspace_id,native_delivery_id) DO NOTHING`,
      [randomUUID(), row.id, input.workspaceId, nativeDeliveryId, JSON.stringify(provenance)],
    );
    if (deliveryInserted.rowCount !== 1) {
      const concurrent = await this.findExistingDelivery(tx, input.workspaceId, nativeDeliveryId);
      if (!concurrent) throw new Error('OBSERVATION_NOT_FOUND');
      if (!this.matchesExistingDelivery(concurrent, input, provenance)) throw new Error('DELIVERY_PAYLOAD_CONFLICT');
      return { observation: this.mapObservation(concurrent, concurrent.latest_metrics as Record<string, unknown>), duplicate: true };
    }

    if (inserted.rows[0]) {
      return { observation: this.mapObservation(row), duplicate: false };
    }

    const latest = await tx.query<{ metrics: Record<string, unknown>; revision: number }>(
      `SELECT
        COALESCE((SELECT metrics FROM ads_reporting_metric_revision WHERE observation_id=$1 ORDER BY revision DESC LIMIT 1),$2::jsonb) AS metrics,
        COALESCE((SELECT max(revision) FROM ads_reporting_metric_revision WHERE observation_id=$1),0)::int AS revision`,
      [row.id, JSON.stringify(row.metrics)],
    );
    const currentMetrics = latest.rows[0].metrics;
    const contextConflict = !isDeepStrictEqual(row.context_digest, input.contextDigest);
    if (!isDeepStrictEqual(currentMetrics, input.metrics)) {
      await tx.query(
        `INSERT INTO ads_reporting_metric_revision(id,observation_id,revision,metrics,context_digest)
          VALUES($1,$2,$3,$4::jsonb,$5::jsonb)`,
        [randomUUID(), row.id, latest.rows[0].revision + 1, JSON.stringify(input.metrics), JSON.stringify(input.contextDigest)],
      );
      if (contextConflict) {
        await tx.query(
          `INSERT INTO ads_reporting_context_conflict(id,observation_id,expected_context,actual_context)
            VALUES($1,$2,$3::jsonb,$4::jsonb)`,
          [randomUUID(), row.id, JSON.stringify(row.context_digest), JSON.stringify(input.contextDigest)],
        );
      }
      return { observation: this.mapObservation(row, input.metrics), duplicate: false };
    }
    if (contextConflict) {
      await tx.query(
        `INSERT INTO ads_reporting_context_conflict(id,observation_id,expected_context,actual_context)
          VALUES($1,$2,$3::jsonb,$4::jsonb)`,
        [randomUUID(), row.id, JSON.stringify(row.context_digest), JSON.stringify(input.contextDigest)],
      );
    }
    return { observation: this.mapObservation(row, currentMetrics), duplicate: false };
  }

  private matchesExistingDelivery(
    existing: Record<string, unknown>,
    input: AdsReportingObservationInput,
    provenance: Record<string, unknown>,
  ): boolean {
    return isDeepStrictEqual(existing.provenance, provenance)
      && String(existing.connection_id) === input.connectionId
      && existing.provider === input.provider
      && String(existing.native_resource_id) === input.nativeResourceId
      && String(existing.query_shape) === input.queryShape
      && isDeepStrictEqual(existing.dimensions, input.dimensions);
  }

  private async findExistingDelivery(
    tx: { query<T extends Record<string, unknown>>(text: string, params?: unknown[]): Promise<{ rows: T[] }> },
    workspaceId: string,
    nativeDeliveryId: string,
  ): Promise<Record<string, unknown> | undefined> {
    const existing = await tx.query<Record<string, unknown>>(
      `SELECT o.*, d.provenance,
        COALESCE((SELECT metrics FROM ads_reporting_metric_revision WHERE observation_id=o.id ORDER BY revision DESC LIMIT 1),o.metrics) AS latest_metrics,
        COALESCE((SELECT max(revision) FROM ads_reporting_metric_revision WHERE observation_id=o.id),0)::int AS revision
        FROM ads_reporting_observation o
        JOIN ads_reporting_delivery d ON d.observation_id=o.id
        WHERE d.workspace_id=$1 AND d.native_delivery_id=$2
        FOR UPDATE`,
      [workspaceId, nativeDeliveryId],
    );
    return existing.rows[0];
  }

  private mapObservation(
    row: Record<string, unknown>,
    effectiveMetrics?: Record<string, unknown>,
  ): AdsReportingObservation {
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
      metrics: (effectiveMetrics ?? row.metrics) as Record<string, unknown>,
      contextDigest: row.context_digest as Record<string, unknown>,
      completeness: row.completeness as AdsReportingObservationInput['completeness'],
      observedAt: new Date(String(row.observed_at)).toISOString(),
    };
  }
  async record(input: AdsReportingObservationInput): Promise<AdsReportingObservation> {
    return this.db.withTransaction(async tx => {
    const authority = await tx.query<{ credential_version: number }>(`SELECT b.credential_version
      FROM ads_provider_binding b
      JOIN source_connection c ON c.workspace_id=b.workspace_id AND c.id=b.connection_id AND c.status='active'
        AND c.provider=b.provider AND c.page_id=b.advertiser_scope AND c.route=b.provider || '-reporting'
      JOIN synthetic_provider_credential v ON v.workspace_id=b.workspace_id AND v.connection_id=b.connection_id
        AND v.provider=b.provider AND v.account_id=b.advertiser_scope AND v.version=b.credential_version
        AND v.revoked_at IS NULL AND v.expires_at>clock_timestamp()
      WHERE b.workspace_id=$1 AND b.connection_id=$2 AND b.provider=$3 AND b.purpose='acquisition-reporting'
        AND b.advertiser_scope=$4 AND b.credential_version=$5 FOR SHARE OF b, c, v`,
      [input.workspaceId,input.connectionId,input.provider,input.advertiserScope,input.credentialVersion]);
    if (authority.rows.length !== 1) throw new Error('CREDENTIAL_FENCE_CONFLICT');
    const id = randomUUID();
    const r = await tx.query<Record<string, unknown>>(`INSERT INTO ads_reporting_observation
      (id,workspace_id,connection_id,provider,purpose,credential_version,native_resource_id,advertiser_scope,period_start,period_end,account_timezone,currency,units,query_shape,dimensions,metrics,context_digest,completeness)
      VALUES ($1,$2,$3,$4,'acquisition-reporting',$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb,$15::jsonb,$16::jsonb,$17)
      ON CONFLICT (workspace_id,connection_id,provider,purpose,native_resource_id,period_start,period_end,query_shape,dimensions) DO NOTHING RETURNING *`,
      [id,input.workspaceId,input.connectionId,input.provider,input.credentialVersion,input.nativeResourceId,input.advertiserScope,input.periodStart,input.periodEnd,input.accountTimezone,input.currency,input.units,input.queryShape,JSON.stringify(input.dimensions),JSON.stringify(input.metrics),JSON.stringify(input.contextDigest),input.completeness]);
    const row = r.rows[0] ?? (await tx.query<Record<string, unknown>>(`SELECT * FROM ads_reporting_observation
      WHERE workspace_id=$1 AND connection_id=$2 AND provider=$3 AND purpose='acquisition-reporting'
        AND native_resource_id=$4 AND period_start=$5 AND period_end=$6 AND query_shape=$7 AND dimensions=$8::jsonb`,
      [input.workspaceId,input.connectionId,input.provider,input.nativeResourceId,input.periodStart,input.periodEnd,input.queryShape,JSON.stringify(input.dimensions)])).rows[0];
    if (!row) throw new Error('OBSERVATION_NOT_FOUND');
    return { ...input, id: String(row.id), credentialVersion: Number(row.credential_version), advertiserScope: String(row.advertiser_scope),
      periodStart: reportingDay(row.period_start), periodEnd: reportingDay(row.period_end), accountTimezone: String(row.account_timezone), currency: String(row.currency),
      units: String(row.units), queryShape: String(row.query_shape), dimensions: row.dimensions as Record<string, unknown>, metrics: row.metrics as Record<string, unknown>,
      contextDigest: row.context_digest as Record<string, unknown>, completeness: row.completeness as AdsReportingObservationInput['completeness'],
      observedAt: new Date(String(row.observed_at)).toISOString() };
    });
  }
  async recordDelivery(observationId:string, workspaceId:string, nativeDeliveryId:string, provenance:Record<string,unknown>={}) {
    return this.db.withTransaction(async tx => {
      const inserted = await tx.query(`INSERT INTO ads_reporting_delivery(id,observation_id,workspace_id,native_delivery_id,provenance)
        SELECT $1,$2,$3,$4,$5::jsonb WHERE EXISTS
          (SELECT 1 FROM ads_reporting_observation WHERE id=$2 AND workspace_id=$3)
        ON CONFLICT (workspace_id,native_delivery_id) DO NOTHING`,
        [randomUUID(), observationId, workspaceId, nativeDeliveryId, JSON.stringify(provenance)]);
      if (inserted.rowCount === 1) return {duplicate:false};
      const existing = await tx.query<{observation_id:string; provenance:Record<string,unknown>}>('SELECT observation_id, provenance FROM ads_reporting_delivery WHERE workspace_id=$1 AND native_delivery_id=$2 FOR UPDATE',[workspaceId,nativeDeliveryId]);
      if (existing.rows.length) {
        if (String(existing.rows[0].observation_id) !== observationId || !isDeepStrictEqual(existing.rows[0].provenance, provenance)) {
          throw new Error('DELIVERY_PAYLOAD_CONFLICT');
        }
        return {duplicate:true};
      }
      throw new Error('OBSERVATION_NOT_FOUND');
    });
  }
  async revise(observationId:string, metrics:Record<string,unknown>, contextDigest:Record<string,unknown>) {
    return this.db.withTransaction(async tx => {
    const current=await tx.query<{context_digest:Record<string,unknown>; latest_metrics:Record<string,unknown>; revision:number; conflict:boolean}>(`SELECT context_digest,
      COALESCE((SELECT metrics FROM ads_reporting_metric_revision WHERE observation_id=$1 ORDER BY revision DESC LIMIT 1),metrics) AS latest_metrics,
      COALESCE((SELECT max(revision) FROM ads_reporting_metric_revision WHERE observation_id=$1),0)::int revision,
      context_digest IS DISTINCT FROM $2::jsonb AS conflict
      FROM ads_reporting_observation WHERE id=$1 FOR UPDATE`,[observationId,JSON.stringify(contextDigest)]);
    if(!current.rows[0]) throw new Error('OBSERVATION_NOT_FOUND');
    const conflict=current.rows[0].conflict;
    if (isDeepStrictEqual(current.rows[0].latest_metrics, metrics)) {
      if (conflict) {
        await tx.query('INSERT INTO ads_reporting_context_conflict(id,observation_id,expected_context,actual_context) VALUES($1,$2,$3::jsonb,$4::jsonb)',[randomUUID(),observationId,JSON.stringify(current.rows[0].context_digest),JSON.stringify(contextDigest)]);
      }
      return { revision: current.rows[0].revision, conflict };
    }
    const revision=current.rows[0].revision+1;
    await tx.query('INSERT INTO ads_reporting_metric_revision(id,observation_id,revision,metrics,context_digest) VALUES($1,$2,$3,$4::jsonb,$5::jsonb)',[randomUUID(),observationId,revision,JSON.stringify(metrics),JSON.stringify(contextDigest)]);
    if(conflict) await tx.query('INSERT INTO ads_reporting_context_conflict(id,observation_id,expected_context,actual_context) VALUES($1,$2,$3::jsonb,$4::jsonb)',[randomUUID(),observationId,JSON.stringify(current.rows[0].context_digest),JSON.stringify(contextDigest)]);
    return {revision,conflict};
    });
  }
  async list(workspaceId: string, options: AdsReportingFilters = {}) {
    return (await this.listPage(workspaceId, { ...options, limit: 100 })).items;
  }

  private buildWhereClause(workspaceId: string, options: AdsReportingFilters & { readonly after?: string }) {
    const values: unknown[] = [workspaceId];
    const filters = ['o.workspace_id=$1'];
    if (options.provider) { values.push(options.provider); filters.push(`o.provider=$${values.length}`); }
    if (options.periodStart) { values.push(options.periodStart); filters.push(`o.period_start >= $${values.length}`); }
    if (options.periodEnd) { values.push(options.periodEnd); filters.push(`o.period_end <= $${values.length}`); }
    if (options.advertiserScope) { values.push(options.advertiserScope); filters.push(`o.advertiser_scope=$${values.length}`); }
    if (options.campaignSearch) {
      values.push(options.campaignSearch);
      filters.push(`strpos(lower(concat_ws(' ',o.dimensions->>'campaignName',o.native_resource_id)), lower($${values.length}::text)) > 0`);
    }
    if (options.entityLevel) {
      values.push(options.entityLevel);
      filters.push(`COALESCE(o.dimensions->>'entityLevel', 'campaign') = $${values.length}`);
    }
    if (options.parentEntityId) {
      values.push(options.parentEntityId);
      filters.push(`(o.dimensions->>'parentEntityId' = $${values.length} OR o.dimensions->>'campaignId' = $${values.length} OR o.dimensions->>'adSetId' = $${values.length} OR o.dimensions->>'adGroupId' = $${values.length} OR strpos(o.native_resource_id, $${values.length}) > 0)`);
    }
    if (options.after) {
      values.push(options.after);
      filters.push(`(o.period_start,o.observed_at,o.id) < (
        SELECT cursor_row.period_start,cursor_row.observed_at,cursor_row.id
        FROM ads_reporting_observation cursor_row
        WHERE cursor_row.workspace_id=$1 AND cursor_row.id=$${values.length}::uuid
      )`);
    }
    return { values, whereSql: filters.join(' AND ') };
  }

  async listPage(workspaceId: string, options: AdsReportingFilters & { readonly limit: number; readonly after?: string }) {
    const { values, whereSql } = this.buildWhereClause(workspaceId, options);
    values.push(options.limit + 1);
    const result = await this.db.query<Record<string, unknown>>(`SELECT o.*,COALESCE(r.metrics,o.metrics) AS latest_metrics,
      COALESCE(r.revision,0)::int AS revision FROM ads_reporting_observation o
      LEFT JOIN LATERAL (SELECT metrics,revision FROM ads_reporting_metric_revision WHERE observation_id=o.id ORDER BY revision DESC LIMIT 1) r ON true
      WHERE ${whereSql} ORDER BY o.period_start DESC,o.observed_at DESC,o.id DESC LIMIT $${values.length}`, values);
    const items = result.rows.slice(0, options.limit).map(row => ({
      id: String(row.id), workspaceId: String(row.workspace_id), connectionId: String(row.connection_id), provider: row.provider as AdsReportingObservationInput['provider'],
      credentialVersion: Number(row.credential_version), nativeResourceId: String(row.native_resource_id), advertiserScope: String(row.advertiser_scope), periodStart: reportingDay(row.period_start), periodEnd: reportingDay(row.period_end), accountTimezone: String(row.account_timezone), currency: String(row.currency), units: String(row.units), queryShape: String(row.query_shape), dimensions: row.dimensions as Record<string, unknown>, metrics: row.metrics as Record<string, unknown>, contextDigest: row.context_digest as Record<string, unknown>, completeness: row.completeness as AdsReportingObservationInput['completeness'], observedAt: new Date(String(row.observed_at)).toISOString(), latestMetrics: row.latest_metrics as Record<string, unknown>, revision: Number(row.revision), freshness: 'current' as const,
    }));
    return {
      items,
      nextCursor: result.rows.length > options.limit ? items[items.length - 1].id : null,
    };
  }

  async summarize(workspaceId: string, options: AdsReportingFilters): Promise<AdsObservationSummary> {
    const { values, whereSql } = this.buildWhereClause(workspaceId, options);
    const numRe = `'^[[:space:]]*[0-9]+(\\.[0-9]+)?[[:space:]]*$'`;
    const sql = `
      WITH scoped AS (
        SELECT
          o.provider,
          COALESCE(NULLIF(UPPER(BTRIM(o.currency)), ''), 'UNKNOWN') AS currency,
          o.units,
          o.account_timezone AS timezone,
          o.query_shape,
          COALESCE(NULLIF(o.dimensions->>'entityLevel', ''), 'source') AS entity_level,
          CASE WHEN o.period_start = o.period_end THEN 'daily'
               ELSE to_char(o.period_start, 'YYYY-MM-DD') || '/' || to_char(o.period_end, 'YYYY-MM-DD') END AS period_label,
          to_char(o.period_start, 'YYYY-MM-DD') AS period_start_str,
          o.period_start,
          o.period_end,
          o.advertiser_scope,
          o.native_resource_id,
          o.observed_at,
          COALESCE(r.metrics, o.metrics) AS lm
        FROM ads_reporting_observation o
        LEFT JOIN LATERAL (
          SELECT metrics FROM ads_reporting_metric_revision
          WHERE observation_id = o.id ORDER BY revision DESC LIMIT 1
        ) r ON true
        WHERE ${whereSql}
      ),
      parsed AS (
        SELECT
          s.*,
          COUNT(*) OVER (
            PARTITION BY s.provider, s.currency, s.units, s.timezone, s.query_shape,
              s.entity_level, s.period_label, s.advertiser_scope, s.native_resource_id, s.period_start, s.period_end
          ) > 1 AS is_ambiguous,
          CASE WHEN (s.lm->>'impressions') ~ ${numRe} THEN (s.lm->>'impressions')::numeric ELSE NULL END AS imp_val,
          CASE WHEN (s.lm->>'clicks') ~ ${numRe} THEN (s.lm->>'clicks')::numeric ELSE NULL END AS clk_val,
          CASE
            WHEN s.currency = 'UNKNOWN' THEN NULL
            WHEN s.lm ? 'spend' AND s.units <> 'micros' AND (s.lm->>'spend') ~ ${numRe} THEN (s.lm->>'spend')::numeric
            WHEN COALESCE(s.lm->>'costMicros', s.lm->>'cost_micros') ~ ${numRe} THEN COALESCE(s.lm->>'costMicros', s.lm->>'cost_micros')::numeric / 1000000.0
            ELSE NULL
          END AS spend_val
        FROM scoped s
      ),
      bucket_agg AS (
        SELECT
          provider, currency, units, timezone, query_shape, entity_level, period_label,
          COUNT(*)::int AS rows,
          COUNT(*) FILTER (WHERE is_ambiguous)::int AS ambiguous_rows,
          CASE WHEN BOOL_OR(is_ambiguous OR imp_val IS NULL) THEN NULL ELSE SUM(imp_val) END AS impressions,
          CASE WHEN BOOL_OR(is_ambiguous OR clk_val IS NULL) THEN NULL ELSE SUM(clk_val) END AS clicks,
          CASE WHEN BOOL_OR(is_ambiguous OR spend_val IS NULL) THEN NULL ELSE SUM(spend_val) END AS spend
        FROM parsed
        GROUP BY provider, currency, units, timezone, query_shape, entity_level, period_label
        ORDER BY provider, currency, timezone, query_shape, entity_level, period_label
      ),
      daily_agg AS (
        SELECT
          period_start_str AS date,
          provider, currency, units, timezone, query_shape, entity_level, period_label,
          COUNT(*)::int AS rows,
          COUNT(*) FILTER (WHERE is_ambiguous)::int AS ambiguous_rows,
          CASE WHEN BOOL_OR(is_ambiguous OR imp_val IS NULL) THEN NULL ELSE SUM(imp_val) END AS impressions,
          CASE WHEN BOOL_OR(is_ambiguous OR clk_val IS NULL) THEN NULL ELSE SUM(clk_val) END AS clicks,
          CASE WHEN BOOL_OR(is_ambiguous OR spend_val IS NULL) THEN NULL ELSE SUM(spend_val) END AS spend
        FROM parsed
        WHERE period_label = 'daily'
        GROUP BY period_start_str, provider, currency, units, timezone, query_shape, entity_level, period_label
        ORDER BY period_start_str, provider, currency
      ),
      acct_agg AS (
        SELECT DISTINCT provider, advertiser_scope AS id FROM parsed ORDER BY provider, advertiser_scope
      )
      SELECT
        (SELECT COUNT(*)::int FROM parsed) AS total_rows,
        (SELECT MAX(observed_at) FROM parsed) AS latest_observed_at,
        COALESCE((SELECT json_agg(row_to_json(b)) FROM bucket_agg b), '[]'::json) AS buckets,
        COALESCE((SELECT json_agg(row_to_json(d)) FROM daily_agg d), '[]'::json) AS daily_buckets,
        COALESCE((SELECT json_agg(row_to_json(a)) FROM acct_agg a), '[]'::json) AS accounts`;
    const res = await this.db.query<Record<string, unknown>>(sql, values);
    const row = res.rows[0] ?? {};
    const toMetric = (v: unknown): number | 'UNKNOWN' => {
      if (v === null || v === undefined) return 'UNKNOWN';
      const n = Number(v);
      return Number.isFinite(n) && n >= 0 ? n : 'UNKNOWN';
    };
    const mapBucket = (b: Record<string, unknown>): AdsSummaryBucket => ({
      provider: String(b.provider),
      currency: String(b.currency),
      units: String(b.units),
      timezone: String(b.timezone),
      queryShape: String(b.query_shape),
      level: String(b.entity_level),
      period: String(b.period_label),
      rows: Number(b.rows ?? 0),
      ambiguousRows: Number(b.ambiguous_rows ?? 0),
      impressions: toMetric(b.impressions),
      clicks: toMetric(b.clicks),
      spend: toMetric(b.spend),
    });
    const totalRows = Number(row.total_rows ?? 0);
    const buckets = ((row.buckets as Record<string, unknown>[]) ?? []).map(mapBucket);
    const dailyBuckets = ((row.daily_buckets as Record<string, unknown>[]) ?? []).map(d => ({
      date: String(d.date),
      ...mapBucket(d),
    }));
    const accounts = ((row.accounts as Array<{ id: string; provider: string }>) ?? []).map(a => ({
      id: String(a.id),
      provider: String(a.provider),
    }));
    return {
      scope: 'full',
      summaryCoverage: 'complete',
      truncated: false,
      scannedRows: totalRows,
      totalRows,
      buckets,
      dailyBuckets,
      latestObservedAt: row.latest_observed_at ? new Date(String(row.latest_observed_at)).toISOString() : null,
      accounts,
      completeness: 'UNKNOWN',
    };
  }
}
