import { useEffect, useState, type FormEvent } from 'react';
import { CheckCircle2, Clock, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { ErrorNotice } from '@/app/shared';
import { northStart, useSession, type LeadDetail } from '@/providers/north-start';
import { stripInlineUuid } from '@/design-system/terminology';

export type InlineWorkActionKind = 'accept' | 'complete' | 'reschedule';

export interface WorkQueueItem {
  readonly id: string;
  readonly leadId: string;
  readonly action: string;
  readonly status: string;
  readonly actor: string;
  readonly dueAt?: string;
  readonly recordedAt?: string;
  readonly completionEvidence?: string;
  readonly lead?: { readonly status?: string; readonly displayName?: string };
  readonly handoff?: { readonly recipientUserId?: string };
}

const ACTION_TITLES: Readonly<Record<InlineWorkActionKind, string>> = {
  accept: 'Tiếp nhận bàn giao công việc',
  complete: 'Ghi nhận hoàn thành công việc',
  reschedule: 'Dời lịch xử lý công việc',
};

export function WorkItemInlineAction({
  item,
  action,
  onCancel,
  onCompleted,
}: {
  readonly item: WorkQueueItem;
  readonly action: InlineWorkActionKind;
  readonly onCancel: () => void;
  readonly onCompleted: (message: string) => void;
}) {
  const { session } = useSession();
  const [operationKey] = useState(() => crypto.randomUUID());
  const [leadDetail, setLeadDetail] = useState<LeadDetail | null>(null);
  const [loadingLead, setLoadingLead] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [submitError, setSubmitError] = useState('');
  const [busy, setBusy] = useState(false);

  const [reason, setReason] = useState('');
  const [declaration, setDeclaration] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [dueAt, setDueAt] = useState(() => {
    if (!item.dueAt || !Number.isFinite(Date.parse(item.dueAt))) return '';
    const d = new Date(item.dueAt);
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  });

  useEffect(() => {
    let alive = true;
    const controller = new AbortController();
    setLoadingLead(true);
    setLoadError('');
    northStart
      .request<LeadDetail>(`/v1/pilot/leads/${encodeURIComponent(item.leadId)}`, {
        signal: controller.signal,
        redirectOnForbidden: false,
      })
      .then(detail => {
        if (alive) setLeadDetail(detail);
      })
      .catch((cause: any) => {
        if (!alive || cause?.name === 'AbortError') return;
        setLoadError(
          cause?.status === 403
            ? 'Bạn không có quyền truy cập hồ sơ này để thực hiện thao tác.'
            : cause?.message || 'Không thể tải phiên bản hồ sơ hiện tại.',
        );
      })
      .finally(() => {
        if (alive) setLoadingLead(false);
      });
    return () => {
      alive = false;
      controller.abort();
    };
  }, [item.leadId]);

  const userId = session.context?.userId;
  const role = session.context?.role ?? '';
  const isOwner = Boolean(leadDetail && leadDetail.lead.owner === userId && ['admin', 'manager', 'sales'].includes(role));
  const canAccept = item.status === 'proposed' && (item.actor === userId || item.handoff?.recipientUserId === userId);
  const canSubmit = !loadingLead && !loadError && Boolean(leadDetail) && (action === 'accept' ? canAccept : isOwner);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!leadDetail || !canSubmit || busy) return;
    setBusy(true);
    setSubmitError('');
    try {
      if (action === 'accept') {
        await northStart.command(
          item.leadId,
          leadDetail.version,
          '/commands/accept',
          { workId: item.id, reason: reason.trim() },
          operationKey,
        );
        onCompleted(`Đã tiếp nhận công việc "${stripInlineUuid(item.action)}".`);
      } else if (action === 'complete') {
        await northStart.command(
          item.leadId,
          leadDetail.version,
          `/next-actions/${encodeURIComponent(item.id)}/complete`,
          { evidence: 'declared', declaration: declaration.trim(), confirmed },
          operationKey,
        );
        onCompleted(`Đã ghi nhận hoàn thành công việc "${stripInlineUuid(item.action)}".`);
      } else {
        await northStart.command(
          item.leadId,
          leadDetail.version,
          `/next-actions/${encodeURIComponent(item.id)}/reschedule`,
          { newDueAt: new Date(dueAt).toISOString(), reason: reason.trim() },
          operationKey,
        );
        onCompleted(`Đã dời lịch công việc "${stripInlineUuid(item.action)}".`);
      }
    } catch (cause: any) {
      setSubmitError(
        cause?.status === 409
          ? 'Hồ sơ vừa được cập nhật ở nơi khác. Vui lòng đóng, làm mới danh sách và kiểm tra lại.'
          : cause?.status === 403
            ? 'Chỉ nhân sự được phân quyền phụ trách hồ sơ này mới được ghi nhận thao tác.'
            : cause?.message || 'Không thể ghi nhận thao tác công việc.',
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className="rounded-lg border border-primary/25 bg-primary/[0.03] p-3.5 text-sm"
      data-testid={`work-inline-action-${action}-${item.id}`}
    >
      <div className="mb-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 font-medium text-foreground">
          {action === 'reschedule' ? (
            <Clock className="size-4 text-primary" aria-hidden="true" />
          ) : (
            <CheckCircle2 className="size-4 text-primary" aria-hidden="true" />
          )}
          <span>{ACTION_TITLES[action]}</span>
        </div>
        <Button type="button" size="sm" variant="ghost" className="h-7 px-2" disabled={busy} onClick={onCancel}>
          <X className="size-3.5" aria-hidden="true" />
          <span className="sr-only">Đóng</span>
        </Button>
      </div>

      <ErrorNotice message={loadError || submitError} />

      {loadingLead ? (
        <p className="text-xs text-muted-foreground">Đang xác thực phiên bản hồ sơ…</p>
      ) : !canSubmit && !loadError ? (
        <p className="text-xs text-amber-800">
          {action === 'accept'
            ? 'Chỉ người được bàn giao mới có thể xác nhận tiếp nhận công việc này.'
            : 'Chỉ người phụ trách hồ sơ hiện tại mới có thể hoàn thành hoặc dời lịch công việc này.'}
        </p>
      ) : (
        <form onSubmit={event => void handleSubmit(event)} className="space-y-3">
          {action === 'complete' ? (
            <>
              <div className="grid gap-1.5">
                <Label htmlFor={`inline-declaration-${item.id}`} className="text-xs">
                  Bằng chứng / Tuyên bố hoàn thành *
                </Label>
                <Textarea
                  id={`inline-declaration-${item.id}`}
                  required
                  rows={2}
                  maxLength={2000}
                  value={declaration}
                  onChange={e => setDeclaration(e.target.value)}
                  placeholder="Ghi ngắn gọn kết quả đã thực hiện với khách hàng…"
                  className="bg-background text-sm"
                />
              </div>
              <label className="flex items-start gap-2 text-xs text-muted-foreground">
                <input
                  type="checkbox"
                  required
                  checked={confirmed}
                  onChange={e => setConfirmed(e.target.checked)}
                  className="mt-0.5"
                />
                <span>Tôi xác nhận đây là tuyên bố hoàn thành của mình, không phải bằng chứng hệ thống tự quan sát.</span>
              </label>
            </>
          ) : (
            <>
              {action === 'reschedule' && (
                <div className="grid gap-1.5 sm:max-w-xs">
                  <Label htmlFor={`inline-due-${item.id}`} className="text-xs">
                    Thời hạn mới *
                  </Label>
                  <Input
                    id={`inline-due-${item.id}`}
                    type="datetime-local"
                    required
                    value={dueAt}
                    onChange={e => setDueAt(e.target.value)}
                    className="h-9 bg-background text-sm"
                  />
                </div>
              )}
              <div className="grid gap-1.5">
                <Label htmlFor={`inline-reason-${item.id}`} className="text-xs">
                  Lý do ghi nhận *
                </Label>
                <Input
                  id={`inline-reason-${item.id}`}
                  required
                  maxLength={2000}
                  value={reason}
                  onChange={e => setReason(e.target.value)}
                  placeholder={action === 'accept' ? 'VD: Tiếp nhận chăm sóc khách hàng' : 'VD: Khách hẹn gọi lại vào sáng mai'}
                  className="h-9 bg-background text-sm"
                />
              </div>
            </>
          )}

          <div className="flex flex-wrap items-center justify-end gap-2">
            <Button type="button" size="sm" variant="outline" disabled={busy} onClick={onCancel}>
              Hủy
            </Button>
            <Button type="submit" size="sm" disabled={busy || !canSubmit}>
              {busy ? 'Đang ghi…' : 'Xác nhận'}
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}
