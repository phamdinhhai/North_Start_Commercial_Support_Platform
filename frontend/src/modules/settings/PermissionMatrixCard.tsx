import { useEffect, useMemo, useState } from 'react';
import { Check, Clock, ShieldAlert, ShieldCheck, UserCheck, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ErrorNotice } from '@/app/shared';
import { StatusChip } from '@/design-system/components';
import { northStart, NorthStartPermissionProvider, useSession } from '@/providers/north-start';

export interface GovernanceEmployeeOption {
  readonly user_id: string;
  readonly display_name: string;
  readonly work_email: string | null;
  readonly employment_status: string;
  readonly base_role?: string;
}

interface BundleSpec {
  readonly key: string;
  readonly labelVi: string;
  readonly baseRoleCeiling: string;
  readonly allowed: readonly string[];
  readonly denied: readonly string[];
}

interface EffectiveEval {
  readonly baseRole: string;
  readonly activeBundles: readonly string[];
  readonly delegatedBundles?: readonly string[];
  readonly effectiveCapabilities: readonly string[];
  readonly deniedCapabilities?: readonly string[];
  readonly ceilingRestricted?: boolean;
  readonly explanationVi: string;
}

interface ApprovalPolicyRow {
  readonly id?: string;
  readonly approval_kind: string;
  readonly max_discount_pct: number | null;
  readonly max_amount_minor: number | null;
  readonly currency: string;
  readonly sla_minutes: number;
  readonly require_sod: boolean;
}

const CAPABILITY_DOMAINS: readonly {
  readonly domain: string;
  readonly items: readonly { readonly cap: string; readonly label: string }[];
}[] = [
  {
    domain: 'Tổ chức & Bảo mật',
    items: [
      { cap: 'workspace:admin', label: 'Quản trị không gian' },
      { cap: 'membership:manage', label: 'Quản lý thành viên & mời' },
      { cap: 'org:manage', label: 'Cơ cấu tổ chức & ủy quyền' },
      { cap: 'kill_switch:manage', label: 'Nút dừng khẩn cấp' },
      { cap: 'data:export_delete', label: 'Xuất & xóa dữ liệu' },
    ],
  },
  {
    domain: 'Khách hàng & Kinh doanh',
    items: [
      { cap: 'crm:lead_read_workspace', label: 'Xem Lead toàn công ty' },
      { cap: 'crm:lead_write', label: 'Tạo & cập nhật Lead' },
      { cap: 'crm:lead_reclaim', label: 'Thu hồi Lead quá hạn' },
      { cap: 'sales:quote_order_write', label: 'Tạo báo giá & đơn hàng' },
      { cap: 'sales:discount_approve', label: 'Duyệt vượt trần chiết khấu' },
    ],
  },
  {
    domain: 'Doanh thu & Kế toán',
    items: [
      { cap: 'revenue:read', label: 'Xem sổ doanh thu' },
      { cap: 'revenue:payment_record', label: 'Ghi nhận thanh toán' },
      { cap: 'revenue:payment_corroborate', label: 'Đối soát sao kê thực thu' },
      { cap: 'pricing:policy_write', label: 'Cấu hình bảng giá' },
    ],
  },
  {
    domain: 'Marketing, CSKH & AI',
    items: [
      { cap: 'ads:read', label: 'Xem hiệu suất quảng cáo' },
      { cap: 'ads:optimization_manage', label: 'Tối ưu chiến dịch Ads' },
      { cap: 'inbox:manage_sla', label: 'Điều phối hội thoại & SLA' },
      { cap: 'service:case_write', label: 'Xử lý phiếu CSKH' },
      { cap: 'service:consent_manage', label: 'Quản lý đồng ý nhận tin' },
      { cap: 'ai:copilot_use', label: 'Dùng Trợ lý AI (nháp)' },
      { cap: 'ai:proposal_review', label: 'Duyệt đề xuất AI' },
      { cap: 'automation:activate', label: 'Kích hoạt tự động hóa' },
    ],
  },
];

const APPROVAL_LABELS: Record<string, string> = {
  discount_exception: 'Ngoại lệ chiết khấu vượt trần',
  identity_merge_split: 'Gộp / tách danh tính khách hàng',
  outcome_correction: 'Hiệu chỉnh kết quả chốt đơn',
  lead_reclaim_transfer: 'Thu hồi & chuyển giao Lead',
  workflow_step: 'Bước duyệt tự động hóa',
  agent_proposal: 'Đề xuất hành động từ AI',
};

