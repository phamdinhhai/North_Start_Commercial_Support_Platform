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

/**
 * W06-05 Creative & Acquisition Intelligence Reader.
 * Joins durable `adaptive_reconciled_record` (`ads_creative`, `ad`, `ad_referral`),
 * `ads_reporting_observation`, `media_asset_record`, and `lead` quality counts with explicit non-causal disclosure.
 */
export class PgAdsCreativeIntelligenceReader implements AdsCreativeIntelligenceReaderPort {
  constructor(private readonly db: PostgresService) {}

  async listCreatives(
    actor: AuthContext,
    filters: { readonly provider?: string; readonly accountOrResource?: string } = {},
  ): Promise<CreativeIntelligenceResponse> {
    const args: unknown[] = [actor.workspaceId];
    const where = ["workspace_id = $1", "object_type IN ('ads_creative', 'ad', 'ad_referral')"];
    if (filters.provider) {
      args.push(filters.provider);
      where.push(`provider = $${args.length}`);
    }
    if (filters.accountOrResource) {
      args.push(filters.accountOrResource);
      where.push(`account_or_resource = $${args.length}`);
    }

    const [recRes, mediaRes, adsRes, leadsRes] = await Promise.all([
      this.db.query<Record<string, unknown>>(
        `SELECT provider, account_or_resource, object_type, native_key, resolved_fields
           FROM adaptive_reconciled_record
          WHERE ${where.join(' AND ')}
          ORDER BY last_ingested_at DESC LIMIT 300`,
        args,
      ),
      this.db.query<Record<string, unknown>>(
        `SELECT asset_id, source_object_ref, state, storage_mode
           FROM media_asset_record
          WHERE workspace_id = $1 AND domain = 'ad_creative' AND state <> 'revoked'`,
        [actor.workspaceId],
      ),
      this.db.query<Record<string, unknown>>(
        `SELECT provider, advertiser_scope, native_resource_id, currency, dimensions, metrics
           FROM ads_reporting_observation
          WHERE workspace_id = $1
          ORDER BY period_start DESC LIMIT 300`,
        [actor.workspaceId],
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

    const mediaByRef = new Map<string, { assetId: string; state: string; storageMode: string }>();
    for (const m of mediaRes.rows) {
      mediaByRef.set(String(m.source_object_ref), {
        assetId: String(m.asset_id),
        state: String(m.state),
        storageMode: String(m.storage_mode),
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

    const items: CreativeIntelligenceItem[] = creatives.map((r) => {
      const f = (r.resolved_fields ?? {}) as Record<string, unknown>;
      const creativeId = String(r.native_key);
      const linkedAdIds = adsByCreative.get(creativeId) ?? [];
      const media = mediaByRef.get(creativeId);
      const matchedObs = adsRes.rows.find((o) => {
        const dims = (o.dimensions ?? {}) as Record<string, unknown>;
        return dims.creativeId === creativeId || linkedAdIds.includes(String(o.native_resource_id));
      });
      const metrics = (matchedObs?.metrics ?? f) as Record<string, unknown>;
      const scopedKeys = [creativeId, ...linkedAdIds];
      const scopedReferralsCount = scopedKeys.reduce((sum, key) => sum + (referralsByAdOrCreative.get(key) ?? 0), 0);
      const scopedLeadStatuses = new Map<string, string>();
      for (const key of scopedKeys) {
        const bucket = leadsByRefKey.get(key);
        if (!bucket) continue;
        for (const [leadId, status] of bucket.entries()) scopedLeadStatuses.set(leadId, status);
      }
      let scopedQualifiedLeadsCount = 0;
      let scopedWonLeadsCount = 0;
      for (const s of scopedLeadStatuses.values()) {
        if (s === 'qualified' || s === 'engaged' || s === 'proposal' || s === 'won') scopedQualifiedLeadsCount += 1;
        if (s === 'won') scopedWonLeadsCount += 1;
      }
      return Object.freeze({
        creativeId,
        provider: String(r.provider),
        accountOrResource: String(r.account_or_resource),
        title: typeof f.title === 'string' ? f.title : (typeof f.name === 'string' ? f.name : null),
        linkedAdIds: Object.freeze(linkedAdIds),
        assetAvailability: media ? (media.storageMode === 'reference_only' ? 'REFERENCE_ONLY' : 'AVAILABLE') : 'UNAVAILABLE',
        assetUnavailableReason: media ? null : 'Tài sản media chưa được cấp phép tải nhị phân (metadata-only grant).',
        streamUrl: media && media.storageMode !== 'reference_only' ? `/v1/media/${encodeURIComponent(media.assetId)}/stream` : null,
        spend: numOrNull(metrics.spend),
        currency: typeof matchedObs?.currency === 'string' ? matchedObs.currency : (typeof f.currency === 'string' ? f.currency : null),
        impressions: numOrNull(metrics.impressions),
        clicks: numOrNull(metrics.clicks),
        videoP25: numOrNull(metrics.video_p25_watched_actions ?? metrics.videoP25),
        videoP100: numOrNull(metrics.video_p100_watched_actions ?? metrics.videoP100),
        thruplay: numOrNull(metrics.video_thruplay_watched_actions ?? metrics.thruplay),
        referralsCount: scopedReferralsCount,
        qualifiedLeadsCount: scopedQualifiedLeadsCount,
        wonLeadsCount: scopedWonLeadsCount,
      });
    });

    return Object.freeze({
      items: Object.freeze(items),
      unlinkedReferralsCount,
      causalAttributionClaimed: false,
      disclosure: 'Chỉ số Creative & Lead được đối chiếu theo phạm vi quan sát, KHÔNG tuyên bố quan hệ nhân quả (ADR-008 / I-08).',
    });
  }
}
