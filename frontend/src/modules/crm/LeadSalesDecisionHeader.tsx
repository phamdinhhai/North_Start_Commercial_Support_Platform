import { Clock } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { StatusChip } from '@/design-system/components';
import { formatLeadStatus, formatUnavailableState, stripInlineUuid } from '@/design-system/terminology';
import type { LeadDetail } from '@/providers/north-start';
import { resolveAssigneeDisplayName, type AuthorizedAssigneeEntry } from './assignee-display';

const activeStatuses = new Set(['proposed', 'accepted', 'open', 'awaiting-external']);

function renderDue(value?: string) {
  if (!value || !Number.isFinite(Date.parse(value))) {
    return <span className="text-muted-foreground">Chưa đặt hạn</span>;
  }
  const timestamp = Date.parse(value);
  const overdue = timestamp < Date.now();
  return (
    <span className={overdue ? 'inline-flex items-center gap-1 font-semibold text-rose-700' : 'inline-flex items-center gap-1'}>
      <Clock className="size-3.5 shrink-0" aria-hidden="true" />
      <time dateTime={value}>
        {new Date(timestamp).toLocaleString('vi-VN', {
          day: '2-digit',
          month: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
        })}
      </time>
      {overdue && (
        <span className="rounded bg-rose-100 px-1.5 py-0.5 text-[10px] font-semibold text-rose-800">
          Quá hạn
        </span>
      )}
    </span>
  );
}

export function LeadSalesDecisionHeader({
  detail,
  assignees,
  userId,
  onOpenWork,
  onOpenHistory,
}: {
  readonly detail: LeadDetail;
  readonly assignees: ReadonlyMap<string, AuthorizedAssigneeEntry>;
  readonly userId?: string;
  readonly onOpenWork: () => void;
  readonly onOpenHistory: () => void;
}) {
  const supersededWork = new Set(detail.workItems.map(work => work.supersedesWorkId));
  const pendingWork = detail.workItems
    .filter(work => activeStatuses.has(work.status) && !supersededWork.has(work.id))
    .sort((left, right) => (Date.parse(left.dueAt ?? '') || Infinity) - (Date.parse(right.dueAt ?? '') || Infinity));
  const nextWork = pendingWork.find(work => work.actor === userId) ?? pendingWork[0];
  const leadStatus = formatLeadStatus(detail.lead.status);

  return (
    <section
      className="mb-5 rounded-xl border border-border/80 bg-card px-4 py-3.5"
      aria-label="Tóm tắt xử lý hồ sơ"
      data-testid="lead-sales-decision-header"
    >
      <dl className="grid gap-4 text-sm sm:grid-cols-2 xl:grid-cols-5">
        <div className="min-w-0">
          <dt className="text-xs font-medium text-muted-foreground">Người phụ trách</dt>
          <dd className="mt-1 break-words font-medium text-foreground">
            {resolveAssigneeDisplayName(detail.lead.owner, assignees, {
              emptyLabel: formatUnavailableState('unassigned'),
              currentUserId: userId,
            })}
          </dd>
        </div>
        <div className="min-w-0">
          <dt className="text-xs font-medium text-muted-foreground">Trạng thái hồ sơ</dt>
          <dd className="mt-1">
            <StatusChip label={leadStatus.label} tone={leadStatus.tone} />
          </dd>
        </div>
        <div className="min-w-0">
          <dt className="text-xs font-medium text-muted-foreground">Công việc tiếp theo</dt>
          <dd className="mt-1 break-words">
            {nextWork ? (
              <Button
                type="button"
                variant="link"
                onClick={onOpenWork}
                className="h-auto whitespace-normal p-0 text-left text-sm font-medium text-primary"
              >
                {stripInlineUuid(nextWork.action)}
              </Button>
            ) : (
              <span className="text-muted-foreground">Chưa có công việc mở</span>
            )}
          </dd>
        </div>
        <div className="min-w-0">
          <dt className="text-xs font-medium text-muted-foreground">Hạn xử lý</dt>
          <dd className="mt-1 text-sm">{renderDue(nextWork?.dueAt)}</dd>
        </div>
        <div className="min-w-0">
          <dt className="text-xs font-medium text-muted-foreground">Bằng chứng nguồn</dt>
          <dd className="mt-1">
            {detail.sourceEnvelopeId ? (
              <Button type="button" variant="link" onClick={onOpenHistory} className="h-auto p-0 text-sm">
                Xem bằng chứng
              </Button>
            ) : (
              <span className="text-muted-foreground">{formatUnavailableState('no_records')}</span>
            )}
          </dd>
        </div>
      </dl>
    </section>
  );
}
