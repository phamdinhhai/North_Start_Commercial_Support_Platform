import { useEffect, useState, type FormEvent } from 'react';
import { RefreshCw, ShieldCheck, SlidersHorizontal } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ErrorNotice } from '@/app/shared';
import { northStart, NorthStartPermissionProvider, useSession } from '@/providers/north-start';

type FairnessStrategy = 'round_robin' | 'lowest_load' | 'manager_order' | 'weighted';
type CapacityScope = 'per_recipient' | 'per_policy' | 'workspace_global';
type OverlapResolution = 'explicit_priority' | 'fail_closed_conflict';
type EligibleRole = 'sales' | 'manager' | 'admin';

interface DistributionPolicyRecord {
  readonly policyId: string; readonly revision: number; readonly active: boolean; readonly priority: number;
  readonly overlapResolution: OverlapResolution; readonly capacityScope: CapacityScope;
  readonly fairnessStrategy: FairnessStrategy; readonly dailyCapacityLimit: number;
  readonly eligibleRoles: readonly EligibleRole[];
  readonly criteria?: { readonly productIds?: readonly string[]; readonly branchIds?: readonly string[]; readonly allowedDaysOfWeek?: readonly number[] };
  readonly candidates?: ReadonlyArray<{ readonly userId: string }>;
}

const STRATEGY_CHOICES: ReadonlyArray<readonly [Exclude<FairnessStrategy, 'weighted'>, string, string]> = [
  ['round_robin', 'Chia lần lượt (Round Robin)', 'Chia đều xoay vòng giữa các nhân sự đủ điều kiện.'],
  ['lowest_load', 'Ưu tiên ít việc nhất (Lowest Load)', 'Ưu tiên nhân sự đang có ít đề xuất chờ nhất.'],
  ['manager_order', 'Quản lý chỉ định (Manager Order)', 'Đề xuất theo thứ tự ưu tiên mà quản lý thiết lập.'],
];

const ELIGIBLE_ROLE_OPTIONS: ReadonlyArray<readonly [EligibleRole, string]> = [
  ['sales', 'Sales'], ['manager', 'Quản lý (Manager)'], ['admin', 'Quản trị (Admin)'],
];

const parseCsvList = (raw: string): string[] => raw.split(',').map(v => v.trim()).filter(Boolean);

