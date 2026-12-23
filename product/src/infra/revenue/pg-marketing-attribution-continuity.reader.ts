import type { PostgresService } from '../postgres/postgres.service';
import {
  computeMarketingAttributionContinuity,
  type AttributionContinuityBucket,
  type AttributionContinuityBucketInput,
} from '../../domain/revenue/marketing-attribution-continuity';

export interface MarketingAttributionContinuityReport {
  readonly workspaceId: string;
  readonly window: '7d' | '30d' | 'all';
  readonly generatedAt: string;
  readonly summary: {
    readonly totalConversations: number;
    readonly conversationsWithAdReferral: number;
    readonly distinctReferredAdIds: number;
    readonly matchedAdsInObservations: number;
    readonly unmatchedReferredAdIds: number;
    readonly hasPartialAdsData: boolean;
  };
  readonly deduplicatedPortfolio: {
    readonly distinctCorroboratedOrders: number;
    readonly distinctUncorroboratedOrders: number;
    readonly multiTouchOrderCount: number;
    readonly verifiedRevenueByCurrency: Readonly<Record<string, number>>;
    readonly isAdditiveAcrossBuckets: boolean;
  };
  readonly buckets: readonly AttributionContinuityBucket[];
  readonly disclosures: readonly string[];
}

interface AdSpendRow {
  readonly ad_id: string;
  readonly provider: string;
  readonly advertiser_scope: string;
  readonly currency: string;
  readonly spend_minor: string;
}

interface RefConvRow {
  readonly ad_id: string;
  readonly conv_count: string;
  readonly customer_count: string;
  readonly lead_count: string;
  readonly qualified_lead_count: string;
  readonly won_deal_count: string;
  readonly corroborated_orders: string;
  readonly uncorroborated_orders: string;
  readonly verified_revenue_minor: string;
  readonly payment_currencies: readonly string[] | null;
  readonly open_service_cases: string;
}

/**
 * Durable PostgreSQL reader joining:
 *   ads_reporting_observation (ad grain, compound `advertisers/<id>/ads/<adId>` normalized to bare `<adId>`)
 *   <-> conversation_head_projection (`UNNEST(ad_ids)`)
 *   <-> crm_customer (page-scoped deterministic identity)
 *   <-> lead (via crm_lead_extension + crm_customer_lead_link, non-superseded)
 *   <-> crm_deal / crm_order / crm_payment_evidence (corroborated only)
 *   <-> crm_service_case (service quality by acquisition source)
 *
 * Strictly preserves I-01, I-02, I-06, I-08, I-12 (never fabricates Leads or revenue,
 * never double-counts across ad/adgroup/campaign grains, never mixes currencies).
 */
export class PgMarketingAttributionContinuityReader {
  constructor(private readonly db: PostgresService) {}

