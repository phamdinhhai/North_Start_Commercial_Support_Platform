import type { AdsDataOrigin, ReportingProvider } from './ads-reporting-helpers';

const PROVIDER_LABELS: Readonly<Record<string, string>> = {
  'google-ads': 'Google Ads',
  'meta-ads': 'Meta Ads',
  'tiktok-ads': 'TikTok Ads',
};

function labelForEntityLevel(level?: string | null): string {
  const key = (level ?? '').trim().toLowerCase();
  if (key === 'campaign') return 'Chiến dịch';
  if (key === 'ad_set' || key === 'adset' || key === 'adgroup' || key === 'ad_group') return 'Nhóm quảng cáo';
  if (key === 'ad') return 'Quảng cáo';
  return level?.trim() || 'Không rõ cấp';
}

export type AdsMetricValue = number | 'UNKNOWN';

export interface AdsMetricBucket {
  readonly provider: ReportingProvider;
  readonly currency: string;
  readonly timezone: string;
  readonly period: string;
  readonly queryShape: string;
  readonly units: string;
  readonly level: string;
  readonly dataOrigin?: AdsDataOrigin;
  readonly rows?: number;
  readonly distinctEntities?: number;
  readonly spend: AdsMetricValue;
  readonly impressions: AdsMetricValue;
  readonly clicks: AdsMetricValue;
  readonly leads?: AdsMetricValue;
  readonly conversions?: AdsMetricValue;
  readonly conversionValue?: AdsMetricValue;
  readonly ambiguousRows?: number;
}

export interface AdsDailyBucket extends AdsMetricBucket {
  readonly date: string;
}

export interface AdsTrendChartPanel {
  readonly chartKey: string;
  readonly title: string;
  readonly currency: string;
  readonly scopeIds: readonly string[];
  readonly labels: readonly string[];
  readonly series: readonly {
    readonly key: string;
    readonly label: string;
    readonly color: string;
    readonly values: readonly number[];
  }[];
}

export interface AdsTrendChartPlan {
  readonly mode: 'single_scope' | 'multi_scope_same_currency' | 'multi_scope_split_currency';
  readonly activeScopeId: string | null;
  readonly charts: readonly AdsTrendChartPanel[];
}

const SERIES_PALETTE = ['#2457D6', '#0D9488', '#D97706', '#7C3AED', '#E11D48', '#0284C7'] as const;

export function buildBucketScopeId(
  b: Pick<AdsMetricBucket, 'provider' | 'currency' | 'timezone' | 'queryShape' | 'level' | 'period' | 'units' | 'dataOrigin'>,
): string {
  const parts = [b.provider, b.currency, b.timezone, b.queryShape, b.level, b.period, b.units];
  if (b.dataOrigin) parts.push(b.dataOrigin);
  return parts.join('|');
}

function labelForQueryShape(shape?: string | null): string {
  const s = (shape ?? '').toLowerCase();
  if (s.includes('mcp')) return 'MCP';
  if (s.includes('csv') || s.includes('export')) return 'CSV';
  if (s.includes('graph') || s.includes('oauth') || s.includes('direct') || s.includes('api')) return 'Direct API';
  return 'Báo cáo gốc';
}

export function formatBucketSeriesLabel(
  b: Pick<AdsMetricBucket, 'provider' | 'currency' | 'level' | 'dataOrigin' | 'timezone' | 'queryShape'>,
  includeDisambiguator = false,
): string {
  const prov = PROVIDER_LABELS[b.provider] ?? b.provider;
  const levelLabel = labelForEntityLevel(b.level);
  const originLabel = b.dataOrigin === 'live' ? 'Live' : b.dataOrigin === 'synthetic' ? 'Synthetic' : null;
  const parts = [b.currency, levelLabel, ...(originLabel ? [originLabel] : [])];
  if (includeDisambiguator) parts.push(b.timezone, labelForQueryShape(b.queryShape));
  return `${prov} (${parts.join(' · ')})`;
}

export function computeBucketDerivedMetrics(b: Pick<AdsMetricBucket, 'spend' | 'impressions' | 'clicks'> | undefined): {
  readonly ctrPercent: number | null;
  readonly cpc: number | null;
  readonly cpm: number | null;
} {
  if (!b) return { ctrPercent: null, cpc: null, cpm: null };
  const spend = typeof b.spend === 'number' && Number.isFinite(b.spend) ? b.spend : null;
  const impressions = typeof b.impressions === 'number' && Number.isFinite(b.impressions) ? b.impressions : null;
  const clicks = typeof b.clicks === 'number' && Number.isFinite(b.clicks) ? b.clicks : null;
  return {
    ctrPercent: impressions !== null && impressions > 0 && clicks !== null ? (clicks / impressions) * 100 : null,
    cpc: spend !== null && clicks !== null && clicks > 0 ? spend / clicks : null,
    cpm: spend !== null && impressions !== null && impressions > 0 ? (spend / impressions) * 1000 : null,
  };
}

