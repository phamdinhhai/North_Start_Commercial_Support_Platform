import { useEffect, useState } from 'react';
import { Activity, ClipboardList, Users } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ErrorNotice } from '@/app/shared';
import { StatusChip } from '@/design-system/components';
import { northStart, NorthStartPermissionProvider, useSession } from '@/providers/north-start';

interface WorkHubPayload {
  readonly scope: 'my' | 'workspace';
  readonly summary: {
    readonly openWorkItems: number;
    readonly activeSlaObligations: number;
    readonly openServiceCases: number;
    readonly pendingBusinessApprovals: number;
    readonly pendingAiProposals: number;
  };
  readonly humanObligations: {
    readonly workItems: readonly { readonly id: string; readonly action: string; readonly status: string; readonly due_at: string | null }[];
    readonly serviceCases: readonly { readonly id: string; readonly title: string; readonly severity: string; readonly status: string }[];
    readonly businessApprovals: readonly { readonly id: string; readonly approval_kind: string; readonly status: string; readonly created_at: string }[];
  };
  readonly aiDraftProposals: readonly { readonly id: string; readonly agent_id: string; readonly template_id: string; readonly status: string }[];
}

interface WorkloadPayload {
  readonly byUnit: readonly { readonly unit_id: string; readonly name: string; readonly staff_count: number; readonly open_leads: number; readonly overdue_work: number }[];
  readonly byStaff: readonly { readonly user_id: string; readonly display_name: string; readonly base_role: string; readonly open_leads: number; readonly open_work: number; readonly overdue_work: number; readonly currently_unavailable: boolean }[];
}

interface RaciRow {
  readonly id?: string;
  readonly process_key: string;
  readonly stage_key: string;
  readonly responsible_bundle: string;
  readonly accountable_bundle: string;
  readonly ai_agent_id: string | null;
  readonly sla_minutes: number;
}

/**
 * Connected Responsibility & Management Command Center Card (Wave I / Sec 5 & 14).
 * Surfaces My Work vs Workspace Command Center, Unit/Staff Workload & RACI Ownership Matrix.
 */
