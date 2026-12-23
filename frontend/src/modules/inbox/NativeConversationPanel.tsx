import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Info, MessageSquareText, PanelLeftClose, PanelLeftOpen, PanelRightClose, PanelRightOpen, RefreshCw, Search, UserCheck, UserRound, X } from 'lucide-react';
import { useSearchParams } from 'react-router';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { northStart, useSession } from '@/providers/north-start';
import { AiCopilotPanel } from '@/modules/assist/AiCopilotPanel';
import { buildProtectedConversationContextPath, formatProtectedConversationContextError, validateProtectedConversationContext, type ProtectedConversationContextResponse, type ProtectedConversationItem, type ProtectedConversationMessage } from './protected-conversation-context';
import { InboxConversationQueue, type QueueFilter, type QueuePageOption, type ThreadTypeFilter } from './InboxConversationQueue';
import { fetchOlderConversationMessages, refreshActivePancakeConversation, syncActivePancakeConnections } from './conversation-history-loader';
import { InboxLeadIntakeDrawer } from './InboxLeadIntakeDrawer';
import { InboxAiQualificationPanel } from './InboxAiQualificationPanel';
import { InboxHumanReplyComposer, type OutboundDispatchItem } from './InboxHumanReplyComposer';
import { InboxCustomer360Pane } from './InboxCustomer360Pane';
import { InboxMessageThreadView } from './InboxMessageThreadView';
import { CustomerAvatar, NativePlatformBadge } from './InboxCustomerAvatar';
import { isSafeRenderableMediaUrl, maskShortId, nativePlatformLabel, resolveConversationDisplayTitle, resolveNativePlatformKey, threadTypeLabel } from './inbox-display-helpers';

const LIVE_THREAD_POLL_MS = 12_000;

