import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { Clock } from 'lucide-react';
import { StatusChip } from '@/design-system/components';
import { formatWorkItemStatus, stripInlineUuid } from '@/design-system/terminology';
import type { WorkQueueItem } from './WorkItemInlineAction';

export const INACTIVE_WORK_STATUSES = new Set(['completed', 'cancelled', 'rescheduled']);

function isSameLocalDay(timestamp: number, now: Date): boolean {
  const target = new Date(timestamp);
  return (
    target.getFullYear() === now.getFullYear() &&
    target.getMonth() === now.getMonth() &&
    target.getDate() === now.getDate()
  );
}

export function classifyWorkDue(item: WorkQueueItem, now: Date): 'overdue' | 'today' | 'upcoming' | 'none' {
  if (!item.dueAt) return 'none';
  const parsed = Date.parse(item.dueAt);
  if (!Number.isFinite(parsed)) return 'none';
  const active = !INACTIVE_WORK_STATUSES.has(item.status);
  if (active && parsed < now.getTime()) return 'overdue';
  if (isSameLocalDay(parsed, now)) return 'today';
  if (parsed > now.getTime()) return 'upcoming';
  return 'none';
}

export function formatWorkDueText(dueAt?: string): string {
  if (!dueAt || !Number.isFinite(Date.parse(dueAt))) return 'Chưa đặt hạn';
  return new Date(dueAt).toLocaleString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function CompactWorkCard({
  item,
  dueKind,
  assigneeName,
  actions,
  inlinePanel,
}: {
  readonly item: WorkQueueItem;
  readonly dueKind: 'overdue' | 'today' | 'upcoming' | 'none';
  readonly assigneeName: string;
  readonly actions: ReactNode;
  readonly inlinePanel: ReactNode;
}) {
  const statusMeta = formatWorkItemStatus(item.status);
  return (
    <article
      className={`space-y-2.5 rounded-xl border bg-card p-3.5 text-sm ${
        dueKind === 'overdue' ? 'border-rose-200 bg-rose-50/25' : 'border-border/80'
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <Link
            to={`/leads/${encodeURIComponent(item.leadId)}/show`}
            className="text-xs font-medium text-primary hover:underline"
          >
            {item.lead?.displayName ?? 'Hồ sơ khách tiềm năng'}
          </Link>
          <h3 className="mt-0.5 text-sm font-semibold leading-5 text-foreground">{stripInlineUuid(item.action)}</h3>
        </div>
        <StatusChip label={statusMeta.label} tone={statusMeta.tone} />
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <span className={dueKind === 'overdue' ? 'inline-flex items-center gap-1 font-semibold text-rose-700' : 'inline-flex items-center gap-1'}>
          <Clock className="size-3" aria-hidden="true" />
          {formatWorkDueText(item.dueAt)}
          {dueKind === 'overdue' && ' · Quá hạn'}
        </span>
        <span>
          Phụ trách: <strong className="font-medium text-foreground">{assigneeName}</strong>
        </span>
      </div>
      <div className="border-t border-border/60 pt-2">{actions}</div>
      {inlinePanel}
    </article>
  );
}
