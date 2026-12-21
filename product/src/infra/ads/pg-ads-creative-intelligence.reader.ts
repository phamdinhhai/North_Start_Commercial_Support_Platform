import type { AuthContext } from '../../ports/auth';
import type {
  AdsCreativeIntelligenceReaderPort,
  CreativeIntelligenceItem,
  CreativeIntelligenceResponse,
} from '../../ports/wave-b-product-read';
import { PostgresService } from '../postgres/postgres.service';
import { effectiveLeadNotSupersededSql } from '../source-continuity/effective-lead-projection';

const numOrNull = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

const addNullable = (a: number | null, b: number | null): number | null => {
  if (a === null) return b;
  if (b === null) return a;
  return a + b;
};

const extractEntityIdFromResource = (nativeResourceId: string): string => {
  const parts = nativeResourceId.split('/').filter(Boolean);
  return parts.length > 0 ? parts[parts.length - 1]! : nativeResourceId;
};

interface AggregatedAdObservation {
  readonly key: string;
  readonly provider: string;
  readonly advertiserScope: string;
  readonly nativeResourceId: string;
  readonly entityId: string;
  readonly creativeId: string | null;
  readonly title: string | null;
  readonly currency: string | null;
  spend: number | null;
  impressions: number | null;
  clicks: number | null;
  videoP25: number | null;
  videoP100: number | null;
  thruplay: number | null;
}

/**
 * W06-05 Creative & Acquisition Intelligence Reader.
 * Joins durable `adaptive_reconciled_record` (`ads_creative`, `ad`, `ad_referral`),
 * canonical ad-level `ads_reporting_observation` + `ads_entity_metadata`,
 * `media_asset_record`, and `lead` quality counts with explicit non-causal disclosure.
 */
export class PgAdsCreativeIntelligenceReader implements AdsCreativeIntelligenceReaderPort {
  constructor(private readonly db: PostgresService) {}

