import {
  computeCurrencyTotals,
  computeFunnelLeakage,
  mapAdsProviderToChannel,
  normalizeChannelName,
  parseAdSpendToMinor,
  resolveIntelligenceCompleteness,
  resolveRoasStatus,
} from '../../domain/revenue/revenue-calculator';
import { EXACT_ATTRIBUTION_MODEL_VERSION } from '../../domain/revenue/exact-attribution-contract';
import {
  ATTRIBUTION_MODEL_VERSION,
  DEFAULT_ATTRIBUTION_WINDOW_DAYS,
  VERIFIED_REVENUE_RULE,
  type AcquisitionToRevenueRow,
  type AttributionRecord,
  type CrmPaymentEvidence,
  type OrderWithPaymentsAndRevenue,
  type RevenueIntelligenceReport,
  type RevenueIntelligenceWindow,
  type StatusOccurrenceRow,
} from '../../domain/revenue/revenue.types';
import type { RevenueIntelligenceStoreQuery } from '../../ports/revenue-continuity';
import type { SqlExecutor } from '../postgres/postgres.service';
import { effectiveDataOriginSql } from '../postgres/pg-ads-reporting-entities.helper';
import { effectiveLeadNotSupersededSql } from '../source-continuity/effective-lead-projection';
import {
  assembleOrderWithRevenue,
  mapAttributionRecord,
  mapOrder,
  mapPaymentEvidence,
  type AttributionRecordRow,
  type CrmOrderRow,
  type CrmPaymentEvidenceRow,
} from './pg-revenue-continuity.mappers';

interface LeadChannelRow {
  readonly channel: string;
  readonly leads: number;
  readonly unassigned: number;
}

interface DealChannelRow {
  readonly channel: string;
  readonly deals: number;
  readonly won_deals: number;
  readonly leads_with_deal: number;
}

interface StatusOccurrenceDbRow {
  readonly stage_key: string;
  readonly distinct_leads: number;
  readonly total_transitions: number;
  readonly currently_in_stage: number;
}

interface AdsSpendDbRow {
  readonly provider: string;
  readonly currency: string;
  readonly completeness: 'complete' | 'partial' | 'unknown';
  readonly metrics: Record<string, unknown> | null;
  readonly effective_data_origin?: string;
}

interface WorkspaceProfilePipelinesRow {
  readonly pipelines: unknown;
}

export const FALLBACK_WON_STAGE_KEYS: readonly string[] = Object.freeze([
  'enrolled_won',
  'won',
  'won_claimed',
  'closed_won',
  'closed_won_claimed',
  'l8_completed_won',
]);

function collectStageClassifications(pipelines: unknown): Map<string, boolean> {
  const stageWonMap = new Map<string, boolean>();
  if (!Array.isArray(pipelines)) return stageWonMap;
  for (const pipeline of pipelines) {
    if (!pipeline || typeof pipeline !== 'object') continue;
    const stages = (pipeline as { readonly stages?: unknown }).stages;
    if (!Array.isArray(stages)) continue;
    for (const stage of stages) {
      if (!stage || typeof stage !== 'object') continue;
      const record = stage as {
        readonly key?: unknown;
        readonly canonicalStateHint?: unknown;
        readonly stageKind?: unknown;
      };
      const rawKey = typeof record.key === 'string' ? record.key.trim() : '';
      if (!rawKey) continue;
      const hint = typeof record.canonicalStateHint === 'string' ? record.canonicalStateHint.trim() : '';
      const kind = typeof record.stageKind === 'string' ? record.stageKind.trim().toLowerCase() : '';
      const isWon = hint === 'Won' || kind === 'won';
      stageWonMap.set(rawKey, (stageWonMap.get(rawKey) ?? false) || isWon);
    }
  }
  return stageWonMap;
}

/**
 * Resolves effective Won stage keys across current `crm_workspace_profile.pipelines` and
 * historical `crm_workspace_config_version.pipelines` snapshots (ordered newest-to-oldest).
 *
 * §16 Effective Historical Won Semantics:
 * - Current Won stages are always included.
 * - A historical Won stage key `k` is included ONLY when `k` is retired (NOT currently defined
 *   as a non-Won stage in `currentPipelines`) AND its newest historical definition was Won.
 * - Repurposing a formerly-Won stage key `X` to a non-Won stage (e.g. `Qualified`/`Contacting`)
 *   immediately excludes `X` so active deals in `X` are NEVER falsely classified as Won.
 */
