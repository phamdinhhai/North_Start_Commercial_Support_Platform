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

export function NativeConversationPanel() {
  const { generation } = useSession();
  const [items, setItems] = useState<ProtectedConversationItem[]>([]);
  const [loading, setLoading] = useState(false);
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
      );
      if (token !== listEpoch.current) return;
      setItems(next ? prev => [...prev, ...page.items] : page.items);
      setCursor(page.nextCursor);
      setHasMore(Boolean(page.nextCursor));
    } catch (e: any) {
      if (token === listEpoch.current) {
        setError(e?.message ?? 'Không thể đọc conversation native.');
        if (!next) setItems([]);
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

  const contextItem = contextData?.item ?? null;

  return (
    <Card>
      <CardHeader className="flex-row items-center justify-between">
        <CardTitle className="flex items-center gap-2 text-base">
          <Database className="size-4" />
          Conversation native từ receipt
        </CardTitle>
        <Button size="sm" variant="outline" onClick={() => void load()} disabled={loading}>
          <RefreshCw className={loading ? 'mr-2 size-4 animate-spin' : 'mr-2 size-4'} />
          Làm mới
        </Button>
      </CardHeader>
      <CardContent>
        <p className="mb-4 text-sm text-muted-foreground">
          Đọc từ PostgreSQL source receipts; không phải Chatwoot runtime và không tự tạo Lead, Customer hay assignment.
        </p>
        {error ? (
          <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">
            {error}
          </p>
        ) : !items.length && !loading ? (
          <p className="py-10 text-center text-sm text-muted-foreground">
            Chưa có conversation native trong phạm vi workspace.
          </p>
        ) : (
          <>
            <div className="grid gap-4 lg:grid-cols-2">
              {items.map(item => {
                const isSelected = selectedCanonicalId === item.canonicalId;
                return (
                  <article
                    key={item.canonicalId}
                    className={`rounded-xl border p-4 ${isSelected ? 'border-primary bg-primary/5' : ''}`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <h3 className="font-semibold">{item.conversationId}</h3>
                        <p className="mt-1 text-xs text-muted-foreground">
                          {item.provider ?? 'UNKNOWN'} · Page {item.pageId ?? 'UNKNOWN'}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <Badge variant="outline">{item.verification}</Badge>
                        <Button
                          type="button"
                          size="sm"
                          variant={isSelected ? 'default' : 'outline'}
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
                          <p>{m.utterance ?? 'UNKNOWN — message content not present in evidence'}</p>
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
                      <p className="text-xs font-semibold text-muted-foreground">Accessible Leads</p>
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
                            ? 'Only Leads within your authorized scope are shown.'
                            : 'No confirmed Lead association is available in your authorized scope.'}
                        </p>
                      )}
                    </div>
                    <p className="mt-2 text-xs text-amber-700">
                      Lịch sử message tối đa {item.messageHistoryLimit ?? 100} bản ghi cho mỗi conversation; completeness
                      vẫn UNKNOWN và{' '}
                      {item.messageHistoryTruncated
                        ? 'đã có thêm message chưa hiển thị.'
                        : 'chưa chứng minh là toàn bộ lịch sử.'}
                    </p>
                  </article>
                );
              })}
            </div>
            {hasMore && (
              <Button className="mt-5" variant="outline" onClick={() => void load(cursor)} disabled={loading}>
                {loading ? 'Đang tải…' : 'Tải thêm conversation'}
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
                  Chỉ đọc từ endpoint được cấp quyền theo workspace và quyền hiện tại. Không suy diễn danh tính Customer,
                  không tạo Lead, không gửi tin nhắn.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Badge variant="outline">Chỉ đọc · Gửi tin bị khóa</Badge>
                <Button type="button" size="sm" variant="ghost" onClick={resetProtectedContext}>
                  Đóng
                </Button>
              </div>
            </div>

            {contextLoading && (
              <p role="status" className="mt-4 text-sm text-muted-foreground">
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
                        {message.utterance ?? 'UNKNOWN — message content not present in evidence'}
                      </p>
                      <p className="mt-2 break-all text-[11px] text-muted-foreground">
                        Speaker claim: {message.speaker} · Observed: {message.observedAt} · Receipt: {message.receiptId}{' '}
                        · Message: {message.messageId ?? 'UNKNOWN'} · {message.verification} · {message.completeness}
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
