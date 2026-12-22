import type { AdsReportingObservation, AdsReportingProvider } from '../../ports/ads-reporting';

export type AdsMetricAggregationRule = 'sum' | 'non_additive' | 'weighted_ratio';

export interface AdsMetricDefinition {
  readonly canonicalKey: string;
  readonly label: string;
  readonly unit: 'currency' | 'count' | 'ratio' | 'currency_per_unit' | 'currency_per_1000';
  readonly aggregationRule: AdsMetricAggregationRule;
  readonly providerKeys: Readonly<{
    readonly 'meta-ads'?: readonly string[];
    readonly 'tiktok-ads'?: readonly string[];
    readonly 'google-ads'?: readonly string[];
  }>;
  readonly formula?: string;
}

export const ADS_METRIC_REGISTRY: readonly AdsMetricDefinition[] = Object.freeze([
  { canonicalKey: 'spend', label: 'Chi phí (Spend)', unit: 'currency', aggregationRule: 'sum', providerKeys: { 'meta-ads': ['spend'], 'tiktok-ads': ['spend'], 'google-ads': ['costMicros', 'cost_micros'] } },
  { canonicalKey: 'impressions', label: 'Hiển thị (Impressions)', unit: 'count', aggregationRule: 'sum', providerKeys: { 'meta-ads': ['impressions'], 'tiktok-ads': ['impressions'], 'google-ads': ['impressions'] } },
  { canonicalKey: 'clicks', label: 'Nhấp chuột (Clicks)', unit: 'count', aggregationRule: 'sum', providerKeys: { 'meta-ads': ['clicks'], 'tiktok-ads': ['clicks'], 'google-ads': ['clicks'] } },
  { canonicalKey: 'link_clicks', label: 'Nhấp liên kết (Link Clicks)', unit: 'count', aggregationRule: 'sum', providerKeys: { 'meta-ads': ['inline_link_clicks', 'outbound_clicks', 'link_clicks'], 'tiktok-ads': ['clicks'] } },
  { canonicalKey: 'reach', label: 'Tiếp cận (Reach)', unit: 'count', aggregationRule: 'non_additive', providerKeys: { 'meta-ads': ['reach'], 'tiktok-ads': ['reach'] } },
  { canonicalKey: 'frequency', label: 'Tần suất (Frequency)', unit: 'ratio', aggregationRule: 'non_additive', providerKeys: { 'meta-ads': ['frequency'], 'tiktok-ads': ['frequency'] } },
  { canonicalKey: 'video_views_2s', label: 'Xem video 2s', unit: 'count', aggregationRule: 'sum', providerKeys: { 'meta-ads': ['video_views'], 'tiktok-ads': ['video_watched_2s', 'video_play_actions'] } },
  { canonicalKey: 'video_views_6s', label: 'Xem video 6s', unit: 'count', aggregationRule: 'sum', providerKeys: { 'tiktok-ads': ['video_watched_6s'] } },
  { canonicalKey: 'video_completions', label: 'Xem hết video (100%)', unit: 'count', aggregationRule: 'sum', providerKeys: { 'tiktok-ads': ['video_views_p100'] } },
  { canonicalKey: 'engagements', label: 'Tương tác', unit: 'count', aggregationRule: 'sum', providerKeys: { 'meta-ads': ['engagements'], 'tiktok-ads': ['likes', 'comments', 'shares'] } },
  { canonicalKey: 'messaging_started', label: 'Bắt đầu nhắn tin', unit: 'count', aggregationRule: 'sum', providerKeys: { 'meta-ads': ['messaging_started'] } },
  { canonicalKey: 'leads', label: 'Leads nền tảng', unit: 'count', aggregationRule: 'sum', providerKeys: { 'meta-ads': ['leads'], 'tiktok-ads': ['conversion', 'conversions'] } },
  { canonicalKey: 'conversions', label: 'Chuyển đổi nền tảng', unit: 'count', aggregationRule: 'sum', providerKeys: { 'meta-ads': ['conversions'], 'tiktok-ads': ['conversion', 'conversions'], 'google-ads': ['conversions'] } },
  { canonicalKey: 'conversion_value', label: 'Giá trị chuyển đổi nền tảng', unit: 'currency', aggregationRule: 'sum', providerKeys: { 'meta-ads': ['conversion_value'], 'tiktok-ads': ['total_complete_payment_value'], 'google-ads': ['conversionsValue', 'conversions_value'] } },
  { canonicalKey: 'ctr', label: 'CTR (Weighted)', unit: 'ratio', aggregationRule: 'weighted_ratio', formula: 'clicks / impressions', providerKeys: { 'meta-ads': ['ctr'], 'tiktok-ads': ['ctr'], 'google-ads': ['ctr'] } },
  { canonicalKey: 'cpc', label: 'CPC (Weighted)', unit: 'currency_per_unit', aggregationRule: 'weighted_ratio', formula: 'spend / clicks', providerKeys: { 'meta-ads': ['cpc'], 'tiktok-ads': ['cpc'], 'google-ads': ['averageCpc'] } },
  { canonicalKey: 'cpm', label: 'CPM (Weighted)', unit: 'currency_per_1000', aggregationRule: 'weighted_ratio', formula: '(spend / impressions) * 1000', providerKeys: { 'meta-ads': ['cpm'], 'tiktok-ads': ['cpm'] } },
  { canonicalKey: 'cpl', label: 'CPL (Weighted)', unit: 'currency_per_unit', aggregationRule: 'weighted_ratio', formula: 'spend / leads', providerKeys: {} },
  { canonicalKey: 'roas', label: 'Platform ROAS (Weighted)', unit: 'ratio', aggregationRule: 'weighted_ratio', formula: 'conversion_value / spend', providerKeys: {} },
]);

