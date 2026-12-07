import { Link } from 'react-router';
import { ArrowUpRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ErrorNotice, PageTitle, StatusBadge, useRemote } from '@/app/shared';
import { subjectLabel, useSession, workspaceClassification, type LeadRecord } from '@/providers/north-start';

interface WorkItem {
  status: string;
  dueAt?: string;
}

export function Overview() {
  const { session } = useSession();
  const query = '?classification=' + workspaceClassification(session) + '&limit=100';
  const leads = useRemote<{ items: LeadRecord[] }>('/v1/pilot/leads' + query);
  const tasks = useRemote<{ items: WorkItem[] }>('/v1/pilot/queue' + query);
  const open = tasks.data?.items.filter(item => !['completed', 'cancelled', 'rescheduled'].includes(item.status));
  const now = Date.now();
  const overdue = open?.filter(item => item.dueAt && Date.parse(item.dueAt) < now);
  const metrics = [
    ['Khách tiềm năng', leads.data?.items.length, leads.loading],
    ['Công việc đang mở', open?.length, tasks.loading],
    ['Công việc quá hạn', overdue?.length, tasks.loading],
    ['Doanh thu đã xác minh', 'Chưa xác định', false],
  ] as const;

  return <>
    <PageTitle title={'Chào ' + subjectLabel(session)} description="Xem khách tiềm năng và công việc trong phạm vi bạn được cấp quyền."
      action={<Button variant="outline" render={<Link to="/leads" />}>Mở danh sách khách tiềm năng <ArrowUpRight /></Button>} />
    <ErrorNotice message={leads.error ?? tasks.error} />
    <div className="mb-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
      {metrics.map(([label, value, loading]) => <Card key={label} className="shadow-panel">
        <CardContent className="p-5">
          <p className="text-sm text-muted-foreground">{label}</p>
          <p className="mt-3 text-xl font-semibold tabular-nums">{loading ? 'Đang tải…' : value ?? 'Chưa có dữ liệu'}</p>
        </CardContent>
      </Card>)}
    </div>
    <p className="mb-6 text-xs text-muted-foreground">Số lượng dựa trên tối đa 100 hồ sơ và 100 công việc được trả về.</p>
    <Card className="shadow-panel">
      <CardHeader><CardTitle>Khách tiềm năng gần đây</CardTitle></CardHeader>
      <CardContent>
        {leads.loading && <p role="status" className="min-h-20 text-sm text-muted-foreground">Đang tải danh sách…</p>}
        {leads.data?.items.length === 0 && <p className="py-4 text-sm text-muted-foreground">Chưa có khách tiềm năng trong phạm vi truy cập.</p>}
        {leads.data?.items.slice(0, 5).map(lead => (
          <Link key={lead.leadId} to={'/leads/' + lead.leadId + '/show'} className="flex flex-wrap items-center justify-between gap-2 border-b px-1 py-3 last:border-0">
            <span className="break-words text-sm font-medium">{lead.displayName}</span>
            <StatusBadge value={lead.status} />
          </Link>
        ))}
      </CardContent>
    </Card>
  </>;
}
