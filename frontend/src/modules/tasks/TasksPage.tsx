import { Fragment, useMemo, useState } from 'react';
import { Link } from 'react-router';
import {
  ArrowUpRight, CalendarClock, CheckCircle2, Clock, LayoutGrid,
  ListChecks, RefreshCw, TableProperties, UserCheck,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ErrorNotice, EmptyState, useRemote } from '@/app/shared';
import { NorthStartPermissionProvider, useSession, workspaceClassification } from '@/providers/north-start';
import { CompactToolbar, PageHeader, StatusChip } from '@/design-system/components';
import { formatWorkItemStatus, stripInlineUuid } from '@/design-system/terminology';
import { resolveAssigneeDisplayName } from '@/modules/crm/assignee-display';
import { useAssigneeDirectory } from '@/modules/crm/use-assignee-directory';
import {
  WorkItemInlineAction,
  type InlineWorkActionKind,
  type WorkQueueItem,
} from './WorkItemInlineAction';
import {
  CompactWorkCard,
  INACTIVE_WORK_STATUSES,
  classifyWorkDue,
  formatWorkDueText,
} from './CompactWorkCard';

type WorkViewTab = 'all' | 'mine' | 'today' | 'overdue' | 'pending' | 'upcoming' | 'completed';

const STATUS_FILTER_OPTIONS: ReadonlyArray<readonly [string, string]> = [
  ['proposed', 'Chờ tiếp nhận'],
  ['accepted', 'Đã tiếp nhận'],
  ['open', 'Đang thực hiện'],
  ['completed', 'Đã hoàn thành'],
  ['rescheduled', 'Đã dời lịch'],
  ['cancelled', 'Đã hủy'],
  ['awaiting-external', 'Chờ phản hồi bên ngoài'],
];

const BOARD_COLUMNS: ReadonlyArray<readonly [string, string]> = [
  ['proposed', 'Chờ tiếp nhận'],
  ['accepted', 'Đã tiếp nhận'],
  ['open', 'Đang thực hiện'],
  ['completed', 'Đã hoàn thành'],
];

const VIEW_TABS: ReadonlyArray<readonly [WorkViewTab, string]> = [
  ['all', 'Tất cả'],
  ['mine', 'Của tôi'],
  ['today', 'Hôm nay'],
  ['overdue', 'Quá hạn'],
  ['pending', 'Chờ tiếp nhận'],
  ['upcoming', 'Sắp tới'],
  ['completed', 'Đã hoàn thành'],
];

