import { useState, type FormEvent } from 'react';
import { ArrowRightLeft, History, PauseCircle, Sparkles } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { EmptyState, ErrorNotice, useRemote } from '@/app/shared';
import { StatusChip } from '@/design-system/components';
import { labelStatus } from '@/modules/operations/business-labels';
import { northStart, useSession } from '@/providers/north-start';
import type {
  HandoffLifecycleItem,
  LeadAssignmentHistoryItem,
  LeadNurtureItem,
} from '@/api/governance-commercial-types';

interface Props {
  readonly leadId: string;
  readonly canMutate: boolean;
}

export function LeadHandoffLifecyclePanel({ leadId, canMutate }: Props) {
  const { session } = useSession();
  const canProposeHandoff = session.context?.role === 'admin' || session.context?.role === 'manager';
  const [rev, setRev] = useState(0);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [handoffStatus, setHandoffStatus] = useState<HandoffLifecycleItem['status']>('accepted');
  const [feedbackNote, setFeedbackNote] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const handoffs = useRemote<{ items: HandoffLifecycleItem[] }>(
    `/v1/governance/leads/${encodeURIComponent(leadId)}/handoffs`,
    rev,
  );
  const history = useRemote<{ items: LeadAssignmentHistoryItem[] }>(
    `/v1/execution/leads/${encodeURIComponent(leadId)}/assignment-history`,
    rev,
  );
  const nurtures = useRemote<{ items: LeadNurtureItem[] }>(
    `/v1/execution/nurture?leadId=${encodeURIComponent(leadId)}&limit=10`,
    rev,
  );

  async function run(id: string, fn: () => Promise<void>, ok: string) {
    setBusyId(id);
    setError('');
    setNotice('');
    try {
      await fn();
      setNotice(ok);
      setRev(v => v + 1);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Không thể ghi nhận vòng đời bàn giao/chăm sóc.');
    } finally {
      setBusyId(null);
    }
  }

  const handoffItems = handoffs.data?.items ?? [];
  const assignItems = history.data?.items ?? [];
  const nurtureItems = nurtures.data?.items ?? [];
  // P3 fix: group append-only handoff events by handoffId and inspect ONLY the latest event per handoffId
  const latestByHandoff = new Map<string, HandoffLifecycleItem>();
  for (const ev of handoffItems) {
    const prev = latestByHandoff.get(ev.handoffId);
    if (!prev || ev.recordedAt > prev.recordedAt) {
      latestByHandoff.set(ev.handoffId, ev);
    }
  }
  const latestProposed = [...latestByHandoff.values()]
    .sort((a, b) => b.recordedAt.localeCompare(a.recordedAt))
    .find(h => h.status === 'proposed' || h.status === 'info_requested');
  const needsReason = handoffStatus === 'info_requested' || handoffStatus === 'rejected' || handoffStatus === 'returned';

  function submitHandoffEvent(e: FormEvent) {
    e.preventDefault();
    void run('handoff-ev', async () => {
      const actionMap: Record<string, string> = { accepted: 'accept', info_requested: 'request_info', returned: 'return', rejected: 'reject' };
      const transitionBody = {
        action: actionMap[handoffStatus] ?? 'accept',
        ...(needsReason ? { reasonCode: 'insufficient_context' } : {}),
        ...(feedbackNote.trim() ? { feedbackNote: feedbackNote.trim() } : {}),
      };
      if (!latestProposed) {
        if (!canProposeHandoff) {
          throw new Error('Chỉ Quản lý hoặc Quản trị viên mới có quyền khởi tạo đề xuất bàn giao mới.');
        }
        const hfId = `hf-${leadId.slice(0, 8)}-${Date.now()}`;
        await northStart.request(`/v1/governance/leads/${encodeURIComponent(leadId)}/handoffs`, {
          method: 'POST',
          redirectOnForbidden: false,
          body: JSON.stringify({ handoffId: hfId, expiresAt: new Date(Date.now() + 24 * 3600 * 1000).toISOString() }),
        });
        if (handoffStatus !== 'proposed') {
          await northStart.request(`/v1/governance/leads/${encodeURIComponent(leadId)}/handoffs/${encodeURIComponent(hfId)}/transition`, {
            method: 'POST',
            redirectOnForbidden: false,
            body: JSON.stringify(transitionBody),
          });
        }
      } else {
        await northStart.request(`/v1/governance/leads/${encodeURIComponent(leadId)}/handoffs/${encodeURIComponent(latestProposed.handoffId)}/transition`, {
          method: 'POST',
          redirectOnForbidden: false,
          body: JSON.stringify(transitionBody),
        });
      }
      setFeedbackNote('');
    }, 'Đã ghi nhận sự kiện bàn giao.');
  }

  return (
    <Card data-testid="lead-handoff-lifecycle-panel">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-sm">
          <ArrowRightLeft className="size-4 text-[#2457D6]" aria-hidden="true" />
          Bàn giao, Lịch sử phụ trách &amp; Nuôi dưỡng
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4 text-xs">
        <ErrorNotice message={error || handoffs.error || history.error || nurtures.error} />
        {notice && <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-2.5 text-emerald-900">{notice}</p>}

        {canMutate && (Boolean(latestProposed) || canProposeHandoff) ? (
          <form onSubmit={submitHandoffEvent} className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/20 p-2.5">
            <select value={handoffStatus} onChange={e => setHandoffStatus(e.target.value as HandoffLifecycleItem['status'])} className="h-8 rounded-md border bg-background px-2 text-xs" data-testid="handoff-status-select">
              <option value="accepted">Xác nhận nhận bàn giao</option>
              <option value="info_requested">Yêu cầu bổ sung thông tin</option>
              <option value="returned">Trả lại bàn giao</option>
              <option value="rejected">Từ chối bàn giao</option>
            </select>
            <Input value={feedbackNote} onChange={e => setFeedbackNote(e.target.value)} placeholder="Phản hồi / ghi chú bàn giao…" className="h-8 min-w-[180px] flex-1 text-xs" data-testid="handoff-note-input" />
            <Button type="submit" size="sm" disabled={busyId === 'handoff-ev'} data-testid="handoff-record-submit">Ghi nhận bàn giao</Button>
          </form>
        ) : canMutate ? (
          <p className="rounded-lg border border-dashed border-border p-2.5 text-muted-foreground" data-testid="handoff-awaiting-proposal">
            Chưa có đề xuất bàn giao đang chờ phản hồi từ Quản lý cho hồ sơ Lead này.
          </p>
        ) : null}

        {handoffItems.length > 0 && (
          <div className="space-y-1.5">
            <p className="font-semibold text-[#17233B]">Nhật ký bàn giao ({handoffItems.length})</p>
            {handoffItems.slice(0, 5).map(h => (
              <div key={h.id} className="flex flex-wrap items-center justify-between gap-2 rounded border border-border/70 px-2.5 py-1.5" data-testid={`handoff-event-${h.id}`}>
                <span>{h.feedbackNote || h.reasonCode || h.handoffId}</span>
                <StatusChip label={labelStatus(h.status)} tone={h.status === 'accepted' ? 'success' : h.status === 'rejected' ? 'danger' : 'info'} dot={false} />
              </div>
            ))}
          </div>
        )}

        <div className="space-y-2 border-t border-border/70 pt-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="flex items-center gap-1.5 font-semibold text-[#17233B]">
              <Sparkles className="size-3.5 text-teal-700" aria-hidden="true" /> Nuôi dưỡng dài hạn
            </p>
            {canMutate && (
              <Button
                type="button" size="sm" variant="outline" disabled={busyId === 'nurture-enroll'} data-testid="lead-nurture-enroll-btn"
                onClick={() => void run('nurture-enroll', async () => {
                  await northStart.request('/v1/execution/nurture', {
                    method: 'POST', redirectOnForbidden: false,
                    body: JSON.stringify({ leadId, disposition: 'nurture_active', frequencyCapPerWeek: 2 }),
                  });
                }, 'Đã đưa Lead vào chương trình nuôi dưỡng nội bộ (chỉ tạo nhắc việc, không tự gửi tin ngoài).')}
              >
                + Bật nuôi dưỡng
              </Button>
            )}
          </div>
          {nurtureItems.length === 0 ? (
            <EmptyState title="Chưa bật nuôi dưỡng dài hạn">Khi khách hẹn cân nhắc sau, bật nuôi dưỡng để tự động dừng ngay khi khách phản hồi hoặc từ chối.</EmptyState>
          ) : (
            nurtureItems.map(n => (
              <div key={n.id} className="flex flex-wrap items-center justify-between gap-2 rounded border border-border/70 px-2.5 py-2" data-testid={`nurture-row-${n.id}`}>
                <div>
                  <Badge variant="outline">{labelStatus(n.disposition)}</Badge>
                  <span className="ml-2 text-muted-foreground">Giới hạn {n.frequencyCapPerWeek} lần/tuần{n.stopReason ? ` · ${n.stopReason}` : ''}</span>
                </div>
                {canMutate && !n.disposition.startsWith('stopped_') && (
                  <Button
                    type="button" size="sm" variant="outline" disabled={busyId === n.id} data-testid={`nurture-stop-reply-${n.id}`}
                    onClick={() => void run(n.id, async () => {
                      await northStart.request(`/v1/execution/nurture/${encodeURIComponent(n.id)}/trigger`, {
                        method: 'POST', redirectOnForbidden: false, body: JSON.stringify({ customerReplied: true }),
                      });
                    }, 'Đã dừng nuôi dưỡng ngay lập tức vì khách hàng đã phản hồi.')}
                  >
                    <PauseCircle className="mr-1 size-3.5" aria-hidden="true" /> Dừng (Khách đã phản hồi)
                  </Button>
                )}
              </div>
            ))
          )}
        </div>

        {assignItems.length > 0 && (
          <div className="space-y-1.5 border-t border-border/70 pt-3">
            <p className="flex items-center gap-1.5 font-semibold text-[#17233B]">
              <History className="size-3.5 text-muted-foreground" aria-hidden="true" /> Lịch sử phân công &amp; thu hồi ({assignItems.length})
            </p>
            {assignItems.slice(0, 5).map(a => (
              <div key={a.id} className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
                <span><strong>{labelStatus(a.actionKind)}</strong>: {a.reason}</span>
                <span>{a.recordedAt.slice(0, 10)}</span>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
