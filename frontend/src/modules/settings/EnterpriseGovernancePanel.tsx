import { useEffect, useState } from 'react';
import { Briefcase, Building2, CheckCircle2, Circle, Plus, ShieldCheck, UserCheck, UserMinus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ErrorNotice } from '@/app/shared';
import { StatusChip } from '@/design-system/components';
import { northStart, NorthStartPermissionProvider, useSession } from '@/providers/north-start';
import { PermissionMatrixCard } from './PermissionMatrixCard';
import { CommandCenterCard } from './CommandCenterCard';

interface OnboardingChecklistResponse {
  readonly workspaceName: string;
  readonly registrationPolicy: string;
  readonly timezone: string;
  readonly defaultCurrency: string;
  readonly completedSteps: number;
  readonly totalSteps: number;
  readonly steps: readonly { readonly key: string; readonly labelVi: string; readonly completed: boolean }[];
}

interface OrgUnitItem {
  readonly id: string;
  readonly unit_kind: string;
  readonly code: string;
  readonly name: string;
  readonly status: string;
  readonly active_member_count: number;
}

interface EmployeeItem {
  readonly user_id: string;
  readonly display_name: string;
  readonly work_email: string | null;
  readonly job_title: string | null;
  readonly employment_status: string;
  readonly base_role?: string;
}

interface EffectivePermResponse {
  readonly evaluation: {
    readonly baseRole: string;
    readonly activeBundles: readonly string[];
    readonly effectiveCapabilities: readonly string[];
    readonly explanationVi: string;
  };
}

interface WorkHubSummary {
  readonly scope: string;
  readonly summary?: {
    readonly openWorkItems?: number;
    readonly pendingApprovals?: number;
    readonly openExceptions?: number;
    readonly activeLeads?: number;
  };
}

const UNIT_KIND_LABELS: Record<string, string> = {
  branch: 'Chi nhánh',
  department: 'Phòng ban',
  team: 'Đội nhóm',
};

const BUNDLE_OPTIONS: readonly { readonly key: string; readonly label: string }[] = [
  { key: 'workspace_admin', label: 'Quản trị không gian' },
  { key: 'sales_manager', label: 'Trưởng nhóm Kinh doanh' },
  { key: 'marketing_manager', label: 'Trưởng nhóm Marketing' },
  { key: 'ops_manager', label: 'Quản lý Vận hành & SLA' },
  { key: 'finance_reviewer', label: 'Kiểm soát Tài chính (Chỉ đọc tài chính)' },
  { key: 'sales_rep', label: 'Chuyên viên Kinh doanh' },
  { key: 'cskh_agent', label: 'Chăm sóc Khách hàng (CSKH)' },
  { key: 'executive_viewer', label: 'Lãnh đạo xem báo cáo' },
];

/**
 * Enterprise Organization, Functional Permission Bundles, Offboarding & Work Hub Panel (P02–P05).
 * Follows Impeccable v4.13.16 Operate mode: flat bordered surfaces, zero nested cards, plain Vietnamese.
 */
