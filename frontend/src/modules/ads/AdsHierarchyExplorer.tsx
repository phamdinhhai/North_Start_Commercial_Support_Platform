import { useCallback, useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Columns3, Layers, RefreshCw } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { northStart, useSession } from '@/providers/north-start';
import {
  formatCurrencyAmount,
  formatIntegerMetric,
  type AdsDataOriginFilter,
  type AdsReportingEntitiesResponse,
  type AdsReportingEntityItem,
  type ReportingFilters,
} from './ads-reporting-helpers';

type HierarchyLevel = 'campaign' | 'ad_set' | 'ad';

interface DrillCrumb {
  readonly level: HierarchyLevel;
  readonly parentEntityId?: string;
  readonly label: string;
}

const LEVEL_LABELS: Readonly<Record<HierarchyLevel, string>> = {
  campaign: 'Chiến dịch',
  ad_set: 'Nhóm quảng cáo',
  ad: 'Quảng cáo (Ad)',
};

const NEXT_LEVEL: Partial<Record<HierarchyLevel, HierarchyLevel>> = {
  campaign: 'ad_set',
  ad_set: 'ad',
};

const ORIGIN_OPTIONS: readonly { readonly value: AdsDataOriginFilter; readonly label: string }[] = [
  { value: 'live', label: 'Dữ liệu thật (Live)' },
  { value: 'synthetic', label: 'Dữ liệu mẫu (Synthetic)' },
  { value: 'all', label: 'Tất cả' },
];

const PAGE_LIMIT = 50;

/**
 * W06-04 Multi-level Ads Hierarchy Explorer (Campaign -> AdSet/AdGroup -> Ad).
 * Consumes GET /v1/ads/reporting/entities with entityLevel, parentEntityId, dataOrigin scoping,
 * server pagination, resolved display names, and honest UNKNOWN handling (no zero-coercion per I-08).
 */
