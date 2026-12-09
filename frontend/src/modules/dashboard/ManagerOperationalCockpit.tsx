import { ArrowUpRight, AlertTriangle, Clock, ShieldAlert } from 'lucide-react';
import { Link } from 'react-router';
import type { DashboardSummaryResponse } from '@/api/crm-types';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { StatusChip } from '@/design-system/components';
import { formatUnavailableState, type SemanticTone } from '@/design-system/terminology';
import { cn } from '@/lib/utils';

type Counts = NonNullable<DashboardSummaryResponse['managerCockpit']>;

interface ExceptionItem {
  readonly key: keyof Counts;
  readonly label: string;
  readonly actionLabel: string;
  readonly route: string;
  readonly nullableSla?: boolean;
}

interface UrgencyGroup {
  readonly id: string;
  readonly title: string;
  readonly tone: SemanticTone;
  readonly icon: typeof AlertTriangle;
  readonly items: readonly ExceptionItem[];
}

const URGENCY_GROUPS: readonly UrgencyGroup[] = [
  {
    id: 'critical',
    title: 'Khẩn cấp · Quá hạn & Đồng bộ',
    tone: 'danger',
    icon: ShieldAlert,
    items: [
      { key: 'overdueWork', label: 'Công việc quá hạn', actionLabel: 'Xử lý ngay', route: '/tasks' },
      { key: 'overdueAttention', label: 'Nghĩa vụ phản hồi quá hạn', actionLabel: 'Mở SLA', route: '/operations', nullableSla: true },
      { key: 'degradedSchedules', label: 'Lịch đồng bộ cần kiểm tra', actionLabel: 'Kiểm tra kết nối', route: '/integrations' },
    ],
  },
  {
    id: 'handoff',
    title: 'Cần phân bổ & tiếp nhận',
    tone: 'warning',
    icon: Clock,
    items: [
      { key: 'unassignedLeads', label: 'Hồ sơ chưa phân công', actionLabel: 'Phân bổ Lead', route: '/leads' },
      { key: 'pendingAcceptances', label: 'Công việc chờ tiếp nhận', actionLabel: 'Xem hàng chờ', route: '/tasks' },
      { key: 'attentionReconciliation', label: 'Nghĩa vụ phản hồi cần đối chiếu', actionLabel: 'Đối chiếu SLA', route: '/operations', nullableSla: true },
    ],
  },
  {
    id: 'quality',
    title: 'Rà soát chất lượng hồ sơ',
    tone: 'info',
    icon: AlertTriangle,
    items: [
      { key: 'outcomesWithOpenWork', label: 'Hồ sơ đã có kết quả nhưng còn việc mở', actionLabel: 'Rà soát báo cáo', route: '/reports' },
      { key: 'incompleteContext', label: 'Hồ sơ thiếu ngữ cảnh', actionLabel: 'Xem ngoại lệ', route: '/reports' },
    ],
  },
];

function activeTileStyle(tone: SemanticTone): string {
  switch (tone) {
    case 'danger':
      return 'border-rose-200 bg-rose-50/55 hover:border-rose-300 hover:bg-rose-50';
    case 'warning':
      return 'border-amber-200 bg-amber-50/55 hover:border-amber-300 hover:bg-amber-50';
    default:
      return 'border-blue-200 bg-blue-50/45 hover:border-blue-300 hover:bg-blue-50/80';
  }
}

function activeCountStyle(tone: SemanticTone): string {
  switch (tone) {
    case 'danger':
      return 'text-rose-700';
    case 'warning':
      return 'text-amber-800';
    default:
      return 'text-blue-800';
  }
}

