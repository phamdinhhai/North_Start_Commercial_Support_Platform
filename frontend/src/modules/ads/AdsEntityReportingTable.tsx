import { ArrowUpDown, ChevronLeft, ChevronRight, Info, Layers } from 'lucide-react';
import { PlatformLogo } from '@/components/PlatformLogo';
import { Button } from '@/components/ui/button';
import {
  formatCurrencyAmount,
  formatEntityLevelLabel,
  formatIntegerMetric,
  reportingProviders,
  type AdsEntitySortBy,
  type AdsReportingEntitiesResponse,
  type AdsReportingEntityItem,
  type AggregatedCampaignDisplayRow,
} from './ads-reporting-helpers';

const UNKNOWN_LABEL = 'Chưa có dữ liệu';
const PAGE_SIZE_OPTIONS = [25, 50, 100] as const;

function hasNonAdditiveSkipped(val: readonly string[] | boolean | undefined): boolean {
  return Array.isArray(val) ? val.length > 0 : Boolean(val);
}

function formatShortPeriod(start: string, end: string): string {
  const fmt = (iso: string) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
    return m ? `${m[3]}/${m[2]}/${m[1]}` : iso;
  };
  if (start === end) return fmt(start);
  const s = /^(\d{4})-(\d{2})-(\d{2})$/.exec(start);
  const e = /^(\d{4})-(\d{2})-(\d{2})$/.exec(end);
  if (s && e && s[1] === e[1]) return `${s[3]}/${s[2]} – ${e[3]}/${e[2]}/${e[1]}`;
  return `${fmt(start)} – ${fmt(end)}`;
}

