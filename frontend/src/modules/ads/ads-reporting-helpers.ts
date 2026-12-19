export const reportingProviders = {
  'google-ads': 'Google Ads',
  'meta-ads': 'Meta Ads',
  'tiktok-ads': 'TikTok Ads',
} as const;

export type ReportingProvider = keyof typeof reportingProviders;

export interface ReportingFilters {
  readonly provider?: ReportingProvider;
  readonly periodStart?: string;
  readonly periodEnd?: string;
}

export type AdsDataOrigin = 'live' | 'synthetic' | 'imported' | 'unknown';
export type AdsDataOriginFilter = 'live' | 'synthetic' | 'all';
export type AdsEntityLevel = 'campaign' | 'ad_set' | 'adgroup' | 'ad';
export type AdsEntitySortBy = 'spend' | 'impressions' | 'clicks' | 'leads' | 'periodEnd';

export interface AdsResolvedMetadata {
  readonly entityName?: string | null;
  readonly campaignName?: string | null;
  readonly campaignStatus?: string | null;
  readonly objective?: string | null;
  readonly campaignType?: string | null;
  readonly parentEntityId?: string | null;
}

export interface AdsReportingEntityItem {
  readonly provider: ReportingProvider; readonly advertiserScope: string; readonly entityLevel: AdsEntityLevel;
  readonly entityId: string; readonly nativeResourceId: string; readonly parentEntityId: string | null;
  readonly campaignId: string | null; readonly displayName: string | null; readonly metadataStatus: 'resolved' | 'unresolved';
  readonly status: string | null; readonly objective: string | null; readonly currency: string;
  readonly accountTimezone: string; readonly units: string; readonly queryShape: string; readonly dataOrigin: AdsDataOrigin;
  readonly dayCount: number; readonly minPeriodStart: string; readonly maxPeriodEnd: string;
  readonly spend: number | null; readonly exactSingleDaySpend?: string | null; readonly impressions: number | null; readonly clicks: number | null;
  readonly linkClicks?: number | null; readonly leads: number | null; readonly messagingStarted?: number | null; readonly conversions: number | null;
  readonly conversionValue: number | null; readonly ctr: number | null; readonly cpc: number | null;
  readonly cpm: number | null; readonly cpl: number | null; readonly roas: number | null;
  readonly reach?: number | null; readonly frequency?: number | null; readonly nonAdditiveMetricsSkipped?: readonly string[] | boolean;
}

export interface AdsReportingEntitiesResponse {
  readonly items: readonly AdsReportingEntityItem[]; readonly totalEntities: number; readonly totalObservations: number;
  readonly limit: number; readonly offset: number; readonly nextOffset: number | null;
  readonly attribution: 'UNKNOWN'; readonly revenue: 'UNKNOWN';
}

export interface AdsReportingRow {
  readonly id: string;
  readonly provider: ReportingProvider;
  readonly nativeResourceId: string;
  readonly advertiserScope?: string;
  readonly periodStart: string;
  readonly periodEnd: string;
  readonly period?: string;
  readonly accountTimezone: string;
  readonly currency: string;
  readonly units: string;
  readonly queryShape?: string;
  readonly dataOrigin?: AdsDataOrigin;
  readonly revision?: number;
  readonly observedAt?: string;
  readonly freshness?: 'current' | 'unknown';
  readonly completeness?: 'complete' | 'partial' | 'unknown';
  readonly dimensions: { readonly campaignName?: string; readonly entityLevel?: string };
  readonly provenance?: { readonly campaignName?: string; readonly campaignStatus?: string; readonly objective?: string; readonly campaignType?: string };
  readonly resolvedMetadata?: AdsResolvedMetadata;
  readonly latestMetrics: {
    readonly impressions?: string | number | null;
    readonly clicks?: string | number | null;
    readonly costMicros?: string | number | null;
    readonly cost_micros?: string | number | null;
    readonly spend?: string | number | null;
  };
}

export interface AdsBucketScope {
  readonly provider: ReportingProvider;
  readonly currency: string;
  readonly timezone: string;
  readonly units: string;
  readonly queryShape?: string;
  readonly level?: string;
  readonly period?: string;
  readonly dataOrigin?: AdsDataOrigin;
}

