import { useEffect, useState } from 'react';
import { Building2, CheckCircle2, Circle, Plus, ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ErrorNotice } from '@/app/shared';
import { StatusChip } from '@/design-system/components';
import { northStart, NorthStartPermissionProvider, useSession } from '@/providers/north-start';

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

interface EffectivePermResponse {
  readonly evaluation: {
    readonly baseRole: string;
    readonly activeBundles: readonly string[];
    readonly effectiveCapabilities: readonly string[];
    readonly explanationVi: string;
  };
}

const UNIT_KIND_LABELS: Record<string, string> = {
  branch: 'Chi nhánh',
  department: 'Phòng ban',
  team: 'Đội nhóm',
};

/**
 * Enterprise Organization, Effective Permissions & Onboarding Readiness Panel (P02/P03/P04).
 * Follows Impeccable v4.13.16 Operate mode: flat bordered surfaces, zero nested cards, plain Vietnamese.
 */
export function EnterpriseGovernancePanel() {
  const { session } = useSession();
  const canManage = NorthStartPermissionProvider.canManage(session);

  const [onboarding, setOnboarding] = useState<OnboardingChecklistResponse | null>(null);
  const [units, setUnits] = useState<readonly OrgUnitItem[]>([]);
  const [perms, setPerms] = useState<EffectivePermResponse['evaluation'] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const [unitKind, setUnitKind] = useState<'branch' | 'department' | 'team'>('department');
  const [unitCode, setUnitCode] = useState('');
  const [unitName, setUnitName] = useState('');

  async function loadAll() {
    setLoading(true);
    setError('');
    try {
      const [ob, ou, ep] = await Promise.all([
        northStart.request<OnboardingChecklistResponse>('/v1/enterprise/onboarding', { redirectOnForbidden: false }),
        northStart.request<{ readonly items: readonly OrgUnitItem[] }>('/v1/enterprise/org-units', { redirectOnForbidden: false }),
        northStart.request<EffectivePermResponse>('/v1/enterprise/permissions/effective', { redirectOnForbidden: false }),
      ]);
      setOnboarding(ob);
      setUnits(ou.items ?? []);
      setPerms(ep.evaluation);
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
    try {
      await northStart.request('/v1/enterprise/org-units', {
        method: 'POST',
        body: JSON.stringify({ unitKind, code: unitCode.trim(), name: unitName.trim() }),
        redirectOnForbidden: false,
      });
      setUnitCode('');
      setUnitName('');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể tạo đơn vị tổ chức mới.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section className="space-y-5 rounded-xl border border-border bg-card p-5" data-testid="enterprise-governance-panel">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
        <div className="flex items-center gap-2">
          <Building2 className="size-4 text-[#2457D6]" aria-hidden="true" />
          <h2 className="text-base font-semibold text-foreground">Tổ chức doanh nghiệp &amp; Quyền hiệu lực</h2>
        </div>
        {onboarding && (
          <StatusChip
            tone={onboarding.completedSteps === onboarding.totalSteps ? 'success' : 'info'}
            label={`Hoàn tất khởi tạo: ${onboarding.completedSteps}/${onboarding.totalSteps} bước`}
          />
        )}
      </div>

      <ErrorNotice message={error} />

      {loading ? (
        <p className="text-sm text-muted-foreground">Đang tải cơ cấu tổ chức và quyền hiệu lực…</p>
      ) : (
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
              <form onSubmit={(e) => void handleCreateUnit(e)} className="grid gap-2 pt-1 sm:grid-cols-4">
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
                <Input
                  placeholder="Mã (VD: PKD-01)"
                  value={unitCode}
                  onChange={(e) => setUnitCode(e.target.value)}
                  className="h-9 text-sm"
                />
                <Input
                  placeholder="Tên đơn vị"
                  value={unitName}
                  onChange={(e) => setUnitName(e.target.value)}
                  className="h-9 text-sm"
                />
                <Button type="submit" size="sm" disabled={submitting || !unitCode.trim() || !unitName.trim()} className="h-9">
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
      )}
    </section>
  );
}
