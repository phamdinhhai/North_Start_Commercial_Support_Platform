import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, ArrowUpRight, CheckCircle2, HelpCircle, Sparkles, TrendingUp } from 'lucide-react';
import { Link } from 'react-router';
import { PlatformLogo } from '@/components/PlatformLogo';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { northStart, useSession } from '@/providers/north-start';
import {
  formatCurrencyAmount,
  formatEntityLevelLabel,
  formatIntegerMetric,
  reportingProviders,
  type AdsEntityLevel,
  type AdsReportingEntitiesResponse,
  type AdsReportingEntityItem,
  type ReportingFilters,
} from './ads-reporting-helpers';

type TriageBucket = 'all' | 'action_needed' | 'scale_opportunity' | 'insufficient_data';

interface ClassifiedEntity {
  readonly item: AdsReportingEntityItem;
  readonly bucket: Exclude<TriageBucket, 'all'> | 'healthy';
  readonly reason: string;
  readonly suggestedHypothesis: string;
}

function classifyEntity(item: AdsReportingEntityItem): ClassifiedEntity {
  const name = item.displayName?.trim() || item.entityId;
  const hasSpend = item.spend !== null && item.spend > 0;
  const hasImp = item.impressions !== null && item.impressions > 0;
  const ctrPct = item.ctr !== null ? item.ctr * 100 : null;
  const results = (item.leads ?? 0) + (item.conversions ?? 0) + (item.messagingStarted ?? 0);

  if (item.spend === null || item.impressions === null || item.metadataStatus === 'unresolved') {
    return {
      item,
      bucket: 'insufficient_data',
      reason: item.metadataStatus === 'unresolved'
        ? 'Thiếu tên thực thể từ nền tảng · Cần đồng bộ lại metadata'
        : 'Thiếu dữ liệu chi tiêu hoặc lượt hiển thị từ nền tảng',
      suggestedHypothesis: `Đồng bộ và đối soát lại dữ liệu gốc cho ${name} trước khi ra quyết định ngân sách.`,
    };
  }

  if (hasSpend && item.clicks === 0) {
    return {
      item,
      bucket: 'action_needed',
      reason: 'Có chi tiêu nhưng chưa phát sinh lượt nhấp (0 click)',
      suggestedHypothesis: `Kiểm tra phân phối & tạm dừng thử nghiệm ${name} do phát sinh chi tiêu nhưng 0 lượt nhấp.`,
    };
  }

  if (hasImp && item.impressions! >= 1000 && ctrPct !== null && ctrPct < 0.8) {
    return {
      item,
      bucket: 'action_needed',
      reason: `CTR thấp (${ctrPct.toFixed(2)}% < 0.80%) · Có dấu hiệu mỏi Creative`,
      suggestedHypothesis: `Thay mới Creative / điều chỉnh tệp mục tiêu cho ${name} do CTR chỉ đạt ${ctrPct.toFixed(2)}%.`,
    };
  }

  if (hasSpend && hasImp && item.impressions! >= 5000 && results === 0 && (item.clicks ?? 0) >= 30) {
    return {
      item,
      bucket: 'action_needed',
      reason: 'Đã có lượt nhấp nhưng chưa ghi nhận kết quả gốc trên nền tảng',
      suggestedHypothesis: `Rà soát luồng đích (tin nhắn / form / landing page) của ${name} vì đã có ${item.clicks} click nhưng 0 kết quả gốc.`,
    };
  }

  if (ctrPct !== null && ctrPct >= 2.0 && (results > 0 || (item.clicks ?? 0) >= 100)) {
    return {
      item,
      bucket: 'scale_opportunity',
      reason: `CTR tốt (${ctrPct.toFixed(2)}%)${results > 0 ? ` · ${formatIntegerMetric(results)} kết quả gốc` : ''}`,
      suggestedHypothesis: `Thử nghiệm tăng ngân sách thủ công 15–20% cho ${name} nhờ CTR đạt ${ctrPct.toFixed(2)}%.`,
    };
  }

  return {
    item,
    bucket: 'healthy',
    reason: 'Phân phối ổn định trong ngưỡng theo dõi',
    suggestedHypothesis: `Theo dõi thêm 3–5 ngày với ${name} trước khi điều chỉnh ngân sách.`,
  };
}