export interface AggregatedCampaignDisplayRow {
  readonly key: string;
  readonly provider: ReportingProvider;
  readonly nativeResourceId: string;
  readonly campaignName: string | null;
  readonly campaignStatus: string | null;
  readonly objective: string | null;
  readonly currency: string;
  readonly accountTimezone: string;
  readonly units: string;
  readonly periodStart: string;
  readonly periodEnd: string;
  readonly dayCount: number;
  readonly observationCount: number;
  readonly impressions: number | null;
  readonly clicks: number | null;
  readonly spend: number | null;
  readonly exactSingleDayRawSpend: string | null;
  readonly ctrPercent: number | null;
  readonly completeness: 'complete' | 'partial' | 'unknown';
}

export interface CurrencySpendTotal {
  readonly currency: string;
  readonly amount: number;
  readonly rowCount: number;
}

export interface AdsWorkspaceSummary {
  readonly rowCount: number;
  readonly totalImpressions: number | null;
  readonly totalClicks: number | null;
  readonly ctrPercent: number | null;
  readonly spendByCurrency: readonly CurrencySpendTotal[];
  readonly missingMetricsCount: number;
  readonly latestObservedAt: string | null;
  readonly latestPeriodEnd: string | null;
  readonly freshness: 'current' | 'unknown';
}

export interface ReportingAccountOption {
  readonly id: string;
  readonly label: string;
  readonly provider: ReportingProvider;
}

function toIsoDate(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function computeDatePresetRange(
  days: 7 | 30 | 90,
  referenceDate: Date = new Date(),
): { readonly periodStart: string; readonly periodEnd: string } {
  const endUtc = new Date(Date.UTC(referenceDate.getFullYear(), referenceDate.getMonth(), referenceDate.getDate()));
  const startUtc = new Date(endUtc.getTime() - (days - 1) * 86_400_000);
  return { periodStart: toIsoDate(startUtc), periodEnd: toIsoDate(endUtc) };
}

export function parseMetricNumber(raw: string | number | null | undefined): number | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}

export function resolveRowSpendAmount(row: AdsReportingRow): number | null {
  const directSpend = parseMetricNumber(row.latestMetrics.spend);
  if (directSpend !== null) return directSpend;
  const micros = parseMetricNumber(row.latestMetrics.costMicros ?? row.latestMetrics.cost_micros);
  if (micros === null) return null;
  const isMicrosUnit = row.units.toLowerCase().includes('micro') || row.latestMetrics.costMicros !== undefined || row.latestMetrics.cost_micros !== undefined;
  return isMicrosUnit ? micros / 1_000_000 : micros;
}

export function computeRowCtr(row: AdsReportingRow): number | null {
  const impressions = parseMetricNumber(row.latestMetrics.impressions);
  const clicks = parseMetricNumber(row.latestMetrics.clicks);
  if (impressions === null || clicks === null || impressions <= 0) return null;
  return (clicks / impressions) * 100;
}

export function resolveRowAccountKey(row: AdsReportingRow): string {
  const scope = (row.advertiserScope ?? '').trim();
  return scope || row.nativeResourceId;
}

export function listReportingAccounts(rows: readonly AdsReportingRow[]): readonly ReportingAccountOption[] {
  const seen = new Map<string, ReportingAccountOption>();
  for (const row of rows) {
    const id = resolveRowAccountKey(row);
    const key = `${row.provider}/${id}`;
    if (!id || seen.has(key)) continue;
    const providerName = reportingProviders[row.provider] ?? row.provider;
    seen.set(key, { id, label: `${providerName} · ${id}`, provider: row.provider });
  }
  return [...seen.values()].sort((a, b) => a.label.localeCompare(b.label, 'vi'));
}

