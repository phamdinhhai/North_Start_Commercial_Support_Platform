import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, ArrowUpRight, Clock, RefreshCw } from 'lucide-react';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { StatusChip } from '@/design-system/components';
import { formatShortCode, type SemanticTone } from '@/design-system/terminology';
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
  customerDisplayName?: string | null;
  pageName?: string | null;
  nativeChannel?: string | null;
  assigneeName?: string | null;
  waitingMinutes?: number | null;
}

function formatWaitingDuration(minutes?: number | null): string | null {
  if (typeof minutes !== 'number' || !Number.isFinite(minutes) || minutes < 0) return null;
  if (minutes < 60) return `Chờ ${minutes} phút`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `Chờ ${hours} giờ ${minutes % 60 > 0 ? `${minutes % 60} phút` : ''}`.trim();
  const days = Math.floor(hours / 24);
  return `Chờ ${days} ngày${hours % 24 > 0 ? ` ${hours % 24} giờ` : ''}`;
}

function formatNativeChannel(channel?: string | null, fallbackSource?: string): string {
  const key = (channel ?? '').trim().toLowerCase();
  if (key.includes('tiktok')) return 'TikTok';
  if (key.includes('facebook') || key.includes('messenger')) return 'Facebook';
  if (key.includes('zalo')) return 'Zalo';
  if (key.includes('instagram')) return 'Instagram';
  if (key) return channel!;
  return fallbackSource === 'pancake' ? 'Pancake' : (fallbackSource ?? 'Chưa rõ kênh');
}

function formatState(state: string): { readonly label: string; readonly tone: SemanticTone } {
  switch (state) {
    case 'BREACHING': return { label: 'Quá hạn phản hồi', tone: 'danger' };
    case 'OPEN_SCHEDULED': return { label: 'Đang theo dõi', tone: 'info' };
    case 'OPEN_UNSCHEDULED': return { label: 'Chưa có lịch hạn', tone: 'warning' };
    case 'CLOSED_HUMAN':
    case 'CLOSED': return { label: 'Đã phản hồi', tone: 'success' };
    case 'CLOSED_ARCHIVED':
    case 'ARCHIVED': return { label: 'Đã lưu trữ nội bộ', tone: 'neutral' };
    default: return { label: 'Chưa xác định', tone: 'neutral' };
  }
}

function formatDeadline(status: string): string {
  switch (status) {
    case 'POLICY_UNCONFIGURED': return 'Chưa cấu hình chính sách SLA';
    case 'NOT_APPLICABLE': return 'Không áp dụng hạn';
    case 'CHRONOLOGY_UNKNOWN': return 'Thiếu mốc thời gian nguồn';
    case 'RECONCILIATION_REQUIRED': return 'Cần đối chiếu thủ công';
    case 'ON_TRACK': return 'Trong hạn SLA';
    case 'BREACHING': return 'Đã quá hạn SLA';
    default: return 'Chưa xác định';
  }
}

