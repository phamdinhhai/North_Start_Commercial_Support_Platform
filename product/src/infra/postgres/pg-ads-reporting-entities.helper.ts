import type {
  AdsDataOrigin,
  AdsFilterEntityLevel,
  AdsObservationSummary,
  AdsReportingEntitiesFilters,
  AdsReportingEntitiesPage,
  AdsReportingEntityRow,
  AdsReportingFilters,
  AdsReportingProvider,
  AdsSummaryBucket,
} from '../../ports/ads-reporting';
import type { SqlExecutor } from './postgres.service';
import {
  buildAdsReportingWhereClause,
  cleanStr,
  effectiveDataOriginSql,
  normalizedEntityLevelSql,
  NUM_RE,
  reportingDay,
  toMetric,
  toNumOrNull,
} from './pg-ads-reporting-sql.helper';

export {
  buildAdsReportingWhereClause,
  effectiveDataOriginSql,
  extractEntityMetadataFromObservation,
  mapAdsReportingProjectionRow,
  normalizedEntityLevelSql,
  normalizeMetadataEntityLevel,
  reportingDay,
  resolveInputDataOrigin,
  upsertAdsEntityMetadata,
} from './pg-ads-reporting-sql.helper';

function metaActionPrecedenceSql(
  jsonCol: string,
  arrayKey: 'actions' | 'action_values',
  orderedTypes: readonly string[],
): string {
  const cases = orderedTypes.map((t, i) => `WHEN '${t}' THEN ${i + 1}`).join(' ');
  const list = orderedTypes.map((t) => `'${t}'`).join(', ');
  return `(
    SELECT (el->>'value')::numeric
      FROM jsonb_array_elements(${jsonCol}->'${arrayKey}') el
     WHERE el->>'action_type' IN (${list})
       AND (el->>'value') ~ ${NUM_RE}
     ORDER BY CASE el->>'action_type' ${cases} ELSE 99 END ASC
     LIMIT 1
  )`;
}

function spendExprSql(alias: string): string {
  return `CASE
    WHEN ${alias}.currency = 'UNKNOWN' THEN NULL
    WHEN ${alias}.units IN ('micros', 'cost_micros') AND COALESCE(${alias}.lm->>'costMicros', ${alias}.lm->>'cost_micros') ~ ${NUM_RE}
      THEN COALESCE(${alias}.lm->>'costMicros', ${alias}.lm->>'cost_micros')::numeric / 1000000.0
    WHEN ${alias}.lm ? 'spend' AND ${alias}.units NOT IN ('micros', 'cost_micros') AND (${alias}.lm->>'spend') ~ ${NUM_RE}
      THEN (${alias}.lm->>'spend')::numeric
    WHEN COALESCE(${alias}.lm->>'costMicros', ${alias}.lm->>'cost_micros') ~ ${NUM_RE}
      THEN COALESCE(${alias}.lm->>'costMicros', ${alias}.lm->>'cost_micros')::numeric / 1000000.0
    ELSE NULL
  END`;
}

