import { useState } from 'react';
import { TrendingUp } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { ErrorNotice, useRemote } from '@/app/shared';
import type { ScopedForecastResponse } from '@/api/governance-commercial-types';

function fmtMoney(minor: number, currency: string) {
  return `${new Intl.NumberFormat('vi-VN').format(minor)} ${currency}`;
}

export function ScopedPipelineForecastCard({ revision }: { readonly revision: number }) {
  const now = new Date();
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, '0');
  const lastDay = new Date(Date.UTC(y, now.getUTCMonth() + 1, 0)).getUTCDate();
  const [periodStart, setPeriodStart] = useState(`${y}-${m}-01`);
  const [periodEnd, setPeriodEnd] = useState(`${y}-${m}-${String(lastDay).padStart(2, '0')}`);

  const res = useRemote<ScopedForecastResponse>(
    `/v1/commercial/forecast?periodStartDate=${encodeURIComponent(periodStart)}&periodEndDate=${encodeURIComponent(periodEnd)}`,
    revision,
  );
  const buckets = res.data?.byCurrency ?? [];

  return (
    <div className="space-y-3 text-xs" data-testid="scoped-pipeline-forecast-card">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-1.5 text-muted-foreground">
          <TrendingUp className="size-3.5 text-[#2457D6]" aria-hidden="true" />
          Dự báo theo từng loại tiền tệ — tự động loại trừ các cơ hội thay thế loại trừ nhau (alternative group) và cơ hội đã hủy.
        </p>
        <div className="flex items-center gap-1.5">
          <input type="date" value={periodStart} onChange={e => setPeriodStart(e.target.value)} className="h-7 rounded border bg-background px-2 text-xs" aria-label="Từ ngày dự báo" />
          <span>→</span>
          <input type="date" value={periodEnd} onChange={e => setPeriodEnd(e.target.value)} className="h-7 rounded border bg-background px-2 text-xs" aria-label="Đến ngày dự báo" />
        </div>
      </div>

      <ErrorNotice message={res.error} />

      {res.loading && !buckets.length ? (
        <p className="text-muted-foreground">Đang tính dự báo doanh thu có trọng số…</p>
      ) : buckets.length === 0 ? (
        <p className="rounded-lg border border-dashed p-3 text-muted-foreground">
          Chưa có cơ hội nào có ngày chốt dự kiến nằm trong khoảng {periodStart} → {periodEnd}.
        </p>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {buckets.map(b => (
            <div key={b.currency} className="rounded-lg border border-border bg-background p-3" data-testid={`forecast-bucket-${b.currency}`}>
              <div className="flex items-center justify-between gap-2">
                <Badge variant="outline">{b.currency}</Badge>
                <span className="text-[11px] text-muted-foreground">
                  {b.eligibleDealsCount} hợp lệ · {b.excludedDealsCount} loại trừ
                </span>
              </div>
              <p className="mt-2 text-sm font-bold tabular-nums text-[#17233B]">
                Có trọng số: {fmtMoney(b.weightedForecastMinor, b.currency)}
              </p>
              <p className="mt-0.5 text-[11px] tabular-nums text-muted-foreground">
                Tổng chưa trọng số: {fmtMoney(b.unweightedExpectedMinor, b.currency)}
              </p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
