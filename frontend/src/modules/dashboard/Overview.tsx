import { useEffect, useState } from 'react';
import {
  AlertTriangle, ArrowUpRight, BarChart3, BookOpen, ContactRound,
  KanbanSquare, ListChecks, MessagesSquare, Plug, UserPlus, Users,
} from 'lucide-react';
import { Link } from 'react-router';
import { HttpError } from 'ra-core';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ErrorNotice, useRemote } from '@/app/shared';
import { MetricStrip, PageHeader, StatusChip, type MetricStripItem } from '@/design-system/components';
import {
  formatLeadStatus,
  formatRoleLabel,
  formatUnavailableState,
  stripInlineUuid,
} from '@/design-system/terminology';
import { northStart, useSession, workspaceClassification, type LeadRecord } from '@/providers/north-start';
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
        { to: '/reports', label: 'Báo cáo & Ngoại lệ', hint: 'Theo dõi chuyển đổi phễu, SLA & chất lượng dữ liệu', icon: BarChart3 },
      ];
    case 'manager':
      return [
        { to: '/pipeline', label: 'Tiến độ bán hàng', hint: 'Theo dõi các giai đoạn cơ hội kinh doanh', icon: KanbanSquare },
        { to: '/reports', label: 'Báo cáo & Ngoại lệ', hint: 'Rà soát phễu thương mại, quá hạn & phân bổ', icon: BarChart3 },
        { to: '/leads/create', label: 'Tiếp nhận Lead / CSV', hint: 'Nhập danh sách khách tiềm năng từ sự kiện & đối tác', icon: UserPlus },
        { to: '/inbox', label: 'Hộp thư đa kênh', hint: 'Giám sát hội thoại & nghĩa vụ phản hồi', icon: MessagesSquare },
        { to: '/knowledge', label: 'Phê duyệt tri thức', hint: 'Duyệt tài liệu tư vấn & chính sách bán hàng', icon: BookOpen },
      ];
    case 'sales':
      return [
        { to: '/inbox', label: 'Hộp thư đa kênh', hint: 'Đọc hội thoại & tạo Lead trực tiếp từ tin nhắn', icon: MessagesSquare },
        { to: '/leads/create', label: 'Tiếp nhận khách tiềm năng', hint: 'Ghi nhận nhu cầu tư vấn & tạo cơ hội mới', icon: UserPlus },
        { to: '/pipeline', label: 'Tiến độ bán hàng', hint: 'Cập nhật giai đoạn tư vấn & tiến độ cơ hội', icon: KanbanSquare },
        { to: '/tasks', label: 'Trung tâm công việc', hint: 'Xử lý việc đến hạn hôm nay & bàn giao', icon: ListChecks },
        { to: '/customers', label: 'Khách hàng 360', hint: 'Xem hồ sơ khách hàng liên kết đa kênh', icon: ContactRound },
      ];
    default:
      return [
        { to: '/leads', label: 'Danh sách khách tiềm năng', hint: 'Xem hồ sơ trong phạm vi được cấp quyền', icon: Users },
        { to: '/intelligence', label: 'Doanh thu & Đối soát', hint: 'Quan sát doanh thu đã xác minh theo tiền tệ', icon: BarChart3 },
        { to: '/ads', label: 'Quảng cáo & Chiến dịch', hint: 'Theo dõi hiệu quả chiến dịch ở chế độ chỉ đọc', icon: KanbanSquare },
        { to: '/knowledge', label: 'Kho tri thức', hint: 'Tra cứu tài liệu sản phẩm & quy trình', icon: BookOpen },
      ];
  }
}

const WINDOW_LABELS: ReadonlyArray<readonly [DashboardWindow, string]> = [
  ['7d', '7 ngày'],
  ['30d', '30 ngày'],
  ['all', 'Toàn bộ'],
];