export function AdsOptimizationQueuePanel({
  filters,
  accountFilter = '',
  onSelectTargetForExperiment,
}: {
  readonly filters: ReportingFilters;
  readonly accountFilter?: string;
  readonly onSelectTargetForExperiment?: (provider: string, targetRef: string, hypothesis: string) => void;
}) {
  const { generation } = useSession();
  const [entityLevel, setEntityLevel] = useState<AdsEntityLevel>('campaign');
  const [triage, setTriage] = useState<TriageBucket>('all');
  const [page, setPage] = useState(1);
  const pageSize = 20;
  const [loading, setLoading] = useState(true);
  const [items, setItems] = useState<readonly AdsReportingEntityItem[]>([]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    const params = new URLSearchParams({
      entityLevel,
      dataOrigin: 'all',
      sortBy: 'spend',
      sortDir: 'desc',
      limit: '100',
      offset: '0',
    });
    if (filters.provider) params.set('provider', filters.provider);
    if (filters.periodStart) params.set('periodStart', filters.periodStart);
    if (filters.periodEnd) params.set('periodEnd', filters.periodEnd);
    if (accountFilter) params.set('advertiserScope', accountFilter);

    void northStart.request<AdsReportingEntitiesResponse>(`/v1/ads/reporting/entities?${params.toString()}`, {
      signal: controller.signal,
      redirectOnForbidden: false,
    }).then((res) => {
      if (!controller.signal.aborted) {
        const raw = Array.isArray(res?.items) ? res.items : [];
        const hasLive = raw.some((r) => r.dataOrigin === 'live');
        setItems(hasLive ? raw.filter((r) => r.dataOrigin === 'live') : raw);
      }
    }).catch(() => {
      if (!controller.signal.aborted) setItems([]);
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [generation, filters.provider, filters.periodStart, filters.periodEnd, accountFilter, entityLevel]);

  useEffect(() => {
    setPage(1);
  }, [triage, entityLevel, filters.provider, accountFilter]);

  const classified = useMemo(() => items.map(classifyEntity), [items]);
  const counts = useMemo(() => ({
    all: classified.length,
    action_needed: classified.filter((c) => c.bucket === 'action_needed').length,
    scale_opportunity: classified.filter((c) => c.bucket === 'scale_opportunity').length,
    insufficient_data: classified.filter((c) => c.bucket === 'insufficient_data').length,
  }), [classified]);

  const visible = useMemo(() => {
    if (triage === 'all') return classified;
    return classified.filter((c) => c.bucket === triage);
  }, [classified, triage]);

  return (
    <section className="space-y-3 rounded-xl border border-border bg-card p-4 shadow-2xs" data-testid="ads-optimization-queue">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Sparkles className="size-4 text-[#2457D6]" aria-hidden="true" />
          <h2 className="text-sm font-semibold text-[#17233B]">Hàng đợi tối ưu quảng cáo</h2>
          <Badge variant="outline" className="text-[11px]">Chỉ đề xuất · Không tự ghi nền tảng ngoài</Badge>
        </div>
        <div className="inline-flex rounded-lg border border-border bg-muted/30 p-0.5 text-xs" role="group" aria-label="Cấp thực thể tối ưu">
          {(['campaign', 'ad_set', 'ad'] as const).map((lvl) => (
            <button
              key={lvl}
              type="button"
              onClick={() => setEntityLevel(lvl)}
              className={`rounded-md px-2.5 py-1 font-medium transition-colors ${entityLevel === lvl ? 'bg-white text-[#2457D6] shadow-2xs' : 'text-muted-foreground hover:text-foreground'}`}
            >
              {formatEntityLevelLabel(lvl)}
            </button>
          ))}
        </div>
      </div>

      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        {([
          { id: 'all', label: 'Tất cả thực thể', count: counts.all, icon: CheckCircle2, tone: 'text-slate-700 bg-slate-50 border-slate-200' },
          { id: 'action_needed', label: 'Cần xử lý', count: counts.action_needed, icon: AlertTriangle, tone: 'text-rose-700 bg-rose-50/70 border-rose-200' },
          { id: 'scale_opportunity', label: 'Cơ hội mở rộng', count: counts.scale_opportunity, icon: TrendingUp, tone: 'text-emerald-700 bg-emerald-50/70 border-emerald-200' },
          { id: 'insufficient_data', label: 'Thiếu dữ liệu', count: counts.insufficient_data, icon: HelpCircle, tone: 'text-amber-800 bg-amber-50/70 border-amber-200' },
        ] as const).map((card) => {
          const Icon = card.icon;
          const active = triage === card.id;
          return (
            <button
              key={card.id}
              type="button"
              onClick={() => setTriage(card.id)}
              data-testid={`opt-bucket-${card.id}`}
              className={`flex items-center justify-between rounded-lg border px-3 py-2 text-left transition-all ${card.tone} ${active ? 'ring-2 ring-[#2457D6] ring-offset-1' : 'hover:opacity-90'}`}
            >
              <div>
                <p className="text-[11px] font-medium opacity-85">{card.label}</p>
                <p className="text-lg font-bold tabular-nums">{card.count}</p>
              </div>
              <Icon className="size-4 opacity-75" aria-hidden="true" />
            </button>
          );
        })}
      </div>

      {loading ? (
        <p className="py-4 text-xs text-muted-foreground">Đang phân tích hiệu suất thực thể quảng cáo…</p>
      ) : visible.length === 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed border-border p-4 text-xs text-muted-foreground">
          <span>
            {items.length === 0
              ? 'Chưa có thực thể quảng cáo nào để rà soát tối ưu. Hãy đồng bộ tài khoản Meta/TikTok/Google Ads.'
              : 'Không có thực thể nào trong nhóm phân loại này.'}
          </span>
          {items.length === 0 && (
            <Link
              to="/integrations"
              className="inline-flex h-7 items-center rounded-md border border-input bg-background px-2.5 text-xs font-medium text-foreground hover:bg-accent"
            >
              Đi tới Trung tâm tích hợp
            </Link>
          )}
        </div>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-slate-200/90">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200/90 bg-slate-50 text-slate-600">
              <tr>
                <th className="px-2.5 py-2 font-medium">Thực thể</th>
                <th className="px-2 py-2 font-medium">Trạng thái tối ưu</th>
                <th className="px-2 py-2 text-right font-medium">Chi tiêu</th>
                <th className="px-2 py-2 text-right font-medium">CTR</th>
                <th className="px-2 py-2 text-right font-medium">Kết quả gốc</th>
                <th className="px-2.5 py-2 text-right font-medium">Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {visible.slice((page - 1) * pageSize, page * pageSize).map(({ item, bucket, reason, suggestedHypothesis }) => {
                const badgeClass = bucket === 'action_needed'
                  ? 'border-rose-200 bg-rose-50 text-rose-800'
                  : bucket === 'scale_opportunity'
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                    : bucket === 'insufficient_data'
                      ? 'border-amber-200 bg-amber-50 text-amber-900'
                      : 'border-slate-200 bg-slate-50 text-slate-700';
                const badgeLabel = bucket === 'action_needed'
                  ? 'Cần xử lý'
                  : bucket === 'scale_opportunity'
                    ? 'Cơ hội mở rộng'
                    : bucket === 'insufficient_data'
                      ? 'Thiếu dữ liệu'
                      : 'Ổn định';
                const results = (item.leads ?? 0) + (item.conversions ?? 0) + (item.messagingStarted ?? 0);
                return (
                  <tr key={`${item.provider}:${item.entityLevel}:${item.entityId}:${item.currency}`} className="hover:bg-slate-50/70">
                    <td className="max-w-[260px] px-2.5 py-2">
                      <div className="flex items-center gap-1.5">
                        <PlatformLogo platform={item.provider} size="sm" />
                        <span className="truncate font-medium text-slate-900" title={`${item.displayName ?? item.entityId} (${item.entityId})`}>
                          {item.displayName?.trim() || 'Chưa có tên từ nền tảng'}
                        </span>
                      </div>
                      <p className="mt-0.5 truncate text-[11px] text-slate-500">
                        {reportingProviders[item.provider] ?? item.provider} · {item.currency}
                      </p>
                    </td>
                    <td className="px-2 py-2">
                      <span className={`inline-block rounded-full border px-2 py-0.5 text-[10px] font-semibold ${badgeClass}`}>{badgeLabel}</span>
                      <p className="mt-0.5 text-[11px] text-slate-600">{reason}</p>
                    </td>
                    <td className="whitespace-nowrap px-2 py-2 text-right font-semibold tabular-nums text-slate-900">
                      {item.spend !== null ? formatCurrencyAmount(item.spend, item.currency) : 'Chưa có dữ liệu'}
                    </td>
                    <td className="whitespace-nowrap px-2 py-2 text-right tabular-nums text-slate-700">
                      {item.ctr !== null ? `${(item.ctr * 100).toFixed(2)}%` : '—'}
                    </td>
                    <td className="whitespace-nowrap px-2 py-2 text-right tabular-nums text-slate-700">
                      {results > 0 ? formatIntegerMetric(results) : '—'}
                    </td>
                    <td className="whitespace-nowrap px-2.5 py-2 text-right">
                      {onSelectTargetForExperiment && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="h-7 gap-1 px-2 text-[11px]"
                          onClick={() => onSelectTargetForExperiment(item.provider, `${item.provider}:${item.entityId}`, suggestedHypothesis)}
                          data-testid={`opt-create-exp-${item.entityId}`}
                        >
                          Lập thí nghiệm <ArrowUpRight className="size-3" aria-hidden="true" />
                        </Button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200/80 bg-slate-50/70 px-3 py-2 text-[11px] text-slate-600">
            <span className="tabular-nums">
              Hiển thị {(page - 1) * pageSize + 1}–{Math.min(page * pageSize, visible.length)} / {visible.length} thực thể
            </span>
            {visible.length > pageSize && (
              <div className="flex items-center gap-1.5">
                <Button type="button" size="sm" variant="outline" className="h-6 px-2 text-[11px]" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>Trước</Button>
                <span className="tabular-nums">Trang {page}/{Math.ceil(visible.length / pageSize)}</span>
                <Button type="button" size="sm" variant="outline" className="h-6 px-2 text-[11px]" disabled={page * pageSize >= visible.length} onClick={() => setPage((p) => p + 1)}>Sau</Button>
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
