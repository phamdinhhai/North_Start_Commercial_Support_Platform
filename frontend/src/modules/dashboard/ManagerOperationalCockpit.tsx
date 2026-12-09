import { ArrowUpRight } from 'lucide-react';
import { Link } from 'react-router';
import type { DashboardSummaryResponse } from '@/api/crm-types';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';

type Counts = NonNullable<DashboardSummaryResponse['managerCockpit']>;

const groups: ReadonlyArray<{ key: keyof Counts; label: string; route: string }> = [
  { key: 'unassignedLeads', label: 'Hồ sơ chưa phân công', route: '/leads' },
  { key: 'pendingAcceptances', label: 'Công việc chờ tiếp nhận', route: '/tasks' },
  { key: 'overdueWork', label: 'Công việc quá hạn', route: '/tasks' },
  { key: 'outcomesWithOpenWork', label: 'Hồ sơ có kết quả và việc còn mở', route: '/reports' },
  { key: 'incompleteContext', label: 'Hồ sơ thiếu ngữ cảnh', route: '/reports' },
  { key: 'overdueAttention', label: 'Nghĩa vụ phản hồi quá hạn', route: '/reports' },
  { key: 'attentionReconciliation', label: 'Nghĩa vụ phản hồi cần đối chiếu', route: '/reports' },
  { key: 'degradedSchedules', label: 'Lịch đồng bộ cần kiểm tra', route: '/integrations' },
];

export function ManagerOperationalCockpit({ counts, loading }: { counts?: Counts; loading: boolean }) {
  return <Card className="mb-6" data-testid="manager-operational-cockpit">
    <CardHeader><CardTitle className="text-base">Ngoại lệ cần xử lý</CardTitle></CardHeader>
    <CardContent>
      <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4" aria-busy={loading}>
        {groups.map(({ key, label, route }) => {
          const value = counts?.[key];
          const content = <>
            <span className="text-sm font-medium">{label}</span>
            <span className="mt-1 flex items-center justify-between gap-2 text-xl font-semibold tabular-nums">
              {loading ? '…' : value ?? <span className="text-xs text-muted-foreground">Chưa có số liệu</span>}
              {typeof value === 'number' && <ArrowUpRight size={14} aria-hidden="true" />}
            </span>
          </>;
          const layout = 'block h-full rounded-lg border px-3 py-3';
          return <li key={key} data-testid={'manager-cockpit-' + key}>
            {typeof value === 'number'
              ? <Link to={route} className={layout + ' hover:border-primary hover:bg-accent/40'}>{content}</Link>
              : <div className={layout}>{content}</div>}
          </li>;
        })}
      </ul>
    </CardContent>
  </Card>;
}
