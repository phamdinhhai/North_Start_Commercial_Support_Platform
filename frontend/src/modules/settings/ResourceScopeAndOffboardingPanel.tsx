import { useState, type FormEvent } from 'react';
import { KeyRound, ShieldAlert, UserMinus } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ErrorNotice, useRemote } from '@/app/shared';
import { labelStatus } from '@/modules/operations/business-labels';
import { resolveAssigneeDisplayName } from '@/modules/crm/assignee-display';
import { useAssigneeDirectory } from '@/modules/crm/use-assignee-directory';
import { northStart } from '@/providers/north-start';
import type { OffboardingPreviewResponse, WorkspaceResourceScopeItem } from '@/api/governance-commercial-types';

interface EmployeeOption {
  readonly user_id: string;
  readonly display_name: string;
  readonly work_email: string | null;
  readonly employment_status: string;
}

export function ResourceScopeAndOffboardingPanel() {
  const [rev, setRev] = useState(0);
  const assigneeDirectory = useAssigneeDirectory();
  const [userId, setUserId] = useState('');
  const [resourceKind, setResourceKind] = useState<WorkspaceResourceScopeItem['resourceKind']>('page');
  const [resourceId, setResourceId] = useState('');
  const [scopeRole, setScopeRole] = useState<WorkspaceResourceScopeItem['scopeRole']>('operator');

  const [offboardUserId, setOffboardUserId] = useState('');
  const [offboardPreview, setOffboardPreview] = useState<OffboardingPreviewResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const resources = useRemote<{ items: WorkspaceResourceScopeItem[] }>('/v1/governance/resources', rev);
  const employees = useRemote<{ items: EmployeeOption[] }>('/v1/enterprise/employees', rev);
  const items = resources.data?.items ?? [];
  const activeEmployees = (employees.data?.items ?? []).filter((e) => e.employment_status !== 'offboarded');

  async function assignScope(e: FormEvent) {
    e.preventDefault();
    if (!userId.trim() || !resourceId.trim()) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await northStart.request('/v1/governance/resources/assign', {
        method: 'POST', redirectOnForbidden: false,
        body: JSON.stringify({ userId: userId.trim(), resourceKind, resourceId: resourceId.trim(), scopeRole }),
      });
      setResourceId('');
      setNotice('Đã cấp phạm vi tài nguyên cho nhân sự.');
      setRev(v => v + 1);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Không thể phân quyền tài nguyên.');
    } finally {
      setBusy(false);
    }
  }

  async function revokeScope(item: WorkspaceResourceScopeItem) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await northStart.request('/v1/governance/resources/revoke', {
        method: 'POST', redirectOnForbidden: false,
        body: JSON.stringify({ userId: item.userId, resourceKind: item.resourceKind, resourceId: item.resourceId }),
      });
      setNotice(`Đã thu hồi quyền ${labelStatus(item.resourceKind)} ${item.resourceId}.`);
      setRev(v => v + 1);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Không thể thu hồi quyền tài nguyên.');
    } finally {
      setBusy(false);
    }
  }

  async function runOffboardPreview(e: FormEvent) {
    e.preventDefault();
    if (!offboardUserId.trim()) return;
    setBusy(true);
    setError('');
    try {
      const res = await northStart.request<OffboardingPreviewResponse>(
        `/v1/governance/offboarding/preview?targetUserId=${encodeURIComponent(offboardUserId.trim())}`,
        { redirectOnForbidden: false },
      );
      setOffboardPreview(res);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Không thể xem trước tác động nghỉ việc.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4" data-testid="settings-resource-scope-offboarding-panel">
      <section className="space-y-3 rounded-xl border border-border bg-card p-5 text-xs">
        <h3 className="flex items-center gap-2 text-sm font-semibold text-foreground">
          <KeyRound className="size-4 text-[#2457D6]" aria-hidden="true" />
          Phân quyền phạm vi tài nguyên (Page · Chi nhánh · Đội nhóm · Tài khoản QC)
        </h3>
        <ErrorNotice message={error || resources.error} />
        {notice && <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-2.5 text-emerald-900">{notice}</p>}

        <form onSubmit={e => void assignScope(e)} className="grid gap-2.5 sm:grid-cols-4">
          <div className="grid gap-1">
            <Label htmlFor="rs-user" className="text-xs">Nhân sự *</Label>
            {activeEmployees.length > 0 ? (
              <select id="rs-user" required value={userId} onChange={e => setUserId(e.target.value)} className="h-9 rounded-md border bg-background px-2" data-testid="scope-user-input">
                <option value="">-- Chọn nhân sự --</option>
                {activeEmployees.map(emp => (
                  <option key={emp.user_id} value={emp.user_id}>
                    {emp.display_name}{emp.work_email ? ` (${emp.work_email})` : ''}
                  </option>
                ))}
              </select>
            ) : (
              <Input id="rs-user" required value={userId} onChange={e => setUserId(e.target.value)} placeholder="Chọn hoặc nhập mã nhân sự" data-testid="scope-user-input" />
            )}
          </div>
          <div className="grid gap-1">
            <Label htmlFor="rs-kind" className="text-xs">Loại tài nguyên</Label>
            <select id="rs-kind" value={resourceKind} onChange={e => setResourceKind(e.target.value as WorkspaceResourceScopeItem['resourceKind'])} className="h-9 rounded-md border bg-background px-2">
              <option value="page">Page hội thoại</option>
              <option value="branch">Chi nhánh</option>
              <option value="team">Đội nhóm</option>
              <option value="ad_account">Tài khoản QC</option>
            </select>
          </div>
          <div className="grid gap-1">
            <Label htmlFor="rs-id" className="text-xs">Tài nguyên áp dụng *</Label>
            <Input id="rs-id" required value={resourceId} onChange={e => setResourceId(e.target.value)} placeholder="VD: page-hcm-01" data-testid="scope-resource-input" />
          </div>
          <div className="grid gap-1">
            <Label htmlFor="rs-role" className="text-xs">Vai trò phạm vi</Label>
            <select id="rs-role" value={scopeRole} onChange={e => setScopeRole(e.target.value as WorkspaceResourceScopeItem['scopeRole'])} className="h-9 rounded-md border bg-background px-2">
              <option value="operator">Vận hành</option>
              <option value="lead_owner">Phụ trách Lead</option>
              <option value="supervisor">Giám sát</option>
            </select>
          </div>
          <div className="flex justify-end sm:col-span-4">
            <Button type="submit" size="sm" disabled={busy} data-testid="scope-assign-submit">Cấp phạm vi tài nguyên</Button>
          </div>
        </form>

        {items.length > 0 && (
          <ul className="space-y-1.5 border-t border-border pt-3">
            {items.map(it => (
              <li key={it.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border px-2.5 py-2" data-testid={`scope-row-${it.id}`}>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-[#17233B]">{resolveAssigneeDisplayName(it.userId, assigneeDirectory)}</span>
                  <Badge variant="outline">{labelStatus(it.resourceKind)}: {it.resourceId}</Badge>
                  <Badge variant="secondary">{labelStatus(it.scopeRole)}</Badge>
                  {!it.active && <Badge variant="destructive">Đã thu hồi</Badge>}
                </div>
                {it.active && (
                  <Button type="button" size="sm" variant="outline" className="h-7 text-xs" disabled={busy} onClick={() => void revokeScope(it)} data-testid={`scope-revoke-${it.id}`}>
                    Thu hồi
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="space-y-3 rounded-xl border border-border bg-card p-5 text-xs">
        <h3 className="flex items-center gap-2 text-sm font-semibold text-foreground">
          <UserMinus className="size-4 text-amber-700" aria-hidden="true" />
          Xem trước tác động bàn giao khi nhân sự nghỉ việc
        </h3>
        <form onSubmit={e => void runOffboardPreview(e)} className="flex flex-wrap items-center gap-2">
          {activeEmployees.length > 0 ? (
            <select required value={offboardUserId} onChange={e => setOffboardUserId(e.target.value)} className="h-9 min-w-[260px] rounded-md border bg-background px-2 text-xs" data-testid="offboard-user-input">
              <option value="">-- Chọn nhân sự cần kiểm tra --</option>
              {activeEmployees.map(emp => (
                <option key={emp.user_id} value={emp.user_id}>
                  {emp.display_name}{emp.work_email ? ` (${emp.work_email})` : ''}
                </option>
              ))}
            </select>
          ) : (
            <Input required value={offboardUserId} onChange={e => setOffboardUserId(e.target.value)} placeholder="Chọn hoặc nhập mã nhân sự…" className="max-w-xs" data-testid="offboard-user-input" />
          )}
          <Button type="submit" size="sm" variant="outline" disabled={busy} data-testid="offboard-preview-submit">Xem trước tác động</Button>
        </form>
        {offboardPreview && (
          <div className="grid gap-2 rounded-lg border border-amber-200 bg-amber-50/60 p-3 sm:grid-cols-3" data-testid="offboard-preview-result">
            <div><span className="text-muted-foreground">Lead đang mở:</span> <strong>{offboardPreview.openOwnedLeadsCount}</strong></div>
            <div><span className="text-muted-foreground">Công việc đang mở:</span> <strong>{offboardPreview.openWorkItemsCount}</strong></div>
            <div><span className="text-muted-foreground">Hội thoại đang gán:</span> <strong>{offboardPreview.activeConversationAssignmentsCount}</strong></div>
            <div><span className="text-muted-foreground">Phạm vi tài nguyên:</span> <strong>{offboardPreview.activeResourceAssignmentsCount}</strong></div>
            <div><span className="text-muted-foreground">Lead đã Won (giữ nguyên):</span> <strong>{offboardPreview.historicWonLeadsCount}</strong></div>
            <div className="flex items-center gap-1 text-emerald-800"><ShieldAlert className="size-3.5" /> Bảo toàn lịch sử kiểm toán</div>
          </div>
        )}
      </section>
    </div>
  );
}