export function AdsHierarchyExplorer({
  filters,
  accountFilter,
}: {
  readonly filters: ReportingFilters;
  readonly accountFilter?: string;
}) {
  const { generation } = useSession();
  const [crumbs, setCrumbs] = useState<readonly DrillCrumb[]>([{ level: 'campaign', label: 'Tất cả chiến dịch' }]);
  const [dataOrigin, setDataOrigin] = useState<AdsDataOriginFilter>('live');
  const [offset, setOffset] = useState(0);
  const [response, setResponse] = useState<AdsReportingEntitiesResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [showCtr, setShowCtr] = useState(true);
  const [showCpc, setShowCpc] = useState(true);
  const [showLeads, setShowLeads] = useState(true);

  const active = crumbs[crumbs.length - 1] ?? { level: 'campaign' as const, label: 'Tất cả chiến dịch' };

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({
        entityLevel: active.level,
        dataOrigin,
        limit: String(PAGE_LIMIT),
        offset: String(offset),
        sortBy: 'spend',
        sortDir: 'desc',
        ...(active.parentEntityId ? { parentEntityId: active.parentEntityId } : {}),
        ...(filters.provider ? { provider: filters.provider } : {}),
        ...(filters.periodStart ? { periodStart: filters.periodStart } : {}),
        ...(filters.periodEnd ? { periodEnd: filters.periodEnd } : {}),
        ...(accountFilter ? { advertiserScope: accountFilter } : {}),
      });
      const res = await northStart.request<AdsReportingEntitiesResponse>(`/v1/ads/reporting/entities?${params.toString()}`, {
        redirectOnForbidden: false,
      });
      setResponse(res && Array.isArray(res.items) ? res : {
        items: [], totalEntities: 0, totalObservations: 0, limit: PAGE_LIMIT, offset, nextOffset: null, attribution: 'UNKNOWN', revenue: 'UNKNOWN',
      });
    } catch {
      setError('Không thể tải phân cấp quảng cáo từ máy chủ.');
    } finally {
      setLoading(false);
    }
  }, [active.level, active.parentEntityId, dataOrigin, offset, filters.provider, filters.periodStart, filters.periodEnd, accountFilter]);

  useEffect(() => {
    void load();
  }, [generation, load]);

  function drillDown(item: AdsReportingEntityItem) {
    const next = NEXT_LEVEL[active.level];
    if (!next) return;
    const entityId = item.entityId || item.nativeResourceId;
    const label = item.displayName?.trim() || `Chưa có tên (${entityId})`;
    setOffset(0);
    setCrumbs((prev) => [...prev, { level: next, parentEntityId: entityId, label }]);
  }

  function selectOrigin(next: AdsDataOriginFilter) {
    setDataOrigin(next);
    setOffset(0);
  }

  const rows = response?.items ?? [];
  const startIdx = response && response.totalEntities > 0 ? response.offset + 1 : 0;
  const endIdx = response ? Math.min(response.offset + rows.length, response.totalEntities) : 0;

  return (
    <section className="space-y-3 rounded-xl border border-border bg-card p-4 shadow-xs" data-testid="ads-hierarchy-explorer">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Layers className="size-4 text-[#2457D6]" aria-hidden="true" />
          <h2 className="text-sm font-semibold text-[#17233B]">Phân cấp quảng cáo (Chiến dịch → Nhóm → Ad)</h2>
          <Badge variant="outline" className="text-[11px]">{LEVEL_LABELS[active.level]}</Badge>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <div className="inline-flex rounded-md border border-border bg-muted/30 p-0.5 text-[11px]" role="group" aria-label="Nguồn dữ liệu phân cấp">
            {ORIGIN_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                aria-pressed={dataOrigin === opt.value}
                data-testid={`hierarchy-origin-${opt.value}`}
                onClick={() => selectOrigin(opt.value)}
                className={`rounded px-2 py-0.5 font-medium ${dataOrigin === opt.value ? 'bg-background text-[#2457D6] shadow-2xs' : 'text-muted-foreground hover:text-foreground'}`}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <Button type="button" size="sm" variant={showCtr ? 'secondary' : 'outline'} className="h-7 gap-1 text-xs" onClick={() => setShowCtr((v) => !v)}>
            <Columns3 className="size-3" /> CTR
          </Button>
          <Button type="button" size="sm" variant={showCpc ? 'secondary' : 'outline'} className="h-7 gap-1 text-xs" onClick={() => setShowCpc((v) => !v)}>
            <Columns3 className="size-3" /> CPC
          </Button>
          <Button type="button" size="sm" variant={showLeads ? 'secondary' : 'outline'} className="h-7 gap-1 text-xs" onClick={() => setShowLeads((v) => !v)}>
            <Columns3 className="size-3" /> Leads / CPL
          </Button>
          <Button type="button" size="sm" variant="ghost" className="h-7 gap-1 text-xs" onClick={() => void load()} disabled={loading}>
            <RefreshCw className={`size-3 ${loading ? 'animate-spin' : ''}`} /> Làm mới
          </Button>
        </div>
      </div>

      {/* Breadcrumbs */}
      <nav aria-label="Điều hướng phân cấp quảng cáo" className="flex flex-wrap items-center gap-1 text-xs" data-testid="ads-hierarchy-breadcrumbs">
        {crumbs.map((c, idx) => (
          <span key={`${c.level}-${idx}`} className="inline-flex items-center gap-1">
            {idx > 0 && <ChevronRight className="size-3 text-muted-foreground" />}
            <button
              type="button"
              onClick={() => { setOffset(0); setCrumbs(crumbs.slice(0, idx + 1)); }}
              className={`rounded px-1.5 py-0.5 ${idx === crumbs.length - 1 ? 'bg-[#EEF4FF] font-semibold text-[#2457D6]' : 'text-muted-foreground hover:text-foreground'}`}
            >
              {c.label}
            </button>
          </span>
        ))}
      </nav>

      {error && <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-800">{error}</p>}

      {loading ? (
        <p className="py-4 text-xs text-muted-foreground">Đang tải bảng phân cấp…</p>
      ) : rows.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border p-3 text-xs text-muted-foreground">
          Chưa có bản ghi cấp <strong>{LEVEL_LABELS[active.level]}</strong> trong phạm vi đã lọc.
        </p>
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-border text-muted-foreground">
                  <th className="py-2 pr-3 font-medium">Đối tượng ({LEVEL_LABELS[active.level]})</th>
                  <th className="py-2 pr-3 font-medium">Tiền tệ</th>
                  <th className="py-2 pr-3 text-right font-medium">Chi tiêu</th>
                  <th className="py-2 pr-3 text-right font-medium">Hiển thị</th>
                  <th className="py-2 pr-3 text-right font-medium">Nhấp</th>
                  {showCtr && <th className="py-2 pr-3 text-right font-medium">CTR</th>}
                  {showCpc && <th className="py-2 pr-3 text-right font-medium">CPC</th>}
                  {showLeads && <th className="py-2 pr-3 text-right font-medium">Leads / CPL</th>}
                  {NEXT_LEVEL[active.level] && <th className="py-2 text-right font-medium">Xem sâu</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-border/70">
                {rows.map((item) => {
                  const resolved = item.metadataStatus === 'resolved' && Boolean(item.displayName?.trim());
                  const spendDisplay = item.spend !== null ? formatCurrencyAmount(item.spend, item.currency) : 'UNKNOWN';
                  const impressionsDisplay = item.impressions !== null ? formatIntegerMetric(item.impressions) : 'UNKNOWN';
                  const clicksDisplay = item.clicks !== null ? formatIntegerMetric(item.clicks) : 'UNKNOWN';
                  const ctrDisplay = item.ctr !== null ? `${item.ctr.toFixed(2)}%` : 'UNKNOWN';
                  const cpcDisplay = item.cpc !== null ? formatCurrencyAmount(item.cpc, item.currency) : 'UNKNOWN';
                  const leadsDisplay = item.leads !== null ? formatIntegerMetric(item.leads) : 'UNKNOWN';
                  const cplDisplay = item.cpl !== null ? formatCurrencyAmount(item.cpl, item.currency) : '—';
                  const rowKey = `${item.provider}|${item.entityLevel}|${item.entityId}|${item.currency}|${item.dataOrigin}`;
                  return (
                    <tr key={rowKey} className="hover:bg-muted/30" data-testid="ads-hierarchy-row">
                      <td className="py-2 pr-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className={resolved ? 'font-medium text-[#17233B]' : 'font-medium text-amber-900'}>
                            {resolved ? item.displayName : 'Chưa có tên từ nền tảng'}
                          </span>
                          <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${item.dataOrigin === 'live' ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-900'}`}>
                            {item.dataOrigin === 'live' ? 'LIVE' : 'SYNTHETIC'}
                          </span>
                        </div>
                        <p className="font-mono text-[10px] text-muted-foreground">
                          ID: {item.entityId || item.nativeResourceId} · {item.dayCount} ngày ({item.minPeriodStart} – {item.maxPeriodEnd})
                        </p>
                      </td>
                      <td className="py-2 pr-3 font-mono">{item.currency}</td>
                      <td className="py-2 pr-3 text-right font-mono tabular-nums">{spendDisplay}</td>
                      <td className="py-2 pr-3 text-right font-mono tabular-nums">{impressionsDisplay}</td>
                      <td className="py-2 pr-3 text-right font-mono tabular-nums">{clicksDisplay}</td>
                      {showCtr && <td className="py-2 pr-3 text-right font-mono tabular-nums">{ctrDisplay}</td>}
                      {showCpc && <td className="py-2 pr-3 text-right font-mono tabular-nums">{cpcDisplay}</td>}
                      {showLeads && (
                        <td className="py-2 pr-3 text-right font-mono tabular-nums">
                          <div>{leadsDisplay}</div>
                          <div className="text-[10px] text-muted-foreground">CPL: {cplDisplay}</div>
                        </td>
                      )}
                      {NEXT_LEVEL[active.level] && (
                        <td className="py-2 text-right">
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            className="h-6 px-2 text-xs text-[#2457D6]"
                            onClick={() => drillDown(item)}
                            data-testid={`ads-drill-${item.entityId || item.nativeResourceId}`}
                          >
                            Xem {LEVEL_LABELS[NEXT_LEVEL[active.level]!]} →
                          </Button>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {response && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-2 text-[11px] text-muted-foreground" data-testid="ads-hierarchy-pagination">
              <span>
                Đang xem <strong>{startIdx}–{endIdx}</strong> / <strong>{formatIntegerMetric(response.totalEntities)}</strong> thực thể
                {' '}(tổng hợp từ <strong>{formatIntegerMetric(response.totalObservations)}</strong> bản ghi ngày · Reach/Tần suất không cộng gộp nhiều ngày)
              </span>
              <div className="flex items-center gap-1.5">
                <Button type="button" size="sm" variant="outline" className="h-7 px-2 text-xs" disabled={loading || response.offset <= 0} onClick={() => setOffset(Math.max(0, response.offset - response.limit))}>
                  <ChevronLeft className="size-3.5" aria-hidden="true" />Trước
                </Button>
                <Button type="button" size="sm" variant="outline" className="h-7 px-2 text-xs" disabled={loading || response.nextOffset === null} onClick={() => response.nextOffset !== null && setOffset(response.nextOffset)}>
                  Sau<ChevronRight className="size-3.5" aria-hidden="true" />
                </Button>
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
}
