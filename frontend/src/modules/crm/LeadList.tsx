import { useMemo, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { useListContext, useRecordContext } from 'ra-core';
import { ArrowUpRight, Columns3, Eye, Plus, Rows3, Search, Send, ShieldAlert, Upload } from 'lucide-react';
import { List } from '@/components/admin/list';
import { DataTable } from '@/components/admin/data-table';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ErrorNotice } from '@/app/shared';
import { PageHeader, StatusChip } from '@/design-system/components';
import { formatLeadStatus, stripInlineUuid } from '@/design-system/terminology';
import { northStart, NorthStartPermissionProvider, useSession, workspaceClassification, type LeadRecord } from '@/providers/north-start';
import type { CrmBulkOperationResult } from '@/api/crm-types';
import {
  BUILTIN_LEAD_SMART_VIEWS,
  matchesLeadSmartView,
  SmartViewsBar,
  type ActiveLeadSmartView,
} from './SmartViewsBar';
import { resolveAssigneeDisplayName, type AuthorizedAssigneeEntry } from './assignee-display';
import { useAssigneeDirectory } from './use-assignee-directory';
import { LeadQuickPreviewDrawer } from './LeadQuickPreviewDrawer';

type GridDensity = 'comfortable' | 'compact';
type OptionalColumnKey = 'need' | 'source' | 'owner' | 'followup';

const SOURCE_LABELS: Readonly<Record<string, string>> = {
  meta_ads: 'Meta',
  meta_lead_ads: 'Meta',
  tiktok_ads: 'TikTok',
  pancake_chat: 'Pancake',
  google_ads: 'Google',
  zalo: 'Zalo',
  hotline: 'Hotline',
  website: 'Website',
  walk_in: 'Trực tiếp tại cơ sở',
  manual: 'Trực tiếp',
};

function LeadName({
  directory,
  currentUserId,
  compact,
}: {
  readonly directory: ReadonlyMap<string, AuthorizedAssigneeEntry>;
  readonly currentUserId?: string;
  readonly compact: boolean;
}) {
  const record = useRecordContext<LeadRecord>();
  const owner = resolveAssigneeDisplayName(record?.ownerUserId, directory, {
    emptyLabel: 'Chưa phân công',
    currentUserId,
  });
  const display = stripInlineUuid(record?.displayName) || record?.displayName || 'Khách tiềm năng';
  return (
    <div className={compact ? 'py-0.5' : 'py-1.5'}>
      <p className="font-semibold text-[#17233B]">{display}</p>
      <p className="text-[11px] text-muted-foreground">Phụ trách: {owner}</p>
    </div>
  );
}

function LeadNeedCell() {
  const record = useRecordContext<LeadRecord>();
  const text = typeof record?.currentContext === 'string' && record.currentContext.trim()
    ? record.currentContext.trim()
    : 'Chưa ghi nhận nhu cầu';
  return <span className="line-clamp-1 max-w-xs text-sm text-foreground" title={text}>{text}</span>;
}

function LeadSourceCell() {
  const record = useRecordContext<LeadRecord>();
  const raw = typeof record?.sourceChannel === 'string' ? record.sourceChannel : '';
  return <span className="text-xs font-medium text-muted-foreground">{SOURCE_LABELS[raw] ?? (raw || 'Nội bộ')}</span>;
}

function LeadStatusCell() {
  const record = useRecordContext<LeadRecord>();
  const st = formatLeadStatus(record?.status);
  return <StatusChip label={st.label} tone={st.tone} dot={false} />;
}

function LeadFollowupCell() {
  const record = useRecordContext<LeadRecord>();
  const raw = typeof record?.nextActionAt === 'string' ? record.nextActionAt : '';
  if (!raw) return <span className="text-xs text-muted-foreground">Chưa đặt</span>;
  const dt = new Date(raw);
  if (Number.isNaN(dt.getTime())) return <span className="text-xs text-muted-foreground">Chưa đặt</span>;
  const today = new Date().toDateString();
  const label = dt.toDateString() === today
    ? `Hôm nay ${dt.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}`
    : dt.toLocaleDateString('vi-VN');
  return <span className="text-xs tabular-nums text-foreground">{label}</span>;
}

