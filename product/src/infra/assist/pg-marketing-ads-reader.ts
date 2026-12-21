import { effectiveDataOriginSql } from '../postgres/pg-ads-reporting-entities.helper';
import { PostgresService, resolvePilotStoreMode } from '../postgres/postgres.service';

export function createPgMarketingAdsReader(db: PostgresService) {
  return {
    listRecentObservations: async (workspaceId: string, limit = 500) => {
      if (resolvePilotStoreMode() !== 'postgres') return [];
      const originSql = effectiveDataOriginSql('o', 'sc');
      const res = await db.query<{
        provider: string; advertiser_scope: string; native_resource_id: string; currency: string; completeness: string;
        period_start: Date | string; period_end: Date | string; resolved_name: string | null; effective_data_origin: string;
        dimensions: Record<string, unknown> | null; metrics: Record<string, unknown> | null;
      }>(
        `SELECT o.provider, o.advertiser_scope, o.native_resource_id, o.currency, o.completeness,
                o.period_start, o.period_end, o.dimensions, COALESCE(r.metrics, o.metrics) AS metrics,
                (${originSql}) AS effective_data_origin,
                COALESCE(m.entity_name, d.provenance->>'campaignName', o.dimensions->>'campaignName') AS resolved_name
           FROM ads_reporting_observation o
           LEFT JOIN source_connection sc ON sc.workspace_id = o.workspace_id AND sc.id = o.connection_id
           LEFT JOIN LATERAL (SELECT mr.metrics FROM ads_reporting_metric_revision mr WHERE mr.observation_id = o.id ORDER BY mr.revision DESC LIMIT 1) r ON true
           LEFT JOIN LATERAL (SELECT dl.provenance FROM ads_reporting_delivery dl WHERE dl.observation_id = o.id ORDER BY dl.received_at DESC LIMIT 1) d ON true
           LEFT JOIN LATERAL (SELECT em.entity_name FROM ads_entity_metadata em WHERE em.workspace_id = o.workspace_id AND em.provider = o.provider AND em.native_resource_id = o.native_resource_id ORDER BY em.updated_at DESC LIMIT 1) m ON true
          WHERE o.workspace_id = $1 AND COALESCE(NULLIF(o.dimensions->>'entityLevel', ''), 'campaign') = 'campaign'
          ORDER BY CASE WHEN (${originSql}) = 'live' THEN 0 ELSE 1 END, o.period_end DESC, o.id DESC LIMIT GREATEST($2, 5000)`,
        [workspaceId, limit],
      );
      const hasLive = res.rows.some((r) => r.effective_data_origin === 'live');
      const rows = hasLive ? res.rows.filter((r) => r.effective_data_origin === 'live') : res.rows;
      const num = (v: unknown): number | null =>
        typeof v === 'number' && Number.isFinite(v)
          ? v
          : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))
            ? Number(v)
            : null;
      return rows.map((r) => ({
        provider: r.provider,
        accountId: r.advertiser_scope,
        entityId: r.native_resource_id,
        entityName: r.resolved_name ?? (typeof r.dimensions?.campaignName === 'string' ? r.dimensions.campaignName : null),
        currency: r.currency,
        completeness: r.completeness,
        dataOrigin: r.effective_data_origin,
        periodStart: r.period_start instanceof Date ? r.period_start.toISOString().slice(0, 10) : String(r.period_start).slice(0, 10),
        periodEnd: r.period_end instanceof Date ? r.period_end.toISOString().slice(0, 10) : String(r.period_end).slice(0, 10),
        spend: num(r.metrics?.spend),
        impressions: num(r.metrics?.impressions),
        clicks: num(r.metrics?.clicks),
        leads: num(r.metrics?.leads),
      }));
    },
  };
}
