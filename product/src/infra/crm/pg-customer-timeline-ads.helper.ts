import { sanitizePancakeHtmlContent } from '../../ports/pancake-content-sanitizer';
import type {
  CustomerAdTouchpointView,
  CustomerTimelineEventView,
} from '../../ports/wave-b-product-read';
import type { SqlExecutor } from '../postgres/postgres.service';

export interface CustomerConversationMeta {
  readonly conversationId: string;
  readonly pageName: string | null;
  readonly pagePlatform: string | null;
}

interface RawReceiptEventRow {
  readonly receipt_id: string;
  readonly message_id: string | null;
  readonly conversation_id: string;
  readonly effective_time: Date | string;
  readonly has_occurred_at: boolean;
  readonly speaker: string | null;
  readonly utterance: string | null;
  readonly raw_original: Record<string, unknown> | null;
}

interface AdsEntityLookupRow {
  readonly ad_id: string;
  readonly provider: string;
  readonly ad_name: string | null;
  readonly adgroup_name: string | null;
  readonly campaign_id: string | null;
  readonly campaign_name: string | null;
}

const isObj = (v: unknown): v is Record<string, unknown> =>
  Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const optStr = (v: unknown, maxLen = 512): string | null =>
  typeof v === 'string' && v.trim() ? v.trim().slice(0, maxLen) : null;

export function parseSafeIsoTimestamp(raw: unknown): string | null {
  if (raw instanceof Date) return Number.isFinite(raw.getTime()) ? raw.toISOString() : null;
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.includes('[REDACTED') || !/^\d{4}-\d{2}-\d{2}/.test(trimmed)) return null;
  const ms = Date.parse(trimmed);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

function normalizePlatform(raw: string | null, pagePlatform: string | null): string {
  const value = (raw ?? pagePlatform ?? '').trim().toLowerCase();
  if (value.includes('tiktok') || value === 'tt_ads') return 'tiktok-ads';
  if (value.includes('facebook') || value.includes('meta') || value === 'fb') return 'meta-ads';
  if (value.includes('instagram') || value === 'ig') return 'meta-ads';
  return value || 'unknown';
}

function extractRawAttachments(orig: Record<string, unknown> | null): readonly Record<string, unknown>[] {
  if (!orig) return [];
  const pep = isObj(orig.protectedEvidencePayload) ? orig.protectedEvidencePayload : null;
  if (pep && Array.isArray(pep.attachments) && pep.attachments.length > 0) {
    return pep.attachments.filter(isObj);
  }
  if (Array.isArray(orig.attachments)) {
    return orig.attachments.filter(isObj);
  }
  return [];
}

