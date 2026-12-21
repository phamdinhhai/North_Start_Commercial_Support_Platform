import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronRight, Clock, Download, PlugZap, ShieldCheck } from 'lucide-react';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import type { CoverageItem } from '@/design-system/pdx-primitives';
import { northStart, useSession } from '@/providers/north-start';
import { AdsDailyObservationsTable } from './AdsDailyObservationsTable';
import { AdsEntityReportingTable } from './AdsEntityReportingTable';
import { AdsKpiScopeCards } from './AdsKpiScopeCards';
import { AdsReportingControlBar, AdsScopeSelectorStrip } from './AdsReportingControlBar';
import { AdsTrendAndCoverageRow } from './AdsTrendAndCoverageRow';
import {
  aggregateRowsByCampaign, buildAdsReportingCsv, chooseDefaultDataOrigin,
  filterRowsForBucket, formatDataOriginLabel, formatEntityLevelLabel,
  formatIntegerMetric, listReportingAccounts, reportingProviders,
  type AdsDataOriginFilter, type AdsEntityLevel, type AdsEntitySortBy,
  type AdsReportingEntitiesResponse, type AdsReportingEntityItem, type AdsReportingRow,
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
interface DrillCrumb { readonly level: AdsEntityLevel; readonly entityId: string; readonly label: string }

const missing = 'Chưa có dữ liệu';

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
  filters, accountFilter = '', searchKeyword = '', onAccountsDiscovered, onResetFilters,
}: {
  readonly filters: ReportingFilters; readonly accountFilter?: string; readonly searchKeyword?: string;
  readonly onAccountsDiscovered?: (accounts: readonly ReportingAccountOption[]) => void;
  readonly onResetFilters?: () => void;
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
      onResetFilters={onResetFilters}
    />
  );
}

