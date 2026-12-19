import { useEffect, useMemo, useRef, useState } from 'react';
import { Clock, Download, ShieldCheck } from 'lucide-react';
import { PlatformLogo } from '@/components/PlatformLogo';
import { Button } from '@/components/ui/button';
import { StatusChip } from '@/design-system/components';
import type { CoverageItem } from '@/design-system/pdx-primitives';
import { northStart, useSession } from '@/providers/north-start';
import { AdsEntityReportingTable } from './AdsEntityReportingTable';
import { AdsKpiScopeCards } from './AdsKpiScopeCards';
import { AdsReportingControlBar, AdsScopeSelectorStrip } from './AdsReportingControlBar';
import { AdsTrendAndCoverageRow } from './AdsTrendAndCoverageRow';
import {
  aggregateRowsByCampaign, buildAdsReportingCsv, chooseDefaultDataOrigin, computeRowCtr,
  filterRowsForBucket, formatCurrencyAmount, formatDataOriginLabel, formatEntityLevelLabel,
  formatIntegerMetric, listReportingAccounts, reportingProviders, resolveCampaignDisplayName,
  resolveRowSpendAmount,
  type AdsDataOriginFilter, type AdsEntityLevel, type AdsEntitySortBy,
  type AdsReportingEntitiesResponse, type AdsReportingRow,
  type ReportingAccountOption, type ReportingFilters, type ReportingProvider,
} from './ads-reporting-helpers';
import { buildDailyTrendPlan, type AdsDailyBucket, type AdsMetricBucket } from './ads-scope-chart-plan';

export { reportingProviders, type ReportingAccountOption, type ReportingFilters, type ReportingProvider };

interface ServerAdsSummary {
  scope: 'full' | 'bounded_partial'; totalRows: number; buckets: AdsMetricBucket[];
  dailyBuckets: AdsDailyBucket[]; completeness: string; latestObservedAt: string | null;
  accounts: Array<{ id: string; provider: ReportingProvider }>;
  truncated?: boolean; scannedRows?: number;
}
type ReportingState =
  | { status: 'error' }
  | { status: 'ready'; rows: readonly AdsReportingRow[]; nextCursor: string | null; serverSummary?: ServerAdsSummary };
type ReportingPage = { items: AdsReportingRow[]; nextCursor?: string | null; summary?: ServerAdsSummary };

const missing = 'Chưa có dữ liệu';
const ENTITY_PAGE_LIMIT = 50;

function normalizeLevelParam(level?: string): AdsEntityLevel {
  const v = (level ?? '').trim().toLowerCase();
  if (v === 'ad_set' || v === 'adset' || v === 'adgroup' || v === 'ad_group') return 'ad_set';
  return v === 'ad' ? 'ad' : 'campaign';
}

