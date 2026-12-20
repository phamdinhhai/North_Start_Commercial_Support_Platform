import { useState, type FormEvent } from 'react';
import { AlertTriangle, CheckCircle2, Clock } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { EmptyState, ErrorNotice, useRemote } from '@/app/shared';
import { StatusChip } from '@/design-system/components';
import { formatShortCode } from '@/design-system/terminology';
import { labelExceptionSource, labelRole, labelStatus } from '@/modules/operations/business-labels';
import { northStart } from '@/providers/north-start';
import type { OperationalExceptionItem } from '@/api/governance-commercial-types';

const SEVERITY_TONE: Record<OperationalExceptionItem['severity'], 'info' | 'warning' | 'danger'> = {
  info: 'info',
  warning: 'warning',
  critical: 'danger',
};

const EXCEPTION_SOURCES = [
  ['assignment', 'Bàn giao / phân công quá hạn'],
  ['sla', 'Nguy cơ vi phạm SLA phản hồi'],
  ['identity', 'Xung đột trùng lặp định danh'],
  ['payment', 'Sai lệch chứng từ thanh toán'],
  ['source_sync', 'Lỗi đồng bộ nguồn dữ liệu'],
  ['onboarding', 'Trễ bàn giao triển khai'],
  ['workflow', 'Sự cố quy trình vận hành'],
] as const;

