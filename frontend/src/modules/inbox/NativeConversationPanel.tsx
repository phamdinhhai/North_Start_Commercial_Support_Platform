import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Info,
  LockKeyhole,
  MessageSquareText,
  RefreshCw,
  Search,
  UserCheck,
  UserRound,
} from 'lucide-react';
import { useSearchParams } from 'react-router';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { northStart, useSession } from '@/providers/north-start';
import { AiCopilotPanel } from '@/modules/assist/AiCopilotPanel';
import {
  buildProtectedConversationContextPath,
  formatProtectedConversationContextError,
  validateProtectedConversationContext,
  type ProtectedConversationContextResponse,
  type ProtectedConversationItem,
} from './protected-conversation-context';
import {
  InboxConversationQueue,
  type QueueFilter,
  type QueuePageOption,
  type ThreadTypeFilter,
} from './InboxConversationQueue';
import { fetchOlderConversationMessages, syncActivePancakeConnections } from './conversation-history-loader';
import { InboxLeadIntakeDrawer } from './InboxLeadIntakeDrawer';
import { InboxInternalNoteComposer } from './InboxInternalNoteComposer';
import { InboxCustomer360Pane } from './InboxCustomer360Pane';
import { InboxMessageThreadView } from './InboxMessageThreadView';
import { CustomerAvatar, NativePlatformBadge } from './InboxCustomerAvatar';
import {
  isSafeRenderableMediaUrl,
  maskShortId,
  nativePlatformLabel,
  resolveConversationDisplayTitle,
  resolveNativePlatformKey,
  threadTypeLabel,
} from './inbox-display-helpers';

