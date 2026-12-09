import { useMemo, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { useListContext, useRecordContext } from 'ra-core';
import { ArrowUpRight, Plus, Search, Send, ShieldAlert } from 'lucide-react';
import { List } from '@/components/admin/list';
import { DataTable } from '@/components/admin/data-table';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ErrorNotice, PageTitle, StatusBadge } from '@/app/shared';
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

function LeadName() {
  const record = useRecordContext<LeadRecord>();
  return <div className="flex items-center gap-3 py-2">
    <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-full bg-accent text-sm font-semibold text-accent-foreground">
      {record?.displayName.slice(0, 2).toUpperCase()}
    </span>
    <div>
      <p className="font-semibold">{record?.displayName}</p>
      <p className="mt-1 font-mono text-xs text-muted-foreground">{record?.id}</p>
    </div>
  </div>;
}

function LeadStatus() {
  return <StatusBadge value={useRecordContext<LeadRecord>()?.status ?? 'UNKNOWN'} />;
}

function LeadOwnerCell({
  directory,
  currentUserId,
}: {
  readonly directory: ReadonlyMap<string, AuthorizedAssigneeEntry>;
  readonly currentUserId?: string;
}) {
  const record = useRecordContext<LeadRecord>();
  const label = resolveAssigneeDisplayName(record?.ownerUserId, directory, {
    emptyLabel: 'Chưa phân công',
    currentUserId,
  });
  return <span className="text-sm text-foreground">{label}</span>;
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
  const [activeView, setActiveView] = useState<ActiveLeadSmartView>(BUILTIN_LEAD_SMART_VIEWS[0]);
  const [selectedLeadIds, setSelectedLeadIds] = useState<string[]>([]);
  const [bulkReason, setBulkReason] = useState('');
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkError, setBulkError] = useState('');
  const [bulkNotice, setBulkNotice] = useState('');

  const visibleRows = useMemo(
    () => data.filter(lead => matchesLeadSmartView(lead, activeView, session.context?.userId)),
    [data, activeView, session.context?.userId],
  );

  function toggleLead(id: string) {
    setSelectedLeadIds(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]));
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

  return <>
    <SmartViewsBar
      activeView={activeView}
      currentQuery={query}
      onSelectView={view => {
        setActiveView(view);
        setSelectedLeadIds([]);
      }}
    />

    <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card p-4">
      <div className="relative w-full sm:w-80">
        <Search className="absolute left-3 top-2.5 size-4 text-muted-foreground" />
        <Input type="search" aria-label="Tìm theo tên khách tiềm năng" placeholder="Tìm theo tên…" className="pl-9" value={query} data-testid="lead-search-input"
          onChange={event => {
            const value = event.target.value;
            setQuery(value);
            setFilters({ q: value }, { displayedFilters: {} });
          }} />
      </div>
      <p className="text-sm text-muted-foreground">
        {visibleRows.length} hồ sơ{activeView.key !== 'builtin:all' ? ` (lọc từ ${data.length})` : ' trong trang'}
      </p>
    </div>

    <ErrorNotice message={bulkError} />
    {bulkNotice && (
      <p role="status" className="mb-4 rounded-lg border border-teal-200 bg-teal-50 p-3 text-sm text-teal-900">
        {bulkNotice}
      </p>
    )}

    {canManage && selectedLeadIds.length > 0 && (
      <form
        onSubmit={event => void submitBulkProposals(event)}
        className="mb-4 space-y-2 rounded-xl border border-amber-300 bg-amber-50/70 p-3.5 text-xs"
        data-testid="bulk-distribution-proposals-bar"
      >
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold text-amber-950">Đã chọn {selectedLeadIds.length} Lead để đề xuất phân phối</span>
          <Input
            value={bulkReason}
            required
            onChange={e => setBulkReason(e.target.value)}
            placeholder="Lý do phân bổ kiểm toán *"
            className="h-8 w-64 bg-white text-xs"
            data-testid="bulk-distribution-reason-input"
          />
          <Button type="submit" size="sm" className="h-8 text-xs" disabled={bulkBusy} data-testid="bulk-distribution-submit-btn">
            <Send className="mr-1.5 size-3.5" /> {bulkBusy ? 'Đang gửi…' : 'Tạo đề xuất phân phối'}
          </Button>
          <Button type="button" size="sm" variant="ghost" className="h-8 text-xs" disabled={bulkBusy} onClick={() => setSelectedLeadIds([])}>
            Bỏ chọn
          </Button>
        </div>
        {/* Governance invariant: I-03 / DIST-POL-04 — proposals never transfer ownership without recipient acceptance. */}
        <p className="flex items-center gap-1.5 text-[11px] text-amber-900">
          <ShieldAlert className="size-3.5 shrink-0" />
          Đề xuất phân phối hàng loạt không tự động nhận bàn giao hay thay đổi người phụ trách thay Sales.
        </p>
      </form>
    )}

    <DataTable data={visibleRows} bulkActionButtons={false} rowClick="show">
      {canManage && (
        <DataTable.Col label="" disableSort>
          <BulkSelectCell selectedIds={selectedLeadIds} onToggle={toggleLead} />
        </DataTable.Col>
      )}
      <DataTable.Col label="Khách tiềm năng" disableSort><LeadName /></DataTable.Col>
      <DataTable.Col label="Trạng thái công việc" disableSort><LeadStatus /></DataTable.Col>
      <DataTable.Col label="Người phụ trách" disableSort>
        <LeadOwnerCell directory={assigneeDirectory} currentUserId={session.context?.userId} />
      </DataTable.Col>
      <DataTable.Col source="version" label="Phiên bản" disableSort />
      <DataTable.Col label="" disableSort><ArrowUpRight className="size-4 text-muted-foreground" /></DataTable.Col>
    </DataTable>
  </>;
}

export function LeadList() {
  const { session } = useSession();
  const canCreate = NorthStartPermissionProvider.canIntake(session);
  const isReal = workspaceClassification(session) === 'real';
  return <>
    <PageTitle title="Khách tiềm năng" description="Xem các hồ sơ bạn được cấp quyền truy cập."
      action={canCreate && <Button render={<Link to="/leads/create" />} data-testid="lead-create-link"><Plus /> {isReal ? 'Tiếp nhận Lead' : 'Tạo Lead'}</Button>} />
    <List perPage={25} sort={{ field: 'id', order: 'ASC' }} disableBreadcrumb title={false} actions={false} exporter={false} storeKey={false}>
      <SearchableTable />
    </List>
  </>;
}
