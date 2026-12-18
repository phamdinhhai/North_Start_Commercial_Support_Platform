import { useEffect, useMemo, useRef, useState } from 'react';
import { Clock, Download, ShieldCheck } from 'lucide-react';
import { Link } from 'react-router';
import { PlatformLogo } from '@/components/PlatformLogo';
import { Button } from '@/components/ui/button';
import { StatusChip } from '@/design-system/components';
import { AiIntelligenceBanner, DataCoveragePanel, SparkLineChart, type CoverageItem } from '@/design-system/pdx-primitives';
import { northStart, useSession } from '@/providers/north-start';
import {
  aggregateRowsByCampaign,
  buildAdsReportingCsv,
  computeRowCtr,
  filterRowsForBucket,
  resolveCampaignDisplayName,
  resolveRowSpendAmount,
  formatCurrencyAmount,
  formatIntegerMetric,
  listReportingAccounts,
  reportingProviders,

  type AdsReportingRow,
  type ReportingAccountOption,
  type ReportingFilters,
  type ReportingProvider,
} from './ads-reporting-helpers';

export { reportingProviders, type ReportingAccountOption, type ReportingFilters, type ReportingProvider };

type AdsMetric = number | 'UNKNOWN';
interface MetricBucket {
  provider: ReportingProvider; currency: string; timezone: string; period: string;
  queryShape: string; units: string; level: string; spend: AdsMetric; impressions: AdsMetric; clicks: AdsMetric;
}
interface ServerAdsSummary {
  scope: 'full' | 'bounded_partial'; totalRows: number; buckets: MetricBucket[];
  dailyBuckets: Array<MetricBucket & { date: string }>;
  completeness: string; latestObservedAt: string | null;
  accounts: Array<{ id: string; provider: ReportingProvider }>;
  truncated?: boolean; scannedRows?: number;
}
type ReportingState =
  | { status: 'error' }
  | {
      status: 'ready';
      rows: readonly AdsReportingRow[];
      nextCursor: string | null;
      serverSummary?: ServerAdsSummary;
    };

type ReportingPage = { items: AdsReportingRow[]; nextCursor?: string | null; summary?: ServerAdsSummary };
const missing = 'Chưa có dữ liệu';

export function DurableAdsReporting({
  filters,
  accountFilter = '',
  searchKeyword = '',
  onAccountsDiscovered,
}: {
  readonly filters: ReportingFilters;
  readonly accountFilter?: string;
  readonly searchKeyword?: string;
  readonly onAccountsDiscovered?: (accounts: readonly ReportingAccountOption[]) => void;
}) {
  const query = new URLSearchParams({
    ...filters, summary: 'full',
    ...(accountFilter ? { advertiserScope: accountFilter } : {}),
    ...(searchKeyword.trim() ? { campaignSearch: searchKeyword.trim() } : {}),
  }).toString();
  const path = query ? `/v1/ads/reporting?${query}` : '/v1/ads/reporting';
  const { generation } = useSession();
  return (
    <ReportingRequest
      key={`${generation}:${path}`}
      path={path}
      filtered={Boolean(filters.provider || filters.periodStart || filters.periodEnd || accountFilter || searchKeyword.trim())}
      onAccountsDiscovered={onAccountsDiscovered}
    />
  );
}

