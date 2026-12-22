import { useEffect, useState, type FormEvent } from 'react';
import { Activity, Building2, ClipboardList, Plus, Users } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ErrorNotice } from '@/app/shared';
import { StatusChip } from '@/design-system/components';
import { northStart, NorthStartPermissionProvider, useSession } from '@/providers/north-start';

type WorkHubScope = 'my' | 'team' | 'department' | 'workspace';

interface WorkHubPayload {
  readonly scope: WorkHubScope;
  readonly summary: {
    readonly openWorkItems: number;
    readonly activeSlaObligations: number;
    readonly openServiceCases: number;
    readonly pendingBusinessApprovals: number;
    readonly pendingAiProposals: number;
    readonly slaEscalations?: number;
  };
  readonly humanObligations: {
    readonly workItems: readonly { readonly id: string; readonly action: string; readonly status: string; readonly due_at: string | null }[];
    readonly slaObligations?: readonly { readonly id: string; readonly obligation_kind: string; readonly lifecycle_state: string; readonly due_at: string | null }[];
    readonly serviceCases: readonly { readonly id: string; readonly title: string; readonly severity: string; readonly status: string }[];
    readonly businessApprovals: readonly { readonly id: string; readonly approval_kind: string; readonly status: string; readonly created_at: string }[];
  };
  readonly aiDraftProposals: readonly { readonly id: string; readonly agent_id: string; readonly template_id: string; readonly status: string }[];
}

