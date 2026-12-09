import { useEffect, useRef, useState } from 'react';
import { AlertCircle, Clock, RefreshCw } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { northStart, NorthStartPermissionProvider, useSession } from '@/providers/north-start';

interface AttentionItem {
  obligationId: string;
  revision: number;
  lifecycleState: string;
  effectiveLifecycleState: string;
  deadlineStatus: string;
  dueAt: string | null;
  conversationRef: { sourceSystem: string; nativeConversationId: string; pageId: string | null };
  completeness: string;
  verification: string;
  connectionId?: string;
  receiptId?: string;
  envelopeId?: string;
}

/** Read-only Attention obligations panel; fails closed when disabled or unauthorized. */
export function AttentionReadPanel() {
  const { session, generation } = useSession();
  const canOperate = NorthStartPermissionProvider.canIntake(session);
  const canReconcile = NorthStartPermissionProvider.canManage(session);
  const [items, setItems] = useState<AttentionItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [resolution, setResolution] = useState<{ obligationId: string; eventId: string; reason: string; disposition: 'hold_unknown' | 'recompute_deadline' | 'archive_superseded' } | null>(null);
  const epoch = useRef(0);

  async function load() {
    const token = ++epoch.current;
    setLoading(true);
    setNotice('');
    try {
      const page = await northStart.request<{ items: AttentionItem[] }>('/v1/attention/obligations?limit=25');
      if (token !== epoch.current) return;
      setItems(page.items);
      if (!page.items.length) setNotice('Chưa có nghĩa vụ phản hồi trong phạm vi được phép. Độ đầy đủ: UNKNOWN.');
    } catch (error: any) {
      if (token !== epoch.current) return;
      setItems([]);
      setNotice(error?.status === 404 ? 'Tính năng Attention đang tắt trên máy chủ.' : 'Không thể đọc danh sách Attention trong phạm vi hiện tại.');
    } finally {
      if (token === epoch.current) setLoading(false);
    }
  }

  async function mutate(item: AttentionItem, action: 'archive' | 'reopen', body: Record<string, unknown>) {
    setBusyId(item.obligationId);
    setNotice('');
    try {
      await northStart.request(`/v1/attention/obligations/${encodeURIComponent(item.obligationId)}/${action}`, {
        method: 'POST', body: JSON.stringify({ expectedRevision: item.revision, idempotencyKey: `ui-${action}-${item.obligationId}-${item.revision}`, reason: body.reason ?? `operator-${action}` }),
      });
      await load();
    } catch (error: any) {
      setNotice(error?.status === 409 ? 'Dữ liệu đã thay đổi. Hãy tải lại trước khi xử lý.' : error?.status === 403 ? 'Bạn không có quyền xử lý nghĩa vụ này.' : 'Không thể cập nhật Attention. Trạng thái vẫn được giữ nguyên.');
    } finally { setBusyId(null); }
  }

  async function resolve(item: AttentionItem) {
    if (!resolution || resolution.obligationId !== item.obligationId || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(resolution.eventId.trim()) || !resolution.reason.trim()) {
      setNotice('Cần mã sự kiện đối chiếu và lý do trước khi xác nhận.');
      return;
    }
    setBusyId(item.obligationId);
    try {
      await northStart.request(`/v1/attention/obligations/${encodeURIComponent(item.obligationId)}/resolve-reconciliation`, {
        method: 'POST', body: JSON.stringify({ disposition: resolution.disposition, reconciliationEventId: resolution.eventId.trim(), expectedRevision: item.revision, idempotencyKey: `ui-resolve-${item.obligationId}-${item.revision}-${resolution.disposition}`, reason: resolution.reason.trim() }),
      });
      setResolution(null); await load();
    } catch (error: any) {
      setNotice(error?.status === 409 ? 'Dữ liệu đã thay đổi. Hãy tải lại trước khi xử lý.' : error?.status === 403 ? 'Chỉ quản lý hoặc quản trị viên được xử lý đối chiếu.' : 'Không thể xử lý đối chiếu.');
    } finally { setBusyId(null); }
  }

  useEffect(() => {
    epoch.current++;
    setItems([]);
    setNotice('');
    setResolution(null);
    void load();
    return () => { epoch.current++; };
  }, [generation]);

  return (
    <Card data-testid="attention-read-panel">
      <CardHeader className="flex-row items-center justify-between gap-3">
        <CardTitle className="flex items-center gap-2 text-base"><Clock className="size-4" /> Nghĩa vụ phản hồi (chỉ đọc)</CardTitle>
        <Button size="sm" variant="outline" onClick={() => void load()} disabled={loading}>
          <RefreshCw className={`mr-2 size-4 ${loading ? 'animate-spin' : ''}`} /> Làm mới
        </Button>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-xs text-muted-foreground">Không thay đổi trạng thái Lead (CE-1), không tự động phân bổ và không xác nhận nguồn đã hoàn chỉnh.</p>
        {notice && <p role="status" className="flex items-center gap-2 rounded-lg bg-muted/50 p-3 text-xs text-muted-foreground"><AlertCircle className="size-4 shrink-0" /> {notice}</p>}
        {items.map((item) => (
          <div key={item.obligationId} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3 text-xs">
            <div className="min-w-0">
              <div className="font-medium break-all">{item.conversationRef.sourceSystem} · {item.conversationRef.nativeConversationId}</div>
              <div className="mt-1 text-muted-foreground">Due: {item.dueAt ?? 'UNKNOWN'} · Deadline: {item.deadlineStatus}</div>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge variant="outline">{item.effectiveLifecycleState}</Badge>
              <Badge variant="outline">{item.verification}</Badge>
              <Badge variant="outline">{item.completeness}</Badge>
              {canOperate && item.lifecycleState !== 'ARCHIVED' && <Button size="sm" variant="outline" disabled={busyId === item.obligationId} onClick={() => void mutate(item, 'archive', { reason: 'operator-archive' })}>Lưu trữ</Button>}
              {canOperate && item.lifecycleState === 'ARCHIVED' && <Button size="sm" variant="outline" disabled={busyId === item.obligationId} onClick={() => void mutate(item, 'reopen', { reason: 'operator-reopen' })}>Mở lại</Button>}
              {canReconcile && item.deadlineStatus === 'RECONCILIATION_REQUIRED' && <Button size="sm" variant="outline" disabled={busyId === item.obligationId} onClick={() => setResolution({ obligationId: item.obligationId, eventId: '', reason: '', disposition: 'hold_unknown' })}>Xử lý đối chiếu</Button>}
            </div>
            {resolution?.obligationId === item.obligationId && <div className="mt-3 grid gap-2 rounded-lg bg-muted/50 p-3">
              <label className="text-xs">Cách xử lý đối chiếu<select className="mt-1 w-full rounded border px-2 py-1" value={resolution.disposition} onChange={event => setResolution({ ...resolution, disposition: event.target.value as typeof resolution.disposition })}><option value="hold_unknown">Giữ UNKNOWN</option><option value="recompute_deadline">Tính lại hạn</option><option value="archive_superseded">Lưu trữ đã thay thế</option></select></label>
              <label className="text-xs">Mã sự kiện đối chiếu<input className="mt-1 w-full rounded border px-2 py-1" value={resolution.eventId} onChange={event => setResolution({ ...resolution, eventId: event.target.value })} /></label>
              <label className="text-xs">Lý do<input className="mt-1 w-full rounded border px-2 py-1" value={resolution.reason} onChange={event => setResolution({ ...resolution, reason: event.target.value })} /></label>
              <div className="flex gap-2"><Button size="sm" disabled={busyId === item.obligationId} onClick={() => void resolve(item)}>Xác nhận đối chiếu</Button><Button size="sm" variant="ghost" onClick={() => setResolution(null)}>Hủy</Button></div>
            </div>}
          </div>
        ))}
      </CardContent>
    </Card>
  );
}