function formatSyncHealthHint(integrations: DashboardSummaryResponse['integrations']): string {
  if (!integrations) return 'Chưa có thông tin kết nối nguồn ngoài';
  const active = integrations.activeConnections;
  if (active === 0 || active === undefined) {
    return 'Kết nối Pancake, Meta hoặc TikTok để đồng bộ hội thoại';
  }
  const rawStatus = integrations.syncHealthStatus?.trim();
  if (rawStatus && rawStatus.toUpperCase() !== 'UNKNOWN') {
    const lower = rawStatus.toLowerCase();
    if (lower === 'healthy' || lower === 'ok') return 'Các luồng đồng bộ đang hoạt động ổn định';
    if (lower === 'degraded' || lower === 'warning') return 'Một số lịch đồng bộ cần kiểm tra';
    return rawStatus;
  }
  if (typeof integrations.degradedSchedules === 'number' && integrations.degradedSchedules > 0) {
    return `${integrations.degradedSchedules} lịch đồng bộ cần kiểm tra`;
  }
  if (typeof integrations.healthyStreams === 'number' && integrations.healthyStreams > 0) {
    return `${integrations.healthyStreams} luồng đồng bộ ổn định`;
  }
  return 'Đã kết nối · Chờ cập nhật nhịp đồng bộ';
}

