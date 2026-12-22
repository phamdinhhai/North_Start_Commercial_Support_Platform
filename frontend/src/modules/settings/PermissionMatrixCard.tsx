import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Check, Clock, ShieldAlert, ShieldCheck, Trash2, UserCheck, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ErrorNotice } from '@/app/shared';
import { StatusChip } from '@/design-system/components';
import { northStart, NorthStartPermissionProvider, useSession } from '@/providers/north-start';
import { APPROVAL_LABELS, CAPABILITY_DOMAINS } from './permission-matrix-catalog';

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

interface BundleAssignmentRow {
  readonly id: string;
  readonly bundle_key: string;
  readonly reason?: string;
}

interface CapabilityOverrideRow {
  readonly id: string;
  readonly capability: string;
  readonly effect: 'grant' | 'deny';
  readonly reason?: string;
}

interface DelegationRow {
  readonly id: string;
  readonly delegator_name: string;
  readonly delegate_name: string;
  readonly bundle_keys: readonly string[];
  readonly ends_at: string;
  readonly status: string;
  readonly reason: string;
}

interface EffectiveEval {
  readonly baseRole: string;
  readonly activeBundles: readonly string[];
  readonly delegatedBundles?: readonly string[];
  readonly capabilityGrants?: readonly string[];
  readonly capabilityDenies?: readonly string[];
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

interface Props {
  readonly employees: readonly GovernanceEmployeeOption[];
  readonly onChanged?: () => void;
}

/**
 * Interactive Enterprise Permission Matrix, Per-User Capability Overrides,
 * Active Bundle & Delegation Revocation, and Approval Policies (Wave J Sec 3).
 */
export function PermissionMatrixCard({ employees, onChanged }: Props) {
  const { session } = useSession();
  const canAdmin = NorthStartPermissionProvider.canAdmin(session);
  const canManage = NorthStartPermissionProvider.canManage(session);
  const activeEmployees = useMemo(() => employees.filter((e) => e.employment_status !== 'offboarded'), [employees]);

  const [selectedUserId, setSelectedUserId] = useState<string>('');
  const [evaluation, setEvaluation] = useState<EffectiveEval | null>(null);
  const [roleCeilingCapabilities, setRoleCeilingCapabilities] = useState<readonly string[] | null>(null);
  const [bundleAssignments, setBundleAssignments] = useState<readonly BundleAssignmentRow[]>([]);
  const [activeOverrides, setActiveOverrides] = useState<readonly CapabilityOverrideRow[]>([]);
  const [delegations, setDelegations] = useState<readonly DelegationRow[]>([]);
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
      const [permRes, polRes, delRes] = await Promise.all([
        northStart.request<{
          evaluation: EffectiveEval;
          roleCeilingCapabilities?: readonly string[];
          activeBundleAssignments?: readonly BundleAssignmentRow[];
          activeOverrides?: readonly CapabilityOverrideRow[];
          catalog: readonly BundleSpec[];
        }>(`/v1/enterprise/permissions/effective${qs}`, { redirectOnForbidden: false }),
        northStart.request<{ items: readonly ApprovalPolicyRow[] }>('/v1/enterprise/approval-policies', { redirectOnForbidden: false }).catch(() => ({ items: [] })),
        canManage
          ? northStart.request<{ items: readonly DelegationRow[] }>('/v1/enterprise/delegations', { redirectOnForbidden: false }).catch(() => ({ items: [] }))
          : Promise.resolve({ items: [] }),
      ]);
      setEvaluation(permRes.evaluation);
      setRoleCeilingCapabilities(permRes.roleCeilingCapabilities ?? null);
      setBundleAssignments(permRes.activeBundleAssignments ?? []);
      setActiveOverrides(permRes.activeOverrides ?? []);
      setCatalog(permRes.catalog ?? []);
      setPolicies(polRes.items ?? []);
      setDelegations((delRes.items ?? []).filter((d) => d.status === 'active'));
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
  const ceilingSet = useMemo(() => (roleCeilingCapabilities ? new Set(roleCeilingCapabilities) : null), [roleCeilingCapabilities]);
  const overrideMap = useMemo(() => new Map(activeOverrides.map((o) => [o.capability, o])), [activeOverrides]);

  const previewDelta = useMemo(() => {
    if (!previewSpec || !evaluation) return null;
    const newlyAdded = previewSpec.allowed.filter((c) => !effectiveSet.has(c));
    const newlyDenied = previewSpec.denied.filter((c) => effectiveSet.has(c));
    return { newlyAdded: newlyAdded.length, newlyDenied: newlyDenied.length };
  }, [previewSpec, evaluation, effectiveSet]);

  async function handleAssignBundle(e: FormEvent) {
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

  async function handleRevokeBundle(assignmentId: string) {
    if (submitting) return;
    setSubmitting(true);
    setError('');
    setNotice('');
    try {
      await northStart.request(`/v1/enterprise/permissions/bundles/${encodeURIComponent(assignmentId)}/revoke`, {
        method: 'POST',
        redirectOnForbidden: false,
      });
      setNotice('Đã thu hồi gói quyền chức năng.');
      await loadEffective(selectedUserId || undefined);
      onChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể thu hồi gói quyền.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSetOverride(capability: string, effect: 'grant' | 'deny') {
    if (!selectedUserId || submitting) return;
    setSubmitting(true);
    setError('');
    setNotice('');
    try {
      await northStart.request('/v1/enterprise/permissions/overrides', {
        method: 'POST',
        body: JSON.stringify({ userId: selectedUserId, capability, effect, reason: `Điều chỉnh trực tiếp tại Ma trận quyền (${effect})` }),
        redirectOnForbidden: false,
      });
      setNotice(effect === 'grant' ? `Đã cấp bổ sung quyền ${capability} trong trần vai trò.` : `Đã từ chối tường minh quyền ${capability}.`);
      await loadEffective(selectedUserId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể điều chỉnh quyền cá nhân.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleRevokeOverride(overrideId: string) {
    if (submitting) return;
    setSubmitting(true);
    setError('');
    setNotice('');
    try {
      await northStart.request(`/v1/enterprise/permissions/overrides/${encodeURIComponent(overrideId)}/revoke`, {
        method: 'POST',
        redirectOnForbidden: false,
      });
      setNotice('Đã gỡ bỏ tùy chỉnh quyền cá nhân.');
      await loadEffective(selectedUserId || undefined);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể gỡ bỏ tùy chỉnh quyền.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCreateDelegation(e: FormEvent) {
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
        body: JSON.stringify({ delegateUserId, bundleKeys: [delegateBundle], startsAt, endsAt, reason: delegateReason.trim() }),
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

  async function handleRevokeDelegation(delegationId: string) {
    if (submitting) return;
    setSubmitting(true);
    setError('');
    setNotice('');
    try {
      await northStart.request(`/v1/enterprise/delegations/${encodeURIComponent(delegationId)}/revoke`, {
        method: 'POST',
        redirectOnForbidden: false,
      });
      setNotice('Đã thu hồi ủy quyền tạm thời.');
      await loadEffective(selectedUserId || undefined);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể thu hồi ủy quyền.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSaveDiscountPolicy(e: FormEvent) {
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
            Kiểm tra &amp; tùy chỉnh quyền theo nhân sự
          </label>
          <select id="matrix-user-select" value={selectedUserId} onChange={(e) => setSelectedUserId(e.target.value)} className="block h-9 min-w-[260px] rounded-md border border-input bg-background px-2.5 text-sm" data-testid="matrix-employee-select">
            <option value="">Tài khoản hiện tại của bạn</option>
            {activeEmployees.map((emp) => (
              <option key={emp.user_id} value={emp.user_id}>{emp.display_name}{emp.work_email ? ` (${emp.work_email})` : ''}</option>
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
        <div className="space-y-2 rounded-lg border border-border bg-muted/20 px-3.5 py-2.5 text-xs">
          <p className="leading-5 text-muted-foreground">{evaluation.explanationVi}</p>
          {bundleAssignments.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 pt-1">
              <span className="font-medium text-foreground">Gói quyền đang áp dụng:</span>
              {bundleAssignments.map((ba) => (
                <span key={ba.id} className="inline-flex items-center gap-1 rounded-full border border-border bg-background px-2 py-0.5 text-[11px]">
                  {ba.bundle_key}
                  {canAdmin && (
                    <button type="button" onClick={() => void handleRevokeBundle(ba.id)} disabled={submitting} className="text-rose-600 hover:text-rose-800" aria-label={`Thu hồi gói ${ba.bundle_key}`}>
                      <Trash2 className="size-3" />
                    </button>
                  )}
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="grid gap-4 md:grid-cols-2" data-testid="capability-matrix-grid">
        {CAPABILITY_DOMAINS.map((group) => (
          <div key={group.domain} className="rounded-lg border border-border">
            <div className="border-b border-border bg-muted/30 px-3.5 py-2 text-xs font-semibold text-foreground">{group.domain}</div>
            <ul className="divide-y divide-border text-xs">
              {group.items.map((item) => {
                const allowed = effectiveSet.has(item.cap);
                const denied = deniedSet.has(item.cap);
                const withinCeiling = ceilingSet ? ceilingSet.has(item.cap) : true;
                const ov = overrideMap.get(item.cap);
                return (
                  <li key={item.cap} className="flex items-center justify-between gap-2 px-3.5 py-2">
                    <span className="text-foreground">{item.label}</span>
                    <div className="flex items-center gap-1.5">
                      {allowed ? (
                        <span className="inline-flex items-center gap-1 font-medium text-emerald-700"><Check className="size-3.5" aria-hidden="true" /> Được phép</span>
                      ) : denied ? (
                        <span className="inline-flex items-center gap-1 font-medium text-rose-700"><ShieldAlert className="size-3.5" aria-hidden="true" /> Từ chối</span>
                      ) : !withinCeiling ? (
                        <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground" title="Ngoài trần vai trò chuẩn ADR-006">Ngoài trần vai trò</span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-muted-foreground"><X className="size-3.5" aria-hidden="true" /> Không cấp</span>
                      )}
                      {canAdmin && selectedUserId && (
                        ov ? (
                          <button type="button" onClick={() => void handleRevokeOverride(ov.id)} disabled={submitting} className="rounded border border-border px-1.5 py-0.5 text-[10px] text-muted-foreground hover:bg-muted">Gỡ</button>
                        ) : withinCeiling ? (
                          <>
                            {!allowed && <button type="button" onClick={() => void handleSetOverride(item.cap, 'grant')} disabled={submitting} className="rounded border border-emerald-300 px-1.5 py-0.5 text-[10px] text-emerald-700 hover:bg-emerald-50">+Cấp</button>}
                            {allowed && <button type="button" onClick={() => void handleSetOverride(item.cap, 'deny')} disabled={submitting} className="rounded border border-rose-300 px-1.5 py-0.5 text-[10px] text-rose-700 hover:bg-rose-50">Chặn</button>}
                          </>
                        ) : null
                      )}
                    </div>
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
            <div className="flex items-center gap-2 text-sm font-semibold text-foreground"><UserCheck className="size-4 text-[#2457D6]" aria-hidden="true" />Gán gói quyền chức năng &amp; Xem trước tác động</div>
            {previewDelta && selectedUserId && <span className="text-xs text-muted-foreground">Dự kiến: +{previewDelta.newlyAdded} quyền mới · −{previewDelta.newlyDenied} quyền bị thu hẹp</span>}
          </div>
          <div className="grid gap-2 sm:grid-cols-3">
            <select aria-label="Gói quyền chức năng" value={selectedBundle} onChange={(e) => setSelectedBundle(e.target.value)} className="h-9 rounded-md border border-input bg-background px-2.5 text-xs sm:col-span-2" data-testid="matrix-bundle-select">
              {catalog.map((b) => (<option key={b.key} value={b.key}>{b.labelVi} (trần: {b.baseRoleCeiling})</option>))}
            </select>
            <Button type="submit" size="sm" disabled={submitting || !selectedUserId} className="h-9" data-testid="matrix-assign-submit-btn">Áp dụng gói quyền</Button>
          </div>
        </form>
      )}

      {canManage && activeEmployees.length > 0 && (
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="space-y-3 rounded-lg border border-border p-4">
            <form onSubmit={(e) => void handleCreateDelegation(e)} className="space-y-2.5" data-testid="delegation-form">
              <div className="flex items-center gap-2 text-sm font-semibold text-foreground"><Clock className="size-4 text-[#2457D6]" aria-hidden="true" />Ủy quyền tạm thời có thời hạn</div>
              <div className="grid gap-2 sm:grid-cols-3">
                <select aria-label="Người được ủy quyền" value={delegateUserId} onChange={(e) => setDelegateUserId(e.target.value)} className="h-9 rounded-md border border-input bg-background px-2 text-xs">
                  <option value="">-- Chọn nhân sự --</option>
                  {activeEmployees.map((emp) => (<option key={emp.user_id} value={emp.user_id}>{emp.display_name}</option>))}
                </select>
                <select aria-label="Gói quyền ủy quyền" value={delegateBundle} onChange={(e) => setDelegateBundle(e.target.value)} className="h-9 rounded-md border border-input bg-background px-2 text-xs">
                  {catalog.map((b) => (<option key={b.key} value={b.key}>{b.labelVi}</option>))}
                </select>
                <Input type="number" min={1} max={720} value={delegateHours} onChange={(e) => setDelegateHours(e.target.value)} placeholder="Số giờ" className="h-9 text-xs" />
              </div>
              <div className="flex gap-2">
                <Input placeholder="Lý do ủy quyền (VD: Quản lý đi công tác 2 ngày)" value={delegateReason} onChange={(e) => setDelegateReason(e.target.value)} className="h-9 text-xs" />
                <Button type="submit" size="sm" disabled={submitting || !delegateUserId || delegateReason.trim().length < 3} className="h-9 shrink-0">Ủy quyền</Button>
              </div>
            </form>
            {delegations.length > 0 && (
              <ul className="divide-y divide-border rounded-md border border-border text-xs">
                {delegations.map((d) => (
                  <li key={d.id} className="flex items-center justify-between gap-2 px-3 py-2">
                    <span className="truncate">{d.delegator_name} → <strong>{d.delegate_name}</strong> ({d.bundle_keys.join(', ')})</span>
                    <Button type="button" size="sm" variant="outline" className="h-6 px-2 text-[11px]" disabled={submitting} onClick={() => void handleRevokeDelegation(d.id)}>Thu hồi</Button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="space-y-2.5 rounded-lg border border-border p-4" data-testid="approval-policies-card">
            <div className="flex items-center gap-2 text-sm font-semibold text-foreground"><ShieldCheck className="size-4 text-[#2457D6]" aria-hidden="true" />Chính sách phê duyệt &amp; Phân tách trách nhiệm (SoD)</div>
            {policies.length === 0 ? (
              <p className="text-xs text-muted-foreground">Chưa cấu hình hạn mức phê duyệt tùy chỉnh.</p>
            ) : (
              <ul className="divide-y divide-border rounded-md border border-border text-xs">
                {policies.map((p) => (
                  <li key={`${p.approval_kind}-${p.currency}`} className="flex items-center justify-between gap-2 px-3 py-2">
                    <span>{APPROVAL_LABELS[p.approval_kind] ?? p.approval_kind}</span>
                    <span className="tabular-nums text-muted-foreground">{p.max_discount_pct !== null ? `Tối đa ${p.max_discount_pct}% · ` : ''}SLA {p.sla_minutes} phút · SoD bật</span>
                  </li>
                ))}
              </ul>
            )}
            {canAdmin && (
              <form onSubmit={(e) => void handleSaveDiscountPolicy(e)} className="grid grid-cols-3 gap-2 pt-1">
                <Input type="number" min={0} max={50} value={discountCapPct} onChange={(e) => setDiscountCapPct(e.target.value)} placeholder="Trần %" className="h-8 text-xs" />
                <Input type="number" min={15} max={43200} value={policySlaMin} onChange={(e) => setPolicySlaMin(e.target.value)} placeholder="SLA phút" className="h-8 text-xs" />
                <Button type="submit" size="sm" variant="outline" disabled={submitting} className="h-8 text-xs">Lưu trần duyệt</Button>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
