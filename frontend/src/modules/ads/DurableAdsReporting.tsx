import { useEffect, useMemo, useRef, useState } from 'react';
import { Clock, Download, ShieldCheck } from 'lucide-react';
import { PlatformLogo } from '@/components/PlatformLogo';
import { Button } from '@/components/ui/button';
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

type ReportingState = { status: 'error' } | {
  status: 'ready';
  rows: readonly AdsReportingRow[];
  nextCursor: string | null;
};
type ReportingPage = { items: AdsReportingRow[]; nextCursor?: string | null };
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
        setState({ status: 'ready', rows: data.items, nextCursor: data.nextCursor ?? null });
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
  const summary = useMemo(() => summarizeReportingRows(visibleRows), [visibleRows]);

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
      setState({ status: 'ready', rows, nextCursor: page.nextCursor ?? null });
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

  return (
    <section
      className="rounded-xl border border-border bg-card p-4 shadow-sm sm:p-5"
      aria-labelledby="ads-reporting-title"
      data-testid="ads-reporting"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <h2 id="ads-reporting-title" className="font-semibold">Báo cáo chiến dịch</h2>
          {state?.status === 'ready' && (
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground" data-testid="ads-provenance-strip">
              <span className="inline-flex items-center gap-1 rounded-full border border-border bg-muted/40 px-2 py-0.5 font-medium text-foreground">
                <ShieldCheck className="size-3.5 text-emerald-600" aria-hidden="true" />
                Nguồn: Nền tảng quảng cáo (chỉ đọc)
              </span>
              <span className="inline-flex items-center gap-1 rounded-full border border-border bg-muted/40 px-2 py-0.5">
                <Clock className="size-3.5" aria-hidden="true" />
                {summary.latestObservedAt
                  ? `Cập nhật: ${summary.latestObservedAt.slice(0, 16).replace('T', ' ')}`
                  : summary.latestPeriodEnd
                    ? `Kỳ mới nhất: ${summary.latestPeriodEnd}`
                    : 'Độ mới: UNKNOWN'}
              </span>
              <span className="rounded-full border border-amber-200 bg-amber-50/70 px-2 py-0.5 font-medium text-amber-900">
                Độ đầy đủ: UNKNOWN
              </span>
            </div>
          )}
        </div>
        {state?.status === 'ready' && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={visibleRows.length === 0}
            onClick={exportCsv}
            data-testid="ads-export-csv-btn"
          >
            <Download className="mr-1.5 size-3.5" aria-hidden="true" />
            Xuất CSV bản ghi đang hiển thị
          </Button>
        )}
      </div>

      {!state && (
        <div role="status" data-testid="ads-reporting-loading" className="mt-4 min-h-20 text-sm text-muted-foreground">
          Đang tải báo cáo chiến dịch…
        </div>
      )}

      {state?.status === 'error' && (
        <div className="mt-4 space-y-3">
          <p role="alert" data-testid="ads-reporting-error" className="text-sm text-destructive">
            Không tải được báo cáo chiến dịch.
          </p>
          <button
            type="button"
            onClick={retry}
            className="rounded-md border border-input px-3 py-2 text-sm font-medium hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          >
            Tải lại
          </button>
        </div>
      )}

      {state?.status === 'ready' && (
        <p className="mt-3 text-xs text-muted-foreground" data-testid="ads-reporting-scope">
          Đã tải {state.rows.length} bản ghi. Tìm kiếm, bộ lọc tài khoản, các chỉ số bên dưới và CSV chỉ dùng bản ghi đã tải.
          {state.nextCursor && ' Còn bản ghi chưa tải.'}
        </p>
      )}

      {state?.status === 'ready' && (visibleRows.length === 0 ? (
        <p role="status" data-testid="ads-reporting-empty" className="mt-4 text-sm text-muted-foreground">
          {state.nextCursor ? 'Chưa có báo cáo phù hợp trong các bản ghi đã tải.' : filtered ? 'Không có báo cáo phù hợp. Hãy điều chỉnh bộ lọc.' : 'Workspace chưa có báo cáo chiến dịch.'}
        </p>
      ) : (
        <>
          <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4" data-testid="ads-kpi-strip">
            <div className="rounded-lg border border-border/80 bg-muted/20 p-3">
              <p className="text-xs font-medium text-muted-foreground">Lượt hiển thị</p>
              <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-foreground">
                {summary.totalImpressions !== null ? formatIntegerMetric(summary.totalImpressions) : missing}
              </p>
            </div>
            <div className="rounded-lg border border-border/80 bg-muted/20 p-3">
              <p className="text-xs font-medium text-muted-foreground">Lượt nhấp</p>
              <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-foreground">
                {summary.totalClicks !== null ? formatIntegerMetric(summary.totalClicks) : missing}
              </p>
            </div>
            <div className="rounded-lg border border-border/80 bg-muted/20 p-3">
              <p className="text-xs font-medium text-muted-foreground">Tỷ lệ nhấp (CTR)</p>
              <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-foreground">
                {summary.ctrPercent !== null ? `${summary.ctrPercent.toFixed(2)}%` : `${missing} (UNKNOWN)`}
              </p>
            </div>
            <div className="rounded-lg border border-border/80 bg-muted/20 p-3" data-testid="ads-kpi-spend">
              <p className="text-xs font-medium text-muted-foreground">Chi tiêu (theo tiền tệ gốc)</p>
              {summary.spendByCurrency.length === 0 ? (
                <p className="mt-1 text-sm font-semibold text-muted-foreground">{missing}</p>
              ) : (
                <div className="mt-1 space-y-0.5">
                  {summary.spendByCurrency.map((entry) => (
                    <p key={entry.currency} className="font-mono text-base font-semibold tabular-nums text-foreground">
                      {formatCurrencyAmount(entry.amount, entry.currency)}
                    </p>
                  ))}
                  {summary.spendByCurrency.length > 1 && (
                    <p className="text-[11px] text-amber-800">Tách riêng từng tiền tệ gốc · không cộng gộp</p>
                  )}
                </div>
              )}
            </div>
          </div>

          <p className="mt-3 text-xs text-muted-foreground">
            Hiển thị {visibleRows.length}/{state.rows.length} bản ghi báo cáo · Nguồn: nền tảng quảng cáo
            {summary.missingMetricsCount > 0 ? ' · Một số chỉ số đang ở trạng thái Chưa có dữ liệu (UNKNOWN).' : ''}
          </p>

          <div
            className="mt-3 overflow-x-auto rounded-md border border-border focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
            role="region"
            aria-label="Bảng số liệu chiến dịch"
            tabIndex={0}
          >
            <table className="w-full min-w-[820px] text-sm">
              <thead className="bg-muted/50 text-muted-foreground">
                <tr>
                  {['Nền tảng', 'Chiến dịch / Mã nguồn', 'Kỳ báo cáo / Múi giờ', 'Tiền tệ / Đơn vị', 'Lượt hiển thị', 'Lượt nhấp', 'CTR', 'Chi tiêu'].map(name => (
                    <th key={name} scope="col" className="px-3 py-2 text-left font-medium">{name}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {visibleRows.map(row => {
                  const ctr = computeRowCtr(row);
                  return (
                    <tr key={row.id} className="hover:bg-muted/20">
                      <td className="whitespace-nowrap px-3 py-3">
                        <span className="inline-flex items-center gap-2">
                          <PlatformLogo platform={row.provider} size="sm" />
                          <span>{reportingProviders[row.provider] ?? row.provider}</span>
                        </span>
                      </td>
                      <td className="px-3 py-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-medium text-foreground">
                            {row.dimensions.campaignName ?? (row.dimensions.entityLevel ? `Chiến dịch (${row.dimensions.entityLevel})` : missing)}
                          </span>
                          {typeof row.revision === 'number' && row.revision > 0 && (
                            <span className="rounded border border-teal-200 bg-teal-50 px-1.5 py-0.5 font-mono text-[11px] text-teal-800">
                              Rev {row.revision}
                            </span>
                          )}
                        </div>
                        <div className="break-all font-mono text-xs text-muted-foreground">{row.nativeResourceId}</div>
                      </td>
                      <td className="px-3 py-3">
                        <div className="whitespace-nowrap">{row.periodStart} – {row.periodEnd}</div>
                        <div className="text-xs text-muted-foreground">{row.accountTimezone}</div>
                      </td>
                      <td className="px-3 py-3">{row.currency} / {row.units}</td>
                      <td className="px-3 py-3 font-mono">{row.latestMetrics.impressions ?? missing}</td>
                      <td className="px-3 py-3 font-mono">{row.latestMetrics.clicks ?? missing}</td>
                      <td className="px-3 py-3 font-mono">{ctr !== null ? `${ctr.toFixed(2)}%` : missing}</td>
                      <td className="px-3 py-3 font-mono">{row.latestMetrics.spend ?? row.latestMetrics.costMicros ?? row.latestMetrics.cost_micros ?? missing}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="mt-3 text-xs text-muted-foreground">
            Chưa xác định độ đầy đủ của báo cáo, nguồn ghi nhận chuyển đổi và doanh thu.
          </p>
        </>
      ))}
      {state?.status === 'ready' && state.nextCursor && (
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <Button type="button" variant="outline" disabled={loadingMore} onClick={() => void loadMore()}>
            {loadingMore ? 'Đang tải thêm…' : 'Tải thêm bản ghi'}
          </Button>
          {loadMoreError && <p role="alert" className="text-sm text-destructive">Không tải được trang tiếp theo. Hãy thử lại.</p>}
        </div>
      )}
    </section>
  );
}