export async function summarizeAdsReportingObservations(
  db: SqlExecutor,
  workspaceId: string,
  options: AdsReportingFilters,
): Promise<AdsObservationSummary> {
  const { values, whereSql } = buildAdsReportingWhereClause(workspaceId, { ...options, includeMetadataJoins: true });
  const originExpr = effectiveDataOriginSql('o', 'sc');
  const levelExpr = normalizedEntityLevelSql('o');
  const sql = `
    WITH scoped AS (
      SELECT
        o.id, o.provider, (${originExpr}) AS data_origin,
        COALESCE(NULLIF(UPPER(BTRIM(o.currency)), ''), 'UNKNOWN') AS currency,
        o.units, o.account_timezone AS timezone, o.query_shape,
        ${levelExpr} AS entity_level,
        CASE WHEN o.period_start = o.period_end THEN 'daily'
             ELSE to_char(o.period_start, 'YYYY-MM-DD') || '/' || to_char(o.period_end, 'YYYY-MM-DD') END AS period_label,
        to_char(o.period_start, 'YYYY-MM-DD') AS period_start_str,
        o.period_start, o.period_end, o.advertiser_scope, o.native_resource_id, o.observed_at,
        COALESCE(r.metrics, o.metrics) AS lm
      FROM ads_reporting_observation o
      LEFT JOIN source_connection sc ON sc.workspace_id = o.workspace_id AND sc.id = o.connection_id
      LEFT JOIN LATERAL (SELECT metrics FROM ads_reporting_metric_revision WHERE observation_id = o.id ORDER BY revision DESC LIMIT 1) r ON true
      LEFT JOIN LATERAL (SELECT provenance FROM ads_reporting_delivery WHERE observation_id = o.id ORDER BY received_at DESC LIMIT 1) d ON true
      LEFT JOIN LATERAL (
        SELECT entity_name, parent_entity_id, campaign_id FROM ads_entity_metadata
        WHERE workspace_id = o.workspace_id AND provider = o.provider AND native_resource_id = o.native_resource_id
        ORDER BY updated_at DESC LIMIT 1
      ) m ON true
      WHERE ${whereSql}
    ),
    ranked AS (
      SELECT
        s.*,
        ROW_NUMBER() OVER (
          PARTITION BY s.provider, s.advertiser_scope, s.entity_level, s.native_resource_id, s.period_start, s.period_end, s.currency, s.timezone
          ORDER BY s.observed_at DESC, s.id DESC
        ) AS rn,
        CASE WHEN (s.lm->>'impressions') ~ ${NUM_RE} THEN (s.lm->>'impressions')::numeric ELSE NULL END AS imp_val,
        CASE WHEN (s.lm->>'clicks') ~ ${NUM_RE} THEN (s.lm->>'clicks')::numeric ELSE NULL END AS clk_val,
        ${spendExprSql('s')} AS spend_val,
        CASE WHEN (s.lm->>'leads') ~ ${NUM_RE} THEN (s.lm->>'leads')::numeric
             WHEN jsonb_typeof(s.lm->'actions') = 'array' THEN ${metaActionPrecedenceSql('s.lm', 'actions', ['lead', 'onsite_conversion.lead_grouped', 'offsite_conversion.fb_pixel_lead'])}
             ELSE NULL END AS leads_val,
        CASE WHEN COALESCE(s.lm->>'conversions', s.lm->>'conversion', s.lm->>'result') ~ ${NUM_RE} THEN COALESCE(s.lm->>'conversions', s.lm->>'conversion', s.lm->>'result')::numeric
             WHEN jsonb_typeof(s.lm->'actions') = 'array' THEN ${metaActionPrecedenceSql('s.lm', 'actions', ['omni_purchase', 'purchase', 'offsite_conversion.fb_pixel_purchase'])}
             ELSE NULL END AS conv_val,
        CASE WHEN COALESCE(s.lm->>'conversion_value', s.lm->>'conversionsValue', s.lm->>'conversions_value', s.lm->>'total_complete_payment_value') ~ ${NUM_RE}
          THEN COALESCE(s.lm->>'conversion_value', s.lm->>'conversionsValue', s.lm->>'conversions_value', s.lm->>'total_complete_payment_value')::numeric
             WHEN jsonb_typeof(s.lm->'action_values') = 'array' THEN ${metaActionPrecedenceSql('s.lm', 'action_values', ['omni_purchase', 'purchase', 'offsite_conversion.fb_pixel_purchase'])}
             ELSE NULL END AS conv_value_val
      FROM scoped s
    ),
    bucket_agg AS (
      SELECT
        provider, data_origin, currency, units, timezone, query_shape, entity_level, period_label,
        COUNT(*) FILTER (WHERE rn = 1)::int AS rows,
        COUNT(DISTINCT native_resource_id) FILTER (WHERE rn = 1)::int AS distinct_entities,
        COUNT(*) FILTER (WHERE rn > 1)::int AS duplicate_periods_resolved,
        COUNT(*) FILTER (WHERE rn = 1 AND spend_val IS NULL)::int AS missing_spend_rows,
        COUNT(*) FILTER (WHERE rn = 1 AND (imp_val IS NULL OR clk_val IS NULL OR spend_val IS NULL))::int AS missing_metric_rows,
        SUM(imp_val) FILTER (WHERE rn = 1) AS impressions,
        SUM(clk_val) FILTER (WHERE rn = 1) AS clicks,
        CASE WHEN currency = 'UNKNOWN' THEN NULL ELSE SUM(spend_val) FILTER (WHERE rn = 1) END AS spend,
        SUM(leads_val) FILTER (WHERE rn = 1) AS leads,
        SUM(conv_val) FILTER (WHERE rn = 1) AS conversions,
        SUM(conv_value_val) FILTER (WHERE rn = 1) AS conversion_value
      FROM ranked
      GROUP BY provider, data_origin, currency, units, timezone, query_shape, entity_level, period_label
      ORDER BY provider, data_origin, currency, timezone, query_shape, entity_level, period_label
    ),
    daily_agg AS (
      SELECT
        period_start_str AS date,
        provider, data_origin, currency, units, timezone, query_shape, entity_level, period_label,
        COUNT(*) FILTER (WHERE rn = 1)::int AS rows,
        COUNT(DISTINCT native_resource_id) FILTER (WHERE rn = 1)::int AS distinct_entities,
        COUNT(*) FILTER (WHERE rn > 1)::int AS duplicate_periods_resolved,
        COUNT(*) FILTER (WHERE rn = 1 AND spend_val IS NULL)::int AS missing_spend_rows,
        COUNT(*) FILTER (WHERE rn = 1 AND (imp_val IS NULL OR clk_val IS NULL OR spend_val IS NULL))::int AS missing_metric_rows,
        SUM(imp_val) FILTER (WHERE rn = 1) AS impressions,
        SUM(clk_val) FILTER (WHERE rn = 1) AS clicks,
        CASE WHEN currency = 'UNKNOWN' THEN NULL ELSE SUM(spend_val) FILTER (WHERE rn = 1) END AS spend,
        SUM(leads_val) FILTER (WHERE rn = 1) AS leads,
        SUM(conv_val) FILTER (WHERE rn = 1) AS conversions,
        SUM(conv_value_val) FILTER (WHERE rn = 1) AS conversion_value
      FROM ranked
      WHERE period_label = 'daily'
      GROUP BY period_start_str, provider, data_origin, currency, units, timezone, query_shape, entity_level, period_label
      ORDER BY period_start_str, provider, data_origin, currency
    ),
    acct_agg AS (
      SELECT DISTINCT provider, advertiser_scope AS id FROM ranked ORDER BY provider, advertiser_scope
    )
    SELECT
      (SELECT COUNT(*)::int FROM ranked) AS total_rows,
      (SELECT MAX(observed_at) FROM ranked) AS latest_observed_at,
      COALESCE((SELECT json_agg(row_to_json(b)) FROM bucket_agg b), '[]'::json) AS buckets,
      COALESCE((SELECT json_agg(row_to_json(d)) FROM daily_agg d), '[]'::json) AS daily_buckets,
      COALESCE((SELECT json_agg(row_to_json(a)) FROM acct_agg a), '[]'::json) AS accounts`;
  const res = await db.query<Record<string, unknown>>(sql, values);
  const row = res.rows[0] ?? {};
  const mapBucket = (b: Record<string, unknown>): AdsSummaryBucket => {
    const rowsCount = Number(b.rows ?? 0);
    const dupResolved = Number(b.duplicate_periods_resolved ?? 0);
    const rawOrigin = cleanStr(b.data_origin, 32);
    const dataOrigin: AdsDataOrigin = rawOrigin === 'live' || rawOrigin === 'synthetic' || rawOrigin === 'imported' ? rawOrigin : 'unknown';
    return {
      provider: String(b.provider),
      dataOrigin,
      currency: String(b.currency),
      units: String(b.units),
      timezone: String(b.timezone),
      queryShape: String(b.query_shape),
      level: String(b.entity_level),
      period: String(b.period_label),
      rows: rowsCount,
      distinctEntities: Number(b.distinct_entities ?? 0),
      ambiguousRows: dupResolved,
      duplicatePeriodsResolved: dupResolved,
      missingSpendRows: Number(b.missing_spend_rows ?? 0),
      missingMetricRows: Number(b.missing_metric_rows ?? 0),
      impressions: toMetric(b.impressions),
      clicks: toMetric(b.clicks),
      spend: toMetric(b.spend),
      leads: toMetric(b.leads),
      conversions: toMetric(b.conversions),
      conversionValue: toMetric(b.conversion_value),
      nonAdditiveMetricsSkipped: rowsCount > 1 ? ['reach', 'frequency'] : [],
    };
  };
  const totalRows = Number(row.total_rows ?? 0);
  return {
    scope: 'full',
    summaryCoverage: 'complete',
    truncated: false,
    scannedRows: totalRows,
    totalRows,
    buckets: ((row.buckets as Record<string, unknown>[]) ?? []).map(mapBucket),
    dailyBuckets: ((row.daily_buckets as Record<string, unknown>[]) ?? []).map(d => ({ date: String(d.date), ...mapBucket(d) })),
    latestObservedAt: row.latest_observed_at ? new Date(String(row.latest_observed_at)).toISOString() : null,
    accounts: ((row.accounts as Array<{ id: string; provider: string }>) ?? []).map(a => ({ id: String(a.id), provider: String(a.provider) })),
    completeness: 'UNKNOWN',
  };
}

