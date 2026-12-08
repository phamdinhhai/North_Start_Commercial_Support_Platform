import { useEffect, useRef, useState } from 'react';
import { Database, ExternalLink, LockKeyhole, RefreshCw, ShieldCheck } from 'lucide-react';
import { Link } from 'react-router';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { northStart, useSession } from '@/providers/north-start';
import {
  buildProtectedConversationContextPath,
  formatProtectedConversationContextError,
  validateProtectedConversationContext,
  type ProtectedConversationContextResponse,
  type ProtectedConversationItem,
} from './protected-conversation-context';
import { InboxLeadIntakeDrawer } from './InboxLeadIntakeDrawer';
import { AiCopilotPanel } from '@/modules/assist/AiCopilotPanel';

export function NativeConversationPanel() {
  const { generation } = useSession();
  const [items, setItems] = useState<ProtectedConversationItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [cursor, setCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);

  const [selectedCanonicalId, setSelectedCanonicalId] = useState<string | null>(null);
  const [contextData, setContextData] = useState<ProtectedConversationContextResponse | null>(null);
  const [contextLoading, setContextLoading] = useState(false);
  const [contextError, setContextError] = useState('');

  const listEpoch = useRef(0);
  const contextEpoch = useRef(0);

  function resetProtectedContext() {
    contextEpoch.current++;
    setSelectedCanonicalId(null);
    setContextData(null);
    setContextLoading(false);
    setContextError('');
  }

  async function load(next?: string | null) {
    const token = ++listEpoch.current;
    setLoading(true);
    setError('');
    if (!next) {
      resetProtectedContext();
    }
    try {
      const q = new URLSearchParams({ limit: '50' });
      if (next) q.set('cursor', next);
      const page = await northStart.request<{ items: ProtectedConversationItem[]; nextCursor: string | null }>(
        '/v1/source-integrations/conversations?' + q,
        { redirectOnForbidden: false },
      );
      if (token !== listEpoch.current) return;
      setItems(next ? prev => [...prev, ...page.items] : page.items);
      setCursor(page.nextCursor);
      setHasMore(Boolean(page.nextCursor));
    } catch (e: unknown) {
      if (token === listEpoch.current) {
        const status = e && typeof e === 'object' && 'status' in e ? e.status : undefined;
        const unavailable = status === 401 || status === 403 || status === 404;
        setError(status === 403
          ? 'Bạn không có quyền xem danh sách hội thoại.'
          : status === 404
            ? 'Hộp thư chưa khả dụng. Liên hệ quản trị viên của không gian làm việc.'
            : 'Không thể tải hội thoại. Hãy làm mới để thử lại.');
        if (!next || unavailable) {
          setItems([]);
          setCursor(null);
          setHasMore(false);
          resetProtectedContext();
        }
      }
    } finally {
      if (token === listEpoch.current) setLoading(false);
    }
  }

  async function openProtectedContext(target: ProtectedConversationItem) {
    const token = ++contextEpoch.current;
    setSelectedCanonicalId(target.canonicalId);
    setContextData(null);
    setContextError('');
    setContextLoading(true);
    try {
      const path = buildProtectedConversationContextPath({
        conversationId: target.conversationId,
        connectionId: target.connectionId,
        pageId: target.pageId,
        provider: target.provider,
      });
      const response = await northStart.request<ProtectedConversationContextResponse>(path, {
        redirectOnForbidden: false,
      });
      if (token !== contextEpoch.current) return;
      const verified = validateProtectedConversationContext(response, {
        conversationId: target.conversationId,
        canonicalId: target.canonicalId,
        connectionId: target.connectionId,
      });
      setContextData(verified);
    } catch (e: any) {
      if (token === contextEpoch.current) {
        setContextData(null);
        setContextError(formatProtectedConversationContextError(e));
      }
    } finally {
      if (token === contextEpoch.current) setContextLoading(false);
    }
  }

  useEffect(() => {
    listEpoch.current++;
    contextEpoch.current++;
    setItems([]);
    setCursor(null);
    setHasMore(false);
    setSelectedCanonicalId(null);
    setContextData(null);
    setContextError('');
    setContextLoading(false);
    void load();
    return () => {
      listEpoch.current++;
      contextEpoch.current++;
    };
  }, [generation]);

  useEffect(() => {
    if (!selectedCanonicalId && !contextLoading && !contextError && !contextData) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (document.querySelector('[role="dialog"][aria-modal="true"], [data-slot="dialog-content"]')) return;
      resetProtectedContext();
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedCanonicalId, contextLoading, contextError, contextData]);

  const contextItem = contextData?.item ?? null;

  return (
    <Card>
      <CardHeader className="flex-row flex-wrap items-center justify-between gap-2">
        <CardTitle className="flex items-center gap-2 text-base">
          <Database className="size-4" />
          Hội thoại đã lưu
        </CardTitle>
        <Button size="sm" variant="outline" onClick={() => void load()} disabled={loading}>
          <RefreshCw className={loading ? 'mr-2 size-4 animate-spin' : 'mr-2 size-4'} />
          Làm mới
        </Button>
      </CardHeader>
      <CardContent aria-busy={loading}>
        <p className="mb-4 text-sm text-muted-foreground">
          Xem hội thoại và bản ghi nguồn trong phạm vi bạn có quyền truy cập.
        </p>
        {error ? (
          <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">
            {error}
          </p>
        ) : !items.length ? (
          <p role="status" aria-live="polite" className="py-10 text-center text-sm text-muted-foreground">
            {loading ? 'Đang tải hội thoại…' : 'Chưa có hội thoại trong phạm vi bạn có quyền truy cập.'}
          </p>
        ) : (
          <>
            <div className="grid gap-4 lg:grid-cols-2">
              {items.map(item => {
                const isSelected = selectedCanonicalId === item.canonicalId;
                return (
                  <article
                    key={item.canonicalId}
                    className={`min-w-0 rounded-xl border p-4 ${isSelected ? 'border-primary bg-primary/5' : ''}`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0 break-words">
                        <h3 className="font-semibold">{item.conversationId}</h3>
                        <p className="mt-1 text-xs text-muted-foreground">
                          {item.provider ?? 'UNKNOWN'} · Trang {item.pageId ?? 'UNKNOWN'}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge variant="outline">{item.verification}</Badge>
                        <Button
                          type="button"
                          size="sm"
                          variant={isSelected ? 'default' : 'outline'}
                          aria-pressed={isSelected}
                          disabled={contextLoading && isSelected}
                          data-testid={`inspect-protected-context-${item.conversationId}`}
                          onClick={() => void openProtectedContext(item)}
                        >
                          {contextLoading && isSelected ? 'Đang đọc…' : 'Ngữ cảnh được bảo vệ'}
                        </Button>
                      </div>
                    </div>
                    <div className="mt-4 space-y-2">
                      {item.messages.map((m, i) => (
                        <div key={`${m.receiptId}-${i}`} className="rounded-lg bg-muted/50 p-3 text-sm">
                          <p className="whitespace-pre-wrap break-words">{m.utterance ?? 'Bản ghi không có nội dung tin nhắn.'}</p>
                          <p className="mt-2 text-[11px] text-muted-foreground">
                            {m.speaker} · {m.observedAt} · {m.completeness}
                          </p>
                        </div>
                      ))}
                    </div>
                    <p className="mt-4 flex items-center gap-2 text-xs text-muted-foreground">
                      <ShieldCheck className="size-3.5" />
                      Authority UNVERIFIED · completeness UNKNOWN
                    </p>
                    <div className="mt-4 border-t pt-3" data-testid="conversation-leads">
                      <p className="text-xs font-semibold text-muted-foreground">Lead được phép truy cập</p>
                      {item.associatedLeads?.length ? (
                        <div className="mt-2 space-y-1">
                          {item.associatedLeads.map(lead => (
                            <Link
                              key={lead.leadId}
                              to={`/leads/${encodeURIComponent(lead.leadId)}/show`}
                              className="flex items-center justify-between rounded-md border px-2 py-1.5 text-sm hover:bg-muted"
                              data-testid={`conversation-lead-${lead.leadId}`}
                            >
                              <span className="truncate">{lead.displayName ?? lead.leadId}</span>
                              <ExternalLink className="size-3.5 shrink-0" />
                            </Link>
                          ))}
                        </div>
                      ) : (
                        <p className="mt-1 text-xs text-muted-foreground">
                          {item.associationState === 'partial'
                            ? 'Chỉ hiển thị Lead trong phạm vi bạn được phép truy cập.'
                            : 'Chưa có liên kết Lead đã xác nhận trong phạm vi bạn được phép truy cập.'}
                        </p>
                      )}
                    </div>
                    <p className="mt-2 text-xs text-amber-700">
                      Hiển thị tối đa {item.messageHistoryLimit ?? 100} bản ghi mỗi hội thoại; completeness
                      vẫn UNKNOWN và{' '}
                      {item.messageHistoryTruncated
                        ? 'còn bản ghi chưa hiển thị.'
                        : 'chưa chứng minh là toàn bộ lịch sử.'}
                    </p>
                  </article>
                );
              })}
            </div>
            {hasMore && (
              <Button className="mt-5" variant="outline" onClick={() => void load(cursor)} disabled={loading}>
                {loading ? 'Đang tải…' : 'Tải thêm hội thoại'}
              </Button>
            )}
          </>
        )}

        {(selectedCanonicalId || contextLoading || contextError || contextItem) && (
          <section
            className="mt-6 rounded-xl border bg-muted/20 p-4"
            aria-label="Ngữ cảnh hội thoại được bảo vệ"
            data-testid="protected-conversation-context"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3">
              <div>
                <h3 className="flex items-center gap-2 text-sm font-semibold">
                  <LockKeyhole className="size-4" />
                  Ngữ cảnh hội thoại được bảo vệ (chỉ đọc)
                </h3>
                <p className="mt-1 text-xs text-muted-foreground">
                  Chỉ hiển thị nội dung bạn có quyền đọc trong không gian làm việc hiện tại.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Badge variant="outline">Chỉ đọc · Gửi tin bị khóa</Badge>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  aria-label="Đóng ngữ cảnh hội thoại được bảo vệ"
                  onClick={resetProtectedContext}
                >
                  Đóng
                </Button>
              </div>
            </div>

            {contextLoading && (
              <p role="status" aria-live="polite" className="mt-4 text-sm text-muted-foreground">
                Đang đọc ngữ cảnh hội thoại theo quyền hiện tại…
              </p>
            )}

            {contextError && (
              <p role="alert" className="mt-4 rounded-lg bg-red-50 p-3 text-sm text-red-800">
                {contextError}
              </p>
            )}

            {contextItem && contextData && (
              <div className="mt-4 space-y-4">
                <dl className="grid gap-3 text-xs sm:grid-cols-2 lg:grid-cols-3">
                  <div>
                    <dt className="text-muted-foreground">Conversation ID</dt>
                    <dd className="mt-1 break-all font-medium">{contextItem.conversationId}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Provider / Page</dt>
                    <dd className="mt-1 break-all font-medium">
                      {contextItem.provider ?? 'UNKNOWN'} · {contextItem.pageId ?? 'UNKNOWN'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Connection ID</dt>
                    <dd className="mt-1 break-all font-medium">{contextItem.connectionId}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Provenance</dt>
                    <dd className="mt-1 font-medium">
                      verification {contextData.verification} · completeness {contextData.completeness}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Customer / Sender identity</dt>
                    <dd className="mt-1 font-medium">UNKNOWN (không suy diễn danh tính từ receipt)</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Liên kết Lead trong phạm vi được phép</dt>
                    <dd className="mt-1 font-medium">
                      {contextItem.associatedLeads?.length
                        ? `${contextItem.associatedLeads.length} Lead được phép truy cập`
                        : contextItem.associationState === 'partial'
                          ? 'Chỉ hiển thị Lead trong phạm vi được phép'
                          : 'UNKNOWN / chưa có liên kết được xác nhận trong phạm vi'}
                    </dd>
                  </div>
                </dl>

                <div className="space-y-2" data-testid="protected-conversation-messages">
                  <p className="text-xs font-semibold text-muted-foreground">
                    Quan sát hội thoại ({contextItem.messages.length} bản ghi)
                  </p>
                  {contextItem.messages.map((message, index) => (
                    <div key={`${message.receiptId}-${index}`} className="rounded-lg border bg-background p-3 text-sm">
                      <p className="whitespace-pre-wrap">
                        {message.utterance ?? 'Bản ghi không có nội dung tin nhắn.'}
                      </p>
                      <p className="mt-2 break-all text-[11px] text-muted-foreground">
                        Người nói theo bản ghi: {message.speaker} · Thời điểm ghi nhận: {message.observedAt} · Mã bản ghi: {message.receiptId}{' '}
                        · Mã tin nhắn: {message.messageId ?? 'UNKNOWN'} · {message.verification} · {message.completeness}
                      </p>
                    </div>
                  ))}
                </div>

                {contextItem.associatedLeads?.length ? (
                  <div className="border-t pt-3">
                    <p className="text-xs font-semibold text-muted-foreground">Lead được phép truy cập</p>
                    <div className="mt-2 flex flex-wrap gap-2">
                      {contextItem.associatedLeads.map(lead => (
                        <Link
                          key={lead.leadId}
                          to={`/leads/${encodeURIComponent(lead.leadId)}/show`}
                          className="inline-flex items-center gap-1.5 rounded-md border bg-background px-2.5 py-1.5 text-xs hover:bg-muted"
                        >
                          <span>{lead.displayName ?? lead.leadId}</span>
                          <ExternalLink className="size-3" />
                        </Link>
                      ))}
                    </div>
                  </div>
                ) : null}

                <InboxLeadIntakeDrawer
                  conversation={contextItem}
                  onCreated={() => void openProtectedContext(contextItem)}
                />

                <AiCopilotPanel
                  mode="conversation"
                  connectionId={contextItem.connectionId}
                  conversationId={contextItem.conversationId}
                  pageId={contextItem.pageId}
                  provider={contextItem.provider}
                />

                <p className="rounded-lg bg-amber-50 p-3 text-xs leading-relaxed text-amber-900">
                  Giới hạn {contextItem.messageHistoryLimit ?? 100} bản ghi ·{' '}
                  {contextItem.messageHistoryTruncated
                    ? 'Lịch sử đã bị cắt bớt.'
                    : 'Độ đầy đủ vẫn UNKNOWN, chưa chứng minh toàn bộ lịch sử.'}{' '}
                  Sender, chiều gửi/nhận, danh tính Customer và trạng thái gửi tin đều không được suy diễn; không có thao
                  tác gửi tin nào được kích hoạt.
                </p>
              </div>
            )}
          </section>
        )}
      </CardContent>
    </Card>
  );
}