interface Props {
  readonly employees: readonly GovernanceEmployeeOption[];
  readonly onChanged?: () => void;
}

/**
 * Interactive Enterprise Permission Matrix, Impact Preview, Delegation & Approval Policy Panel (Wave I / Sec 4).
 */
export function PermissionMatrixCard({ employees, onChanged }: Props) {
  const { session } = useSession();
  const canAdmin = NorthStartPermissionProvider.canAdmin(session);
  const canManage = NorthStartPermissionProvider.canManage(session);
  const activeEmployees = useMemo(() => employees.filter((e) => e.employment_status !== 'offboarded'), [employees]);

  const [selectedUserId, setSelectedUserId] = useState<string>('');
  const [evaluation, setEvaluation] = useState<EffectiveEval | null>(null);
  const [catalog, setCatalog] = useState<readonly BundleSpec[]>([]);
  const [policies, setPolicies] = useState<readonly ApprovalPolicyRow[]>([]);
  const [selectedBundle, setSelectedBundle] = useState<string>('sales_rep');
  const [delegateUserId, setDelegateUserId] = useState<string>('');
  const [delegateBundle, setDelegateBundle] = useState<string>('sales_manager');
  const [delegateHours, setDelegateHours] = useState<string>('48');
  const [delegateReason, setDelegateReason] = useState<string>('');
  const [discountCapPct, setDiscountCapPct] = useState<string>('10');
  const [policySlaMin, setPolicySlaMin] = useState<string>('240');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function loadEffective(userId?: string) {
    setError('');
    try {
      const qs = userId ? `?userId=${encodeURIComponent(userId)}` : '';
      const [permRes, polRes] = await Promise.all([
        northStart.request<{ evaluation: EffectiveEval; catalog: readonly BundleSpec[] }>(
          `/v1/enterprise/permissions/effective${qs}`,
          { redirectOnForbidden: false },
        ),
        northStart.request<{ items: readonly ApprovalPolicyRow[] }>(
          '/v1/enterprise/approval-policies',
          { redirectOnForbidden: false },
        ).catch(() => ({ items: [] })),
      ]);
      setEvaluation(permRes.evaluation);
      setCatalog(permRes.catalog ?? []);
      setPolicies(polRes.items ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Chưa thể tải ma trận phân quyền.');
    }
  }

  useEffect(() => {
    void loadEffective(selectedUserId || undefined);
  }, [selectedUserId]);

  const previewSpec = useMemo(() => catalog.find((b) => b.key === selectedBundle) ?? null, [catalog, selectedBundle]);
  const effectiveSet = useMemo(() => new Set(evaluation?.effectiveCapabilities ?? []), [evaluation]);
  const deniedSet = useMemo(() => new Set(evaluation?.deniedCapabilities ?? []), [evaluation]);

  const previewDelta = useMemo(() => {
    if (!previewSpec || !evaluation) return null;
    const newlyAdded = previewSpec.allowed.filter((c) => !effectiveSet.has(c));
    const newlyDenied = previewSpec.denied.filter((c) => effectiveSet.has(c));
    return { newlyAdded: newlyAdded.length, newlyDenied: newlyDenied.length };
  }, [previewSpec, evaluation, effectiveSet]);

  async function handleAssignBundle(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedUserId || !selectedBundle || submitting) return;
    setSubmitting(true);
    setError('');
    setNotice('');
    try {
      await northStart.request('/v1/enterprise/permissions/bundles', {
        method: 'POST',
        body: JSON.stringify({ userId: selectedUserId, bundleKey: selectedBundle }),
        redirectOnForbidden: false,
      });
      setNotice('Đã cập nhật gói quyền chức năng cho nhân sự.');
      await loadEffective(selectedUserId);
      onChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể gán gói quyền.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCreateDelegation(e: React.FormEvent) {
    e.preventDefault();
    if (!delegateUserId || !delegateReason.trim() || submitting) return;
    setSubmitting(true);
    setError('');
    setNotice('');
    try {
      const hours = Math.max(1, Math.min(720, Number(delegateHours) || 48));
      const startsAt = new Date().toISOString();
      const endsAt = new Date(Date.now() + hours * 3600_000).toISOString();
      await northStart.request('/v1/enterprise/delegations', {
        method: 'POST',
        body: JSON.stringify({
          delegateUserId,
          bundleKeys: [delegateBundle],
          startsAt,
          endsAt,
          reason: delegateReason.trim(),
        }),
        redirectOnForbidden: false,
      });
      setDelegateReason('');
      setNotice(`Đã thiết lập ủy quyền tạm thời có thời hạn ${hours} giờ.`);
      await loadEffective(selectedUserId || undefined);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể tạo ủy quyền tạm thời.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSaveDiscountPolicy(e: React.FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setError('');
    setNotice('');
    try {
      await northStart.request('/v1/enterprise/approval-policies', {
        method: 'PUT',
        body: JSON.stringify({
          approvalKind: 'discount_exception',
          currency: 'VND',
          maxDiscountPct: Number(discountCapPct) || 10,
          requiredBundleKeys: ['sales_manager'],
          slaMinutes: Number(policySlaMin) || 240,
        }),
        redirectOnForbidden: false,
      });
      setNotice('Đã lưu chính sách phê duyệt chiết khấu vượt trần.');
      await loadEffective(selectedUserId || undefined);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể lưu chính sách phê duyệt.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-5" data-testid="permission-matrix-panel">
      <ErrorNotice message={error} />
      {notice && (
        <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-950">
          {notice}
        </p>
      )}

      <div className="flex flex-wrap items-end justify-between gap-3 border-b border-border pb-4">
        <div className="space-y-1">
          <label htmlFor="matrix-user-select" className="text-xs font-medium text-muted-foreground">
            Kiểm tra quyền hiệu lực theo nhân sự
          </label>
          <select
            id="matrix-user-select"
            value={selectedUserId}
            onChange={(e) => setSelectedUserId(e.target.value)}
            className="block h-9 min-w-[260px] rounded-md border border-input bg-background px-2.5 text-sm"
            data-testid="matrix-employee-select"
          >
            <option value="">Tài khoản hiện tại của bạn</option>
            {activeEmployees.map((emp) => (
              <option key={emp.user_id} value={emp.user_id}>
                {emp.display_name}{emp.work_email ? ` (${emp.work_email})` : ''}
              </option>
            ))}
          </select>
        </div>

        {evaluation && (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <StatusChip tone="info" label={`Trần vai trò: ${evaluation.baseRole}`} />
            <StatusChip tone="success" label={`${evaluation.effectiveCapabilities.length} năng lực hiệu lực`} />
            {evaluation.ceilingRestricted && <StatusChip tone="warning" label="Giới hạn theo trần vai trò" />}
          </div>
        )}
      </div>

      {evaluation && (
        <p className="rounded-lg border border-border bg-muted/20 px-3.5 py-2.5 text-xs leading-5 text-muted-foreground">
          {evaluation.explanationVi}
        </p>
      )}

      <div className="grid gap-4 md:grid-cols-2" data-testid="capability-matrix-grid">
        {CAPABILITY_DOMAINS.map((group) => (
          <div key={group.domain} className="rounded-lg border border-border">
            <div className="border-b border-border bg-muted/30 px-3.5 py-2 text-xs font-semibold text-foreground">
              {group.domain}
            </div>
            <ul className="divide-y divide-border text-xs">
              {group.items.map((item) => {
                const allowed = effectiveSet.has(item.cap);
                const denied = deniedSet.has(item.cap);
                return (
                  <li key={item.cap} className="flex items-center justify-between gap-2 px-3.5 py-2">
                    <span className="text-foreground">{item.label}</span>
                    {allowed ? (
                      <span className="inline-flex items-center gap-1 font-medium text-emerald-700">
                        <Check className="size-3.5" aria-hidden="true" /> Được phép
                      </span>
                    ) : denied ? (
                      <span className="inline-flex items-center gap-1 font-medium text-rose-700">
                        <ShieldAlert className="size-3.5" aria-hidden="true" /> Từ chối tường minh
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-muted-foreground">
                        <X className="size-3.5" aria-hidden="true" /> Không cấp
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>

      {canAdmin && activeEmployees.length > 0 && (
        <form onSubmit={(e) => void handleAssignBundle(e)} className="space-y-3 rounded-lg border border-border bg-muted/10 p-4" data-testid="matrix-assign-bundle-form">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
              <UserCheck className="size-4 text-[#2457D6]" aria-hidden="true" />
              Gán gói quyền chức năng &amp; Xem trước tác động
            </div>
            {previewDelta && selectedUserId && (
              <span className="text-xs text-muted-foreground">
                Dự kiến: +{previewDelta.newlyAdded} quyền mới · −{previewDelta.newlyDenied} quyền bị thu hẹp
              </span>
            )}
          </div>
          <div className="grid gap-2 sm:grid-cols-3">
            <select
              aria-label="Gói quyền chức năng"
              value={selectedBundle}
              onChange={(e) => setSelectedBundle(e.target.value)}
              className="h-9 rounded-md border border-input bg-background px-2.5 text-xs sm:col-span-2"
              data-testid="matrix-bundle-select"
            >
              {catalog.map((b) => (
                <option key={b.key} value={b.key}>
                  {b.labelVi} (trần: {b.baseRoleCeiling})
                </option>
              ))}
            </select>
            <Button type="submit" size="sm" disabled={submitting || !selectedUserId} className="h-9" data-testid="matrix-assign-submit-btn">
              Áp dụng gói quyền
            </Button>
          </div>
        </form>
      )}

      {canManage && activeEmployees.length > 0 && (
        <div className="grid gap-4 lg:grid-cols-2">
          <form onSubmit={(e) => void handleCreateDelegation(e)} className="space-y-2.5 rounded-lg border border-border p-4" data-testid="delegation-form">
            <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
              <Clock className="size-4 text-[#2457D6]" aria-hidden="true" />
              Ủy quyền tạm thời có thời hạn
            </div>
            <div className="grid gap-2 sm:grid-cols-3">
              <select
                aria-label="Người được ủy quyền"
                value={delegateUserId}
                onChange={(e) => setDelegateUserId(e.target.value)}
                className="h-9 rounded-md border border-input bg-background px-2 text-xs"
              >
                <option value="">-- Chọn nhân sự --</option>
                {activeEmployees.map((emp) => (
                  <option key={emp.user_id} value={emp.user_id}>{emp.display_name}</option>
                ))}
              </select>
              <select
                aria-label="Gói quyền ủy quyền"
                value={delegateBundle}
                onChange={(e) => setDelegateBundle(e.target.value)}
                className="h-9 rounded-md border border-input bg-background px-2 text-xs"
              >
                {catalog.map((b) => (
                  <option key={b.key} value={b.key}>{b.labelVi}</option>
                ))}
              </select>
              <Input
                type="number"
                min={1}
                max={720}
                value={delegateHours}
                onChange={(e) => setDelegateHours(e.target.value)}
                placeholder="Số giờ"
                className="h-9 text-xs"
              />
            </div>
            <div className="flex gap-2">
              <Input
                placeholder="Lý do ủy quyền (VD: Quản lý đi công tác 2 ngày)"
                value={delegateReason}
                onChange={(e) => setDelegateReason(e.target.value)}
                className="h-9 text-xs"
              />
              <Button type="submit" size="sm" disabled={submitting || !delegateUserId || delegateReason.trim().length < 3} className="h-9 shrink-0">
                Ủy quyền
              </Button>
            </div>
          </form>

          <div className="space-y-2.5 rounded-lg border border-border p-4" data-testid="approval-policies-card">
            <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
              <ShieldCheck className="size-4 text-[#2457D6]" aria-hidden="true" />
              Chính sách phê duyệt &amp; Phân tách trách nhiệm (SoD)
            </div>
            {policies.length === 0 ? (
              <p className="text-xs text-muted-foreground">Chưa cấu hình hạn mức phê duyệt tùy chỉnh.</p>
            ) : (
              <ul className="divide-y divide-border rounded-md border border-border text-xs">
                {policies.map((p) => (
                  <li key={`${p.approval_kind}-${p.currency}`} className="flex items-center justify-between gap-2 px-3 py-2">
                    <span>{APPROVAL_LABELS[p.approval_kind] ?? p.approval_kind}</span>
                    <span className="tabular-nums text-muted-foreground">
                      {p.max_discount_pct !== null ? `Tối đa ${p.max_discount_pct}% · ` : ''}SLA {p.sla_minutes} phút · SoD bật
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {canAdmin && (
              <form onSubmit={(e) => void handleSaveDiscountPolicy(e)} className="grid grid-cols-3 gap-2 pt-1">
                <Input type="number" min={0} max={50} value={discountCapPct} onChange={(e) => setDiscountCapPct(e.target.value)} placeholder="Trần %" className="h-8 text-xs" />
                <Input type="number" min={15} max={43200} value={policySlaMin} onChange={(e) => setPolicySlaMin(e.target.value)} placeholder="SLA phút" className="h-8 text-xs" />
                <Button type="submit" size="sm" variant="outline" disabled={submitting} className="h-8 text-xs">
                  Lưu trần duyệt
                </Button>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
