import { useEffect, useState } from 'react';
import { AlertTriangle, GitBranch } from 'lucide-react';
import { northStart } from '@/providers/north-start';
import { Badge } from '@/components/ui/badge';

interface ComputedMetric {
  readonly value: number | null;
  readonly status: 'COMPUTED' | 'UNKNOWN';
  readonly unknownReason: string | null;
}

interface ContinuityBucket {
  readonly scopeKey: string;
  readonly provider: string;
  readonly entityName: string | null;
  readonly currency: string;
  readonly dataCoverage: { readonly spendIncomplete: boolean; readonly attributionCertainty: string };
  readonly observedReferral: {
    readonly connectedConversations: number;
    readonly linkedCustomers: number;
    readonly linkedLeads: number;
    readonly qualifiedLeads: number;
    readonly wonDeals: number;
  };
  readonly verifiedOutcome: {
    readonly corroboratedOrders: number;
    readonly uncorroboratedOrders: number;
    readonly verifiedRevenueMinor: number;
    readonly verifiedRevenueStatus: 'CORROBORATED' | 'UNKNOWN';
  };
  readonly unitEconomics: {
    readonly verifiedRoas: ComputedMetric;
    readonly causalAttributionClaimed: false;
  };
}

interface MarketingContinuityResponse {
  readonly window: '7d' | '30d' | 'all';
  readonly summary: {
    readonly totalConversations: number;
    readonly conversationsWithAdReferral: number;
    readonly distinctReferredAdIds: number;
    readonly matchedAdsInObservations: number;
    readonly hasPartialAdsData: boolean;
  };
  readonly deduplicatedPortfolio: {
    readonly distinctCorroboratedOrders: number;
    readonly distinctUncorroboratedOrders: number;
    readonly multiTouchOrderCount: number;
    readonly verifiedRevenueByCurrency: Readonly<Record<string, number>>;
    readonly isAdditiveAcrossBuckets: boolean;
  };
  readonly buckets: readonly ContinuityBucket[];
  readonly disclosures: readonly string[];
}

function fmtMoney(minor: number, currency: string): string {
  if (currency === 'VND') return `${Math.round(minor).toLocaleString('vi-VN')} ₫`;
  return `${minor.toLocaleString('vi-VN')} ${currency}`;
}