export async function listAdsReportingEntitiesPage(
  db: SqlExecutor,
  workspaceId: string,
  options: AdsReportingEntitiesFilters = {},
): Promise<AdsReportingEntitiesPage> {
  const effectiveLevel: AdsFilterEntityLevel = options.entityLevel ?? 'campaign';
  const limit = Math.min(100, Math.max(1, Math.trunc(options.limit ?? 50)));
  const offset = Math.max(0, Math.trunc(options.offset ?? 0));
  const sortDir = options.sortDir === 'asc' ? 'ASC' : 'DESC';
  const orderCol = options.sortBy === 'impressions' ? 'impressions'
    : options.sortBy === 'clicks' ? 'clicks'
      : options.sortBy === 'leads' ? 'leads'
        : options.sortBy === 'periodEnd' ? 'max_period_end'
          : 'spend';

  const { values, whereSql } = buildAdsReportingWhereClause(workspaceId, {
    ...options,
    entityLevel: effectiveLevel,
    includeMetadataJoins: true,
  });
  const limitIdx = values.length + 1;
  const offsetIdx = values.length + 2;
  values.push(limit, offset);

  const originExpr = effectiveDataOriginSql('o', 'sc');
  const levelExpr = normalizedEntityLevelSql('o');
  const sql = `
    WITH scoped AS (
      SELECT
        o.id, o.provider, o.advertiser_scope, ${levelExpr} AS entity_level, o.native_resource_id,
        COALESCE(
          CASE WHEN ${levelExpr} = 'campaign' THEN NULLIF(BTRIM(o.dimensions->>'campaignId'), '') ELSE NULL END,
          NULLIF(BTRIM(regexp_replace(o.native_resource_id, '^.*/', '')), ''),
          o.native_resource_id
        ) AS entity_id,
        COALESCE(m.parent_entity_id, NULLIF(BTRIM(o.dimensions->>'parentEntityId'), ''), NULLIF(BTRIM(d.provenance->>'parentEntityId'), '')) AS parent_entity_id,
        COALESCE(m.campaign_id, NULLIF(BTRIM(o.dimensions->>'campaignId'), ''), NULLIF(BTRIM(d.provenance->>'campaignId'), '')) AS campaign_id,
        COALESCE(
          m.entity_name,
          CASE
            WHEN ${levelExpr} IN ('ad_set', 'adgroup') THEN COALESCE(NULLIF(BTRIM(d.provenance->>'adsetName'), ''), NULLIF(BTRIM(d.provenance->>'adSetName'), ''), NULLIF(BTRIM(o.dimensions->>'adSetName'), ''), NULLIF(BTRIM(o.dimensions->>'adGroupName'), ''))
            WHEN ${levelExpr} = 'ad' THEN COALESCE(NULLIF(BTRIM(d.provenance->>'adName'), ''), NULLIF(BTRIM(o.dimensions->>'adName'), ''))
            ELSE COALESCE(NULLIF(BTRIM(d.provenance->>'campaignName'), ''), NULLIF(BTRIM(o.dimensions->>'campaignName'), ''))
          END
        ) AS resolved_name,
        COALESCE(m.status, NULLIF(BTRIM(d.provenance->>'campaignStatus'), ''), NULLIF(BTRIM(o.dimensions->>'campaignStatus'), '')) AS status,
        COALESCE(m.objective, NULLIF(BTRIM(d.provenance->>'objective'), ''), NULLIF(BTRIM(o.dimensions->>'objective'), '')) AS objective,
        COALESCE(NULLIF(UPPER(BTRIM(o.currency)), ''), 'UNKNOWN') AS currency,
        o.account_timezone, o.units, o.query_shape, (${originExpr}) AS data_origin,
        o.period_start, o.period_end, o.observed_at,
        COALESCE(r.metrics, o.metrics) AS lm
      FROM ads_reporting_observation o
      LEFT JOIN source_connection sc ON sc.workspace_id = o.workspace_id AND sc.id = o.connection_id
      LEFT JOIN LATERAL (SELECT metrics FROM ads_reporting_metric_revision WHERE observation_id = o.id ORDER BY revision DESC LIMIT 1) r ON true
      LEFT JOIN LATERAL (SELECT provenance FROM ads_reporting_delivery WHERE observation_id = o.id ORDER BY received_at DESC LIMIT 1) d ON true
      LEFT JOIN LATERAL (
        SELECT entity_name, status, objective, parent_entity_id, campaign_id FROM ads_entity_metadata
        WHERE workspace_id = o.workspace_id AND provider = o.provider AND native_resource_id = o.native_resource_id
        ORDER BY updated_at DESC LIMIT 1
      ) m ON true
      WHERE ${whereSql}
    ),
    dedup AS (
      SELECT * FROM (
        SELECT s.*,
          ROW_NUMBER() OVER (
            PARTITION BY s.provider, s.advertiser_scope, s.entity_level, s.native_resource_id, s.period_start, s.period_end, s.currency, s.account_timezone
            ORDER BY s.observed_at DESC, s.id DESC
          ) AS rn
        FROM scoped s
      ) t WHERE t.rn = 1
    ),
    parsed AS (
      SELECT
        d.*,
        ${spendExprSql('d')} AS spend_val,
        CASE WHEN (d.lm->>'impressions') ~ ${NUM_RE} THEN (d.lm->>'impressions')::numeric ELSE NULL END AS imp_val,
        CASE WHEN (d.lm->>'clicks') ~ ${NUM_RE} THEN (d.lm->>'clicks')::numeric ELSE NULL END AS clk_val,
        CASE WHEN COALESCE(d.lm->>'inline_link_clicks', d.lm->>'link_clicks', d.lm->>'linkClicks') ~ ${NUM_RE}
          THEN COALESCE(d.lm->>'inline_link_clicks', d.lm->>'link_clicks', d.lm->>'linkClicks')::numeric ELSE NULL END AS link_clk_val,
        CASE WHEN (d.lm->>'leads') ~ ${NUM_RE} THEN (d.lm->>'leads')::numeric
             WHEN jsonb_typeof(d.lm->'actions') = 'array' THEN ${metaActionPrecedenceSql('d.lm', 'actions', ['lead', 'onsite_conversion.lead_grouped', 'offsite_conversion.fb_pixel_lead'])}
             ELSE NULL END AS leads_val,
        CASE WHEN COALESCE(d.lm->>'messaging_started', d.lm->>'messagingStarted') ~ ${NUM_RE}
          THEN COALESCE(d.lm->>'messaging_started', d.lm->>'messagingStarted')::numeric
             WHEN jsonb_typeof(d.lm->'actions') = 'array' THEN ${metaActionPrecedenceSql('d.lm', 'actions', ['onsite_conversion.messaging_conversation_started_7d', 'onsite_conversion.messaging_first_reply'])}
             ELSE NULL END AS msg_val,
        CASE WHEN COALESCE(d.lm->>'conversions', d.lm->>'conversion', d.lm->>'result') ~ ${NUM_RE}
          THEN COALESCE(d.lm->>'conversions', d.lm->>'conversion', d.lm->>'result')::numeric
             WHEN jsonb_typeof(d.lm->'actions') = 'array' THEN ${metaActionPrecedenceSql('d.lm', 'actions', ['omni_purchase', 'purchase', 'offsite_conversion.fb_pixel_purchase'])}
             ELSE NULL END AS conv_val,
        CASE WHEN COALESCE(d.lm->>'conversion_value', d.lm->>'conversionsValue', d.lm->>'conversions_value', d.lm->>'total_complete_payment_value') ~ ${NUM_RE}
          THEN COALESCE(d.lm->>'conversion_value', d.lm->>'conversionsValue', d.lm->>'conversions_value', d.lm->>'total_complete_payment_value')::numeric
             WHEN jsonb_typeof(d.lm->'action_values') = 'array' THEN ${metaActionPrecedenceSql('d.lm', 'action_values', ['omni_purchase', 'purchase', 'offsite_conversion.fb_pixel_purchase'])}
             ELSE NULL END AS conv_val_amt,
        CASE WHEN (d.lm->>'engagements') ~ ${NUM_RE} THEN (d.lm->>'engagements')::numeric ELSE NULL END AS eng_val,
        CASE WHEN COALESCE(d.lm->>'video_views', d.lm->>'video_play_actions', d.lm->>'videoViews') ~ ${NUM_RE}
          THEN COALESCE(d.lm->>'video_views', d.lm->>'video_play_actions', d.lm->>'videoViews')::numeric ELSE NULL END AS vid_val,
        CASE WHEN (d.lm->>'reach') ~ ${NUM_RE} THEN (d.lm->>'reach')::numeric ELSE NULL END AS reach_val,
        CASE WHEN (d.lm->>'frequency') ~ ${NUM_RE} THEN (d.lm->>'frequency')::numeric ELSE NULL END AS freq_val
      FROM dedup d
    ),
    grouped AS (
      SELECT
        provider, advertiser_scope, entity_level, entity_id, native_resource_id,
        MAX(parent_entity_id) AS parent_entity_id, MAX(campaign_id) AS campaign_id,
        MAX(resolved_name) AS display_name, MAX(status) AS status, MAX(objective) AS objective,
        currency, account_timezone, units, query_shape, data_origin,
        COUNT(DISTINCT period_start)::int AS day_count,
        COUNT(*)::int AS obs_count,
        MIN(period_start) AS min_period_start, MAX(period_end) AS max_period_end,
        SUM(spend_val) AS spend,
        CASE WHEN COUNT(DISTINCT period_start) = 1 AND COUNT(*) = 1 AND MAX(units) NOT IN ('micros', 'cost_micros') AND MAX(lm->>'spend') ~ ${NUM_RE}
          THEN MAX(lm->>'spend') ELSE NULL END AS exact_single_day_spend,
        SUM(imp_val) AS impressions, SUM(clk_val) AS clicks,
        SUM(link_clk_val) AS link_clicks, SUM(leads_val) AS leads, SUM(msg_val) AS messaging_started,
        SUM(conv_val) AS conversions, SUM(conv_val_amt) AS conversion_value,
        SUM(eng_val) AS engagements, SUM(vid_val) AS video_views,
        CASE WHEN COUNT(DISTINCT period_start) = 1 AND COUNT(*) = 1 THEN MAX(reach_val) ELSE NULL END AS reach,
        CASE WHEN COUNT(DISTINCT period_start) = 1 AND COUNT(*) = 1 THEN MAX(freq_val) ELSE NULL END AS frequency
      FROM parsed
      GROUP BY provider, advertiser_scope, entity_level, entity_id, native_resource_id, currency, account_timezone, units, query_shape, data_origin
    ),
    paged AS (
      SELECT * FROM grouped
      ORDER BY ${orderCol} ${sortDir} NULLS LAST, native_resource_id ASC
      LIMIT $${limitIdx} OFFSET $${offsetIdx}
    )
    SELECT
      (SELECT COUNT(*)::int FROM grouped) AS total_entities,
      (SELECT COUNT(*)::int FROM scoped) AS total_observations,
      COALESCE((SELECT json_agg(row_to_json(p)) FROM paged p), '[]'::json) AS items`;

  const res = await db.query<Record<string, unknown>>(sql, values);
  const top = res.rows[0] ?? {};
  const totalEntities = Number(top.total_entities ?? 0);
  const totalObservations = Number(top.total_observations ?? 0);
  const rawItems = (top.items as Record<string, unknown>[]) ?? [];

  const items: AdsReportingEntityRow[] = rawItems.map(r => {
    const dayCount = Number(r.day_count ?? 0);
    const spend = toNumOrNull(r.spend);
    const impressions = toNumOrNull(r.impressions);
    const clicks = toNumOrNull(r.clicks);
    const leads = toNumOrNull(r.leads);
    const conversionValue = toNumOrNull(r.conversion_value);
    const displayName = cleanStr(r.display_name, 160);
    const rawOrigin = cleanStr(r.data_origin, 32);
    const dataOrigin: AdsDataOrigin = rawOrigin === 'live' || rawOrigin === 'synthetic' || rawOrigin === 'imported' ? rawOrigin : 'unknown';
    return {
      provider: r.provider as AdsReportingProvider,
      advertiserScope: String(r.advertiser_scope),
      entityLevel: String(r.entity_level),
      entityId: String(r.entity_id),
      nativeResourceId: String(r.native_resource_id),
      parentEntityId: cleanStr(r.parent_entity_id, 160),
      campaignId: cleanStr(r.campaign_id, 160),
      displayName,
      metadataStatus: displayName ? 'resolved' : 'unresolved',
      status: cleanStr(r.status, 64),
      objective: cleanStr(r.objective, 96),
      currency: String(r.currency),
      accountTimezone: String(r.account_timezone),
      units: String(r.units),
      queryShape: String(r.query_shape),
      dataOrigin,
      dayCount,
      minPeriodStart: reportingDay(r.min_period_start),
      maxPeriodEnd: reportingDay(r.max_period_end),
      spend,
      exactSingleDaySpend: cleanStr(r.exact_single_day_spend, 64),
      impressions,
      clicks,
      linkClicks: toNumOrNull(r.link_clicks),
      leads,
      messagingStarted: toNumOrNull(r.messaging_started),
      conversions: toNumOrNull(r.conversions),
      conversionValue,
      engagements: toNumOrNull(r.engagements),
      videoViews: toNumOrNull(r.video_views),
      ctr: impressions !== null && impressions > 0 && clicks !== null ? clicks / impressions : null,
      cpc: clicks !== null && clicks > 0 && spend !== null ? spend / clicks : null,
      cpm: impressions !== null && impressions > 0 && spend !== null ? (spend / impressions) * 1000 : null,
      cpl: leads !== null && leads > 0 && spend !== null ? spend / leads : null,
      roas: spend !== null && spend > 0 && conversionValue !== null ? conversionValue / spend : null,
      reach: dayCount > 1 ? null : toNumOrNull(r.reach),
      frequency: dayCount > 1 ? null : toNumOrNull(r.frequency),
      nonAdditiveMetricsSkipped: dayCount > 1 ? ['reach', 'frequency'] : [],
    };
  });

  return {
    items,
    totalEntities,
    totalObservations,
    limit,
    offset,
    nextOffset: offset + items.length < totalEntities ? offset + items.length : null,
    attribution: 'UNKNOWN',
    revenue: 'UNKNOWN',
  };
}