export function TasksPage({ board = false }: { readonly board?: boolean }) {
  const { session } = useSession();
  const assigneeDirectory = useAssigneeDirectory();
  const canIntake = NorthStartPermissionProvider.canIntake(session);
  const currentUserId = session.context?.userId;

  const [status, setStatus] = useState('');
  const [viewTab, setViewTab] = useState<WorkViewTab>('all');
  const [displayMode, setDisplayMode] = useState<'table' | 'cards'>('table');
  const [revision, setRevision] = useState(0);
  const [notice, setNotice] = useState('');
  const [activeAction, setActiveAction] = useState<{
    readonly workId: string;
    readonly kind: InlineWorkActionKind;
  } | null>(null);

  const { data, error, loading } = useRemote<{ items?: WorkQueueItem[]; nextCursor?: string }>(
    '/v1/pilot/queue?classification=' +
      workspaceClassification(session) +
      '&limit=100' +
      (status ? '&status=' + encodeURIComponent(status) : ''),
    revision,
  );
  const items = data?.items ?? [];
  const now = useMemo(() => new Date(), [items, revision]);

  const tabCounts = useMemo(() => {
    const counts: Record<WorkViewTab, number> = {
      all: items.length, mine: 0, today: 0, overdue: 0, pending: 0, upcoming: 0, completed: 0,
    };
    for (const item of items) {
      if (currentUserId && (item.actor === currentUserId || item.handoff?.recipientUserId === currentUserId)) counts.mine += 1;
      if (item.status === 'proposed') counts.pending += 1;
      if (item.status === 'completed') counts.completed += 1;
      const dueKind = classifyWorkDue(item, now);
      if (dueKind === 'overdue') counts.overdue += 1;
      if (dueKind === 'today' && !INACTIVE_WORK_STATUSES.has(item.status)) counts.today += 1;
      if (dueKind === 'upcoming' && !INACTIVE_WORK_STATUSES.has(item.status)) counts.upcoming += 1;
    }
    return counts;
  }, [items, currentUserId, now]);

  const filteredItems = useMemo(() => {
    return items.filter(item => {
      if (viewTab === 'all') return true;
      if (viewTab === 'mine') {
        return Boolean(currentUserId && (item.actor === currentUserId || item.handoff?.recipientUserId === currentUserId));
      }
      if (viewTab === 'pending') return item.status === 'proposed';
      if (viewTab === 'completed') return item.status === 'completed';
      const dueKind = classifyWorkDue(item, now);
      if (viewTab === 'overdue') return dueKind === 'overdue';
      if (viewTab === 'today') return dueKind === 'today' && !INACTIVE_WORK_STATUSES.has(item.status);
      if (viewTab === 'upcoming') return dueKind === 'upcoming' && !INACTIVE_WORK_STATUSES.has(item.status);
      return true;
    });
  }, [items, viewTab, currentUserId, now]);

  function toggleInlineAction(workId: string, kind: InlineWorkActionKind) {
    setNotice('');
    setActiveAction(prev => (prev && prev.workId === workId && prev.kind === kind ? null : { workId, kind }));
  }

  function handleActionCompleted(message: string) {
    setActiveAction(null);
    setNotice(message);
    setRevision(v => v + 1);
  }

  function renderRowActions(item: WorkQueueItem) {
    const active = !INACTIVE_WORK_STATUSES.has(item.status);
    const canAcceptThis =
      canIntake &&
      item.status === 'proposed' &&
      Boolean(currentUserId && (item.actor === currentUserId || item.handoff?.recipientUserId === currentUserId));
    const canActOnThis = canIntake && active && item.status !== 'proposed';

    return (
      <div className="flex flex-wrap items-center justify-end gap-1">
        {canAcceptThis && (
          <Button type="button" size="sm" className="h-7 px-2 text-xs" onClick={() => toggleInlineAction(item.id, 'accept')} data-testid={`task-accept-btn-${item.id}`}>
            <UserCheck className="mr-1 size-3.5" aria-hidden="true" /> Tiếp nhận
          </Button>
        )}
        {canActOnThis && (
          <>
            <Button type="button" size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => toggleInlineAction(item.id, 'complete')} data-testid={`task-complete-btn-${item.id}`}>
              <CheckCircle2 className="mr-1 size-3.5 text-emerald-700" aria-hidden="true" /> Hoàn thành
            </Button>
            <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => toggleInlineAction(item.id, 'reschedule')} data-testid={`task-reschedule-btn-${item.id}`}>
              <CalendarClock className="mr-1 size-3.5" aria-hidden="true" /> Dời lịch
            </Button>
          </>
        )}
        <Button size="sm" variant="ghost" className="h-7 px-2 text-xs text-primary" render={<Link to={`/leads/${encodeURIComponent(item.leadId)}/show`} />}>
          Mở hồ sơ <ArrowUpRight className="ml-0.5 size-3.5" aria-hidden="true" />
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-4" data-testid="tasks-work-center">
      {!board && (
        <PageHeader
          eyebrow="Vận hành hằng ngày"
          title="Trung tâm công việc"
          description="Theo dõi hạn xử lý, tiếp nhận bàn giao và hoàn thành công việc chăm sóc khách hàng ngay tại chỗ với lịch sử kiểm toán đầy đủ."
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-lg border border-border/80 bg-muted/30 p-0.5" role="group" aria-label="Chế độ hiển thị công việc">
                <Button type="button" size="sm" variant={displayMode === 'table' ? 'default' : 'ghost'} className="h-7 px-2.5 text-xs" onClick={() => setDisplayMode('table')}>
                  <TableProperties className="mr-1.5 size-3.5" aria-hidden="true" /> Bảng vận hành
                </Button>
                <Button type="button" size="sm" variant={displayMode === 'cards' ? 'default' : 'ghost'} className="h-7 px-2.5 text-xs" onClick={() => setDisplayMode('cards')}>
                  <LayoutGrid className="mr-1.5 size-3.5" aria-hidden="true" /> Thẻ gọn
                </Button>
              </div>
              <Button type="button" size="sm" variant="outline" onClick={() => setRevision(v => v + 1)}>
                <RefreshCw className="mr-1.5 size-3.5" aria-hidden="true" /> Làm mới
              </Button>
            </div>
          }
        />
      )}

      <ErrorNotice message={error} />
      {notice && (
        <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-sm text-emerald-900">
          {notice}
        </p>
      )}

      <CompactToolbar ariaLabel="Bộ lọc công việc">
        {!board ? (
          <div className="flex flex-wrap items-center gap-1" role="tablist" aria-label="Phân loại công việc">
            {VIEW_TABS.map(([key, label]) => {
              const selected = viewTab === key;
              const count = tabCounts[key];
              return (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => setViewTab(key)}
                  className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors ${
                    selected ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted/70 hover:text-foreground'
                  }`}
                >
                  <span>{label}</span>
                  <span
                    className={`rounded-full px-1.5 text-[11px] tabular-nums ${
                      selected ? 'bg-white/20 text-primary-foreground' : key === 'overdue' && count > 0 ? 'bg-rose-100 text-rose-800' : 'bg-muted text-muted-foreground'
                    }`}
                  >
                    {count}
                  </span>
                </button>
              );
            })}
          </div>
        ) : (
          <p className="text-xs font-medium text-muted-foreground">
            {loading ? 'Đang tải danh sách công việc…' : `${filteredItems.length} công việc theo trạng thái`}
          </p>
        )}

        <select
          aria-label="Lọc trạng thái công việc"
          className="h-8 rounded-md border border-border bg-background px-2.5 text-xs"
          value={status}
          onChange={e => setStatus(e.target.value)}
        >
          <option value="">Tất cả trạng thái</option>
          {STATUS_FILTER_OPTIONS.map(([val, label]) => (
            <option key={val} value={val}>{label}</option>
          ))}
        </select>
      </CompactToolbar>

      {board ? (
        <div className="grid items-start gap-3.5 md:grid-cols-2 xl:grid-cols-4">
          {BOARD_COLUMNS.map(([key, title]) => {
            const colItems = filteredItems.filter(w => w.status === key);
            return (
              <section key={key} className="min-w-0 rounded-xl border border-border/80 bg-muted/30 p-3">
                <div className="mb-3 flex items-center justify-between gap-2">
                  <h2 className="text-sm font-semibold text-foreground">{title}</h2>
                  <span className="rounded-full bg-background px-2 py-0.5 text-xs font-medium tabular-nums text-muted-foreground">
                    {colItems.length}
                  </span>
                </div>
                <div className="space-y-2.5">
                  {colItems.map(item => (
                    <CompactWorkCard
                      key={item.id}
                      item={item}
                      dueKind={classifyWorkDue(item, now)}
                      assigneeName={resolveAssigneeDisplayName(item.actor, assigneeDirectory, { currentUserId })}
                      actions={renderRowActions(item)}
                      inlinePanel={
                        activeAction?.workId === item.id ? (
                          <WorkItemInlineAction item={item} action={activeAction.kind} onCancel={() => setActiveAction(null)} onCompleted={handleActionCompleted} />
                        ) : null
                      }
                    />
                  ))}
                  {colItems.length === 0 && <p className="py-5 text-center text-xs text-muted-foreground">Chưa có công việc</p>}
                </div>
              </section>
            );
          })}
        </div>
      ) : filteredItems.length === 0 ? (
        <EmptyState title={loading ? 'Đang tải danh sách công việc…' : 'Chưa có công việc trong bộ lọc hiện tại'}>
          <ListChecks className="mx-auto my-3 size-7 text-primary/70" aria-hidden="true" />
          Mở một hồ sơ khách tiềm năng để lên lịch bước theo dõi tiếp theo hoặc chuyển sang tab bộ lọc khác.
        </EmptyState>
      ) : displayMode === 'table' ? (
        <div className="overflow-x-auto rounded-xl border border-border/80 bg-card">
          <table className="w-full min-w-[760px] border-collapse text-left text-sm" aria-label="Bảng vận hành công việc">
            <thead>
              <tr className="border-b border-border/80 bg-muted/35 text-xs font-medium text-muted-foreground">
                <th scope="col" className="px-3.5 py-2.5">Công việc</th>
                <th scope="col" className="px-3 py-2.5">Khách hàng / Hồ sơ</th>
                <th scope="col" className="px-3 py-2.5">Hạn xử lý</th>
                <th scope="col" className="px-3 py-2.5">Trạng thái</th>
                <th scope="col" className="px-3 py-2.5">Người phụ trách</th>
                <th scope="col" className="px-3.5 py-2.5 text-right">Thao tác trực tiếp</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/70">
              {filteredItems.map(item => {
                const statusMeta = formatWorkItemStatus(item.status);
                const dueKind = classifyWorkDue(item, now);
                const assigneeName = resolveAssigneeDisplayName(item.actor, assigneeDirectory, { currentUserId });
                const isExpanded = activeAction?.workId === item.id;
                return (
                  <Fragment key={item.id}>
                    <tr className={dueKind === 'overdue' ? 'bg-rose-50/40 hover:bg-rose-50/70' : 'hover:bg-muted/25'}>
                      <td className="max-w-xs px-3.5 py-2.5 align-middle font-medium text-foreground">
                        <p className="line-clamp-2 leading-5">{stripInlineUuid(item.action)}</p>
                      </td>
                      <td className="px-3 py-2.5 align-middle">
                        <Link to={`/leads/${encodeURIComponent(item.leadId)}/show`} className="font-medium text-primary hover:underline">
                          {item.lead?.displayName ?? 'Hồ sơ khách tiềm năng'}
                        </Link>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 align-middle text-xs">
                        <span className={dueKind === 'overdue' ? 'inline-flex items-center gap-1 font-semibold text-rose-700' : dueKind === 'today' ? 'inline-flex items-center gap-1 font-medium text-amber-800' : 'inline-flex items-center gap-1 text-muted-foreground'}>
                          <Clock className="size-3 shrink-0" aria-hidden="true" />
                          <span>{formatWorkDueText(item.dueAt)}</span>
                          {dueKind === 'overdue' && <span className="rounded bg-rose-100 px-1.5 py-0.5 text-[10px] font-semibold text-rose-800">Quá hạn</span>}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 align-middle">
                        <StatusChip label={statusMeta.label} tone={statusMeta.tone} />
                      </td>
                      <td className="px-3 py-2.5 align-middle text-xs text-foreground">{assigneeName}</td>
                      <td className="px-3.5 py-2.5 align-middle text-right">{renderRowActions(item)}</td>
                    </tr>
                    {isExpanded && activeAction && (
                      <tr>
                        <td colSpan={6} className="bg-muted/15 px-3.5 py-3">
                          <WorkItemInlineAction item={item} action={activeAction.kind} onCancel={() => setActiveAction(null)} onCompleted={handleActionCompleted} />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {filteredItems.map(item => (
            <CompactWorkCard
              key={item.id}
              item={item}
              dueKind={classifyWorkDue(item, now)}
              assigneeName={resolveAssigneeDisplayName(item.actor, assigneeDirectory, { currentUserId })}
              actions={renderRowActions(item)}
              inlinePanel={
                activeAction?.workId === item.id ? (
                  <WorkItemInlineAction item={item} action={activeAction.kind} onCancel={() => setActiveAction(null)} onCompleted={handleActionCompleted} />
                ) : null
              }
            />
          ))}
        </div>
      )}

      <p className="text-xs text-muted-foreground">
        {data?.nextCursor
          ? 'Còn công việc ở trang sau (hiển thị tối đa 100 mục gần nhất).'
          : `Hiển thị ${filteredItems.length} công việc trong phạm vi quyền truy cập hiện tại.`}
      </p>
    </div>
  );
}