interface WorkloadPayload {
  readonly byUnit: readonly { readonly unit_id: string; readonly name: string; readonly unit_kind: string; readonly staff_count: number; readonly open_leads: number; readonly overdue_work: number }[];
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

const SCOPE_OPTIONS: readonly { readonly key: WorkHubScope; readonly label: string; readonly managerOnly?: boolean }[] = [
  { key: 'my', label: 'Việc của tôi' },
  { key: 'team', label: 'Đội nhóm', managerOnly: true },
  { key: 'department', label: 'Phòng ban', managerOnly: true },
  { key: 'workspace', label: 'Toàn doanh nghiệp', managerOnly: true },
];

const BUNDLE_CHOICES = [
  'sales_rep', 'sales_manager', 'cskh_agent', 'ops_manager', 'marketing_manager', 'finance_reviewer', 'workspace_admin',
];

/**
 * Connected Responsibility & Management Command Center Card (Wave J Sec 4).
 * Surfaces My / Team / Department / Workspace obligations, actual work lists,
 * Unit & Staff Workload tables, and editable RACI Matrix.
 */
export function CommandCenterCard() {
  const { session } = useSession();
  const canManage = NorthStartPermissionProvider.canManage(session);

  const [scope, setScope] = useState<WorkHubScope>(canManage ? 'workspace' : 'my');
  const [unitId, setUnitId] = useState<string>('');
  const [hub, setHub] = useState<WorkHubPayload | null>(null);
  const [workload, setWorkload] = useState<WorkloadPayload | null>(null);
  const [raci, setRaci] = useState<readonly RaciRow[]>([]);
  const [rev, setRev] = useState(0);
  const [loading, setLoading] = useState(true);
  const [savingRaci, setSavingRaci] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [processKey, setProcessKey] = useState('lead_intake');
  const [stageKey, setStageKey] = useState('first_response');
  const [responsibleBundle, setResponsibleBundle] = useState('sales_rep');
  const [accountableBundle, setAccountableBundle] = useState('sales_manager');
  const [slaMinutes, setSlaMinutes] = useState('30');

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    const qs = scope === 'department' && unitId
      ? `scope=department&unitId=${encodeURIComponent(unitId)}`
      : `scope=${scope}`;
    Promise.all([
      northStart.request<WorkHubPayload>(`/v1/command-center/work-hub?${qs}`, { redirectOnForbidden: false }),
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
  }, [scope, unitId, rev]);

  async function handleSaveRaci(e: FormEvent) {
    e.preventDefault();
    if (!processKey.trim() || !stageKey.trim() || savingRaci) return;
    setSavingRaci(true);
    setError('');
    setNotice('');
    try {
      await northStart.request('/v1/command-center/raci', {
        method: 'PUT',
        body: JSON.stringify({
          processKey: processKey.trim(),
          stageKey: stageKey.trim(),
          responsibleBundle,
          accountableBundle,
          slaMinutes: Math.max(5, Number(slaMinutes) || 60),
          escalationChain: [{ level: 1, bundleKey: accountableBundle, afterMinutes: Math.max(5, Number(slaMinutes) || 60) }],
        }),
        redirectOnForbidden: false,
      });
      setNotice(`Đã lưu ma trận RACI cho ${processKey.trim()} · ${stageKey.trim()}.`);
      setRev((v) => v + 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể lưu mẫu trách nhiệm RACI.');
    } finally {
      setSavingRaci(false);
    }
  }

  return (
    <div className="space-y-5" data-testid="command-center-panel">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
          <Activity className="size-4 text-[#2457D6]" aria-hidden="true" />
          Trung tâm Điều phối Trách nhiệm &amp; Khối lượng
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-border bg-muted/30 p-0.5">
            {SCOPE_OPTIONS.filter((opt) => !opt.managerOnly || canManage).map((opt) => (
              <Button
                key={opt.key}
                type="button"
                size="sm"
                variant={scope === opt.key ? 'default' : 'ghost'}
                className="h-7 px-2.5 text-xs"
                onClick={() => setScope(opt.key)}
                data-testid={`command-center-scope-${opt.key}`}
              >
                {opt.label}
              </Button>
            ))}
          </div>
          {scope === 'department' && workload && workload.byUnit.length > 0 && (
            <select
              aria-label="Chọn đơn vị"
              value={unitId}
              onChange={(e) => setUnitId(e.target.value)}
              className="h-8 rounded-md border border-input bg-background px-2 text-xs"
            >
              <option value="">Đơn vị của tôi</option>
              {workload.byUnit.map((u) => (
                <option key={u.unit_id} value={u.unit_id}>{u.name}</option>
              ))}
            </select>
          )}
        </div>
      </div>

      <ErrorNotice message={error} />
      {notice && (
        <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-950">
          {notice}
        </p>
      )}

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

          <div className="grid gap-4 lg:grid-cols-2" data-testid="command-center-obligations-lists">
            <div className="rounded-lg border border-border">
              <div className="border-b border-border bg-muted/30 px-3 py-2 text-xs font-semibold text-foreground">
                Công việc &amp; Phiếu CSKH đang mở ({hub.humanObligations.workItems.length + hub.humanObligations.serviceCases.length})
              </div>
              {hub.humanObligations.workItems.length === 0 && hub.humanObligations.serviceCases.length === 0 ? (
                <p className="px-3 py-3 text-xs text-muted-foreground">Không có công việc hoặc phiếu CSKH tồn đọng trong phạm vi này.</p>
              ) : (
                <ul className="divide-y divide-border text-xs">
                  {hub.humanObligations.workItems.slice(0, 6).map((w) => (
                    <li key={w.id} className="flex items-center justify-between gap-2 px-3 py-2">
                      <span className="truncate font-medium text-foreground">{w.action}</span>
                      <StatusChip tone="info" label={w.status} />
                    </li>
                  ))}
                  {hub.humanObligations.serviceCases.slice(0, 4).map((c) => (
                    <li key={c.id} className="flex items-center justify-between gap-2 px-3 py-2">
                      <span className="truncate text-foreground">CSKH: {c.title}</span>
                      <StatusChip tone={c.severity === 'high' || c.severity === 'critical' ? 'warning' : 'neutral'} label={c.status} />
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="rounded-lg border border-border">
              <div className="border-b border-border bg-muted/30 px-3 py-2 text-xs font-semibold text-foreground">
                Phê duyệt &amp; Đề xuất AI chờ quyết định ({hub.humanObligations.businessApprovals.length + hub.aiDraftProposals.length})
              </div>
              {hub.humanObligations.businessApprovals.length === 0 && hub.aiDraftProposals.length === 0 ? (
                <p className="px-3 py-3 text-xs text-muted-foreground">Không có yêu cầu phê duyệt hoặc đề xuất AI đang chờ.</p>
              ) : (
                <ul className="divide-y divide-border text-xs">
                  {hub.humanObligations.businessApprovals.slice(0, 5).map((a) => (
                    <li key={a.id} className="flex items-center justify-between gap-2 px-3 py-2">
                      <span className="truncate font-medium text-foreground">Duyệt: {a.approval_kind}</span>
                      <StatusChip tone="warning" label="Chờ duyệt" />
                    </li>
                  ))}
                  {hub.aiDraftProposals.slice(0, 5).map((p) => (
                    <li key={p.id} className="flex items-center justify-between gap-2 px-3 py-2">
                      <span className="truncate text-foreground">AI ({p.template_id}): {p.agent_id}</span>
                      <StatusChip tone="info" label="Bản nháp" />
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          {workload && workload.byUnit.length > 0 && (
            <div className="space-y-2" data-testid="command-center-unit-workload">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                <Building2 className="size-3.5 text-[#2457D6]" aria-hidden="true" />
                Khối lượng theo đơn vị / phòng ban
              </div>
              <div className="overflow-x-auto rounded-lg border border-border">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-border bg-muted/30 text-muted-foreground">
                    <tr>
                      <th className="px-3 py-2 font-medium">Đơn vị</th>
                      <th className="px-3 py-2 text-right font-medium">Nhân sự</th>
                      <th className="px-3 py-2 text-right font-medium">Lead mở</th>
                      <th className="px-3 py-2 text-right font-medium">Việc quá hạn</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {workload.byUnit.map((u) => (
                      <tr key={u.unit_id}>
                        <td className="px-3 py-2 font-medium text-foreground">{u.name}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{u.staff_count}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{u.open_leads}</td>
                        <td className={`px-3 py-2 text-right tabular-nums ${u.overdue_work > 0 ? 'font-semibold text-rose-600' : ''}`}>
                          {u.overdue_work}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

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
                Chưa có mẫu phân định trách nhiệm RACI tùy chỉnh — tạo quy tắc bên dưới để thiết lập SLA và cấp leo thang.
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

            {canManage && (
              <form onSubmit={(e) => void handleSaveRaci(e)} className="grid gap-2 pt-1 sm:grid-cols-6" data-testid="raci-editor-form">
                <Input value={processKey} onChange={(e) => setProcessKey(e.target.value)} placeholder="Quy trình" className="h-8 text-xs" />
                <Input value={stageKey} onChange={(e) => setStageKey(e.target.value)} placeholder="Giai đoạn" className="h-8 text-xs" />
                <select value={responsibleBundle} onChange={(e) => setResponsibleBundle(e.target.value)} aria-label="Thực thi R" className="h-8 rounded-md border border-input bg-background px-2 text-xs">
                  {BUNDLE_CHOICES.map((b) => <option key={b} value={b}>R: {b}</option>)}
                </select>
                <select value={accountableBundle} onChange={(e) => setAccountableBundle(e.target.value)} aria-label="Chịu trách nhiệm A" className="h-8 rounded-md border border-input bg-background px-2 text-xs">
                  {BUNDLE_CHOICES.map((b) => <option key={b} value={b}>A: {b}</option>)}
                </select>
                <Input type="number" min={5} max={43200} value={slaMinutes} onChange={(e) => setSlaMinutes(e.target.value)} placeholder="SLA (phút)" className="h-8 text-xs" />
                <Button type="submit" size="sm" disabled={savingRaci} className="h-8 text-xs">
                  <Plus className="mr-1 size-3" aria-hidden="true" />
                  Lưu RACI
                </Button>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
