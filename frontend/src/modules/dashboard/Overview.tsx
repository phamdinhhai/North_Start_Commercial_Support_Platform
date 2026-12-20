import { useEffect, useState } from 'react';
import {
  AlertTriangle, ArrowRight, ArrowUpRight, BarChart3, BookOpen, ContactRound,
  KanbanSquare, ListChecks, MessagesSquare, Plug, UserPlus, Users,
} from 'lucide-react';
import { Link } from 'react-router';
import { HttpError } from 'ra-core';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ErrorNotice, useRemote } from '@/app/shared';
import { MetricStrip, PageHeader, StatusChip, type MetricStripItem } from '@/design-system/components';
import { SparkLineChart } from '@/design-system/pdx-primitives';
import { PageTagStaffPerformanceCard } from './PageTagStaffPerformanceCard';
import {
  formatLeadStatus, formatRoleLabel, formatUnavailableState, formatWorkItemStatus, stripInlineUuid,
} from '@/design-system/terminology';
import { northStart, useSession, workspaceClassification, type LeadRecord } from '@/providers/north-start';
import type { DashboardSummaryResponse } from '@/api/crm-types';

type DashboardWindow = '7d' | '30d' | 'all';

interface WorkItem {
  id?: string;
  leadId?: string;
  leadDisplayName?: string;
  action?: string;
  status: string;
  actor?: string;
  actorDisplayName?: string;
  dueAt?: string;
  origin?: 'human' | 'ai_proposal' | 'automation' | string;
}

type ExtendedDashboardSummary = DashboardSummaryResponse & {
  todayWorkItems?: readonly WorkItem[];
};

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
        { to: '/integrations', label: 'Trung tâm tích hợp', hint: 'Kết nối tài khoản & giám sát đồng bộ', icon: Plug },
        { to: '/leads/create', label: 'Tiếp nhận Lead & CSV', hint: 'Nhập khách tiềm năng mới hoặc tải CSV', icon: UserPlus },
        { to: '/knowledge', label: 'Kho tri thức phê duyệt', hint: 'Quản lý bảng giá & kịch bản tư vấn', icon: BookOpen },
        { to: '/customers', label: 'Khách hàng 360', hint: 'Hồ sơ đa kênh có kiểm chứng', icon: ContactRound },
        { to: '/reports', label: 'Báo cáo & Ngoại lệ', hint: 'Chuyển đổi phễu, SLA & chất lượng dữ liệu', icon: BarChart3 },
      ];
    case 'manager':
      return [
        { to: '/pipeline', label: 'Tiến độ bán hàng', hint: 'Theo dõi giai đoạn cơ hội kinh doanh', icon: KanbanSquare },
        { to: '/reports', label: 'Báo cáo & Ngoại lệ', hint: 'Rà soát phễu, quá hạn & phân bổ', icon: BarChart3 },
        { to: '/leads/create', label: 'Tiếp nhận Lead / CSV', hint: 'Nhập danh sách khách tiềm năng', icon: UserPlus },
        { to: '/inbox', label: 'Hộp thư đa kênh', hint: 'Giám sát hội thoại & phản hồi', icon: MessagesSquare },
        { to: '/knowledge', label: 'Phê duyệt tri thức', hint: 'Duyệt tài liệu tư vấn & chính sách', icon: BookOpen },
      ];
    case 'sales':
      return [
        { to: '/inbox', label: 'Hộp thư đa kênh', hint: 'Đọc hội thoại & tạo Lead từ tin nhắn', icon: MessagesSquare },
        { to: '/leads/create', label: 'Tiếp nhận Lead', hint: 'Ghi nhận nhu cầu tư vấn mới', icon: UserPlus },
        { to: '/pipeline', label: 'Tiến độ bán hàng', hint: 'Cập nhật giai đoạn tư vấn', icon: KanbanSquare },
        { to: '/tasks', label: 'Công việc hôm nay', hint: 'Xử lý việc đến hạn & bàn giao', icon: ListChecks },
        { to: '/customers', label: 'Khách hàng 360', hint: 'Xem hồ sơ khách hàng liên kết', icon: ContactRound },
      ];
    default:
      return [
        { to: '/leads', label: 'Danh sách khách tiềm năng', hint: 'Xem hồ sơ được cấp quyền', icon: Users },
        { to: '/ads', label: 'Quảng cáo & Chiến dịch', hint: 'Theo dõi hiệu quả chiến dịch', icon: KanbanSquare },
        { to: '/knowledge', label: 'Kho tri thức', hint: 'Tra cứu tài liệu sản phẩm', icon: BookOpen },
      ];
  }
}

