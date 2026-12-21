import { PlatformLogo } from '@/components/PlatformLogo';
import { Button } from '@/components/ui/button';
import { StatusChip } from '@/design-system/components';
import {
  computeRowCtr,
  formatCurrencyAmount,
  formatIntegerMetric,
  reportingProviders,
  resolveCampaignDisplayName,
  resolveRowSpendAmount,
  type AdsReportingRow,
} from './ads-reporting-helpers';

const missing = 'Chưa có dữ liệu';

export function AdsDailyObservationsTable({
  rows,
  hasNextCursor,
  loadingMore,
  loadMoreError,
  onLoadMore,
}: {
  readonly rows: readonly AdsReportingRow[];
  readonly hasNextCursor: boolean;
  readonly loadingMore: boolean;
  readonly loadMoreError: boolean;
  readonly onLoadMore: () => void;
}) {
  return (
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
            {rows.map((row) => {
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
      {hasNextCursor && (
        <div className="flex flex-wrap items-center gap-3 pt-1">
          <Button type="button" variant="outline" size="sm" disabled={loadingMore} onClick={onLoadMore}>{loadingMore ? 'Đang tải thêm…' : 'Tải thêm bản ghi'}</Button>
          {loadMoreError && <p role="alert" className="text-xs text-destructive">Không tải được trang tiếp theo. Hãy thử lại.</p>}
        </div>
      )}
    </>
  );
}