function triggerCsvDownload(csv: string) {
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `north-start-ads-reporting-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export function DurableAdsReporting({
  filters, accountFilter = '', searchKeyword = '', onAccountsDiscovered,
}: {
  readonly filters: ReportingFilters; readonly accountFilter?: string; readonly searchKeyword?: string;
  readonly onAccountsDiscovered?: (accounts: readonly ReportingAccountOption[]) => void;
}) {
  const { generation } = useSession();
  const baseKey = JSON.stringify({ generation, filters, accountFilter, searchKeyword: searchKeyword.trim() });
  return (
    <ReportingRequest
      key={baseKey}
      filters={filters}
      accountFilter={accountFilter}
      searchKeyword={searchKeyword.trim()}
      filtered={Boolean(filters.provider || filters.periodStart || filters.periodEnd || accountFilter || searchKeyword.trim())}
      onAccountsDiscovered={onAccountsDiscovered}
    />
  );
}

function ReportingRequest({
  filters, accountFilter, searchKeyword, filtered, onAccountsDiscovered,
}: {
  readonly filters: ReportingFilters; readonly accountFilter: string; readonly searchKeyword: string;
  readonly filtered: boolean; readonly onAccountsDiscovered?: (accounts: readonly ReportingAccountOption[]) => void;
}) {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<ReportingState>();
  const [dataOrigin, setDataOrigin] = useState<AdsDataOriginFilter | 'auto'>('auto');
  const [autoResolvedOrigin, setAutoResolvedOrigin] = useState<AdsDataOriginFilter>('all');
  const [syntheticOnlyNotice, setSyntheticOnlyNotice] = useState(false);
  const [entityLevel, setEntityLevel] = useState<AdsEntityLevel>('campaign');
  const [lockedBucket, setLockedBucket] = useState<AdsMetricBucket | null>(null);
  const [bucketIndex, setBucketIndex] = useState(0);
  const [tableView, setTableView] = useState<'campaign' | 'daily'>('campaign');
  const [sortBy, setSortBy] = useState<AdsEntitySortBy>('spend');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [entityOffset, setEntityOffset] = useState(0);
  const [entitiesState, setEntitiesState] = useState<{
    readonly loading: boolean; readonly data: AdsReportingEntitiesResponse | null; readonly fallback: boolean;
  }>({ loading: true, data: null, fallback: false });
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadMoreError, setLoadMoreError] = useState(false);
  const [exportStatus, setExportStatus] = useState<'idle' | 'loading' | 'failed'>('idle');
  const exportRequest = useRef<AbortController | null>(null);
  const pageRequest = useRef<AbortController | null>(null);

  const effectiveOrigin: AdsDataOriginFilter = dataOrigin === 'auto' ? autoResolvedOrigin : dataOrigin;
  const matchKpiScope = lockedBucket !== null;

  const reportingPath = useMemo(() => {
    const params = new URLSearchParams({
      summary: 'full',
      entityLevel: lockedBucket ? normalizeLevelParam(lockedBucket.level) : entityLevel,
    });
    const effProvider = lockedBucket?.provider ?? filters.provider;
    if (effProvider) params.set('provider', effProvider);
    if (filters.periodStart) params.set('periodStart', filters.periodStart);
    if (filters.periodEnd) params.set('periodEnd', filters.periodEnd);
    if (accountFilter) params.set('advertiserScope', accountFilter);
    if (searchKeyword) params.set('campaignSearch', searchKeyword);
    if (dataOrigin !== 'auto') params.set('dataOrigin', dataOrigin);
    if (lockedBucket) {
      params.set('currency', lockedBucket.currency);
      params.set('timezone', lockedBucket.timezone);
      params.set('queryShape', lockedBucket.queryShape);
      if (lockedBucket.dataOrigin) params.set('dataOrigin', lockedBucket.dataOrigin);
    }
    return `/v1/ads/reporting?${params.toString()}`;
  }, [filters, accountFilter, searchKeyword, dataOrigin, entityLevel, lockedBucket]);

  useEffect(() => {
    const controller = new AbortController();
    void northStart.request<ReportingPage>(reportingPath, { signal: controller.signal }).then((data) => {
      if (!Array.isArray(data.items)) throw new Error('INVALID_REPORTING_RESPONSE');
      if (controller.signal.aborted) return;
      const summaryBuckets = data.summary?.buckets ?? [];
      if (dataOrigin === 'auto' && summaryBuckets.length > 0) {
        const chosen = chooseDefaultDataOrigin(summaryBuckets);
        setAutoResolvedOrigin(chosen);
        setSyntheticOnlyNotice(chosen === 'synthetic');
      } else if (dataOrigin !== 'auto') {
        setSyntheticOnlyNotice(false);
      }
      setState({ status: 'ready', rows: data.items, nextCursor: data.nextCursor ?? null, serverSummary: data.summary });
      if (!searchKeyword && !accountFilter) {
        onAccountsDiscovered?.(
          data.summary?.accounts?.map((a) => ({ ...a, label: `${reportingProviders[a.provider]} · ${a.id}` }))
          ?? listReportingAccounts(data.items),
        );
      }
    }).catch(() => {
      if (!controller.signal.aborted) setState({ status: 'error' });
    });
    return () => {
      controller.abort();
      pageRequest.current?.abort();
      exportRequest.current?.abort();
    };
  }, [attempt, reportingPath, dataOrigin, searchKeyword, accountFilter, onAccountsDiscovered]);

  const entitiesPath = useMemo(() => {
    const params = new URLSearchParams({
      entityLevel: lockedBucket ? normalizeLevelParam(lockedBucket.level) : entityLevel,
      dataOrigin: lockedBucket?.dataOrigin ?? effectiveOrigin,
      sortBy, sortDir, limit: String(ENTITY_PAGE_LIMIT), offset: String(entityOffset),
    });
    const effProvider = lockedBucket?.provider ?? filters.provider;
    if (effProvider) params.set('provider', effProvider);
    if (filters.periodStart) params.set('periodStart', filters.periodStart);
    if (filters.periodEnd) params.set('periodEnd', filters.periodEnd);
    if (accountFilter) params.set('advertiserScope', accountFilter);
    if (searchKeyword) params.set('campaignSearch', searchKeyword);
    if (lockedBucket) {
      params.set('currency', lockedBucket.currency);
      params.set('timezone', lockedBucket.timezone);
      params.set('queryShape', lockedBucket.queryShape);
    }
    return `/v1/ads/reporting/entities?${params.toString()}`;
  }, [filters, accountFilter, searchKeyword, entityLevel, effectiveOrigin, lockedBucket, sortBy, sortDir, entityOffset]);

  useEffect(() => {
    if (tableView !== 'campaign') return;
    const controller = new AbortController();
    setEntitiesState((prev) => ({ ...prev, loading: true }));
    void northStart.request<AdsReportingEntitiesResponse>(entitiesPath, { signal: controller.signal, redirectOnForbidden: false })
      .then((res) => {
        if (controller.signal.aborted) return;
        setEntitiesState(res && Array.isArray(res.items) ? { loading: false, data: res, fallback: false } : { loading: false, data: null, fallback: true });
      })
      .catch(() => {
        if (!controller.signal.aborted) setEntitiesState({ loading: false, data: null, fallback: true });
      });
    return () => controller.abort();
  }, [entitiesPath, tableView, attempt]);

  const visibleRows = state?.status === 'ready' ? state.rows : [];
  const serverSummary = state?.status === 'ready' ? state.serverSummary : undefined;
  const allBuckets = serverSummary?.buckets ?? [];
  const originFilteredBuckets = useMemo(() => {
    if (effectiveOrigin === 'all' || lockedBucket) return allBuckets;
    const matched = allBuckets.filter((b) => !b.dataOrigin || b.dataOrigin === effectiveOrigin);
    return matched.length > 0 ? matched : allBuckets;
  }, [allBuckets, effectiveOrigin, lockedBucket]);

  const safeBucketIndex = Math.min(bucketIndex, Math.max(0, originFilteredBuckets.length - 1));
  const activeBucket = lockedBucket ?? originFilteredBuckets[safeBucketIndex];

  const scopedRows = useMemo(() => {
    const base = effectiveOrigin === 'all' ? visibleRows : visibleRows.filter((r) => !r.dataOrigin || r.dataOrigin === effectiveOrigin);
    return lockedBucket ? filterRowsForBucket(base, lockedBucket) : base;
  }, [visibleRows, effectiveOrigin, lockedBucket]);

  const fallbackCampaigns = useMemo(() => aggregateRowsByCampaign(scopedRows), [scopedRows]);
  const trendPlan = useMemo(
    () => buildDailyTrendPlan(originFilteredBuckets, serverSummary?.dailyBuckets ?? [], matchKpiScope, activeBucket),
    [originFilteredBuckets, serverSummary?.dailyBuckets, matchKpiScope, activeBucket],
  );
  const activeScopeId = trendPlan.activeScopeId;

  function lockToBucket(b: AdsMetricBucket, idx: number) {
    setBucketIndex(idx); setLockedBucket(b); setEntityLevel(normalizeLevelParam(b.level));
    if (b.dataOrigin) setDataOrigin(b.dataOrigin === 'live' || b.dataOrigin === 'synthetic' ? b.dataOrigin : 'all');
    setEntityOffset(0);
  }
  function unlockBucket() { setLockedBucket(null); setBucketIndex(0); setEntityOffset(0); }

  async function loadMore() {
    if (state?.status !== 'ready' || !state.nextCursor || pageRequest.current) return;
    const controller = new AbortController();
    pageRequest.current = controller; setLoadingMore(true); setLoadMoreError(false);
    const sep = reportingPath.includes('?') ? '&' : '?';
    try {
      const page = await northStart.request<ReportingPage>(reportingPath + sep + new URLSearchParams({ after: state.nextCursor }), { signal: controller.signal });
      if (controller.signal.aborted) return;
      if (!Array.isArray(page.items)) throw new Error('INVALID_REPORTING_RESPONSE');
      setState({ status: 'ready', rows: [...state.rows, ...page.items], nextCursor: page.nextCursor ?? null, serverSummary: page.summary ?? state.serverSummary });
    } catch { if (!controller.signal.aborted) setLoadMoreError(true); }
    finally { pageRequest.current = null; if (!controller.signal.aborted) setLoadingMore(false); }
  }

  async function exportCsv() {
    if (state?.status !== 'ready' || exportRequest.current) return;
    const controller = new AbortController();
    exportRequest.current = controller; setExportStatus('loading');
    try {
      const rows: AdsReportingRow[] = []; const seen = new Set<string>();
      const base = new URL(reportingPath, window.location.origin); base.searchParams.delete('summary');
      let cursor: string | null = null;
      do {
        if (cursor) base.searchParams.set('after', cursor);
        const page: ReportingPage = await northStart.request(base.pathname + base.search, { signal: controller.signal });
        if (controller.signal.aborted) return;
        rows.push(...page.items); cursor = page.nextCursor ?? null;
        if (cursor && (!page.items.length || seen.has(cursor))) throw new Error('INVALID_REPORTING_CURSOR');
        if (cursor) seen.add(cursor);
      } while (cursor);
      triggerCsvDownload(buildAdsReportingCsv(lockedBucket ? filterRowsForBucket(rows, lockedBucket) : rows));
      setExportStatus('idle');
    } catch { if (!controller.signal.aborted) setExportStatus('failed'); }
    finally { exportRequest.current = null; }
  }

  const coverageItems: CoverageItem[] = [
    { key: 'scope', label: 'Bản ghi trong phạm vi lọc', statusLabel: entitiesState.data ? `${formatIntegerMetric(entitiesState.data.totalEntities)} thực thể / ${formatIntegerMetric(entitiesState.data.totalObservations)} ngày` : String(serverSummary?.totalRows ?? scopedRows.length), tone: 'neutral' },
    { key: 'origin', label: 'Nguồn dữ liệu đang xem', statusLabel: formatDataOriginLabel(effectiveOrigin), tone: effectiveOrigin === 'live' ? 'success' : 'warning' },
    { key: 'coverage', label: 'Độ phủ so với nguồn', statusLabel: 'UNKNOWN (chưa đối soát)', tone: 'warning' },
  ];
  const hasAnyData = visibleRows.length > 0 || (entitiesState.data?.items.length ?? 0) > 0;

  return (
    <div className="space-y-2" data-testid="ads-reporting">
      <AdsReportingControlBar
        effectiveOrigin={effectiveOrigin}
        entityLevel={entityLevel}
        syntheticOnlyNotice={syntheticOnlyNotice}
        onChangeOrigin={(next) => { setDataOrigin(next); setLockedBucket(null); setBucketIndex(0); setEntityOffset(0); }}
        onChangeLevel={(next) => { setEntityLevel(next); setLockedBucket(null); setEntityOffset(0); }}
      />

      {!state && <div role="status" data-testid="ads-reporting-loading" className="rounded-xl border border-border bg-card p-6 text-sm text-muted-foreground">Đang tải báo cáo chiến dịch…</div>}

      {state?.status === 'error' && (
        <div className="space-y-3 rounded-xl border border-rose-200 bg-card p-5">
          <p role="alert" data-testid="ads-reporting-error" className="text-sm text-destructive">Không tải được báo cáo chiến dịch.</p>
          <Button type="button" variant="outline" size="sm" onClick={() => { setState(undefined); setAttempt((n) => n + 1); }}>Tải lại</Button>
        </div>
      )}

      {state?.status === 'ready' && !hasAnyData && (
        <div className="rounded-xl border border-border bg-card p-6">
          <p role="status" data-testid="ads-reporting-empty" className="text-sm text-muted-foreground">
            {state.nextCursor ? 'Chưa có báo cáo phù hợp trong các bản ghi đã tải.' : filtered ? 'Không có báo cáo phù hợp. Hãy điều chỉnh bộ lọc.' : 'Workspace chưa có báo cáo chiến dịch.'}
          </p>
        </div>
      )}

      {state?.status === 'ready' && hasAnyData && (
        <>
          <AdsScopeSelectorStrip
            buckets={originFilteredBuckets}
            safeBucketIndex={safeBucketIndex}
            matchKpiScope={matchKpiScope}
            onSelectIndex={(idx) => { setBucketIndex(idx); if (lockedBucket && originFilteredBuckets[idx]) lockToBucket(originFilteredBuckets[idx]!, idx); }}
            onToggleLock={() => (lockedBucket ? unlockBucket() : activeBucket && lockToBucket(activeBucket, safeBucketIndex))}
            onReset={unlockBucket}
          />

          <AdsKpiScopeCards
            buckets={originFilteredBuckets}
            activeBucket={activeBucket}
            matchKpiScope={matchKpiScope}
            activeScopeId={activeScopeId}
            onSelectBucket={lockToBucket}
          />

          <section className="space-y-2.5 rounded-xl border border-border bg-card p-3 shadow-xs" aria-labelledby="ads-reporting-title">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="space-y-1">
                <h2 id="ads-reporting-title" className="text-base font-semibold text-[#17233B]">Báo cáo {formatEntityLevelLabel(entityLevel).toLowerCase()}</h2>
                <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground" data-testid="ads-provenance-strip">
                  <span className="inline-flex items-center gap-1 rounded-full border border-border bg-muted/40 px-2 py-0.5 font-medium text-foreground">
                    <ShieldCheck className="size-3.5 text-emerald-600" aria-hidden="true" />{formatDataOriginLabel(effectiveOrigin)} (chỉ đọc)
                  </span>
                  <span className="inline-flex items-center gap-1 rounded-full border border-border bg-muted/40 px-2 py-0.5">
                    <Clock className="size-3.5" aria-hidden="true" />{serverSummary?.latestObservedAt?.slice(0, 10) ?? 'Độ mới chưa xác định'}
                  </span>
                  <span data-testid="ads-reporting-scope" className="text-xs text-muted-foreground">
                    {entitiesState.data
                      ? `${formatIntegerMetric(entitiesState.data.totalEntities)} thực thể · tổng hợp từ ${formatIntegerMetric(entitiesState.data.totalObservations)} bản ghi ngày.`
                      : `Hiển thị ${fallbackCampaigns.length} chiến dịch (${scopedRows.length}/${state.rows.length} bản ghi đã tải).`}
                  </span>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex rounded-lg border border-border bg-muted/30 p-0.5 text-xs" role="group" aria-label="Chế độ xem bảng chiến dịch">
                  <button type="button" onClick={() => setTableView('campaign')} aria-pressed={tableView === 'campaign'} data-testid="ads-view-campaign-btn" className={`rounded-md px-2.5 py-1 font-medium ${tableView === 'campaign' ? 'bg-white text-[#2457D6] shadow-xs' : 'text-muted-foreground hover:text-foreground'}`}>
                    Theo {formatEntityLevelLabel(entityLevel).toLowerCase()} ({entitiesState.data ? formatIntegerMetric(entitiesState.data.totalEntities) : fallbackCampaigns.length})
                  </button>
                  <button type="button" onClick={() => setTableView('daily')} aria-pressed={tableView === 'daily'} data-testid="ads-view-daily-btn" className={`rounded-md px-2.5 py-1 font-medium ${tableView === 'daily' ? 'bg-white text-[#2457D6] shadow-xs' : 'text-muted-foreground hover:text-foreground'}`}>
                    Theo ngày ({scopedRows.length})
                  </button>
                </div>
                <Button type="button" variant="outline" size="sm" className="h-8 text-xs" disabled={scopedRows.length === 0 || exportStatus === 'loading'} onClick={() => void exportCsv()} data-testid="ads-export-csv-btn">
                  <Download className="mr-1.5 size-3.5" aria-hidden="true" />{exportStatus === 'loading' ? 'Đang xuất…' : 'Xuất toàn phạm vi (CSV)'}
                </Button>
              </div>
            </div>

            {exportStatus === 'failed' && <p role="alert" className="text-xs text-destructive">Xuất chưa hoàn tất. Hãy thử lại.</p>}

            {tableView === 'campaign' ? (
              <AdsEntityReportingTable
                serverEntities={entitiesState.fallback ? null : entitiesState.data}
                fallbackCampaigns={fallbackCampaigns}
                loading={entitiesState.loading && !entitiesState.fallback}
                sortBy={sortBy}
                sortDir={sortDir}
                onToggleSort={(col) => { if (sortBy === col) setSortDir((d) => (d === 'desc' ? 'asc' : 'desc')); else { setSortBy(col); setSortDir('desc'); } setEntityOffset(0); }}
                onChangeOffset={setEntityOffset}
              />
            ) : (
              <>
                <div className="overflow-x-auto rounded-lg border border-border" role="region" aria-label="Bảng số liệu theo ngày" tabIndex={0}>
                  <table className="w-full text-left text-sm">
                    <thead className="bg-muted/40 text-xs text-muted-foreground">
                      <tr>
                        {['Chiến dịch', 'Nền tảng', 'Kỳ báo cáo', 'Lượt hiển thị', 'Lượt nhấp', 'CTR', 'Chi tiêu', 'Độ phủ'].map((name) => (
                          <th key={name} scope="col" className="px-2.5 py-2 font-medium">{name}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/70">
                      {scopedRows.map((row) => {
                        const ctr = computeRowCtr(row);
                        const amount = resolveRowSpendAmount(row);
                        const rawSpend = typeof row.latestMetrics.spend === 'string' && row.latestMetrics.spend.trim() ? row.latestMetrics.spend.trim() : null;
                        const spendDisplay = rawSpend ?? (amount === null ? missing : formatCurrencyAmount(amount, row.currency));
                        const displayName = resolveCampaignDisplayName(row);
                        const coverage = row.completeness === 'complete' ? 'Ghi nhận đầy đủ (chưa đối soát)' : row.completeness === 'partial' ? 'Một phần' : 'Chưa xác định';
                        return (
                          <tr key={row.id} className="hover:bg-muted/20" data-testid="ads-daily-observation-row">
                            <td className="px-2.5 py-2">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className={displayName ? 'font-medium text-[#17233B]' : 'font-medium text-amber-900'}>{displayName ?? 'Chưa có tên từ nền tảng'}</span>
                                {typeof row.revision === 'number' && row.revision > 0 && (
                                  <span className="rounded border border-teal-200 bg-teal-50 px-1.5 py-0.5 font-mono text-[10px] text-teal-800">Rev {row.revision}</span>
                                )}
                              </div>
                              <p className="font-mono text-[11px] text-muted-foreground">{row.nativeResourceId}</p>
                              <p className="font-mono text-[10px] text-muted-foreground">{row.currency} / {row.units}</p>
                            </td>
                            <td className="whitespace-nowrap px-2.5 py-2 text-xs">
                              <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                                <PlatformLogo platform={row.provider} size="sm" /><span>{reportingProviders[row.provider] ?? row.provider}</span>
                              </span>
                            </td>
                            <td className="whitespace-nowrap px-2.5 py-2 text-xs text-muted-foreground">
                              <div>{row.periodStart} – {row.periodEnd}</div><div className="font-mono text-[10px]">{row.accountTimezone}</div>
                            </td>
                            <td className="px-2.5 py-2 font-mono text-xs tabular-nums">{typeof row.latestMetrics.impressions === 'number' ? formatIntegerMetric(row.latestMetrics.impressions) : (row.latestMetrics.impressions ?? missing)}</td>
                            <td className="px-2.5 py-2 font-mono text-xs tabular-nums">{typeof row.latestMetrics.clicks === 'number' ? formatIntegerMetric(row.latestMetrics.clicks) : (row.latestMetrics.clicks ?? missing)}</td>
                            <td className="px-2.5 py-2 font-mono text-xs tabular-nums text-muted-foreground">{ctr !== null ? `${ctr.toFixed(2)}%` : missing}</td>
                            <td className="px-2.5 py-2 font-mono text-xs font-semibold tabular-nums text-[#17233B]">
                              <span title={String(row.latestMetrics.spend ?? row.latestMetrics.costMicros ?? row.latestMetrics.cost_micros ?? missing)}>{spendDisplay}</span>
                            </td>
                            <td className="px-2.5 py-2"><StatusChip label={coverage} tone="warning" dot={false} /></td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                {state.nextCursor && (
                  <div className="flex flex-wrap items-center gap-3 pt-1">
                    <Button type="button" variant="outline" size="sm" disabled={loadingMore} onClick={() => void loadMore()}>{loadingMore ? 'Đang tải thêm…' : 'Tải thêm bản ghi'}</Button>
                    {loadMoreError && <p role="alert" className="text-xs text-destructive">Không tải được trang tiếp theo. Hãy thử lại.</p>}
                  </div>
                )}
              </>
            )}
          </section>

          <AdsTrendAndCoverageRow
            trendPlan={trendPlan}
            bucketCount={originFilteredBuckets.length}
            activeCurrency={activeBucket?.currency ?? 'UNKNOWN'}
            activeScopeId={activeScopeId}
            coverageItems={coverageItems}
            latestObservedAt={serverSummary?.latestObservedAt ?? null}
            missingLabel={missing}
          />
        </>
      )}
    </div>
  );
}