function isUnsupportedSystemNoise(atts: readonly Record<string, unknown>[], utterance: string): boolean {
  if (atts.length === 0) return false;
  const allUnsupported = atts.every((a) => {
    const t = String(a.type ?? a.kind ?? '').toLowerCase();
    const ct = String(a.content_type ?? a.contentType ?? '').toLowerCase();
    const msg = String(a.message ?? '');
    return (t === 'system_message' || t === 'system') && (ct === 'tiktok_unsupported_message' || /unsupported message type/i.test(msg));
  });
  if (!allUnsupported) return false;
  return !utterance || /^\[(?:Hệ thống|System):\s*Unsupported message type/i.test(utterance);
}

interface DraftTouchpoint {
  adId: string | null;
  postId: string | null;
  fallbackDesc: string | null;
  platform: string;
  conversationId: string | null;
  pageName: string | null;
  occurredAt: string | null;
  embedUrl: string | null;
  source: CustomerAdTouchpointView['source'];
  priority: number;
}

function dedupeTouchpoints(drafts: readonly DraftTouchpoint[]): DraftTouchpoint[] {
  const sorted = [...drafts].sort((a, b) => {
    const ta = a.occurredAt ? Date.parse(a.occurredAt) : 0;
    const tb = b.occurredAt ? Date.parse(b.occurredAt) : 0;
    if (tb !== ta) return tb - ta;
    return b.priority - a.priority;
  });
  const kept: DraftTouchpoint[] = [];
  for (const item of sorted) {
    const key = item.adId ?? item.postId;
    if (!key) continue;
    const itemMs = item.occurredAt ? Date.parse(item.occurredAt) : null;
    const existing = kept.find((k) => {
      if ((k.adId ?? k.postId) !== key) return false;
      const kMs = k.occurredAt ? Date.parse(k.occurredAt) : null;
      if (itemMs === null || kMs === null) return true;
      return Math.abs(kMs - itemMs) <= 10_000;
    });
    if (!existing) {
      kept.push({ ...item });
    } else {
      if (!existing.fallbackDesc && item.fallbackDesc) existing.fallbackDesc = item.fallbackDesc;
      if (!existing.embedUrl && item.embedUrl) existing.embedUrl = item.embedUrl;
      if (!existing.occurredAt && item.occurredAt) existing.occurredAt = item.occurredAt;
      if (!existing.conversationId && item.conversationId) existing.conversationId = item.conversationId;
      if (!existing.pageName && item.pageName) existing.pageName = item.pageName;
      if (item.priority > existing.priority) existing.source = item.source;
    }
  }
  return kept;
}

export async function loadCustomerAdsAndInteractionTimeline(
  db: SqlExecutor,
  workspaceId: string,
  conversations: readonly CustomerConversationMeta[],
  customFields: Record<string, unknown>,
): Promise<{
  readonly adTouchpoints: readonly CustomerAdTouchpointView[];
  readonly interactionEvents: readonly CustomerTimelineEventView[];
}> {
  const convMap = new Map(conversations.map((c) => [c.conversationId, c]));
  const conversationIds = [...convMap.keys()];
  const draftTouchpoints: DraftTouchpoint[] = [];
  const rawEvents: Array<{
    readonly eventId: string;
    readonly kind: CustomerTimelineEventView['kind'];
    readonly occurredAt: string;
    readonly timeSource: CustomerTimelineEventView['timeSource'];
    readonly conversationId: string;
    readonly pageName: string | null;
    readonly pagePlatform: string | null;
    readonly actorLabel: string | null;
    readonly summary: string;
    readonly adId: string | null;
    readonly fallbackAdName: string | null;
  }> = [];

  if (conversationIds.length > 0) {
    const effectiveTimeSql = `COALESCE(CASE WHEN r.observation->>'occurredAt' ~ '^\\d{4}-\\d{2}-\\d{2}T' THEN (r.observation->>'occurredAt')::timestamptz END, r.created_at)`;
    const [adRowsRes, recentRowsRes] = await Promise.all([
      db.query<RawReceiptEventRow>(
        `SELECT r.receipt_id, r.message_id, r.conversation_id,
                ${effectiveTimeSql} AS effective_time,
                (r.observation->>'occurredAt' ~ '^\\d{4}-\\d{2}-\\d{2}T') AS has_occurred_at,
                e.raw_payload->>'speaker' AS speaker,
                e.raw_payload->>'utterance' AS utterance,
                e.raw_payload->'original' AS raw_original
           FROM source_receipt r
           JOIN commercial_envelope e ON e.id = r.envelope_id AND e.workspace_id = r.workspace_id
          WHERE r.workspace_id = $1
            AND r.conversation_id = ANY($2::text[])
            AND (
              e.raw_payload->'original'->'protectedEvidencePayload'->'attachments' @> '[{"type":"ad_click"}]'::jsonb
              OR e.raw_payload->'original'->'protectedEvidencePayload'->'attachments' @> '[{"type":"come_from_tiktok_ads"}]'::jsonb
              OR e.raw_payload->'original'->'referral'->>'adId' IS NOT NULL
              OR e.raw_payload->'original'->'referral'->>'postId' IS NOT NULL
            )
          ORDER BY ${effectiveTimeSql} DESC
          LIMIT 200`,
        [workspaceId, conversationIds],
      ),
      db.query<RawReceiptEventRow>(
        `SELECT r.receipt_id, r.message_id, r.conversation_id,
                ${effectiveTimeSql} AS effective_time,
                (r.observation->>'occurredAt' ~ '^\\d{4}-\\d{2}-\\d{2}T') AS has_occurred_at,
                e.raw_payload->>'speaker' AS speaker,
                e.raw_payload->>'utterance' AS utterance,
                e.raw_payload->'original' AS raw_original
           FROM source_receipt r
           JOIN commercial_envelope e ON e.id = r.envelope_id AND e.workspace_id = r.workspace_id
          WHERE r.workspace_id = $1
            AND r.conversation_id = ANY($2::text[])
          ORDER BY ${effectiveTimeSql} DESC, r.created_at DESC
          LIMIT 60`,
        [workspaceId, conversationIds],
      ),
    ]);

    for (const row of adRowsRes.rows) {
      const orig = isObj(row.raw_original) ? row.raw_original : null;
      const meta = convMap.get(row.conversation_id);
      const occurredAt = parseSafeIsoTimestamp(row.effective_time);
      const atts = extractRawAttachments(orig);
      let foundAttAd = false;
      for (const att of atts) {
        const t = String(att.type ?? att.kind ?? '').toLowerCase();
        const adId = optStr(att.ad_id ?? att.adId, 128);
        if (t !== 'ad_click' && t !== 'come_from_tiktok_ads' && t !== 'ad_referral' && !adId) continue;
        foundAttAd = true;
        const firstPost = Array.isArray(att.post_attachments) && isObj(att.post_attachments[0]) ? att.post_attachments[0] : null;
        draftTouchpoints.push({
          adId,
          postId: optStr(att.post_id ?? att.postId, 128),
          fallbackDesc: optStr(att.description ?? firstPost?.description ?? att.title, 240),
          platform: normalizePlatform(optStr(att.click_from ?? att.clickFrom, 64), meta?.pagePlatform ?? null),
          conversationId: row.conversation_id,
          pageName: meta?.pageName ?? null,
          occurredAt,
          embedUrl: optStr(att.embed_url ?? att.embedUrl, 512),
          source: 'chat_ad_click',
          priority: t === 'ad_click' ? 3 : 2,
        });
      }
      const ref = orig && isObj(orig.referral) ? orig.referral : null;
      const refAdId = optStr(ref?.adId ?? ref?.ad_id, 128);
      const refPostId = optStr(ref?.postId ?? ref?.post_id, 128);
      if (!foundAttAd && (refAdId || refPostId)) {
        draftTouchpoints.push({
          adId: refAdId,
          postId: refPostId,
          fallbackDesc: null,
          platform: normalizePlatform(optStr(ref?.source, 64), meta?.pagePlatform ?? null),
          conversationId: row.conversation_id,
          pageName: meta?.pageName ?? null,
          occurredAt: null,
          embedUrl: null,
          source: 'conversation_referral',
          priority: 1,
        });
      }
    }

    const seenMessageIds = new Set<string>();
    for (const row of recentRowsRes.rows) {
      if (row.message_id && seenMessageIds.has(row.message_id)) continue;
      if (row.message_id) seenMessageIds.add(row.message_id);
      const orig = isObj(row.raw_original) ? row.raw_original : null;
      if (orig?.zeroMessageConversation === true) continue;
      const meta = convMap.get(row.conversation_id);
      const occurredAt = parseSafeIsoTimestamp(row.effective_time) ?? new Date().toISOString();
      const timeSource: CustomerTimelineEventView['timeSource'] = row.has_occurred_at ? 'source_message_time' : 'ingested_at';
      const atts = extractRawAttachments(orig);
      const text = sanitizePancakeHtmlContent(row.utterance ?? '').text;

      if (isUnsupportedSystemNoise(atts, text)) continue;
      const isAdReferralDummy = atts.some((a) => String(a.type ?? a.kind ?? '').toLowerCase() === 'come_from_tiktok_ads')
        && (!text || /^tiktok\s+ads$/i.test(text));
      if (isAdReferralDummy) continue;

      const adClickAtt = atts.find((a) => String(a.type ?? a.kind ?? '').toLowerCase() === 'ad_click');
      if (adClickAtt) continue; // Ad clicks are emitted from the full deduplicated adTouchpoints list so older ad touches stay visible

      const isOutbound = /agent|sales|page|staff|admin/i.test(String(row.speaker ?? ''))
        || Boolean(optStr(orig?.adminId) || optStr(orig?.adminName));
      const actorLabel = isOutbound
        ? (optStr(orig?.adminName, 80) ?? optStr(orig?.senderName, 80) ?? 'Nhân viên')
        : 'Khách hàng';
      const hasNonReactionAtt = atts.some((a) => {
        const k = String(a.type ?? a.kind ?? '').toLowerCase();
        return k !== 'reaction' && k !== 'replied_message';
      });
      const summary = text && text !== '[Đính kèm]'
        ? text.slice(0, 160)
        : hasNonReactionAtt
          ? 'Đã gửi tệp đính kèm trong hội thoại'
          : 'Tương tác hội thoại';

      rawEvents.push({
        eventId: `msg-${row.message_id ?? row.receipt_id}`,
        kind: isOutbound ? 'message_out' : 'message_in',
        occurredAt,
        timeSource,
        conversationId: row.conversation_id,
        pageName: meta?.pageName ?? null,
        pagePlatform: meta?.pagePlatform ?? null,
        actorLabel,
        summary,
        adId: null,
        fallbackAdName: null,
      });
    }
  }

  const profileAdClicks = Array.isArray(customFields.adClicks) ? customFields.adClicks.filter(isObj) : [];
  for (const click of profileAdClicks) {
    const adId = optStr(click.ad_id ?? click.adId, 128);
    const postId = optStr(click.post_id ?? click.postId, 128);
    if (!adId && !postId) continue;
    draftTouchpoints.push({
      adId,
      postId,
      fallbackDesc: null,
      platform: normalizePlatform(optStr(click.type ?? click.source, 64), conversations[0]?.pagePlatform ?? null),
      conversationId: conversations[0]?.conversationId ?? null,
      pageName: conversations[0]?.pageName ?? null,
      occurredAt: parseSafeIsoTimestamp(click.inserted_at ?? click.insertedAt),
      embedUrl: null,
      source: 'customer_profile',
      priority: 0,
    });
  }

  const deduped = dedupeTouchpoints(draftTouchpoints);
  const adIds = [...new Set(deduped.map((t) => t.adId).filter((v): v is string => Boolean(v)))];
  const adsMetaById = new Map<string, AdsEntityLookupRow>();

  if (adIds.length > 0) {
    const metaRes = await db.query<AdsEntityLookupRow>(
      `SELECT m.entity_id AS ad_id,
              m.provider,
              m.entity_name AS ad_name,
              ag.entity_name AS adgroup_name,
              COALESCE(cp.entity_id, ag.parent_entity_id, ag.campaign_id, m.campaign_id) AS campaign_id,
              cp.entity_name AS campaign_name
         FROM ads_entity_metadata m
         LEFT JOIN ads_entity_metadata ag
           ON ag.workspace_id = m.workspace_id AND ag.provider = m.provider AND ag.entity_id = m.parent_entity_id
         LEFT JOIN ads_entity_metadata cp
           ON cp.workspace_id = m.workspace_id AND cp.provider = m.provider AND cp.entity_level = 'campaign'
          AND cp.entity_id = COALESCE(ag.parent_entity_id, ag.campaign_id, m.campaign_id)
        WHERE m.workspace_id = $1
          AND m.entity_id = ANY($2::text[])`,
      [workspaceId, adIds],
    );
    for (const row of metaRes.rows) {
      if (!adsMetaById.has(row.ad_id)) adsMetaById.set(row.ad_id, row);
    }
  }

  const adTouchpoints: CustomerAdTouchpointView[] = deduped.map((t, idx) => {
    const meta = t.adId ? adsMetaById.get(t.adId) : undefined;
    return Object.freeze({
      touchpointId: `ad-${t.adId ?? t.postId ?? idx}-${t.occurredAt ?? idx}`,
      adId: t.adId,
      postId: t.postId,
      adName: meta?.ad_name ?? t.fallbackDesc ?? null,
      adGroupName: meta?.adgroup_name ?? null,
      campaignId: meta?.campaign_id ?? null,
      campaignName: meta?.campaign_name ?? null,
      platform: meta?.provider ?? t.platform,
      conversationId: t.conversationId,
      pageName: t.pageName,
      occurredAt: t.occurredAt,
      embedUrl: t.embedUrl,
      source: t.source,
    });
  });

  const adEvents: CustomerTimelineEventView[] = adTouchpoints
    .filter((tp) => Boolean(tp.occurredAt))
    .map((tp) => Object.freeze({
      eventId: tp.touchpointId,
      kind: 'ad_click' as const,
      occurredAt: tp.occurredAt!,
      timeSource: 'source_message_time' as const,
      conversationId: tp.conversationId ?? '',
      pageName: tp.pageName,
      pagePlatform: tp.platform,
      actorLabel: 'Quảng cáo',
      summary: tp.adName
        ? `Truy cập từ quảng cáo: ${tp.adName}`
        : tp.adId
          ? `Truy cập từ quảng cáo #${tp.adId}`
          : 'Truy cập từ bài viết / quảng cáo',
      adId: tp.adId,
      adName: tp.adName,
      campaignName: tp.campaignName,
    }));

  const interactionEvents: CustomerTimelineEventView[] = [
    ...adEvents,
    ...rawEvents.map((e) => Object.freeze({
      eventId: e.eventId,
      kind: e.kind,
      occurredAt: e.occurredAt,
      timeSource: e.timeSource,
      conversationId: e.conversationId,
      pageName: e.pageName,
      pagePlatform: e.pagePlatform,
      actorLabel: e.actorLabel,
      summary: e.summary,
      adId: e.adId,
      adName: e.fallbackAdName,
      campaignName: null,
    })),
  ]
    .sort((a, b) => Date.parse(b.occurredAt) - Date.parse(a.occurredAt))
    .slice(0, 60);

  return {
    adTouchpoints: Object.freeze(adTouchpoints),
    interactionEvents: Object.freeze(interactionEvents),
  };
}
