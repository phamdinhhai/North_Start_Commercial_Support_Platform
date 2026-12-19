import type {
  AdsDataOrigin,
  AdsObservationSummary,
  AdsReportingFilters,
  AdsReportingPageStore,
  AdsReportingProjection,
  AdsSummaryBucket,
  AdsSummaryMetric,
} from '../../ports/ads-reporting';

export type { AdsObservationSummary, AdsSummaryBucket };

function metric(value: unknown): number | null {
  if (typeof value !== 'number' && (typeof value !== 'string' || !value.trim())) return null;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

function normalizeCurrency(raw: string | undefined | null): string {
  const code = (raw ?? '').trim().toUpperCase();
  return code || 'UNKNOWN';
}

function spend(row: AdsReportingProjection, currency: string): number | null {
  if (currency === 'UNKNOWN') return null;
  const m = row.latestMetrics;
  const isMicros = row.units === 'micros' || row.units === 'cost_micros';
  if (!isMicros && m.spend != null) return metric(m.spend);
  const micros = metric(m.costMicros ?? m.cost_micros);
  return micros === null ? null : micros / 1_000_000;
}

function rowOrigin(row: AdsReportingProjection): AdsDataOrigin {
  if (row.dataOrigin && row.dataOrigin !== 'unknown') return row.dataOrigin;
  const execMode = typeof row.contextDigest?.executionMode === 'string' ? row.contextDigest.executionMode : '';
  if (execMode === 'live' || execMode === 'live_authorized') return 'live';
  if (execMode === 'synthetic' || execMode === 'offline_fixture') return 'synthetic';
  return 'unknown';
}

const DEFAULT_FALLBACK_MAX_PAGES = 100;

interface MutableBucket {
  readonly scope: Omit<AdsSummaryBucket, 'rows' | 'impressions' | 'clicks' | 'spend'>;
  rows: number;
  entities: Set<string>;
  dupResolved: number;
  missingSpend: number;
  missingMetric: number;
  impSum: number; impHas: boolean;
  clkSum: number; clkHas: boolean;
  spdSum: number; spdHas: boolean;
  leadSum: number; leadHas: boolean;
  convSum: number; convHas: boolean;
  cvSum: number; cvHas: boolean;
}

function toBucket(b: MutableBucket): AdsSummaryBucket {
  const val = (has: boolean, sum: number): AdsSummaryMetric => (has ? sum : 'UNKNOWN');
  return {
    ...b.scope,
    rows: b.rows,
    distinctEntities: b.entities.size,
    ambiguousRows: b.dupResolved,
    duplicatePeriodsResolved: b.dupResolved,
    missingSpendRows: b.missingSpend,
    missingMetricRows: b.missingMetric,
    impressions: val(b.impHas, b.impSum),
    clicks: val(b.clkHas, b.clkSum),
    spend: b.scope.currency === 'UNKNOWN' ? 'UNKNOWN' : val(b.spdHas, b.spdSum),
    leads: val(b.leadHas, b.leadSum),
    conversions: val(b.convHas, b.convSum),
    conversionValue: val(b.cvHas, b.cvSum),
    nonAdditiveMetricsSkipped: b.rows > 1 ? ['reach', 'frequency'] : [],
  };
}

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
  const allRows: AdsReportingProjection[] = [];
  const cursors = new Set<string>();
  let after: string | undefined;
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
      if (!latestObservedAt || row.observedAt > latestObservedAt) latestObservedAt = row.observedAt;
      allRows.push(row);
    }
    if (page.nextCursor && (!page.items.length || cursors.has(page.nextCursor))) throw new Error('INVALID_REPORTING_CURSOR');
    after = page.nextCursor ?? undefined;
    if (after) cursors.add(after);
  } while (after);

  // Deduplicate duplicate periods by latest observedAt (and id tiebreaker)
  const sorted = [...allRows].sort((a, b) => b.observedAt.localeCompare(a.observedAt) || b.id.localeCompare(a.id));
  const seenPeriod = new Set<string>();
  const groups = new Map<string, MutableBucket>();
  const daily = new Map<string, MutableBucket>();
  const accounts = new Map<string, { id: string; provider: string }>();

  const ensure = (target: Map<string, MutableBucket>, key: string, scope: MutableBucket['scope']) => {
    let b = target.get(key);
    if (!b) {
      b = {
        scope, rows: 0, entities: new Set(), dupResolved: 0, missingSpend: 0, missingMetric: 0,
        impSum: 0, impHas: false, clkSum: 0, clkHas: false, spdSum: 0, spdHas: false,
        leadSum: 0, leadHas: false, convSum: 0, convHas: false, cvSum: 0, cvHas: false,
      };
      target.set(key, b);
    }
    return b;
  };

  for (const row of sorted) {
    accounts.set(JSON.stringify([row.provider, row.advertiserScope]), { id: row.advertiserScope, provider: row.provider });
    const currency = normalizeCurrency(row.currency);
    const level = String(row.dimensions.entityLevel ?? 'campaign');
    const origin = rowOrigin(row);
    const scope = {
      provider: row.provider,
      dataOrigin: origin,
      currency,
      units: row.units,
      timezone: row.accountTimezone,
      queryShape: row.queryShape,
      level,
      period: row.periodStart === row.periodEnd ? 'daily' : `${row.periodStart}/${row.periodEnd}`,
    };
    const key = JSON.stringify(scope);
    const dedupKey = JSON.stringify([row.provider, row.advertiserScope, level, row.nativeResourceId, row.periodStart, row.periodEnd, currency, row.accountTimezone]);
    const isDup = seenPeriod.has(dedupKey);
    seenPeriod.add(dedupKey);

    const imp = metric(row.latestMetrics.impressions);
    const clk = metric(row.latestMetrics.clicks);
    const spd = spend(row, currency);
    const lds = metric(row.latestMetrics.leads);
    const cnv = metric(row.latestMetrics.conversions ?? row.latestMetrics.conversion);
    const cval = metric(row.latestMetrics.conversion_value ?? row.latestMetrics.conversionsValue ?? row.latestMetrics.conversions_value ?? row.latestMetrics.total_complete_payment_value);

    const apply = (target: Map<string, MutableBucket>, groupKey: string) => {
      const b = ensure(target, groupKey, scope);
      if (isDup) { b.dupResolved += 1; return; }
      b.rows += 1;
      b.entities.add(row.nativeResourceId);
      if (spd === null) b.missingSpend += 1;
      if (imp === null || clk === null || spd === null) b.missingMetric += 1;
      if (imp !== null) { b.impSum += imp; b.impHas = true; }
      if (clk !== null) { b.clkSum += clk; b.clkHas = true; }
      if (spd !== null) { b.spdSum += spd; b.spdHas = true; }
      if (lds !== null) { b.leadSum += lds; b.leadHas = true; }
      if (cnv !== null) { b.convSum += cnv; b.convHas = true; }
      if (cval !== null) { b.cvSum += cval; b.cvHas = true; }
    };
    apply(groups, key);
    if (scope.period === 'daily') apply(daily, JSON.stringify([row.periodStart, key]));
  }

  return {
    scope: truncated ? 'bounded_partial' : 'full',
    summaryCoverage: truncated ? 'bounded_partial' : 'complete',
    truncated,
    scannedRows: allRows.length,
    totalRows: allRows.length,
    buckets: [...groups.values()].map(toBucket),
    dailyBuckets: [...daily].map(([key, b]) => ({ date: JSON.parse(key)[0] as string, ...toBucket(b) })),
    latestObservedAt,
    accounts: [...accounts.values()],
    completeness: 'UNKNOWN',
  };
}
