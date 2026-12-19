import { useEffect, useMemo, useState } from 'react';
import { ArrowUpRight, AlertTriangle, Clock, ShieldAlert, Users } from 'lucide-react';
import { Link } from 'react-router';
import type { DashboardSummaryResponse } from '@/api/crm-types';
import type { DistributionProposalListResponse } from '@/api/w4-types';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { StatusChip } from '@/design-system/components';
import { formatUnavailableState, type SemanticTone } from '@/design-system/terminology';
import { cn } from '@/lib/utils';
import {
  northStart,
  NorthStartPermissionProvider,
  useSession,
  workspaceClassification,
  type LeadRecord,
} from '@/providers/north-start';
import { resolveAssigneeDisplayName } from '@/modules/crm/assignee-display';
import { useAssigneeDirectory } from '@/modules/crm/use-assignee-directory';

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

interface WorkloadWorkItem {
  readonly status: string;
  readonly actor?: string;
  readonly handoff?: { readonly recipientUserId?: string };
}

interface DistributionPolicySummary {
  readonly policyId: string;
  readonly active: boolean;
  readonly priority: number;
  readonly dailyCapacityLimit: number;
  readonly eligibleRoles: readonly string[];
  readonly candidates?: ReadonlyArray<{ readonly userId: string }>;
}

interface WorkloadSnapshot {
  readonly loading: boolean;
  readonly leads: readonly LeadRecord[];
  readonly workItems: readonly WorkloadWorkItem[];
  readonly proposals: readonly NonNullable<DistributionProposalListResponse['items'][number]>[] | null;
  readonly policies: readonly DistributionPolicySummary[] | null;
}

const INACTIVE_WORK_STATUSES = new Set(['completed', 'cancelled', 'rescheduled']);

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
      { key: 'outcomesWithOpenWork', label: 'Hồ sơ đã có kết quả nhưng còn việc mở', actionLabel: 'Rà soát báo cáo', route: '/reports?tab=exceptions&category=outcomesWithOpenWork' },
      { key: 'incompleteContext', label: 'Hồ sơ thiếu ngữ cảnh', actionLabel: 'Xem ngoại lệ', route: '/reports?tab=exceptions&category=incompleteContext' },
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

function resolveDailyLimit(
  userId: string,
  role: string | null | undefined,
  policies: readonly DistributionPolicySummary[] | null,
): string {
  if (policies === null) return formatUnavailableState('feature_disabled');
  const activePolicies = policies
    .filter(p => p.active && typeof p.dailyCapacityLimit === 'number' && p.dailyCapacityLimit > 0)
    .sort((a, b) => a.priority - b.priority);
  const normalizedRole = (role ?? '').toLowerCase();
  const matched = activePolicies.find(policy => {
    if (policy.candidates && policy.candidates.length > 0) {
      return policy.candidates.some(c => c.userId === userId);
    }
    return Boolean(normalizedRole && policy.eligibleRoles.map(r => r.toLowerCase()).includes(normalizedRole));
  });
  return matched ? `${matched.dailyCapacityLimit}/ngày` : formatUnavailableState('not_configured');
}