export function computeBucketCpl(b: Pick<AdsMetricBucket, 'spend' | 'leads'> | undefined): number | null {
  if (!b) return null;
  const spend = typeof b.spend === 'number' && Number.isFinite(b.spend) ? b.spend : null;
  const leads = typeof b.leads === 'number' && Number.isFinite(b.leads) ? b.leads : null;
  return spend !== null && leads !== null && leads > 0 ? spend / leads : null;
}

/**
 * B.5 Single-Scope vs Multi-Scope Daily Trend Chart Plan.
 * - Single-scope focus (or 1 bucket): locks chart strictly to the exact active canonical scopeId.
 * - Multi-scope overview: NEVER hides other scopes behind bucket[0] and NEVER sums across scopes or mixes currencies.
 *   Same-currency scopes render as distinct colored series on one chart; mixed currencies split into separate currency charts.
 */
export function buildDailyTrendPlan(
  buckets: readonly AdsMetricBucket[],
  dailyBuckets: readonly AdsDailyBucket[],
  matchKpiScope: boolean,
  activeBucket: AdsMetricBucket | undefined,
): AdsTrendChartPlan {
  const isSingle = buckets.length <= 1 || matchKpiScope;
  if (isSingle) {
    const scopeId = activeBucket ? buildBucketScopeId(activeBucket) : null;
    const matched = scopeId
      ? dailyBuckets
          .filter((d) => buildBucketScopeId(d) === scopeId)
          .sort((a, b) => a.date.localeCompare(b.date))
      : [];
    const numeric = matched.length > 0 && matched.every((d) => typeof d.spend === 'number');
    return {
      mode: 'single_scope',
      activeScopeId: scopeId,
      charts: activeBucket
        ? [{
            chartKey: scopeId ?? 'single',
            title: `${PROVIDER_LABELS[activeBucket.provider] ?? activeBucket.provider} · ${activeBucket.currency}`,
            currency: activeBucket.currency,
            scopeIds: scopeId ? [scopeId] : [],
            labels: matched.map((d) => d.date),
            series: numeric
              ? [{
                  key: scopeId!,
                  label: formatBucketSeriesLabel(activeBucket),
                  color: SERIES_PALETTE[0],
                  values: matched.map((d) => Number(d.spend)),
                }]
              : [],
          }]
        : [],
    };
  }

  // Group compatible scopes by currency (NEVER mix currencies on one Y-axis!)
  const byCurrency = new Map<string, AdsMetricBucket[]>();
  for (const b of buckets) {
    const list = byCurrency.get(b.currency);
    if (list) list.push(b);
    else byCurrency.set(b.currency, [b]);
  }

  const charts: AdsTrendChartPanel[] = [];
  for (const [currency, groupBuckets] of byCurrency.entries()) {
    const scopeIds = groupBuckets.map(buildBucketScopeId);
    const scopeSet = new Set(scopeIds);
    const groupDaily = dailyBuckets.filter((d) => scopeSet.has(buildBucketScopeId(d)));
    const labels = [...new Set(groupDaily.map((d) => d.date))].sort((a, b) => a.localeCompare(b));
    const series: AdsTrendChartPanel['series'][number][] = [];
    const baseLabelCounts = new Map<string, number>();
    for (const b of groupBuckets) {
      const base = formatBucketSeriesLabel(b, false);
      baseLabelCounts.set(base, (baseLabelCounts.get(base) ?? 0) + 1);
    }
    groupBuckets.forEach((b, idx) => {
      const sid = buildBucketScopeId(b);
      const byDate = new Map<string, number>();
      let allNumeric = true;
      for (const d of groupDaily) {
        if (buildBucketScopeId(d) !== sid) continue;
        if (typeof d.spend !== 'number') { allNumeric = false; break; }
        byDate.set(d.date, d.spend);
      }
      if (allNumeric && byDate.size > 0) {
        const base = formatBucketSeriesLabel(b, false);
        const label = (baseLabelCounts.get(base) ?? 0) > 1 ? formatBucketSeriesLabel(b, true) : base;
        series.push({
          key: sid,
          label,
          color: SERIES_PALETTE[idx % SERIES_PALETTE.length]!,
          values: labels.map((day) => byDate.get(day) ?? 0),
        });
      }
    });
    charts.push({
      chartKey: `currency:${currency}`,
      title: `Hiệu suất theo ngày (${currency} · ${groupBuckets.length} phạm vi tách biệt)`,
      currency,
      scopeIds,
      labels,
      series,
    });
  }

  return {
    mode: byCurrency.size > 1 ? 'multi_scope_split_currency' : 'multi_scope_same_currency',
    activeScopeId: null,
    charts,
  };
}