export function Overview() {
  const { session, generation } = useSession();
  const classification = workspaceClassification(session);
  const workspaceId = session.context?.workspaceId ?? '';
  const isAcceptanceWorkspace = workspaceId.startsWith('acceptance-');
  const role = session.context?.role;
  const isManagerOrAdmin = role === 'admin' || role === 'manager';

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
      .then((result) => {
        if (!alive) return;
        setSummaryResult({ key: summaryKey, data: result });
        setSummaryLoading(false);
      })
      .catch((cause) => {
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

  const fallbackOpen = tasks.data?.items.filter((item) => !['completed', 'cancelled', 'rescheduled'].includes(item.status));
  const now = Date.now();
  const fallbackOverdue = fallbackOpen?.filter((item) => item.dueAt && Date.parse(item.dueAt) < now);

  const leadsTotal = summary?.leads?.total ?? leads.data?.items.length;
  const leadsUnassigned = summary?.leads?.unassigned;
  const workOpen = summary?.workItems?.open ?? fallbackOpen?.length;
  const workDueToday = summary?.workItems?.dueToday;
  const workOverdue = summary?.workItems?.overdue ?? fallbackOverdue?.length;
  const workPendingAcceptance = summary?.workItems?.pendingAcceptance;
  const workExtras = summary?.workItems as { totalInWindow?: number; total?: number } | undefined;
  const workTotalInWindow = workExtras?.totalInWindow ?? workExtras?.total ?? (summaryFallback ? tasks.data?.items.length : undefined);

  const attentionEnabled = summary?.attentionAvailable !== false && summary?.attention !== undefined;
  const attention = attentionEnabled ? summary?.attention : undefined;
  const attentionOpen = attention?.openObligations ?? attention?.open;
  const attentionOverdue = attention?.overdueObligations ?? attention?.overdue ?? attention?.breaching;
  const activeConnections = summary?.integrations?.activeConnections;

  const recentLeads = summary?.recentLeads ?? leads.data?.items.slice(0, 5) ?? [];
  const actions = personaActions(role);
  const isBusy = summaryLoading || (summaryFallback && (leads.loading || tasks.loading));
  const windowLabel = WINDOW_LABELS.find(([k]) => k === windowKey)?.[1] ?? windowKey;
  const greetingName = session.context?.displayName?.trim() || formatRoleLabel(role);

  const workHintParts: string[] = [];
  if (typeof workTotalInWindow === 'number') workHintParts.push(`Tổng trong kỳ: ${workTotalInWindow}`);
  if (typeof workDueToday === 'number') workHintParts.push(`Hôm nay: ${workDueToday}`);
  if (typeof workOverdue === 'number') workHintParts.push(`Quá hạn: ${workOverdue}`);
  if (typeof workPendingAcceptance === 'number') workHintParts.push(`Chờ nhận: ${workPendingAcceptance}`);
  const trackedWorkCount = (workDueToday ?? 0) + (workOverdue ?? 0) + (workPendingAcceptance ?? 0);
  const unscheduledOrAlertOpen =
    typeof workOpen === 'number' ? Math.max(0, workOpen - trackedWorkCount) : 0;
  if (unscheduledOrAlertOpen > 0) {
    workHintParts.push(`Không hạn / cảnh báo mở: ${unscheduledOrAlertOpen}`);
  }
  const workHint = workHintParts.length > 0
    ? `${workHintParts.join(' · ')} (${windowLabel})`
    : `Bao gồm đầu việc & cảnh báo đang mở (${windowLabel})`;

  const attentionHint = attentionOpen === 0
    ? (typeof activeConnections === 'number' && activeConnections > 0
      ? 'Đã bật SLA · 0 nghĩa vụ phản hồi đang mở'
      : 'Đã bật SLA · 0 nghĩa vụ (chưa có hội thoại nguồn ngoài)')
    : attentionOverdue !== undefined
      ? `Nghĩa vụ đang mở · Quá hạn SLA: ${attentionOverdue}`
      : 'Đang theo dõi nghĩa vụ phản hồi';

  // I-08 governance: unverified revenue ("Chưa xác định (UNKNOWN)" in canonical API) is surfaced honestly as
  // formatUnavailableState('revenue_unknown') and is NEVER collapsed into zero.
  const kpiItems: MetricStripItem[] = [
    {
      key: 'leads',
      label: 'Khách tiềm năng',
      value: isBusy ? '…' : (leadsTotal ?? <StatusChip label={formatUnavailableState('no_records')} tone="neutral" />),
      hint: leadsUnassigned !== undefined
        ? `Chưa phân công: ${leadsUnassigned}`
        : formatUnavailableState('incomplete_data'),
      tone: leadsUnassigned && leadsUnassigned > 0 ? 'warning' : 'neutral',
      to: '/leads',
    },
    {
      key: 'work-items',
      label: 'Công việc đang mở',
      value: isBusy ? '…' : (workOpen ?? <StatusChip label={formatUnavailableState('no_records')} tone="neutral" />),
      hint: workHint,
      tone: workOverdue && workOverdue > 0 ? 'danger' : workPendingAcceptance && workPendingAcceptance > 0 ? 'warning' : 'neutral',
      to: role === 'viewer' ? undefined : '/tasks',
    },
    ...(attentionEnabled && attentionOpen !== undefined
      ? [{
          key: 'attention-sla',
          label: 'Theo dõi SLA',
          value: summaryLoading ? '…' : attentionOpen,
          hint: attentionHint,
          tone: (attentionOverdue && attentionOverdue > 0 ? 'danger' : attentionOpen === 0 ? 'neutral' : 'info') as MetricStripItem['tone'],
          to: isManagerOrAdmin ? '/operations' : undefined,
        }]
      : []),
    {
      key: 'integrations',
      label: 'Tích hợp & Đồng bộ',
      value: summaryLoading
        ? '…'
        : typeof activeConnections === 'number' && activeConnections > 0
          ? activeConnections
          : <StatusChip label={formatUnavailableState('not_connected')} tone="neutral" />,
      hint: formatSyncHealthHint(summary?.integrations),
      tone: summary?.integrations?.degradedSchedules && summary.integrations.degradedSchedules > 0 ? 'warning' : 'neutral',
      to: isManagerOrAdmin ? '/integrations' : undefined,
    },
    {
      key: 'verified-revenue',
      label: 'Doanh thu đã xác minh',
      value: (
        <span
          data-testid="verified-revenue-kpi"
          title="Chỉ ghi nhận khi có chứng từ thanh toán đã đối soát"
          className="inline-flex items-center"
        >
          <StatusChip label={formatUnavailableState('revenue_unknown')} tone="info" />
        </span>
      ),
      hint: 'Chỉ ghi nhận khi có chứng từ thanh toán đã đối soát',
      tone: 'info',
      to: role === 'sales' ? undefined : '/intelligence',
    },
  ];

  return (
    <div className="space-y-5" data-testid="overview-command-center">
      <PageHeader
        eyebrow={`Trung tâm điều hành · ${formatRoleLabel(role)} · ${
          isAcceptanceWorkspace
            ? 'Không gian nghiệm thu · Có dữ liệu kiểm thử'
            : classification === 'real'
              ? 'Dữ liệu vận hành thật'
              : 'Môi trường giả lập'
        }`}
        title={`Chào ${greetingName}`}
        description="Tổng hợp chỉ số vận hành theo thời gian thực, các đầu việc ưu tiên và lối tắt thao tác theo vai trò."
        meta={isAcceptanceWorkspace ? <StatusChip label="Không gian nghiệm thu · Có dữ liệu kiểm thử" tone="warning" /> : undefined}
        actions={
          <>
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
            <Button variant="outline" size="sm" render={<Link to="/leads" />}>
              Khách tiềm năng <ArrowUpRight className="ml-1 size-3.5" />
            </Button>
          </>
        }
      />

      <ErrorNotice message={summaryError || (summaryFallback ? (leads.error ?? tasks.error) : undefined)} />

      {isAcceptanceWorkspace && (
        <div
          data-testid="acceptance-workspace-notice"
          className="flex items-start gap-2.5 rounded-lg border border-amber-300 bg-amber-50/90 px-3.5 py-2.5 text-xs leading-5 text-amber-950"
        >
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-700" aria-hidden="true" />
          <p>
            <strong>Không gian nghiệm thu · Có dữ liệu kiểm thử</strong> — Các chỉ số trong không gian{' '}
            <code className="rounded bg-amber-100/80 px-1 py-0.5 font-mono text-[11px]">{workspaceId}</code> phục vụ kiểm thử vận hành, không phải số liệu kinh doanh chính thức.
          </p>
        </div>
      )}

      <div className="space-y-2.5" data-testid="server-kpi-grid">
        <MetricStrip items={kpiItems} />
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
          <p>
            {summaryFallback
              ? 'API tổng hợp máy chủ chưa khả dụng; đang hiển thị số liệu dự phòng từ tối đa 100 hồ sơ và 100 công việc.'
              : typeof activeConnections === 'number' && activeConnections > 0
                ? `Số liệu tổng hợp máy chủ (${windowLabel}) · ${activeConnections} kết nối nguồn ngoài đang hoạt động.`
                : `Số liệu tổng hợp máy chủ (${windowLabel}) · Nguồn dữ liệu ngoài chưa kết nối.`}
          </p>
          {!summaryLoading && !attentionEnabled && (
            <div className="flex items-center gap-2" data-testid="overview-sla-disabled-indicator">
              <StatusChip label={formatUnavailableState('sla_disabled')} tone="neutral" dot={false} />
              <span>(khác với trạng thái đã bật nhưng có 0 nghĩa vụ)</span>
              {isManagerOrAdmin && (
                <Link to="/operations" className="font-medium text-primary hover:underline">
                  Cấu hình SLA
                </Link>
              )}
            </div>
          )}
        </div>
      </div>

      {isManagerOrAdmin && (
        <ManagerOperationalCockpit counts={summary?.managerCockpit} loading={summaryLoading} />
      )}

      <div data-testid="persona-quick-actions">
        <div className="mb-2.5 flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold">Thao tác nhanh</h2>
          <StatusChip label={formatRoleLabel(role)} tone="neutral" dot={false} />
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
          {actions.map((action) => {
            const Icon = action.icon;
            return (
              <Link
                key={action.to}
                to={action.to}
                className="flex flex-col justify-between rounded-xl border border-border/80 bg-card p-3.5 transition hover:border-primary hover:bg-accent/40"
              >
                <div>
                  <Icon className="size-4 text-primary" aria-hidden="true" />
                  <p className="mt-2 text-sm font-semibold">{action.label}</p>
                  <p className="mt-1 text-xs leading-5 text-muted-foreground">{action.hint}</p>
                </div>
                <span className="mt-2.5 inline-flex items-center gap-1 text-xs font-medium text-primary">
                  Mở <ArrowUpRight className="size-3.5" />
                </span>
              </Link>
            );
          })}
        </div>
      </div>

      <Card className="border-border/80 shadow-panel">
        <CardHeader className="pb-2">
          <CardTitle className="text-base font-semibold">Khách tiềm năng gần đây</CardTitle>
        </CardHeader>
        <CardContent>
          <div aria-live="polite" aria-atomic="true">
            {leads.loading && !recentLeads.length && <p className="min-h-16 text-sm text-muted-foreground">Đang tải danh sách…</p>}
          </div>
          {!leads.loading && recentLeads.length === 0 && (
            <p className="py-3 text-sm text-muted-foreground">Chưa có khách tiềm năng trong phạm vi truy cập.</p>
          )}
          {recentLeads.slice(0, 5).map((lead) => {
            const status = formatLeadStatus(lead.status);
            return (
              <Link
                key={lead.leadId}
                to={'/leads/' + encodeURIComponent(lead.leadId) + '/show'}
                className="flex flex-wrap items-center justify-between gap-2 border-b px-1 py-2.5 transition-colors hover:bg-muted/25 last:border-0"
              >
                <span className="break-words text-sm font-medium">{stripInlineUuid(lead.displayName) || lead.displayName}</span>
                <StatusChip label={status.label} tone={status.tone} />
              </Link>
            );
          })}
        </CardContent>
      </Card>
    </div>
  );
}