export function ManagerOperationalCockpit({ counts, loading }: { counts?: Counts; loading: boolean }) {
  const numericValues = counts
    ? Object.values(counts).filter((value): value is number => typeof value === 'number')
    : [];
  const totalActionable = numericValues.reduce((sum, value) => sum + value, 0);

  return (
    <Card className="mb-6 border-border/80 shadow-panel" data-testid="manager-operational-cockpit">
      <CardHeader className="flex flex-wrap flex-row items-center justify-between gap-2 pb-3">
        <div>
          <CardTitle className="text-base font-semibold">Cần xử lý ngay</CardTitle>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Danh sách ngoại lệ theo mức độ ưu tiên — chọn từng mục để mở đúng màn hình xử lý.
          </p>
        </div>
        {!loading && counts && (
          <StatusChip
            label={totalActionable > 0 ? `${totalActionable} mục cần xử lý` : 'Không có tồn đọng khẩn cấp'}
            tone={totalActionable > 0 ? 'warning' : 'success'}
          />
        )}
      </CardHeader>
      <CardContent className="space-y-4" aria-busy={loading}>
        {URGENCY_GROUPS.map((group) => {
          const Icon = group.icon;
          const groupTotal = group.items.reduce((sum, item) => {
            const val = counts?.[item.key];
            return sum + (typeof val === 'number' ? val : 0);
          }, 0);

          return (
            <section key={group.id} className="space-y-2" aria-label={group.title}>
              <div className="flex items-center justify-between gap-2">
                <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  <Icon className="size-3.5" aria-hidden="true" />
                  <span>{group.title}</span>
                </h3>
                {!loading && counts && (
                  <span className="text-xs tabular-nums text-muted-foreground">
                    {groupTotal > 0 ? `${groupTotal} mục` : 'Ổn định'}
                  </span>
                )}
              </div>

              <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {group.items.map(({ key, label, actionLabel, route, nullableSla }) => {
                  const value = counts?.[key];
                  const isNumeric = typeof value === 'number';
                  const hasItems = isNumeric && value > 0;
                  const isSlaDisabled = !loading && counts !== undefined && value === null && Boolean(nullableSla);

                  const tileClass = cn(
                    'flex h-full flex-col justify-between rounded-lg border px-3.5 py-2.5 transition-colors',
                    hasItems
                      ? activeTileStyle(group.tone)
                      : 'border-border/60 bg-muted/20 text-muted-foreground hover:border-border hover:bg-muted/35',
                  );

                  const body = (
                    <>
                      <div className="flex items-start justify-between gap-2">
                        <span className={cn('text-sm font-medium leading-snug', hasItems ? 'text-foreground' : 'text-muted-foreground')}>
                          {label}
                        </span>
                        <ArrowUpRight
                          className={cn('mt-0.5 size-3.5 shrink-0', hasItems ? 'text-foreground/70' : 'text-muted-foreground/60')}
                          aria-hidden="true"
                        />
                      </div>
                      <div className="mt-2 flex items-center justify-between gap-2">
                        {loading ? (
                          <span className="text-lg font-semibold tabular-nums text-muted-foreground">…</span>
                        ) : isNumeric ? (
                          <span className={cn('text-xl font-bold tabular-nums', hasItems ? activeCountStyle(group.tone) : 'text-muted-foreground/80')}>
                            {value}
                          </span>
                        ) : isSlaDisabled ? (
                          <StatusChip label={formatUnavailableState('sla_disabled')} tone="neutral" dot={false} />
                        ) : (
                          <span className="text-xs text-muted-foreground">{formatUnavailableState('no_records')}</span>
                        )}
                        <span className={cn('text-xs font-medium', hasItems ? 'text-primary' : 'text-muted-foreground/80')}>
                          {isSlaDisabled ? 'Cấu hình SLA' : actionLabel}
                        </span>
                      </div>
                    </>
                  );

                  return (
                    <li key={key} data-testid={'manager-cockpit-' + key}>
                      {isNumeric || isSlaDisabled ? (
                        <Link to={route} className={tileClass}>
                          {body}
                        </Link>
                      ) : (
                        <div className={tileClass}>{body}</div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })}
      </CardContent>
    </Card>
  );
}
