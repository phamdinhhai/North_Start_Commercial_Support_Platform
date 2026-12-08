import { useEffect, useState, type FormEvent } from 'react';
import { Bookmark, BookmarkPlus, Filter, Globe, Trash2, User } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ErrorNotice } from '@/app/shared';
import { northStart, NorthStartPermissionProvider, useSession, type LeadRecord } from '@/providers/north-start';
import type { CrmSmartView } from '@/api/crm-types';

export interface ActiveLeadSmartView {
  readonly key: string;
  readonly name: string;
  readonly filters: Readonly<Record<string, unknown>>;
}

export const BUILTIN_LEAD_SMART_VIEWS: readonly ActiveLeadSmartView[] = [
  { key: 'builtin:all', name: 'Tất cả', filters: {} },
  { key: 'builtin:mine', name: 'Của tôi', filters: { ownerScope: 'mine' } },
  { key: 'builtin:new', name: 'Chưa liên hệ / New', filters: { statuses: ['New', 'Accepted'] } },
  { key: 'builtin:follow_up', name: 'Đang theo dõi / Follow-up', filters: { statuses: ['Contacting', 'Follow-up', 'FollowUp'] } },
  { key: 'builtin:unknown', name: 'Chờ xử lý / Unknown', filters: { statuses: ['Unknown'], includeUnassigned: true } },
];

export function matchesLeadSmartView(
  lead: LeadRecord,
  view: ActiveLeadSmartView,
  currentUserId?: string,
): boolean {
  const filters = view.filters ?? {};
  if (filters.ownerScope === 'mine' && currentUserId) {
    if (lead.ownerUserId !== currentUserId) return false;
  }
  if (typeof filters.ownerUserId === 'string' && filters.ownerUserId) {
    if (lead.ownerUserId !== filters.ownerUserId) return false;
  }
  const statuses = Array.isArray(filters.statuses) ? (filters.statuses as string[]) : null;
  const includeUnassigned = Boolean(filters.includeUnassigned);
  if (statuses && statuses.length > 0) {
    const normalizeStatus = (value: string) => (value === 'Follow-up' ? 'FollowUp' : value);
    const normalizedLeadStatus = normalizeStatus(lead.status);
    const statusMatch = statuses.some(s => normalizeStatus(s) === normalizedLeadStatus);
    const unassignedMatch = includeUnassigned && !lead.ownerUserId;
    if (!statusMatch && !unassignedMatch) return false;
  }
  if (typeof filters.q === 'string' && filters.q.trim()) {
    const q = filters.q.trim().toLowerCase();
    const text = `${lead.displayName ?? ''} ${lead.id ?? ''} ${lead.leadId ?? ''}`.toLowerCase();
    if (!text.includes(q)) return false;
  }
  return true;
}

function resolveViewId(view: CrmSmartView): string {
  return view.viewId ?? view.id ?? '';
}

