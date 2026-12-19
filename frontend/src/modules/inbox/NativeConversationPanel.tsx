import { useEffect, useMemo, useRef, useState } from 'react';
import { ExternalLink, LockKeyhole, MessageSquareText, RefreshCw, Search, UserRound } from 'lucide-react';
import { Link } from 'react-router';
import { PlatformLogo } from '@/components/PlatformLogo';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { northStart, useSession } from '@/providers/north-start';
import {
  buildProtectedConversationContextPath,
  formatProtectedConversationContextError,
  validateProtectedConversationContext,
  type ProtectedConversationContextResponse,
  type ProtectedConversationItem,
} from './protected-conversation-context';
import { InboxLeadIntakeDrawer } from './InboxLeadIntakeDrawer';
import { InboxInternalNoteComposer } from './InboxInternalNoteComposer';
import { InboxMediaAttachmentView } from './InboxMediaAttachmentView';
import {
  formatAttachmentBadge,
  formatMessageTimestamp,
  providerShortLabel,
  resolveConversationDisplayTitle,
  summarizeConversationLeads,
} from './inbox-display-helpers';
import { AiCopilotPanel } from '@/modules/assist/AiCopilotPanel';

type QueueFilter = 'all' | 'unlinked';

export function NativeConversationPanel() {
  const { generation } = useSession();
  const [items, setItems] = useState<ProtectedConversationItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [cursor, setCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);

  const [queueSearch, setQueueSearch] = useState('');
  const [queueFilter, setQueueFilter] = useState<QueueFilter>('all');
  // Ads providers are reporting sources. They do not create Inbox conversations.
  // Keep the filter aligned with the conversation adapters exposed by this route.
  const [channelFilter, setChannelFilter] = useState('all');
  const [internalDraft, setInternalDraft] = useState('');
  const [draftSavedNotice, setDraftSavedNotice] = useState('');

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
    setInternalDraft('');
    setDraftSavedNotice('');
  }

  async function load(next?: string | null) {
    const token = ++listEpoch.current;
    setLoading(true);
    setError('');
    if (!next) resetProtectedContext();
    try {
      const q = new URLSearchParams({ limit: '50' });
      if (next) q.set('cursor', next);
      const page = await northStart.request<{ items: ProtectedConversationItem[]; nextCursor: string | null }>(
        '/v1/source-integrations/conversations?' + q,
        { redirectOnForbidden: false },
      );
      if (token !== listEpoch.current) return;
      const incoming = Array.isArray(page.items) ? page.items : [];
      setItems(next ? prev => [...prev, ...incoming] : incoming);
      setCursor(page.nextCursor);
      setHasMore(Boolean(page.nextCursor));
      if (!next && incoming.length > 0) {
        setSelectedCanonicalId(incoming[0].canonicalId);
      }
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
    setInternalDraft('');
    setDraftSavedNotice('');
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
    setChannelFilter('all');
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

  const filteredItems = useMemo(() => {
    const q = queueSearch.trim().toLowerCase();
    return items.filter(item => {
      if (queueFilter === 'unlinked' && item.associatedLeads?.length) return false;
      if (channelFilter !== 'all' && item.provider !== channelFilter) return false;
      if (!q) return true;
      const hay = [
        item.conversationId,
        item.provider,
        ...(item.messages ?? []).map(m => m.utterance ?? ''),
        ...(item.associatedLeads ?? []).map(l => l.displayName ?? ''),
      ].join(' ').toLowerCase();
      return hay.includes(q);
    });
  }, [items, queueSearch, queueFilter, channelFilter]);

  const channels = [...new Set(items.map(item => item.provider))].filter(
    provider => provider === 'pancake' || provider === 'meta-page' || provider === 'zalo-personal' || provider === 'zalo-oa',
  );
  const selectedItem = filteredItems.find(i => i.canonicalId === selectedCanonicalId) ?? null;
  const contextItem = contextData?.item ?? null;
  const activeConv = contextItem ?? selectedItem;
  const displayMessages = contextError ? [] : (contextItem?.messages ?? selectedItem?.messages ?? []);
  const activeLeads = contextError ? [] : (contextItem?.associatedLeads ?? selectedItem?.associatedLeads ?? []);
  const activeLeadSummary = summarizeConversationLeads(activeLeads);
  const activeTitle = resolveConversationDisplayTitle(activeConv);

  return (
    <div className="space-y-3" data-testid="inbox-three-pane-workbench">
      {error && (
        <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">
          {error}
        </p>
      )}

      {/* Callio-inspired Channel Filter Strip with real platform logos */}
      <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-border bg-card px-3 py-2 shadow-xs" role="group" aria-label="Lọc theo kênh hội thoại" data-testid="inbox-channel-filter-strip">
        {['all', ...channels].map(key => {
          const active = channelFilter === key;
          return (
            <button
              key={key}
              type="button"
              aria-pressed={active}
              onClick={() => { setChannelFilter(key); resetProtectedContext(); }}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                active ? 'border-[#2457D6]/40 bg-[#EEF4FF] font-semibold text-[#2457D6]' : 'border-transparent text-muted-foreground hover:bg-muted/50 hover:text-foreground'
              }`}
            >
              {key !== 'all' && <PlatformLogo platform={key} size="sm" />}
              <span>{key === 'all' ? 'Tất cả kênh' : providerShortLabel(key)}</span>
            </button>
          );
        })}
      </div>

      {/* W03 3-Pane Omnichannel Workbench */}
      <div className="grid gap-4 lg:grid-cols-12" aria-busy={loading}>
        {/* Left Pane: Conversation Queue */}
        <section className="flex flex-col rounded-xl border border-border bg-card p-3.5 shadow-xs lg:col-span-3" aria-label="Danh sách hội thoại">
          <div className="flex items-center justify-between gap-2 pb-2.5">
            <h2 className="text-sm font-semibold text-[#17233B]">Hội thoại ({filteredItems.length})</h2>
            <Button size="icon" variant="ghost" className="size-7" aria-label="Làm mới danh sách hội thoại" onClick={() => void load()} disabled={loading}>
              <RefreshCw className={`size-3.5 ${loading ? 'animate-spin' : ''}`} />
            </Button>
          </div>
          <div className="relative mb-2.5">
            <Search className="absolute left-2.5 top-2.5 size-3.5 text-muted-foreground" />
            <Input
              type="search"
              value={queueSearch}
              onChange={e => setQueueSearch(e.target.value)}
              placeholder="Tìm hội thoại…"
              aria-label="Tìm hội thoại"
              className="h-8 pl-8 text-xs"
            />
          </div>
          <div className="mb-2.5 flex gap-3 border-b border-border text-xs">
            <button type="button" onClick={() => setQueueFilter('all')} className={`border-b-2 pb-1.5 font-medium ${queueFilter === 'all' ? 'border-[#2457D6] text-[#2457D6]' : 'border-transparent text-muted-foreground hover:text-foreground'}`}>Tất cả</button>
            <button type="button" onClick={() => setQueueFilter('unlinked')} className={`border-b-2 pb-1.5 font-medium ${queueFilter === 'unlinked' ? 'border-[#2457D6] text-[#2457D6]' : 'border-transparent text-muted-foreground hover:text-foreground'}`}>Chưa gắn Lead</button>
          </div>

          {!filteredItems.length ? (
            <p role="status" className="py-8 text-center text-xs text-muted-foreground">
              {loading ? 'Đang tải hội thoại…' : 'Chưa có hội thoại trong phạm vi truy cập.'}
            </p>
          ) : (
            <ul className="space-y-1.5 overflow-y-auto max-h-[540px]">
              {filteredItems.map(item => {
                const isSelected = selectedItem?.canonicalId === item.canonicalId;
                const displayTitle = resolveConversationDisplayTitle(item);
                const leadSummary = summarizeConversationLeads(item.associatedLeads);
                const lastMsg = item.messages?.[item.messages.length - 1];
                const preview = lastMsg?.utterance || (lastMsg?.attachments?.length ? formatAttachmentBadge(lastMsg.attachments[0]!) : 'Chưa có nội dung trích đoạn');
                return (
                  <li key={item.canonicalId}>
                    <article
                      className={`rounded-lg border px-3 py-2.5 transition-colors ${
                        isSelected
                          ? 'border-[#2457D6]/40 bg-[#EEF4FF] text-[#17233B]'
                          : 'border-transparent hover:bg-muted/40'
                      }`}
                    >
                      <button type="button" onClick={() => void openProtectedContext(item)} data-testid={`inspect-protected-context-${item.conversationId}`} aria-pressed={isSelected} className="w-full text-left">
                        {displayTitle !== item.conversationId && <p className="truncate text-xs font-semibold text-[#17233B]">{displayTitle}</p>}
                        <h3 className={displayTitle !== item.conversationId ? 'truncate font-mono text-[10px] text-muted-foreground' : 'truncate text-xs font-semibold text-[#17233B]'}>{item.conversationId}</h3>
                        <p className="mt-0.5 line-clamp-1 text-xs text-muted-foreground">{preview}</p>
                        <p className="mt-1 text-[11px] text-muted-foreground">{providerShortLabel(item.provider)}{item.channel ? ` · ${item.channel}` : ''} · {lastMsg?.observedAt?.slice(11, 16) || 'Đã đồng bộ'}</p>
                        {item.messageHistoryTruncated && (
                          <p className="mt-1 text-[11px] font-medium text-amber-800">
                            Giới hạn {item.messageHistoryLimit ?? item.messages.length} tin gần nhất · completeness vẫn UNKNOWN
                          </p>
                        )}
                      </button>
                      {leadSummary.primary && (
                        <div className="mt-1.5 flex flex-wrap items-center gap-1 border-t border-border/50 pt-1.5">
                          <Link
                            to={`/leads/${encodeURIComponent(leadSummary.primary.leadId)}/show`}
                            data-testid={`conversation-lead-${leadSummary.primary.leadId}`}
                            className="inline-flex items-center gap-1 rounded bg-white/80 px-1.5 py-0.5 text-[11px] font-medium text-[#2457D6] hover:underline"
                          >
                            <span className="truncate max-w-[140px]">{leadSummary.primary.displayName ?? leadSummary.primary.leadId}</span>
                            <ExternalLink className="size-2.5 shrink-0" />
                          </Link>
                          {leadSummary.additionalCount > 0 && (
                            <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-800">+{leadSummary.additionalCount} bản ghi lịch sử</span>
                          )}
                        </div>
                      )}
                    </article>
                  </li>
                );
              })}
            </ul>
          )}

          {hasMore && (
            <Button className="mt-3 h-8 text-xs" variant="outline" onClick={() => void load(cursor)} disabled={loading}>
              {loading ? 'Đang tải…' : 'Tải thêm hội thoại'}
            </Button>
          )}
        </section>

        {/* Active Conversation Workspace: Center Thread + Right Customer 360 */}
        <div className="grid gap-4 lg:col-span-9 lg:grid-cols-9">
        {/* Center Pane: Synced Read-Only Thread + AI Suggestion + Explicit Internal Note Box */}
        <section
          className="flex flex-col justify-between rounded-xl border border-border bg-card p-4 shadow-xs lg:col-span-6"
          aria-label="Ngữ cảnh hội thoại được bảo vệ"
          data-testid="protected-conversation-context"
        >
          {!selectedItem ? (
            <div className="grid min-h-80 place-items-center text-center text-xs text-muted-foreground">
              <div>
                <MessageSquareText className="mx-auto mb-2 size-7 text-muted-foreground/60" />
                Chọn một hội thoại ở cột trái để đọc nội dung đã đồng bộ.
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-2 border-b border-border pb-3">
                <div>
                  <p className="text-base font-semibold text-[#17233B]">{activeTitle}</p>
                  <p className="text-xs text-muted-foreground">Hội thoại đã đồng bộ · chỉ đọc · {providerShortLabel(selectedItem.provider)} · Trang {selectedItem.pageId ?? 'UNKNOWN'}</p>
                </div>
                <Badge variant="outline" className="gap-1 text-[11px]"><LockKeyhole className="size-3" aria-hidden="true" /> Chỉ đọc · Gửi tin bị khóa</Badge>
              </div>

              {contextLoading && <p role="status" className="text-xs text-muted-foreground">Đang đồng bộ ngữ cảnh được bảo vệ…</p>}
              {contextError && <p role="alert" className="rounded-lg bg-rose-50 p-2.5 text-xs text-rose-800">{contextError}</p>}

              {!contextError && (
                <>
                  <div className="space-y-2.5" data-testid="protected-conversation-messages">
                    {displayMessages.length === 0 ? (
                      <p className="rounded-lg bg-muted/40 p-3 text-xs text-muted-foreground">Chưa có tin nhắn nào trong trang quan sát này.</p>
                    ) : (
                      displayMessages.map((m, i) => {
                        const isOutboundSpeaker = /agent|sales|page|staff/i.test(m.speaker ?? '');
                        return (
                          <div key={`${m.receiptId}-${i}`} className={`flex ${isOutboundSpeaker ? 'justify-end' : 'justify-start'}`}>
                            <div className={`max-w-[85%] rounded-xl px-3.5 py-2.5 text-xs leading-5 ${isOutboundSpeaker ? 'bg-[#EEF4FF] text-[#17233B]' : 'bg-muted/60 text-foreground'}`}>
                              <p className="whitespace-pre-wrap break-words">{m.utterance || (m.attachments?.length ? formatAttachmentBadge(m.attachments[0]!) : 'Bản ghi không có nội dung tin nhắn.')}</p>
                              {Array.isArray(m.attachments) && m.attachments.length > 0 && (
                                <InboxMediaAttachmentView attachments={m.attachments} />
                              )}
                              <p className="mt-1 text-[10px] text-muted-foreground">
                                {m.speaker} · {formatMessageTimestamp(m)} · {m.completeness}
                              </p>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                  <p className="text-[11px] text-muted-foreground">
                    Authority {contextData?.verification ?? selectedItem.verification ?? 'UNVERIFIED'} · verification {contextData?.verification ?? selectedItem.verification ?? 'UNVERIFIED'} · completeness {contextData?.completeness ?? selectedItem.completeness ?? 'UNKNOWN'} · Customer / Sender identity: UNKNOWN (không suy diễn danh tính từ receipt)
                  </p>
                </>
              )}

              {/* Quick Internal Draft Template (Static — non-AI) */}
              {!contextError && (
                <div className="rounded-lg border border-slate-200 bg-slate-50/80 p-3 text-xs text-slate-700" data-testid="inbox-static-draft-template">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium text-slate-900">Mẫu câu gợi ý nhanh (tĩnh)</span>
                    <div className="flex flex-wrap gap-2">
                      <Button type="button" size="sm" variant="outline" className="h-7 bg-white text-xs" onClick={() => setInternalDraft('Chào bạn, bạn vui lòng chia sẻ mục tiêu và khung giờ thuận tiện để mình xếp lịch tư vấn chi tiết nhé.')}>Đưa vào bản nháp nội bộ</Button>
                      {contextItem && (
                        <Button type="button" size="sm" variant="outline" className="h-7 border-teal-300 bg-teal-50 text-xs text-teal-900" onClick={() => setDraftSavedNotice('Dùng khung Trợ lý AI hoặc tạo Lead bên phải để tạo đề xuất follow-up có kiểm toán.')}>Tạo đề xuất follow-up</Button>
                      )}
                    </div>
                  </div>
                  <p className="mt-1.5 text-slate-600">Hỏi thêm nhu cầu cụ thể và khung giờ liên hệ. Mọi phản hồi chỉ là bản nháp nội bộ — không tự gửi ra nền tảng ngoài.</p>
                </div>
              )}

              {/* Callio-inspired Amber Internal Note / Draft Composer + Pancake 1-click suggestion chips */}
              {!contextError && <InboxInternalNoteComposer
                value={internalDraft}
                onChange={setInternalDraft}
                notice={draftSavedNotice}
              />}

              {contextItem && (
                <AiCopilotPanel
                  mode="conversation"
                  connectionId={contextItem.connectionId}
                  conversationId={contextItem.conversationId}
                  pageId={contextItem.pageId}
                  provider={contextItem.provider}
                />
              )}
            </div>
          )}
        </section>

        {/* Right Pane: Customer 360 & Linked Lead Summary */}
        <aside className="space-y-3 rounded-xl border border-border bg-card p-4 shadow-xs lg:col-span-3" aria-label="Khách hàng 360">
          <div className="flex items-center gap-2 border-b border-border pb-2.5">
            <UserRound className="size-4 text-[#2457D6]" aria-hidden="true" />
            <h3 className="text-sm font-semibold text-[#17233B]">Khách hàng 360</h3>
          </div>

          {selectedItem ? (
            <div className="space-y-3 text-xs">
              <dl className="divide-y divide-border/70">
                <div className="flex justify-between gap-2 py-2">
                  <dt className="text-muted-foreground">Nguồn</dt>
                  <dd className="font-semibold text-foreground">{providerShortLabel(selectedItem.provider)}</dd>
                </div>
                <div className="flex justify-between gap-2 py-2">
                  <dt className="text-muted-foreground">Xác minh</dt>
                  <dd className="font-semibold text-foreground">{selectedItem.verification || 'UNVERIFIED'}</dd>
                </div>
                <div className="flex justify-between gap-2 py-2">
                  <dt className="text-muted-foreground">Độ đầy đủ</dt>
                  <dd className="font-semibold text-foreground">UNKNOWN</dd>
                </div>
                <div className="flex flex-col gap-0.5 py-2">
                  <dt className="text-muted-foreground">Customer / Sender identity</dt>
                  <dd className="font-medium text-amber-800">UNKNOWN (không suy diễn danh tính từ receipt)</dd>
                </div>
              </dl>

              <div data-testid="conversation-leads" className="space-y-1.5">
                <p className="font-semibold text-muted-foreground">
                  Lead liên kết ({activeLeadSummary.all.length}){activeLeadSummary.additionalCount > 0 ? ` · ${activeLeadSummary.additionalCount} bản ghi lịch sử trùng` : ''}
                </p>
                {activeLeadSummary.all.length > 0 ? (
                  <div className="space-y-1.5">
                    {activeLeadSummary.all.slice(0, 5).map(lead => (
                      <Link
                        key={lead.leadId}
                        to={`/leads/${encodeURIComponent(lead.leadId)}/show`}
                        data-testid={`conversation-lead-${lead.leadId}`}
                        className="flex items-center justify-between rounded-lg border border-border px-2.5 py-2 font-medium text-[#17233B] hover:border-[#2457D6]/40 hover:bg-[#EEF4FF]/50"
                      >
                        <span className="truncate">{lead.displayName ?? lead.leadId}</span>
                        <ExternalLink className="size-3.5 shrink-0 text-[#2457D6]" />
                      </Link>
                    ))}
                  </div>
                ) : (
                  <p className="text-muted-foreground">Chưa có liên kết Lead đã xác nhận trong phạm vi truy cập.</p>
                )}
              </div>

              <div className="rounded-lg border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
                <p className="font-medium text-foreground">Ghi chú tác nghiệp (không phải tóm tắt AI)</p>
                <p className="mt-0.5">Kiểm tra thông tin liên hệ và nhu cầu thực tế từ lịch sử hội thoại trước khi tạo hồ sơ hoặc đề xuất bước tiếp theo.</p>
              </div>

              {contextItem && (
                <InboxLeadIntakeDrawer
                  conversation={contextItem}
                  onCreated={() => void openProtectedContext(contextItem)}
                />
              )}
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">Chọn hội thoại để xem ngữ cảnh Khách hàng 360.</p>
          )}
        </aside>
        </div>
      </div>
    </div>
  );
}
