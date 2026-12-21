import { useEffect, useRef, useState } from 'react';
import { BarChart3, RefreshCw, ShieldCheck, TrendingUp } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { EmptyState, ErrorNotice } from '@/app/shared';
import { PageHeader } from '@/design-system/components';
import { northStart, useSession } from '@/providers/north-start';
import {
  formatChannelRoas,
  formatCurrencyRecord,
  formatDateTimeVi,
  formatMoneyMinor,
  type AcquisitionToRevenueRow,
  type CurrencyRevenueTotal,
  type RevenueIntelligenceResponse,
  type StatusOccurrenceRow,
} from '@/api/w4-types';
import { PosOrdersContextPanel } from '@/modules/crm/PosOrdersContextPanel';
import { RevenuePeriodsAndAttributionPanels } from './RevenuePeriodsAndAttributionPanels';
import { buildFunnelStages } from './revenue-contract';

type RevenueWindow = '7d' | '30d' | 'all';

const WINDOW_OPTIONS: ReadonlyArray<readonly [RevenueWindow, string]> = [
  ['7d', '7 ngày'],
  ['30d', '30 ngày'],
  ['all', 'Toàn bộ'],
];

function formatChannelLabel(channel: string): string {
  const key = (channel ?? '').trim().toLowerCase();
  if (key === 'meta' || key === 'meta-ads') return 'Meta Ads';
  if (key === 'tiktok' || key === 'tiktok-ads') return 'TikTok Ads';
  if (key === 'google' || key === 'google-ads') return 'Google Ads';
  if (key === 'pancake') return 'Pancake';
  if (key === 'unknown' || !key) return 'Chưa xác định kênh';
  return channel;
}

