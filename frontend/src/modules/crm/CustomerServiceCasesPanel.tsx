import { useState, type FormEvent } from 'react';
import { CheckCircle2, LifeBuoy, MessageSquareReply, RotateCcw } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { EmptyState, ErrorNotice, useRemote } from '@/app/shared';
import { StatusChip } from '@/design-system/components';
import { labelStatus } from '@/modules/operations/business-labels';
import { northStart } from '@/providers/north-start';
import type { ServiceCaseItem } from '@/api/governance-commercial-types';

interface Props {
  readonly customerId: string;
  readonly canEdit: boolean;
}

export function CustomerServiceCasesPanel({ customerId, canEdit }: Props) {
  const [rev, setRev] = useState(0);
  const [title, setTitle] = useState('');
  const [severity, setSeverity] = useState<'low' | 'normal' | 'high' | 'critical'>('normal');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const res = useRemote<{ items: ServiceCaseItem[] }>(
    canEdit ? `/v1/commercial/service-cases?customerId=${encodeURIComponent(customerId)}&limit=30` : null,
    rev,
  );
  const items = res.data?.items ?? [];

  async function run(id: string, fn: () => Promise<void>, ok: string) {
    setBusyId(id);
    setError('');
    setNotice('');
    try {
      await fn();
      setNotice(ok);
      setRev(v => v + 1);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Không thể cập nhật hồ sơ hỗ trợ.');
    } finally {
      setBusyId(null);
    }
  }

  function submitCreate(e: FormEvent) {
    e.preventDefault();
    if (!title.trim()) return;
    void run('create', async () => {
      await northStart.request('/v1/commercial/service-cases', {
        method: 'POST',
        redirectOnForbidden: false,
        body: JSON.stringify({ customerId, title: title.trim(), severity }),
      });
      setTitle('');
    }, 'Đã mở hồ sơ hỗ trợ sau bán (tự động tách biệt SLA phản hồi & SLA xử lý xong).');
  }

  if (!canEdit) {
    return (
      <div className="pt-2 text-xs" data-testid="c360-service-cases-panel">
        <EmptyState title="Giới hạn quyền xem hồ sơ hỗ trợ sau bán">
          Tài khoản hiện tại chỉ có quyền xem hồ sơ tổng quan — cần quyền Sales hoặc Quản lý để truy cập và xử lý hồ sơ hỗ trợ.
        </EmptyState>
      </div>
    );
  }

  return (
    <div className="space-y-3 pt-2 text-xs" data-testid="c360-service-cases-panel">
      <ErrorNotice message={error || res.error} />
      {notice && <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-2.5 text-emerald-900">{notice}</p>}

      {canEdit && (
        <form onSubmit={submitCreate} className="grid gap-2.5 rounded-lg border border-border bg-muted/20 p-3 sm:grid-cols-4">
          <div className="grid gap-1 sm:col-span-2">
            <Label htmlFor="sc-title" className="text-xs">Tiêu đề yêu cầu hỗ trợ *</Label>
            <Input id="sc-title" required value={title} onChange={e => setTitle(e.target.value)} placeholder="VD: Hỗ trợ đổi lịch học / khiếu nại dịch vụ" data-testid="sc-title-input" />
          </div>
          <div className="grid gap-1">
            <Label htmlFor="sc-sev" className="text-xs">Mức độ</Label>
            <select id="sc-sev" value={severity} onChange={e => setSeverity(e.target.value as typeof severity)} className="h-9 rounded-md border bg-background px-2">
              <option value="low">Thấp</option>
              <option value="normal">Bình thường</option>
              <option value="high">Cao</option>
              <option value="critical">Khẩn cấp</option>
            </select>
          </div>
          <div className="flex items-end">
            <Button type="submit" size="sm" className="w-full" disabled={busyId === 'create'} data-testid="sc-create-submit">
              <LifeBuoy className="mr-1.5 size-3.5" aria-hidden="true" /> Mở hồ sơ hỗ trợ
            </Button>
          </div>
        </form>
      )}

      {res.loading && !items.length ? (
        <p className="text-muted-foreground">Đang tải danh sách hồ sơ hỗ trợ…</p>
      ) : items.length === 0 ? (
        <EmptyState title="Chưa có hồ sơ hỗ trợ sau bán">
          Mở hồ sơ hỗ trợ khi khách hàng cần bảo hành, đổi lịch hoặc khiếu nại (không tạo nhầm Lead bán hàng mới).
        </EmptyState>
      ) : (
        <div className="space-y-2.5">
          {items.map(sc => (
            <div key={sc.id} className="space-y-2 rounded-lg border border-border p-3" data-testid={`service-case-${sc.id}`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-[#17233B]">{sc.title}</span>
                  <Badge variant="outline">{labelStatus(sc.severity)}</Badge>
                  {sc.reopenCount > 0 && <Badge variant="secondary">Mở lại: {sc.reopenCount} lần</Badge>}
                </div>
                <StatusChip
                  label={labelStatus(sc.status)}
                  tone={sc.status === 'resolved' || sc.status === 'closed' ? 'success' : sc.status === 'reopened' ? 'danger' : 'warning'}
                  dot={false}
                />
              </div>
              <div className="flex flex-wrap gap-3 text-[11px] text-muted-foreground">
                <span>SLA Phản hồi: <strong>{sc.responseSlaSatisfiedAt ? 'Đã đạt' : 'Chưa phản hồi'}</strong></span>
                <span>SLA Xử lý xong: <strong>{sc.resolvedAt ? 'Đã giải quyết' : 'Đang mở'}</strong></span>
                {sc.resolutionNote && <span>Kết quả: {sc.resolutionNote}</span>}
              </div>
              {canEdit && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {!sc.responseSlaSatisfiedAt && sc.status !== 'resolved' && sc.status !== 'closed' && (
                    <Button
                      type="button" size="sm" variant="outline" disabled={busyId === sc.id} data-testid={`sc-reply-${sc.id}`}
                      onClick={() => void run(sc.id, async () => {
                        await northStart.request(`/v1/commercial/service-cases/${encodeURIComponent(sc.id)}/events`, {
                          method: 'POST', redirectOnForbidden: false, body: JSON.stringify({ type: 'human_first_reply' }),
                        });
                      }, 'Đã ghi nhận phản hồi đầu tiên (đạt SLA phản hồi, SLA xử lý vẫn mở).')}
                    >
                      <MessageSquareReply className="mr-1 size-3.5" aria-hidden="true" /> Ghi nhận phản hồi đầu
                    </Button>
                  )}
                  {sc.status !== 'resolved' && sc.status !== 'closed' && (
                    <Button
                      type="button" size="sm" disabled={busyId === sc.id} data-testid={`sc-resolve-${sc.id}`}
                      onClick={() => void run(sc.id, async () => {
                        await northStart.request(`/v1/commercial/service-cases/${encodeURIComponent(sc.id)}/events`, {
                          method: 'POST', redirectOnForbidden: false, body: JSON.stringify({ type: 'resolve_issue', resolutionNote: 'Đã xử lý xong yêu cầu khách hàng' }),
                        });
                      }, 'Đã hoàn tất xử lý hồ sơ hỗ trợ.')}
                    >
                      <CheckCircle2 className="mr-1 size-3.5" aria-hidden="true" /> Giải quyết xong
                    </Button>
                  )}
                  {(sc.status === 'resolved' || sc.status === 'closed') && (
                    <Button
                      type="button" size="sm" variant="outline" disabled={busyId === sc.id} data-testid={`sc-reopen-${sc.id}`}
                      onClick={() => void run(sc.id, async () => {
                        await northStart.request(`/v1/commercial/service-cases/${encodeURIComponent(sc.id)}/events`, {
                          method: 'POST', redirectOnForbidden: false, body: JSON.stringify({ type: 'reopen_after_failed_fix' }),
                        });
                      }, 'Đã mở lại hồ sơ hỗ trợ để tiếp tục xử lý.')}
                    >
                      <RotateCcw className="mr-1 size-3.5" aria-hidden="true" /> Mở lại
                    </Button>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