  async listCreatives(
    actor: AuthContext,
    filters: { readonly provider?: string; readonly accountOrResource?: string } = {},
  ): Promise<CreativeIntelligenceResponse> {
    const recArgs: unknown[] = [actor.workspaceId];
    const recWhere = ['workspace_id = $1', "object_type IN ('ads_creative', 'ad', 'ad_referral')"];
    if (filters.provider) {
      recArgs.push(filters.provider);
      recWhere.push(`provider = $${recArgs.length}`);
    }
    if (filters.accountOrResource) {
      recArgs.push(filters.accountOrResource);
      recWhere.push(`account_or_resource = $${recArgs.length}`);
    }

    const adsArgs: unknown[] = [actor.workspaceId];
    const adsWhere = ['o.workspace_id = $1'];
    if (filters.provider) {
      adsArgs.push(filters.provider);
      adsWhere.push(`o.provider = $${adsArgs.length}`);
    }
    if (filters.accountOrResource) {
      adsArgs.push(filters.accountOrResource);
      adsWhere.push(`o.advertiser_scope = $${adsArgs.length}`);
    }

    const [recRes, mediaRes, adsRes, leadsRes] = await Promise.all([
      this.db.query<Record<string, unknown>>(
        `SELECT provider, account_or_resource, object_type, native_key, resolved_fields
           FROM adaptive_reconciled_record
          WHERE ${recWhere.join(' AND ')}
          ORDER BY last_ingested_at DESC LIMIT 300`,
        recArgs,
      ),
      this.db.query<Record<string, unknown>>(
        `SELECT asset_id, source_object_ref, state, storage_mode, source_url,
                (cached_content_b64 IS NOT NULL AND state = 'available' AND (retention_expires_at IS NULL OR retention_expires_at > now())) AS has_cached_bytes
           FROM media_asset_record
          WHERE workspace_id = $1 AND domain = 'ad_creative' AND state <> 'revoked' AND revoked_at IS NULL`,
        [actor.workspaceId],
      ),
      this.db.query<Record<string, unknown>>(
        `SELECT o.provider,
                o.advertiser_scope,
                o.native_resource_id,
                o.currency,
                o.period_start,
                o.period_end,
                o.dimensions,
                COALESCE(rev.metrics, o.metrics) AS metrics,
                em.entity_id AS meta_entity_id,
                em.entity_name AS meta_entity_name,
                dl.provenance AS delivery_provenance
           FROM ads_reporting_observation o
           LEFT JOIN LATERAL (
             SELECT mr.metrics
               FROM ads_reporting_metric_revision mr
              WHERE mr.observation_id = o.id
              ORDER BY mr.revision DESC
              LIMIT 1
           ) rev ON true
           LEFT JOIN LATERAL (
             SELECT m.entity_id, m.entity_name
               FROM ads_entity_metadata m
              WHERE m.workspace_id = o.workspace_id
                AND m.provider = o.provider
                AND m.native_resource_id = o.native_resource_id
              ORDER BY m.updated_at DESC
              LIMIT 1
           ) em ON true
           LEFT JOIN LATERAL (
             SELECT d.provenance
               FROM ads_reporting_delivery d
              WHERE d.observation_id = o.id
              ORDER BY d.received_at DESC
              LIMIT 1
           ) dl ON true
          WHERE ${adsWhere.join(' AND ')}
          ORDER BY o.period_start DESC, o.id DESC
          LIMIT 2500`,
        adsArgs,
      ),
      this.db.query<{ ad_or_creative_id: string; lead_id: string; status: string }>(
        `SELECT DISTINCT
                COALESCE(
                  NULLIF(BTRIM(sr.observation->'referral'->>'adId'), ''),
                  NULLIF(BTRIM(sr.observation->>'adId'), ''),
                  NULLIF(BTRIM(sr.observation->>'creativeId'), '')
                ) AS ad_or_creative_id,
                l.id::text AS lead_id,
                l.status
           FROM source_receipt sr
           JOIN lead l
             ON l.workspace_id = sr.workspace_id
            AND l.id = sr.lead_id
          WHERE sr.workspace_id = $1
            AND sr.lead_id IS NOT NULL
            AND ${effectiveLeadNotSupersededSql('l')}
            AND COALESCE(
                  NULLIF(BTRIM(sr.observation->'referral'->>'adId'), ''),
                  NULLIF(BTRIM(sr.observation->>'adId'), ''),
                  NULLIF(BTRIM(sr.observation->>'creativeId'), '')
                ) IS NOT NULL`,
        [actor.workspaceId],
      ),
    ]);

    const mediaByRef = new Map<string, { assetId: string; state: string; storageMode: string; sourceUrl: string | null; hasCachedBytes: boolean }>();
    for (const m of mediaRes.rows) {
      mediaByRef.set(String(m.source_object_ref), {
        assetId: String(m.asset_id),
        state: String(m.state),
        storageMode: String(m.storage_mode),
        sourceUrl: typeof m.source_url === 'string' && m.source_url.trim() ? m.source_url.trim() : null,
        hasCachedBytes: Boolean(m.has_cached_bytes),
      });
    }

    const adsByCreative = new Map<string, string[]>();
    const referralsByAdOrCreative = new Map<string, number>();
    let unlinkedReferralsCount = 0;
    const creatives: Record<string, unknown>[] = [];
    for (const r of recRes.rows) {
      if (r.object_type === 'ad_referral') {
        const f = (r.resolved_fields ?? {}) as Record<string, unknown>;
        const refKey = typeof f.adId === 'string' ? f.adId : (typeof f.creativeId === 'string' ? f.creativeId : null);
        if (refKey) referralsByAdOrCreative.set(refKey, (referralsByAdOrCreative.get(refKey) ?? 0) + 1);
        else unlinkedReferralsCount += 1;
      } else if (r.object_type === 'ad') {
        const f = (r.resolved_fields ?? {}) as Record<string, unknown>;
        const cid = typeof f.creativeId === 'string' ? f.creativeId : null;
        if (cid) {
          const list = adsByCreative.get(cid) ?? [];
          list.push(String(r.native_key));
          adsByCreative.set(cid, list);
        }
      } else if (r.object_type === 'ads_creative') {
        creatives.push(r);
      }
    }

    // Aggregate ad-level canonical observations deduplicated by (ad, periodStart, periodEnd)
    const seenAdPeriod = new Set<string>();
    const adAggByKey = new Map<string, AggregatedAdObservation>();
    for (const o of adsRes.rows) {
      const dims = (o.dimensions ?? {}) as Record<string, unknown>;
      const level = String(dims.entityLevel ?? '').trim().toLowerCase();
      const nativeResId = String(o.native_resource_id ?? '');
      const isAdRow = level === 'ad' || /\/ads\/[^/]+$/i.test(nativeResId);
      if (!isAdRow) continue;

      const provider = String(o.provider);
      const scope = String(o.advertiser_scope ?? '');
      const periodKey = `${provider}|${scope}|${nativeResId}|${String(o.period_start)}|${String(o.period_end)}`;
      if (seenAdPeriod.has(periodKey)) continue;
      seenAdPeriod.add(periodKey);

      const prov = (o.delivery_provenance ?? {}) as Record<string, unknown>;
      const entityId = (typeof o.meta_entity_id === 'string' && o.meta_entity_id.trim())
        || (typeof dims.adId === 'string' && dims.adId.trim())
        || extractEntityIdFromResource(nativeResId);
      const creativeId = (typeof dims.creativeId === 'string' && dims.creativeId.trim())
        || (typeof prov.creativeId === 'string' && prov.creativeId.trim())
        || null;
      const title = (typeof o.meta_entity_name === 'string' && o.meta_entity_name.trim())
        || (typeof dims.adName === 'string' && dims.adName.trim())
        || (typeof prov.adName === 'string' && prov.adName.trim())
        || (typeof dims.campaignName === 'string' && dims.campaignName.trim())
        || null;
      const currency = typeof o.currency === 'string' && o.currency.trim() ? o.currency.trim() : null;
      const metrics = (o.metrics ?? {}) as Record<string, unknown>;

      const aggKey = `${provider}|${scope}|${nativeResId}|${currency ?? 'UNKNOWN'}`;
      let agg = adAggByKey.get(aggKey);
      if (!agg) {
        agg = {
          key: aggKey,
          provider,
          advertiserScope: scope,
          nativeResourceId: nativeResId,
          entityId,
          creativeId,
          title,
          currency,
          spend: null,
          impressions: null,
          clicks: null,
          videoP25: null,
          videoP100: null,
          thruplay: null,
        };
        adAggByKey.set(aggKey, agg);
      }
      agg.spend = addNullable(agg.spend, numOrNull(metrics.spend));
      agg.impressions = addNullable(agg.impressions, numOrNull(metrics.impressions));
      agg.clicks = addNullable(agg.clicks, numOrNull(metrics.clicks));
      agg.videoP25 = addNullable(agg.videoP25, numOrNull(metrics.video_p25_watched_actions ?? metrics.videoP25 ?? metrics.video_watched_2s));
      agg.videoP100 = addNullable(agg.videoP100, numOrNull(metrics.video_p100_watched_actions ?? metrics.videoP100 ?? metrics.video_views_p100));
      agg.thruplay = addNullable(agg.thruplay, numOrNull(metrics.video_thruplay_watched_actions ?? metrics.thruplay ?? metrics.video_watched_6s));
    }

    // GR-M03 (QA P1-2): Map leads strictly by linked ad_id / creative_id — NEVER stamp workspace-wide lead totals.
    const leadsByRefKey = new Map<string, Map<string, string>>();
    for (const l of leadsRes.rows) {
      const refKey = String(l.ad_or_creative_id ?? '').trim();
      if (!refKey) continue;
      let bucket = leadsByRefKey.get(refKey);
      if (!bucket) {
        bucket = new Map<string, string>();
        leadsByRefKey.set(refKey, bucket);
      }
      bucket.set(String(l.lead_id), String(l.status).toLowerCase());
    }

    const resolveScopedLeads = (keys: readonly string[]) => {
      const referralsCount = keys.reduce((sum, key) => sum + (referralsByAdOrCreative.get(key) ?? 0), 0);
      const scopedLeadStatuses = new Map<string, string>();
      for (const key of keys) {
        const bucket = leadsByRefKey.get(key);
        if (!bucket) continue;
        for (const [leadId, status] of bucket.entries()) scopedLeadStatuses.set(leadId, status);
      }
      let qualifiedLeadsCount = 0;
      let wonLeadsCount = 0;
      for (const s of scopedLeadStatuses.values()) {
        if (s === 'qualified' || s === 'engaged' || s === 'proposal' || s === 'won') qualifiedLeadsCount += 1;
        if (s === 'won') wonLeadsCount += 1;
      }
      return { referralsCount, qualifiedLeadsCount, wonLeadsCount };
    };

    const allowLazyFetch = process.env.NORTH_START_ALLOW_LIVE_MEDIA_LAZY_FETCH === 'true';
    const resolveMedia = (keys: readonly string[]) => {
      for (const key of keys) {
        const media = mediaByRef.get(key);
        if (media) {
          const canStream =
            media.hasCachedBytes ||
            (allowLazyFetch && media.storageMode === 'reference_only' && media.sourceUrl !== null && /^https?:\/\//i.test(media.sourceUrl));
          return {
            assetAvailability: (media.hasCachedBytes ? 'AVAILABLE' : 'REFERENCE_ONLY') as 'AVAILABLE' | 'REFERENCE_ONLY',
            assetUnavailableReason: canStream ? null : 'Tài sản media chưa có bản đệm và chế độ tải trực tiếp đang tắt (O-MEDIA HOLD).',
            streamUrl: canStream ? `/v1/media/${encodeURIComponent(media.assetId)}/stream` : null,
          };
        }
      }
      return {
        assetAvailability: 'UNAVAILABLE' as const,
        assetUnavailableReason: 'Tài sản media chưa được cấp phép tải nhị phân (metadata-only grant).',
        streamUrl: null,
      };
    };

    const representedAdKeys = new Set<string>();
    const items: CreativeIntelligenceItem[] = creatives.map((r) => {
      const f = (r.resolved_fields ?? {}) as Record<string, unknown>;
      const creativeId = String(r.native_key);
      const explicitLinked = Array.isArray(f.linkedAdIds)
        ? f.linkedAdIds.filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
        : [];
      const linkedAdIds = [...new Set([...(adsByCreative.get(creativeId) ?? []), ...explicitLinked])];
      const matchedAds = [...adAggByKey.values()].filter((a) =>
        a.provider === String(r.provider) && (
          a.creativeId === creativeId
          || linkedAdIds.includes(a.entityId)
          || linkedAdIds.includes(a.nativeResourceId)
        ));

      let aggSpend: number | null = null;
      let aggImp: number | null = null;
      let aggClk: number | null = null;
      let aggV25: number | null = null;
      let aggV100: number | null = null;
      let aggThru: number | null = null;
      let aggCurrency: string | null = null;
      for (const ad of matchedAds) {
        representedAdKeys.add(ad.key);
        if (!aggCurrency && ad.currency) aggCurrency = ad.currency;
        if (!aggCurrency || ad.currency === aggCurrency) {
          aggSpend = addNullable(aggSpend, ad.spend);
        }
        aggImp = addNullable(aggImp, ad.impressions);
        aggClk = addNullable(aggClk, ad.clicks);
        aggV25 = addNullable(aggV25, ad.videoP25);
        aggV100 = addNullable(aggV100, ad.videoP100);
        aggThru = addNullable(aggThru, ad.thruplay);
      }

      const matchedLegacyObs = matchedAds.length === 0
        ? adsRes.rows.find((o) => {
            const dims = (o.dimensions ?? {}) as Record<string, unknown>;
            return dims.creativeId === creativeId || linkedAdIds.includes(String(o.native_resource_id));
          })
        : undefined;
      const fallbackMetrics = (matchedLegacyObs?.metrics ?? f) as Record<string, unknown>;

      const scopedKeys = [creativeId, ...linkedAdIds];
      const { referralsCount, qualifiedLeadsCount, wonLeadsCount } = resolveScopedLeads(scopedKeys);
      const media = resolveMedia(scopedKeys);
      const currency = aggCurrency
        ?? (typeof matchedLegacyObs?.currency === 'string' ? matchedLegacyObs.currency : null)
        ?? (typeof f.currency === 'string' ? f.currency : null);

      return Object.freeze({
        creativeId,
        provider: String(r.provider),
        accountOrResource: String(r.account_or_resource),
        title: typeof f.title === 'string' ? f.title : (typeof f.name === 'string' ? f.name : (matchedAds[0]?.title ?? null)),
        linkedAdIds: Object.freeze(linkedAdIds),
        assetAvailability: media.assetAvailability,
        assetUnavailableReason: media.assetUnavailableReason,
        streamUrl: media.streamUrl,
        spend: aggSpend ?? numOrNull(fallbackMetrics.spend),
        currency,
        impressions: aggImp ?? numOrNull(fallbackMetrics.impressions),
        clicks: aggClk ?? numOrNull(fallbackMetrics.clicks),
        videoP25: aggV25 ?? numOrNull(fallbackMetrics.video_p25_watched_actions ?? fallbackMetrics.videoP25),
        videoP100: aggV100 ?? numOrNull(fallbackMetrics.video_p100_watched_actions ?? fallbackMetrics.videoP100),
        thruplay: aggThru ?? numOrNull(fallbackMetrics.video_thruplay_watched_actions ?? fallbackMetrics.thruplay),
        referralsCount,
        qualifiedLeadsCount,
        wonLeadsCount,
      });
    });

    // Include synced ad-level reporting entities not yet represented by an `ads_creative` record
    for (const ad of adAggByKey.values()) {
      if (representedAdKeys.has(ad.key)) continue;
      const creativeId = ad.creativeId ?? ad.entityId;
      const scopedKeys = [...new Set([creativeId, ad.entityId, ad.nativeResourceId])];
      const { referralsCount, qualifiedLeadsCount, wonLeadsCount } = resolveScopedLeads(scopedKeys);
      const media = resolveMedia(scopedKeys);
      items.push(Object.freeze({
        creativeId,
        provider: ad.provider,
        accountOrResource: ad.advertiserScope,
        title: ad.title,
        linkedAdIds: Object.freeze([ad.entityId]),
        assetAvailability: media.assetAvailability,
        assetUnavailableReason: media.assetUnavailableReason,
        streamUrl: media.streamUrl,
        spend: ad.spend,
        currency: ad.currency,
        impressions: ad.impressions,
        clicks: ad.clicks,
        videoP25: ad.videoP25,
        videoP100: ad.videoP100,
        thruplay: ad.thruplay,
        referralsCount,
        qualifiedLeadsCount,
        wonLeadsCount,
      }));
    }

    items.sort((a, b) =>
      (b.spend ?? -1) - (a.spend ?? -1)
      || (b.impressions ?? -1) - (a.impressions ?? -1)
      || a.creativeId.localeCompare(b.creativeId));

    return Object.freeze({
      items: Object.freeze(items.slice(0, 300)),
      unlinkedReferralsCount,
      causalAttributionClaimed: false,
      disclosure: 'Chỉ số Creative & Lead được đối chiếu theo phạm vi quan sát, KHÔNG tuyên bố quan hệ nhân quả (ADR-008 / I-08).',
    });
  }
}