const WINDOW_LABELS: ReadonlyArray<readonly [DashboardWindow, string]> = [
  ['7d', '7 ngày'],
  ['30d', '30 ngày'],
  ['all', 'Toàn bộ'],
];

const ORIGIN_LABELS: Readonly<Record<string, string>> = {
  human: 'Thủ công',
  ai_proposal: 'AI đề xuất',
  automation: 'Tự động hóa',
};

function formatTimeShort(iso?: string): string {
  if (!iso) return 'Hôm nay';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Hôm nay';
  return d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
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
  const [summaryResult, setSummaryResult] = useState<{ key: string; data: ExtendedDashboardSummary } | null>(null);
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
      .request<ExtendedDashboardSummary>(path, { signal: controller.signal, redirectOnForbidden: false })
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

  const fallbackQuery = '?classification=' + classification + '&limit=50';
  const leads = useRemote<{ items: LeadRecord[] }>(
    summaryFallback || !summary?.recentLeads ? '/v1/pilot/leads' + fallbackQuery : null,
  );
  const queueRes = useRemote<{ items: WorkItem[] }>(
    role === 'viewer' ? null : '/v1/pilot/queue' + fallbackQuery,
  );

  const queueItems = queueRes.data?.items ?? summary?.todayWorkItems ?? [];
  const openQueue = queueItems.filter((item) => !['completed', 'cancelled', 'rescheduled'].includes(item.status));
  const now = Date.now();
  const fallbackOverdue = openQueue.filter((item) => item.dueAt && Date.parse(item.dueAt) < now);

  const leadsTotal = summary?.leads?.total ?? leads.data?.items.length;
  const leadsUnassigned = summary?.leads?.unassigned ?? summary?.managerCockpit?.unassignedLeads ?? 0;
  const workOpen = summary?.workItems?.open ?? openQueue.length;
  const workOverdue = summary?.workItems?.overdue ?? fallbackOverdue.length;
  const workPending = summary?.workItems?.pendingAcceptance ?? summary?.managerCockpit?.pendingAcceptances ?? 0;
  const activeConnections = summary?.integrations?.activeConnections ?? 0;
  const attentionEnabled = summary?.attentionAvailable !== false && summary?.attention !== undefined;

  const recentLeads = summary?.recentLeads ?? leads.data?.items.slice(0, 5) ?? [];
  const actions = personaActions(role);
  const isBusy = summaryLoading || (summaryFallback && leads.loading);
  const windowLabel = WINDOW_LABELS.find(([k]) => k === windowKey)?.[1] ?? windowKey;
  const greetingName = session.context?.displayName?.trim() || formatRoleLabel(role);

  const trend = summary?.leadTrend ?? [];
  const trendLabels = trend.map((p) => p.date);
  const trendSeries = trend.length > 0
    ? [{ key: 'created', label: 'Lead mới', color: '#2457D6', values: trend.map((p) => p.count) }]
    : [];

  // I-08 governance: unverified revenue ("Chưa xác định (UNKNOWN)" in canonical API) is surfaced honestly as
  // formatUnavailableState('revenue_unknown') and is NEVER collapsed into zero.
  const kpiItems: MetricStripItem[] = [
    {
      key: 'leads',
      label: 'Khách tiềm năng',
      value: isBusy ? '…' : (typeof leadsTotal === 'number' ? leadsTotal.toLocaleString('vi-VN') : <StatusChip label={formatUnavailableState('no_records')} tone="neutral" className="max-w-full whitespace-normal text-left leading-tight" />),
      hint: `Kỳ ${windowLabel} · Chưa phân công: ${leadsUnassigned}`,
      tone: leadsUnassigned > 0 ? 'warning' : 'neutral',
      to: '/leads',
    },
    {
      key: 'work-items',
      label: 'Công việc đang mở',
      value: isBusy ? '…' : workOpen,
      hint: `Quá hạn: ${workOverdue} · Chờ tiếp nhận: ${workPending}`,
      tone: workOverdue > 0 ? 'danger' : workPending > 0 ? 'warning' : 'neutral',
      to: role === 'viewer' ? undefined : '/tasks',
    },
    {
      key: 'integrations',
      label: 'Nguồn dữ liệu kết nối',
      value: summaryLoading ? '…' : activeConnections > 0 ? `${activeConnections} nguồn` : <StatusChip label={formatUnavailableState('not_connected')} tone="neutral" className="max-w-full whitespace-normal text-left leading-tight" />,
      hint: activeConnections > 0 ? 'Đồng bộ chỉ đọc theo lịch' : 'Chưa kết nối nền tảng ngoài',
      tone: 'neutral',
      to: isManagerOrAdmin ? '/integrations' : undefined,
    },
    {
      key: 'verified-revenue',
      label: 'Tiền thu xác minh',
      value: (
        <span data-testid="verified-revenue-kpi" title="Chỉ ghi nhận khi có chứng từ thanh toán đã đối soát" className="inline-flex max-w-full items-center">
          <StatusChip label={formatUnavailableState('revenue_unknown')} tone="info" className="max-w-full whitespace-normal text-left leading-tight" />
        </span>
      ),
      hint: 'Không phải doanh thu kế toán · Cần đối soát',
      tone: 'info',
      to: isManagerOrAdmin ? '/intelligence' : undefined,
    },
  ];

  const exceptionRows = [
    { key: 'unassigned', label: 'Lead chưa chăm sóc / chưa phân công', count: leadsUnassigned, to: '/leads' },
    { key: 'overdue', label: 'Công việc quá hạn xử lý', count: workOverdue, to: role === 'viewer' ? '/leads' : '/tasks' },
    { key: 'proposals', label: 'Đề xuất & bàn giao chờ duyệt', count: workPending, to: isManagerOrAdmin ? '/ai-center' : '/tasks' },
  ];

  return (
    <div className="min-w-0 space-y-5" data-testid="overview-command-center">
      <PageHeader
        className="min-w-0"
        title="Tổng quan kinh doanh"
        meta={
          <div className="flex flex-wrap items-center gap-1.5">
            <StatusChip label={`${greetingName} · ${windowLabel}`} tone="neutral" />
            {isAcceptanceWorkspace && <StatusChip label="Không gian nghiệm thu" tone="warning" />}
          </div>
        }
        actions={
          <div className="flex max-w-full flex-wrap items-center gap-2">
            <div className="flex max-w-full flex-wrap rounded-lg border border-border bg-card p-0.5" role="group" aria-label="Khung thời gian tổng hợp">
              {WINDOW_LABELS.map(([key, label]) => (
                <Button
                  key={key}
                  type="button"
                  size="sm"
                  variant={windowKey === key ? 'default' : 'ghost'}
                  className="h-7 rounded-md px-2.5 text-xs"
                  onClick={() => setWindowKey(key)}
                  data-testid={`dashboard-window-${key}`}
                >
                  {label}
                </Button>
              ))}
            </div>
            <Button variant="outline" size="sm" className="h-8 text-xs" render={<Link to="/leads" />}>
              Danh sách Lead <ArrowUpRight className="ml-1 size-3.5" />
            </Button>
          </div>
        }
      />

      <ErrorNotice message={summaryError || (summaryFallback ? leads.error : undefined)} />

      {isAcceptanceWorkspace && (
        <div data-testid="acceptance-workspace-notice" className="flex items-start gap-2.5 rounded-lg border border-amber-300 bg-amber-50/90 px-3.5 py-2.5 text-xs text-amber-950">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-700" aria-hidden="true" />
          <p><strong>Không gian nghiệm thu</strong> — Các chỉ số trong <code className="font-mono">{workspaceId}</code> phục vụ kiểm thử vận hành.</p>
        </div>
      )}

      <div className="@container space-y-2" data-testid="server-kpi-grid">
        <MetricStrip items={kpiItems} className="grid-cols-1 sm:grid-cols-1 lg:grid-cols-1 @lg:grid-cols-2 @4xl:grid-cols-4 [&>*]:min-w-0" />
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
          <p>
            {summaryFallback
              ? 'API tổng hợp máy chủ chưa khả dụng; đang hiển thị số liệu dự phòng theo phạm vi truy cập.'
              : `Số liệu tổng hợp máy chủ (${windowLabel}) · ${activeConnections} nguồn ngoài hoạt động.`}
          </p>
          {!summaryLoading && !attentionEnabled && (
            <span data-testid="overview-sla-disabled-indicator" className="inline-flex items-center gap-1.5">
              <StatusChip label={formatUnavailableState('sla_disabled')} tone="neutral" dot={false} />
              {isManagerOrAdmin && <Link to="/operations" className="font-medium text-primary hover:underline">Cấu hình SLA</Link>}
            </span>
          )}
        </div>
      </div>

      {/* Role-aware Quick Actions strip — prioritized above secondary tables (NS-02) */}
      <div data-testid="persona-quick-actions">
        <div className="mb-2 flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-[#17233B]">Lối tắt theo vai trò</h2>
          <StatusChip label={formatRoleLabel(role)} tone="neutral" dot={false} />
        </div>
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-5">
          {actions.map((action) => {
            const Icon = action.icon;
            return (
              <Link
                key={action.to}
                to={action.to}
                className="flex items-center gap-3 rounded-xl border border-border bg-card px-3.5 py-2.5 transition hover:border-[#2457D6]/50 hover:bg-[#EEF4FF]/40"
              >
                <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-[#EEF4FF] text-[#2457D6]">
                  <Icon className="size-4" aria-hidden="true" />
                </span>
                <div className="min-w-0">
                  <p className="truncate text-xs font-semibold text-foreground">{action.label}</p>
                  <p className="truncate text-[11px] text-muted-foreground">{action.hint}</p>
                </div>
              </Link>
            );
          })}
        </div>
      </div>

      {/* W01 Middle 2-Column Executive Row: Lead Trend (or compact cause-specific empty state) + Priority Exceptions */}
      <div className="grid gap-4 lg:grid-cols-12">
        <Card className="min-w-0 border-border bg-card shadow-xs lg:col-span-7">
          <CardHeader className="pb-2">
            <CardTitle className="text-base font-semibold text-[#17233B]">Xu hướng khách tiềm năng</CardTitle>
          </CardHeader>
          <CardContent>
            {trend.some((p) => p.count > 0) ? (
              <SparkLineChart
                labels={trendLabels}
                series={trendSeries}
                ariaLabel="Biểu đồ số Lead mới theo ngày UTC"
                footnote={`${windowKey === 'all' ? '30 ngày gần nhất' : windowLabel} · ngày UTC`}
              />
            ) : (
              <div className="flex flex-col items-start justify-between gap-3 rounded-lg border border-dashed border-border bg-muted/20 p-4 text-xs" data-testid="overview-lead-trend-empty">
                <div className="space-y-1">
                  <p className="font-semibold text-foreground">Chưa phát sinh Lead mới trong kỳ {windowLabel}</p>
                  <p className="text-muted-foreground">
                    Hội thoại từ {activeConnections} nguồn kết nối chỉ tạo Lead khi tư vấn viên xác nhận tiếp nhận (bất biến I-01).
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="default" className="h-7 text-xs" render={<Link to="/inbox" />}>
                    Mở Hộp thư đa kênh
                  </Button>
                  <Button size="sm" variant="outline" className="h-7 text-xs" render={<Link to="/customers" />}>
                    Khách hàng 360
                  </Button>
                  <Button size="sm" variant="outline" className="h-7 text-xs" render={<Link to="/ads" />}>
                    Xem Quảng cáo
                  </Button>
                </div>
              </div>
            )}
          </CardContent>
        </Card>

        <Card className="min-w-0 border-border bg-card shadow-xs lg:col-span-5">
          <CardHeader className="pb-2">
            <CardTitle className="text-base font-semibold text-[#17233B]">Việc cần xử lý</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <ul className="divide-y divide-border/70">
              {exceptionRows.map((row) => (
                <li key={row.key}>
                  <Link
                    to={row.to}
                    className="flex items-center justify-between gap-3 py-2.5 text-sm transition-colors hover:text-[#2457D6]"
                  >
                    <span className="text-foreground">{row.label}</span>
                    <span className="inline-flex items-center gap-1.5 font-semibold tabular-nums text-[#17233B]">
                      {row.count}
                      <ArrowRight className="size-3.5 text-muted-foreground" aria-hidden="true" />
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
            <div className="rounded-lg border border-teal-200 bg-teal-50/40 p-3 text-xs text-teal-950" data-testid="overview-ai-executive-brief">
              <p className="font-semibold">Điều phối ngoại lệ &amp; Trợ lý AI</p>
              <p className="mt-1">
                Đang ghi nhận <strong>{leadsUnassigned}</strong> Lead chưa phân công và <strong>{workOverdue}</strong> công việc quá hạn từ máy chủ.
              </p>
              <div className="mt-2">
                <Link to="/ai-center" className="font-medium text-[#0D9488] hover:underline">
                  Chạy phân tích AI theo dữ liệu thật →
                </Link>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* W01 Bottom Section: Today's Canonical WorkItems Table */}
      <Card className="border-border bg-card shadow-xs" data-testid="overview-today-workitems">
        <CardHeader className="flex-row items-center justify-between gap-2 pb-2">
          <CardTitle className="text-base font-semibold text-[#17233B]">Công việc hôm nay</CardTitle>
          {role !== 'viewer' && (
            <Link to="/tasks" className="text-xs font-medium text-[#2457D6] hover:underline">
              Mở toàn bộ công việc →
            </Link>
          )}
        </CardHeader>
        <CardContent>
          {queueItems.length === 0 ? (
            <div className="space-y-2 py-2">
              {recentLeads.slice(0, 4).map((lead) => {
                const st = formatLeadStatus(lead.status);
                return (
                  <Link
                    key={lead.leadId}
                    to={`/leads/${encodeURIComponent(lead.leadId)}/show`}
                    className="flex items-center justify-between gap-3 rounded-lg border border-border/70 px-3 py-2 text-sm hover:bg-muted/30"
                  >
                    <span className="font-medium">{stripInlineUuid(lead.displayName) || lead.displayName}</span>
                    <StatusChip label={st.label} tone={st.tone} />
                  </Link>
                );
              })}
              {recentLeads.length === 0 && <p className="text-sm text-muted-foreground">Chưa có công việc hoặc hồ sơ trong phạm vi truy cập.</p>}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-border text-xs font-medium text-muted-foreground">
                    <th className="py-2 pr-3 font-medium">Công việc</th>
                    <th className="py-2 pr-3 font-medium">Người phụ trách</th>
                    <th className="py-2 pr-3 font-medium">Nguồn tạo</th>
                    <th className="py-2 pr-3 font-medium">Hạn</th>
                    <th className="py-2 font-medium text-right">Trạng thái</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/70">
                  {queueItems.slice(0, 6).map((item, idx) => {
                    const st = formatWorkItemStatus(item.status);
                    return (
                      <tr key={item.id ?? idx} className="h-11 hover:bg-muted/25">
                        <td className="py-2 pr-3 font-medium text-foreground">
                          {item.leadId ? (
                            <Link to={`/leads/${encodeURIComponent(item.leadId)}/show`} className="hover:text-[#2457D6] hover:underline">
                              {item.action || `Chăm sóc ${item.leadDisplayName ?? 'khách hàng'}`}
                            </Link>
                          ) : (
                            item.action || 'Công việc thương mại'
                          )}
                        </td>
                        <td className="py-2 pr-3 text-xs text-muted-foreground">{item.actorDisplayName || item.actor || 'Chưa phân công'}</td>
                        <td className="py-2 pr-3 text-xs text-muted-foreground">{ORIGIN_LABELS[item.origin ?? 'human'] ?? 'Hệ thống'}</td>
                        <td className="py-2 pr-3 text-xs tabular-nums text-muted-foreground">{formatTimeShort(item.dueAt)}</td>
                        <td className="py-2 text-right"><StatusChip label={st.label} tone={st.tone} dot={false} /></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* W06-07 Channel / Page / Staff Performance (honest I-08 UNKNOWN nulls) */}
      {(role === 'admin' || role === 'manager') && <PageTagStaffPerformanceCard />}
    </div>
  );
}