/** Attention obligations SLA queue; archive/reopen are workspace-internal and never mutate external channels. */
export function AttentionReadPanel() {
  const { session, generation } = useSession();
  const canOperate = NorthStartPermissionProvider.canIntake(session);
  const canReconcile = NorthStartPermissionProvider.canManage(session);
  const [items, setItems] = useState<AttentionItem[]>([]);
  const [filter, setFilter] = useState<'all' | 'open' | 'closed'>('open');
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
      if (!page.items.length) setNotice('Chưa có nghĩa vụ phản hồi trong phạm vi được phép.');
    } catch (error: any) {
      if (token !== epoch.current) return;
      setItems([]);
      setNotice(error?.status === 404 ? 'Tính năng theo dõi phản hồi SLA đang tắt trên máy chủ.' : 'Không thể đọc hàng đợi phản hồi trong phạm vi hiện tại.');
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
      setNotice(error?.status === 409 ? 'Dữ liệu đã thay đổi. Hãy tải lại trước khi xử lý.' : error?.status === 403 ? 'Bạn không có quyền xử lý nghĩa vụ này.' : 'Không thể cập nhật trạng thái nội bộ.');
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

  const filteredItems = useMemo(() => {
    if (filter === 'all') return items;
    if (filter === 'open') {
      return items.filter((i) => !['CLOSED_HUMAN', 'CLOSED', 'CLOSED_ARCHIVED', 'ARCHIVED'].includes(i.effectiveLifecycleState));
    }
    return items.filter((i) => ['CLOSED_HUMAN', 'CLOSED', 'CLOSED_ARCHIVED', 'ARCHIVED'].includes(i.effectiveLifecycleState));
  }, [items, filter]);

  return (
    <Card data-testid="attention-read-panel">
      <CardHeader className="flex-row flex-wrap items-center justify-between gap-3 pb-3">
        <div>
          <CardTitle className="flex items-center gap-2 text-base"><Clock className="size-4" /> Hàng đợi theo dõi phản hồi SLA</CardTitle>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Lưu trữ nội bộ chỉ ẩn khỏi hàng đợi North Start, không ghi ngược lên Pancake hay thay đổi trạng thái Lead.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-lg border bg-muted/40 p-0.5 text-xs" role="group" aria-label="Lọc hàng đợi phản hồi">
            {([['open', 'Đang mở'], ['closed', 'Đã đóng'], ['all', `Tất cả (${items.length})`]] as const).map(([key, label]) => (
              <button
                key={key}
                type="button"
                aria-pressed={filter === key}
                onClick={() => setFilter(key)}
                className={`rounded-md px-2.5 py-1 font-medium transition-colors ${filter === key ? 'bg-card text-foreground shadow-2xs' : 'text-muted-foreground hover:text-foreground'}`}
              >
                {label}
              </button>
            ))}
          </div>
          <Button size="sm" variant="outline" onClick={() => void load()} disabled={loading}>
            <RefreshCw className={`mr-1.5 size-3.5 ${loading ? 'animate-spin' : ''}`} /> Làm mới
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-2.5">
        {notice && <p role="status" className="flex items-center gap-2 rounded-lg bg-muted/50 p-3 text-xs text-muted-foreground"><AlertCircle className="size-4 shrink-0" /> {notice}</p>}
        {!loading && filteredItems.length === 0 && !notice && (
          <p className="rounded-lg border border-dashed p-5 text-center text-xs text-muted-foreground">
            Không có nghĩa vụ phản hồi nào trong bộ lọc hiện tại.
          </p>
        )}
        {filteredItems.map((item) => {
          const st = formatState(item.effectiveLifecycleState);
          const customerLabel = item.customerDisplayName?.trim() || 'Khách chưa định danh';
          const channelLabel = formatNativeChannel(item.nativeChannel, item.conversationRef.sourceSystem);
          const waitingLabel = formatWaitingDuration(item.waitingMinutes);
          return (
            <div key={item.obligationId} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border px-3.5 py-2.5 text-xs" data-testid={`attention-row-${item.obligationId}`}>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-foreground">{customerLabel}</span>
                  {item.pageName && <span className="text-muted-foreground">· {item.pageName}</span>}
                  <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-foreground">{channelLabel}</span>
                  <StatusChip label={st.label} tone={st.tone} />
                  {waitingLabel && <span className="font-medium text-amber-800 tabular-nums">{waitingLabel}</span>}
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-muted-foreground">
                  <span>{formatDeadline(item.deadlineStatus)}</span>
                  <span>· Hạn: {item.dueAt ? new Date(item.dueAt).toLocaleString('vi-VN') : 'Chưa đặt hạn'}</span>
                  {item.assigneeName && <span>· Phụ trách: <strong className="font-medium text-foreground">{item.assigneeName}</strong></span>}
                </div>
                <details className="mt-1 text-[11px] text-muted-foreground">
                  <summary className="cursor-pointer hover:text-foreground">Mã kỹ thuật ({formatShortCode(item.conversationRef.nativeConversationId)})</summary>
                  <p className="mt-0.5 break-all font-mono text-[10px]">
                    Conversation: {item.conversationRef.nativeConversationId}{item.conversationRef.pageId ? ` · Page: ${item.conversationRef.pageId}` : ''}
                  </p>
                </details>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <Link
                  to={`/inbox?conversationId=${encodeURIComponent(item.conversationRef.nativeConversationId)}`}
                  className="inline-flex h-7 items-center gap-1 rounded-md border px-2.5 text-xs font-medium text-foreground hover:bg-muted"
                >
                  Mở hội thoại <ArrowUpRight className="size-3" aria-hidden="true" />
                </Link>
                {canOperate && item.lifecycleState !== 'ARCHIVED' && (
                  <Button size="sm" variant="outline" className="h-7 text-xs" disabled={busyId === item.obligationId} onClick={() => void mutate(item, 'archive', { reason: 'operator-archive' })}>
                    Lưu trữ nội bộ
                  </Button>
                )}
                {canOperate && item.lifecycleState === 'ARCHIVED' && (
                  <Button size="sm" variant="outline" className="h-7 text-xs" disabled={busyId === item.obligationId} onClick={() => void mutate(item, 'reopen', { reason: 'operator-reopen' })}>
                    Mở lại
                  </Button>
                )}
                {canReconcile && item.deadlineStatus === 'RECONCILIATION_REQUIRED' && (
                  <Button size="sm" variant="outline" className="h-7 text-xs" disabled={busyId === item.obligationId} onClick={() => setResolution({ obligationId: item.obligationId, eventId: '', reason: '', disposition: 'hold_unknown' })}>
                    Xử lý đối chiếu
                  </Button>
                )}
              </div>
              {resolution?.obligationId === item.obligationId && (
                <div className="mt-2 grid w-full gap-2 rounded-lg bg-muted/50 p-3">
                  <label className="text-xs">Cách xử lý đối chiếu<select className="mt-1 w-full rounded border px-2 py-1" value={resolution.disposition} onChange={event => setResolution({ ...resolution, disposition: event.target.value as typeof resolution.disposition })}><option value="hold_unknown">Giữ chưa xác định</option><option value="recompute_deadline">Tính lại hạn</option><option value="archive_superseded">Lưu trữ đã thay thế</option></select></label>
                  <label className="text-xs">Mã sự kiện đối chiếu<input className="mt-1 w-full rounded border px-2 py-1" value={resolution.eventId} onChange={event => setResolution({ ...resolution, eventId: event.target.value })} /></label>
                  <label className="text-xs">Lý do<input className="mt-1 w-full rounded border px-2 py-1" value={resolution.reason} onChange={event => setResolution({ ...resolution, reason: event.target.value })} /></label>
                  <div className="flex gap-2"><Button size="sm" disabled={busyId === item.obligationId} onClick={() => void resolve(item)}>Xác nhận đối chiếu</Button><Button size="sm" variant="ghost" onClick={() => setResolution(null)}>Hủy</Button></div>
                </div>
              )}
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}