/** 2-Tier Distribution Policy Admin UI (§12): Tier 1 basic defaults + Tier 2 advanced inside <details>. */
export function DistributionPolicyPanel() {
  const { session, generation } = useSession();
  const canManage = NorthStartPermissionProvider.canManage(session);

  const [policies, setPolicies] = useState<readonly DistributionPolicyRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [disabled, setDisabled] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [reloadTick, setReloadTick] = useState(0);

  // Tier 1 (Basic)
  const [fairnessStrategy, setFairnessStrategy] = useState<FairnessStrategy>('round_robin');
  const [dailyCapacityLimit, setDailyCapacityLimit] = useState('30');
  const [active, setActive] = useState(true);

  // Tier 2 (Advanced inside <details>)
  const [policyId, setPolicyId] = useState('pol-default');
  const [revision, setRevision] = useState('1');
  const [priority, setPriority] = useState('10');
  const [capacityScope, setCapacityScope] = useState<CapacityScope>('per_recipient');
  const [overlapResolution, setOverlapResolution] = useState<OverlapResolution>('explicit_priority');
  const [eligibleRoles, setEligibleRoles] = useState<EligibleRole[]>(['sales']);
  const [productIdsText, setProductIdsText] = useState('');
  const [branchIdsText, setBranchIdsText] = useState('');
  const [candidateIdsText, setCandidateIdsText] = useState('');

  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    if (!canManage) return;
    if (session.distributionEnabled === false) {
      setPolicies([]); setDisabled(true); setLoadError(''); setLoading(false);
      return;
    }
    const ticket = northStart.generation;
    const controller = new AbortController();
    setLoading(true); setDisabled(false); setLoadError('');

    northStart
      .request<{ items?: readonly DistributionPolicyRecord[] }>('/v1/distribution/policies', {
        signal: controller.signal, redirectOnForbidden: false,
      })
      .then(res => {
        if (ticket !== northStart.generation) return;
        const items = res.items ?? [];
        setPolicies(items);
        if (items[0]) hydrateForm(items[0], true);
      })
      .catch((cause: any) => {
        if (ticket !== northStart.generation || cause?.name === 'AbortError') return;
        if (cause?.status === 404) setDisabled(true);
        else setLoadError(cause?.message || 'Không thể tải chính sách phân bổ.');
      })
      .finally(() => { if (ticket === northStart.generation) setLoading(false); });
    return () => controller.abort();
  }, [canManage, reloadTick, generation, session.distributionEnabled]);

  function hydrateForm(policy: DistributionPolicyRecord, bumpRevision: boolean) {
    setPolicyId(policy.policyId);
    setRevision(String(bumpRevision ? policy.revision + 1 : policy.revision));
    setActive(Boolean(policy.active));
    setPriority(String(policy.priority));
    setOverlapResolution(policy.overlapResolution);
    setCapacityScope(policy.capacityScope);
    setFairnessStrategy(policy.fairnessStrategy);
    setDailyCapacityLimit(String(policy.dailyCapacityLimit));
    const nextRoles: EligibleRole[] = policy.eligibleRoles.length ? [...policy.eligibleRoles] : ['sales'];
    setEligibleRoles(nextRoles);
    setProductIdsText((policy.criteria?.productIds ?? []).join(', '));
    setBranchIdsText((policy.criteria?.branchIds ?? []).join(', '));
    setCandidateIdsText((policy.candidates ?? []).map(c => c.userId).join(', '));
  }

  function toggleRole(role: EligibleRole) {
    setEligibleRoles(prev => (prev.includes(role) ? (prev.length > 1 ? prev.filter(r => r !== role) : prev) : [...prev, role]));
  }

  async function savePolicy(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || !canManage) return;
    const limitNum = Math.round(Number(dailyCapacityLimit));
    const revNum = Math.round(Number(revision));
    const prioNum = Math.round(Number(priority));
    if (!policyId.trim() || !Number.isSafeInteger(limitNum) || limitNum < 1) {
      setSaveError('Hạn mức đề xuất/ngày phải là số nguyên dương (>= 1) và Mã chính sách không được trống.');
      return;
    }
    if (!Number.isSafeInteger(revNum) || revNum < 1 || !Number.isSafeInteger(prioNum) || eligibleRoles.length === 0) {
      setSaveError('Phiên bản (>= 1), độ ưu tiên và ít nhất một vai trò đủ điều kiện là bắt buộc.');
      return;
    }

    const productIds = parseCsvList(productIdsText);
    const branchIds = parseCsvList(branchIdsText);
    const candidates = parseCsvList(candidateIdsText).map(userId => ({ userId }));
    const criteria: Record<string, readonly string[]> = {};
    if (productIds.length > 0) criteria.productIds = productIds;
    if (branchIds.length > 0) criteria.branchIds = branchIds;

    const ticket = northStart.generation;
    setSaving(true); setSaveError(''); setNotice('');
    try {
      await northStart.request('/v1/distribution/policies', {
        method: 'POST',
        body: JSON.stringify({
          policyId: policyId.trim(), revision: revNum, active, priority: prioNum,
          overlapResolution, capacityScope, fairnessStrategy, dailyCapacityLimit: limitNum,
          eligibleRoles, criteria, candidates,
        }),
        redirectOnForbidden: false,
      });
      if (ticket !== northStart.generation) return;
      /* Governance invariant: DIST-POL-04 — policies issue proposals only, never auto-assigning owners. */
      setNotice(`Đã lưu chính sách "${policyId.trim()}" phiên bản v${revNum} (chỉ tạo đề xuất chờ Sales xác nhận).`);
      setReloadTick(v => v + 1);
    } catch (cause: any) {
      if (ticket !== northStart.generation) return;
      setSaveError(cause?.message || 'Không thể lưu chính sách phân bổ.');
    } finally { if (ticket === northStart.generation) setSaving(false); }
  }

  if (!canManage) return null;

  return (
    <Card data-testid="distribution-policy-panel">
      <CardHeader className="flex-row flex-wrap items-center justify-between gap-3">
        <div>
          <CardTitle className="flex items-center gap-2 text-base">
            <ShieldCheck className="size-4 text-primary" aria-hidden="true" />
            Chính sách phân bổ đề xuất (2 cấp cấu hình)
          </CardTitle>
          <p className="mt-1 text-xs text-muted-foreground">
            Nguyên tắc: <strong>Đề xuất ≠ Sales đã nhận trách nhiệm</strong> — chính sách chỉ tạo đề xuất chờ xác nhận, không tự đổi người phụ trách Lead.
          </p>
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={loading}
          title={loading ? 'Đang tải danh sách chính sách phân bổ…' : 'Tải lại danh sách chính sách phân bổ'}
          onClick={() => setReloadTick(v => v + 1)}
        >
          <RefreshCw className={`mr-1.5 size-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          Tải chính sách
        </Button>
      </CardHeader>

      <CardContent className="space-y-4">
        <ErrorNotice message={saveError || loadError} />
        {notice && <p role="status" className="rounded-lg border border-teal-200 bg-teal-50 p-3 text-xs text-teal-900">{notice}</p>}
        <div aria-live="polite" aria-atomic="true">
          {loading && <p className="text-xs text-muted-foreground">Đang tải danh sách chính sách phân bổ…</p>}
        </div>

        {disabled ? (
          <p className="rounded-lg border border-dashed p-3 text-xs text-muted-foreground" data-testid="distribution-policy-disabled">
            Tính năng chính sách điều phối đang tắt trên máy chủ (404 DISTRIBUTION_DISABLED).
          </p>
        ) : (
          <>
            {policies.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="font-medium text-muted-foreground">Chính sách hiện hành:</span>
                {policies.map(pol => (
                  <Button
                    key={`${pol.policyId}-${pol.revision}`} type="button" size="sm"
                    variant={policyId === pol.policyId ? 'secondary' : 'outline'} className="h-7 text-xs"
                    onClick={() => hydrateForm(pol, true)}
                  >
                    {pol.policyId} · v{pol.revision} ({pol.fairnessStrategy})
                    <Badge variant="outline" className="ml-1.5 text-[10px]">{pol.active ? 'Đang bật' : 'Đang tắt'}</Badge>
                  </Button>
                ))}
              </div>
            )}

            <form className="space-y-4 text-xs" onSubmit={event => void savePolicy(event)}>
              <fieldset className="space-y-2 rounded-lg border p-3.5" data-testid="distribution-policy-tier1">
                <legend className="px-1 text-xs font-semibold">Cấp 1 · Thiết lập cơ bản</legend>
                <div className="grid gap-2 sm:grid-cols-3">
                  {STRATEGY_CHOICES.map(([val, title, desc]) => (
                    <label
                      key={val}
                      className={`flex cursor-pointer flex-col gap-1 rounded-md border p-2.5 ${fairnessStrategy === val ? 'border-primary bg-teal-50/50' : 'bg-background'}`}
                    >
                      <span className="flex items-center gap-2 font-medium">
                        <input
                          type="radio" name="fairnessStrategy" value={val}
                          checked={fairnessStrategy === val} onChange={() => setFairnessStrategy(val)}
                          data-testid={`dist-strategy-${val}`}
                        />
                        {title}
                      </span>
                      <span className="text-[11px] text-muted-foreground">{desc}</span>
                    </label>
                  ))}
                </div>

                <div className="grid gap-3 pt-2 sm:grid-cols-2 sm:items-end">
                  <div className="space-y-1">
                    <Label htmlFor="dist-daily-limit" className="text-xs">Hạn mức đề xuất / ngày</Label>
                    <Input
                      id="dist-daily-limit" type="number" min={1} value={dailyCapacityLimit}
                      onChange={e => setDailyCapacityLimit(e.target.value)} className="h-8 text-xs"
                      data-testid="dist-daily-capacity-limit"
                    />
                    <p className="text-[11px] text-muted-foreground">
                      Mặc định tham khảo: <strong>30</strong> đề xuất/ngày — có thể thay đổi linh hoạt theo doanh nghiệp.
                    </p>
                  </div>
                  <label className="flex items-center gap-2 pb-4 text-xs font-medium">
                    <input type="checkbox" checked={active} onChange={e => setActive(e.target.checked)} data-testid="dist-policy-active" />
                    Kích hoạt chính sách phân bổ này
                  </label>
                </div>
              </fieldset>

              <details className="rounded-lg border bg-muted/20 p-3.5" data-testid="distribution-policy-advanced">
                <summary className="flex cursor-pointer items-center gap-1.5 font-semibold text-muted-foreground">
                  <SlidersHorizontal className="size-3.5" aria-hidden="true" />
                  Cấp 2 · Cấu hình nâng cao (phạm vi công suất, xung đột, ưu tiên, vai trò, tiêu chí)
                </summary>
                <div className="mt-3 grid gap-3 sm:grid-cols-3">
                  <div className="space-y-1">
                    <Label htmlFor="dist-policy-id" className="text-[11px]">Mã chính sách (policyId)</Label>
                    <Input id="dist-policy-id" value={policyId} onChange={e => setPolicyId(e.target.value)} className="h-8 text-xs" />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="dist-policy-revision" className="text-[11px]">Phiên bản (revision)</Label>
                    <Input id="dist-policy-revision" type="number" min={1} value={revision} onChange={e => setRevision(e.target.value)} className="h-8 text-xs" />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="dist-policy-priority" className="text-[11px]">Độ ưu tiên (priority)</Label>
                    <Input id="dist-policy-priority" type="number" value={priority} onChange={e => setPriority(e.target.value)} className="h-8 text-xs" />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="dist-capacity-scope" className="text-[11px]">Phạm vi công suất</Label>
                    <select id="dist-capacity-scope" aria-label="Phạm vi công suất" value={capacityScope} onChange={e => setCapacityScope(e.target.value as CapacityScope)} className="h-8 w-full rounded-md border bg-background px-2 text-xs">
                      <option value="per_recipient">Theo từng nhân sự</option>
                      <option value="per_policy">Theo từng chính sách</option>
                      <option value="workspace_global">Toàn không gian làm việc</option>
                    </select>
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="dist-overlap-resolution" className="text-[11px]">Xử lý trùng khớp chính sách</Label>
                    <select id="dist-overlap-resolution" aria-label="Xử lý trùng khớp chính sách" value={overlapResolution} onChange={e => setOverlapResolution(e.target.value as OverlapResolution)} className="h-8 w-full rounded-md border bg-background px-2 text-xs">
                      <option value="explicit_priority">Theo độ ưu tiên</option>
                      <option value="fail_closed_conflict">Chặn khi xung đột</option>
                    </select>
                  </div>
                  <div className="space-y-1">
                    <span className="block text-[11px] font-medium">Vai trò đủ điều kiện (eligibleRoles)</span>
                    <div className="flex flex-wrap gap-2 pt-1">
                      {ELIGIBLE_ROLE_OPTIONS.map(([r, label]) => (
                        <label key={r} className="flex items-center gap-1 text-[11px]">
                          <input type="checkbox" checked={eligibleRoles.includes(r)} onChange={() => toggleRole(r)} />
                          {label}
                        </label>
                      ))}
                    </div>
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="dist-criteria-products" className="text-[11px]">Tiêu chí mã sản phẩm (criteria.productIds)</Label>
                    <Input id="dist-criteria-products" value={productIdsText} onChange={e => setProductIdsText(e.target.value)} placeholder="Tùy chọn, phân tách dấu phẩy" className="h-8 text-xs" />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="dist-criteria-branches" className="text-[11px]">Tiêu chí chi nhánh (criteria.branchIds)</Label>
                    <Input id="dist-criteria-branches" value={branchIdsText} onChange={e => setBranchIdsText(e.target.value)} placeholder="Tùy chọn, phân tách dấu phẩy" className="h-8 text-xs" />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="dist-candidates" className="text-[11px]">Danh sách userId ứng viên (candidates)</Label>
                    <Input id="dist-candidates" value={candidateIdsText} onChange={e => setCandidateIdsText(e.target.value)} placeholder="VD: user-1, user-2" className="h-8 text-xs" />
                  </div>
                </div>
              </details>

              <div className="flex justify-end">
                <Button
                  type="submit"
                  size="sm"
                  disabled={saving}
                  title={saving ? 'Đang lưu phiên bản chính sách phân bổ…' : 'Lưu phiên bản chính sách phân bổ mới'}
                  data-testid="save-distribution-policy-btn"
                >
                  {saving ? 'Đang lưu chính sách…' : 'Lưu phiên bản chính sách'}
                </Button>
              </div>
            </form>
          </>
        )}
      </CardContent>
    </Card>
  );
}