export function resolveEffectiveWonStageKeys(
  currentPipelines: unknown,
  historicalSnapshots: readonly unknown[] = [],
): {
  readonly stageKeys: readonly string[];
  readonly usedFallback: boolean;
} {
  const currentDefined = collectStageClassifications(currentPipelines);
  const latestSeen = new Map<string, boolean>(currentDefined);
  const effectiveWonKeys = new Set<string>();
  const currentNonWonKeys = new Set<string>();

  for (const [key, isWon] of currentDefined.entries()) {
    if (isWon) effectiveWonKeys.add(key);
    else currentNonWonKeys.add(key);
  }

  for (const snapshot of historicalSnapshots) {
    const snapshotStages = collectStageClassifications(snapshot);
    for (const [key, isWon] of snapshotStages.entries()) {
      if (latestSeen.has(key)) continue;
      latestSeen.set(key, isWon);
      if (isWon && !currentNonWonKeys.has(key)) {
        effectiveWonKeys.add(key);
      }
    }
  }

  if (effectiveWonKeys.size === 0) {
    const safeFallback = FALLBACK_WON_STAGE_KEYS.filter((k) => !currentNonWonKeys.has(k));
    return Object.freeze({
      stageKeys: safeFallback.length === FALLBACK_WON_STAGE_KEYS.length
        ? FALLBACK_WON_STAGE_KEYS
        : Object.freeze(safeFallback),
      usedFallback: true,
    });
  }

  return Object.freeze({
    stageKeys: Object.freeze([...effectiveWonKeys]),
    usedFallback: false,
  });
}

/** Backward-compatible alias for `resolveEffectiveWonStageKeys`. */
export const resolveWorkspaceWonStageKeys = resolveEffectiveWonStageKeys;

function resolveWindowCutoff(window: RevenueIntelligenceWindow, now: Date): Date | null {
  if (window === 'all') return null;
  const days = window === '7d' ? 7 : 30;
  return new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
}

function addCurrencyAmount(target: Record<string, number>, currency: string, delta: number): void {
  if (delta === 0) return;
  target[currency] = (target[currency] ?? 0) + delta;
}

/**
 * Queries workspace-scoped Revenue Intelligence in PostgreSQL (ADR-008, I-08).
 * Strictly enforces:
 * - Only corroborated payments minus corroborated refunds count as verified revenue.
 * - Currencies are NEVER summed across different ISO currency codes.
 * - Unknown / incomplete spend or uncorroborated orders keep ROAS & completeness honest.
 */