export const NON_ADDITIVE_ADS_METRICS: ReadonlySet<string> = new Set(
  ADS_METRIC_REGISTRY.filter((m) => m.aggregationRule === 'non_additive').map((m) => m.canonicalKey),
);

export interface AdsDerivedMetrics {
  readonly ctr: number | null;
  readonly cpc: number | null;
  readonly cpm: number | null;
  readonly cpl: number | null;
  readonly roas: number | null;
}

export function computeWeightedDerivedMetrics(input: {
  readonly spend: number;
  readonly impressions: number;
  readonly clicks: number;
  readonly leads: number | null;
  readonly conversionValue: number | null;
}): AdsDerivedMetrics {
  return {
    ctr: input.impressions > 0 ? input.clicks / input.impressions : null,
    cpc: input.clicks > 0 ? input.spend / input.clicks : null,
    cpm: input.impressions > 0 ? (input.spend / input.impressions) * 1000 : null,
    cpl: input.leads !== null && input.leads > 0 ? input.spend / input.leads : null,
    roas: input.conversionValue !== null && input.spend > 0 ? input.conversionValue / input.spend : null,
  };
}

export interface AggregatedAdsCampaignRow {
  readonly scopeKey: string;
  readonly provider: AdsReportingProvider;
  readonly advertiserScope: string;
  readonly nativeResourceId: string;
  readonly campaignId: string;
  readonly campaignName: string | null;
  readonly campaignStatus: string | null;
  readonly objective: string | null;
  readonly campaignType: string | null;
  readonly currency: string;
  readonly accountTimezone: string;
  readonly units: string;
  readonly queryShape: string;
  readonly periodStart: string;
  readonly periodEnd: string;
  readonly observationCount: number;
  readonly dayCount: number;
  readonly revisedPeriodsDeduped: number;
  readonly spend: number;
  readonly impressions: number;
  readonly clicks: number;
  readonly linkClicks: number | null;
  readonly leads: number | null;
  readonly messagingStarted: number | null;
  readonly conversions: number | null;
  readonly conversionValue: number | null;
  readonly videoViews2s: number | null;
  readonly videoViews6s: number | null;
  readonly videoCompletions: number | null;
  readonly engagements: number | null;
  readonly derived: AdsDerivedMetrics;
  readonly nonAdditiveMetricsSkipped: readonly string[];
  readonly dailyBreakdown: readonly AdsReportingObservation[];
  readonly latestObservedAt: string;
}

export interface AggregatedAdsScopeSummary {
  readonly scopeKey: string;
  readonly provider: AdsReportingProvider;
  readonly currency: string;
  readonly accountTimezone: string;
  readonly units: string;
  readonly queryShape: string;
  readonly campaignCount: number;
  readonly observationCount: number;
  readonly spend: number;
  readonly impressions: number;
  readonly clicks: number;
  readonly leads: number | null;
  readonly conversions: number | null;
  readonly conversionValue: number | null;
  readonly derived: AdsDerivedMetrics;
  readonly nonAdditiveMetricsSkipped: readonly string[];
  readonly campaigns: readonly AggregatedAdsCampaignRow[];
}

export interface AdsCampaignAggregationResult {
  readonly scopes: readonly AggregatedAdsScopeSummary[];
  readonly campaigns: readonly AggregatedAdsCampaignRow[];
  readonly mixedScopes: boolean;
  readonly totalObservationCount: number;
  readonly totalCampaignCount: number;
}

