import { useEffect, useMemo, useRef, useState } from 'react';
import { Clock, Download, ShieldCheck } from 'lucide-react';
import { Link } from 'react-router';
import { PlatformLogo } from '@/components/PlatformLogo';
import { Button } from '@/components/ui/button';
import { StatusChip } from '@/design-system/components';
import { AiIntelligenceBanner, DataCoveragePanel, SparkLineChart, type CoverageItem } from '@/design-system/pdx-primitives';
import { northStart, useSession } from '@/providers/north-start';
import {
  buildAdsReportingCsv,
  computeRowCtr,
  filterReportingRows,
  formatCurrencyAmount,
  formatIntegerMetric,
  listReportingAccounts,
  reportingProviders,
  summarizeReportingRows,
  type AdsReportingRow,
  type ReportingAccountOption,
  type ReportingFilters,
  type ReportingProvider,
} from './ads-reporting-helpers';

export { reportingProviders, type ReportingAccountOption, type ReportingFilters, type ReportingProvider };

interface ServerAdsSummary {
  readonly scope?: 'full' | 'loaded';
  readonly totalRows?: number;
  readonly totalSpendVnd?: number | null;
  readonly totalImpressions?: number | null;
  readonly totalClicks?: number | null;
  readonly totalLeads?: number | null;
  readonly cplVnd?: number | null;
  readonly completeness?: string;
  readonly coverage?: ReadonlyArray<{ readonly provider: string; readonly label: string; readonly status: string; readonly statusLabel: string }>;
  readonly dailySeries?: ReadonlyArray<{ readonly date: string; readonly meta: number; readonly tiktok: number }>;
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

function formatCompactVnd(amount: number): string {
  if (amount >= 1_000_000) return `${(amount / 1_000_000).toFixed(1).replace('.', ',')} triệu`;
  return `${formatIntegerMetric(amount)} đ`;
}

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
  const query = new URLSearchParams({ ...filters }).toString();
  const path = query ? `/v1/ads/reporting?${query}` : '/v1/ads/reporting';
  const { generation } = useSession();
  return (
    <ReportingRequest
      key={`${generation}:${path}`}
      path={path}
      filtered={Boolean(query || accountFilter || searchKeyword.trim())}
      accountFilter={accountFilter}
      searchKeyword={searchKeyword}
      onAccountsDiscovered={onAccountsDiscovered}
    />
  );
}