export function SmartViewsBar({
  activeView,
  currentQuery,
  onSelectView,
}: {
  readonly activeView: ActiveLeadSmartView;
  readonly currentQuery: string;
  readonly onSelectView: (view: ActiveLeadSmartView) => void;
}) {
  const { session, generation } = useSession();
  const canManage = NorthStartPermissionProvider.canManage(session);
  const currentUserId = session.context?.userId;

  const [savedViews, setSavedViews] = useState<readonly CrmSmartView[]>([]);
  const [revision, setRevision] = useState(0);
  const [saveOpen, setSaveOpen] = useState(false);
  const [viewName, setViewName] = useState('');
  const [scope, setScope] = useState<'personal' | 'workspace'>('personal');
  const [statusFilter, setStatusFilter] = useState('');
  const [onlyMine, setOnlyMine] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    setNotice('');
    setError('');
    setSaveOpen(false);
  }, [generation]);

  useEffect(() => {
    let alive = true;
    const controller = new AbortController();
    northStart
      .request<{ items?: CrmSmartView[] }>('/v1/crm/smart-views?entityKind=lead', {
        signal: controller.signal,
        redirectOnForbidden: false,
      })
      .then(res => {
        if (alive) setSavedViews(res.items ?? []);
      })
      .catch(() => {
        if (alive) setSavedViews([]);
      });
    return () => {
      alive = false;
      controller.abort();
    };
  }, [revision, generation]);

  async function saveSmartView(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !viewName.trim()) {
      setError('Vui lòng nhập tên Smart View.');
      return;
    }
    const filters: Record<string, unknown> = {};
    if (onlyMine) filters.ownerScope = 'mine';
    if (statusFilter) filters.statuses = [statusFilter];
    if (currentQuery.trim()) filters.q = currentQuery.trim();

    const ticket = northStart.generation;
    setBusy(true);
    setError('');
    try {
      const res = await northStart.request<{ view?: CrmSmartView }>('/v1/crm/smart-views', {
        method: 'POST',
        body: JSON.stringify({
          name: viewName.trim(),
          entityKind: 'lead',
          scope: canManage ? scope : 'personal',
          filters,
        }),
        redirectOnForbidden: false,
      });
      if (ticket !== northStart.generation) return;
      setSaveOpen(false);
      setViewName('');
      setStatusFilter('');
      setOnlyMine(false);
      setNotice(`Đã lưu Smart View "${viewName.trim()}" (${canManage && scope === 'workspace' ? 'dùng chung Workspace' : 'cá nhân — Layer 5'}).`);
      setRevision(v => v + 1);
      if (res.view) {
        onSelectView({
          key: `saved:${resolveViewId(res.view)}`,
          name: res.view.name,
          filters: res.view.filters ?? filters,
        });
      }
    } catch (cause: any) {
      if (ticket !== northStart.generation) return;
      setError(cause?.message || 'Không thể lưu Smart View.');
    } finally {
      if (ticket === northStart.generation) setBusy(false);
    }
  }

  async function deleteSmartView(view: CrmSmartView) {
    const viewId = resolveViewId(view);
    if (!viewId || busy) return;
    const ticket = northStart.generation;
    setBusy(true);
    setError('');
    try {
      await northStart.request(`/v1/crm/smart-views/${encodeURIComponent(viewId)}`, {
        method: 'DELETE',
        redirectOnForbidden: false,
      });
      if (ticket !== northStart.generation) return;
      if (activeView.key === `saved:${viewId}`) {
        onSelectView(BUILTIN_LEAD_SMART_VIEWS[0]);
      }
      setNotice(`Đã xóa Smart View "${view.name}".`);
      setRevision(v => v + 1);
    } catch (cause: any) {
      if (ticket !== northStart.generation) return;
      setError(cause?.message || 'Không thể xóa Smart View.');
    } finally {
      if (ticket === northStart.generation) setBusy(false);
    }
  }

  return (
    <div className="mb-4 space-y-2.5 rounded-xl border bg-slate-50/70 p-3.5" data-testid="smart-views-bar">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 inline-flex items-center gap-1 text-xs font-semibold text-muted-foreground">
            <Filter className="size-3.5" /> Smart Views:
          </span>
          {BUILTIN_LEAD_SMART_VIEWS.map(view => (
            <Button
              key={view.key}
              type="button"
              size="sm"
              variant={activeView.key === view.key ? 'default' : 'outline'}
              className="h-7 px-2.5 text-xs"
              onClick={() => onSelectView(view)}
              data-testid={`smart-view-btn-${view.key.replace('builtin:', '')}`}
            >
              {view.name}
            </Button>
          ))}
        </div>

        <Button
          type="button"
          size="sm"
          variant="outline"
          className="h-7 px-2.5 text-xs"
          onClick={() => { setError(''); setSaveOpen(true); }}
          data-testid="save-smart-view-btn"
        >
          <BookmarkPlus className="mr-1.5 size-3.5" /> Lưu Smart View cá nhân
        </Button>
      </div>

      {savedViews.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 border-t pt-2.5">
          <span className="mr-1 inline-flex items-center gap-1 text-[11px] font-medium text-muted-foreground">
            <Bookmark className="size-3" /> Đã lưu:
          </span>
          {savedViews.map(view => {
            const viewId = resolveViewId(view);
            const key = `saved:${viewId}`;
            const isWorkspace = view.scope === 'workspace';
            const canDelete = (!isWorkspace && (!view.ownerUserId || view.ownerUserId === currentUserId)) || (isWorkspace && canManage);
            return (
              <div key={key} className="inline-flex items-center gap-0.5 rounded-md border bg-white pr-1">
                <Button
                  type="button"
                  size="sm"
                  variant={activeView.key === key ? 'default' : 'ghost'}
                  className="h-7 px-2 text-xs"
                  onClick={() => onSelectView({ key, name: view.name, filters: view.filters ?? {} })}
                  data-testid={`saved-smart-view-${viewId}`}
                >
                  {isWorkspace ? <Globe className="mr-1 size-3" /> : <User className="mr-1 size-3" />}
                  {view.name}
                </Button>
                {canDelete && (
                  <button
                    type="button"
                    aria-label={`Xóa Smart View ${view.name}`}
                    disabled={busy}
                    onClick={() => void deleteSmartView(view)}
                    className="rounded p-1 text-muted-foreground hover:bg-red-50 hover:text-red-700"
                    data-testid={`delete-smart-view-${viewId}`}
                  >
                    <Trash2 className="size-3" />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}

      <ErrorNotice message={error} />
      {notice && (
        <p role="status" className="rounded-lg border border-teal-200 bg-teal-50 px-3 py-2 text-xs text-teal-900">
          {notice}
        </p>
      )}

      {saveOpen && (
        <Dialog open onOpenChange={open => { if (!open && !busy) setSaveOpen(false); }}>
          <DialogContent className="sm:max-w-md" data-testid="save-smart-view-dialog">
            <DialogHeader>
              <DialogTitle>Lưu Smart View cá nhân</DialogTitle>
              <DialogDescription>
                Bộ lọc cá nhân (Layer 5) được lưu riêng cho tài khoản của bạn mà không cần phê duyệt từ Admin.
              </DialogDescription>
            </DialogHeader>
            <form className="space-y-3" onSubmit={event => void saveSmartView(event)}>
              <ErrorNotice message={error} />
              <div className="grid gap-1.5">
                <Label htmlFor="smart-view-name">Tên Smart View *</Label>
                <Input
                  id="smart-view-name"
                  required
                  value={viewName}
                  onChange={e => setViewName(e.target.value)}
                  placeholder="VD: Lead Follow-up của tôi tuần này"
                />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="smart-view-status">Lọc trạng thái Lead (tùy chọn)</Label>
                <select
                  id="smart-view-status"
                  value={statusFilter}
                  onChange={e => setStatusFilter(e.target.value)}
                  className="h-9 rounded-md border bg-background px-2.5 text-sm"
                >
                  <option value="">Tất cả trạng thái</option>
                  <option value="New">New</option>
                  <option value="Accepted">Accepted</option>
                  <option value="Contacting">Contacting</option>
                  <option value="FollowUp">FollowUp</option>
                  <option value="Follow-up">Follow-up (legacy)</option>
                  <option value="Unknown">Unknown</option>
                  <option value="Won">Won</option>
                  <option value="Lost">Lost</option>
                </select>
              </div>
              <label className="flex items-center gap-2 text-xs">
                <input type="checkbox" checked={onlyMine} onChange={e => setOnlyMine(e.target.checked)} />
                <span>Chỉ hiển thị hồ sơ do tôi phụ trách</span>
              </label>
              {currentQuery.trim() && (
                <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <Badge variant="outline">Từ khóa đang tìm: {currentQuery.trim()}</Badge>
                </div>
              )}
              {canManage && (
                <div className="grid gap-1.5">
                  <Label htmlFor="smart-view-scope">Phạm vi chia sẻ</Label>
                  <select
                    id="smart-view-scope"
                    value={scope}
                    onChange={e => setScope(e.target.value as 'personal' | 'workspace')}
                    className="h-9 rounded-md border bg-background px-2.5 text-sm"
                  >
                    <option value="personal">Cá nhân (chỉ tôi thấy)</option>
                    <option value="workspace">Chia sẻ toàn Workspace (Admin/Manager)</option>
                  </select>
                </div>
              )}
              <div className="flex justify-end gap-2 border-t pt-3">
                <Button type="button" variant="outline" disabled={busy} onClick={() => setSaveOpen(false)}>Đóng</Button>
                <Button type="submit" disabled={busy} data-testid="save-smart-view-submit">
                  {busy ? 'Đang lưu…' : 'Lưu Smart View'}
                </Button>
              </div>
            </form>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