export function ManagerOperationalCockpit({ counts, loading }: { counts?: Counts; loading: boolean }) {
  const { session, generation } = useSession();
  const canManage = NorthStartPermissionProvider.canManage(session);
  const classification = workspaceClassification(session);
  const assigneeDirectory = useAssigneeDirectory();

  const [workload, setWorkload] = useState<WorkloadSnapshot>({
    loading: true,
    leads: [],
    workItems: [],
    proposals: null,
    policies: null,
  });

  useEffect(() => {
    if (!canManage) {
      setWorkload({ loading: false, leads: [], workItems: [], proposals: null, policies: null });
      return;
    }
    let alive = true;
    const controller = new AbortController();
    const opts = { signal: controller.signal, redirectOnForbidden: false } as const;
    setWorkload(prev => ({ ...prev, loading: true }));

    const distributionActive = session.distributionEnabled !== false;
    Promise.all([
      northStart
        .request<{ items?: LeadRecord[] }>(`/v1/pilot/leads?classification=${encodeURIComponent(classification)}&limit=100`, opts)
        .then(res => res.items ?? [])
        .catch(() => [] as LeadRecord[]),
      northStart
        .request<{ items?: WorkloadWorkItem[] }>(`/v1/pilot/queue?classification=${encodeURIComponent(classification)}&limit=100`, opts)
        .then(res => res.items ?? [])
        .catch(() => [] as WorkloadWorkItem[]),
      distributionActive
        ? northStart
            .request<DistributionProposalListResponse>('/v1/distribution/proposals?status=proposed&limit=50', opts)
            .then(res => res.items ?? [])
            .catch(() => null)
        : Promise.resolve(null),
      distributionActive
        ? northStart
            .request<{ items?: DistributionPolicySummary[] }>('/v1/distribution/policies', opts)
            .then(res => res.items ?? [])
            .catch(() => null)
        : Promise.resolve(null),
    ]).then(([leads, workItems, proposals, policies]) => {
      if (!alive) return;
      setWorkload({ loading: false, leads, workItems, proposals, policies });
    });

    return () => {
      alive = false;
      controller.abort();
    };
  }, [canManage, classification, generation, session.distributionEnabled]);

  const staffRows = useMemo(() => {
    const userIds = new Set<string>();
    for (const userId of assigneeDirectory.keys()) userIds.add(userId);
    for (const lead of workload.leads) {
      if (lead.ownerUserId) userIds.add(lead.ownerUserId);
    }
    for (const item of workload.workItems) {
      if (INACTIVE_WORK_STATUSES.has(item.status)) continue;
      if (item.actor && !item.actor.startsWith('system')) userIds.add(item.actor);
      if (item.handoff?.recipientUserId) userIds.add(item.handoff.recipientUserId);
    }
    for (const proposal of workload.proposals ?? []) {
      if (proposal.proposedRecipientUserId) userIds.add(proposal.proposedRecipientUserId);
    }

    const roleOrder = (role?: string | null) => {
      const lower = (role ?? '').toLowerCase();
      if (lower === 'sales') return 0;
      if (lower === 'manager') return 1;
      if (lower === 'admin') return 2;
      return 3;
    };

    return [...userIds]
      .map(userId => {
        const entry = assigneeDirectory.get(userId);
        const role = entry?.role ?? entry?.baseRole ?? null;
        const leadCount = workload.leads.filter(l => l.ownerUserId === userId).length;
        const openWorkCount = workload.workItems.filter(
          w => !INACTIVE_WORK_STATUSES.has(w.status) && (w.actor === userId || w.handoff?.recipientUserId === userId),
        ).length;
        const pendingProposals =
          workload.proposals === null
            ? null
            : workload.proposals.filter(
                p =>
                  p.proposedRecipientUserId === userId &&
                  (p.visibilityState === 'active' || (p.status === 'proposed' && !p.isExpiredAsOfRead && !p.isStale)),
              ).length;
        return {
          userId,
          role,
          displayName: resolveAssigneeDisplayName(userId, assigneeDirectory, {
            includeRole: true,
            currentUserId: session.context?.userId,
          }),
          leadCount,
          openWorkCount,
          pendingProposals,
          dailyLimit: resolveDailyLimit(userId, role, workload.policies),
        };
      })
      .sort((a, b) => roleOrder(a.role) - roleOrder(b.role) || b.leadCount - a.leadCount || a.displayName.localeCompare(b.displayName, 'vi'));
  }, [assigneeDirectory, workload, session.context?.userId]);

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
            Chỉ đếm ngoại lệ cần hành động ngay (quá hạn, chưa phân công, chờ tiếp nhận, lỗi đồng bộ) — tách biệt với tổng công việc/cảnh báo mở không có hạn ở thẻ phía trên.
          </p>
        </div>
        {!loading && counts && (
          <StatusChip
            label={totalActionable > 0 ? `${totalActionable} mục cần xử lý` : 'Không có tồn đọng khẩn cấp'}
            tone={totalActionable > 0 ? 'warning' : 'success'}
          />
        )}
      </CardHeader>
      <CardContent className="space-y-5" aria-busy={loading}>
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
                          {isSlaDisabled
                            ? 'Cấu hình SLA'
                            : nullableSla && isNumeric && value === 0
                              ? 'Đã bật · 0 nghĩa vụ'
                              : actionLabel}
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

        {canManage && (
          <section className="space-y-2.5 border-t border-border/70 pt-4" aria-label="Khối lượng và phân bổ theo nhân sự" data-testid="manager-staff-workload">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                <Users className="size-3.5" aria-hidden="true" />
                <span>Khối lượng &amp; Phân bổ theo nhân sự</span>
              </h3>
              <Link to="/operations" className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline">
                Cấu hình phân bổ <ArrowUpRight className="size-3" aria-hidden="true" />
              </Link>
            </div>

            {workload.loading ? (
              <p className="text-xs text-muted-foreground">Đang tổng hợp khối lượng theo nhân sự…</p>
            ) : staffRows.length === 0 ? (
              <p className="text-xs text-muted-foreground">{formatUnavailableState('no_records')}</p>
            ) : (
              <div className="overflow-x-auto rounded-lg border border-border/80">
                <table className="w-full min-w-[560px] border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-border/80 bg-muted/35 font-medium text-muted-foreground">
                      <th scope="col" className="px-3 py-2">Nhân sự</th>
                      <th scope="col" className="px-3 py-2 text-right">Hồ sơ phụ trách</th>
                      <th scope="col" className="px-3 py-2 text-right">Công việc đang mở</th>
                      <th scope="col" className="px-3 py-2 text-right">Đề xuất chờ nhận</th>
                      <th scope="col" className="px-3 py-2 text-right">Hạn mức đề xuất/ngày</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/70">
                    {staffRows.map(row => (
                      <tr key={row.userId} className="hover:bg-muted/20">
                        <td className="px-3 py-2 font-medium text-foreground">{row.displayName}</td>
                        <td className="px-3 py-2 text-right tabular-nums text-foreground">{row.leadCount}</td>
                        <td className="px-3 py-2 text-right tabular-nums text-foreground">{row.openWorkCount}</td>
                        <td className="px-3 py-2 text-right tabular-nums text-muted-foreground">
                          {row.pendingProposals === null ? formatUnavailableState('feature_disabled') : row.pendingProposals}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums text-muted-foreground">{row.dailyLimit}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <p className="text-[11px] text-muted-foreground">
              Tổng hợp trên tối đa 100 hồ sơ và 100 công việc gần nhất trong phạm vi quyền truy cập. Đề xuất phân bổ chưa thay đổi người phụ trách cho đến khi nhân sự tiếp nhận.
            </p>
          </section>
        )}
      </CardContent>
    </Card>
  );
}