export function NativeConversationPanel() {
  const { generation, session } = useSession();
  const [searchParams] = useSearchParams();
  const deepLinkConvId = searchParams.get('conversationId')?.trim() || '';

  const [items, setItems] = useState<ProtectedConversationItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [syncingLive, setSyncingLive] = useState(false);
  const [syncBanner, setSyncBanner] = useState('');
  const [error, setError] = useState('');
  const [cursor, setCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);

  const [queueSearch, setQueueSearch] = useState('');
  const [queueFilter, setQueueFilter] = useState<QueueFilter>('all');
  const [threadTypeFilter, setThreadTypeFilter] = useState<ThreadTypeFilter>('all');
  const [pageFilter, setPageFilter] = useState('all');
  const [channelFilter, setChannelFilter] = useState('all');
  const [internalDraft, setInternalDraft] = useState('');
  const [draftSavedNotice, setDraftSavedNotice] = useState('');
  const [showProvenance, setShowProvenance] = useState(false);

  const [selectedCanonicalId, setSelectedCanonicalId] = useState<string | null>(null);
  const [contextData, setContextData] = useState<ProtectedConversationContextResponse | null>(null);
  const [contextLoading, setContextLoading] = useState(false);
  const [contextError, setContextError] = useState('');
  const [olderMessages, setOlderMessages] = useState<ProtectedConversationItem['messages']>([]);
  const [olderCursor, setOlderCursor] = useState<string | null>(null);
  const [hasMoreOlder, setHasMoreOlder] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [threadSearch, setThreadSearch] = useState('');
  const [mobilePane, setMobilePane] = useState<'list' | 'thread' | 'c360'>('list');

  const listEpoch = useRef(0);
  const contextEpoch = useRef(0);
  const threadScrollRef = useRef<HTMLDivElement>(null);
  const deepLinkedRef = useRef('');

  function resetProtectedContext() {
    contextEpoch.current++;
    setSelectedCanonicalId(null);
    setContextData(null);
    setContextLoading(false);
    setContextError('');
    setOlderMessages([]);
    setOlderCursor(null);
    setHasMoreOlder(false);
    setThreadSearch('');
    setInternalDraft('');
    setDraftSavedNotice('');
    setShowProvenance(false);
  }

  async function load(next?: string | null) {
    const token = ++listEpoch.current;
    setLoading(true);
    setError('');
    if (!next) resetProtectedContext();
    try {
      const q = new URLSearchParams({ limit: '100' });
      if (next) q.set('cursor', next);
      const page = await northStart.request<{ items: ProtectedConversationItem[]; nextCursor: string | null }>(
        '/v1/source-integrations/conversations?' + q,
        { redirectOnForbidden: false },
      );
      if (token !== listEpoch.current) return;
      const incoming = Array.isArray(page.items) ? page.items : [];
      setItems(next ? (prev) => [...prev, ...incoming] : incoming);
      setCursor(page.nextCursor);
      setHasMore(Boolean(page.nextCursor));
      if (!next && incoming.length > 0) {
        const matched = deepLinkConvId
          ? incoming.find((i) => i.conversationId === deepLinkConvId || i.canonicalId === deepLinkConvId)
          : null;
        if (matched) {
          deepLinkedRef.current = deepLinkConvId;
          void openProtectedContext(matched);
        } else {
          setSelectedCanonicalId(incoming[0]!.canonicalId);
        }
      }
    } catch (e: unknown) {
      if (token === listEpoch.current) {
        const status = e && typeof e === 'object' && 'status' in e ? e.status : undefined;
        const unavailable = status === 401 || status === 403 || status === 404;
        setError(
          status === 403
            ? 'Bạn không có quyền xem danh sách hội thoại.'
            : status === 404
              ? 'Hộp thư chưa khả dụng. Liên hệ quản trị viên của không gian làm việc.'
              : 'Không thể tải hội thoại. Hãy làm mới để thử lại.',
        );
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
    setShowProvenance(false);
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
      setOlderMessages([]);
      setOlderCursor(verified.item.messages[0]?.occurredAt ?? verified.item.messages[0]?.observedAt ?? null);
      setHasMoreOlder(Boolean(verified.item.messageHistoryTruncated || verified.item.messages.length >= 20));
      setMobilePane('thread');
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
    deepLinkedRef.current = '';
    setItems([]);
    setCursor(null);
    setHasMore(false);
    setChannelFilter('all');
    setPageFilter('all');
    setThreadTypeFilter('all');
    setSelectedCanonicalId(null);
    setContextData(null);
    setContextError('');
    setContextLoading(false);
    void load();
    return () => { listEpoch.current++; contextEpoch.current++; };
  }, [generation]);

  useEffect(() => {
    if (!deepLinkConvId || deepLinkedRef.current === deepLinkConvId || !items.length) return;
    const match = items.find((i) => i.conversationId === deepLinkConvId || i.canonicalId === deepLinkConvId);
    if (match) {
      deepLinkedRef.current = deepLinkConvId;
      void openProtectedContext(match);
    }
  }, [deepLinkConvId, items]);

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

  const pageOptions = useMemo<readonly QueuePageOption[]>(() => {
    const map = new Map<string, string>();
    for (const item of items) {
      const key = item.pageId || item.pageName || item.connectionId;
      if (!key || map.has(key)) continue;
      const plat = nativePlatformLabel(item.pagePlatform, item.provider);
      map.set(key, item.pageName?.trim() ? `${item.pageName.trim()} (${plat})` : `${plat} · ${maskShortId(item.pageId)}`);
    }
    return [...map.entries()].map(([key, label]) => ({ key, label }));
  }, [items]);

  const platforms = useMemo(() => {
    const seen = new Map<string, string>();
    for (const item of items) {
      const key = resolveNativePlatformKey(item);
      if (key && key !== 'generic' && !seen.has(key)) {
        seen.set(key, nativePlatformLabel(item.pagePlatform, item.provider));
      }
    }
    return [...seen.entries()];
  }, [items]);

  const filteredItems = useMemo(() => {
    const q = queueSearch.trim().toLowerCase();
    return items.filter((item) => {
      if (queueFilter === 'unlinked' && item.associatedLeads?.length) return false;
      if (queueFilter === 'unread' && item.seen !== false) return false;
      if (channelFilter !== 'all' && resolveNativePlatformKey(item) !== channelFilter) return false;
      if (pageFilter !== 'all' && (item.pageId || item.pageName || item.connectionId) !== pageFilter) return false;
      if (threadTypeFilter !== 'all' && (item.threadType ?? item.channel ?? 'INBOX').toUpperCase() !== threadTypeFilter) return false;
      if (!q) return true;
      const hay = [
        item.displayName ?? '', item.pageName ?? '', item.conversationId,
        nativePlatformLabel(item.pagePlatform, item.provider),
        ...(item.tags ?? []), ...(item.tagsDetailed ?? []).map((t) => t.text),
        ...(item.messages ?? []).map((m) => m.utterance ?? ''),
        ...(item.associatedLeads ?? []).map((l) => l.displayName ?? ''),
      ].join(' ').toLowerCase();
      return hay.includes(q);
    });
  }, [items, queueSearch, queueFilter, channelFilter, pageFilter, threadTypeFilter]);

  const selectedItem = filteredItems.find((i) => i.canonicalId === selectedCanonicalId) ?? null;
  const contextItem = contextData?.item ?? null;
  const activeConv = contextItem ?? selectedItem;
  const baseMessages = contextError ? [] : (contextItem?.messages ?? selectedItem?.messages ?? []);

  const displayMessages = useMemo(() => {
    const combined = [...olderMessages, ...baseMessages];
    const seen = new Set<string>();
    const dedup = combined.filter((m) => {
      const key = m.receiptId || `${m.observedAt}:${m.utterance ?? ''}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    const q = threadSearch.trim().toLowerCase();
    return q ? dedup.filter((m) => (m.utterance ?? '').toLowerCase().includes(q)) : dedup;
  }, [olderMessages, baseMessages, threadSearch]);

  const activeLeads = contextError ? [] : (contextItem?.associatedLeads ?? selectedItem?.associatedLeads ?? []);
  const activeTitle = resolveConversationDisplayTitle(activeConv);
  const activeVerification = contextData?.verification ?? selectedItem?.verification ?? 'UNVERIFIED';
  const activeCompleteness = contextData?.completeness ?? selectedItem?.completeness ?? 'UNKNOWN';
  const activePageAvatar = isSafeRenderableMediaUrl(activeConv?.pageAvatarUrl);
  const activeAssignees = (activeConv?.currentAssignUsers ?? []).filter((u) => Boolean(u?.name?.trim() || u?.email?.trim()));

  async function loadOlderMessages(searchOverride?: string) {
    if (!activeConv || loadingOlder) return;
    const scroller = threadScrollRef.current;
    const prevHeight = scroller?.scrollHeight ?? 0;
    const prevTop = scroller?.scrollTop ?? 0;
    setLoadingOlder(true);
    try {
      const res = await fetchOlderConversationMessages(activeConv, {
        beforeTime: olderCursor,
        search: searchOverride !== undefined ? searchOverride : threadSearch,
        limit: 50,
      });
      setOlderMessages((prev) => [...res.items, ...prev]);
      setOlderCursor(res.nextBeforeTime);
      setHasMoreOlder(res.hasMoreOlder);
      requestAnimationFrame(() => {
        if (scroller && searchOverride === undefined) {
          const delta = scroller.scrollHeight - prevHeight;
          if (delta > 0) scroller.scrollTop = prevTop + delta;
        }
      });
    } catch {
      setDraftSavedNotice('Không thể tải thêm lịch sử tin nhắn cũ hơn.');
    } finally {
      setLoadingOlder(false);
    }
  }

  const isAdmin = session.context?.role === 'admin' && !session.syntheticOnly;

  async function syncPancakeConnectionsNow() {
    if (syncingLive || !isAdmin) return;
    setSyncingLive(true);
    setSyncBanner('');
    try {
      const result = await syncActivePancakeConnections();
      if (result.total === 0) {
        setSyncBanner('Chưa có kết nối Pancake đang hoạt động để đồng bộ.');
        return;
      }
      setSyncBanner(`Đã đồng bộ ${result.synced}/${result.total} trang Pancake (${result.newlyAdmitted} tin nhắn mới).`);
      await load();
    } catch {
      setSyncBanner('Không thể kích hoạt đồng bộ Pancake lúc này.');
    } finally {
      setSyncingLive(false);
    }
  }

  return (
    <div className="flex flex-col gap-2.5 lg:h-[calc(100svh-12.5rem)] lg:min-h-[560px]" data-testid="inbox-three-pane-workbench">
      {error && <p role="alert" className="shrink-0 rounded-lg border border-rose-200 bg-rose-50 p-2.5 text-sm text-rose-800">{error}</p>}
      {syncBanner && <p role="status" className="shrink-0 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs text-emerald-900">{syncBanner}</p>}

      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-card px-3 py-1.5 shadow-xs" role="group" aria-label="Lọc theo kênh hội thoại" data-testid="inbox-channel-filter-strip">
        <div className="flex flex-wrap items-center gap-1.5">
          <button type="button" aria-pressed={channelFilter === 'all'} onClick={() => { setChannelFilter('all'); resetProtectedContext(); }}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${channelFilter === 'all' ? 'border-[#2457D6]/40 bg-[#EEF4FF] font-semibold text-[#2457D6]' : 'border-transparent text-muted-foreground hover:bg-muted/50 hover:text-foreground'}`}>
            Tất cả kênh
          </button>
          {platforms.map(([key, label]) => (
            <button key={key} type="button" aria-pressed={channelFilter === key} onClick={() => { setChannelFilter(key); resetProtectedContext(); }}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${channelFilter === key ? 'border-[#2457D6]/40 bg-[#EEF4FF] font-semibold text-[#2457D6]' : 'border-transparent text-muted-foreground hover:bg-muted/50 hover:text-foreground'}`}>
              <NativePlatformBadge pagePlatform={key} size="xs" /><span>{label}</span>
            </button>
          ))}
        </div>
        {isAdmin && (
          <Button type="button" size="sm" variant="outline" className="h-7 gap-1.5 text-xs" disabled={syncingLive} onClick={() => void syncPancakeConnectionsNow()} data-testid="inbox-sync-pancake-now-btn">
            <RefreshCw className={`size-3.5 ${syncingLive ? 'animate-spin' : ''}`} aria-hidden="true" />
            {syncingLive ? 'Đang đồng bộ Pancake…' : 'Đồng bộ Pancake'}
          </Button>
        )}
      </div>

      <div className="flex shrink-0 gap-1.5 lg:hidden" role="tablist" aria-label="Chuyển khung Hộp thư trên di động">
        {([['list', 'Danh sách'], ['thread', 'Hội thoại'], ['c360', 'Chi tiết 360']] as const).map(([key, label]) => (
          <Button key={key} type="button" size="sm" variant={mobilePane === key ? 'default' : 'outline'} className="h-7 flex-1 text-xs" onClick={() => setMobilePane(key)}>{label}</Button>
        ))}
      </div>

      <div className="grid min-h-0 flex-1 gap-3 lg:grid-cols-12 lg:overflow-hidden" aria-busy={loading}>
        <div className={`min-h-0 ${mobilePane === 'list' ? 'lg:col-span-3' : 'hidden lg:block lg:col-span-3'}`}>
          <InboxConversationQueue
            items={filteredItems} selectedCanonicalId={selectedCanonicalId} queueSearch={queueSearch} queueFilter={queueFilter}
            threadTypeFilter={threadTypeFilter} pageFilter={pageFilter} pageOptions={pageOptions} loading={loading} hasMore={hasMore}
            onSearchChange={setQueueSearch} onFilterChange={setQueueFilter} onThreadTypeChange={setThreadTypeFilter}
            onPageFilterChange={setPageFilter} onRefresh={() => void load()} onSelect={(item) => void openProtectedContext(item)}
            onLoadMore={() => void load(cursor)}
          />
        </div>

        <div className={`grid min-h-0 gap-3 lg:col-span-9 lg:grid-cols-9 lg:overflow-hidden ${mobilePane === 'list' ? 'hidden lg:grid' : ''}`}>
          <section className={`flex min-h-0 flex-col rounded-xl border border-border bg-card shadow-xs lg:col-span-6 ${mobilePane === 'c360' ? 'hidden lg:flex' : 'flex'}`}
            aria-label="Ngữ cảnh hội thoại được bảo vệ" data-testid="protected-conversation-context">
            {!selectedItem ? (
              <div className="grid min-h-80 flex-1 place-items-center p-6 text-center text-xs text-muted-foreground">
                <div><MessageSquareText className="mx-auto mb-2 size-7 text-muted-foreground/60" />Chọn một hội thoại ở cột trái để đọc nội dung đã đồng bộ.</div>
              </div>
            ) : (
              <>
                <div className="shrink-0 space-y-2 border-b border-border px-4 py-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <button type="button" onClick={() => setMobilePane('list')} aria-label="Quay lại danh sách hội thoại" className="rounded-md p-1 text-muted-foreground hover:bg-muted lg:hidden"><ArrowLeft className="size-4" /></button>
                      <CustomerAvatar name={activeTitle} avatarUrl={activeConv?.customerAvatarUrl} seed={activeConv?.canonicalId} pagePlatform={activeConv?.pagePlatform} provider={activeConv?.provider} size="md" showPlatformBadge />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <p className="truncate text-sm font-semibold text-[#17233B]">{activeTitle}</p>
                          <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-700">{threadTypeLabel(activeConv?.threadType ?? activeConv?.channel)}</span>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                          {activePageAvatar && <img src={activePageAvatar} alt="" className="size-3.5 rounded-full object-cover" />}
                          <span className="truncate font-medium text-foreground">{activeConv?.pageName?.trim() || nativePlatformLabel(activeConv?.pagePlatform, activeConv?.provider)}</span>
                          {activeAssignees[0] && (
                            <span className="inline-flex items-center gap-0.5 rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-medium text-emerald-800">
                              <UserCheck className="size-2.5" aria-hidden="true" />{activeAssignees[0].name || activeAssignees[0].email}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge variant="outline" className="gap-1 text-[10px]"><LockKeyhole className="size-3" aria-hidden="true" /> Chỉ đọc · Gửi tin bị khóa</Badge>
                      <button type="button" onClick={() => setShowProvenance((prev) => !prev)} aria-expanded={showProvenance} title="Xem chi tiết nguồn & độ tin cậy"
                        className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-0.5 text-[10px] font-medium text-muted-foreground hover:bg-muted hover:text-foreground">
                        <Info className="size-3" aria-hidden="true" /> Nguồn
                      </button>
                      <button type="button" onClick={() => setMobilePane('c360')} className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-0.5 text-[10px] font-medium text-[#2457D6] lg:hidden">
                        <UserRound className="size-3" aria-hidden="true" /> 360
                      </button>
                    </div>
                  </div>
                  {showProvenance && (
                    <div className="flex flex-wrap gap-x-3 gap-y-1 rounded-lg bg-muted/40 px-2.5 py-1.5 font-mono text-[10px] text-muted-foreground">
                      <span>verification: {activeVerification}</span><span>completeness: {activeCompleteness}</span>
                      <span>pageId: {activeConv?.pageId ?? 'UNKNOWN'}</span><span className="truncate">conversationId: {activeConv?.conversationId}</span>
                    </div>
                  )}
                  {!contextError && (
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="relative min-w-[160px] flex-1">
                        <Search className="absolute left-2.5 top-2 size-3.5 text-muted-foreground" aria-hidden="true" />
                        <Input type="search" value={threadSearch} onChange={(e) => setThreadSearch(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void loadOlderMessages(threadSearch); }}
                          placeholder="Tìm tin nhắn trong hội thoại…" aria-label="Tìm tin nhắn trong hội thoại" className="h-7 pl-8 text-xs" data-testid="inbox-thread-search-input" />
                      </div>
                      {hasMoreOlder && (
                        <Button type="button" size="sm" variant="outline" className="h-7 text-xs" disabled={loadingOlder} onClick={() => void loadOlderMessages()} data-testid="inbox-load-older-messages-btn">
                          {loadingOlder ? 'Đang tải…' : 'Tải tin nhắn cũ hơn'}
                        </Button>
                      )}
                    </div>
                  )}
                </div>

                <div ref={threadScrollRef} className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-3">
                  {contextLoading && <p role="status" className="text-xs text-muted-foreground">Đang đồng bộ ngữ cảnh được bảo vệ…</p>}
                  {contextError && <p role="alert" className="rounded-lg bg-rose-50 p-2.5 text-xs text-rose-800">{contextError}</p>}
                  {!contextError && (
                    <>
                      <InboxMessageThreadView conversation={activeConv} messages={displayMessages} hasMoreOlder={hasMoreOlder} />
                      <div className="space-y-2.5 border-t border-border/70 pt-3">
                        <InboxInternalNoteComposer value={internalDraft} onChange={setInternalDraft} notice={draftSavedNotice} />
                        {contextItem && (
                          <AiCopilotPanel mode="conversation" connectionId={contextItem.connectionId} conversationId={contextItem.conversationId} pageId={contextItem.pageId} provider={contextItem.provider} />
                        )}
                        <p className="text-[10px] text-muted-foreground/80">
                          Authority {activeVerification} · verification {activeVerification} · completeness {activeCompleteness} · Customer / Sender identity: UNKNOWN (không suy diễn danh tính từ receipt)
                        </p>
                      </div>
                    </>
                  )}
                </div>
              </>
            )}
          </section>

          <div className={`min-h-0 lg:col-span-3 ${mobilePane === 'c360' ? 'block' : 'hidden lg:block'}`}>
            <InboxCustomer360Pane
              item={activeConv} leads={activeLeads} verification={activeVerification} completeness={activeCompleteness}
              onMobileBack={() => setMobilePane('thread')}
              intakeSlot={contextItem ? <InboxLeadIntakeDrawer conversation={contextItem} onCreated={() => void openProtectedContext(contextItem)} /> : undefined}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
