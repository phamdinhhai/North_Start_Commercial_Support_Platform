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
  const [curStart, setCurStart] = useState('2026-12-01');
  const [curEnd, setCurEnd] = useState('2026-12-31');
  const [priorStart, setPriorStart] = useState('2026-11-01');
  const [priorEnd, setPriorEnd] = useState('2026-11-30');

  const periods = useRemote<RevenuePeriodsComparisonResponse>(
    `/v1/commercial/revenue-periods?currentStartDate=${curStart}&currentEndDate=${curEnd}&priorStartDate=${priorStart}&priorEndDate=${priorEnd}`,
    revision,
  );
  const buckets = periods.data?.currencyBuckets ?? [];

  return (
    <Card data-testid="revenue-periods-comparison-panel">
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2 text-base">
            <ArrowLeftRight className="size-4 text-[#2457D6]" aria-hidden="true" />
            Đối chiếu Doanh thu xác minh theo kỳ (BG-20)
          </CardTitle>
          <Badge variant="outline">
            <Scale className="mr-1 size-3" aria-hidden="true" /> Chỉ tính tiền thực thu đã đối soát · Không gộp tiền tệ
          </Badge>
        </div>
      </CardHeader>
      <CardContent className="space-y-3 text-xs">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1.5">
            <span className="text-muted-foreground">Kỳ hiện tại:</span>
            <input type="date" value={curStart} onChange={e => setCurStart(e.target.value)} className="h-7 rounded border bg-background px-2 text-xs" />
            <span>→</span>
            <input type="date" value={curEnd} onChange={e => setCurEnd(e.target.value)} className="h-7 rounded border bg-background px-2 text-xs" />
          </div>
          <div className="flex items-center gap-1.5">
            <span className="text-muted-foreground">Kỳ đối chiếu:</span>
            <input type="date" value={priorStart} onChange={e => setPriorStart(e.target.value)} className="h-7 rounded border bg-background px-2 text-xs" />
            <span>→</span>
            <input type="date" value={priorEnd} onChange={e => setPriorEnd(e.target.value)} className="h-7 rounded border bg-background px-2 text-xs" />
          </div>
        </div>

        <ErrorNotice message={periods.error} />

        {periods.loading && !buckets.length ? (
          <p className="text-muted-foreground">Đang đối chiếu doanh thu xác minh giữa 2 kỳ…</p>
        ) : buckets.length === 0 ? (
          <p className="text-muted-foreground">Chưa có chứng từ thanh toán đối soát trong hai kỳ đã chọn.</p>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            {buckets.map(b => (
              <div key={b.currency} className="rounded-lg border border-border p-3" data-testid={`rev-period-bucket-${b.currency}`}>
                <div className="flex items-center justify-between">
                  <Badge variant="outline">{b.currency}</Badge>
                  <span className="text-[11px] font-medium text-muted-foreground">
                    {b.deltaPct === null ? 'Kỳ trước = 0' : `${b.deltaPct >= 0 ? '+' : ''}${b.deltaPct}%`}
                  </span>
                </div>
                <p className="mt-2 text-sm font-bold tabular-nums text-[#17233B]">
                  Kỳ này: {fmtMoney(b.currentVerifiedMinor, b.currency)}
                </p>
                <p className="mt-0.5 text-[11px] tabular-nums text-muted-foreground">
                  Kỳ trước: {fmtMoney(b.priorVerifiedMinor, b.currency)} · Hoàn tiền kỳ này: {fmtMoney(b.currentRefundedMinor, b.currency)}
                </p>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