export async function queryRevenueIntelligence(
  db: SqlExecutor,
  query: RevenueIntelligenceStoreQuery,
): Promise<RevenueIntelligenceReport> {
  const now = query.now ?? new Date();
  const cutoff = resolveWindowCutoff(query.window, now);
  const cutoffIso = cutoff ? cutoff.toISOString() : null;
  const cutoffDate = cutoff ? cutoff.toISOString().slice(0, 10) : null;

  // 1. Orders in window + payments + latest ADR-008 attribution record per order
  const orderRes = await db.query<CrmOrderRow>(
    `SELECT * FROM crm_order
      WHERE workspace_id = $1
        AND ($2::timestamptz IS NULL OR created_at >= $2::timestamptz)
      ORDER BY created_at DESC, id DESC`,
    [query.workspaceId, cutoffIso],
  );
  const orders = orderRes.rows.map(mapOrder);
  const orderIds = orders.map((o) => o.id);

  const paymentsByOrder = new Map<string, CrmPaymentEvidence[]>();
  const latestAttrByOrder = new Map<string, AttributionRecord>();

  if (orderIds.length > 0) {
    const payRes = await db.query<CrmPaymentEvidenceRow>(
      `SELECT * FROM crm_payment_evidence
        WHERE workspace_id = $1
          AND order_id = ANY($2::uuid[])
        ORDER BY created_at ASC, id ASC`,
      [query.workspaceId, orderIds],
    );
    for (const row of payRes.rows) {
      const mapped = mapPaymentEvidence(row);
      const list = paymentsByOrder.get(mapped.orderId) ?? [];
      list.push(mapped);
      paymentsByOrder.set(mapped.orderId, list);
    }

    const attrRes = await db.query<AttributionRecordRow>(
      `SELECT DISTINCT ON (order_id) *
         FROM attribution_record
        WHERE workspace_id = $1
          AND order_id = ANY($2::uuid[])
          AND model_version IN ($3, $4)
        ORDER BY order_id,
                 (model_version = $4) DESC,
                 (revision_seq IS NULL) ASC, revision_seq DESC NULLS LAST, computed_at DESC, id DESC`,
      [query.workspaceId, orderIds, ATTRIBUTION_MODEL_VERSION, EXACT_ATTRIBUTION_MODEL_VERSION],
    );
    for (const row of attrRes.rows) {
      const mapped = mapAttributionRecord(row);
      latestAttrByOrder.set(mapped.orderId, mapped);
    }
  }

  const enrichedOrders: OrderWithPaymentsAndRevenue[] = orders.map((order) =>
    assembleOrderWithRevenue(
      order,
      paymentsByOrder.get(order.id) ?? [],
      latestAttrByOrder.get(order.id) ?? null,
    ),
  );

  const currencyTotals = computeCurrencyTotals(enrichedOrders);

  // 2. Lead counts by unified source_channel (crm_lead_extension -> lead.conversation_source -> 'unknown', GR-B01)
  const leadChannelRes = await db.query<LeadChannelRow>(
    `SELECT COALESCE(NULLIF(btrim(ext.source_channel), ''), NULLIF(btrim(l.conversation_source), ''), 'unknown') AS channel,
            COUNT(*)::int AS leads,
            COUNT(*) FILTER (WHERE l.owner_user_id IS NULL OR btrim(l.owner_user_id) = '')::int AS unassigned
       FROM lead l
       LEFT JOIN crm_lead_extension ext
         ON ext.workspace_id = l.workspace_id
        AND ext.lead_id = l.id
      WHERE l.workspace_id = $1
        AND ${effectiveLeadNotSupersededSql('l')}
        AND ($2::timestamptz IS NULL OR l.created_at >= $2::timestamptz)
      GROUP BY COALESCE(NULLIF(btrim(ext.source_channel), ''), NULLIF(btrim(l.conversation_source), ''), 'unknown')`,
    [query.workspaceId, cutoffIso],
  );

  // 3. Deal counts by channel — exact stage-key matching across current profile AND historical config versions (W8-G2)
  const [profileRes, versionRes] = await Promise.all([
    db.query<WorkspaceProfilePipelinesRow>(
      `SELECT pipelines
         FROM crm_workspace_profile
        WHERE workspace_id = $1`,
      [query.workspaceId],
    ),
    db.query<WorkspaceProfilePipelinesRow>(
      `SELECT pipelines
         FROM crm_workspace_config_version
        WHERE workspace_id = $1
        ORDER BY version DESC`,
      [query.workspaceId],
    ),
  ]);
  const { stageKeys: wonStageKeys } = resolveEffectiveWonStageKeys(
    profileRes.rows[0]?.pipelines,
    versionRes.rows.map((row) => row.pipelines),
  );

  const dealChannelRes = await db.query<DealChannelRow>(
    `SELECT COALESCE(ext.source_channel, 'unknown') AS channel,
            COUNT(d.id)::int AS deals,
            COUNT(d.id) FILTER (
              WHERE d.stage_key = ANY($3::text[])
            )::int AS won_deals,
            COUNT(DISTINCT d.lead_id)::int AS leads_with_deal
       FROM crm_deal d
       LEFT JOIN crm_lead_extension ext
         ON ext.workspace_id = d.workspace_id
        AND ext.lead_id = d.lead_id
      WHERE d.workspace_id = $1
        AND ($2::timestamptz IS NULL OR d.created_at >= $2::timestamptz)
      GROUP BY COALESCE(ext.source_channel, 'unknown')`,
    [query.workspaceId, cutoffIso, [...wonStageKeys]],
  );

  // 4. Status occurrence from crm_deal_stage_history & crm_deal
  const statusRes = await db.query<StatusOccurrenceDbRow>(
    `WITH stage_hist AS (
       SELECT h.to_stage_key AS stage_key,
              COUNT(DISTINCT d.lead_id)::int AS distinct_leads,
              COUNT(*)::int AS total_transitions
         FROM crm_deal_stage_history h
         JOIN crm_deal d
           ON d.workspace_id = h.workspace_id
          AND d.id = h.deal_id
        WHERE h.workspace_id = $1
          AND ($2::timestamptz IS NULL OR h.recorded_at >= $2::timestamptz)
        GROUP BY h.to_stage_key
     ),
     current_stage AS (
       SELECT d.stage_key,
              COUNT(*)::int AS currently_in_stage,
              COUNT(DISTINCT d.lead_id)::int AS current_leads
         FROM crm_deal d
        WHERE d.workspace_id = $1
          AND ($2::timestamptz IS NULL OR d.created_at >= $2::timestamptz)
        GROUP BY d.stage_key
     )
     SELECT COALESCE(sh.stage_key, cs.stage_key) AS stage_key,
            GREATEST(COALESCE(sh.distinct_leads, 0), COALESCE(cs.current_leads, 0))::int AS distinct_leads,
            COALESCE(sh.total_transitions, 0)::int AS total_transitions,
            COALESCE(cs.currently_in_stage, 0)::int AS currently_in_stage
       FROM stage_hist sh
       FULL OUTER JOIN current_stage cs ON cs.stage_key = sh.stage_key
      ORDER BY stage_key ASC`,
    [query.workspaceId, cutoffIso],
  );

  // 5. Observed ad spend from ads_reporting_observation (campaign-level only, zero cross-level double-counting, latest revision)
  const originSql = effectiveDataOriginSql('o', 'sc');
  const adsSpendRes = await db.query<AdsSpendDbRow>(
    `SELECT provider, currency, completeness, metrics, effective_data_origin FROM (
       SELECT o.provider, o.currency, o.completeness, COALESCE(r.metrics, o.metrics) AS metrics, (${originSql}) AS effective_data_origin,
              ROW_NUMBER() OVER (PARTITION BY o.provider, o.advertiser_scope, o.native_resource_id, o.period_start, o.period_end, o.currency, o.account_timezone ORDER BY o.observed_at DESC, o.id DESC) AS rn
         FROM ads_reporting_observation o
         LEFT JOIN source_connection sc ON sc.workspace_id = o.workspace_id AND sc.id = o.connection_id
         LEFT JOIN LATERAL (SELECT mr.metrics FROM ads_reporting_metric_revision mr WHERE mr.observation_id = o.id ORDER BY mr.revision DESC LIMIT 1) r ON true
        WHERE o.workspace_id = $1
          AND COALESCE(NULLIF(o.dimensions->>'entityLevel', ''), 'campaign') = 'campaign'
          AND ($2::date IS NULL OR o.period_end >= $2::date)
          AND (o.period_start = o.period_end OR NOT EXISTS (
            SELECT 1 FROM ads_reporting_observation d_obs
             WHERE d_obs.workspace_id = o.workspace_id AND d_obs.provider = o.provider
               AND d_obs.advertiser_scope = o.advertiser_scope AND d_obs.native_resource_id = o.native_resource_id
               AND d_obs.currency = o.currency AND d_obs.period_start = d_obs.period_end
               AND d_obs.period_start BETWEEN o.period_start AND o.period_end))
     ) dedup WHERE rn = 1`,
    [query.workspaceId, cutoffDate],
  );

  // Assemble channel rollup (acquisitionToRevenue)
  interface ChannelAccumulator {
    leads: number;
    deals: number;
    wonDeals: number;
    corroboratedOrders: number;
    lastTouchVerifiedByCurrency: Record<string, number>;
    firstTouchVerifiedByCurrency: Record<string, number>;
    adSpendByCurrency: Record<string, number>;
    hasIncompleteSpend: boolean;
  }

  const channels = new Map<string, ChannelAccumulator>();
  const ensureChannel = (raw: string): ChannelAccumulator => {
    const key = normalizeChannelName(raw);
    let acc = channels.get(key);
    if (!acc) {
      acc = {
        leads: 0,
        deals: 0,
        wonDeals: 0,
        corroboratedOrders: 0,
        lastTouchVerifiedByCurrency: {},
        firstTouchVerifiedByCurrency: {},
        adSpendByCurrency: {},
        hasIncompleteSpend: false,
      };
      channels.set(key, acc);
    }
    return acc;
  };

  let totalLeads = 0;
  let unassignedLeads = 0;
  for (const row of leadChannelRes.rows) {
    const acc = ensureChannel(row.channel);
    acc.leads += Number(row.leads);
    totalLeads += Number(row.leads);
    unassignedLeads += Number(row.unassigned);
  }

  let leadsWithDeal = 0;
  let dealsWon = 0;
  for (const row of dealChannelRes.rows) {
    const acc = ensureChannel(row.channel);
    acc.deals += Number(row.deals);
    acc.wonDeals += Number(row.won_deals);
    leadsWithDeal += Number(row.leads_with_deal);
    dealsWon += Number(row.won_deals);
  }

  let hasObservedAdSpend = false;
  let hasIncompleteAdSpend = false;
  const hasLiveAdsRows = adsSpendRes.rows.some((r) => r.effective_data_origin === 'live');
  const scopedAdsRows = hasLiveAdsRows ? adsSpendRes.rows.filter((r) => r.effective_data_origin === 'live') : adsSpendRes.rows;
  for (const row of scopedAdsRows) {
    const channel = mapAdsProviderToChannel(row.provider);
    const acc = ensureChannel(channel);
    const spendMinor = parseAdSpendToMinor(row.metrics, row.currency);
    if (spendMinor > 0) {
      hasObservedAdSpend = true;
      addCurrencyAmount(acc.adSpendByCurrency, row.currency.toUpperCase(), spendMinor);
    }
    if (row.completeness !== 'complete') {
      acc.hasIncompleteSpend = true;
      hasIncompleteAdSpend = true;
    }
  }

  const distinctOrderLeadIds = new Set<string>();
  let ordersCorroborated = 0;
  for (const order of enrichedOrders) {
    if (order.leadId) distinctOrderLeadIds.add(order.leadId);
    if (order.verifiedRevenueStatus !== 'CORROBORATED') continue;
    ordersCorroborated += 1;

    const lastChannel = normalizeChannelName(order.latestAttribution?.lastQualifyingChannel ?? 'unknown');
    const firstChannel = normalizeChannelName(order.latestAttribution?.firstTouchChannel ?? lastChannel);

    const lastAcc = ensureChannel(lastChannel);
    lastAcc.corroboratedOrders += 1;
    addCurrencyAmount(lastAcc.lastTouchVerifiedByCurrency, order.currency, order.verifiedRevenueMinor);

    const firstAcc = ensureChannel(firstChannel);
    addCurrencyAmount(firstAcc.firstTouchVerifiedByCurrency, order.currency, order.verifiedRevenueMinor);
  }

  const acquisitionToRevenue: AcquisitionToRevenueRow[] = [...channels.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([channel, acc]) =>
      Object.freeze({
        channel,
        leads: acc.leads,
        deals: acc.deals,
        wonDeals: acc.wonDeals,
        corroboratedOrders: acc.corroboratedOrders,
        lastTouchVerifiedByCurrency: Object.freeze({ ...acc.lastTouchVerifiedByCurrency }),
        firstTouchVerifiedByCurrency: Object.freeze({ ...acc.firstTouchVerifiedByCurrency }),
        adSpendByCurrency: Object.freeze({ ...acc.adSpendByCurrency }),
        roasStatus: resolveRoasStatus(acc.lastTouchVerifiedByCurrency, acc.adSpendByCurrency, acc.hasIncompleteSpend),
      }),
    );

  const funnelLeakage = computeFunnelLeakage({
    totalLeads, unassignedLeads, leadsWithDeal, dealsWon,
    ordersCreated: enrichedOrders.length, ordersCorroborated, leadsWithOrder: distinctOrderLeadIds.size,
  });

  const statusOccurrence: StatusOccurrenceRow[] = statusRes.rows.map((row) =>
    Object.freeze({
      stageKey: row.stage_key, distinctLeads: Number(row.distinct_leads),
      totalTransitions: Number(row.total_transitions), currentlyInStage: Number(row.currently_in_stage),
    }),
  );

  const completeness = resolveIntelligenceCompleteness({
    ordersCreated: enrichedOrders.length, uncorroboratedOrders: enrichedOrders.length - ordersCorroborated,
    hasObservedAdSpend, hasIncompleteAdSpend,
  });

  return Object.freeze({
    window: query.window, modelVersion: ATTRIBUTION_MODEL_VERSION,
    attributionWindowDays: DEFAULT_ATTRIBUTION_WINDOW_DAYS, generatedAt: now.toISOString(),
    currencyTotals, acquisitionToRevenue, funnelLeakage, statusOccurrence,
    disclosures: Object.freeze({ completeness, revenueRule: VERIFIED_REVENUE_RULE, mixedCurrencySummed: false }),
  });
}
