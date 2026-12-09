import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { StatusBadge } from '@/app/shared';
import type { LeadDetail } from '@/providers/north-start';
import { resolveAssigneeDisplayName, type AuthorizedAssigneeEntry } from './assignee-display';

const activeStatuses = new Set(['proposed', 'accepted', 'open', 'awaiting-external']);

function dueLabel(value?: string) {
  if (!value || !Number.isFinite(Date.parse(value))) return 'Chưa có hạn';
  return <time dateTime={value}>{new Date(value).toLocaleString('vi-VN')}</time>;
}

export function LeadSalesDecisionHeader({
  detail, assignees, userId, onOpenWork, onOpenHistory,
}: {
  detail: LeadDetail;
  assignees: ReadonlyMap<string, AuthorizedAssigneeEntry>;
  userId?: string;
  onOpenWork: () => void;
  onOpenHistory: () => void;
}) {
  const supersededWork = new Set(detail.workItems.map(work => work.supersedesWorkId));
  const pendingWork = detail.workItems
    .filter(work => activeStatuses.has(work.status) && !supersededWork.has(work.id))
    .sort((left, right) => (Date.parse(left.dueAt ?? '') || Infinity) - (Date.parse(right.dueAt ?? '') || Infinity));
  const nextWork = pendingWork.find(work => work.actor === userId) ?? pendingWork[0];

  return <Card className="mb-6 border-teal-200" data-testid="lead-sales-decision-header">
    <CardContent className="p-4">
      <h2 className="mb-3 text-sm font-semibold">Xử lý hồ sơ</h2>
      <dl className="grid gap-4 text-sm sm:grid-cols-2 xl:grid-cols-5">
        <div>
          <dt className="text-xs text-muted-foreground">Ai phụ trách?</dt>
          <dd className="mt-1 break-words font-medium">{resolveAssigneeDisplayName(detail.lead.owner, assignees, { currentUserId: userId })}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Hồ sơ ở trạng thái nào?</dt>
          <dd className="mt-1"><StatusBadge value={detail.lead.status} /></dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Cần làm gì tiếp theo?</dt>
          <dd className="mt-1 break-words">
            {nextWork ? <Button type="button" variant="link" onClick={onOpenWork} className="h-auto whitespace-normal p-0 text-left">{nextWork.action}</Button> : 'Chưa có công việc mở'}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Khi nào đến hạn?</dt>
          <dd className="mt-1">{dueLabel(nextWork?.dueAt)}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Có bằng chứng nguồn nào?</dt>
          <dd className="mt-1">
            {detail.sourceEnvelopeId ? <Button type="button" variant="link" onClick={onOpenHistory} className="h-auto p-0">Xem bằng chứng</Button> : 'Chưa xác định (UNKNOWN)'}
          </dd>
        </div>
      </dl>
    </CardContent>
  </Card>;
}
