import { Briefcase, Clock } from 'lucide-react';
import { Link } from 'react-router';
import { StatusChip } from '@/design-system/components';
import { formatLeadStatus, formatStageLabel, formatWorkItemStatus } from '@/design-system/terminology';

interface DealLike {
  readonly id?: string;
  readonly dealId?: string;
  readonly title: string;
  readonly stageKey?: string | null;
}

interface TaskLike {
  readonly id?: string;
  readonly action?: string;
  readonly status?: string;
  readonly actorDisplayName?: string;
  readonly leadId?: string;
}

interface LeadLike {
  readonly leadId: string;
  readonly status?: string;
}

export function Customer360DealsTab({ deals }: { readonly deals: readonly DealLike[] }) {
  return (
    <div className="space-y-3 pt-2 text-xs">
      {deals.length === 0 ? (
        <p className="text-muted-foreground">Chưa có cơ hội bán hàng gắn với khách hàng này.</p>
      ) : (
        deals.map((deal) => (
          <div key={deal.id ?? deal.dealId ?? deal.title} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border p-3">
            <div className="space-y-0.5">
              <p className="flex items-center gap-1.5 font-semibold text-[#17233B]"><Briefcase className="size-3.5 text-[#2457D6]" /> {deal.title}</p>
              <p className="text-muted-foreground">Giai đoạn: {formatStageLabel(deal.stageKey ?? undefined)}</p>
            </div>
            <Link to="/pipeline" className="font-medium text-[#2457D6] hover:underline">Mở Tiến độ bán hàng →</Link>
          </div>
        ))
      )}
    </div>
  );
}

export function Customer360TasksTab({
  tasks,
  leadById,
}: {
  readonly tasks: readonly TaskLike[];
  readonly leadById: ReadonlyMap<string, LeadLike>;
}) {
  return (
    <div className="space-y-2 pt-2 text-xs">
      {tasks.length === 0 ? (
        <p className="text-muted-foreground">Chưa có công việc nào gắn với khách hàng này.</p>
      ) : (
        tasks.map((t, idx) => {
          const st = formatWorkItemStatus(t.status);
          const matchedLead = t.leadId ? leadById.get(t.leadId) : undefined;
          const leadStatus = matchedLead?.status ? formatLeadStatus(matchedLead.status) : null;
          return (
            <div key={t.id ?? idx} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border p-3">
              <div>
                <p className="font-semibold text-[#17233B]">{t.action || 'Công việc theo dõi'}</p>
                <p className="mt-0.5 flex items-center gap-1.5 text-muted-foreground"><Clock className="size-3" /> {t.actorDisplayName || 'Nhân sự phụ trách'}{leadStatus && <span>· Lead: {leadStatus.label}</span>}</p>
              </div>
              <StatusChip label={st.label} tone={st.tone} dot={false} />
            </div>
          );
        })
      )}
    </div>
  );
}