function ReportingRequest({
  path,
  filtered,
  accountFilter,
  searchKeyword,
  onAccountsDiscovered,
}: {
  readonly path: string;
  readonly filtered: boolean;
  readonly accountFilter: string;
  readonly searchKeyword: string;
  readonly onAccountsDiscovered?: (accounts: readonly ReportingAccountOption[]) => void;
}) {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<ReportingState>();
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadMoreError, setLoadMoreError] = useState(false);
  const pageRequest = useRef<AbortController | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    void northStart.request<ReportingPage>(path, { signal: controller.signal }).then(data => {
      if (!Array.isArray(data.items)) throw new Error('INVALID_REPORTING_RESPONSE');
      if (!controller.signal.aborted) {
        setState({ status: 'ready', rows: data.items, nextCursor: data.nextCursor ?? null, serverSummary: data.summary });
        onAccountsDiscovered?.(listReportingAccounts(data.items));
      }
    }).catch(() => {
      if (!controller.signal.aborted) setState({ status: 'error' });
    });
    return () => {
      controller.abort();
      pageRequest.current?.abort();
    };
  }, [attempt, path, onAccountsDiscovered]);

  const visibleRows = useMemo(
    () => (state?.status === 'ready' ? filterReportingRows(state.rows, { accountId: accountFilter, keyword: searchKeyword }) : []),
    [state, accountFilter, searchKeyword],
  );
  const loadedSummary = useMemo(() => summarizeReportingRows(visibleRows), [visibleRows]);
  const serverSummary = state?.status === 'ready' && !accountFilter && !searchKeyword.trim() ? state.serverSummary : undefined;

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
      onAccountsDiscovered?.(listReportingAccounts(rows));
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

  function exportCsv() {
    if (visibleRows.length === 0) return;
    const csv = buildAdsReportingCsv(visibleRows);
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

  const impressionsDisplay = serverSummary?.totalImpressions ?? loadedSummary.totalImpressions;
  const leadsDisplay = typeof serverSummary?.totalLeads === 'number' ? serverSummary.totalLeads : null;
  const cplDisplay = typeof serverSummary?.cplVnd === 'number' ? serverSummary.cplVnd : null;

  const dailySeries = serverSummary?.dailySeries ?? [];
  const coverageItems: CoverageItem[] = serverSummary?.coverage?.length
    ? serverSummary.coverage.map((c) => ({
        key: c.provider,
        label: c.label,
        statusLabel: c.statusLabel,
        tone: c.status === 'reconciled' ? 'success' : 'warning',
      }))
    : [
        {
          key: 'scope',
          label: 'Phạm vi bản ghi',
          statusLabel: state?.status === 'ready' && state.nextCursor ? 'Một phần (còn trang)' : 'Theo bản ghi đã tải',
          tone: state?.status === 'ready' && state.nextCursor ? 'warning' : 'neutral',
        },
        {
          key: 'completeness',
          label: 'Đối soát nguồn',
          statusLabel: serverSummary?.completeness ?? 'UNKNOWN',
          tone: 'warning',
        },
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
          {/* W06 Top 4 Full-Scope KPI Cards */}
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" data-testid="ads-kpi-strip">
            <div className="rounded-xl border border-border bg-card p-4 shadow-xs" data-testid="ads-kpi-spend">
              <p className="text-xs font-medium text-muted-foreground">Chi phí</p>
              {typeof serverSummary?.totalSpendVnd === 'number' ? (
                <p className="mt-1.5 text-2xl font-bold tracking-tight tabular-nums text-[#17233B]">
                  {formatCompactVnd(serverSummary.totalSpendVnd)}
                </p>
              ) : loadedSummary.spendByCurrency.length === 0 ? (
                <p className="mt-1.5 text-sm font-semibold text-muted-foreground">{missing}</p>
              ) : (
                <div className="mt-1.5 space-y-0.5">
                  {loadedSummary.spendByCurrency.map((entry) => (
                    <p key={entry.currency} className="text-xl font-bold tracking-tight tabular-nums text-[#17233B]">
                      {formatCurrencyAmount(entry.amount, entry.currency)}
                    </p>
                  ))}
                </div>
              )}
              <p className="mt-1 text-xs text-muted-foreground">
                {serverSummary?.scope === 'full' ? 'VND · toàn phạm vi kỳ đã chọn' : 'Theo tiền tệ gốc · không cộng gộp'}
              </p>
            </div>

            <div className="rounded-xl border border-border bg-card p-4 shadow-xs">
              <p className="text-xs font-medium text-muted-foreground">Lượt hiển thị</p>
              <p className="mt-1.5 text-2xl font-bold tracking-tight tabular-nums text-[#17233B]">
                {impressionsDisplay !== null ? formatIntegerMetric(impressionsDisplay) : missing}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">Theo dữ liệu nguồn đồng bộ</p>
            </div>

            <div className="rounded-xl border border-border bg-card p-4 shadow-xs">
              <p className="text-xs font-medium text-muted-foreground">{leadsDisplay !== null ? 'Lead' : 'Lượt nhấp'}</p>
              <p className="mt-1.5 text-2xl font-bold tracking-tight tabular-nums text-[#17233B]">
                {leadsDisplay !== null
                  ? formatIntegerMetric(leadsDisplay)
                  : loadedSummary.totalClicks !== null
                    ? formatIntegerMetric(loadedSummary.totalClicks)
                    : missing}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                {leadsDisplay !== null ? 'Theo định nghĩa nền tảng nguồn' : 'Tổng lượt nhấp đã đồng bộ'}
              </p>
            </div>

            <div className="rounded-xl border border-border bg-card p-4 shadow-xs">
              <p className="text-xs font-medium text-muted-foreground">{cplDisplay !== null ? 'CPL' : 'Tỷ lệ nhấp (CTR)'}</p>
              <p className="mt-1.5 text-2xl font-bold tracking-tight tabular-nums text-[#17233B]">
                {cplDisplay !== null
                  ? `${formatIntegerMetric(cplDisplay)} đ`
                  : loadedSummary.ctrPercent !== null
                    ? `${loadedSummary.ctrPercent.toFixed(2)}%`
                    : `${missing} (UNKNOWN)`}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                {cplDisplay !== null ? 'Chi phí / Lead theo nguồn' : 'Không nội suy khi thiếu mẫu số'}
              </p>
            </div>
          </div>

          {/* W06 Middle 2-Column Analytics Row: Daily Trend Chart + Data Coverage & Embedded AI Analysis */}
          <div className="grid gap-4 lg:grid-cols-12">
            <section className="rounded-xl border border-border bg-card p-4 shadow-xs lg:col-span-7">
              <div className="mb-3 flex items-center justify-between gap-2">
                <h2 className="text-base font-semibold text-[#17233B]">Hiệu suất theo ngày</h2>
                <span className="text-xs text-muted-foreground">Meta & TikTok</span>
              </div>
              <SparkLineChart
                labels={dailySeries.map((d) => d.date)}
                series={
                  dailySeries.length > 0
                    ? [
                        { key: 'meta', label: 'Meta', color: '#2457D6', values: dailySeries.map((d) => d.meta) },
                        { key: 'tiktok', label: 'TikTok', color: '#0D9488', values: dailySeries.map((d) => d.tiktok) },
                      ]
                    : []
                }
                ariaLabel="Biểu đồ hiệu suất quảng cáo theo ngày"
                footnote={serverSummary?.completeness === 'PARTIAL' ? 'một số nguồn đang đối soát' : 'nguồn quảng cáo chỉ đọc'}
              />
            </section>

            <DataCoveragePanel
              className="shadow-xs lg:col-span-5"
              items={[
                ...coverageItems,
                {
                  key: 'period',
                  label: 'Cập nhật gần nhất',
                  statusLabel: loadedSummary.latestObservedAt
                    ? loadedSummary.latestObservedAt.slice(0, 16).replace('T', ' ')
                    : loadedSummary.latestPeriodEnd ?? 'UNKNOWN',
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

          {/* W06 Bottom Section: Full Campaign Data Table + Provenance Strip + Full-Scope Export */}
          <section className="rounded-xl border border-border bg-card p-4 shadow-xs space-y-3" aria-labelledby="ads-reporting-title">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-1">
                <h2 id="ads-reporting-title" className="text-base font-semibold text-[#17233B]">Chiến dịch</h2>
                <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground" data-testid="ads-provenance-strip">
                  <span className="inline-flex items-center gap-1 rounded-full border border-border bg-muted/40 px-2 py-0.5 font-medium text-foreground">
                    <ShieldCheck className="size-3.5 text-emerald-600" aria-hidden="true" />
                    Nguồn: Nền tảng quảng cáo (chỉ đọc)
                  </span>
                  <span className="inline-flex items-center gap-1 rounded-full border border-border bg-muted/40 px-2 py-0.5">
                    <Clock className="size-3.5" aria-hidden="true" />
                    {loadedSummary.latestPeriodEnd ? `Kỳ mới nhất: ${loadedSummary.latestPeriodEnd}` : 'Độ mới: UNKNOWN'}
                  </span>
                  <span data-testid="ads-reporting-scope" className="text-xs text-muted-foreground">
                    {serverSummary?.scope === 'full'
                      ? `Tổng hợp toàn phạm vi (${serverSummary.totalRows ?? state.rows.length} chiến dịch).`
                      : `Hiển thị ${visibleRows.length}/${state.rows.length} bản ghi đã tải.${state.nextCursor ? ' Còn bản ghi chưa tải.' : ''}`}
                  </span>
                </div>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 text-xs"
                disabled={visibleRows.length === 0}
                onClick={exportCsv}
                data-testid="ads-export-csv-btn"
              >
                <Download className="mr-1.5 size-3.5" aria-hidden="true" />
                Xuất toàn phạm vi (CSV)
              </Button>
            </div>

            <div className="overflow-x-auto rounded-lg border border-border" role="region" aria-label="Bảng số liệu chiến dịch" tabIndex={0}>
              <table className="w-full min-w-[780px] text-left text-sm">
                <thead className="bg-muted/40 text-xs text-muted-foreground">
                  <tr>
                    {['Chiến dịch', 'Nền tảng', 'Kỳ báo cáo', 'Lượt hiển thị', 'Lượt nhấp / CTR', 'Chi phí', 'Độ phủ'].map(name => (
                      <th key={name} scope="col" className="px-3 py-2.5 font-medium">{name}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/70">
                  {visibleRows.map(row => {
                    const ctr = computeRowCtr(row);
                    const spendVal = row.latestMetrics.spend ?? row.latestMetrics.costMicros ?? row.latestMetrics.cost_micros;
                    const spendDisplay = typeof spendVal === 'number'
                      ? formatCurrencyAmount(spendVal, row.currency)
                      : spendVal ?? missing;
                    const reconciled = row.provider === 'meta-ads';
                    return (
                      <tr key={row.id} className="hover:bg-muted/20">
                        <td className="px-3 py-3">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-medium text-[#17233B]">
                              {row.dimensions.campaignName ?? (row.dimensions.entityLevel ? `Chiến dịch (${row.dimensions.entityLevel})` : missing)}
                            </span>
                            {typeof row.revision === 'number' && row.revision > 0 && (
                              <span className="rounded border border-teal-200 bg-teal-50 px-1.5 py-0.5 font-mono text-[10px] text-teal-800">
                                Rev {row.revision}
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-muted-foreground">{row.nativeResourceId}</p>
                        </td>
                        <td className="whitespace-nowrap px-3 py-3 text-xs">
                          <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                            <PlatformLogo platform={row.provider} size="sm" />
                            <span>{reportingProviders[row.provider] ?? row.provider}</span>
                          </span>
                        </td>
                        <td className="whitespace-nowrap px-3 py-3 text-xs text-muted-foreground">
                          <div>{row.periodStart} – {row.periodEnd}</div>
                        </td>
                        <td className="px-3 py-3 font-mono text-xs tabular-nums">
                          {typeof row.latestMetrics.impressions === 'number' ? formatIntegerMetric(row.latestMetrics.impressions) : (row.latestMetrics.impressions ?? missing)}
                        </td>
                        <td className="px-3 py-3 font-mono text-xs tabular-nums">
                          {typeof row.latestMetrics.clicks === 'number' ? formatIntegerMetric(row.latestMetrics.clicks) : (row.latestMetrics.clicks ?? missing)}
                          {ctr !== null && <span className="ml-1.5 text-muted-foreground">({ctr.toFixed(2)}%)</span>}
                        </td>
                        <td className="px-3 py-3 font-mono text-xs font-semibold tabular-nums text-[#17233B]">
                          {spendDisplay}
                        </td>
                        <td className="px-3 py-3">
                          <StatusChip label={reconciled ? 'Đã đối soát' : 'Chưa đủ'} tone={reconciled ? 'success' : 'warning'} dot={false} />
                        </td>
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
        </>
      )}
    </div>
  );
}