export function filterReportingRows(
  rows: readonly AdsReportingRow[],
  query: { readonly accountId?: string; readonly keyword?: string },
): readonly AdsReportingRow[] {
  const accountId = (query.accountId ?? '').trim();
  const needle = (query.keyword ?? '').trim().toLocaleLowerCase('vi');
  if (!accountId && !needle) return rows;
  return rows.filter((row) => {
    if (accountId && resolveRowAccountKey(row) !== accountId) return false;
    if (!needle) return true;
    const haystack = [
      resolveCampaignDisplayName(row) ?? '',
      row.dimensions.entityLevel ?? '',
      row.nativeResourceId,
      row.advertiserScope ?? '',
      reportingProviders[row.provider] ?? row.provider,
      row.currency,
      row.periodStart,
      row.periodEnd,
    ].join(' ').toLocaleLowerCase('vi');
    return haystack.includes(needle);
  });
}

export function summarizeReportingRows(rows: readonly AdsReportingRow[]): AdsWorkspaceSummary {
  let impressionsSum = 0;
  let impressionsPresent = 0;
  let clicksSum = 0;
  let clicksPresent = 0;
  let missingMetricsCount = 0;
  let latestObservedAt: string | null = null;
  let latestPeriodEnd: string | null = null;
  let anyCurrentFreshness = false;
  const spendMap = new Map<string, { amount: number; rowCount: number }>();

  for (const row of rows) {
    const imp = parseMetricNumber(row.latestMetrics.impressions);
    const clk = parseMetricNumber(row.latestMetrics.clicks);
    const spend = resolveRowSpendAmount(row);
    if (imp !== null) { impressionsSum += imp; impressionsPresent += 1; } else { missingMetricsCount += 1; }
    if (clk !== null) { clicksSum += clk; clicksPresent += 1; } else { missingMetricsCount += 1; }

    const currency = (row.currency ?? '').trim().toUpperCase();
    if (spend !== null && currency && currency !== 'UNKNOWN') {
      const current = spendMap.get(currency) ?? { amount: 0, rowCount: 0 };
      current.amount += spend;
      current.rowCount += 1;
      spendMap.set(currency, current);
    } else {
      missingMetricsCount += 1;
    }

    if (row.observedAt && (!latestObservedAt || row.observedAt > latestObservedAt)) latestObservedAt = row.observedAt;
    if (row.periodEnd && (!latestPeriodEnd || row.periodEnd > latestPeriodEnd)) latestPeriodEnd = row.periodEnd;
    if (row.freshness === 'current') anyCurrentFreshness = true;
  }

  const totalImpressions = impressionsPresent > 0 ? impressionsSum : null;
  const totalClicks = clicksPresent > 0 ? clicksSum : null;
  const ctrPercent = totalImpressions !== null && totalImpressions > 0 && totalClicks !== null
    ? (totalClicks / totalImpressions) * 100
    : null;

  const spendByCurrency: CurrencySpendTotal[] = [...spendMap.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([currency, entry]) => ({ currency, amount: Number(entry.amount.toFixed(2)), rowCount: entry.rowCount }));

  return {
    rowCount: rows.length,
    totalImpressions,
    totalClicks,
    ctrPercent,
    spendByCurrency,
    missingMetricsCount,
    latestObservedAt,
    latestPeriodEnd,
    freshness: anyCurrentFreshness ? 'current' : 'unknown',
  };
}

const ZERO_DECIMAL_CURRENCIES = new Set(['VND', 'JPY', 'KRW', 'IDR']);

export function formatCurrencyAmount(amount: number, currency: string): string {
  const code = currency.trim().toUpperCase();
  if (!code || code === 'UNKNOWN') return 'Chưa rõ tiền tệ (UNKNOWN)';
  const fractionDigits = ZERO_DECIMAL_CURRENCIES.has(code) ? 0 : 2;
  const formatted = new Intl.NumberFormat('vi-VN', {
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
  }).format(amount);
  return `${formatted} ${code}`;
}

export function formatIntegerMetric(value: number): string {
  return new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 0 }).format(value);
}