export function EnterpriseGovernancePanel() {
  const { session } = useSession();
  const canManage = NorthStartPermissionProvider.canManage(session);
  const canAdmin = NorthStartPermissionProvider.canAdmin(session);

  const [onboarding, setOnboarding] = useState<OnboardingChecklistResponse | null>(null);
  const [units, setUnits] = useState<readonly OrgUnitItem[]>([]);
  const [employees, setEmployees] = useState<readonly EmployeeItem[]>([]);
  const [perms, setPerms] = useState<EffectivePermResponse['evaluation'] | null>(null);
  const [workHub, setWorkHub] = useState<WorkHubSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<'org' | 'matrix' | 'command'>('org');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const [unitKind, setUnitKind] = useState<'branch' | 'department' | 'team'>('department');
  const [unitCode, setUnitCode] = useState('');
  const [unitName, setUnitName] = useState('');

  const [bundleUserId, setBundleUserId] = useState('');
  const [bundleKey, setBundleKey] = useState('sales_rep');

  const [offboardUserId, setOffboardUserId] = useState('');
  const [successorUserId, setSuccessorUserId] = useState('');
  const [offboardReason, setOffboardReason] = useState('');

  async function loadAll() {
    setLoading(true);
    setError('');
    try {
      const [ob, ou, ep, emp, wh] = await Promise.all([
        northStart.request<OnboardingChecklistResponse>('/v1/enterprise/onboarding', { redirectOnForbidden: false }),
        northStart.request<{ readonly items: readonly OrgUnitItem[] }>('/v1/enterprise/org-units', { redirectOnForbidden: false }),
        northStart.request<EffectivePermResponse>('/v1/enterprise/permissions/effective', { redirectOnForbidden: false }),
        northStart.request<{ readonly items: readonly EmployeeItem[] }>('/v1/enterprise/employees', { redirectOnForbidden: false }).catch(() => ({ items: [] })),
        northStart.request<WorkHubSummary>('/v1/command-center/work-hub?scope=my', { redirectOnForbidden: false }).catch(() => null),
      ]);
      setOnboarding(ob);
      setUnits(ou.items ?? []);
      setPerms(ep.evaluation);
      setEmployees(emp.items ?? []);
      setWorkHub(wh);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Chưa thể tải cấu trúc tổ chức và quyền hiệu lực.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadAll();
  }, []);

  async function handleCreateUnit(e: React.FormEvent) {
    e.preventDefault();
    if (!unitCode.trim() || !unitName.trim() || submitting) return;
    setSubmitting(true);
    setError('');
    setNotice('');
    try {
      await northStart.request('/v1/enterprise/org-units', {
        method: 'POST',
        body: JSON.stringify({ unitKind, code: unitCode.trim(), name: unitName.trim() }),
        redirectOnForbidden: false,
      });
      setUnitCode('');
      setUnitName('');
      setNotice('Đã thêm đơn vị tổ chức mới.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể tạo đơn vị tổ chức mới.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleAssignBundle(e: React.FormEvent) {
    e.preventDefault();
    if (!bundleUserId || !bundleKey || submitting) return;
    setSubmitting(true);
    setError('');
    setNotice('');
    try {
      await northStart.request('/v1/enterprise/permissions/bundles', {
        method: 'POST',
        body: JSON.stringify({ userId: bundleUserId, bundleKey }),
        redirectOnForbidden: false,
      });
      setNotice('Đã gán gói quyền chức năng cho nhân sự.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể gán gói quyền chức năng.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleOffboarding(e: React.FormEvent) {
    e.preventDefault();
    if (!offboardUserId || !successorUserId || offboardUserId === successorUserId || submitting) return;
    setSubmitting(true);
    setError('');
    setNotice('');
    try {
      await northStart.request('/v1/enterprise/offboarding/execute', {
        method: 'POST',
        body: JSON.stringify({
          departingUserId: offboardUserId,
          successorUserId,
          reason: offboardReason.trim() || 'Bàn giao công việc khi chuyển đổi hoặc nghỉ việc',
        }),
        redirectOnForbidden: false,
      });
      setOffboardUserId('');
      setSuccessorUserId('');
      setOffboardReason('');
      setNotice('Đã bàn giao hồ sơ đang xử lý và thu hồi quyền nhân sự an toàn.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể hoàn tất bàn giao nghỉ việc.');
    } finally {
      setSubmitting(false);
    }
  }

  const activeEmployees = employees.filter((e) => e.employment_status !== 'offboarded');

  return (
    <section className="space-y-5 rounded-xl border border-border bg-card p-5" data-testid="enterprise-governance-panel">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
        <div className="flex items-center gap-2">
          <Building2 className="size-4 text-[#2457D6]" aria-hidden="true" />
          <h2 className="text-base font-semibold text-foreground">Tổ chức doanh nghiệp, Phân quyền &amp; Điều phối</h2>
        </div>
        {onboarding && (
          <StatusChip
            tone={onboarding.completedSteps === onboarding.totalSteps ? 'success' : 'info'}
            label={`Hoàn tất khởi tạo: ${onboarding.completedSteps}/${onboarding.totalSteps} bước`}
          />
        )}
      </div>

      <ErrorNotice message={error} />
      {notice && (
        <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-950">
          {notice}
        </p>
      )}

      {loading ? (
        <p className="text-sm text-muted-foreground">Đang tải cơ cấu tổ chức và quyền hiệu lực…</p>
      ) : (
        <div className="space-y-5">
          <div className="flex flex-wrap gap-1.5 border-b border-border pb-3" role="tablist" aria-label="Quản trị doanh nghiệp">
            {[
              { id: 'org' as const, label: 'Cơ cấu tổ chức & Bàn giao' },
              { id: 'matrix' as const, label: 'Ma trận phân quyền & Ủy quyền' },
              { id: 'command' as const, label: 'Trung tâm Điều phối & RACI' },
            ].map((tab) => (
              <Button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={activeTab === tab.id}
                size="sm"
                variant={activeTab === tab.id ? 'default' : 'ghost'}
                className="h-8 text-xs"
                onClick={() => setActiveTab(tab.id)}
                data-testid={`gov-tab-${tab.id}`}
              >
                {tab.label}
              </Button>
            ))}
          </div>

          {activeTab === 'matrix' && (
            <PermissionMatrixCard employees={employees} onChanged={() => void loadAll()} />
          )}

          {activeTab === 'command' && <CommandCenterCard />}

          {activeTab === 'org' && (
          <div className="space-y-6">
          <div className="grid gap-6 lg:grid-cols-2">
            <div className="space-y-3">
              <h3 className="text-sm font-semibold text-foreground">Cơ cấu Chi nhánh · Phòng ban · Đội nhóm</h3>
              {units.length === 0 ? (
                <p className="rounded-lg border border-dashed border-border p-3 text-xs text-muted-foreground">
                  Chưa có đơn vị nội bộ nào. Tạo Chi nhánh, Phòng ban hoặc Đội nhóm để phân bổ nhân sự và phạm vi phụ trách.
                </p>
              ) : (
                <ul className="divide-y divide-border rounded-lg border border-border">
                  {units.map((u) => (
                    <li key={u.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                      <div className="min-w-0">
                        <p className="truncate font-medium text-foreground">{u.name}</p>
                        <p className="text-xs text-muted-foreground">
                          {UNIT_KIND_LABELS[u.unit_kind] ?? u.unit_kind} · Mã {u.code}
                        </p>
                      </div>
                      <span className="shrink-0 tabular-nums text-xs text-muted-foreground">
                        {u.active_member_count} nhân sự
                      </span>
                    </li>
                  ))}
                </ul>
              )}

              {canManage && (
                <form onSubmit={(e) => void handleCreateUnit(e)} className="grid gap-2 pt-1 sm:grid-cols-4" data-testid="create-org-unit-form">
                  <select
                    aria-label="Loại đơn vị"
                    value={unitKind}
                    onChange={(e) => setUnitKind(e.target.value as 'branch' | 'department' | 'team')}
                    className="h-9 rounded-md border border-input bg-background px-2.5 text-sm"
                  >
                    <option value="branch">Chi nhánh</option>
                    <option value="department">Phòng ban</option>
                    <option value="team">Đội nhóm</option>
                  </select>
                  <Input placeholder="Mã (VD: PKD-01)" value={unitCode} onChange={(e) => setUnitCode(e.target.value)} className="h-9 text-sm" data-testid="org-unit-code-input" />
                  <Input placeholder="Tên đơn vị" value={unitName} onChange={(e) => setUnitName(e.target.value)} className="h-9 text-sm" data-testid="org-unit-name-input" />
                  <Button type="submit" size="sm" disabled={submitting || !unitCode.trim() || !unitName.trim()} className="h-9" data-testid="org-unit-submit-btn">
                    <Plus className="mr-1 size-3.5" aria-hidden="true" />
                    Thêm đơn vị
                  </Button>
                </form>
              )}
            </div>

            <div className="space-y-4">
              {perms && (
                <div className="space-y-2 rounded-lg border border-border bg-muted/20 p-3.5">
                  <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
                    <ShieldCheck className="size-4 text-[#2457D6]" aria-hidden="true" />
                    Quyền hiệu lực của bạn
                  </div>
                  <p className="text-xs leading-5 text-muted-foreground">{perms.explanationVi}</p>
                  <p className="tabular-nums text-xs font-medium text-foreground">
                    Số năng lực được cấp: {perms.effectiveCapabilities.length}
                  </p>
                </div>
              )}

              {workHub?.summary && (
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4" data-testid="command-center-work-hub-summary">
                  <div className="rounded-lg border border-border px-3 py-2">
                    <p className="text-[11px] text-muted-foreground">Việc đang mở</p>
                    <p className="mt-0.5 text-base font-semibold tabular-nums">{workHub.summary.openWorkItems ?? 0}</p>
                  </div>
                  <div className="rounded-lg border border-border px-3 py-2">
                    <p className="text-[11px] text-muted-foreground">Chờ duyệt</p>
                    <p className="mt-0.5 text-base font-semibold tabular-nums">{workHub.summary.pendingApprovals ?? 0}</p>
                  </div>
                  <div className="rounded-lg border border-border px-3 py-2">
                    <p className="text-[11px] text-muted-foreground">Ngoại lệ mở</p>
                    <p className="mt-0.5 text-base font-semibold tabular-nums">{workHub.summary.openExceptions ?? 0}</p>
                  </div>
                  <div className="rounded-lg border border-border px-3 py-2">
                    <p className="text-[11px] text-muted-foreground">Khách tiềm năng</p>
                    <p className="mt-0.5 text-base font-semibold tabular-nums">{workHub.summary.activeLeads ?? 0}</p>
                  </div>
                </div>
              )}

              {onboarding && (
                <div className="space-y-2">
                  <h3 className="text-sm font-semibold text-foreground">Tiến độ khởi tạo doanh nghiệp</h3>
                  <ul className="space-y-1.5 text-xs">
                    {onboarding.steps.map((s) => (
                      <li key={s.key} className="flex items-center gap-2 text-foreground">
                        {s.completed ? (
                          <CheckCircle2 className="size-3.5 shrink-0 text-emerald-600" aria-hidden="true" />
                        ) : (
                          <Circle className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                        )}
                        <span className={s.completed ? 'text-muted-foreground line-through' : ''}>{s.labelVi}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          </div>

          {canAdmin && activeEmployees.length > 0 && (
            <div className="grid gap-6 border-t border-border pt-5 lg:grid-cols-2">
              <form onSubmit={(e) => void handleAssignBundle(e)} className="space-y-2.5" data-testid="assign-bundle-form">
                <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
                  <UserCheck className="size-4 text-[#2457D6]" aria-hidden="true" />
                  Gán gói quyền chức năng theo nhân sự
                </div>
                <div className="grid gap-2 sm:grid-cols-3">
                  <select
                    aria-label="Chọn nhân sự"
                    value={bundleUserId}
                    onChange={(e) => setBundleUserId(e.target.value)}
                    className="h-9 rounded-md border border-input bg-background px-2.5 text-xs"
                    data-testid="bundle-user-select"
                  >
                    <option value="">-- Chọn nhân sự --</option>
                    {activeEmployees.map((emp) => (
                      <option key={emp.user_id} value={emp.user_id}>
                        {emp.display_name}{emp.work_email ? ` (${emp.work_email})` : ''}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label="Chọn gói quyền"
                    value={bundleKey}
                    onChange={(e) => setBundleKey(e.target.value)}
                    className="h-9 rounded-md border border-input bg-background px-2.5 text-xs"
                    data-testid="bundle-key-select"
                  >
                    {BUNDLE_OPTIONS.map((b) => (
                      <option key={b.key} value={b.key}>{b.label}</option>
                    ))}
                  </select>
                  <Button type="submit" size="sm" disabled={submitting || !bundleUserId} className="h-9" data-testid="assign-bundle-submit-btn">
                    Gán gói quyền
                  </Button>
                </div>
              </form>

              <form onSubmit={(e) => void handleOffboarding(e)} className="space-y-2.5" data-testid="offboarding-handover-form">
                <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
                  <UserMinus className="size-4 text-rose-600" aria-hidden="true" />
                  Bàn giao &amp; Nghỉ việc nhân sự
                </div>
                <div className="grid gap-2 sm:grid-cols-3">
                  <select
                    aria-label="Nhân sự bàn giao"
                    value={offboardUserId}
                    onChange={(e) => setOffboardUserId(e.target.value)}
                    className="h-9 rounded-md border border-input bg-background px-2.5 text-xs"
                  >
                    <option value="">-- Người rời đi --</option>
                    {activeEmployees.map((emp) => (
                      <option key={emp.user_id} value={emp.user_id}>{emp.display_name}</option>
                    ))}
                  </select>
                  <select
                    aria-label="Nhân sự tiếp nhận"
                    value={successorUserId}
                    onChange={(e) => setSuccessorUserId(e.target.value)}
                    className="h-9 rounded-md border border-input bg-background px-2.5 text-xs"
                  >
                    <option value="">-- Người tiếp nhận --</option>
                    {activeEmployees.filter((emp) => emp.user_id !== offboardUserId).map((emp) => (
                      <option key={emp.user_id} value={emp.user_id}>{emp.display_name}</option>
                    ))}
                  </select>
                  <Button
                    type="submit"
                    size="sm"
                    variant="destructive"
                    disabled={submitting || !offboardUserId || !successorUserId}
                    className="h-9"
                  >
                    <Briefcase className="mr-1 size-3.5" aria-hidden="true" />
                    Bàn giao &amp; Thu hồi
                  </Button>
                </div>
                <Input
                  placeholder="Lý do bàn giao (ghi nhận nhật ký kiểm toán)"
                  value={offboardReason}
                  onChange={(e) => setOffboardReason(e.target.value)}
                  className="h-8 text-xs"
                />
              </form>
            </div>
          )}
          </div>
          )}
        </div>
      )}
    </section>
  );
}
