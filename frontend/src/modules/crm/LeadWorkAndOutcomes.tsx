import { CheckCircle2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { EmptyState } from '@/app/shared';
import { StatusChip } from '@/design-system/components';
import { formatOutcomeLabel, formatWorkItemStatus, stripInlineUuid } from '@/design-system/terminology';
import type { LeadDetail } from '@/providers/north-start';
import { resolveAssigneeDisplayName, type AuthorizedAssigneeEntry } from './assignee-display';

export function LeadOutcomesCard({
  outcomes,
  owner,
  assignees,
  onCorrect,
}: {
  readonly outcomes: LeadDetail['outcomes'];
  readonly owner: boolean;
  readonly assignees: ReadonlyMap<string, AuthorizedAssigneeEntry>;
  readonly onCorrect: (outcomeId: string) => void;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Kết quả tư vấn</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {outcomes.length ? (
          outcomes.map(o => {
            const outMeta = formatOutcomeLabel(o.value);
            return (
              <div key={o.id} className="rounded-lg border border-border/80 p-3.5">
                <div className="flex items-center justify-between gap-3">
                  <StatusChip label={outMeta.label} tone={outMeta.tone} />
                  <Button size="sm" variant="ghost" disabled={!owner} onClick={() => onCorrect(o.id)}>
                    Đính chính
                  </Button>
                </div>
                <p className="mt-2 text-sm">{o.reason}</p>
                <p className="mt-1.5 text-xs text-muted-foreground">
                  {resolveAssigneeDisplayName(o.actor, assignees)} · {o.timestamp} · {o.assertionStatus ?? 'nhân sự ghi nhận'}
                </p>
              </div>
            );
          })
        ) : (
          <p className="text-sm text-muted-foreground">
            Chưa ghi nhận kết quả. Đánh dấu Thành công không tự động xác minh doanh thu thực thu.
          </p>
        )}
      </CardContent>
    </Card>
  );
}

export function LeadWorkItemsList({
  workItems,
  owner,
  currentUserId,
  onAccept,
  onComplete,
  onReschedule,
  onReopen,
}: {
  readonly workItems: LeadDetail['workItems'];
  readonly owner: boolean;
  readonly currentUserId?: string;
  readonly onAccept: (workId: string) => void;
  readonly onComplete: (workId: string) => void;
  readonly onReschedule: (workId: string) => void;
  readonly onReopen: (workId: string) => void;
}) {
  if (!workItems.length) {
    return (
      <EmptyState title="Chưa có công việc">
        Tạo bước tiếp theo rõ ràng, kèm lý do và thời hạn nếu đã biết.
      </EmptyState>
    );
  }

  return (
    <div className="space-y-3">
      {workItems.map(w => {
        const workStatus = formatWorkItemStatus(w.status);
        const closed = ['completed', 'cancelled', 'rescheduled'].includes(w.status);
        return (
          <Card key={w.id}>
            <CardHeader className="pb-2">
              <div className="flex items-start justify-between gap-3">
                <CardTitle className="text-base leading-6">{stripInlineUuid(w.action)}</CardTitle>
                <StatusChip label={workStatus.label} tone={workStatus.tone} />
              </div>
            </CardHeader>
            <CardContent>
              <p className="mb-3 text-xs text-muted-foreground">
                Hạn xử lý: {w.dueAt ? new Date(w.dueAt).toLocaleString('vi-VN') : 'Chưa đặt hạn'} · Bằng chứng: {w.completionEvidence}
              </p>
              <div className="flex flex-wrap gap-2">
                {w.status === 'proposed' && w.actor === currentUserId && (
                  <Button size="sm" onClick={() => onAccept(w.id)}>
                    <CheckCircle2 className="mr-1.5 size-3.5" aria-hidden="true" /> Nhận bàn giao
                  </Button>
                )}
                <Button size="sm" variant="outline" disabled={!owner || closed} onClick={() => onComplete(w.id)}>
                  Hoàn thành
                </Button>
                <Button size="sm" variant="outline" disabled={!owner || closed} onClick={() => onReschedule(w.id)}>
                  Dời lịch
                </Button>
                <Button size="sm" variant="ghost" disabled={!owner || w.status !== 'completed'} onClick={() => onReopen(w.id)}>
                  Mở kế tiếp
                </Button>
              </div>
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}