  async query(
    workspaceId: string,
    window: '7d' | '30d' | 'all' = 'all',
  ): Promise<MarketingAttributionContinuityReport> {
    const daysFilter = window === '7d' ? 7 : window === '30d' ? 30 : null;
    const [totalsRes, partialAdsRes, adSpendRes, refChainRes, dedupPortfolioRes] = await Promise.all([
      this.db.query<{ total_convs: string; with_ad_ref: string; distinct_ref_ads: string }>(
        `SELECT
           count(*)::text AS total_convs,
           count(*) FILTER (WHERE ad_ids IS NOT NULL AND array_length(ad_ids, 1) > 0)::text AS with_ad_ref,
           (SELECT count(DISTINCT aid)::text
              FROM conversation_head_projection ch2, unnest(ch2.ad_ids) aid
             WHERE ch2.workspace_id = $1
               AND ($2::int IS NULL OR ch2.last_activity_at >= now() - ($2::int || ' days')::interval)
           ) AS distinct_ref_ads
         FROM conversation_head_projection
        WHERE workspace_id = $1
          AND ($2::int IS NULL OR last_activity_at >= now() - ($2::int || ' days')::interval)`,
        [workspaceId, daysFilter],
      ),
      this.db.query<{ partial_count: string }>(
        `SELECT count(*)::text AS partial_count
           FROM (
             SELECT DISTINCT ON (connection_id) state, error_code
               FROM integration_sync_job
              WHERE workspace_id = $1 AND provider IN ('meta-ads', 'tiktok-ads', 'google-ads')
              ORDER BY connection_id, requested_at DESC
           ) latest
          WHERE state IN ('PARTIAL', 'RETRY_SCHEDULED', 'FAILED')`,
        [workspaceId],
      ),
      // Ad-level ONLY (prevents campaign + adgroup + ad spend double-counting!), latest revision per (ad, period)
      this.db.query<AdSpendRow>(
        `WITH dedup AS (
           SELECT DISTINCT ON (provider, advertiser_scope, native_resource_id, period_start, period_end, currency)
             provider, advertiser_scope, currency,
             CASE
               WHEN position('/ads/' IN native_resource_id) > 0 THEN split_part(native_resource_id, '/ads/', 2)
               ELSE COALESCE(dimensions->>'adId', dimensions->>'ad_id', native_resource_id)
             END AS ad_id,
             COALESCE(NULLIF(metrics->>'spend', '')::numeric, 0) AS spend_val
           FROM ads_reporting_observation
           WHERE workspace_id = $1
             AND COALESCE(dimensions->>'entityLevel', dimensions->>'level') = 'ad'
             AND ($2::int IS NULL OR period_end >= (current_date - $2::int))
           ORDER BY provider, advertiser_scope, native_resource_id, period_start, period_end, currency, observed_at DESC
         )
         SELECT ad_id, provider, advertiser_scope, COALESCE(NULLIF(upper(currency), ''), 'UNKNOWN') AS currency,
                CASE
                  WHEN upper(COALESCE(currency, '')) IN ('VND', 'JPY', 'KRW', 'CLP', 'PYG', 'UGX', 'RWF', 'VUV')
                    THEN round(sum(spend_val))::text
                  ELSE round(sum(spend_val) * 100)::text
                END AS spend_minor
           FROM dedup
          WHERE ad_id IS NOT NULL AND ad_id <> ''
          GROUP BY ad_id, provider, advertiser_scope, currency`,
        [workspaceId, daysFilter],
      ),
      this.db.query<RefConvRow>(
        `WITH ref_convs AS (
           SELECT DISTINCT
             ch.page_id, ch.connection_id, ch.conversation_id, ch.pancake_page_customer_id,
             unnest(ch.ad_ids) AS ad_id
           FROM conversation_head_projection ch
           WHERE ch.workspace_id = $1
             AND ch.ad_ids IS NOT NULL AND array_length(ch.ad_ids, 1) > 0
             AND ($2::int IS NULL OR ch.last_activity_at >= now() - ($2::int || ' days')::interval)
         ),
         conv_cust AS (
           SELECT rc.ad_id, rc.page_id, rc.connection_id, rc.conversation_id, c.id AS customer_id
             FROM ref_convs rc
             LEFT JOIN crm_customer c
               ON c.workspace_id = $1
              AND c.custom_fields->>'pancakePageId' = rc.page_id
              AND c.custom_fields->>'pancakePageCustomerId' = rc.pancake_page_customer_id
         ),
         active_cll AS (
           SELECT customer_id, lead_id
             FROM (
               SELECT DISTINCT ON (customer_id, lead_id) customer_id, lead_id, action
                 FROM crm_customer_lead_link
                WHERE workspace_id = $1
                ORDER BY customer_id, lead_id, recorded_at DESC, id DESC
             ) latest_cll
            WHERE action = 'link'
         ),
         conv_lead AS (
           SELECT cc.ad_id, cc.conversation_id, cc.customer_id, l.id AS lead_id, l.status AS lead_status
             FROM conv_cust cc
             LEFT JOIN crm_lead_extension ext
               ON ext.workspace_id = $1 AND ext.conversation_id = cc.conversation_id
             LEFT JOIN active_cll cll
               ON cll.customer_id = cc.customer_id
             LEFT JOIN lead l
               ON l.workspace_id = $1 AND l.id = COALESCE(ext.lead_id, cll.lead_id)
         ),
         pay_by_order AS (
           SELECT order_id,
                  sum(CASE WHEN entry_kind = 'refund' THEN -amount_minor ELSE amount_minor END) AS verified_minor,
                  array_agg(DISTINCT upper(currency)) FILTER (WHERE currency IS NOT NULL AND currency <> '') AS currencies
             FROM crm_payment_evidence
            WHERE workspace_id = $1 AND verification_status = 'corroborated'
            GROUP BY order_id
         ),
         distinct_ad_orders AS (
           SELECT DISTINCT cl.ad_id, o.id AS order_id, COALESCE(pbo.verified_minor, 0) AS verified_minor,
                  COALESCE(pbo.currencies, CASE WHEN o.currency IS NOT NULL AND o.currency <> '' THEN ARRAY[upper(o.currency)] ELSE ARRAY[]::text[] END) AS currencies
             FROM conv_lead cl
             JOIN crm_order o ON o.workspace_id = $1 AND (o.lead_id = cl.lead_id OR o.customer_id = cl.customer_id)
             LEFT JOIN pay_by_order pbo ON pbo.order_id = o.id
         ),
         ad_order_currencies AS (
           SELECT dao.ad_id, array_agg(DISTINCT c.cur) FILTER (WHERE c.cur IS NOT NULL) AS payment_currencies
             FROM distinct_ad_orders dao
             CROSS JOIN LATERAL unnest(dao.currencies) AS c(cur)
            WHERE dao.verified_minor > 0
            GROUP BY dao.ad_id
         ),
         ad_order_agg AS (
           SELECT dao.ad_id,
                  count(*) FILTER (WHERE dao.verified_minor > 0)::text AS corroborated_orders,
                  count(*) FILTER (WHERE dao.verified_minor = 0)::text AS uncorroborated_orders,
                  COALESCE(sum(dao.verified_minor) FILTER (WHERE dao.verified_minor > 0), 0)::text AS verified_revenue_minor
             FROM distinct_ad_orders dao
            GROUP BY dao.ad_id
         )
         SELECT
           cl.ad_id,
           count(DISTINCT cl.conversation_id)::text AS conv_count,
           count(DISTINCT cl.customer_id)::text AS customer_count,
           count(DISTINCT cl.lead_id)::text AS lead_count,
           count(DISTINCT cl.lead_id) FILTER (WHERE cl.lead_status IN ('Accepted', 'Contacting', 'Follow-up', 'Won'))::text AS qualified_lead_count,
           count(DISTINCT d.id) FILTER (WHERE d.stage_key = 'won' OR lower(COALESCE(d.stage_key, '')) LIKE '%won%')::text AS won_deal_count,
           COALESCE(MAX(aoa.corroborated_orders), '0') AS corroborated_orders,
           COALESCE(MAX(aoa.uncorroborated_orders), '0') AS uncorroborated_orders,
           COALESCE(MAX(aoa.verified_revenue_minor), '0') AS verified_revenue_minor,
           (SELECT aoc.payment_currencies FROM ad_order_currencies aoc WHERE aoc.ad_id = cl.ad_id LIMIT 1) AS payment_currencies,
           count(DISTINCT sc.id) FILTER (WHERE sc.status NOT IN ('resolved', 'closed'))::text AS open_service_cases
         FROM conv_lead cl
         LEFT JOIN crm_deal d ON d.workspace_id = $1 AND d.lead_id = cl.lead_id
         LEFT JOIN ad_order_agg aoa ON aoa.ad_id = cl.ad_id
         LEFT JOIN crm_service_case sc ON sc.workspace_id = $1 AND sc.customer_id = cl.customer_id
         GROUP BY cl.ad_id`,
        [workspaceId, daysFilter],
      ),
      this.db.query<{
        currency: string;
        corroborated_orders: string;
        uncorroborated_orders: string;
        multi_touch_orders: string;
        verified_revenue_minor: string;
      }>(
        `WITH ref_convs AS (
           SELECT ch.connection_id, ch.page_id, ch.conversation_id, ch.pancake_page_customer_id, unnest(ch.ad_ids) AS ad_id
             FROM conversation_head_projection ch
            WHERE ch.workspace_id = $1
              AND ch.ad_ids IS NOT NULL AND array_length(ch.ad_ids, 1) > 0
              AND ($2::int IS NULL OR ch.last_activity_at >= now() - ($2::int || ' days')::interval)
         ),
         active_cll AS (
           SELECT customer_id, lead_id
             FROM (
               SELECT DISTINCT ON (customer_id, lead_id) customer_id, lead_id, action
                 FROM crm_customer_lead_link
                WHERE workspace_id = $1
                ORDER BY customer_id, lead_id, recorded_at DESC, id DESC
             ) latest_cll
            WHERE action = 'link'
         ),
         conv_lead AS (
           SELECT rc.ad_id, c.id AS customer_id, l.id AS lead_id
             FROM ref_convs rc
             LEFT JOIN crm_customer c
               ON c.workspace_id = $1
              AND c.custom_fields->>'pancakePageId' = rc.page_id
              AND c.custom_fields->>'pancakePageCustomerId' = rc.pancake_page_customer_id
             LEFT JOIN crm_lead_extension ext ON ext.workspace_id = $1 AND ext.conversation_id = rc.conversation_id
             LEFT JOIN active_cll cll ON cll.customer_id = c.id
             LEFT JOIN lead l ON l.workspace_id = $1 AND l.id = COALESCE(ext.lead_id, cll.lead_id)
         ),
         pay_by_order AS (
           SELECT order_id,
                  COALESCE(upper(MAX(currency)), 'UNKNOWN') AS currency,
                  sum(CASE WHEN entry_kind = 'refund' THEN -amount_minor ELSE amount_minor END) AS verified_minor
             FROM crm_payment_evidence
            WHERE workspace_id = $1 AND verification_status = 'corroborated'
            GROUP BY order_id
         ),
         order_touches AS (
           SELECT o.id AS order_id,
                  COALESCE(pbo.currency, upper(NULLIF(o.currency, '')), 'UNKNOWN') AS currency,
                  COALESCE(pbo.verified_minor, 0) AS verified_minor,
                  count(DISTINCT cl.ad_id) AS ad_touch_count
             FROM conv_lead cl
             JOIN crm_order o ON o.workspace_id = $1 AND (o.lead_id = cl.lead_id OR o.customer_id = cl.customer_id)
             LEFT JOIN pay_by_order pbo ON pbo.order_id = o.id
            GROUP BY o.id, pbo.currency, o.currency, pbo.verified_minor
         )
         SELECT currency,
                count(*) FILTER (WHERE verified_minor > 0)::text AS corroborated_orders,
                count(*) FILTER (WHERE verified_minor = 0)::text AS uncorroborated_orders,
                count(*) FILTER (WHERE verified_minor > 0 AND ad_touch_count > 1)::text AS multi_touch_orders,
                COALESCE(sum(verified_minor) FILTER (WHERE verified_minor > 0), 0)::text AS verified_revenue_minor
           FROM order_touches
          GROUP BY currency`,
        [workspaceId, daysFilter],
      ),
    ]);

    const hasPartialAdsData = Number(partialAdsRes.rows[0]?.partial_count ?? 0) > 0;
    const spendByAd = new Map<string, { readonly row: AdSpendRow; readonly multiCurrency: boolean }>();
    for (const r of adSpendRes.rows) {
      const prev = spendByAd.get(r.ad_id);
      if (!prev) {
        spendByAd.set(r.ad_id, { row: r, multiCurrency: false });
      } else if (prev.row.currency === r.currency) {
        spendByAd.set(r.ad_id, {
          row: { ...prev.row, spend_minor: String(Number(prev.row.spend_minor) + Number(r.spend_minor)) },
          multiCurrency: prev.multiCurrency,
        });
      } else {
        spendByAd.set(r.ad_id, { row: prev.row, multiCurrency: true });
      }
    }

    const inputs: AttributionContinuityBucketInput[] = [];
    let matchedAdsInObservations = 0;
    let hasCurrencyMismatch = false;

    for (const rc of refChainRes.rows) {
      const adEntry = spendByAd.get(rc.ad_id);
      const ad = adEntry?.row;
      if (ad) matchedAdsInObservations += 1;
      const payCurrencies = Array.isArray(rc.payment_currencies) ? rc.payment_currencies.filter(Boolean) : [];
      const adCurrency = ad?.currency?.toUpperCase() ?? null;
      const currencyMismatch = Boolean(
        adEntry?.multiCurrency ||
        (adCurrency && payCurrencies.length > 0 && (payCurrencies.length > 1 || payCurrencies[0] !== adCurrency)),
      );
      if (currencyMismatch) hasCurrencyMismatch = true;
      inputs.push({
        scopeKey: ad ? `${ad.provider}:${ad.advertiser_scope}:ad:${rc.ad_id}` : `referral:ad:${rc.ad_id}`,
        provider: ad?.provider ?? 'observed-referral',
        entityLevel: 'ad',
        entityName: rc.ad_id,
        currency: currencyMismatch ? 'UNKNOWN' : (ad?.currency ?? payCurrencies[0] ?? 'UNKNOWN'),
        spendMinor: ad ? Number(ad.spend_minor) : null,
        spendIncomplete: hasPartialAdsData || !ad || currencyMismatch,
        connectedConversations: Number(rc.conv_count),
        adReferredConversations: Number(rc.conv_count),
        linkedCustomers: Number(rc.customer_count),
        linkedLeads: Number(rc.lead_count),
        qualifiedLeads: Number(rc.qualified_lead_count),
        wonDeals: Number(rc.won_deal_count),
        corroboratedOrders: Number(rc.corroborated_orders),
        uncorroboratedOrders: Number(rc.uncorroborated_orders),
        verifiedRevenueMinor: currencyMismatch ? 0 : Number(rc.verified_revenue_minor),
        openServiceCases: Number(rc.open_service_cases),
      });
    }

    const totalConversations = Number(totalsRes.rows[0]?.total_convs ?? 0);
    const conversationsWithAdReferral = Number(totalsRes.rows[0]?.with_ad_ref ?? 0);
    const distinctReferredAdIds = Number(totalsRes.rows[0]?.distinct_ref_ads ?? 0);
    const unmatchedReferredAdIds = Math.max(0, distinctReferredAdIds - matchedAdsInObservations);

    const disclosures: string[] = [
      'Liên kết referral quảng cáo là tín hiệu quan sát (observed referral), không đồng nhất với quy bổ doanh thu nhân quả.',
      'Doanh thu xác minh chỉ tính từ giao dịch thanh toán đã đối soát chứng từ (corroborated); khi thiếu mẫu số hoặc chi phí chưa đầy đủ, chỉ số hiển thị UNKNOWN.',
    ];
    if (hasCurrencyMismatch) {
      disclosures.push('Cảnh báo lệch tiền tệ (CURRENCY_MISMATCH): tồn tại đơn thanh toán khác đơn vị tiền tệ với tài khoản quảng cáo — không chia chéo ROAS, hiển thị UNKNOWN.');
    }
    if (hasPartialAdsData) {
      disclosures.push('Cảnh báo độ phủ dữ liệu (PARTIAL_DATA): ít nhất một tài khoản quảng cáo đang đồng bộ một phần/gián đoạn — chỉ số đơn giá và ROAS được giữ UNKNOWN.');
    }

    let distinctCorroboratedOrders = 0;
    let distinctUncorroboratedOrders = 0;
    let multiTouchOrderCount = 0;
    const verifiedRevenueByCurrency: Record<string, number> = {};
    for (const row of dedupPortfolioRes.rows) {
      distinctCorroboratedOrders += Number(row.corroborated_orders ?? 0);
      distinctUncorroboratedOrders += Number(row.uncorroborated_orders ?? 0);
      multiTouchOrderCount += Number(row.multi_touch_orders ?? 0);
      const rev = Number(row.verified_revenue_minor ?? 0);
      if (rev > 0) verifiedRevenueByCurrency[row.currency] = (verifiedRevenueByCurrency[row.currency] ?? 0) + rev;
    }

    if (multiTouchOrderCount > 0) {
      disclosures.push(`Phát hiện ${multiTouchOrderCount} đơn hàng đa điểm chạm (multi-touch) liên kết với từ 2 quảng cáo trở lên: không cộng gộp doanh thu trực tiếp giữa các dòng quảng cáo; luôn đối chiếu tổng danh mục đã khử trùng lặp.`);
    }

    const buckets = computeMarketingAttributionContinuity(
      inputs.sort((a, b) => b.connectedConversations - a.connectedConversations).slice(0, 100),
    );

    return Object.freeze({
      workspaceId,
      window,
      generatedAt: new Date().toISOString(),
      summary: Object.freeze({
        totalConversations,
        conversationsWithAdReferral,
        distinctReferredAdIds,
        matchedAdsInObservations,
        unmatchedReferredAdIds,
        hasPartialAdsData,
      }),
      deduplicatedPortfolio: Object.freeze({
        distinctCorroboratedOrders,
        distinctUncorroboratedOrders,
        multiTouchOrderCount,
        verifiedRevenueByCurrency: Object.freeze(verifiedRevenueByCurrency),
        isAdditiveAcrossBuckets: multiTouchOrderCount === 0,
      }),
      buckets,
      disclosures: Object.freeze(disclosures),
    });
  }
}
