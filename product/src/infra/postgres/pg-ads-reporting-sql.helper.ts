import type {
  AdsDataOrigin,
  AdsEntityMetadataInput,
  AdsMetadataEntityLevel,
  AdsReportingEntitiesFilters,
  AdsReportingObservationInput,
  AdsReportingProjection,
  AdsReportingProvider,
  AdsResolvedMetadata,
} from '../../ports/ads-reporting';
import type { SqlExecutor } from './postgres.service';

export const NUM_RE = `'^[[:space:]]*[0-9]+(\\.[0-9]+)?[[:space:]]*$'`;

export function reportingDay(value: unknown): string {
  if (!(value instanceof Date)) return String(value);
  const year = String(value.getFullYear()).padStart(4, '0');
  const month = String(value.getMonth() + 1).padStart(2, '0');
  const day = String(value.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function effectiveDataOriginSql(obsAlias = 'o', scAlias = 'sc'): string {
  return `CASE
    WHEN ${obsAlias}.data_origin <> 'unknown' THEN ${obsAlias}.data_origin
    WHEN ${obsAlias}.context_digest->>'executionMode' IN ('live','live_authorized') OR ${scAlias}.route LIKE '%-live' THEN 'live'
    WHEN ${obsAlias}.context_digest->>'executionMode' IN ('synthetic','offline_fixture') OR ${scAlias}.route LIKE '%-synthetic' OR ${scAlias}.route LIKE '%-reporting' THEN 'synthetic'
    ELSE 'unknown'
  END`;
}

export function normalizedEntityLevelSql(obsAlias = 'o'): string {
  return `CASE
    WHEN lower(COALESCE(NULLIF(${obsAlias}.dimensions->>'entityLevel', ''), 'campaign')) IN ('adset', 'ad_set') THEN 'ad_set'
    WHEN lower(COALESCE(NULLIF(${obsAlias}.dimensions->>'entityLevel', ''), 'campaign')) IN ('adgroup', 'ad_group') THEN 'adgroup'
    WHEN lower(COALESCE(NULLIF(${obsAlias}.dimensions->>'entityLevel', ''), 'campaign')) IN ('account', 'campaign', 'ad', 'creative')
      THEN lower(COALESCE(NULLIF(${obsAlias}.dimensions->>'entityLevel', ''), 'campaign'))
    ELSE 'campaign'
  END`;
}

export function resolveInputDataOrigin(input: Pick<AdsReportingObservationInput, 'dataOrigin' | 'contextDigest'>): AdsDataOrigin {
  if (input.dataOrigin === 'live' || input.dataOrigin === 'synthetic' || input.dataOrigin === 'imported' || input.dataOrigin === 'unknown') {
    return input.dataOrigin;
  }
  const mode = typeof input.contextDigest?.executionMode === 'string' ? input.contextDigest.executionMode : '';
  if (mode === 'live' || mode === 'live_authorized') return 'live';
  if (mode === 'synthetic' || mode === 'offline_fixture') return 'synthetic';
  return 'unknown';
}

export function normalizeMetadataEntityLevel(raw: unknown): AdsMetadataEntityLevel {
  const v = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (v === 'account') return 'account';
  if (v === 'ad_set' || v === 'adset') return 'ad_set';
  if (v === 'adgroup' || v === 'ad_group') return 'adgroup';
  if (v === 'ad') return 'ad';
  if (v === 'creative') return 'creative';
  return 'campaign';
}

export function cleanStr(v: unknown, maxLen = 256): string | null {
  if (typeof v !== 'string') return null;
  const trimmed = v.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, maxLen);
  if (!trimmed || trimmed === '__UNKNOWN__') return null;
  return trimmed;
}

export function isRecord(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

export function toNumOrNull(v: unknown): number | null {
  if (v === null || v === undefined) return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

export function toMetric(v: unknown): number | 'UNKNOWN' {
  const n = toNumOrNull(v);
  return n === null ? 'UNKNOWN' : n;
}

export function extractEntityMetadataFromObservation(
  input: AdsReportingObservationInput,
  provenance: Record<string, unknown> = {},
): AdsEntityMetadataInput | null {
  const dims = isRecord(input.dimensions) ? input.dimensions : {};
  const level = normalizeMetadataEntityLevel(dims.entityLevel);
  const leafId = cleanStr(input.nativeResourceId.split('/').pop(), 160) ?? input.nativeResourceId;
  const entityId = level === 'campaign'
    ? (cleanStr(dims.campaignId ?? provenance.campaignId, 160) ?? leafId)
    : leafId;
  const campaignId = cleanStr(dims.campaignId ?? provenance.campaignId, 160) ?? (level === 'campaign' ? entityId : null);
  const parentEntityId = cleanStr(dims.parentEntityId ?? provenance.parentEntityId, 160)
    ?? (level === 'ad_set' || level === 'adgroup' ? campaignId : null);
  const entityName = level === 'ad_set'
    ? cleanStr(provenance.adsetName ?? provenance.adSetName ?? dims.adSetName ?? dims.entityName, 160)
    : level === 'adgroup'
      ? cleanStr(provenance.adsetName ?? provenance.adGroupName ?? dims.adGroupName ?? dims.adSetName ?? dims.entityName, 160)
      : level === 'ad'
        ? cleanStr(provenance.adName ?? dims.adName ?? dims.entityName, 160)
        : cleanStr(provenance.campaignName ?? dims.campaignName ?? dims.entityName, 160);
  const status = cleanStr(provenance.campaignStatus ?? dims.campaignStatus ?? provenance.status, 64);
  const objective = cleanStr(provenance.objective ?? dims.objective, 96);
  const campaignType = cleanStr(provenance.campaignType ?? provenance.campaignFamily ?? dims.campaignType, 96);
  if (!entityName && !status && !objective && !campaignType && !parentEntityId) return null;
  return {
    workspaceId: input.workspaceId,
    provider: input.provider,
    advertiserScope: input.advertiserScope,
    entityLevel: level,
    entityId,
    nativeResourceId: input.nativeResourceId,
    parentEntityId,
    campaignId,
    entityName,
    status,
    objective,
    campaignType,
    currency: cleanStr(input.currency, 16),
    accountTimezone: cleanStr(input.accountTimezone, 64),
  };
}

export async function upsertAdsEntityMetadata(
  db: SqlExecutor,
  entries: readonly AdsEntityMetadataInput[],
): Promise<number> {
  if (entries.length === 0) return 0;
  let written = 0;
  for (const e of entries) {
    const level = normalizeMetadataEntityLevel(e.entityLevel);
    const entityId = cleanStr(e.entityId, 160);
    if (!entityId) continue;
    await db.query(
      `INSERT INTO ads_entity_metadata (
         workspace_id, provider, advertiser_scope, entity_level, entity_id,
         native_resource_id, parent_entity_id, campaign_id,
         entity_name, status, objective, campaign_type,
         currency, account_timezone, source_updated_at, updated_at
       ) VALUES (
         $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15::timestamptz, now()
       )
       ON CONFLICT (workspace_id, provider, advertiser_scope, entity_level, entity_id)
       DO UPDATE SET
         native_resource_id = COALESCE(EXCLUDED.native_resource_id, ads_entity_metadata.native_resource_id),
         parent_entity_id = COALESCE(EXCLUDED.parent_entity_id, ads_entity_metadata.parent_entity_id),
         campaign_id = COALESCE(EXCLUDED.campaign_id, ads_entity_metadata.campaign_id),
         entity_name = COALESCE(EXCLUDED.entity_name, ads_entity_metadata.entity_name),
         status = COALESCE(EXCLUDED.status, ads_entity_metadata.status),
         objective = COALESCE(EXCLUDED.objective, ads_entity_metadata.objective),
         campaign_type = COALESCE(EXCLUDED.campaign_type, ads_entity_metadata.campaign_type),
         currency = COALESCE(EXCLUDED.currency, ads_entity_metadata.currency),
         account_timezone = COALESCE(EXCLUDED.account_timezone, ads_entity_metadata.account_timezone),
         source_updated_at = COALESCE(EXCLUDED.source_updated_at, ads_entity_metadata.source_updated_at),
         updated_at = now()`,
      [
        e.workspaceId, e.provider, e.advertiserScope, level, entityId,
        e.nativeResourceId ?? null, e.parentEntityId ?? null, e.campaignId ?? null,
        cleanStr(e.entityName, 160), cleanStr(e.status, 64), cleanStr(e.objective, 96),
        cleanStr(e.campaignType, 96), cleanStr(e.currency, 16), cleanStr(e.accountTimezone, 64),
        e.sourceUpdatedAt ?? null,
      ],
    );
    written += 1;
  }
  return written;
}

export function buildAdsReportingWhereClause(
  workspaceId: string,
  options: AdsReportingEntitiesFilters & { readonly after?: string; readonly includeMetadataJoins?: boolean },
): { readonly values: unknown[]; readonly whereSql: string } {
  const values: unknown[] = [workspaceId];
  const filters = ['o.workspace_id=$1'];
  if (options.provider) {
    values.push(options.provider);
    filters.push(`o.provider=$${values.length}`);
  }
  if (options.periodStart) {
    values.push(options.periodStart);
    filters.push(`o.period_start >= $${values.length}`);
  }
  if (options.periodEnd) {
    values.push(options.periodEnd);
    filters.push(`o.period_end <= $${values.length}`);
  }
  if (options.advertiserScope) {
    values.push(options.advertiserScope);
    filters.push(`o.advertiser_scope=$${values.length}`);
  }
  if (options.campaignSearch) {
    values.push(options.campaignSearch);
    const searchExpr = options.includeMetadataJoins !== false
      ? `concat_ws(' ', m.entity_name, d.provenance->>'campaignName', d.provenance->>'adsetName', d.provenance->>'adName', o.dimensions->>'campaignName', o.dimensions->>'adSetName', o.dimensions->>'adGroupName', o.dimensions->>'adName', o.native_resource_id)`
      : `concat_ws(' ', o.dimensions->>'campaignName', o.dimensions->>'adSetName', o.dimensions->>'adName', o.native_resource_id)`;
    filters.push(`strpos(lower(${searchExpr}), lower($${values.length}::text)) > 0`);
  }
  if (options.entityLevel) {
    const normalizedLevel = normalizeMetadataEntityLevel(options.entityLevel);
    if (normalizedLevel === 'ad_set' || normalizedLevel === 'adgroup') {
      filters.push(`${normalizedEntityLevelSql('o')} IN ('ad_set', 'adgroup')`);
    } else {
      values.push(normalizedLevel);
      filters.push(`${normalizedEntityLevelSql('o')} = $${values.length}`);
    }
  }
  if (options.parentEntityId) {
    values.push(options.parentEntityId);
    const pIdx = `$${values.length}`;
    const metaPart = options.includeMetadataJoins !== false ? ` OR m.parent_entity_id = ${pIdx} OR m.campaign_id = ${pIdx}` : '';
    filters.push(`(o.dimensions->>'parentEntityId' = ${pIdx} OR o.dimensions->>'campaignId' = ${pIdx} OR o.dimensions->>'adSetId' = ${pIdx} OR o.dimensions->>'adGroupId' = ${pIdx} OR strpos(o.native_resource_id, ${pIdx}) > 0${metaPart})`);
  }
  if (options.dataOrigin && options.dataOrigin !== 'all') {
    values.push(options.dataOrigin);
    filters.push(`(${effectiveDataOriginSql('o', 'sc')}) = $${values.length}`);
  }
  if (options.currency) {
    values.push(options.currency.trim().toUpperCase());
    filters.push(`UPPER(BTRIM(o.currency)) = $${values.length}`);
  }
  if (options.timezone) {
    values.push(options.timezone.trim());
    filters.push(`o.account_timezone = $${values.length}`);
  }
  if (options.queryShape) {
    values.push(options.queryShape.trim());
    filters.push(`o.query_shape = $${values.length}`);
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

export function mapAdsReportingProjectionRow(row: Record<string, unknown>): AdsReportingProjection {
  const dims = isRecord(row.dimensions) ? row.dimensions : {};
  const prov = isRecord(row.latest_provenance) ? row.latest_provenance : null;
  const level = normalizeMetadataEntityLevel(dims.entityLevel);
  const metaName = cleanStr(row.meta_entity_name, 160);
  const provEntityName = level === 'ad_set' || level === 'adgroup'
    ? cleanStr(prov?.adsetName ?? prov?.adSetName ?? prov?.adGroupName, 160)
    : level === 'ad'
      ? cleanStr(prov?.adName, 160)
      : cleanStr(prov?.campaignName, 160);
  const dimEntityName = level === 'ad_set' || level === 'adgroup'
    ? cleanStr(dims.adSetName ?? dims.adGroupName ?? dims.entityName, 160)
    : level === 'ad'
      ? cleanStr(dims.adName ?? dims.entityName, 160)
      : cleanStr(dims.campaignName ?? dims.entityName, 160);
  const entityName = metaName ?? provEntityName ?? dimEntityName ?? null;
  const campaignName = cleanStr(prov?.campaignName ?? dims.campaignName, 160) ?? (level === 'campaign' ? metaName : null);
  const resolvedMetadata: AdsResolvedMetadata = {
    entityName,
    campaignName,
    campaignStatus: cleanStr(row.meta_status ?? prov?.campaignStatus ?? dims.campaignStatus, 64),
    objective: cleanStr(row.meta_objective ?? prov?.objective ?? dims.objective, 96),
    campaignType: cleanStr(row.meta_campaign_type ?? prov?.campaignType ?? prov?.campaignFamily ?? dims.campaignType, 96),
    parentEntityId: cleanStr(row.meta_parent_entity_id ?? dims.parentEntityId ?? prov?.parentEntityId, 160),
  };
  const rawOrigin = cleanStr(row.effective_data_origin ?? row.data_origin, 32);
  const dataOrigin: AdsDataOrigin = rawOrigin === 'live' || rawOrigin === 'synthetic' || rawOrigin === 'imported' ? rawOrigin : 'unknown';

  return {
    id: String(row.id),
    workspaceId: String(row.workspace_id),
    connectionId: String(row.connection_id),
    provider: row.provider as AdsReportingProvider,
    credentialVersion: Number(row.credential_version),
    nativeResourceId: String(row.native_resource_id),
    advertiserScope: String(row.advertiser_scope),
    periodStart: reportingDay(row.period_start),
    periodEnd: reportingDay(row.period_end),
    accountTimezone: String(row.account_timezone),
    currency: String(row.currency),
    units: String(row.units),
    queryShape: String(row.query_shape),
    dimensions: dims,
    metrics: (isRecord(row.metrics) ? row.metrics : {}) as Record<string, unknown>,
    contextDigest: (isRecord(row.context_digest) ? row.context_digest : {}) as Record<string, unknown>,
    completeness: row.completeness as AdsReportingObservationInput['completeness'],
    observedAt: new Date(String(row.observed_at)).toISOString(),
    latestMetrics: (isRecord(row.latest_metrics) ? row.latest_metrics : (isRecord(row.metrics) ? row.metrics : {})) as Record<string, unknown>,
    revision: Number(row.revision ?? 0),
    freshness: 'current',
    dataOrigin,
    provenance: prov,
    resolvedMetadata,
  };
}