export function CommandCenterCard() {
  const { session } = useSession();
  const canManage = NorthStartPermissionProvider.canManage(session);

  const [scope, setScope] = useState<'my' | 'workspace'>(canManage ? 'workspace' : 'my');
  const [hub, setHub] = useState<WorkHubPayload | null>(null);
  const [workload, setWorkload] = useState<WorkloadPayload | null>(null);
  const [raci, setRaci] = useState<readonly RaciRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    Promise.all([
      northStart.request<WorkHubPayload>(`/v1/command-center/work-hub?scope=${scope}`, { redirectOnForbidden: false }),
      northStart.request<WorkloadPayload>('/v1/command-center/workload', { redirectOnForbidden: false }).catch(() => null),
      northStart.request<{ items: readonly RaciRow[] }>('/v1/command-center/raci', { redirectOnForbidden: false }).catch(() => ({ items: [] })),
    ])
      .then(([hubRes, wlRes, raciRes]) => {
        if (!active) return;
        setHub(hubRes);
        setWorkload(wlRes);
        setRaci(raciRes.items ?? []);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Chưa thể tải dữ liệu điều phối công việc.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [scope]);

  return (
    <div className="space-y-5" data-testid="command-center-panel">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
          <Activity className="size-4 text-[#2457D6]" aria-hidden="true" />
          Trung tâm Điều phối Trách nhiệm &amp; Khối lượng
        </div>
        <div className="inline-flex rounded-lg border border-border bg-muted/30 p-0.5">
          <Button
            type="button"
            size="sm"
            variant={scope === 'my' ? 'default' : 'ghost'}
            className="h-7 px-2.5 text-xs"
            onClick={() => setScope('my')}
            data-testid="command-center-scope-my"
          >
            Việc của tôi
          </Button>
          {canManage && (
            <Button
              type="button"
              size="sm"
              variant={scope === 'workspace' ? 'default' : 'ghost'}
              className="h-7 px-2.5 text-xs"
              onClick={() => setScope('workspace')}
              data-testid="command-center-scope-workspace"
            >
              Toàn doanh nghiệp
            </Button>
          )}
        </div>
      </div>

      <ErrorNotice message={error} />

      {loading || !hub ? (
        <p className="text-xs text-muted-foreground">Đang đồng bộ khối lượng công việc và cam kết SLA…</p>
      ) : (
        <div className="space-y-5">
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-5" data-testid="command-center-kpi-row">
            {[
              { label: 'Việc cần làm', val: hub.summary.openWorkItems },
              { label: 'SLA đang mở', val: hub.summary.activeSlaObligations },
              { label: 'Phiếu CSKH mở', val: hub.summary.openServiceCases },
              { label: 'Phê duyệt chờ xử lý', val: hub.summary.pendingBusinessApprovals },
              { label: 'Đề xuất AI chờ duyệt', val: hub.summary.pendingAiProposals },
            ].map((kpi) => (
              <div key={kpi.label} className="rounded-lg border border-border px-3 py-2.5">
                <p className="text-[11px] text-muted-foreground">{kpi.label}</p>
                <p className="mt-0.5 text-lg font-semibold tabular-nums text-foreground">{kpi.val}</p>
              </div>
            ))}
          </div>

          {workload && workload.byStaff.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                <Users className="size-3.5 text-[#2457D6]" aria-hidden="true" />
                Tải công việc theo nhân sự
              </div>
              <div className="overflow-x-auto rounded-lg border border-border">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-border bg-muted/30 text-muted-foreground">
                    <tr>
                      <th className="px-3 py-2 font-medium">Nhân sự</th>
                      <th className="px-3 py-2 font-medium">Vai trò</th>
                      <th className="px-3 py-2 text-right font-medium">Lead mở</th>
                      <th className="px-3 py-2 text-right font-medium">Việc mở</th>
                      <th className="px-3 py-2 text-right font-medium">Quá hạn</th>
                      <th className="px-3 py-2 font-medium">Trạng thái</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {workload.byStaff.map((s) => (
                      <tr key={s.user_id}>
                        <td className="px-3 py-2 font-medium text-foreground">{s.display_name}</td>
                        <td className="px-3 py-2 text-muted-foreground">{s.base_role}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{s.open_leads}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{s.open_work}</td>
                        <td className={`px-3 py-2 text-right tabular-nums ${s.overdue_work > 0 ? 'font-semibold text-rose-600' : ''}`}>
                          {s.overdue_work}
                        </td>
                        <td className="px-3 py-2">
                          <StatusChip
                            tone={s.currently_unavailable ? 'warning' : 'success'}
                            label={s.currently_unavailable ? 'Đang vắng mặt' : 'Sẵn sàng'}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <div className="space-y-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
              <ClipboardList className="size-3.5 text-[#2457D6]" aria-hidden="true" />
              Ma trận trách nhiệm quy trình (RACI)
            </div>
            {raci.length === 0 ? (
              <p className="rounded-lg border border-dashed border-border px-3 py-2.5 text-xs text-muted-foreground">
                Chưa có mẫu phân định trách nhiệm RACI tùy chỉnh — hệ thống áp dụng phân công mặc định theo gói quyền.
              </p>
            ) : (
              <div className="overflow-x-auto rounded-lg border border-border">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-border bg-muted/30 text-muted-foreground">
                    <tr>
                      <th className="px-3 py-2 font-medium">Quy trình</th>
                      <th className="px-3 py-2 font-medium">Giai đoạn</th>
                      <th className="px-3 py-2 font-medium">Thực thi (R)</th>
                      <th className="px-3 py-2 font-medium">Chịu trách nhiệm (A)</th>
                      <th className="px-3 py-2 text-right font-medium">SLA</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {raci.map((r) => (
                      <tr key={`${r.process_key}-${r.stage_key}`}>
                        <td className="px-3 py-2 font-medium">{r.process_key}</td>
                        <td className="px-3 py-2">{r.stage_key}</td>
                        <td className="px-3 py-2">{r.responsible_bundle}</td>
                        <td className="px-3 py-2">{r.accountable_bundle}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{r.sla_minutes} phút</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