export function RevenueIntelligencePage() {
  const { generation } = useSession();
  const [windowKey, setWindowKey] = useState<RevenueWindow>('30d');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [data, setData] = useState<RevenueIntelligenceResponse | null>(null);
  const [revision, setRevision] = useState(0);
  const epochRef = useRef(0);

  useEffect(() => {
    const token = ++epochRef.current;
    const ticket = northStart.generation;
    const controller = new AbortController();
    setLoading(true);
    setError('');
    setData(null);

    northStart
      .request<RevenueIntelligenceResponse>(`/v1/revenue/intelligence?window=${encodeURIComponent(windowKey)}`, {
        signal: controller.signal,
        redirectOnForbidden: false,
      })
      .then(result => {
        if (token !== epochRef.current || ticket !== northStart.generation) return;
        setData(result);
      })
      .catch((cause: any) => {
        if (token !== epochRef.current || ticket !== northStart.generation) return;
        if (cause?.name === 'AbortError') return;
        setError(
          cause?.status === 404
            ? 'API Thông tin thương mại & Đối soát doanh thu chưa được bật trên máy chủ.'
            : cause?.status === 403
              ? 'Bạn không có quyền xem dữ liệu Thông tin thương mại.'
              : cause?.message || 'Không thể tải báo cáo Thông tin thương mại.',
        );
      })
      .finally(() => {
        if (token === epochRef.current && ticket === northStart.generation) setLoading(false);
      });

    return () => {
      epochRef.current += 1;
      controller.abort();
    };
  }, [windowKey, revision, generation]);

  const currencies: readonly CurrencyRevenueTotal[] = data?.currencyTotals ?? [];
  const channels: readonly AcquisitionToRevenueRow[] = data?.acquisitionToRevenue ?? [];
  const funnelStages = buildFunnelStages(data?.funnelLeakage);
  const cohort: readonly StatusOccurrenceRow[] = data?.statusOccurrence ?? [];
  const completeness = data?.disclosures?.completeness ?? 'UNKNOWN';
  const revenueRule = data?.disclosures?.revenueRule ?? 'ONLY_CORROBORATED_PAYMENTS_MINUS_REFUNDS';
  const revenueRuleLabel = revenueRule === 'ONLY_CORROBORATED_PAYMENTS_MINUS_REFUNDS'
    ? 'Chỉ tính thanh toán đã đối soát chứng từ trừ hoàn tiền'
    : revenueRule;

  return (
    <div className="space-y-6" data-testid="revenue-intelligence-page">
      <PageHeader
        title="Đối soát Doanh thu & Phân bổ kênh"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex rounded-lg border bg-card p-0.5" role="group" aria-label="Khung thời gian phân tích doanh thu">
              {WINDOW_OPTIONS.map(([key, label]) => (
                <Button
                  key={key}
                  type="button"
                  size="sm"
                  variant={windowKey === key ? 'default' : 'ghost'}
                  aria-pressed={windowKey === key}
                  className="h-7 px-2.5 text-xs"
                  onClick={() => setWindowKey(key)}
                  data-testid={`revenue-window-${key}`}
                >
                  {label}
                </Button>
              ))}
            </div>
            <Button size="sm" variant="outline" disabled={loading} aria-label="Làm mới dữ liệu doanh thu" onClick={() => setRevision(v => v + 1)}>
              <RefreshCw className={`mr-1.5 size-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" /> Làm mới
            </Button>
          </div>
        }
      />

      <details
        className="rounded-[10px] border border-[#BCE3CE] bg-[#E4F4EC]/50 px-3.5 py-2.5 text-xs text-[#136342]"
        data-testid="revenue-disclosure-banner"
      >
        <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-2 select-none">
          <span className="flex items-center gap-2 font-medium">
            <ShieldCheck className="size-4 shrink-0 text-[#146760]" aria-hidden="true" />
            <span>
              Minh bạch: Độ đầy đủ <strong>{completeness === 'UNKNOWN' ? 'Chưa xác định' : completeness}</strong> · {revenueRuleLabel}
            </span>
          </span>
          <span className="flex items-center gap-2">
            {data?.generatedAt && <Badge variant="outline">Cập nhật: {formatDateTimeVi(data.generatedAt)}</Badge>}
            <span className="text-[11px] underline">Chi tiết quy tắc</span>
          </span>
        </summary>
        <p className="mt-2 border-t border-[#BCE3CE]/80 pt-2 leading-5 text-[#18273A]">
          Các đơn hàng và thanh toán chưa đối soát chứng từ giữ trạng thái <strong>UNKNOWN</strong>; kết quả <em>Thắng (Won)</em> do nhân sự ghi nhận không tự động trở thành doanh thu đã xác minh. Đơn hàng trực tiếp gắn với Khách hàng (không qua Deal Pipeline) vẫn được ghi nhận vào Doanh thu xác minh và tách riêng khỏi phễu Deal tuần tự.
        </p>
      </details>

      <ErrorNotice message={error} />
      <div aria-live="polite" aria-atomic="true">
        {loading && <p className="text-sm text-muted-foreground">Đang tải báo cáo đối soát doanh thu…</p>}
      </div>

      {/* Currency-Safe Revenue Corroboration Cards (Never summing mixed currencies) */}
      <section className="space-y-3" data-testid="currency-safe-revenue-section">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold">Đối soát doanh thu theo từng đơn vị tiền tệ</h2>
          <Badge variant="outline">Không cộng gộp đa tiền tệ</Badge>
        </div>
        {!loading && !error && currencies.length === 0 ? (
          <EmptyState title="Chưa có dữ liệu đơn hàng & thanh toán trong khung thời gian này">
            Doanh thu xác minh hiện là UNKNOWN cho tới khi có chứng từ thanh toán được đối soát.
          </EmptyState>
        ) : (
          <div className="space-y-4">
            {currencies.map(row => {
              const totalOrders = row.corroboratedOrdersCount + row.uncorroboratedOrdersCount;
              return (
                <Card key={row.currency} data-testid={`currency-card-${row.currency}`}>
                  <CardHeader className="flex-row items-center justify-between pb-3">
                    <CardTitle className="text-sm font-semibold">Tiền tệ: {row.currency}</CardTitle>
                    <Badge variant="outline">{totalOrders} đơn hàng</Badge>
                  </CardHeader>
                  <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
                    <div className="rounded-lg border p-3">
                      <p className="text-[11px] text-muted-foreground">Tổng đơn hàng</p>
                      <p className="mt-1 text-base font-semibold tabular-nums">{totalOrders}</p>
                      <p className="mt-0.5 text-[11px] text-muted-foreground">
                        Giá trị gộp: {formatMoneyMinor(row.grossOrdersMinor, row.currency)}
                      </p>
                    </div>
                    <div className="rounded-lg border border-amber-200 bg-amber-50/40 p-3">
                      <p className="text-[11px] text-amber-900">Thanh toán chờ đối soát</p>
                      <p className="mt-1 text-base font-semibold tabular-nums text-amber-950">
                        {formatMoneyMinor(row.claimedPaymentsMinor, row.currency)}
                      </p>
                      <p className="mt-0.5 text-[11px] text-amber-900/80">Ghi nhận · Chưa tính doanh thu</p>
                    </div>
                    <div className="rounded-lg border border-emerald-200 bg-emerald-50/50 p-3">
                      <p className="text-[11px] font-medium text-emerald-900">Doanh thu đã xác minh</p>
                      <p className="mt-1 text-base font-semibold tabular-nums text-emerald-950">
                        {formatMoneyMinor(row.verifiedRevenueMinor, row.currency)}
                      </p>
                      <p className="mt-0.5 text-[11px] text-emerald-900/80">
                        {row.corroboratedOrdersCount} đơn đã đối soát (trừ hoàn tiền)
                      </p>
                    </div>
                    <div className="rounded-lg border p-3">
                      <p className="text-[11px] text-muted-foreground">Hoàn tiền</p>
                      <p className="mt-1 text-base font-semibold tabular-nums">
                        {formatMoneyMinor(row.refundedMinor, row.currency)}
                      </p>
                      <p className="mt-0.5 text-[11px] text-muted-foreground">Bút toán ghi giảm theo lịch sử</p>
                    </div>
                    <div className="rounded-lg border bg-muted/30 p-3">
                      <p className="text-[11px] text-muted-foreground">Đơn chưa đối soát</p>
                      <p className="mt-1 text-base font-semibold tabular-nums">{row.uncorroboratedOrdersCount}</p>
                      <p className="mt-0.5 text-[11px] text-muted-foreground">Thiếu chứng từ xác minh</p>
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        )}
      </section>

      {/* Acquisition-to-Revenue Attribution Table (ADR-008) */}
      <Card data-testid="acquisition-to-revenue-table">
        <CardHeader className="flex-row flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle className="flex items-center gap-2 text-base">
              <TrendingUp className="size-4 text-primary" /> Phân bổ kênh tiếp nhận đến doanh thu
            </CardTitle>
            <p className="mt-1 text-xs text-muted-foreground">
              Hiển thị song song credit theo mô hình Last-Touch và First-Touch (không khẳng định nhân quả). Không trộn conversion từ nền tảng quảng cáo vào doanh thu xác minh.
            </p>
          </div>
        </CardHeader>
        <CardContent>
          {channels.length === 0 ? (
            <EmptyState title="Chưa có dữ liệu phân bổ kênh trong khung thời gian này">
              Dữ liệu Acquisition-to-Revenue sẽ xuất hiện khi có Lead, Deal và thanh toán đã đối soát chứng từ.
            </EmptyState>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs" aria-label="Bảng phân bổ Acquisition-to-Revenue">
                <thead>
                  <tr className="border-b text-muted-foreground">
                    <th scope="col" className="py-2.5 pr-3 font-medium">Kênh</th>
                    <th scope="col" className="py-2.5 pr-3 font-medium text-right">Lead</th>
                    <th scope="col" className="py-2.5 pr-3 font-medium text-right">Deal</th>
                    <th scope="col" className="py-2.5 pr-3 font-medium text-right">Thắng (ghi nhận)</th>
                    <th scope="col" className="py-2.5 pr-3 font-medium text-right">Đơn xác minh</th>
                    <th scope="col" className="py-2.5 pr-3 font-medium text-right">Doanh thu Last-Touch</th>
                    <th scope="col" className="py-2.5 pr-3 font-medium text-right">Doanh thu First-Touch</th>
                    <th scope="col" className="py-2.5 text-right font-medium">ROAS</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {channels.map(row => {
                    const lastTouchText = formatCurrencyRecord(row.lastTouchVerifiedByCurrency);
                    const firstTouchText = formatCurrencyRecord(row.firstTouchVerifiedByCurrency);
                    const roasText = formatChannelRoas(row);
                    const lastTouchUnknown = lastTouchText === 'UNKNOWN';
                    const firstTouchUnknown = firstTouchText === 'UNKNOWN';
                    return (
                      <tr key={row.channel}>
                        <td className="py-2.5 pr-3 font-medium">{formatChannelLabel(row.channel)}</td>
                        <td className="py-2.5 pr-3 text-right tabular-nums">{row.leads}</td>
                        <td className="py-2.5 pr-3 text-right tabular-nums">{row.deals}</td>
                        <td className="py-2.5 pr-3 text-right tabular-nums">{row.wonDeals}</td>
                        <td className="py-2.5 pr-3 text-right tabular-nums font-medium">{row.corroboratedOrders}</td>
                        <td className={`py-2.5 pr-3 text-right tabular-nums ${lastTouchUnknown ? 'text-muted-foreground' : 'font-semibold text-emerald-900'}`}>
                          {lastTouchUnknown ? 'Chưa đối soát' : lastTouchText}
                        </td>
                        <td className={`py-2.5 pr-3 text-right tabular-nums ${firstTouchUnknown ? 'text-muted-foreground' : ''}`}>
                          {firstTouchUnknown ? 'Chưa đối soát' : firstTouchText}
                        </td>
                        <td className={`py-2.5 text-right tabular-nums ${roasText === 'UNKNOWN' ? 'text-muted-foreground' : ''}`}>
                          {roasText === 'UNKNOWN' ? 'Chưa đủ dữ liệu' : roasText}
                        </td>
                      </tr>
                    );
                  })}
                  {!channels.some((c) => /unallocated|chưa phân bổ|unknown/i.test(c.channel)) && (
                    <tr className="bg-amber-50/40 text-amber-950" data-testid="revenue-unallocated-bucket-row">
                      <td className="py-2.5 pr-3 font-medium">Chưa phân bổ kênh</td>
                      <td className="py-2.5 pr-3 text-right tabular-nums">0</td>
                      <td className="py-2.5 pr-3 text-right tabular-nums">0</td>
                      <td className="py-2.5 pr-3 text-right tabular-nums">0</td>
                      <td className="py-2.5 pr-3 text-right tabular-nums">0</td>
                      <td className="py-2.5 pr-3 text-right tabular-nums">0</td>
                      <td className="py-2.5 pr-3 text-right tabular-nums">0</td>
                      <td className="py-2.5 text-right tabular-nums text-muted-foreground">Chưa đủ dữ liệu</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Funnel Leakage + Status Occurrence Cohort (NCB-SASHI-03) */}
      <div className="grid gap-5 lg:grid-cols-2" data-testid="funnel-and-cohort-section">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <BarChart3 className="size-4" /> Phễu chuyển đổi & Rò rỉ thương mại
            </CardTitle>
            <p className="text-xs text-muted-foreground">
              Thống kê toàn không gian làm việc trong kỳ đã chọn. Đơn hàng trực tiếp gắn Khách hàng không yêu cầu đi qua Deal Pipeline.
            </p>
          </CardHeader>
          <CardContent>
            {funnelStages.length === 0 ? (
              <p className="text-xs text-muted-foreground">Chưa đủ dữ liệu phễu chuyển đổi (trạng thái: UNKNOWN).</p>
            ) : (
              <ul className="divide-y divide-border/70 text-xs">
                {(() => {
                  const maxCount = Math.max(1, ...funnelStages.map(s => s.count));
                  return funnelStages.map(stage => {
                    const widthPct = stage.count > 0 ? Math.max(4, Math.round((stage.count / maxCount) * 100)) : 0;
                    return (
                      <li key={stage.key} className="space-y-2 py-2.5 first:pt-0 last:pb-0">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <p className="font-semibold">{stage.label}</p>
                            {stage.note && (
                              <p className="mt-0.5 text-muted-foreground">{stage.note}</p>
                            )}
                          </div>
                          <div className="flex items-center gap-2">
                            <Badge variant="secondary" className="tabular-nums">{stage.count}</Badge>
                            {typeof stage.ratePct === 'number' && (
                              <Badge variant="outline" className="tabular-nums">{stage.ratePct}%</Badge>
                            )}
                          </div>
                        </div>
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted" aria-hidden="true">
                          <div className="h-full rounded-full bg-[#2457D6] transition-all" style={{ width: `${widthPct}%` }} />
                        </div>
                      </li>
                    );
                  });
                })()}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Tần suất đi qua từng trạng thái</CardTitle>
            <p className="text-xs text-muted-foreground">
              Đếm số Lead từng đi qua mỗi trạng thái trong lịch sử nối tiếp — không ghi đè mốc trạng thái trước.
            </p>
          </CardHeader>
          <CardContent>
            {cohort.length === 0 ? (
              <p className="text-xs text-muted-foreground">Chưa có dữ liệu cohort trạng thái (trạng thái: UNKNOWN).</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs" aria-label="Bảng Status Occurrence Cohort">
                  <thead>
                    <tr className="border-b text-muted-foreground">
                      <th scope="col" className="py-2 pr-3 font-medium">Trạng thái</th>
                      <th scope="col" className="py-2 pr-3 font-medium text-right">Từng đạt trạng thái</th>
                      <th scope="col" className="py-2 pr-3 font-medium text-right">Lượt chuyển</th>
                      <th scope="col" className="py-2 font-medium text-right">Hiện tại</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {cohort.map(row => (
                      <tr key={row.stageKey}>
                        <td className="py-2 pr-3 font-medium">{row.stageKey}</td>
                        <td className="py-2 pr-3 text-right tabular-nums font-semibold">{row.distinctLeads}</td>
                        <td className="py-2 pr-3 text-right tabular-nums text-muted-foreground">{row.totalTransitions}</td>
                        <td className="py-2 text-right tabular-nums text-muted-foreground">{row.currentlyInStage}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      <RevenuePeriodsAndAttributionPanels revision={revision} />
      <PosOrdersContextPanel revision={revision} />
    </div>
  );
}
