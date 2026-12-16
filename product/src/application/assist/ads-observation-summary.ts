import type {
  AdsObservationSummary,
  AdsReportingFilters,
  AdsReportingPageStore,
  AdsReportingProjection,
  AdsSummaryBucket,
  AdsSummaryMetric,
} from '../../ports/ads-reporting';

export type { AdsObservationSummary, AdsSummaryBucket };

function metric(value: unknown): AdsSummaryMetric {
  if (typeof value !== 'number' && (typeof value !== 'string' || !value.trim())) return 'UNKNOWN';
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : 'UNKNOWN';
}

function plus(a: AdsSummaryMetric, b: AdsSummaryMetric): AdsSummaryMetric {
  return a === 'UNKNOWN' || b === 'UNKNOWN' ? 'UNKNOWN' : a + b;
}

function normalizeCurrency(raw: string | undefined | null): string {
  const code = (raw ?? '').trim().toUpperCase();
  return code || 'UNKNOWN';
}

function spend(row: AdsReportingProjection, currency: string): AdsSummaryMetric {
  if (currency === 'UNKNOWN') return 'UNKNOWN';
  const m = row.latestMetrics;
  if (m.spend != null && row.units !== 'micros') return metric(m.spend);
  const micros = metric(m.costMicros ?? m.cost_micros);
  return micros === 'UNKNOWN' ? micros : micros / 1_000_000;
}

const DEFAULT_FALLBACK_MAX_PAGES = 100;

/**
 * Full-scope persisted observation summary.
 * Delegates to SQL CTE aggregation when `store.summarize` is available (zero N+1 pagination cap);
 * otherwise runs a bounded scan with explicit `truncated` / `bounded_partial` disclosure (zero silent truncation).
 */
export async function adsObservationSummary(
  store: AdsReportingPageStore,
  workspace: string,
  filters: AdsReportingFilters,
  options: { readonly maxFallbackPages?: number } = {},
): Promise<AdsObservationSummary> {
  if (typeof store.summarize === 'function') {
    return store.summarize(workspace, filters);
  }

  const maxPages = Math.max(1, options.maxFallbackPages ?? DEFAULT_FALLBACK_MAX_PAGES);
  const groups = new Map<string, AdsSummaryBucket>();
  const daily = new Map<string, AdsSummaryBucket>();
  const accounts = new Map<string, { id: string; provider: string }>();
  const cursors = new Set<string>();
  const observations = new Set<string>();
  let after: string | undefined;
  let totalRows = 0;
  let scannedPages = 0;
  let truncated = false;
  let latestObservedAt: string | null = null;

  do {
    if (scannedPages >= maxPages) {
      truncated = true;
      break;
    }
    const page = await store.listPage(workspace, { ...filters, after, limit: 100 });
    scannedPages++;
    for (const row of page.items) {
      if (row.workspaceId !== workspace) throw new Error('INVALID_REPORTING_SCOPE');
      totalRows++;
      if (!latestObservedAt || row.observedAt > latestObservedAt) latestObservedAt = row.observedAt;
      accounts.set(JSON.stringify([row.provider, row.advertiserScope]), { id: row.advertiserScope, provider: row.provider });
      const currency = normalizeCurrency(row.currency);
      const scope = {
        provider: row.provider,
        currency,
        units: row.units,
        timezone: row.accountTimezone,
        queryShape: row.queryShape,
        level: String(row.dimensions.entityLevel ?? 'source'),
        period: row.periodStart === row.periodEnd ? 'daily' : `${row.periodStart}/${row.periodEnd}`,
      };
      const key = JSON.stringify(scope);
      const identity = JSON.stringify([key, row.advertiserScope, row.nativeResourceId, row.periodStart, row.periodEnd]);
      const ambiguous = observations.has(identity);
      observations.add(identity);
      const accumulate = (target: Map<string, AdsSummaryBucket>, group: string) => {
        const bucket = target.get(group) ?? { ...scope, rows: 0, ambiguousRows: 0, impressions: 0, clicks: 0, spend: 0 };
        bucket.rows++;
        if (ambiguous) bucket.ambiguousRows = (bucket.ambiguousRows ?? 0) + 1;
        bucket.impressions = plus(bucket.impressions, ambiguous ? 'UNKNOWN' : metric(row.latestMetrics.impressions));
        bucket.clicks = plus(bucket.clicks, ambiguous ? 'UNKNOWN' : metric(row.latestMetrics.clicks));
        bucket.spend = plus(bucket.spend, ambiguous ? 'UNKNOWN' : spend(row, currency));
        target.set(group, bucket);
      };
      accumulate(groups, key);
      if (scope.period === 'daily') accumulate(daily, JSON.stringify([row.periodStart, key]));
    }
    if (page.nextCursor && (!page.items.length || cursors.has(page.nextCursor))) throw new Error('INVALID_REPORTING_CURSOR');
    after = page.nextCursor ?? undefined;
    if (after) cursors.add(after);
  } while (after);

  const buckets = [...groups.values()];
  const dailyBuckets = [...daily].map(([key, bucket]) => ({ date: JSON.parse(key)[0] as string, ...bucket }));
  return {
    scope: truncated ? 'bounded_partial' : 'full',
    summaryCoverage: truncated ? 'bounded_partial' : 'complete',
    truncated,
    scannedRows: totalRows,
    totalRows,
    buckets,
    dailyBuckets,
    latestObservedAt,
    accounts: [...accounts.values()],
    completeness: 'UNKNOWN',
  };
}