export function AdsEntityReportingTable({
  serverEntities,
  fallbackCampaigns,
  loading,
  sortBy,
  sortDir,
  pageSize = 50,
  onToggleSort,
  onChangeOffset,
  onChangePageSize,
  onDrillDown,
}: {
  readonly serverEntities: AdsReportingEntitiesResponse | null;
  readonly fallbackCampaigns: readonly AggregatedCampaignDisplayRow[];
  readonly loading: boolean;
  readonly sortBy: AdsEntitySortBy;
  readonly sortDir: 'asc' | 'desc';
  readonly pageSize?: number;
  readonly onToggleSort: (col: AdsEntitySortBy) => void;
  readonly onChangeOffset: (nextOffset: number) => void;
  readonly onChangePageSize?: (nextLimit: number) => void;
  readonly onDrillDown?: (item: AdsReportingEntityItem) => void;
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
        <p className="flex items-center gap-1.5 rounded-lg border border-slate-200/80 bg-slate-50/80 px-3 py-1.5 text-[11px] text-slate-600" data-testid="ads-non-additive-disclosure">
          <Info className="size-3.5 shrink-0 text-[#2457D6]" aria-hidden="true" />
          <span>
            <strong>Reach &amp; Tần suất (Frequency)</strong> không tự cộng gộp trên nhiều ngày; các chỉ số tỷ lệ (CTR, CPC, CPM, Chi phí/KQ) được tính có trọng số. Kết quả gốc của nền tảng (Tin nhắn Meta, Chuyển đổi TikTok) không đồng nghĩa với Lead CRM.
          </span>
        </p>
      )}

      <div className="overflow-x-auto rounded-lg border border-slate-200/90" role="region" aria-label="Bảng tổng hợp thực thể quảng cáo" tabIndex={0}>
        <table className="w-full text-left text-sm">
          <thead className="border-b border-slate-200/90 bg-slate-50 text-xs text-slate-600">
            <tr>
              <th scope="col" className="min-w-[190px] max-w-[230px] whitespace-nowrap px-2 py-2 font-medium">Thực thể / Chiến dịch</th>
              <th scope="col" className="whitespace-nowrap px-1.5 py-2 font-medium">Nền tảng</th>
              <th scope="col" aria-sort={ariaSortFor('periodEnd')} className="whitespace-nowrap px-1.5 py-2 font-medium">{useServer ? renderSortButton('periodEnd', 'Kỳ dữ liệu') : 'Kỳ dữ liệu'}</th>
              <th scope="col" aria-sort={ariaSortFor('impressions')} className="whitespace-nowrap px-1.5 py-2 text-right font-medium">{useServer ? renderSortButton('impressions', 'Hiển thị') : 'Hiển thị'}</th>
              <th scope="col" aria-sort={ariaSortFor('clicks')} className="whitespace-nowrap px-1.5 py-2 text-right font-medium">{useServer ? renderSortButton('clicks', 'Nhấp') : 'Nhấp'}</th>
              <th scope="col" className="whitespace-nowrap px-1.5 py-2 text-right font-medium">CTR</th>
              <th scope="col" className="whitespace-nowrap px-1.5 py-2 text-right font-medium">CPC / CPM</th>
              <th scope="col" aria-sort={ariaSortFor('leads')} className="whitespace-nowrap px-1.5 py-2 text-right font-medium">{useServer ? renderSortButton('leads', 'Kết quả / Chi phí') : 'Kết quả / Chi phí'}</th>
              <th scope="col" aria-sort={ariaSortFor('spend')} className="sticky right-0 z-10 whitespace-nowrap bg-slate-50 px-2 py-2 text-right font-medium shadow-[-4px_0_6px_-4px_rgba(15,23,42,0.08)]">{useServer ? renderSortButton('spend', 'Chi tiêu') : 'Chi tiêu'}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 bg-white">
            {loading ? (
              <tr>
                <td colSpan={9} className="px-3 py-8 text-center text-xs text-muted-foreground">Đang tổng hợp dữ liệu từ máy chủ…</td>
              </tr>
            ) : useServer ? (
              items.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-3 py-8 text-center text-xs text-muted-foreground">Không có thực thể nào khớp bộ lọc hiện tại.</td>
                </tr>
              ) : (
                items.map((item) => {
                  const resolved = item.metadataStatus === 'resolved' && Boolean(item.displayName?.trim());
                  const ctrText = item.ctr !== null ? `${(item.ctr * 100).toFixed(2)}%` : UNKNOWN_LABEL;
                  const cpcText = item.cpc !== null ? formatCurrencyAmount(item.cpc, item.currency) : '—';
                  const cpmText = item.cpm !== null ? formatCurrencyAmount(item.cpm, item.currency) : '—';
                  const hasLeads = item.leads !== null && item.leads > 0;
                  const hasConv = item.conversions !== null && item.conversions > 0;
                  const hasMsg = (item.messagingStarted ?? 0) > 0;
                  const resultCount = hasLeads ? item.leads! : hasConv ? item.conversions! : hasMsg ? item.messagingStarted! : null;
                  const resultTag = hasLeads ? 'Lead gốc' : hasConv ? 'Chuyển đổi' : hasMsg ? 'Tin nhắn' : null;
                  const costPerResult = resultCount && item.spend !== null ? formatCurrencyAmount(item.spend / resultCount, item.currency) : null;
                  const spendText = item.dayCount === 1 && item.exactSingleDaySpend?.includes('.')
                    ? item.exactSingleDaySpend
                    : (item.spend !== null ? formatCurrencyAmount(item.spend, item.currency) : UNKNOWN_LABEL);
                  const canonicalId = item.nativeResourceId || item.entityId;
                  const periodLabel = item.minPeriodStart === item.maxPeriodEnd
                    ? item.minPeriodStart
                    : `${item.minPeriodStart} – ${item.maxPeriodEnd}`;
                  const canDrill = Boolean(onDrillDown) && (item.entityLevel === 'campaign' || item.entityLevel === 'ad_set' || item.entityLevel === 'adgroup');
                  const drillLabel = item.entityLevel === 'campaign' ? 'Nhóm QC' : 'Quảng cáo';
                  return (
                    <tr
                      key={`${item.provider}|${item.entityLevel}|${item.entityId}|${item.currency}|${item.dataOrigin}`}
                      className="transition-colors hover:bg-slate-50/80"
                      data-testid="ads-campaign-summary-row"
                    >
                      <td className="max-w-[230px] px-2 py-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {resolved ? (
                            <span className="truncate font-medium text-slate-900" title={item.displayName ?? undefined}>{item.displayName}</span>
                          ) : (
                            <>
                              <span className="font-medium text-amber-900">Chưa có tên từ nền tảng</span>
                              <span className="rounded-full bg-amber-100/90 px-2 py-0.5 text-[10px] font-medium text-amber-900" title="Đồng bộ lại nguồn quảng cáo để tải tên chiến dịch từ nền tảng">
                                Chưa có dữ liệu
                              </span>
                            </>
                          )}
                          {item.status && (
                            <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">{item.status}</span>
                          )}
                          {item.dataOrigin === 'synthetic' && (
                            <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900">SYNTHETIC</span>
                          )}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-2">
                          <p
                            className="truncate text-[11px] text-slate-500"
                            title={`ID đầy đủ: ${canonicalId} · ${item.currency} / ${item.units} · Nguồn: ${item.queryShape} · ${item.accountTimezone}`}
                          >
                            {formatEntityLevelLabel(item.entityLevel)} · {item.currency} · {item.dayCount} ngày · #{canonicalId.slice(-6)}
                          </p>
                          {canDrill && onDrillDown && (
                            <button
                              type="button"
                              onClick={() => onDrillDown(item)}
                              data-testid={`ads-drill-${item.entityId}`}
                              className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] font-medium text-[#2457D6] hover:bg-[#EEF4FF]"
                            >
                              <Layers className="size-2.5" aria-hidden="true" />
                              Xem {drillLabel}
                            </button>
                          )}
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-1.5 py-2 text-xs">
                        <span className="inline-flex items-center gap-1.5 font-medium text-slate-800">
                          <PlatformLogo platform={item.provider} size="sm" />
                          <span>{reportingProviders[item.provider] ?? item.provider}</span>
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-1.5 py-2 text-xs text-slate-600" title={`Múi giờ tài khoản: ${item.accountTimezone}`}>
                        <div>{periodLabel}</div>
                        <div className="text-[10px] text-slate-400">{item.accountTimezone}</div>
                      </td>
                      <td className="whitespace-nowrap px-1.5 py-2 text-right text-xs tabular-nums text-slate-800">
                        {item.impressions !== null ? formatIntegerMetric(item.impressions) : UNKNOWN_LABEL}
                      </td>
                      <td className="whitespace-nowrap px-1.5 py-2 text-right text-xs tabular-nums text-slate-800">
                        {item.clicks !== null ? formatIntegerMetric(item.clicks) : UNKNOWN_LABEL}
                      </td>
                      <td className="whitespace-nowrap px-1.5 py-2 text-right text-xs font-medium tabular-nums text-slate-700">{ctrText}</td>
                      <td className="whitespace-nowrap px-1.5 py-2 text-right text-[11px] tabular-nums text-slate-600">
                        <div>CPC: <span className="text-slate-800">{cpcText}</span></div>
                        <div className="text-slate-500">CPM: {cpmText}</div>
                      </td>
                      <td className="whitespace-nowrap px-1.5 py-2 text-right text-xs tabular-nums">
                        {resultCount !== null ? (
                          <>
                            <div className="font-medium text-slate-900">
                              {formatIntegerMetric(resultCount)}
                              {resultTag && <span className="ml-1 text-[10px] font-normal text-slate-500">{resultTag}</span>}
                            </div>
                            {costPerResult && <div className="text-[11px] text-slate-500">{costPerResult}</div>}
                          </>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="sticky right-0 whitespace-nowrap bg-white px-2 py-2 text-right text-xs font-semibold tabular-nums text-[#17233B] shadow-[-4px_0_6px_-4px_rgba(15,23,42,0.08)]">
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
                  <tr key={c.key} className="transition-colors hover:bg-slate-50/80" data-testid="ads-campaign-summary-row">
                    <td className="max-w-[380px] px-3 py-2.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className={c.campaignName ? 'font-medium text-slate-900' : 'font-medium text-amber-900'}>
                          {c.campaignName ?? 'Chưa có tên từ nền tảng (Chưa có dữ liệu)'}
                        </span>
                        {c.campaignStatus && <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">{c.campaignStatus}</span>}
                      </div>
                      <p className="mt-0.5 truncate text-[11px] text-slate-500">ID: {c.nativeResourceId} · {c.dayCount} ngày</p>
                    </td>
                    <td className="whitespace-nowrap px-2.5 py-2.5 text-xs">
                      <span className="inline-flex items-center gap-1.5 font-medium text-slate-800">
                        <PlatformLogo platform={c.provider} size="sm" />
                        <span>{reportingProviders[c.provider] ?? c.provider}</span>
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-2.5 py-2.5 text-xs text-slate-600">
                      <div>{formatShortPeriod(c.periodStart, c.periodEnd)}</div>
                    </td>
                    <td className="whitespace-nowrap px-2.5 py-2.5 text-right text-xs tabular-nums text-slate-800">{c.impressions !== null ? formatIntegerMetric(c.impressions) : '—'}</td>
                    <td className="whitespace-nowrap px-2.5 py-2.5 text-right text-xs tabular-nums text-slate-800">{c.clicks !== null ? formatIntegerMetric(c.clicks) : '—'}</td>
                    <td className="whitespace-nowrap px-2.5 py-2.5 text-right text-xs font-medium tabular-nums text-slate-700">{c.ctrPercent !== null ? `${c.ctrPercent.toFixed(2)}%` : '—'}</td>
                    <td className="whitespace-nowrap px-2.5 py-2.5 text-right text-[11px] tabular-nums text-slate-600"><div>CPC: {cpc}</div><div className="text-slate-500">CPM: {cpm}</div></td>
                    <td className="whitespace-nowrap px-2.5 py-2.5 text-right text-xs tabular-nums text-slate-400">—</td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-right text-xs font-semibold tabular-nums text-[#17233B]">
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
            {' '}(tổng hợp từ <strong>{formatIntegerMetric(serverEntities.totalObservations)}</strong> bản ghi ngày)
          </span>
          <div className="flex flex-wrap items-center gap-2">
            {onChangePageSize && (
              <label className="inline-flex items-center gap-1 text-[11px]">
                <span>Số dòng:</span>
                <select
                  aria-label="Số thực thể mỗi trang"
                  value={pageSize}
                  onChange={(e) => onChangePageSize(Number(e.target.value))}
                  className="h-7 rounded-md border border-input bg-background px-1.5 text-xs text-foreground"
                >
                  {PAGE_SIZE_OPTIONS.map((opt) => (
                    <option key={opt} value={opt}>{opt}</option>
                  ))}
                </select>
              </label>
            )}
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