export function MarketingAttributionContinuityPanel({ defaultWindow = 'all' }: { readonly defaultWindow?: '7d' | '30d' | 'all' }) {
  const [windowKey, setWindowKey] = useState<'7d' | '30d' | 'all'>(defaultWindow);
  const [data, setData] = useState<MarketingContinuityResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    northStart
      .request<MarketingContinuityResponse>(`/v1/revenue/marketing-continuity?window=${windowKey}`, { redirectOnForbidden: false })
      .then((res) => { if (active) setData(res); })
      .catch((e) => { if (active) setError(e instanceof Error ? e.message : 'Không thể tải chuỗi Marketing → Doanh thu.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [windowKey]);

  const currencies = data ? Object.entries(data.deduplicatedPortfolio.verifiedRevenueByCurrency) : [];

  return (
    <section className="space-y-3 rounded-xl border border-border bg-card p-4" data-testid="marketing-attribution-continuity-panel">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <GitBranch className="size-4 text-[#146760]" aria-hidden="true" />
          <h3 className="text-sm font-semibold text-[#18273A]">Hành trình Quảng cáo → Hội thoại → Doanh thu xác minh</h3>
        </div>
        <div className="flex items-center gap-1.5 text-xs">
          {(['7d', '30d', 'all'] as const).map((w) => (
            <button
              key={w}
              type="button"
              onClick={() => setWindowKey(w)}
              className={`rounded-md px-2.5 py-1 font-medium transition-colors ${windowKey === w ? 'bg-primary text-primary-foreground' : 'border border-border bg-background text-muted-foreground hover:text-foreground'}`}
            >
              {w === 'all' ? 'Toàn thời gian' : w === '30d' ? '30 ngày' : '7 ngày'}
            </button>
          ))}
        </div>
      </div>

      {loading && <p role="status" className="text-xs text-muted-foreground">Đang tổng hợp chuỗi liên kết quảng cáo → doanh thu…</p>}
      {error && <p role="alert" className="rounded bg-[#FDE9E7] px-3 py-2 text-xs text-[#A52B28]">{error}</p>}

      {data && !loading && (
        <>
          <div className="grid gap-2.5 text-xs sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-lg border border-border/70 bg-muted/20 p-2.5">
              <p className="text-muted-foreground">Hội thoại có referral QC</p>
              <p className="mt-0.5 text-base font-semibold tabular-nums text-[#18273A]">
                {data.summary.conversationsWithAdReferral} / {data.summary.totalConversations}
              </p>
            </div>
            <div className="rounded-lg border border-border/70 bg-muted/20 p-2.5">
              <p className="text-muted-foreground">Ad ID khớp dữ liệu Ads</p>
              <p className="mt-0.5 text-base font-semibold tabular-nums text-[#18273A]">
                {data.summary.matchedAdsInObservations} / {data.summary.distinctReferredAdIds}
              </p>
            </div>
            <div className="rounded-lg border border-border/70 bg-muted/20 p-2.5">
              <p className="text-muted-foreground">Đơn đối soát (đã khử trùng lặp)</p>
              <p className="mt-0.5 text-base font-semibold tabular-nums text-[#18273A]">
                {data.deduplicatedPortfolio.distinctCorroboratedOrders}
                {data.deduplicatedPortfolio.multiTouchOrderCount > 0 && (
                  <span className="ml-1.5 text-[11px] font-normal text-[#8A5A00]">({data.deduplicatedPortfolio.multiTouchOrderCount} đa điểm chạm)</span>
                )}
              </p>
            </div>
            <div className="rounded-lg border border-border/70 bg-muted/20 p-2.5">
              <p className="text-muted-foreground">Doanh thu xác minh (khử trùng lặp)</p>
              <p className="mt-0.5 text-base font-semibold tabular-nums text-[#18273A]">
                {currencies.length > 0 ? currencies.map(([c, v]) => fmtMoney(v, c)).join(' · ') : 'Chưa có (UNKNOWN)'}
              </p>
            </div>
          </div>

          {(data.summary.hasPartialAdsData || !data.deduplicatedPortfolio.isAdditiveAcrossBuckets) && (
            <div className="flex items-start gap-2 rounded-lg border border-amber-300/80 bg-amber-50/80 px-3 py-2 text-xs text-amber-950">
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-700" aria-hidden="true" />
              <div className="space-y-0.5">
                {data.summary.hasPartialAdsData && <p>Dữ liệu quảng cáo đang đồng bộ một phần (PARTIAL_DATA) — đơn giá và ROAS hiển thị UNKNOWN để tránh sai lệch.</p>}
                {!data.deduplicatedPortfolio.isAdditiveAcrossBuckets && <p>Có đơn hàng đa điểm chạm (multi-touch): không cộng gộp doanh thu trực tiếp giữa các dòng quảng cáo; xem tổng danh mục đã khử trùng lặp phía trên.</p>}
              </div>
            </div>
          )}

          {data.buckets.length === 0 ? (
            <p className="text-xs text-muted-foreground">Chưa ghi nhận hội thoại mang mã referral quảng cáo trong kỳ đã chọn.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[680px] border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-border text-[11px] text-muted-foreground">
                    <th className="py-2 pr-3 font-medium">Quảng cáo (Ad)</th>
                    <th className="py-2 pr-3 font-medium">Hội thoại</th>
                    <th className="py-2 pr-3 font-medium">KH 360</th>
                    <th className="py-2 pr-3 font-medium">Lead / Đạt chuẩn</th>
                    <th className="py-2 pr-3 font-medium">Deal Won</th>
                    <th className="py-2 pr-3 font-medium">Đơn đối soát</th>
                    <th className="py-2 pr-3 font-medium">Doanh thu xác minh</th>
                    <th className="py-2 font-medium">ROAS xác minh</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60">
                  {data.buckets.slice(0, 12).map((b) => (
                    <tr key={b.scopeKey}>
                      <td className="py-2 pr-3 font-mono text-[11px] text-[#18273A]">
                        <span>{b.entityName ?? b.scopeKey}</span>
                        <Badge variant="outline" className="ml-1.5 text-[10px]">{b.provider}</Badge>
                      </td>
                      <td className="py-2 pr-3 tabular-nums">{b.observedReferral.connectedConversations}</td>
                      <td className="py-2 pr-3 tabular-nums">{b.observedReferral.linkedCustomers}</td>
                      <td className="py-2 pr-3 tabular-nums">{b.observedReferral.linkedLeads} / {b.observedReferral.qualifiedLeads}</td>
                      <td className="py-2 pr-3 tabular-nums">{b.observedReferral.wonDeals}</td>
                      <td className="py-2 pr-3 tabular-nums">{b.verifiedOutcome.corroboratedOrders}</td>
                      <td className="py-2 pr-3 tabular-nums">
                        {b.verifiedOutcome.verifiedRevenueStatus === 'CORROBORATED'
                          ? fmtMoney(b.verifiedOutcome.verifiedRevenueMinor, b.currency)
                          : <span className="text-muted-foreground">UNKNOWN</span>}
                      </td>
                      <td className="py-2 tabular-nums">
                        {b.unitEconomics.verifiedRoas.status === 'COMPUTED' && b.unitEconomics.verifiedRoas.value !== null
                          ? `${b.unitEconomics.verifiedRoas.value.toFixed(2)}x`
                          : <span className="text-muted-foreground">UNKNOWN</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <p className="text-[11px] text-muted-foreground">
            Referral quảng cáo là tín hiệu quan sát (observed referral), không phải khẳng định quy bổ doanh thu nhân quả.
          </p>
        </>
      )}
    </section>
  );
}