function escapeCsvCell(raw: string | number | null | undefined): string {
  const text = raw === null || raw === undefined ? '' : String(raw);
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function resolveCampaignDisplayName(row: AdsReportingRow): string | null {
  const candidates = [
    row.resolvedMetadata?.entityName,
    row.resolvedMetadata?.campaignName,
    row.provenance?.campaignName,
    row.dimensions?.campaignName,
  ];
  for (const c of candidates) {
    const trimmed = typeof c === 'string' ? c.trim() : '';
    if (trimmed) return trimmed;
  }
  return null;
}

export function formatEntityLevelLabel(level?: string | null): string {
  const key = (level ?? '').trim().toLowerCase();
  if (key === 'campaign') return 'Chiến dịch';
  if (key === 'ad_set' || key === 'adset' || key === 'adgroup' || key === 'ad_group') return 'Nhóm quảng cáo';
  if (key === 'ad') return 'Quảng cáo';
  return level?.trim() || 'Không rõ cấp';
}

export function formatDataOriginLabel(origin?: string | null): string {
  if (origin === 'live') return 'Dữ liệu thật (Live)';
  if (origin === 'synthetic') return 'Dữ liệu mẫu (Synthetic)';
  return 'Tất cả nguồn';
}

export function chooseDefaultDataOrigin(buckets: readonly { readonly dataOrigin?: AdsDataOrigin }[]): AdsDataOriginFilter {
  if (buckets.length === 0) return 'live';
  const explicit = buckets.filter((b) => b.dataOrigin === 'live' || b.dataOrigin === 'synthetic');
  if (explicit.length === 0) return 'all';
  if (explicit.some((b) => b.dataOrigin === 'live')) return 'live';
  return 'synthetic';
}

function normalizeLevelKey(level?: string | null): string {
  const v = (level ?? '').trim().toLowerCase();
  if (v === 'adset' || v === 'ad_group' || v === 'adgroup') return 'ad_set';
  return v;
}

/**
 * ADS-01: Filters reporting rows to the exact active metric bucket scope so KPI cards,
 * trend chart, and table never mix currencies/providers/timezones/units/levels/periods/origins.
 */
export function filterRowsForBucket(
  rows: readonly AdsReportingRow[],
  bucket: AdsBucketScope | null | undefined,
): readonly AdsReportingRow[] {
  if (!bucket) return rows;
  const bucketLevel = normalizeLevelKey(bucket.level);
  return rows.filter((row) => {
    if (row.provider !== bucket.provider) return false;
    if (row.currency !== bucket.currency) return false;
    if (row.accountTimezone !== bucket.timezone) return false;
    if (row.units !== bucket.units) return false;
    if (bucket.queryShape && row.queryShape && row.queryShape !== bucket.queryShape) return false;
    if (bucketLevel && row.dimensions?.entityLevel && normalizeLevelKey(row.dimensions.entityLevel) !== bucketLevel) return false;
    if (bucket.period && row.period && row.period !== bucket.period) return false;
    if (bucket.dataOrigin && row.dataOrigin && row.dataOrigin !== bucket.dataOrigin) return false;
    return true;
  });
}

/**
 * ADS-02: Aggregates daily Ads observations into 1 canonical row per campaign within compatible
 * scope, deduplicating revised days by latest `observedAt` and computing weighted CTR.
 */
export function aggregateRowsByCampaign(rows: readonly AdsReportingRow[]): readonly AggregatedCampaignDisplayRow[] {
  const groups = new Map<string, AdsReportingRow[]>();
  for (const row of rows) {
    const key = `${row.provider}|${row.currency}|${row.accountTimezone}|${row.units}|${row.nativeResourceId}`;
    const list = groups.get(key);
    if (list) list.push(row);
    else groups.set(key, [row]);
  }
  const out: AggregatedCampaignDisplayRow[] = [];
  for (const [key, list] of groups.entries()) {
    const sample = list[0]!;
    const latestByPeriod = new Map<string, AdsReportingRow>();
    for (const row of list) {
      const pKey = `${row.periodStart}|${row.periodEnd}`;
      const existing = latestByPeriod.get(pKey);
      if (!existing || (row.observedAt ?? '') >= (existing.observedAt ?? '')) latestByPeriod.set(pKey, row);
    }
    const deduped = [...latestByPeriod.values()].sort((a, b) => a.periodStart.localeCompare(b.periodStart));
    let impressions: number | null = null;
    let clicks: number | null = null;
    let spend: number | null = null;
    let campaignName: string | null = null;
    let campaignStatus: string | null = null;
    let objective: string | null = null;
    let completeness: 'complete' | 'partial' | 'unknown' = 'unknown';

    for (const r of deduped) {
      campaignName = campaignName ?? resolveCampaignDisplayName(r);
      campaignStatus = campaignStatus ?? r.provenance?.campaignStatus?.trim() ?? null;
      objective = objective ?? r.provenance?.objective?.trim() ?? null;
      const imp = parseMetricNumber(r.latestMetrics.impressions);
      const clk = parseMetricNumber(r.latestMetrics.clicks);
      const sp = resolveRowSpendAmount(r);
      if (imp !== null) impressions = (impressions ?? 0) + imp;
      if (clk !== null) clicks = (clicks ?? 0) + clk;
      if (sp !== null) spend = (spend ?? 0) + sp;
      if (r.completeness === 'partial') completeness = 'partial';
    }
    const ctrPercent = impressions !== null && impressions > 0 && clicks !== null ? (clicks / impressions) * 100 : null;
    const singleRaw = deduped.length === 1 && typeof deduped[0]!.latestMetrics.spend === 'string' && deduped[0]!.latestMetrics.spend.trim()
      ? deduped[0]!.latestMetrics.spend.trim()
      : null;
    out.push({
      key,
      provider: sample.provider,
      nativeResourceId: sample.nativeResourceId,
      campaignName,
      campaignStatus,
      objective,
      currency: sample.currency,
      accountTimezone: sample.accountTimezone,
      units: sample.units,
      periodStart: deduped[0]!.periodStart,
      periodEnd: deduped[deduped.length - 1]!.periodEnd,
      dayCount: deduped.length,
      observationCount: list.length,
      impressions,
      clicks,
      spend,
      exactSingleDayRawSpend: singleRaw,
      ctrPercent,
      completeness,
    });
  }
  return out.sort((a, b) => (b.spend ?? -1) - (a.spend ?? -1) || a.nativeResourceId.localeCompare(b.nativeResourceId));
}

export function buildAdsReportingCsv(rows: readonly AdsReportingRow[]): string {
  const headers = [
    'Provider', 'AccountScope', 'NativeResourceId', 'CampaignName', 'EntityLevel',
    'PeriodStart', 'PeriodEnd', 'AccountTimezone', 'Currency', 'Units',
    'Impressions', 'Clicks', 'RawSpendOrCostMicros', 'NormalizedSpend', 'CTRPercent',
    'Revision', 'ObservedAt', 'SourceProvenance', 'Completeness',
  ];
  const lines = [headers.join(',')];
  for (const row of rows) {
    const rawSpend = row.latestMetrics.spend ?? row.latestMetrics.costMicros ?? row.latestMetrics.cost_micros ?? '';
    const normalizedSpend = resolveRowSpendAmount(row);
    const ctr = computeRowCtr(row);
    const values = [
      row.provider,
      row.advertiserScope ?? '',
      row.nativeResourceId,
      resolveCampaignDisplayName(row) ?? '',
      row.dimensions.entityLevel ?? '',
      row.periodStart,
      row.periodEnd,
      row.accountTimezone,
      row.currency,
      row.units,
      row.latestMetrics.impressions ?? 'UNKNOWN',
      row.latestMetrics.clicks ?? 'UNKNOWN',
      rawSpend === '' ? 'UNKNOWN' : rawSpend,
      normalizedSpend === null ? 'UNKNOWN' : normalizedSpend.toFixed(2),
      ctr === null ? 'UNKNOWN' : ctr.toFixed(2),
      row.revision ?? '',
      row.observedAt ?? '',
      `provider_reporting:${row.provider}`,
      (row.completeness ?? 'unknown').toUpperCase(),
    ];
    lines.push(values.map(escapeCsvCell).join(','));
  }
  return `\uFEFF${lines.join('\r\n')}`;
}
