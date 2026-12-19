import { ArrowUpDown, ChevronLeft, ChevronRight, Info } from 'lucide-react';
import { PlatformLogo } from '@/components/PlatformLogo';
import { Button } from '@/components/ui/button';
import { StatusChip } from '@/design-system/components';
import {
  formatCurrencyAmount,
  formatEntityLevelLabel,
  formatIntegerMetric,
  reportingProviders,
  type AdsEntitySortBy,
  type AdsReportingEntitiesResponse,
  type AggregatedCampaignDisplayRow,
} from './ads-reporting-helpers';

const UNKNOWN_LABEL = 'Chưa có dữ liệu';

function hasNonAdditiveSkipped(val: readonly string[] | boolean | undefined): boolean {
  return Array.isArray(val) ? val.length > 0 : Boolean(val);
}

export function AdsEntityReportingTable({
  serverEntities,
  fallbackCampaigns,
  loading,
  sortBy,
  sortDir,
  onToggleSort,
  onChangeOffset,
}: {
  readonly serverEntities: AdsReportingEntitiesResponse | null;
  readonly fallbackCampaigns: readonly AggregatedCampaignDisplayRow[];
  readonly loading: boolean;
  readonly sortBy: AdsEntitySortBy;
  readonly sortDir: 'asc' | 'desc';
  readonly onToggleSort: (col: AdsEntitySortBy) => void;
  readonly onChangeOffset: (nextOffset: number) => void;
}) {
  const useServer = serverEntities !== null;
  const items = serverEntities?.items ?? [];
  const hasMultiDayRollup = useServer
    ? items.some((it) => hasNonAdditiveSkipped(it.nonAdditiveMetricsSkipped) || it.dayCount > 1)
    : fallbackCampaigns.some((c) => c.dayCount > 1);

  const startIdx = serverEntities && serverEntities.totalEntities > 0 ? serverEntities.offset + 1 : 0;
  const endIdx = serverEntities ? Math.min(serverEntities.offset + items.length, serverEntities.totalEntities) : 0;

  function renderSortButton(col: AdsEntitySortBy, label: string) {
    const active = sortBy === col;
    return (
      <button
        type="button"
        onClick={() => onToggleSort(col)}
        aria-label={`Sắp xếp theo ${label} (${active && sortDir === 'desc' ? 'giảm dần' : 'tăng dần'})`}
        className={`inline-flex items-center gap-1 font-medium hover:text-foreground ${active ? 'text-[#2457D6]' : ''}`}
      >
        <span>{label}</span>
        <ArrowUpDown className="size-3" aria-hidden="true" />
      </button>
    );
  }

  function ariaSortFor(col: AdsEntitySortBy): 'ascending' | 'descending' | undefined {
    if (!useServer || sortBy !== col) return undefined;
    return sortDir === 'desc' ? 'descending' : 'ascending';
  }

  return (
    <div className="space-y-2">
      {hasMultiDayRollup && (
        <p className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50/90 px-3 py-1.5 text-[11px] text-slate-700" data-testid="ads-non-additive-disclosure">
          <Info className="size-3.5 shrink-0 text-[#2457D6]" aria-hidden="true" />
          <span>
            <strong>Reach &amp; Tần suất (Frequency)</strong> là chỉ số không cộng gộp trên nhiều ngày nên không tự cộng tổng khi gộp kỳ; các chỉ số tỷ lệ (CTR, CPC, CPM, CPL) được tính có trọng số từ tổng mẫu số hợp lệ.
          </span>
        </p>
      )}

      <div className="overflow-x-auto rounded-lg border border-border" role="region" aria-label="Bảng tổng hợp thực thể quảng cáo" tabIndex={0}>
        <table className="w-full text-left text-sm">
          <thead className="bg-muted/40 text-xs text-muted-foreground">
            <tr>
              <th scope="col" className="max-w-[240px] px-2 py-2 font-medium">Thực thể / Chiến dịch</th>
              <th scope="col" className="px-2 py-2 font-medium">Nền tảng</th>
              <th scope="col" aria-sort={ariaSortFor('periodEnd')} className="px-2 py-2 font-medium">{useServer ? renderSortButton('periodEnd', 'Kỳ báo cáo') : 'Kỳ báo cáo'}</th>
              <th scope="col" aria-sort={ariaSortFor('impressions')} className="px-2 py-2 text-right font-medium">{useServer ? renderSortButton('impressions', 'Lượt hiển thị') : 'Lượt hiển thị'}</th>
              <th scope="col" aria-sort={ariaSortFor('clicks')} className="px-2 py-2 text-right font-medium">{useServer ? renderSortButton('clicks', 'Lượt nhấp') : 'Lượt nhấp'}</th>
              <th scope="col" className="px-2 py-2 text-right font-medium">CTR</th>
              <th scope="col" className="px-2 py-2 text-right font-medium">CPC / CPM</th>
              <th scope="col" aria-sort={ariaSortFor('leads')} className="px-2 py-2 text-right font-medium">{useServer ? renderSortButton('leads', 'Leads / CPL') : 'Leads / CPL'}</th>
              <th scope="col" aria-sort={ariaSortFor('spend')} className="sticky right-0 bg-muted/95 px-2 py-2 text-right font-medium shadow-[-4px_0_6px_-4px_rgba(15,23,42,0.08)]">{useServer ? renderSortButton('spend', 'Chi tiêu') : 'Chi tiêu'}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border/70">
            {loading ? (
              <tr>
                <td colSpan={9} className="px-3 py-6 text-center text-xs text-muted-foreground">Đang tổng hợp toàn bộ thực thể từ máy chủ…</td>
              </tr>
            ) : useServer ? (
              items.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-3 py-6 text-center text-xs text-muted-foreground">Không có thực thể nào khớp bộ lọc hiện tại.</td>
                </tr>
              ) : (
                items.map((item) => {
                  const resolved = item.metadataStatus === 'resolved' && Boolean(item.displayName?.trim());
                  const ctrText = item.ctr !== null ? `${(item.ctr * 100).toFixed(2)}%` : UNKNOWN_LABEL;
                  const cpcText = item.cpc !== null ? formatCurrencyAmount(item.cpc, item.currency) : '—';
                  const cpmText = item.cpm !== null ? formatCurrencyAmount(item.cpm, item.currency) : '—';
                  const leadsText = item.leads !== null ? formatIntegerMetric(item.leads) : '—';
                  const cplText = item.cpl !== null ? formatCurrencyAmount(item.cpl, item.currency) : '—';
                  const spendText = item.dayCount === 1 && item.exactSingleDaySpend?.includes('.')
                    ? item.exactSingleDaySpend
                    : (item.spend !== null ? formatCurrencyAmount(item.spend, item.currency) : UNKNOWN_LABEL);
                  const nonAdditive = hasNonAdditiveSkipped(item.nonAdditiveMetricsSkipped);
                  return (
                    <tr key={`${item.provider}|${item.entityLevel}|${item.entityId}|${item.currency}|${item.dataOrigin}`} className="hover:bg-muted/20" data-testid="ads-campaign-summary-row">
                      <td className="max-w-[240px] px-2 py-2">
                        <div className="flex flex-wrap items-center gap-1">
                          {resolved ? (
                            <span className="truncate font-medium text-[#17233B]">{item.displayName}</span>
                          ) : (
                            <>
                              <span className="font-medium text-amber-900">Chưa có tên từ nền tảng</span>
                              <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] text-amber-900" title="Chạy làm mới metadata để tải tên từ nền tảng">
                                Cần làm mới metadata
                              </span>
                            </>
                          )}
                          {item.status && <span className="rounded border border-border bg-muted/50 px-1 py-0.5 font-mono text-[10px] text-muted-foreground">{item.status}</span>}
                          <StatusChip label={item.dataOrigin === 'live' ? 'LIVE' : item.dataOrigin === 'synthetic' ? 'SYNTHETIC' : 'UNCLASSIFIED'} tone={item.dataOrigin === 'live' ? 'success' : 'warning'} dot={false} />
                        </div>
                        <p className="mt-0.5 truncate font-mono text-[10px] text-muted-foreground" title={item.nativeResourceId || item.entityId}>
                          ID: {item.nativeResourceId || item.entityId} · {formatEntityLevelLabel(item.entityLevel)}
                        </p>
                        <p className="truncate font-mono text-[10px] text-muted-foreground">
                          {item.currency} / {item.units} · {item.dayCount} ngày · {item.queryShape}
                          {nonAdditive ? ' · Reach/Freq: không cộng gộp' : ''}
                        </p>
                      </td>
                      <td className="whitespace-nowrap px-2 py-2 text-xs">
                        <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                          <PlatformLogo platform={item.provider} size="sm" />
                          <span>{reportingProviders[item.provider] ?? item.provider}</span>
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-2 py-2 text-xs text-muted-foreground">
                        <div>{item.minPeriodStart} – {item.maxPeriodEnd}</div>
                        <div className="font-mono text-[10px]">{item.accountTimezone}</div>
                      </td>
                      <td className="px-2 py-2 text-right font-mono text-xs tabular-nums">{item.impressions !== null ? formatIntegerMetric(item.impressions) : UNKNOWN_LABEL}</td>
                      <td className="px-2 py-2 text-right font-mono text-xs tabular-nums">{item.clicks !== null ? formatIntegerMetric(item.clicks) : UNKNOWN_LABEL}</td>
                      <td className="px-2 py-2 text-right font-mono text-xs tabular-nums text-muted-foreground">{ctrText}</td>
                      <td className="px-2 py-2 text-right font-mono text-[11px] tabular-nums text-muted-foreground">
                        <div>CPC: {cpcText}</div>
                        <div>CPM: {cpmText}</div>
                      </td>
                      <td className="px-2 py-2 text-right font-mono text-[11px] tabular-nums">
                        <div className="font-medium text-foreground">{leadsText}</div>
                        <div className="text-muted-foreground">CPL: {cplText}</div>
                      </td>
                      <td className="sticky right-0 whitespace-nowrap bg-card px-2 py-2 text-right font-mono text-xs font-semibold tabular-nums text-[#17233B] shadow-[-4px_0_6px_-4px_rgba(15,23,42,0.08)]">
                        {spendText}
                      </td>
                    </tr>
                  );
                })
              )
            ) : (
              fallbackCampaigns.map((c) => {
                const cpc = c.spend !== null && c.clicks !== null && c.clicks > 0 ? formatCurrencyAmount(c.spend / c.clicks, c.currency) : '—';
                const cpm = c.spend !== null && c.impressions !== null && c.impressions > 0 ? formatCurrencyAmount((c.spend / c.impressions) * 1000, c.currency) : '—';
                return (
                  <tr key={c.key} className="hover:bg-muted/20" data-testid="ads-campaign-summary-row">
                    <td className="px-2.5 py-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className={c.campaignName ? 'font-medium text-[#17233B]' : 'font-medium text-amber-900'}>
                          {c.campaignName ?? 'Chưa có tên từ nền tảng'}
                        </span>
                        {c.campaignStatus && <span className="rounded border border-border bg-muted/50 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">{c.campaignStatus}</span>}
                      </div>
                      <p className="font-mono text-[11px] text-muted-foreground">{c.nativeResourceId}</p>
                      <p className="font-mono text-[10px] text-muted-foreground">{c.currency} / {c.units} · {c.dayCount} ngày ({c.observationCount} bản ghi)</p>
                    </td>
                    <td className="whitespace-nowrap px-2.5 py-2 text-xs">
                      <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                        <PlatformLogo platform={c.provider} size="sm" />
                        <span>{reportingProviders[c.provider] ?? c.provider}</span>
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-2.5 py-2 text-xs text-muted-foreground">
                      <div>{c.periodStart} – {c.periodEnd}</div>
                      <div className="font-mono text-[10px]">{c.accountTimezone}</div>
                    </td>
                    <td className="px-2.5 py-2 text-right font-mono text-xs tabular-nums">{c.impressions !== null ? formatIntegerMetric(c.impressions) : UNKNOWN_LABEL}</td>
                    <td className="px-2.5 py-2 text-right font-mono text-xs tabular-nums">{c.clicks !== null ? formatIntegerMetric(c.clicks) : UNKNOWN_LABEL}</td>
                    <td className="px-2.5 py-2 text-right font-mono text-xs tabular-nums text-muted-foreground">{c.ctrPercent !== null ? `${c.ctrPercent.toFixed(2)}%` : UNKNOWN_LABEL}</td>
                    <td className="px-2.5 py-2 text-right font-mono text-[11px] tabular-nums text-muted-foreground"><div>CPC: {cpc}</div><div>CPM: {cpm}</div></td>
                    <td className="px-2.5 py-2 text-right font-mono text-[11px] tabular-nums text-muted-foreground">—</td>
                    <td className="px-2.5 py-2 text-right font-mono text-xs font-semibold tabular-nums text-[#17233B]">
                      {c.exactSingleDayRawSpend ?? (c.spend !== null ? formatCurrencyAmount(c.spend, c.currency) : UNKNOWN_LABEL)}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {serverEntities && (
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs text-muted-foreground" data-testid="ads-entities-pagination">
          <span>
            Đang xem <strong>{startIdx}–{endIdx}</strong> / <strong>{formatIntegerMetric(serverEntities.totalEntities)}</strong> thực thể
            {' '}(tổng hợp từ <strong>{formatIntegerMetric(serverEntities.totalObservations)}</strong> bản ghi ngày · đối soát nguồn: UNKNOWN)
          </span>
          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-7 px-2 text-xs"
              disabled={loading || serverEntities.offset <= 0}
              onClick={() => onChangeOffset(Math.max(0, serverEntities.offset - serverEntities.limit))}
              data-testid="ads-entities-prev-btn"
            >
              <ChevronLeft className="size-3.5" aria-hidden="true" />Trước
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-7 px-2 text-xs"
              disabled={loading || serverEntities.nextOffset === null}
              onClick={() => serverEntities.nextOffset !== null && onChangeOffset(serverEntities.nextOffset)}
              data-testid="ads-entities-next-btn"
            >
              Sau<ChevronRight className="size-3.5" aria-hidden="true" />
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