function asNum(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

function asText(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function extractSpend(obs: AdsReportingObservation): number {
  const m = obs.metrics;
  const direct = asNum(m.spend);
  if (direct !== null) return direct;
  const micros = asNum(m.costMicros) ?? asNum(m.cost_micros);
  if (micros !== null) return obs.units === 'cost_micros' ? micros / 1_000_000 : micros;
  return 0;
}

function extractCampaignId(nativeResourceId: string): string {
  const parts = nativeResourceId.split('/').filter(Boolean);
  const idx = parts.lastIndexOf('campaigns');
  if (idx >= 0 && parts[idx + 1]) return parts[idx + 1]!;
  return parts.at(-1) ?? nativeResourceId;
}

function addOptional(acc: number | null, value: number | null): number | null {
  if (value === null) return acc;
  return (acc ?? 0) + value;
}

/**
 * Aggregates raw Ads reporting observations into 1 canonical row per campaign per compatible scope
 * (provider + currency + accountTimezone + units + queryShape), resolving duplicate/revised daily
 * observations by latest `observedAt`, skipping non-additive metrics (`reach`, `frequency`),
 * and computing weighted derived metrics with explicit zero-denominator `null` safety.
 */
export type AdsReportingObservationWithProvenance = AdsReportingObservation & {
  readonly provenance?: Readonly<Record<string, unknown>>;
};

export function aggregateAdsObservationsByCampaign(
  observations: readonly AdsReportingObservationWithProvenance[],
): AdsCampaignAggregationResult {
  const campaignGroups = new Map<string, AdsReportingObservationWithProvenance[]>();
  for (const obs of observations) {
    const level = String(obs.dimensions?.entityLevel ?? obs.dimensions?.level ?? 'campaign').trim().toLowerCase() || 'campaign';
    const scopeKey = `${obs.provider}|${obs.currency}|${obs.accountTimezone}|${obs.units}|${obs.queryShape}|${level}`;
    const campaignKey = `${scopeKey}|${obs.advertiserScope}|${obs.nativeResourceId}`;
    const list = campaignGroups.get(campaignKey);
    if (list) list.push(obs);
    else campaignGroups.set(campaignKey, [obs]);
  }

  const campaigns: AggregatedAdsCampaignRow[] = [];
  for (const group of campaignGroups.values()) {
    const sample = group[0]!;
    const level = String(sample.dimensions?.entityLevel ?? sample.dimensions?.level ?? 'campaign').trim().toLowerCase() || 'campaign';
    const scopeKey = `${sample.provider}|${sample.currency}|${sample.accountTimezone}|${sample.units}|${sample.queryShape}|${level}`;

    // Deduplicate revised daily observations by (periodStart, periodEnd), keeping the latest observedAt.
    const latestByPeriod = new Map<string, AdsReportingObservationWithProvenance>();
    for (const obs of group) {
      const periodKey = `${obs.periodStart}|${obs.periodEnd}`;
      const existing = latestByPeriod.get(periodKey);
      if (!existing || obs.observedAt >= existing.observedAt) {
        latestByPeriod.set(periodKey, obs);
      }
    }
    const deduped = [...latestByPeriod.values()].sort((a, b) => a.periodStart.localeCompare(b.periodStart));
    const revisedPeriodsDeduped = group.length - deduped.length;

    let spend = 0;
    let impressions = 0;
    let clicks = 0;
    let linkClicks: number | null = null;
    let leads: number | null = null;
    let messagingStarted: number | null = null;
    let conversions: number | null = null;
    let conversionValue: number | null = null;
    let videoViews2s: number | null = null;
    let videoViews6s: number | null = null;
    let videoCompletions: number | null = null;
    let engagements: number | null = null;
    let campaignName: string | null = null;
    let campaignStatus: string | null = null;
    let objective: string | null = null;
    let campaignType: string | null = null;
    let latestObservedAt = sample.observedAt;
    const skippedNonAdditive = new Set<string>();

    for (const obs of deduped) {
      if (obs.observedAt > latestObservedAt) latestObservedAt = obs.observedAt;
      const dims = obs.dimensions;
      const prov = obs.provenance ?? {};
      campaignName = campaignName ?? asText(dims.campaignName) ?? asText(dims.campaign_name) ?? asText(prov.campaignName);
      campaignStatus = campaignStatus ?? asText(dims.campaignStatus) ?? asText(dims.campaign_status) ?? asText(prov.campaignStatus);
      objective = objective ?? asText(dims.objective) ?? asText(prov.objective);
      campaignType = campaignType ?? asText(dims.campaignType) ?? asText(prov.campaignType);

      const m = obs.metrics;
      spend += extractSpend(obs);
      impressions += asNum(m.impressions) ?? 0;
      clicks += asNum(m.clicks) ?? 0;
      linkClicks = addOptional(linkClicks, asNum(m.inline_link_clicks) ?? asNum(m.link_clicks) ?? asNum(m.outbound_clicks));
      leads = addOptional(leads, asNum(m.leads));
      messagingStarted = addOptional(messagingStarted, asNum(m.messaging_started));
      conversions = addOptional(conversions, asNum(m.conversions) ?? asNum(m.conversion));
      conversionValue = addOptional(
        conversionValue,
        asNum(m.conversion_value) ?? asNum(m.total_complete_payment_value) ?? asNum(m.conversionsValue) ?? asNum(m.conversions_value),
      );
      videoViews2s = addOptional(videoViews2s, asNum(m.video_watched_2s) ?? asNum(m.video_views) ?? asNum(m.video_play_actions));
      videoViews6s = addOptional(videoViews6s, asNum(m.video_watched_6s));
      videoCompletions = addOptional(videoCompletions, asNum(m.video_views_p100));
      const engSum = asNum(m.engagements) ?? (
        m.likes !== undefined || m.comments !== undefined || m.shares !== undefined
          ? (asNum(m.likes) ?? 0) + (asNum(m.comments) ?? 0) + (asNum(m.shares) ?? 0)
          : null
      );
      engagements = addOptional(engagements, engSum);
      if (m.reach !== undefined) skippedNonAdditive.add('reach');
      if (m.frequency !== undefined) skippedNonAdditive.add('frequency');
    }

    campaigns.push({
      scopeKey,
      provider: sample.provider,
      advertiserScope: sample.advertiserScope,
      nativeResourceId: sample.nativeResourceId,
      campaignId: extractCampaignId(sample.nativeResourceId),
      campaignName,
      campaignStatus,
      objective,
      campaignType,
      currency: sample.currency,
      accountTimezone: sample.accountTimezone,
      units: sample.units,
      queryShape: sample.queryShape,
      periodStart: deduped[0]!.periodStart,
      periodEnd: deduped.at(-1)!.periodEnd,
      observationCount: group.length,
      dayCount: deduped.length,
      revisedPeriodsDeduped,
      spend,
      impressions,
      clicks,
      linkClicks,
      leads,
      messagingStarted,
      conversions,
      conversionValue,
      videoViews2s,
      videoViews6s,
      videoCompletions,
      engagements,
      derived: computeWeightedDerivedMetrics({ spend, impressions, clicks, leads, conversionValue }),
      nonAdditiveMetricsSkipped: [...skippedNonAdditive].sort(),
      dailyBreakdown: deduped,
      latestObservedAt,
    });
  }

  campaigns.sort((a, b) => b.spend - a.spend || a.campaignId.localeCompare(b.campaignId));

  const scopeMap = new Map<string, AggregatedAdsCampaignRow[]>();
  for (const c of campaigns) {
    const list = scopeMap.get(c.scopeKey);
    if (list) list.push(c);
    else scopeMap.set(c.scopeKey, [c]);
  }

  const scopes: AggregatedAdsScopeSummary[] = [...scopeMap.entries()].map(([scopeKey, list]) => {
    const sample = list[0]!;
    let spend = 0;
    let impressions = 0;
    let clicks = 0;
    let leads: number | null = null;
    let conversions: number | null = null;
    let conversionValue: number | null = null;
    let observationCount = 0;
    const skipped = new Set<string>();
    for (const c of list) {
      spend += c.spend;
      impressions += c.impressions;
      clicks += c.clicks;
      leads = addOptional(leads, c.leads);
      conversions = addOptional(conversions, c.conversions);
      conversionValue = addOptional(conversionValue, c.conversionValue);
      observationCount += c.observationCount;
      for (const s of c.nonAdditiveMetricsSkipped) skipped.add(s);
    }
    return {
      scopeKey,
      provider: sample.provider,
      currency: sample.currency,
      accountTimezone: sample.accountTimezone,
      units: sample.units,
      queryShape: sample.queryShape,
      campaignCount: list.length,
      observationCount,
      spend,
      impressions,
      clicks,
      leads,
      conversions,
      conversionValue,
      derived: computeWeightedDerivedMetrics({ spend, impressions, clicks, leads, conversionValue }),
      nonAdditiveMetricsSkipped: [...skipped].sort(),
      campaigns: list,
    };
  });

  scopes.sort((a, b) => b.observationCount - a.observationCount || a.scopeKey.localeCompare(b.scopeKey));

  return {
    scopes,
    campaigns,
    mixedScopes: scopes.length > 1,
    totalObservationCount: observations.length,
    totalCampaignCount: campaigns.length,
  };
}