function ReportingRequest({
  path,
  filtered,
  onAccountsDiscovered,
}: {
  readonly path: string;
  readonly filtered: boolean;
  readonly onAccountsDiscovered?: (accounts: readonly ReportingAccountOption[]) => void;
}) {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<ReportingState>();
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadMoreError, setLoadMoreError] = useState(false);
  const [exportStatus, setExportStatus] = useState<'idle' | 'loading' | 'failed'>('idle');
  const exportRequest = useRef<AbortController | null>(null);
  const pageRequest = useRef<AbortController | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    void northStart.request<ReportingPage>(path, { signal: controller.signal }).then(data => {
      if (!Array.isArray(data.items)) throw new Error('INVALID_REPORTING_RESPONSE');
      if (!controller.signal.aborted) {
        setState({ status: 'ready', rows: data.items, nextCursor: data.nextCursor ?? null, serverSummary: data.summary });
        if (!path.includes('campaignSearch=') && !path.includes('advertiserScope=')) onAccountsDiscovered?.(data.summary?.accounts?.map(a => ({
          ...a, label: reportingProviders[a.provider] + ' · ' + a.id,
        })) ?? listReportingAccounts(data.items));
      }
    }).catch(() => {
      if (!controller.signal.aborted) setState({ status: 'error' });
    });
    return () => {
      controller.abort();
      pageRequest.current?.abort();
      exportRequest.current?.abort();
    };
  }, [attempt, path, onAccountsDiscovered]);

  const visibleRows = state?.status === 'ready' ? state.rows : [];
  const serverSummary = state?.status === 'ready' ? state.serverSummary : undefined;
  const [bucketIndex, setBucketIndex] = useState(0);
  const [tableView, setTableView] = useState<'campaign' | 'daily'>('campaign');
  const [matchKpiScope, setMatchKpiScope] = useState(false);
  const buckets = serverSummary?.buckets ?? [];
  const safeBucketIndex = Math.min(bucketIndex, Math.max(0, buckets.length - 1));
  const bucket = buckets[safeBucketIndex];
  const scopedRows = useMemo(
    () => (matchKpiScope && bucket ? filterRowsForBucket(visibleRows, bucket) : visibleRows),
    [visibleRows, bucket, matchKpiScope],
  );
  const aggregatedCampaigns = useMemo(() => aggregateRowsByCampaign(scopedRows), [scopedRows]);
  const daily = useMemo(() => (serverSummary?.dailyBuckets ?? [])
    .filter(d => bucket && d.provider === bucket.provider && d.currency === bucket.currency &&
      d.units === bucket.units && d.timezone === bucket.timezone && d.queryShape === bucket.queryShape &&
      d.level === bucket.level && d.period === bucket.period)
    .sort((a,b) => a.date.localeCompare(b.date)), [serverSummary, bucket]);
  const chartAvailable = daily.length > 0 && daily.every(d => typeof d.spend === 'number');

  async function loadMore() {
    if (state?.status !== 'ready' || !state.nextCursor || pageRequest.current) return;
    const controller = new AbortController();
    pageRequest.current = controller;
    setLoadingMore(true);
    setLoadMoreError(false);
    const separator = path.includes('?') ? '&' : '?';
    try {
      const page = await northStart.request<ReportingPage>(
        path + separator + new URLSearchParams({ after: state.nextCursor }),
        { signal: controller.signal },
      );
      if (controller.signal.aborted) return;
      if (!Array.isArray(page.items)) throw new Error('INVALID_REPORTING_RESPONSE');
      const rows = [...state.rows, ...page.items];
      setState({ status: 'ready', rows, nextCursor: page.nextCursor ?? null, serverSummary: page.summary ?? state.serverSummary });
      if (!state.serverSummary) onAccountsDiscovered?.(listReportingAccounts(rows));
    } catch {
      if (!controller.signal.aborted) setLoadMoreError(true);
    } finally {
      pageRequest.current = null;
      if (!controller.signal.aborted) setLoadingMore(false);
    }
  }

  function retry() {
    setState(undefined);
    setAttempt(n => n + 1);
  }

  async function exportCsv() {
    if (state?.status !== 'ready' || exportRequest.current) return;
    const controller = new AbortController();
    exportRequest.current = controller;
    setExportStatus('loading');
    try {
      const rows: AdsReportingRow[] = [];
      const seen = new Set<string>();
      const base = new URL(path, window.location.origin);
      base.searchParams.delete('summary');
      let cursor: string | null = null;
      do {
        if (cursor) base.searchParams.set('after', cursor);
        const page: ReportingPage = await northStart.request(base.pathname + base.search, { signal: controller.signal });
        if (controller.signal.aborted) return;
        rows.push(...page.items);
        cursor = page.nextCursor ?? null;
        if (cursor && (!page.items.length || seen.has(cursor))) throw new Error('INVALID_REPORTING_CURSOR');
        if (cursor) seen.add(cursor);
      } while (cursor);
      const exportRows = matchKpiScope && bucket ? filterRowsForBucket(rows, bucket) : rows;
      download(buildAdsReportingCsv(exportRows));
      setExportStatus('idle');
    } catch {
      if (!controller.signal.aborted) setExportStatus('failed');
    } finally {
      exportRequest.current = null;
    }
  }

  function download(csv: string) {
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

  const ctr = bucket && typeof bucket.clicks === 'number' && typeof bucket.impressions === 'number' && bucket.impressions > 0
    ? (100 * bucket.clicks / bucket.impressions).toFixed(2) + '%' : missing;
  const coverageItems: CoverageItem[] = [
    { key: 'scope', label: 'Bản ghi trong phạm vi lọc', statusLabel: String(serverSummary?.totalRows ?? missing), tone: 'neutral' },
    { key: 'coverage', label: 'Độ phủ so với nguồn', statusLabel: 'Chưa xác định', tone: 'warning' },
  ];
  return (
    <div className="space-y-4" data-testid="ads-reporting">
      {!state && (
        <div role="status" data-testid="ads-reporting-loading" className="rounded-xl border border-border bg-card p-6 text-sm text-muted-foreground">
          Đang tải báo cáo chiến dịch…
        </div>
      )}

      {state?.status === 'error' && (
        <div className="rounded-xl border border-rose-200 bg-card p-5 space-y-3">
          <p role="alert" data-testid="ads-reporting-error" className="text-sm text-destructive">
            Không tải được báo cáo chiến dịch.
          </p>
          <Button type="button" variant="outline" size="sm" onClick={retry}>Tải lại</Button>
        </div>
      )}

      {state?.status === 'ready' && visibleRows.length === 0 && (
        <div className="rounded-xl border border-border bg-card p-6">
          <p role="status" data-testid="ads-reporting-empty" className="text-sm text-muted-foreground">
            {state.nextCursor ? 'Chưa có báo cáo phù hợp trong các bản ghi đã tải.' : filtered ? 'Không có báo cáo phù hợp. Hãy điều chỉnh bộ lọc.' : 'Workspace chưa có báo cáo chiến dịch.'}
          </p>
        </div>
      )}

      {state?.status === 'ready' && visibleRows.length > 0 && (
        <>
          {buckets.length ? <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <label className="block">Phạm vi chỉ số
              <select className="ml-2 max-w-full rounded border px-2 py-1" value={safeBucketIndex} onChange={e => setBucketIndex(Number(e.target.value))}>
                {buckets.map((b, i) => <option key={i} value={i}>
                  {reportingProviders[b.provider]} · {b.currency} · {b.timezone} · {b.queryShape} · {b.level} · {b.period} · {b.units}
                </option>)}
              </select>
            </label>
            {buckets.length > 1 && (
              <button
                type="button"
                onClick={() => setMatchKpiScope(v => !v)}
                aria-pressed={matchKpiScope}
                data-testid="ads-scope-parity-toggle"
                className={`rounded-lg border px-2.5 py-1 text-xs font-medium ${matchKpiScope ? 'border-[#2457D6]/40 bg-[#EEF4FF] text-[#2457D6]' : 'border-amber-300 bg-amber-50 text-amber-900'}`}
              >
                {matchKpiScope ? 'Bảng đang khớp đúng phạm vi thẻ KPI' : `Có ${buckets.length} phạm vi · Bấm để lọc bảng theo thẻ KPI`}
              </button>
            )}
          </div> : null}
          {buckets.length > 1 && !matchKpiScope ? (
            <div className="space-y-2" data-testid="ads-split-scope-kpis">
              <p className="text-xs font-medium text-muted-foreground">
                Hiển thị tách biệt theo từng phạm vi tương thích (không cộng gộp chéo tiền tệ/nền tảng). Bấm vào phạm vi để lọc bảng &amp; CSV khớp 1 phạm vi:
              </p>
              <div className="grid gap-3 md:grid-cols-2">
                {buckets.map((b, i) => {
                  const bCtr = typeof b.clicks === 'number' && typeof b.impressions === 'number' && b.impressions > 0
                    ? `${(100 * b.clicks / b.impressions).toFixed(2)}%` : missing;
                  const bCpc = typeof b.spend === 'number' && typeof b.clicks === 'number' && b.clicks > 0
                    ? formatCurrencyAmount(b.spend / b.clicks, b.currency) : missing;
                  return (
                    <button
                      key={`${b.provider}-${b.currency}-${i}`}
                      type="button"
                      data-testid={`ads-scope-card-${b.provider}`}
                      onClick={() => { setBucketIndex(i); setMatchKpiScope(true); }}
                      className="rounded-xl border border-border bg-card p-3.5 text-left shadow-xs transition-colors hover:border-[#2457D6]/50 hover:bg-[#EEF4FF]/30"
                    >
                      <div className="flex items-center justify-between gap-2 pb-2 border-b border-border/60">
                        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#17233B]">
                          <PlatformLogo platform={b.provider} size="sm" />
                          {reportingProviders[b.provider]} · {b.currency}
                        </span>
                        <span className="text-[11px] text-muted-foreground">{b.period} · {b.timezone}</span>
                      </div>
                      <div className="mt-2 grid grid-cols-4 gap-2 text-xs">
                        <div><p className="text-[11px] text-muted-foreground">Chi phí</p><p className="font-semibold tabular-nums">{typeof b.spend === 'number' ? formatCurrencyAmount(b.spend, b.currency) : missing}</p></div>
                        <div><p className="text-[11px] text-muted-foreground">Hiển thị</p><p className="font-semibold tabular-nums">{typeof b.impressions === 'number' ? formatIntegerMetric(b.impressions) : missing}</p></div>
                        <div><p className="text-[11px] text-muted-foreground">Nhấp</p><p className="font-semibold tabular-nums">{typeof b.clicks === 'number' ? formatIntegerMetric(b.clicks) : missing}</p></div>
                        <div><p className="text-[11px] text-muted-foreground">CTR / CPC</p><p className="font-semibold tabular-nums">{bCtr} · {bCpc}</p></div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" data-testid="ads-kpi-strip">
              {[
                ['Chi phí', typeof bucket?.spend === 'number' ? formatCurrencyAmount(bucket.spend, bucket.currency) : missing],
                ['Lượt hiển thị', typeof bucket?.impressions === 'number' ? formatIntegerMetric(bucket.impressions) : missing],
                ['Lượt nhấp', typeof bucket?.clicks === 'number' ? formatIntegerMetric(bucket.clicks) : missing],
                ['Tỷ lệ nhấp (CTR)', ctr],
              ].map(([label, value], i) => <div className="rounded-xl border border-border bg-card p-3 shadow-xs" key={label} data-testid={i === 0 ? 'ads-kpi-spend' : undefined}>
                <p className="text-xs text-muted-foreground">{label}</p><p className="mt-0.5 text-lg font-semibold tabular-nums">{value}</p>
              </div>)}
            </div>
          )}

          {/* W06 Primary Campaign Data Table (above fold at 1280x720) + Provenance Strip + Full-Scope Export */}
          <section className="rounded-xl border border-border bg-card p-3.5 shadow-xs space-y-2.5" aria-labelledby="ads-reporting-title">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="space-y-1">
                <h2 id="ads-reporting-title" className="text-base font-semibold text-[#17233B]">Báo cáo chiến dịch</h2>
                <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground" data-testid="ads-provenance-strip">
                  <span className="inline-flex items-center gap-1 rounded-full border border-border bg-muted/40 px-2 py-0.5 font-medium text-foreground">
                    <ShieldCheck className="size-3.5 text-emerald-600" aria-hidden="true" />
                    Nguồn: Nền tảng quảng cáo (chỉ đọc)
                  </span>
                  <span className="inline-flex items-center gap-1 rounded-full border border-border bg-muted/40 px-2 py-0.5">
                    <Clock className="size-3.5" aria-hidden="true" />
                    {serverSummary?.latestObservedAt?.slice(0, 10) ?? 'Độ mới chưa xác định'}
                  </span>
                  <span data-testid="ads-reporting-scope" className="text-xs text-muted-foreground">
                    {serverSummary?.scope === 'full'
                      ? `Phạm vi hiện tại: ${aggregatedCampaigns.length} chiến dịch / ${scopedRows.length} bản ghi đã tải (tổng ${serverSummary.totalRows ?? state.rows.length} bản ghi, đối soát nguồn: UNKNOWN).`
                      : `Hiển thị ${aggregatedCampaigns.length} chiến dịch (${scopedRows.length}/${state.rows.length} bản ghi đã tải).${state.nextCursor ? ' Còn bản ghi chưa tải.' : ''}`}
                  </span>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex rounded-lg border border-border bg-muted/30 p-0.5 text-xs" role="group" aria-label="Chế độ xem bảng chiến dịch">
                  <button type="button" onClick={() => setTableView('campaign')} aria-pressed={tableView === 'campaign'} data-testid="ads-view-campaign-btn" className={`rounded-md px-2.5 py-1 font-medium ${tableView === 'campaign' ? 'bg-white text-[#2457D6] shadow-xs' : 'text-muted-foreground hover:text-foreground'}`}>
                    Theo chiến dịch ({aggregatedCampaigns.length})
                  </button>
                  <button type="button" onClick={() => setTableView('daily')} aria-pressed={tableView === 'daily'} data-testid="ads-view-daily-btn" className={`rounded-md px-2.5 py-1 font-medium ${tableView === 'daily' ? 'bg-white text-[#2457D6] shadow-xs' : 'text-muted-foreground hover:text-foreground'}`}>
                    Theo ngày ({scopedRows.length})
                  </button>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-8 text-xs"
                  disabled={scopedRows.length === 0 || exportStatus === 'loading'}
                  onClick={exportCsv}
                  data-testid="ads-export-csv-btn"
                >
                  <Download className="mr-1.5 size-3.5" aria-hidden="true" />
                  {exportStatus === 'loading' ? 'Đang xuất…' : 'Xuất toàn phạm vi (CSV)'}
                </Button>
              </div>
            </div>

            {exportStatus === 'failed' && <p role="alert">Xuất chưa hoàn tất. Hãy thử lại.</p>}
            <div className="overflow-x-auto rounded-lg border border-border" role="region" aria-label="Bảng số liệu chiến dịch" tabIndex={0}>
              <table className="w-full text-left text-sm">
                <thead className="bg-muted/40 text-xs text-muted-foreground">
                  <tr>
                    {['Chiến dịch', 'Nền tảng', 'Kỳ báo cáo', 'Lượt hiển thị', 'Lượt nhấp', 'CTR', 'Chi tiêu', 'Độ phủ'].map(name => (
                      <th key={name} scope="col" className="px-2.5 py-2 font-medium">{name}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/70">
                  {tableView === 'campaign'
                    ? aggregatedCampaigns.map(c => (
                        <tr key={c.key} className="hover:bg-muted/20" data-testid="ads-campaign-summary-row">
                          <td className="px-2.5 py-2">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-medium text-[#17233B]">{c.campaignName ?? missing}</span>
                              {c.campaignStatus && <span className="rounded border border-border bg-muted/50 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">{c.campaignStatus}</span>}
                            </div>
                            <p className="text-[11px] text-muted-foreground">{c.nativeResourceId}</p>
                            <p className="text-[10px] font-mono text-muted-foreground">{c.currency} / {c.units} · {c.dayCount} ngày ({c.observationCount} bản ghi)</p>
                          </td>
                          <td className="whitespace-nowrap px-2.5 py-2 text-xs">
                            <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                              <PlatformLogo platform={c.provider} size="sm" />
                              <span>{reportingProviders[c.provider] ?? c.provider}</span>
                            </span>
                          </td>
                          <td className="whitespace-nowrap px-2.5 py-2 text-xs text-muted-foreground">
                            <div>{c.periodStart} – {c.periodEnd}</div>
                            <div className="text-[10px] font-mono">{c.accountTimezone}</div>
                          </td>
                          <td className="px-2.5 py-2 font-mono text-xs tabular-nums">{c.impressions !== null ? formatIntegerMetric(c.impressions) : missing}</td>
                          <td className="px-2.5 py-2 font-mono text-xs tabular-nums">{c.clicks !== null ? formatIntegerMetric(c.clicks) : missing}</td>
                          <td className="px-2.5 py-2 font-mono text-xs tabular-nums text-muted-foreground">{c.ctrPercent !== null ? `${c.ctrPercent.toFixed(2)}%` : missing}</td>
                          <td className="px-2.5 py-2 font-mono text-xs font-semibold tabular-nums text-[#17233B]">{c.exactSingleDayRawSpend ?? (c.spend !== null ? formatCurrencyAmount(c.spend, c.currency) : missing)}</td>
                          <td className="px-2.5 py-2"><StatusChip label={c.completeness === 'partial' ? 'Một phần' : 'Chưa xác định'} tone="warning" dot={false} /></td>
                        </tr>
                      ))
                    : scopedRows.map(row => {
                        const ctr = computeRowCtr(row);
                        const amount = resolveRowSpendAmount(row);
                        const rawSpend = typeof row.latestMetrics.spend === 'string' && row.latestMetrics.spend.trim() ? row.latestMetrics.spend.trim() : null;
                        const spendDisplay = rawSpend ?? (amount === null ? missing : formatCurrencyAmount(amount, row.currency));
                        const coverage = row.completeness === 'complete' ? 'Ghi nhận đầy đủ (chưa đối soát)' : row.completeness === 'partial' ? 'Một phần' : 'Chưa xác định';
                        return (
                          <tr key={row.id} className="hover:bg-muted/20" data-testid="ads-daily-observation-row">
                            <td className="px-2.5 py-2">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-medium text-[#17233B]">{resolveCampaignDisplayName(row) ?? missing}</span>
                                {typeof row.revision === 'number' && row.revision > 0 && (
                                  <span className="rounded border border-teal-200 bg-teal-50 px-1.5 py-0.5 font-mono text-[10px] text-teal-800">Rev {row.revision}</span>
                                )}
                              </div>
                              <p className="text-[11px] text-muted-foreground">{row.nativeResourceId}</p>
                              <p className="text-[10px] font-mono text-muted-foreground">{row.currency} / {row.units}</p>
                            </td>
                            <td className="whitespace-nowrap px-2.5 py-2 text-xs">
                              <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                                <PlatformLogo platform={row.provider} size="sm" />
                                <span>{reportingProviders[row.provider] ?? row.provider}</span>
                              </span>
                            </td>
                            <td className="whitespace-nowrap px-2.5 py-2 text-xs text-muted-foreground">
                              <div>{row.periodStart} – {row.periodEnd}</div>
                              <div className="text-[10px] font-mono">{row.accountTimezone}</div>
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
                <Button type="button" variant="outline" size="sm" disabled={loadingMore} onClick={() => void loadMore()}>
                  {loadingMore ? 'Đang tải thêm…' : 'Tải thêm bản ghi'}
                </Button>
                {loadMoreError && <p role="alert" className="text-xs text-destructive">Không tải được trang tiếp theo. Hãy thử lại.</p>}
              </div>
            )}
          </section>

          {/* W06 Secondary Analytics Row: Daily Trend Chart + Data Coverage & Embedded AI Analysis */}
          <div className="grid gap-4 lg:grid-cols-12">
            <section className="rounded-xl border border-border bg-card p-4 shadow-xs lg:col-span-7">
              <div className="mb-3 flex items-center justify-between gap-2">
                <h2 className="text-base font-semibold text-[#17233B]">Hiệu suất theo ngày</h2>
                <span className="text-xs text-muted-foreground">Chi phí · {bucket?.currency ?? 'UNKNOWN'}</span>
              </div>
              <SparkLineChart
                labels={daily.map(d => d.date)}
                series={chartAvailable && bucket ? [{ key: 'spend', label: 'Chi phí (' + bucket.currency + ')', color: '#2457D6', values: daily.map(d => Number(d.spend)) }] : []}
                ariaLabel="Biểu đồ hiệu suất quảng cáo theo ngày"
                footnote="Nguồn quảng cáo chỉ đọc · độ phủ đối soát nguồn: UNKNOWN"
              />
            </section>

            <DataCoveragePanel
              className="shadow-xs lg:col-span-5"
              items={[
                ...coverageItems,
                {
                  key: 'period',
                  label: 'Cập nhật gần nhất',
                  statusLabel: serverSummary?.latestObservedAt?.slice(0, 16).replace('T', ' ') ?? missing,
                },
              ]}
              footer={
                <AiIntelligenceBanner title="AI phân tích">
                  Kiểm tra chênh lệch chi phí và độ phủ dữ liệu theo chiến dịch trước khi điều chỉnh ngân sách.{' '}
                  <Link to="/ai-center" className="font-medium text-[#0D9488] hover:underline">
                    Mở AI Workspace →
                  </Link>
                </AiIntelligenceBanner>
              }
            />
          </div>
        </>
      )}
    </div>
  );
}