export function OperationalExceptionsTab() {
  const [statusFilter, setStatusFilter] = useState<'open' | 'deferred' | 'resolved' | 'all'>('open');
  const [rev, setRev] = useState(0);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [showCreate, setShowCreate] = useState(false);
  const [sourceKind, setSourceKind] = useState<string>('assignment');
  const [severity, setSeverity] = useState<'info' | 'warning' | 'critical'>('warning');
  const [sourceEntityId, setSourceEntityId] = useState('');
  const [summary, setSummary] = useState('');

  const url = statusFilter === 'all' ? '/v1/governance/exceptions?limit=50' : `/v1/governance/exceptions?status=${statusFilter}&limit=50`;
  const res = useRemote<{ items: OperationalExceptionItem[] }>(url, rev);
  const items = res.data?.items ?? [];

  async function raiseException(e: FormEvent) {
    e.preventDefault();
    if (!sourceEntityId.trim() || !summary.trim()) return;
    setBusyId('create');
    setError('');
    setNotice('');
    try {
      await northStart.request('/v1/governance/exceptions', {
        method: 'POST',
        redirectOnForbidden: false,
        body: JSON.stringify({
          sourceKind,
          severity,
          sourceEntityId: sourceEntityId.trim(),
          summary: summary.trim(),
        }),
      });
      setSourceEntityId('');
      setSummary('');
      setShowCreate(false);
      setNotice('Đã ghi nhận ngoại lệ vận hành vào hàng đợi quản lý.');
      setRev(v => v + 1);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Không thể tạo ngoại lệ.');
    } finally {
      setBusyId(null);
    }
  }

  async function updateException(id: string, status: 'deferred' | 'resolved') {
    setBusyId(id);
    setError('');
    setNotice('');
    try {
      const refText = (notes[id] ?? '').trim() || `ui-resolved:${id.slice(0, 8)}`;
      const tomorrow = new Date(Date.now() + 24 * 3600 * 1000).toISOString();
      await northStart.request(`/v1/governance/exceptions/${encodeURIComponent(id)}/transition`, {
        method: 'POST',
        redirectOnForbidden: false,
        body: JSON.stringify(
          status === 'resolved'
            ? { status, resolutionEventRef: refText }
            : { status, cooldownUntil: tomorrow },
        ),
      });
      setNotice(status === 'resolved' ? 'Đã đóng ngoại lệ kèm mã chứng cứ xử lý.' : 'Đã tạm hoãn ngoại lệ 24 giờ.');
      setRev(v => v + 1);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Không thể cập nhật trạng thái ngoại lệ.');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-4" data-testid="ops-exceptions-tab">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1.5">
          {([
            ['open', 'Đang mở'],
            ['deferred', 'Đang tạm hoãn'],
            ['resolved', 'Đã xử lý'],
            ['all', 'Tất cả'],
          ] as const).map(([val, label]) => (
            <Button key={val} type="button" size="sm" variant={statusFilter === val ? 'default' : 'outline'} onClick={() => setStatusFilter(val)}>
              {label}
            </Button>
          ))}
        </div>
        <Button type="button" size="sm" variant="outline" onClick={() => setShowCreate(v => !v)} data-testid="exceptions-toggle-create">
          {showCreate ? 'Đóng biểu mẫu' : '+ Ghi nhận ngoại lệ'}
        </Button>
      </div>

      <ErrorNotice message={error || res.error} />
      {notice && <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-900">{notice}</p>}

      {showCreate && (
        <Card>
          <CardHeader><CardTitle className="text-sm">Ghi nhận ngoại lệ vận hành mới</CardTitle></CardHeader>
          <CardContent>
            <form onSubmit={e => void raiseException(e)} className="grid gap-3 text-xs sm:grid-cols-3">
              <div className="grid gap-1">
                <Label htmlFor="ex-kind">Nguồn ngoại lệ</Label>
                <select id="ex-kind" value={sourceKind} onChange={e => setSourceKind(e.target.value)} className="h-9 rounded-md border bg-background px-2">
                  {EXCEPTION_SOURCES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                </select>
              </div>
              <div className="grid gap-1">
                <Label htmlFor="ex-sev">Mức độ nghiêm trọng</Label>
                <select id="ex-sev" value={severity} onChange={e => setSeverity(e.target.value as typeof severity)} className="h-9 rounded-md border bg-background px-2">
                  <option value="info">Thông tin</option>
                  <option value="warning">Cảnh báo</option>
                  <option value="critical">Khẩn cấp</option>
                </select>
              </div>
              <div className="grid gap-1">
                <Label htmlFor="ex-eid">Mã đối tượng *</Label>
                <Input id="ex-eid" required value={sourceEntityId} onChange={e => setSourceEntityId(e.target.value)} placeholder="ID hồ sơ liên quan" data-testid="ex-entity-id-input" />
              </div>
              <div className="grid gap-1 sm:col-span-3">
                <Label htmlFor="ex-summary">Mô tả sự cố &amp; bằng chứng *</Label>
                <Input id="ex-summary" required value={summary} onChange={e => setSummary(e.target.value)} placeholder="VD: Bàn giao quá 4 giờ chưa có nhân sự tiếp nhận" data-testid="ex-summary-input" />
              </div>
              <div className="flex justify-end sm:col-span-3">
                <Button type="submit" size="sm" disabled={busyId === 'create'} data-testid="exceptions-submit-create">Lưu ngoại lệ</Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      {res.loading && !items.length ? (
        <p className="text-xs text-muted-foreground">Đang tải danh sách ngoại lệ vận hành…</p>
      ) : items.length === 0 ? (
        <EmptyState title="Không có ngoại lệ vận hành tồn đọng">
          Các sự cố bàn giao quá hạn, sai lệch thanh toán hoặc xung đột định danh sẽ tập trung về đây để quản lý xử lý có kiểm toán.
        </EmptyState>
      ) : (
        <div className="space-y-3" data-testid="exceptions-list">
          {items.map(ex => (
            <Card key={ex.id} data-testid={`exception-card-${ex.id}`}>
              <CardContent className="space-y-3 pt-4 text-xs">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <AlertTriangle className="size-3.5 text-amber-600" aria-hidden="true" />
                      <span className="font-semibold text-[#17233B]">{ex.summary}</span>
                      <Badge variant="outline">{labelExceptionSource(ex.sourceKind)} · {formatShortCode(ex.sourceEntityId)}</Badge>
                    </div>
                    <p className="text-muted-foreground">Phụ trách: {labelRole(ex.assignedOwnerRole)} · {labelStatus(ex.status)}</p>
                  </div>
                  <StatusChip label={labelStatus(ex.severity)} tone={SEVERITY_TONE[ex.severity]} dot={false} />
                </div>

                {ex.status !== 'resolved' && (
                  <div className="flex flex-wrap items-center gap-2 border-t border-border/70 pt-3">
                    <Input
                      value={notes[ex.id] ?? ''}
                      onChange={e => setNotes(prev => ({ ...prev, [ex.id]: e.target.value }))}
                      placeholder="Mã bằng chứng / sự kiện xác nhận xử lý…"
                      className="h-8 min-w-[200px] flex-1 text-xs"
                      data-testid={`exception-note-${ex.id}`}
                    />
                    <Button type="button" size="sm" variant="outline" disabled={busyId === ex.id} onClick={() => void updateException(ex.id, 'deferred')}>
                      <Clock className="mr-1 size-3.5" aria-hidden="true" /> Hoãn 24h
                    </Button>
                    <Button type="button" size="sm" disabled={busyId === ex.id} onClick={() => void updateException(ex.id, 'resolved')} data-testid={`exception-resolve-${ex.id}`}>
                      <CheckCircle2 className="mr-1 size-3.5" aria-hidden="true" /> Đánh dấu đã xử lý
                    </Button>
                  </div>
                )}

                {ex.resolutionEventRef && (
                  <p className="border-t border-border/60 pt-2 text-[11px] text-muted-foreground">
                    Mã xác nhận xử lý: {ex.resolutionEventRef}
                  </p>
                )}
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
