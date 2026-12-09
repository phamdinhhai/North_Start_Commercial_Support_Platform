import { useEffect, useState } from 'react';
import {
  Activity, ArrowUpRight, BarChart3, BookOpen, Clock, ContactRound,
  KanbanSquare, ListChecks, MessagesSquare, Plug, ShieldCheck, UserPlus, Users,
} from 'lucide-react';
import { Link } from 'react-router';
import { HttpError } from 'ra-core';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ErrorNotice, PageTitle, StatusBadge, useRemote } from '@/app/shared';
import { northStart, roleLabel, subjectLabel, useSession, workspaceClassification, type LeadRecord } from '@/providers/north-start';
import type { DashboardSummaryResponse } from '@/api/crm-types';
import { ManagerOperationalCockpit } from './ManagerOperationalCockpit';

type DashboardWindow = '7d' | '30d' | 'all';

interface WorkItem {
  status: string;
  dueAt?: string;
}

interface QuickAction {
  readonly to: string;
  readonly label: string;
  readonly hint: string;
  readonly icon: typeof Users;
}

function personaActions(role?: string): readonly QuickAction[] {
  switch (role) {
    case 'admin':
      return [
        { to: '/integrations', label: 'Trung tâm tích hợp', hint: 'Kết nối Pancake, Meta, TikTok & giám sát đồng bộ', icon: Plug },
        { to: '/leads/create', label: 'Tiếp nhận Lead & CSV', hint: 'Nhập khách tiềm năng mới hoặc tải danh sách CSV', icon: UserPlus },
        { to: '/knowledge', label: 'Kho tri thức phê duyệt', hint: 'Quản lý sản phẩm, bảng giá & quy trình tư vấn', icon: BookOpen },
        { to: '/customers', label: 'Khách hàng 360', hint: 'Liên kết hồ sơ đa kênh có kiểm chứng, không tự gộp', icon: ContactRound },
        { to: '/reports', label: 'Ngoại lệ & Báo cáo', hint: 'Giám sát SLA, nghĩa vụ phản hồi & chất lượng dữ liệu', icon: BarChart3 },
      ];
    case 'manager':
      return [
        { to: '/pipeline', label: 'Tiến độ bán hàng', hint: 'Theo dõi các giai đoạn cơ hội kinh doanh', icon: KanbanSquare },
        { to: '/reports', label: 'Ngoại lệ quản lý', hint: 'Rà soát quá hạn, SLA & đề xuất phân bổ', icon: BarChart3 },
        { to: '/leads/create', label: 'Tiếp nhận Lead / CSV', hint: 'Nhập danh sách khách tiềm năng từ sự kiện & đối tác', icon: UserPlus },
        { to: '/inbox', label: 'Hộp thư đa kênh', hint: 'Giám sát hội thoại & nghĩa vụ phản hồi', icon: MessagesSquare },
        { to: '/knowledge', label: 'Phê duyệt tri thức', hint: 'Duyệt tài liệu tư vấn & chính sách bán hàng', icon: BookOpen },
      ];
    case 'sales':
      return [
        { to: '/inbox', label: 'Hộp thư đa kênh', hint: 'Đọc hội thoại & tạo Lead trực tiếp từ tin nhắn', icon: MessagesSquare },
        { to: '/leads/create', label: 'Tiếp nhận khách tiềm năng', hint: 'Ghi nhận nhu cầu tư vấn & tạo cơ hội mới', icon: UserPlus },
        { to: '/pipeline', label: 'Tiến độ bán hàng', hint: 'Cập nhật giai đoạn tư vấn & tiến độ cơ hội', icon: KanbanSquare },
        { to: '/tasks', label: 'Công việc & Theo dõi', hint: 'Xử lý việc đến hạn hôm nay & bàn giao', icon: ListChecks },
        { to: '/customers', label: 'Khách hàng 360', hint: 'Xem hồ sơ khách hàng liên kết đa kênh', icon: ContactRound },
      ];
    default:
      return [
        { to: '/leads', label: 'Danh sách khách tiềm năng', hint: 'Xem hồ sơ trong phạm vi được cấp quyền', icon: Users },
        { to: '/pipeline', label: 'Tiến độ bán hàng', hint: 'Quan sát tiến độ cơ hội ở chế độ chỉ đọc', icon: KanbanSquare },
        { to: '/inbox', label: 'Hộp thư chỉ đọc', hint: 'Xem ngữ cảnh hội thoại được bảo vệ', icon: MessagesSquare },
        { to: '/knowledge', label: 'Kho tri thức', hint: 'Tra cứu tài liệu sản phẩm & quy trình', icon: BookOpen },
      ];
  }
}

