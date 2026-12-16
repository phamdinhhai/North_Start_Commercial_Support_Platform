import type { AdsReportingFilters, AdsReportingPageStore, AdsReportingProjection } from '../../ports/ads-reporting';

type Metric = number | 'UNKNOWN';
export interface AdsSummaryBucket {
  provider: string;
  currency: string;
  units: string;
  timezone: string;
  queryShape: string;
  level: string;
  period: string;
  rows: number;
  impressions: Metric;
  clicks: Metric;
  spend: Metric;
}

function metric(value: unknown): Metric {
  if (typeof value !== 'number' && (typeof value !== 'string' || !value.trim())) return 'UNKNOWN';
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : 'UNKNOWN';
}

function plus(a: Metric, b: Metric): Metric {
  return a === 'UNKNOWN' || b === 'UNKNOWN' ? 'UNKNOWN' : a + b;
}

function spend(row: AdsReportingProjection): Metric {
  const m = row.latestMetrics;
  if (m.spend != null) return metric(m.spend);
  const micros = metric(m.costMicros ?? m.cost_micros);
  return micros === 'UNKNOWN' ? micros : micros / 1_000_000;
}

// Read persisted observations. A completed scan makes no assertion about upstream coverage.
export interface AdsObservationSummary {
  readonly scope: 'full'; readonly totalRows: number; readonly buckets: readonly AdsSummaryBucket[];
  readonly dailyBuckets: readonly (AdsSummaryBucket & { readonly date: string })[];
  readonly latestObservedAt: string | null; readonly accounts: readonly { readonly id: string; readonly provider: string }[];
  readonly completeness: 'UNKNOWN';
}

export async function adsObservationSummary(store: AdsReportingPageStore, workspace: string, filters: AdsReportingFilters): Promise<AdsObservationSummary> {
  const groups = new Map<string, AdsSummaryBucket>();
  const daily = new Map<string, AdsSummaryBucket>();
  const accounts = new Map<string, { id: string; provider: string }>();
  const cursors = new Set<string>();
  const observations = new Set<string>();
  let after: string | undefined;
  let totalRows = 0;
  let latestObservedAt: string | null = null;
  do {
    const page = await store.listPage(workspace, { ...filters, after, limit: 100 });
    for (const row of page.items) {
      if (row.workspaceId !== workspace) throw new Error('INVALID_REPORTING_SCOPE');
      totalRows++;
      if (!latestObservedAt || row.observedAt > latestObservedAt) latestObservedAt = row.observedAt;
      accounts.set(JSON.stringify([row.provider, row.advertiserScope]), { id: row.advertiserScope, provider: row.provider });
      const scope = {
        provider: row.provider, currency: row.currency, units: row.units, timezone: row.accountTimezone,
        queryShape: row.queryShape, level: String(row.dimensions.entityLevel ?? 'source'),
        period: row.periodStart === row.periodEnd ? 'daily' : row.periodStart + '/' + row.periodEnd,
      };
      const key = JSON.stringify(scope);
      const identity = JSON.stringify([key, row.advertiserScope, row.nativeResourceId, row.periodStart, row.periodEnd]);
      const ambiguous = observations.has(identity);
      observations.add(identity);
      function accumulate(target: Map<string, AdsSummaryBucket>, group: string) {
        const bucket = target.get(group) ?? { ...scope, rows: 0, impressions: 0, clicks: 0, spend: 0 };
        bucket.rows++;
        bucket.impressions = plus(bucket.impressions, ambiguous ? 'UNKNOWN' : metric(row.latestMetrics.impressions));
        bucket.clicks = plus(bucket.clicks, ambiguous ? 'UNKNOWN' : metric(row.latestMetrics.clicks));
        bucket.spend = plus(bucket.spend, ambiguous ? 'UNKNOWN' : spend(row));
        target.set(group, bucket);
      }
      accumulate(groups, key);
      if (scope.period === 'daily') accumulate(daily, JSON.stringify([row.periodStart, key]));
    }
    if (page.nextCursor && (!page.items.length || cursors.has(page.nextCursor))) throw new Error('INVALID_REPORTING_CURSOR');
    after = page.nextCursor ?? undefined;
    if (after) cursors.add(after);
  } while (after);
  const buckets = [...groups.values()];
  const dailyBuckets = [...daily].map(([key, bucket]) => ({ date: JSON.parse(key)[0] as string, ...bucket }));
  return { scope: 'full' as const, totalRows, buckets, dailyBuckets, latestObservedAt,
    accounts: [...accounts.values()], completeness: 'UNKNOWN' as const };
}