function QuickPreviewCell({ onPreview }: { readonly onPreview: (lead: LeadRecord) => void }) {
  const record = useRecordContext<LeadRecord>();
  if (!record) return null;
  return (
    <button
      type="button"
      title="Xem nhanh hồ sơ (Side Peek)"
      aria-label={`Xem nhanh ${record.displayName}`}
      data-testid={`lead-quick-preview-btn-${record.leadId ?? record.id}`}
      onClick={(event) => {
        event.stopPropagation();
        onPreview(record);
      }}
      className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground transition hover:bg-[#EEF4FF] hover:text-[#2457D6]"
    >
      <Eye className="size-3.5" aria-hidden="true" />
    </button>
  );
}

function BulkSelectCell({
  selectedIds,
  onToggle,
}: {
  readonly selectedIds: readonly string[];
  readonly onToggle: (id: string) => void;
}) {
  const record = useRecordContext<LeadRecord>();
  const id = record?.leadId ?? record?.id ?? '';
  if (!id) return null;
  return (
    <input
      type="checkbox"
      aria-label={`Chọn Lead ${record?.displayName ?? id}`}
      checked={selectedIds.includes(id)}
      onClick={event => event.stopPropagation()}
      onChange={() => onToggle(id)}
      data-testid={`bulk-select-lead-${id}`}
    />
  );
}

function SearchableTable() {
  const { session } = useSession();
  const canManage = NorthStartPermissionProvider.canManage(session);
  const assigneeDirectory = useAssigneeDirectory();
  const { data = [], setFilters } = useListContext<LeadRecord>();
  const [query, setQuery] = useState('');
  const [sourceFilter, setSourceFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [density, setDensity] = useState<GridDensity>('comfortable');
  const [showColumnMenu, setShowColumnMenu] = useState(false);
  const [visibleCols, setVisibleCols] = useState<Record<OptionalColumnKey, boolean>>({
    need: true, source: true, owner: false, followup: true,
  });
  const [activeView, setActiveView] = useState<ActiveLeadSmartView>(BUILTIN_LEAD_SMART_VIEWS[0]);
  const [previewLead, setPreviewLead] = useState<LeadRecord | null>(null);
  const [selectedLeadIds, setSelectedLeadIds] = useState<string[]>([]);
  const [bulkReason, setBulkReason] = useState('');
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkError, setBulkError] = useState('');
  const [bulkNotice, setBulkNotice] = useState('');

  const visibleRows = useMemo(
    () => data.filter(lead => {
      if (!matchesLeadSmartView(lead, activeView, session.context?.userId)) return false;
      if (sourceFilter !== 'all' && String(lead.sourceChannel ?? '') !== sourceFilter) return false;
      if (statusFilter !== 'all' && String(lead.status ?? '').toLowerCase() !== statusFilter) return false;
      return true;
    }),
    [data, activeView, session.context?.userId, sourceFilter, statusFilter],
  );

  function toggleLead(id: string) {
    setSelectedLeadIds(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]));
  }

  function selectAllVisible() {
    setSelectedLeadIds(visibleRows.map(r => r.leadId ?? r.id).filter(Boolean));
  }

  function toggleColumn(key: OptionalColumnKey) {
    setVisibleCols(prev => ({ ...prev, [key]: !prev[key] }));
  }

  async function submitBulkProposals(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canManage || bulkBusy || selectedLeadIds.length === 0) return;
    if (!bulkReason.trim()) {
      setBulkError('Vui lòng nhập lý do kiểm toán trước khi tạo đề xuất phân phối hàng loạt.');
      return;
    }
    const ticket = northStart.generation;
    setBulkBusy(true);
    setBulkError('');
    setBulkNotice('');
    try {
      const res = await northStart.request<CrmBulkOperationResult>('/v1/crm/bulk/distribution-proposals', {
        method: 'POST',
        body: JSON.stringify({
          leadIds: selectedLeadIds,
          note: bulkReason.trim(),
          idempotencyKey: `ui-bulk-dist:${crypto.randomUUID()}`,
        }),
        redirectOnForbidden: false,
      });
      if (ticket !== northStart.generation) return;
      const ok = res.succeededCount ?? selectedLeadIds.length;
      const failed = res.failedCount ?? 0;
      setSelectedLeadIds([]);
      setBulkReason('');
      setBulkNotice(
        `Đã tạo ${ok} đề xuất phân phối${failed > 0 ? ` (${failed} hồ sơ không đủ điều kiện)` : ''}. Đề xuất không tự động chuyển trách nhiệm cho tới khi Sales xác nhận nhận bàn giao.`,
      );
    } catch (cause: any) {
      if (ticket !== northStart.generation) return;
      setBulkError(cause?.status === 403
        ? 'Chỉ Quản trị viên hoặc Quản lý được phép tạo đề xuất phân phối hàng loạt.'
        : cause?.message || 'Không thể tạo đề xuất phân phối hàng loạt.');
    } finally {
      if (ticket === northStart.generation) setBulkBusy(false);
    }
  }

  const stageSummary = useMemo(() => {
    const total = data.length;
    const stages = [
      { key: 'all', label: 'Tất cả', count: total },
      { key: 'new', label: 'Mới tiếp nhận', count: data.filter(l => String(l.status ?? '').toLowerCase() === 'new').length },
      { key: 'contacting', label: 'Đang liên hệ', count: data.filter(l => String(l.status ?? '').toLowerCase() === 'contacting').length },
      { key: 'followup', label: 'Đang chăm sóc', count: data.filter(l => String(l.status ?? '').toLowerCase() === 'followup').length },
      { key: 'qualified', label: 'Đủ điều kiện', count: data.filter(l => String(l.status ?? '').toLowerCase() === 'qualified').length },
    ];
    return { total, stages };
  }, [data]);

  return (
    <div className="space-y-3 rounded-xl border border-border bg-card p-4 shadow-xs">
      {/* Getfly-inspired Calm Stage Distribution Strip (zero neon rainbow tiles) */}
      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Phân bổ theo giai đoạn" data-testid="lead-stage-counter-strip">
        {stageSummary.stages.map(st => {
          const active = statusFilter === st.key;
          const pct = stageSummary.total > 0 ? Math.round((st.count / stageSummary.total) * 100) : 0;
          return (
            <button
              key={st.key}
              type="button"
              onClick={() => setStatusFilter(st.key)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs transition-colors ${
                active
                  ? 'border-[#2457D6]/40 bg-[#EEF4FF] font-semibold text-[#2457D6]'
                  : 'border-border bg-background text-foreground hover:bg-muted/40'
              }`}
            >
              <span>{st.label}</span>
              <span className="tabular-nums font-semibold">{st.count}</span>
              {st.key !== 'all' && stageSummary.total > 0 && (
                <span className="text-[10px] tabular-nums text-muted-foreground">({pct}%)</span>
              )}
            </button>
          );
        })}
      </div>

      <SmartViewsBar
        activeView={activeView}
        currentQuery={query}
        onSelectView={view => {
          setActiveView(view);
          setSelectedLeadIds([]);
        }}
      />

      {/* W02 Compact Filter + Column Visibility + Density Toolbar */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[200px] flex-1 sm:max-w-xs">
          <Search className="absolute left-3 top-2.5 size-4 text-muted-foreground" />
          <Input
            type="search"
            aria-label="Tìm theo tên hoặc nhu cầu"
            placeholder="Tìm tên, nhu cầu…"
            className="h-9 pl-9 text-xs"
            value={query}
            data-testid="lead-search-input"
            onChange={event => {
              const value = event.target.value;
              setQuery(value);
              setFilters({ q: value }, { displayedFilters: {} });
            }}
          />
        </div>

        <select
          aria-label="Lọc theo nguồn"
          value={sourceFilter}
          onChange={e => setSourceFilter(e.target.value)}
          className="h-9 rounded-md border border-border bg-card px-2.5 text-xs text-foreground"
        >
          <option value="all">Nguồn: Tất cả</option>
          <option value="meta_ads">Meta</option>
          <option value="pancake_chat">Pancake</option>
          <option value="tiktok_ads">TikTok</option>
          <option value="google_ads">Google</option>
          <option value="zalo">Zalo</option>
          <option value="hotline">Hotline</option>
          <option value="website">Website</option>
          <option value="walk_in">Trực tiếp tại cơ sở</option>
          <option value="manual">Nhập thủ công</option>
        </select>

        <select
          aria-label="Lọc theo giai đoạn"
          value={statusFilter}
          onChange={e => setStatusFilter(e.target.value)}
          className="h-9 rounded-md border border-border bg-card px-2.5 text-xs text-foreground"
        >
          <option value="all">Trạng thái: Tất cả</option>
          <option value="new">Mới tiếp nhận</option>
          <option value="contacting">Đang liên hệ</option>
          <option value="followup">Đang chăm sóc</option>
          <option value="qualified">Đủ điều kiện</option>
        </select>

        <div className="relative">
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-9 gap-1.5 text-xs"
            onClick={() => setShowColumnMenu(v => !v)}
            data-testid="lead-column-picker-btn"
          >
            <Columns3 className="size-3.5" aria-hidden="true" /> Cột hiển thị
          </Button>
          {showColumnMenu && (
            <div className="absolute right-0 z-30 mt-1.5 w-48 rounded-lg border border-border bg-card p-2 shadow-md text-xs space-y-1">
              {([
                ['need', 'Nhu cầu'],
                ['source', 'Nguồn'],
                ['followup', 'Theo dõi'],
              ] as const).map(([key, label]) => (
                <label key={key} className="flex cursor-pointer items-center gap-2 rounded px-2 py-1 hover:bg-muted/50">
                  <input type="checkbox" checked={visibleCols[key]} onChange={() => toggleColumn(key)} />
                  <span>{label}</span>
                </label>
              ))}
            </div>
          )}
        </div>

        <Button
          type="button"
          size="sm"
          variant="outline"
          className="h-9 gap-1.5 text-xs"
          onClick={() => setDensity(d => (d === 'compact' ? 'comfortable' : 'compact'))}
          data-testid="lead-density-toggle"
        >
          <Rows3 className="size-3.5" aria-hidden="true" />
          {density === 'compact' ? 'Compact' : 'Thoải mái'}
        </Button>

        <span className="ml-auto text-xs text-muted-foreground">
          {visibleRows.length} hồ sơ{activeView.key !== 'builtin:all' ? ` (lọc từ ${data.length})` : ''}
        </span>
      </div>

      <ErrorNotice message={bulkError} />
      {bulkNotice && (
        <p role="status" className="rounded-lg border border-teal-200 bg-teal-50 p-3 text-xs text-teal-900">
          {bulkNotice}
        </p>
      )}

      {canManage && selectedLeadIds.length > 0 && (
        <form
          onSubmit={event => void submitBulkProposals(event)}
          className="space-y-2 rounded-lg border border-[#2457D6]/30 bg-[#EEF4FF]/60 p-3 text-xs"
          data-testid="bulk-distribution-proposals-bar"
        >
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-[#17233B]">
              Đã chọn {selectedLeadIds.length} Lead
            </span>
            {selectedLeadIds.length < visibleRows.length && (
              <button type="button" onClick={selectAllVisible} className="font-medium text-[#2457D6] hover:underline">
                Chọn tất cả ({visibleRows.length}) trong trang
              </button>
            )}
            <Input
              value={bulkReason}
              required
              onChange={e => setBulkReason(e.target.value)}
              placeholder="Lý do phân bổ kiểm toán *"
              className="h-8 w-56 bg-white text-xs"
              data-testid="bulk-distribution-reason-input"
            />
            <Button type="submit" size="sm" className="h-8 text-xs" disabled={bulkBusy} data-testid="bulk-distribution-submit-btn">
              <Send className="mr-1.5 size-3.5" /> {bulkBusy ? 'Đang gửi…' : 'Đề xuất phân giao'}
            </Button>
            <Button type="button" size="sm" variant="ghost" className="h-8 text-xs" disabled={bulkBusy} onClick={() => setSelectedLeadIds([])}>
              Bỏ chọn
            </Button>
          </div>
          {/* Governance invariant: I-03 / DIST-POL-04 — proposals never transfer ownership without recipient acceptance. */}
          <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
            <ShieldAlert className="size-3.5 shrink-0 text-[#2457D6]" />
            Đề xuất phân phối hàng loạt không tự động chuyển quyền phụ trách cho tới khi Sales xác nhận nhận bàn giao.
          </p>
        </form>
      )}

      <div className={density === 'compact' ? '[&_td]:py-1.5 [&_th]:py-2' : '[&_td]:py-2.5 [&_th]:py-2.5'}>
        <DataTable data={visibleRows} bulkActionButtons={false} rowClick="show">
          {canManage && (
            <DataTable.Col label="" disableSort>
              <BulkSelectCell selectedIds={selectedLeadIds} onToggle={toggleLead} />
            </DataTable.Col>
          )}
          <DataTable.Col label="Khách hàng" disableSort>
            <LeadName directory={assigneeDirectory} currentUserId={session.context?.userId} compact={density === 'compact'} />
          </DataTable.Col>
          {visibleCols.need && <DataTable.Col label="Nhu cầu" disableSort><LeadNeedCell /></DataTable.Col>}
          {visibleCols.source && <DataTable.Col label="Nguồn" disableSort><LeadSourceCell /></DataTable.Col>}
          <DataTable.Col label="Giai đoạn" disableSort><LeadStatusCell /></DataTable.Col>
          {visibleCols.followup && <DataTable.Col label="Theo dõi" disableSort><LeadFollowupCell /></DataTable.Col>}
          <DataTable.Col label="" disableSort><QuickPreviewCell onPreview={setPreviewLead} /></DataTable.Col>
          <DataTable.Col label="" disableSort><ArrowUpRight className="size-4 text-muted-foreground" /></DataTable.Col>
        </DataTable>
      </div>

      <LeadQuickPreviewDrawer
        lead={previewLead}
        directory={assigneeDirectory}
        currentUserId={session.context?.userId}
        onClose={() => setPreviewLead(null)}
      />
    </div>
  );
}

export function LeadList() {
  const { session } = useSession();
  const canCreate = NorthStartPermissionProvider.canIntake(session);
  const isReal = workspaceClassification(session) === 'real';
  return (
    <div className="space-y-4">
      <PageHeader
        title="Khách tiềm năng"
        description="Danh sách nghiệp vụ theo phạm vi phân quyền · Chế độ xem cá nhân và phân giao có kiểm toán."
        actions={
          canCreate && (
            <div className="flex items-center gap-2">
              <Button variant="outline" size="sm" className="h-9 text-xs" render={<Link to="/leads/create?tab=csv" />} data-testid="lead-import-csv-link">
                <Upload className="mr-1.5 size-3.5" aria-hidden="true" /> Nhập dữ liệu
              </Button>
              <Button size="sm" className="h-9 text-xs" render={<Link to="/leads/create" />} data-testid="lead-create-link">
                <Plus className="mr-1 size-4" aria-hidden="true" /> {isReal ? 'Thêm khách' : 'Thêm khách'}
              </Button>
            </div>
          )
        }
      />
      <List perPage={25} sort={{ field: 'id', order: 'ASC' }} disableBreadcrumb title={false} actions={false} exporter={false} storeKey={false}>
        <SearchableTable />
      </List>
    </div>
  );
}