const WINDOW_LABELS: ReadonlyArray<readonly [DashboardWindow, string]> = [
  ['7d', '7 ngày'],
  ['30d', '30 ngày'],
  ['all', 'Toàn bộ'],
];

export function Overview() {
  const { session, generation } = useSession();
  const classification = workspaceClassification(session);
  const role = session.context?.role;

  const [windowKey, setWindowKey] = useState<DashboardWindow>('30d');
  const summaryKey = `${generation}:${classification}:${windowKey}`;
  const [summaryResult, setSummaryResult] = useState<{ key: string; data: DashboardSummaryResponse } | null>(null);
  const summary = summaryResult?.key === summaryKey ? summaryResult.data : null;
  const [summaryLoading, setSummaryLoading] = useState(true);
  const [summaryFallback, setSummaryFallback] = useState(false);
  const [summaryError, setSummaryError] = useState('');

  useEffect(() => {
    let alive = true;
    const controller = new AbortController();
    setSummaryResult(null);
    setSummaryLoading(true);
    setSummaryFallback(false);
    setSummaryError('');

    const path = `/v1/dashboard/summary?classification=${encodeURIComponent(classification)}&window=${encodeURIComponent(windowKey)}`;
    northStart
      .request<DashboardSummaryResponse>(path, { signal: controller.signal, redirectOnForbidden: false })
      .then(result => {
        if (!alive) return;
        setSummaryResult({ key: summaryKey, data: result });
        setSummaryLoading(false);
      })
      .catch(cause => {
        if (!alive) return;
        if (cause instanceof HttpError && cause.status === 404) {
          setSummaryFallback(true);
          setSummaryLoading(false);
          return;
        }
        setSummaryError(cause instanceof Error ? cause.message : 'Không thể tải tổng hợp chỉ số máy chủ.');
        setSummaryFallback(true);
        setSummaryLoading(false);
      });

    return () => {
      alive = false;
      controller.abort();
    };
  }, [classification, windowKey, summaryKey]);

  const fallbackQuery = '?classification=' + classification + '&limit=100';
  const leads = useRemote<{ items: LeadRecord[] }>(
    summaryFallback || !summary?.recentLeads ? '/v1/pilot/leads' + fallbackQuery : null,
  );
  const tasks = useRemote<{ items: WorkItem[] }>(summaryFallback ? '/v1/pilot/queue' + fallbackQuery : null);

  const fallbackOpen = tasks.data?.items.filter(item => !['completed', 'cancelled', 'rescheduled'].includes(item.status));
  const now = Date.now();
  const fallbackOverdue = fallbackOpen?.filter(item => item.dueAt && Date.parse(item.dueAt) < now);

  const leadsTotal = summary?.leads?.total ?? leads.data?.items.length;
  const leadsUnassigned = summary?.leads?.unassigned;
  const workOpen = summary?.workItems?.open ?? fallbackOpen?.length;
  const workDueToday = summary?.workItems?.dueToday;
  const workOverdue = summary?.workItems?.overdue ?? fallbackOverdue?.length;
  const workPendingAcceptance = summary?.workItems?.pendingAcceptance;
  const attention = summary?.attentionAvailable === false ? undefined : summary?.attention;
  const attentionOpen = attention?.openObligations ?? attention?.open;
  const attentionOverdue = attention?.overdueObligations ?? attention?.overdue ?? attention?.breaching;
  const activeConnections = summary?.integrations?.activeConnections;
  const syncHealthStatus = summary?.integrations?.syncHealthStatus ?? (
    typeof summary?.integrations?.healthyStreams === 'number'
      ? `${summary.integrations.healthyStreams} luồng ổn định`
      : typeof summary?.integrations?.degradedSchedules === 'number'
        ? `${summary.integrations.degradedSchedules} lịch cần kiểm tra`
        : undefined
  );

  const recentLeads = summary?.recentLeads ?? leads.data?.items.slice(0, 5) ?? [];
  const actions = personaActions(role);
  const isBusy = summaryLoading || (summaryFallback && (leads.loading || tasks.loading));

  return (
    <div data-testid="overview-command-center">
      <PageTitle
        eyebrow={`Trung tâm điều hành · ${roleLabel(role)} · ${classification === 'real' ? 'Dữ liệu vận hành thật' : 'Môi trường giả lập'}`}
        title={'Chào ' + subjectLabel(session)}
        description="Theo dõi KPI tổng hợp từ máy chủ, nghĩa vụ phản hồi SLA, tình trạng tích hợp và lối tắt công việc theo vai trò."
        action={
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex rounded-lg border bg-card p-1" role="group" aria-label="Khung thời gian tổng hợp">
              {WINDOW_LABELS.map(([key, label]) => (
                <Button
                  key={key}
                  type="button"
                  size="sm"
                  variant={windowKey === key ? 'default' : 'ghost'}
                  className="h-7 px-2.5 text-xs"
                  onClick={() => setWindowKey(key)}
                  data-testid={`dashboard-window-${key}`}
                >
                  {label}
                </Button>
              ))}
            </div>
            <Button variant="outline" render={<Link to="/leads" />}>
              Khách tiềm năng <ArrowUpRight />
            </Button>
          </div>
        }
      />

      <ErrorNotice message={summaryError || (summaryFallback ? (leads.error ?? tasks.error) : undefined)} />

      <div className="mb-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-5" data-testid="server-kpi-grid">
        <Card className="shadow-panel">
          <CardContent className="p-5">
            <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground"><Users className="size-3.5" /> Khách tiềm năng</p>
            <p className="mt-3 text-2xl font-semibold tabular-nums">{isBusy ? '…' : leadsTotal ?? 'UNKNOWN'}</p>
            <p className="mt-1.5 text-xs text-muted-foreground">
              Chưa phân công: {leadsUnassigned !== undefined ? leadsUnassigned : 'UNKNOWN'}
            </p>
          </CardContent>
        </Card>

        <Card className="shadow-panel">
          <CardContent className="p-5">
            <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground"><ListChecks className="size-3.5" /> Công việc &amp; Theo dõi</p>
            <p className="mt-3 text-2xl font-semibold tabular-nums">{isBusy ? '…' : workOpen ?? 'UNKNOWN'}</p>
            <p className="mt-1.5 text-xs text-muted-foreground">
              Hôm nay: {workDueToday ?? '—'} · Quá hạn: {workOverdue ?? '—'} · Chờ nhận: {workPendingAcceptance ?? '—'}
            </p>
          </CardContent>
        </Card>

        <Card className="shadow-panel">
          <CardContent className="p-5">
            <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground"><Clock className="size-3.5" /> Attention SLA</p>
            <p className="mt-3 text-2xl font-semibold tabular-nums">{summaryLoading ? '…' : attentionOpen ?? 'UNKNOWN'}</p>
            <p className="mt-1.5 text-xs text-muted-foreground">
              Quá hạn SLA: {attentionOverdue !== undefined ? attentionOverdue : 'UNKNOWN'}
            </p>
          </CardContent>
        </Card>

        <Card className="shadow-panel">
          <CardContent className="p-5">
            <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground"><Activity className="size-3.5" /> Tích hợp & Đồng bộ</p>
            <p className="mt-3 text-2xl font-semibold tabular-nums">{summaryLoading ? '…' : activeConnections ?? 'UNKNOWN'}</p>
            <p className="mt-1.5 text-xs text-muted-foreground">
              {syncHealthStatus ?? 'Sức khỏe đồng bộ: UNKNOWN'}
            </p>
          </CardContent>
        </Card>

        <Card className="border-teal-200 bg-teal-50/50 shadow-panel">
          <CardContent className="p-5">
            <p className="flex items-center gap-1.5 text-xs font-medium text-teal-900"><ShieldCheck className="size-3.5" /> Doanh thu đã xác minh</p>
            <p className="mt-3 text-base font-semibold text-teal-950" data-testid="verified-revenue-kpi">Chưa xác định (UNKNOWN)</p>
            <p className="mt-1.5 text-xs text-teal-900/80">Chỉ ghi nhận khi có chứng từ thanh toán đã đối soát.</p>
          </CardContent>
        </Card>
      </div>

      <p className="mb-6 text-xs text-muted-foreground">
        {summaryFallback
          ? 'API tổng hợp máy chủ chưa khả dụng (404); đang hiển thị số liệu dự phòng từ tối đa 100 hồ sơ và 100 công việc.'
          : `Số liệu tổng hợp phía máy chủ cho khung thời gian ${WINDOW_LABELS.find(([k]) => k === windowKey)?.[1] ?? windowKey} · Độ đầy đủ nguồn bên ngoài: UNKNOWN.`}
      </p>

      {(role === 'admin' || role === 'manager') && (
        <ManagerOperationalCockpit counts={summary?.managerCockpit} loading={summaryLoading} />
      )}

      <div className="mb-6" data-testid="persona-quick-actions">
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold">Thao tác nhanh theo vai trò ({roleLabel(role)})</h2>
          <Badge variant="outline">{role ?? 'member'}</Badge>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
          {actions.map(action => {
            const Icon = action.icon;
            return (
              <Link
                key={action.to}
                to={action.to}
                className="flex flex-col justify-between rounded-xl border bg-card p-4 transition hover:border-primary hover:bg-accent/40"
              >
                <div>
                  <Icon className="size-4 text-primary" />
                  <p className="mt-2.5 text-sm font-semibold">{action.label}</p>
                  <p className="mt-1 text-xs leading-5 text-muted-foreground">{action.hint}</p>
                </div>
                <span className="mt-3 inline-flex items-center gap-1 text-xs font-medium text-primary">
                  Mở <ArrowUpRight className="size-3.5" />
                </span>
              </Link>
            );
          })}
        </div>
      </div>

      <Card className="shadow-panel">
        <CardHeader><CardTitle>Khách tiềm năng gần đây</CardTitle></CardHeader>
        <CardContent>
          <div aria-live="polite" aria-atomic="true">
            {leads.loading && !recentLeads.length && <p className="min-h-20 text-sm text-muted-foreground">Đang tải danh sách…</p>}
          </div>
          {!leads.loading && recentLeads.length === 0 && <p className="py-4 text-sm text-muted-foreground">Chưa có khách tiềm năng trong phạm vi truy cập.</p>}
          {recentLeads.slice(0, 5).map(lead => (
            <Link key={lead.leadId} to={'/leads/' + encodeURIComponent(lead.leadId) + '/show'} className="flex flex-wrap items-center justify-between gap-2 border-b px-1 py-3 last:border-0">
              <span className="break-words text-sm font-medium">{lead.displayName}</span>
              <StatusBadge value={lead.status} />
            </Link>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
