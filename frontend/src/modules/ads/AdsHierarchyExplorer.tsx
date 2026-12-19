import { useCallback, useEffect, useState } from 'react';
import { ChevronRight, Columns3, Layers, RefreshCw } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { northStart, useSession } from '@/providers/north-start';
import {
  formatCurrencyAmount,
  formatIntegerMetric,
  type AdsReportingRow,
  type ReportingFilters,
} from './ads-reporting-helpers';

type EntityLevel = 'campaign' | 'ad_set' | 'ad';

interface DrillCrumb {
  readonly level: EntityLevel;
  readonly parentEntityId?: string;
  readonly label: string;
}

const LEVEL_LABELS: Readonly<Record<EntityLevel, string>> = {
  campaign: 'Chiến dịch',
  ad_set: 'Nhóm quảng cáo',
  ad: 'Quảng cáo (Ad)',
};

const NEXT_LEVEL: Partial<Record<EntityLevel, EntityLevel>> = {
  campaign: 'ad_set',
  ad_set: 'ad',
};

/**
 * W06-04 Multi-level Ads Hierarchy Explorer (Campaign -> AdSet/AdGroup -> Ad).
 * Calls durable GET /v1/ads/reporting with entityLevel & parentEntityId, preserves
 * original currency (no silent cross-currency summing) and lets operators toggle columns.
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
  const [rows, setRows] = useState<readonly AdsReportingRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [showCtr, setShowCtr] = useState(true);
  const [showCpc, setShowCpc] = useState(true);

  const active = crumbs[crumbs.length - 1] ?? { level: 'campaign' as const, label: 'Tất cả chiến dịch' };

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({
        entityLevel: active.level,
        limit: '50',
        ...(active.parentEntityId ? { parentEntityId: active.parentEntityId } : {}),
        ...(filters.provider ? { provider: filters.provider } : {}),
        ...(filters.periodStart ? { periodStart: filters.periodStart } : {}),
        ...(filters.periodEnd ? { periodEnd: filters.periodEnd } : {}),
        ...(accountFilter ? { advertiserScope: accountFilter } : {}),
      });
      const res = await northStart.request<{ items?: AdsReportingRow[] }>(`/v1/ads/reporting?${params.toString()}`, {
        redirectOnForbidden: false,
      });
      setRows(Array.isArray(res.items) ? res.items : []);
    } catch {
      setError('Không thể tải phân cấp quảng cáo từ máy chủ.');
    } finally {
      setLoading(false);
    }
  }, [active.level, active.parentEntityId, filters.provider, filters.periodStart, filters.periodEnd, accountFilter]);

  useEffect(() => {
    void load();
  }, [generation, load]);

  function drillDown(row: AdsReportingRow) {
    const next = NEXT_LEVEL[active.level];
    if (!next) return;
    const dims = (row.dimensions ?? {}) as Record<string, unknown>;
    const entityId =
      (typeof dims.campaignId === 'string' && active.level === 'campaign' ? dims.campaignId : null) ??
      (typeof dims.adSetId === 'string' && active.level === 'ad_set' ? dims.adSetId : null) ??
      row.nativeResourceId;
    const name =
      (typeof dims.campaignName === 'string' && dims.campaignName) ||
      (typeof dims.adSetName === 'string' && dims.adSetName) ||
      row.nativeResourceId;
    setCrumbs((prev) => [...prev, { level: next, parentEntityId: entityId, label: name }]);
  }

  return (
    <section
      className="rounded-xl border border-border bg-card p-4 shadow-xs space-y-3"
      data-testid="ads-hierarchy-explorer"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Layers className="size-4 text-[#2457D6]" aria-hidden="true" />
          <h2 className="text-sm font-semibold text-[#17233B]">Phân cấp quảng cáo (Chiến dịch → Nhóm → Ad)</h2>
          <Badge variant="outline" className="text-[11px]">{LEVEL_LABELS[active.level]}</Badge>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            type="button"
            size="sm"
            variant={showCtr ? 'secondary' : 'outline'}
            className="h-7 gap-1 text-xs"
            onClick={() => setShowCtr((v) => !v)}
          >
            <Columns3 className="size-3" /> CTR
          </Button>
          <Button
            type="button"
            size="sm"
            variant={showCpc ? 'secondary' : 'outline'}
            className="h-7 gap-1 text-xs"
            onClick={() => setShowCpc((v) => !v)}
          >
            <Columns3 className="size-3" /> CPC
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
              onClick={() => setCrumbs(crumbs.slice(0, idx + 1))}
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
                {NEXT_LEVEL[active.level] && <th className="py-2 text-right font-medium">Xem sâu</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-border/70">
              {rows.map((r) => {
                const m = (r.latestMetrics ?? {}) as Record<string, string | number | null | undefined>;
                const dims = (r.dimensions ?? {}) as Record<string, string | undefined>;
                const spend = Number(m.spend ?? 0);
                const impressions = Number(m.impressions ?? 0);
                const clicks = Number(m.clicks ?? 0);
                const ctr = impressions > 0 ? `${((clicks / impressions) * 100).toFixed(2)}%` : 'UNKNOWN';
                const cpc = clicks > 0 ? formatCurrencyAmount(spend / clicks, r.currency) : 'UNKNOWN';
                const title = dims.adName || dims.adSetName || dims.campaignName || r.nativeResourceId;
                return (
                  <tr key={r.id} className="hover:bg-muted/30" data-testid="ads-hierarchy-row">
                    <td className="py-2 pr-3 font-medium text-[#17233B]">{title}</td>
                    <td className="py-2 pr-3">{r.currency}</td>
                    <td className="py-2 pr-3 text-right tabular-nums">{formatCurrencyAmount(spend, r.currency)}</td>
                    <td className="py-2 pr-3 text-right tabular-nums">{formatIntegerMetric(impressions)}</td>
                    <td className="py-2 pr-3 text-right tabular-nums">{formatIntegerMetric(clicks)}</td>
                    {showCtr && <td className="py-2 pr-3 text-right tabular-nums">{ctr}</td>}
                    {showCpc && <td className="py-2 pr-3 text-right tabular-nums">{cpc}</td>}
                    {NEXT_LEVEL[active.level] && (
                      <td className="py-2 text-right">
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-6 px-2 text-xs text-[#2457D6]"
                          onClick={() => drillDown(r)}
                          data-testid={`ads-drill-${r.id}`}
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
      )}
    </section>
  );
}