function ReportingRequest({
  filters, accountFilter, searchKeyword, filtered, onAccountsDiscovered, onResetFilters,
}: {
  readonly filters: ReportingFilters; readonly accountFilter: string; readonly searchKeyword: string;
  readonly filtered: boolean; readonly onAccountsDiscovered?: (accounts: readonly ReportingAccountOption[]) => void;
  readonly onResetFilters?: () => void;
}) {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<ReportingState>();
  const [dataOrigin, setDataOrigin] = useState<AdsDataOriginFilter | 'auto'>('auto');
  const [autoResolvedOrigin, setAutoResolvedOrigin] = useState<AdsDataOriginFilter>('all');
  const [syntheticOnlyNotice, setSyntheticOnlyNotice] = useState(false);
  const [entityLevel, setEntityLevel] = useState<AdsEntityLevel>('campaign');
  const [drillTrail, setDrillTrail] = useState<readonly DrillCrumb[]>([]);
  const [lockedBucket, setLockedBucket] = useState<AdsMetricBucket | null>(null);
  const [bucketIndex, setBucketIndex] = useState(0);
  const [tableView, setTableView] = useState<'campaign' | 'daily'>('campaign');
  const [sortBy, setSortBy] = useState<AdsEntitySortBy>('spend');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [entityLimit, setEntityLimit] = useState(50);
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
  const activeParentId = drillTrail.length > 0 ? drillTrail[drillTrail.length - 1]!.entityId : '';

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
      sortBy, sortDir, limit: String(entityLimit), offset: String(entityOffset),
    });
    const effProvider = lockedBucket?.provider ?? filters.provider;
    if (effProvider) params.set('provider', effProvider);
    if (filters.periodStart) params.set('periodStart', filters.periodStart);
    if (filters.periodEnd) params.set('periodEnd', filters.periodEnd);
    if (accountFilter) params.set('advertiserScope', accountFilter);
    if (searchKeyword) params.set('campaignSearch', searchKeyword);
    if (activeParentId) params.set('parentEntityId', activeParentId);
    if (lockedBucket) {
      params.set('currency', lockedBucket.currency);
      params.set('timezone', lockedBucket.timezone);
      params.set('queryShape', lockedBucket.queryShape);
    }
    return `/v1/ads/reporting/entities?${params.toString()}`;
  }, [filters, accountFilter, searchKeyword, entityLevel, effectiveOrigin, lockedBucket, sortBy, sortDir, entityLimit, entityOffset, activeParentId]);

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
    setBucketIndex(idx); setLockedBucket(b); setEntityLevel(normalizeLevelParam(b.level)); setDrillTrail([]);
    if (b.dataOrigin) setDataOrigin(b.dataOrigin === 'live' || b.dataOrigin === 'synthetic' ? b.dataOrigin : 'all');
    setEntityOffset(0);
  }
  function unlockBucket() { setLockedBucket(null); setBucketIndex(0); setDrillTrail([]); setEntityOffset(0); }

  function handleDrillDown(item: AdsReportingEntityItem) {
    const nextLevel: AdsEntityLevel = item.entityLevel === 'campaign' ? 'ad_set' : 'ad';
    setLockedBucket(null);
    setDrillTrail((prev) => [...prev, { level: item.entityLevel, entityId: item.entityId, label: item.displayName?.trim() || item.entityId }]);
    setEntityLevel(nextLevel);
    setEntityOffset(0);
  }

  function jumpToDrillIndex(idx: number) {
    setLockedBucket(null);
    if (idx < 0) {
      setDrillTrail([]);
      setEntityLevel('campaign');
    } else {
      const nextTrail = drillTrail.slice(0, idx + 1);
      setDrillTrail(nextTrail);
      setEntityLevel(nextTrail.length === 1 ? 'ad_set' : 'ad');
    }
    setEntityOffset(0);
  }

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
    <div className="space-y-2.5" data-testid="ads-reporting">
      <AdsReportingControlBar
        effectiveOrigin={effectiveOrigin}
        entityLevel={entityLevel}
        syntheticOnlyNotice={syntheticOnlyNotice}
        onChangeOrigin={(next) => { setDataOrigin(next); setLockedBucket(null); setDrillTrail([]); setBucketIndex(0); setEntityOffset(0); }}
        onChangeLevel={(next) => { setEntityLevel(next); setLockedBucket(null); setDrillTrail([]); setEntityOffset(0); }}
      />

      {!state && <div role="status" data-testid="ads-reporting-loading" className="rounded-xl border border-border bg-card p-6 text-sm text-muted-foreground">Đang tải báo cáo chiến dịch…</div>}

      {state?.status === 'error' && (
        <div className="space-y-3 rounded-xl border border-rose-200 bg-card p-5">
          <p role="alert" data-testid="ads-reporting-error" className="text-sm text-destructive">Không tải được báo cáo chiến dịch.</p>
          <Button type="button" variant="outline" size="sm" onClick={() => { setState(undefined); setAttempt((n) => n + 1); }}>Tải lại</Button>
        </div>
      )}

      {state?.status === 'ready' && !hasAnyData && (
        <div className="flex flex-col items-center justify-center gap-2.5 rounded-xl border border-dashed border-slate-300 bg-card px-6 py-10 text-center">
          <div className="flex size-10 items-center justify-center rounded-full bg-slate-100 text-slate-500">
            <PlugZap className="size-5" aria-hidden="true" />
          </div>
          <p role="status" data-testid="ads-reporting-empty" className="text-sm font-semibold text-[#17233B]">
            {state.nextCursor ? 'Chưa có báo cáo phù hợp trong các bản ghi đã tải.' : filtered ? 'Không có báo cáo phù hợp bộ lọc hiện tại.' : 'Workspace chưa có báo cáo chiến dịch.'}
          </p>
          <p className="max-w-lg text-xs text-muted-foreground">
            {filtered
              ? 'Thử mở rộng khoảng thời gian, chuyển nguồn dữ liệu (Live / Synthetic / Tất cả) hoặc đặt lại bộ lọc.'
              : 'Kết nối tài khoản Meta Ads, TikTok Ads hoặc Google Ads tại Trung tâm tích hợp để kéo dữ liệu chi tiêu, lượt hiển thị, nhấp chuột và phân cấp quảng cáo.'}
          </p>
          <div className="mt-1 flex flex-wrap items-center justify-center gap-2">
            {filtered && onResetFilters && (
              <Button type="button" size="sm" variant="outline" onClick={onResetFilters}>Đặt lại bộ lọc</Button>
            )}
            {effectiveOrigin !== 'all' && (
              <Button type="button" size="sm" variant="outline" onClick={() => setDataOrigin('all')}>Xem tất cả nguồn dữ liệu</Button>
            )}
            <Link
              to="/integrations"
              className="inline-flex h-8 items-center rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground hover:bg-primary/90"
            >
              Kết nối nguồn quảng cáo
            </Link>
          </div>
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

          <section className="space-y-2 rounded-xl border border-border bg-card px-3 py-2.5 shadow-2xs" aria-labelledby="ads-reporting-title">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <h2 id="ads-reporting-title" className="text-sm font-semibold text-[#17233B]">Báo cáo {formatEntityLevelLabel(entityLevel).toLowerCase()}</h2>
                <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground" data-testid="ads-provenance-strip">
                  <span className="inline-flex items-center gap-1 rounded-full border border-border bg-muted/40 px-2 py-0.5 font-medium text-foreground">
                    <ShieldCheck className="size-3 text-emerald-600" aria-hidden="true" />{formatDataOriginLabel(effectiveOrigin)} (chỉ đọc)
                  </span>
                  <span className="inline-flex items-center gap-1 rounded-full border border-border bg-muted/40 px-2 py-0.5">
                    <Clock className="size-3" aria-hidden="true" />{serverSummary?.latestObservedAt?.slice(0, 10) ?? 'Độ mới chưa xác định'}
                  </span>
                  <span data-testid="ads-reporting-scope" className="text-[11px] text-muted-foreground">
                    {entitiesState.data
                      ? `${formatIntegerMetric(entitiesState.data.totalEntities)} thực thể · ${formatIntegerMetric(entitiesState.data.totalObservations)} bản ghi ngày`
                      : `${fallbackCampaigns.length} chiến dịch (${scopedRows.length}/${state.rows.length})`}
                  </span>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <div className="inline-flex rounded-lg border border-border bg-muted/30 p-0.5 text-xs" role="group" aria-label="Chế độ xem bảng chiến dịch">
                  <button type="button" onClick={() => setTableView('campaign')} aria-pressed={tableView === 'campaign'} data-testid="ads-view-campaign-btn" className={`rounded-md px-2 py-0.5 font-medium ${tableView === 'campaign' ? 'bg-white text-[#2457D6] shadow-2xs' : 'text-muted-foreground hover:text-foreground'}`}>
                    Theo {formatEntityLevelLabel(entityLevel).toLowerCase()} ({entitiesState.data ? formatIntegerMetric(entitiesState.data.totalEntities) : fallbackCampaigns.length})
                  </button>
                  <button type="button" onClick={() => setTableView('daily')} aria-pressed={tableView === 'daily'} data-testid="ads-view-daily-btn" className={`rounded-md px-2 py-0.5 font-medium ${tableView === 'daily' ? 'bg-white text-[#2457D6] shadow-2xs' : 'text-muted-foreground hover:text-foreground'}`}>
                    Theo ngày ({scopedRows.length})
                  </button>
                </div>
                <Button type="button" variant="outline" size="sm" className="h-7 px-2 text-xs" disabled={scopedRows.length === 0 || exportStatus === 'loading'} onClick={() => void exportCsv()} data-testid="ads-export-csv-btn">
                  <Download className="mr-1 size-3" aria-hidden="true" />{exportStatus === 'loading' ? 'Đang xuất…' : 'Xuất CSV'}
                </Button>
              </div>
            </div>

            {drillTrail.length > 0 && (
              <nav aria-label="Đường dẫn phân cấp quảng cáo" className="flex flex-wrap items-center gap-1 rounded-lg border border-[#2457D6]/20 bg-[#EEF4FF]/60 px-2.5 py-1 text-xs" data-testid="ads-drill-breadcrumb">
                <button type="button" onClick={() => jumpToDrillIndex(-1)} className="font-medium text-[#2457D6] hover:underline">
                  Tất cả chiến dịch
                </button>
                {drillTrail.map((crumb, idx) => (
                  <span key={`${crumb.level}:${crumb.entityId}`} className="inline-flex items-center gap-1">
                    <ChevronRight className="size-3 text-slate-400" aria-hidden="true" />
                    <button
                      type="button"
                      onClick={() => jumpToDrillIndex(idx)}
                      className={idx === drillTrail.length - 1 ? 'font-semibold text-[#17233B]' : 'font-medium text-[#2457D6] hover:underline'}
                    >
                      {crumb.label}
                    </button>
                  </span>
                ))}
                <span className="ml-auto text-[11px] text-slate-500">Đang xem cấp: {formatEntityLevelLabel(entityLevel)}</span>
              </nav>
            )}

            {exportStatus === 'failed' && <p role="alert" className="text-xs text-destructive">Xuất chưa hoàn tất. Hãy thử lại.</p>}

            {tableView === 'campaign' ? (
              <AdsEntityReportingTable
                serverEntities={entitiesState.fallback ? null : entitiesState.data}
                fallbackCampaigns={fallbackCampaigns}
                loading={entitiesState.loading && !entitiesState.fallback}
                sortBy={sortBy}
                sortDir={sortDir}
                pageSize={entityLimit}
                onToggleSort={(col) => { if (sortBy === col) setSortDir((d) => (d === 'desc' ? 'asc' : 'desc')); else { setSortBy(col); setSortDir('desc'); } setEntityOffset(0); }}
                onChangeOffset={setEntityOffset}
                onChangePageSize={(next) => { setEntityLimit(next); setEntityOffset(0); }}
                onDrillDown={handleDrillDown}
              />
            ) : (
              <AdsDailyObservationsTable
                rows={scopedRows}
                hasNextCursor={Boolean(state.nextCursor)}
                loadingMore={loadingMore}
                loadMoreError={loadMoreError}
                onLoadMore={() => void loadMore()}
              />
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
