import { useState } from 'react';
import { ArrowLeftRight, Scale } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ErrorNotice, useRemote } from '@/app/shared';
import type { RevenuePeriodsComparisonResponse } from '@/api/governance-commercial-types';

function fmtMoney(minor: number, currency: string) {
  return `${new Intl.NumberFormat('vi-VN').format(minor)} ${currency}`;
}

export function RevenuePeriodsAndAttributionPanels({ revision }: { readonly revision: number }) {
  const [asOfDate, setAsOfDate] = useState('2026-12-31');
  const asOfIso = `${asOfDate}T23:59:59.999Z`;

  const periods = useRemote<RevenuePeriodsComparisonResponse>(
    `/v1/commercial/revenue-periods?asOfIso=${encodeURIComponent(asOfIso)}`,
    revision,
  );
  const buckets = Object.values(periods.data?.byCurrency ?? {});

  return (
    <Card data-testid="revenue-periods-comparison-panel">
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2 text-base">
            <ArrowLeftRight className="size-4 text-[#2457D6]" aria-hidden="true" />
            Đối chiếu Cohort đơn hàng &amp; Tiền thực thu theo kỳ (BG-20)
          </CardTitle>
          <Badge variant="outline">
            <Scale className="mr-1 size-3" aria-hidden="true" /> Chỉ tính tiền thực thu đã đối soát · Không gộp tiền tệ
          </Badge>
        </div>
      </CardHeader>
      <CardContent className="space-y-3 text-xs">
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-1.5">
            <span className="text-muted-foreground">Mốc đối soát đến ngày (As-of):</span>
            <input
              type="date"
              value={asOfDate}
              onChange={e => setAsOfDate(e.target.value)}
              className="h-7 rounded border bg-background px-2 text-xs"
              data-testid="revenue-periods-asof-input"
            />
          </label>
        </div>

        <ErrorNotice message={periods.error} />

        {periods.loading && !buckets.length ? (
          <p className="text-muted-foreground">Đang đối chiếu doanh thu xác minh theo mốc thời gian…</p>
        ) : buckets.length === 0 ? (
          <p className="text-muted-foreground">Chưa có đơn hàng hoặc chứng từ thanh toán đối soát tính đến ngày đã chọn.</p>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            {buckets.map(b => {
              const months = [...new Set([
                ...Object.keys(b.orderCohortByMonthMinor),
                ...Object.keys(b.verifiedCashByMonthMinor),
              ])].sort();
              return (
                <div key={b.currency} className="space-y-2 rounded-lg border border-border p-3" data-testid={`rev-period-bucket-${b.currency}`}>
                  <div className="flex items-center justify-between gap-2">
                    <Badge variant="outline">{b.currency}</Badge>
                    <span className="text-[11px] font-medium text-muted-foreground">
                      Đơn trực tiếp không qua Lead: {b.directOrdersWithoutLeadCount}
                    </span>
                  </div>
                  <p className="text-sm font-bold tabular-nums text-[#17233B]" data-testid={`rev-period-net-${b.currency}`}>
                    Thực thu ròng xác minh: {fmtMoney(b.netVerifiedAsOfMinor, b.currency)}
                  </p>
                  <p className="text-[11px] tabular-nums text-muted-foreground">
                    Khai báo chưa đối soát: {fmtMoney(b.unverifiedClaimedTotalMinor, b.currency)}
                  </p>
                  {months.length > 0 && (
                    <div className="space-y-1 border-t border-border/70 pt-2">
                      {months.map(m => (
                        <div key={m} className="flex flex-wrap items-center justify-between gap-2 text-[11px] tabular-nums">
                          <span className="font-medium text-[#17233B]">{m}</span>
                          <span className="text-muted-foreground">
                            Cohort đơn: {fmtMoney(b.orderCohortByMonthMinor[m] ?? 0, b.currency)} · Tiền thu: {fmtMoney(b.verifiedCashByMonthMinor[m] ?? 0, b.currency)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
