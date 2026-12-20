import { CalendarCheck2, HeartHandshake, RefreshCcw } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import type { CrmDealRecord } from '@/api/crm-types';

/**
 * W09-07 Customer Success & Retention W1 Panel (strictly W1 scope — zero W2 accounting or W3 fulfillment mutation).
 * Displays post-purchase check-in status, renewal readiness cues, and launches explicit I-01 Repeat Episode creation.
 */
export function CustomerSuccessRetentionPanel({
  deals,
  canCreateRepeat,
  onOpenRepeatEpisode,
}: {
  readonly deals: readonly CrmDealRecord[];
  readonly canCreateRepeat: boolean;
  readonly onOpenRepeatEpisode: () => void;
}) {
  // GR-M03: Classify won vs open using canonical commercial status & subStatusCategory (zero brittle stage regex!)
  const wonDeals = deals.filter(
    (d) => d.subStatusCategory !== 'cancel' && (d.canonicalLeadStatus === 'Won' || d.stageKey === 'enrolled' || d.stageKey === 'closed_won' || d.stageKey === 'order_confirmed'),
  );
  const openDeals = deals.filter(
    (d) =>
      d.subStatusCategory !== 'cancel' &&
      d.canonicalLeadStatus !== 'Won' &&
      d.canonicalLeadStatus !== 'Lost' &&
      d.stageKey !== 'enrolled' &&
      d.stageKey !== 'closed_won' &&
      d.stageKey !== 'closed_lost' &&
      d.stageKey !== 'order_confirmed',
  );

  return (
    <section
      className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-3.5 space-y-2.5 text-xs"
      data-testid="customer-success-retention-panel"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 font-semibold text-[#17233B]">
          <HeartHandshake className="size-4 text-emerald-700" aria-hidden="true" />
          Chăm sóc sau bán &amp; Gia hạn (W1)
          <Badge variant="outline" className="text-[10px]">Không ghi sổ kế toán W2 / Kho W3</Badge>
        </div>
        {canCreateRepeat && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-7 gap-1 bg-white text-xs"
            onClick={onOpenRepeatEpisode}
            data-testid="c360-retention-repeat-btn"
          >
            <RefreshCcw className="size-3" /> Tạo đợt tái mua / gia hạn
          </Button>
        )}
      </div>

      <div className="grid gap-2 sm:grid-cols-2">
        <div className="rounded-lg border border-border bg-card p-2.5">
          <p className="text-muted-foreground">Đợt mua đã thắng</p>
          <p className="mt-0.5 text-base font-semibold tabular-nums text-[#17233B]">{wonDeals.length}</p>
          <p className="mt-1 text-[11px] text-muted-foreground">
            {wonDeals.length > 0
              ? 'Đủ điều kiện lập lịch hỏi thăm sau bán và theo dõi gia hạn định kỳ.'
              : 'Chưa có đợt mua thắng — ưu tiên chăm sóc cơ hội hiện tại.'}
          </p>
        </div>
        <div className="rounded-lg border border-border bg-card p-2.5">
          <p className="flex items-center gap-1 text-muted-foreground">
            <CalendarCheck2 className="size-3.5 text-[#2457D6]" /> Cơ hội đang mở
          </p>
          <p className="mt-0.5 text-base font-semibold tabular-nums text-[#17233B]">{openDeals.length}</p>
          <p className="mt-1 text-[11px] text-muted-foreground">
            {openDeals.length > 0
              ? 'Lưu ý: Đang có cơ hội mở — kiểm tra tránh tạo trùng đợt mua khi khởi tạo tái mua.'
              : 'Không có cơ hội trùng — có thể khởi tạo đợt gia hạn mới an toàn.'}
          </p>
        </div>
      </div>
    </section>
  );
}