export function NativeConversationPanel({
  onMobileThreadOpenChange,
}: { readonly onMobileThreadOpenChange?: (open: boolean) => void } = {}) {
  const { generation, session } = useSession();
  const [searchParams] = useSearchParams();
  const deepLinkConvId = searchParams.get('conversationId')?.trim() || '';

  const [items, setItems] = useState<ProtectedConversationItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [syncingLive, setSyncingLive] = useState(false);
  const [refreshingThread, setRefreshingThread] = useState(false);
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

  const [selectedCanonicalId, setSelectedCanonicalId] = useState<string | null>(null);
  const [contextData, setContextData] = useState<ProtectedConversationContextResponse | null>(null);
  const [contextLoading, setContextLoading] = useState(false);
  const [contextError, setContextError] = useState('');
  const [olderMessages, setOlderMessages] = useState<ProtectedConversationMessage[]>([]);
  const [optimisticMessages, setOptimisticMessages] = useState<ProtectedConversationMessage[]>([]);
  const [olderCursor, setOlderCursor] = useState<string | null>(null);
  const [hasMoreOlder, setHasMoreOlder] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [threadSearch, setThreadSearch] = useState('');
  const [showThreadSearch, setShowThreadSearch] = useState(false);
  const [showProvenance, setShowProvenance] = useState(false);
  const [mobilePane, setMobilePane] = useState<'list' | 'thread' | 'c360'>('list');
  const [collapseQueue, setCollapseQueue] = useState(false);
  const [collapseC360, setCollapseC360] = useState(false);
  useEffect(() => { onMobileThreadOpenChange?.(mobilePane !== 'list'); return () => onMobileThreadOpenChange?.(false); }, [mobilePane, onMobileThreadOpenChange]);

  const listEpoch = useRef(0);
  const contextEpoch = useRef(0);
  const threadScrollRef = useRef<HTMLDivElement>(null);
  const deepLinkedRef = useRef('');

  function resetProtectedContext() {
    contextEpoch.current++;
    setSelectedCanonicalId(null); setContextData(null); setContextLoading(false); setContextError('');
    setOlderMessages([]); setOptimisticMessages([]); setOlderCursor(null); setHasMoreOlder(false);
    setThreadSearch(''); setShowThreadSearch(false); setShowProvenance(false); setInternalDraft('');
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
      setItems(next ? (prev) => [...prev, ...incoming] : incoming);
      setCursor(page.nextCursor);
      setHasMore(Boolean(page.nextCursor));
      if (!next && incoming.length > 0) {
        const matched = deepLinkConvId ? incoming.find((i) => i.conversationId === deepLinkConvId || i.canonicalId === deepLinkConvId) : null;
        if (matched) { deepLinkedRef.current = deepLinkConvId; void openProtectedContext(matched); }
        else setSelectedCanonicalId(incoming[0]!.canonicalId);
      }
    } catch (e: unknown) {
      if (token === listEpoch.current) {
        const status = e && typeof e === 'object' && 'status' in e ? e.status : undefined;
        setError(status === 403 ? 'Bạn không có quyền xem danh sách hội thoại.' : status === 404 ? 'Hộp thư chưa khả dụng.' : 'Không thể tải hội thoại. Hãy làm mới để thử lại.');
        if (!next || status === 401 || status === 403 || status === 404) { setItems([]); setCursor(null); setHasMore(false); resetProtectedContext(); }
      }
    } finally { if (token === listEpoch.current) setLoading(false); }
  }

  async function openProtectedContext(target: ProtectedConversationItem, silent = false) {
    const token = ++contextEpoch.current;
    if (!silent) {
      setSelectedCanonicalId(target.canonicalId); setContextData(null); setContextError(''); setContextLoading(true);
      setInternalDraft(''); setShowThreadSearch(false); setThreadSearch(''); setOptimisticMessages([]);
    }
    try {
      const path = buildProtectedConversationContextPath({ conversationId: target.conversationId, connectionId: target.connectionId, pageId: target.pageId, provider: target.provider });
      const response = await northStart.request<ProtectedConversationContextResponse>(path, { redirectOnForbidden: false });
      if (token !== contextEpoch.current) return;
      const verified = validateProtectedConversationContext(response, { conversationId: target.conversationId, canonicalId: target.canonicalId, connectionId: target.connectionId });
      setContextData(verified);
      setOptimisticMessages([]);
      if (!silent) {
        setOlderMessages([]);
        setOlderCursor(verified.item.messages[0]?.occurredAt ?? verified.item.messages[0]?.observedAt ?? null);
        setHasMoreOlder(Boolean(verified.item.messageHistoryTruncated || verified.item.messages.length >= 20));
        setMobilePane('thread');
      }
    } catch (e: any) {
      if (token === contextEpoch.current && !silent) { setContextData(null); setContextError(formatProtectedConversationContextError(e)); }
    } finally { if (token === contextEpoch.current && !silent) setContextLoading(false); }
  }

  useEffect(() => {
    listEpoch.current++; contextEpoch.current++; deepLinkedRef.current = '';
    setItems([]); setCursor(null); setHasMore(false);
    setChannelFilter('all'); setPageFilter('all'); setThreadTypeFilter('all');
    setSelectedCanonicalId(null); setContextData(null); setContextError(''); setContextLoading(false);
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
      if (showThreadSearch) { setShowThreadSearch(false); setThreadSearch(''); return; }
      const targetEl = event.target as HTMLElement | null;
      const tag = targetEl?.tagName?.toUpperCase();
      if (tag === 'INPUT' || tag === 'TEXTAREA' || targetEl?.isContentEditable || internalDraft.trim().length > 0) return;
      resetProtectedContext();
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedCanonicalId, contextLoading, contextError, contextData, showThreadSearch, internalDraft]);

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
    const combined = [...olderMessages, ...baseMessages, ...optimisticMessages];
    const seen = new Set<string>();
    const dedup = combined.filter((m) => {
      const key = m.messageId || m.receiptId || `${m.observedAt}:${m.utterance ?? ''}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    const q = threadSearch.trim().toLowerCase();
    return q ? dedup.filter((m) => (m.utterance ?? '').toLowerCase().includes(q)) : dedup;
  }, [olderMessages, baseMessages, optimisticMessages, threadSearch]);

  const activeLeads = contextError ? [] : (contextItem?.associatedLeads ?? selectedItem?.associatedLeads ?? []);
  const activeTitle = resolveConversationDisplayTitle(activeConv);
  const activePageAvatar = isSafeRenderableMediaUrl(activeConv?.pageAvatarUrl);
  const activeAssignees = (activeConv?.currentAssignUsers ?? []).filter((u) => Boolean(u?.name?.trim() || u?.email?.trim()));

  const liveTarget = contextItem && contextItem.provider === 'pancake' ? contextItem : null;
  useEffect(() => {
    if (!liveTarget || session.syntheticOnly) return;
    let active = true;
    const timer = window.setInterval(async () => {
      if (!active || document.visibilityState !== 'visible') return;
      const res = await refreshActivePancakeConversation(liveTarget.connectionId, liveTarget.conversationId);
      if (active && res.newlyAdmitted > 0) void openProtectedContext(liveTarget, true);
    }, LIVE_THREAD_POLL_MS);
    return () => { active = false; window.clearInterval(timer); };
  }, [liveTarget?.canonicalId, session.syntheticOnly]);

  const activeThreadKey = contextItem?.canonicalId ?? selectedCanonicalId ?? '';
  const visibleMsgCount = displayMessages.length;
  useEffect(() => {
    if (!activeThreadKey || visibleMsgCount === 0 || olderMessages.length > 0) return;
    const scroller = threadScrollRef.current;
    if (!scroller) return;
    requestAnimationFrame(() => { scroller.scrollTop = scroller.scrollHeight; });
  }, [activeThreadKey, visibleMsgCount, olderMessages.length]);

  async function loadOlderMessages(searchOverride?: string) {
    if (!activeConv || loadingOlder) return;
    const scroller = threadScrollRef.current;
    const prevHeight = scroller?.scrollHeight ?? 0;
    const prevTop = scroller?.scrollTop ?? 0;
    setLoadingOlder(true);
    try {
      const res = await fetchOlderConversationMessages(activeConv, { beforeTime: olderCursor, search: searchOverride !== undefined ? searchOverride : threadSearch, limit: 50 });
      setOlderMessages((prev) => [...res.items, ...prev]);
      setOlderCursor(res.nextBeforeTime);
      setHasMoreOlder(res.hasMoreOlder);
      requestAnimationFrame(() => { if (scroller && searchOverride === undefined && scroller.scrollHeight > prevHeight) scroller.scrollTop = prevTop + (scroller.scrollHeight - prevHeight); });
    } finally { setLoadingOlder(false); }
  }

  async function handleRefreshActiveThread() {
    if (!activeConv || refreshingThread) return;
    setRefreshingThread(true);
    try {
      if (activeConv.provider === 'pancake' && !session.syntheticOnly) {
        await refreshActivePancakeConversation(activeConv.connectionId, activeConv.conversationId);
      }
      await openProtectedContext(activeConv, true);
    } finally {
      setRefreshingThread(false);
    }
  }

  function handleReplySent(dispatch: OutboundDispatchItem) {
    if (!activeConv) return;
    const sentAt = dispatch.completedAt ?? dispatch.createdAt;
    const msgId = dispatch.providerMessageId ?? `outbound:${dispatch.id}`;
    const optimistic: ProtectedConversationMessage = { messageId: msgId, conversationId: activeConv.conversationId, pageId: activeConv.pageId, observedAt: sentAt, occurredAt: sentAt, utterance: dispatch.messageText, speaker: 'staff', receiptId: `pancake:outbound:${activeConv.pageId ?? ''}:${msgId}`, verification: 'UNVERIFIED', completeness: 'UNKNOWN' };
    setOptimisticMessages((prev) => [...prev, optimistic]);
    setItems((prev) => prev.map((it) => it.canonicalId === activeConv.canonicalId ? { ...it, lastActivityAt: sentAt, messages: [...(it.messages ?? []), optimistic] } : it));
    if (contextItem) void openProtectedContext(contextItem, true);
  }

  const isAdmin = session.context?.role === 'admin' && !session.syntheticOnly;

  async function syncPancakeConnectionsNow() {
    if (syncingLive || !isAdmin) return;
    setSyncingLive(true);
    setSyncBanner('');
    try {
      const result = await syncActivePancakeConnections();
      if (result.total === 0) { setSyncBanner('Chưa có kết nối Pancake đang hoạt động.'); return; }
      setSyncBanner(`Đã đồng bộ ${result.synced}/${result.total} trang (${result.newlyAdmitted} tin mới).`);
      await load();
    } catch {
      setSyncBanner('Không thể đồng bộ Pancake lúc này.');
    } finally {
      setSyncingLive(false);
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2" data-testid="inbox-three-pane-workbench">
      {error && <p role="alert" className="shrink-0 rounded-lg border border-[#F5C2BE] bg-[#FDE9E7] p-2.5 text-sm text-[#A52B28]">{error}</p>}
      {syncBanner && <p role="status" className="shrink-0 rounded-lg border border-[#BCE3CE] bg-[#E4F4EC] px-3 py-1.5 text-xs text-[#136342]">{syncBanner}</p>}

      <div className={`${mobilePane !== 'list' ? 'hidden lg:flex' : 'flex'} shrink-0 flex-wrap items-center justify-between gap-2 rounded-[10px] border border-border bg-card px-3 py-1.5 shadow-[0_1px_2px_rgb(15_36_67/0.03)]`} role="group" aria-label="Lọc theo kênh hội thoại" data-testid="inbox-channel-filter-strip">
        <div className="flex flex-wrap items-center gap-1.5">
          <button type="button" aria-pressed={channelFilter === 'all'} onClick={() => { setChannelFilter('all'); resetProtectedContext(); }}
            className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${channelFilter === 'all' ? 'border-[#C9DBFD] bg-[#E7EFFF] font-semibold text-[#244FA8]' : 'border-transparent text-[#52657A] hover:bg-[#F0F4F8] hover:text-[#18273A]'}`}>
            Tất cả kênh
          </button>
          {platforms.map(([key, label]) => (
            <button key={key} type="button" aria-pressed={channelFilter === key} onClick={() => { setChannelFilter(key); resetProtectedContext(); }}
              className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${channelFilter === key ? 'border-[#C9DBFD] bg-[#E7EFFF] font-semibold text-[#244FA8]' : 'border-transparent text-[#52657A] hover:bg-[#F0F4F8] hover:text-[#18273A]'}`}>
              <NativePlatformBadge pagePlatform={key} size="xs" /><span>{label}</span>
            </button>
          ))}
        </div>
        {isAdmin && (
          <Button type="button" size="sm" variant="outline" className="h-7 gap-1.5 text-xs" disabled={syncingLive} onClick={() => void syncPancakeConnectionsNow()} data-testid="inbox-sync-pancake-now-btn">
            <RefreshCw className={`size-3.5 ${syncingLive ? 'animate-spin' : ''}`} aria-hidden="true" />
            {syncingLive ? 'Đang đồng bộ…' : 'Đồng bộ Pancake'}
          </Button>
        )}
      </div>

      <div className="flex shrink-0 items-center justify-between gap-2 lg:hidden" role="tablist" aria-label="Chuyển khung Hộp thư">
        {mobilePane === 'list' ? (
          <div className="flex w-full gap-1.5">
            {([['list', 'Danh sách'], ['thread', 'Hội thoại'], ['c360', 'Thông tin']] as const).map(([key, label]) => (
              <Button key={key} type="button" size="sm" variant={mobilePane === key ? 'default' : 'outline'} className="h-8 flex-1 text-xs" onClick={() => setMobilePane(key)}>{label}</Button>
            ))}
          </div>
        ) : (
          <>
            <Button type="button" size="sm" variant="outline" className="h-8 gap-1 text-xs" onClick={() => setMobilePane('list')}>
              <ArrowLeft className="size-3.5" aria-hidden="true" /> Hội thoại
            </Button>
            <span className="truncate text-sm font-bold text-[#18273A]">{activeTitle}</span>
            <Button type="button" size="sm" variant={mobilePane === 'c360' ? 'default' : 'outline'} className="h-8 text-xs" onClick={() => setMobilePane(mobilePane === 'c360' ? 'thread' : 'c360')}>
              {mobilePane === 'c360' ? 'Tin nhắn' : 'Thông tin'}
            </Button>
          </>
        )}
      </div>

      <div className={`grid min-h-0 flex-1 overflow-hidden rounded-[10px] border border-border bg-card shadow-[0_1px_2px_rgb(15_36_67/0.04)] ${collapseQueue && collapseC360 ? 'lg:grid-cols-1' : collapseQueue ? 'lg:grid-cols-[minmax(0,1fr)_308px]' : collapseC360 ? 'lg:grid-cols-[296px_minmax(0,1fr)]' : 'lg:grid-cols-[296px_minmax(0,1fr)_308px]'}`} aria-busy={loading}>
        <div className={`min-h-0 overflow-hidden lg:border-r lg:border-border ${mobilePane === 'list' ? 'flex flex-col' : 'hidden'} ${collapseQueue ? 'lg:hidden' : 'lg:flex lg:flex-col'}`}>
          <InboxConversationQueue
            items={filteredItems} selectedCanonicalId={selectedCanonicalId} queueSearch={queueSearch} queueFilter={queueFilter}
            threadTypeFilter={threadTypeFilter} pageFilter={pageFilter} pageOptions={pageOptions} loading={loading} hasMore={hasMore}
            onSearchChange={setQueueSearch} onFilterChange={setQueueFilter} onThreadTypeChange={setThreadTypeFilter}
            onPageFilterChange={setPageFilter} onRefresh={() => void load()} onSelect={(item) => void openProtectedContext(item)}
            onLoadMore={() => void load(cursor)}
          />
        </div>

        <section
          className={`min-h-0 flex-col overflow-hidden lg:border-r lg:border-border ${mobilePane === 'thread' ? 'flex' : 'hidden lg:flex'}`}
          aria-label="Khung hội thoại"
          data-testid="protected-conversation-context"
        >
          {!selectedItem ? (
            <div className="grid min-h-80 flex-1 place-items-center bg-[#EEF1F5] p-6 text-center text-xs text-[#52657A]">
              <div><MessageSquareText className="mx-auto mb-2 size-7 text-[#95ABC4]" />Chọn một hội thoại ở cột trái để bắt đầu.</div>
            </div>
          ) : (
            <>
              <div className="shrink-0 border-b border-border bg-white px-3.5 py-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <CustomerAvatar name={activeTitle} avatarUrl={activeConv?.customerAvatarUrl} seed={activeConv?.canonicalId} pagePlatform={activeConv?.pagePlatform} provider={activeConv?.provider} size="md" showPlatformBadge />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <p className="truncate text-sm font-semibold text-[#18273A]">{activeTitle}</p>
                        <span className="shrink-0 rounded bg-[#EEF2F7] px-1.5 py-0.5 text-[10px] font-medium text-[#4A5E75]">{threadTypeLabel(activeConv?.threadType ?? activeConv?.channel)}</span>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[#52657A]">
                        {activePageAvatar && activePageAvatar.startsWith('/') && <img src={activePageAvatar} alt="" className="size-3.5 rounded-full object-cover" />}
                        <span className="truncate">{activeConv?.pageName?.trim() || nativePlatformLabel(activeConv?.pagePlatform, activeConv?.provider)}</span>
                        {activeAssignees[0] && (
                          <span className="inline-flex items-center gap-0.5 rounded bg-[#E4F4EC] px-1.5 py-0.5 text-[10px] font-medium text-[#136342]">
                            <UserCheck className="size-2.5" aria-hidden="true" />{activeAssignees[0].name || activeAssignees[0].email}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-1">
                    <button type="button" onClick={() => void handleRefreshActiveThread()} disabled={refreshingThread} title="Cập nhật tin nhắn mới" aria-label="Cập nhật tin nhắn mới" className="inline-flex size-7 items-center justify-center rounded-md text-[#52657A] hover:bg-[#F0F4F8] hover:text-[#18273A]">
                      <RefreshCw className={`size-3.5 ${refreshingThread ? 'animate-spin' : ''}`} />
                    </button>
                    <button type="button" onClick={() => setShowThreadSearch((p) => !p)} aria-expanded={showThreadSearch} title="Tìm trong hội thoại" aria-label="Tìm trong hội thoại" className={`inline-flex size-7 items-center justify-center rounded-md transition-colors ${showThreadSearch ? 'bg-[#E7EFFF] text-[#244FA8]' : 'text-[#52657A] hover:bg-[#F0F4F8] hover:text-[#18273A]'}`}>
                      <Search className="size-3.5" />
                    </button>
                    <button type="button" onClick={() => setShowProvenance((p) => !p)} aria-expanded={showProvenance} title="Nguồn dữ liệu" aria-label="Nguồn" className={`inline-flex size-7 items-center justify-center rounded-md transition-colors ${showProvenance ? 'bg-[#E7EFFF] text-[#244FA8]' : 'text-[#52657A] hover:bg-[#F0F4F8] hover:text-[#18273A]'}`}>
                      <Info className="size-3.5" />
                    </button>
                    <button type="button" onClick={() => setCollapseQueue((p) => !p)} title={collapseQueue ? 'Mở danh sách' : 'Thu gọn danh sách'} aria-label={collapseQueue ? 'Mở danh sách' : 'Thu gọn danh sách'} data-testid="inbox-toggle-queue-pane" className="hidden size-7 items-center justify-center rounded-md text-[#52657A] hover:bg-[#F0F4F8] hover:text-[#18273A] lg:inline-flex">
                      {collapseQueue ? <PanelLeftOpen className="size-3.5" /> : <PanelLeftClose className="size-3.5" />}
                    </button>
                    <button type="button" onClick={() => setCollapseC360((p) => !p)} title={collapseC360 ? 'Mở thông tin' : 'Thu gọn thông tin'} aria-label={collapseC360 ? 'Mở thông tin' : 'Thu gọn thông tin'} data-testid="inbox-toggle-c360-pane" className="hidden size-7 items-center justify-center rounded-md text-[#52657A] hover:bg-[#F0F4F8] hover:text-[#18273A] lg:inline-flex">
                      {collapseC360 ? <PanelRightOpen className="size-3.5" /> : <PanelRightClose className="size-3.5" />}
                    </button>
                    <button type="button" onClick={() => setMobilePane('c360')} className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-0.5 text-[11px] font-semibold text-[#285BD1] lg:hidden">
                      <UserRound className="size-3" aria-hidden="true" /> 360
                    </button>
                  </div>
                </div>
                {showProvenance && activeConv && (
                  <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-[#E5ECF4] bg-[#F8FAFC] px-2.5 py-1.5 text-[11px] text-[#52657A]" data-testid="inbox-provenance-drawer">
                    <span>{displayMessages.length} tin gần nhất</span>
                    <span>Xác minh: <strong className="text-[#18273A]">{activeConv.verification === 'VERIFIED' ? 'Đã xác minh' : 'Chưa xác minh chữ ký nguồn'}</strong></span>
                    <span>Đầy đủ: <strong className="text-[#18273A]">{activeConv.completeness === 'COMPLETE' ? 'Đầy đủ' : 'Chưa xác nhận toàn bộ'}</strong></span>
                  </div>
                )}
                {showThreadSearch && !contextError && (
                  <div className="mt-2 flex items-center gap-1.5">
                    <div className="relative flex-1">
                      <Search className="absolute left-2.5 top-2 size-3.5 text-[#52657A]" aria-hidden="true" />
                      <Input type="search" value={threadSearch} onChange={(e) => setThreadSearch(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void loadOlderMessages(threadSearch); }}
                        placeholder="Tìm tin nhắn trong hội thoại…" aria-label="Tìm tin nhắn trong hội thoại" className="h-7 pl-8 text-xs" data-testid="inbox-thread-search-input" />
                    </div>
                    <button type="button" onClick={() => { setShowThreadSearch(false); setThreadSearch(''); }} aria-label="Đóng tìm kiếm" className="inline-flex size-7 items-center justify-center rounded-md text-[#52657A] hover:bg-[#F0F4F8]">
                      <X className="size-3.5" />
                    </button>
                  </div>
                )}
              </div>

              <div ref={threadScrollRef} className="min-h-[260px] flex-1 overflow-y-auto bg-[#EEF1F5] px-4 py-3">
                {contextLoading && <p role="status" className="text-center text-xs text-[#52657A]">Đang tải tin nhắn…</p>}
                {contextError && <p role="alert" className="rounded-lg bg-[#FDE9E7] p-2.5 text-xs text-[#A52B28]">{contextError}</p>}
                {!contextError && (
                  <InboxMessageThreadView
                    conversation={activeConv}
                    messages={displayMessages}
                    hasMoreOlder={hasMoreOlder}
                    loadingOlder={loadingOlder}
                    onLoadOlder={() => void loadOlderMessages()}
                  />
                )}
              </div>

              {!contextError && (
                <InboxHumanReplyComposer
                  connectionId={(contextItem ?? activeConv)?.connectionId}
                  conversationId={(contextItem ?? activeConv)?.conversationId}
                  crmCustomerId={(contextItem ?? activeConv)?.crmCustomerId}
                  provider={(contextItem ?? activeConv)?.provider}
                  pageName={(contextItem ?? activeConv)?.pageName}
                  internalDraft={internalDraft}
                  onInternalDraftChange={setInternalDraft}
                  onReplySent={handleReplySent}
                  onNoteSaved={() => { if (contextItem) void openProtectedContext(contextItem, true); }}
                />
              )}
            </>
          )}
        </section>

        <div className={`min-h-0 overflow-hidden ${mobilePane === 'c360' ? 'flex flex-col' : 'hidden'} ${collapseC360 ? 'lg:hidden' : 'lg:flex lg:flex-col'}`}>
          <InboxCustomer360Pane
            item={activeConv}
            leads={activeLeads}
            onMobileBack={() => setMobilePane('thread')}
            intakeSlot={(contextItem ?? activeConv) ? <InboxLeadIntakeDrawer conversation={(contextItem ?? activeConv)!} onCreated={() => { const target = contextItem ?? activeConv; if (target) void openProtectedContext(target); }} /> : undefined}
            aiSlot={(contextItem ?? activeConv) ? (
              <>
                <InboxAiQualificationPanel
                  connectionId={(contextItem ?? activeConv)!.connectionId}
                  conversationId={(contextItem ?? activeConv)!.conversationId}
                  defaultDisplayName={activeConv ? resolveConversationDisplayTitle(activeConv) : null}
                  onLeadChanged={() => { if (contextItem) void openProtectedContext(contextItem, true); }}
                />
                <AiCopilotPanel
                  mode="conversation"
                  connectionId={(contextItem ?? activeConv)!.connectionId}
                  conversationId={(contextItem ?? activeConv)!.conversationId}
                  pageId={(contextItem ?? activeConv)!.pageId}
                  provider={(contextItem ?? activeConv)!.provider}
                />
              </>
            ) : undefined}
          />
        </div>
      </div>
    </div>
  );
}
