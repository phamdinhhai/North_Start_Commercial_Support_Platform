import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Info, LockKeyhole, MessageSquareText, PanelLeftClose, PanelLeftOpen, PanelRightClose, PanelRightOpen, RefreshCw, Search, StickyNote, UserCheck, UserRound } from 'lucide-react';
import { useSearchParams } from 'react-router';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { northStart, useSession } from '@/providers/north-start';
import { AiCopilotPanel } from '@/modules/assist/AiCopilotPanel';
import { buildProtectedConversationContextPath, formatProtectedConversationContextError, validateProtectedConversationContext, type ProtectedConversationContextResponse, type ProtectedConversationItem } from './protected-conversation-context';
import { InboxConversationQueue, type QueueFilter, type QueuePageOption, type ThreadTypeFilter } from './InboxConversationQueue';
import { fetchOlderConversationMessages, syncActivePancakeConnections } from './conversation-history-loader';
import { InboxLeadIntakeDrawer } from './InboxLeadIntakeDrawer';
import { InboxAiQualificationPanel } from './InboxAiQualificationPanel';
import { InboxHumanReplyComposer } from './InboxHumanReplyComposer';
import { InboxCustomer360Pane } from './InboxCustomer360Pane';
import { InboxMessageThreadView } from './InboxMessageThreadView';
import { CustomerAvatar, NativePlatformBadge } from './InboxCustomerAvatar';
import { isSafeRenderableMediaUrl, maskShortId, nativePlatformLabel, resolveConversationDisplayTitle, resolveNativePlatformKey, threadTypeLabel } from './inbox-display-helpers';

export function NativeConversationPanel({
  onMobileThreadOpenChange,
}: { readonly onMobileThreadOpenChange?: (open: boolean) => void } = {}) {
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
  const [humanSendUnlocked, setHumanSendUnlocked] = useState(false);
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
  const [collapseQueue, setCollapseQueue] = useState(false);
  const [collapseC360, setCollapseC360] = useState(false);
  const [mobileShowSearch, setMobileShowSearch] = useState(false);
  const [mobileShowNote, setMobileShowNote] = useState(false);
  useEffect(() => { onMobileThreadOpenChange?.(mobilePane !== 'list'); return () => onMobileThreadOpenChange?.(false); }, [mobilePane, onMobileThreadOpenChange]);

  const listEpoch = useRef(0);
  const contextEpoch = useRef(0);
  const threadScrollRef = useRef<HTMLDivElement>(null);
  const deepLinkedRef = useRef('');

  function resetProtectedContext() {
    contextEpoch.current++;
    setSelectedCanonicalId(null); setContextData(null); setContextLoading(false); setContextError('');
    setOlderMessages([]); setOlderCursor(null); setHasMoreOlder(false);
    setThreadSearch(''); setInternalDraft(''); setDraftSavedNotice(''); setShowProvenance(false);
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
    setSelectedCanonicalId(target.canonicalId); setContextData(null); setContextError(''); setContextLoading(true);
    setInternalDraft(''); setDraftSavedNotice(''); setShowProvenance(false);
    try {
      const path = buildProtectedConversationContextPath({ conversationId: target.conversationId, connectionId: target.connectionId, pageId: target.pageId, provider: target.provider });
      const response = await northStart.request<ProtectedConversationContextResponse>(path, { redirectOnForbidden: false });
      if (token !== contextEpoch.current) return;
      const verified = validateProtectedConversationContext(response, { conversationId: target.conversationId, canonicalId: target.canonicalId, connectionId: target.connectionId });
      setContextData(verified);
      setOlderMessages([]);
      setOlderCursor(verified.item.messages[0]?.occurredAt ?? verified.item.messages[0]?.observedAt ?? null);
      setHasMoreOlder(Boolean(verified.item.messageHistoryTruncated || verified.item.messages.length >= 20));
      setMobilePane('thread');
    } catch (e: any) {
      if (token === contextEpoch.current) { setContextData(null); setContextError(formatProtectedConversationContextError(e)); }
    } finally { if (token === contextEpoch.current) setContextLoading(false); }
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

  // NS-04: Always open a newly selected conversation at the newest message anchor while preserving scroll on load-older.
  const activeThreadKey = contextItem?.canonicalId ?? selectedCanonicalId ?? '';
  const baseMessageCount = baseMessages.length;
  useEffect(() => {
    if (!activeThreadKey || baseMessageCount === 0 || olderMessages.length > 0) return;
    const scroller = threadScrollRef.current;
    if (!scroller) return;
    requestAnimationFrame(() => {
      scroller.scrollTop = scroller.scrollHeight;
    });
  }, [activeThreadKey, baseMessageCount, olderMessages.length]);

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

      <div className="flex shrink-0 items-center justify-between gap-2 lg:hidden" role="tablist" aria-label="Chuyển khung Hộp thư trên di động">
        {mobilePane === 'list' ? (
          <div className="flex w-full gap-1.5">
            {([['list', 'Danh sách'], ['thread', 'Hội thoại'], ['c360', 'Hồ sơ']] as const).map(([key, label]) => (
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
              {mobilePane === 'c360' ? 'Tin nhắn' : 'Hồ sơ'}
            </Button>
          </>
        )}
      </div>

      <div className={`grid min-h-0 flex-1 overflow-hidden rounded-[10px] border border-border bg-card shadow-[0_1px_2px_rgb(15_36_67/0.04)] ${collapseQueue && collapseC360 ? 'lg:grid-cols-1' : collapseQueue ? 'lg:grid-cols-[minmax(0,1fr)_300px]' : collapseC360 ? 'lg:grid-cols-[296px_minmax(0,1fr)]' : 'lg:grid-cols-[296px_minmax(0,1fr)_300px]'}`} aria-busy={loading}>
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
          aria-label="Ngữ cảnh hội thoại được bảo vệ"
          data-testid="protected-conversation-context"
        >
          {!selectedItem ? (
            <div className="grid min-h-80 flex-1 place-items-center bg-[#F4F7FB] p-6 text-center text-xs text-[#52657A]">
              <div><MessageSquareText className="mx-auto mb-2 size-7 text-[#95ABC4]" />Chọn một hội thoại ở cột trái để đọc nội dung đã đồng bộ.</div>
            </div>
          ) : (
            <>
              <div className="shrink-0 space-y-2 border-b border-border bg-card px-4 py-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <CustomerAvatar name={activeTitle} avatarUrl={activeConv?.customerAvatarUrl} seed={activeConv?.canonicalId} pagePlatform={activeConv?.pagePlatform} provider={activeConv?.provider} size="md" showPlatformBadge />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <p className="truncate text-sm font-bold text-[#18273A]">{activeTitle}</p>
                        <span className="shrink-0 rounded bg-[#E9EFF8] px-1.5 py-0.5 text-[10px] font-semibold text-[#344E73]">{threadTypeLabel(activeConv?.threadType ?? activeConv?.channel)}</span>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[#52657A]">
                        {activePageAvatar && <img src={activePageAvatar} alt="" className="size-3.5 rounded-full object-cover" />}
                        <span className="truncate font-medium text-[#18273A]">{activeConv?.pageName?.trim() || nativePlatformLabel(activeConv?.pagePlatform, activeConv?.provider)}</span>
                        {activeAssignees[0] && (
                          <span className="inline-flex items-center gap-0.5 rounded bg-[#E4F4EC] px-1.5 py-0.5 text-[10px] font-semibold text-[#136342]">
                            <UserCheck className="size-2.5" aria-hidden="true" />{activeAssignees[0].name || activeAssignees[0].email}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button type="button" onClick={() => setCollapseQueue((p) => !p)} title={collapseQueue ? 'Mở danh sách hội thoại' : 'Thu gọn danh sách hội thoại'} aria-label={collapseQueue ? 'Mở danh sách hội thoại' : 'Thu gọn danh sách hội thoại'} data-testid="inbox-toggle-queue-pane" className="hidden size-6 items-center justify-center rounded-md border border-border text-[#52657A] hover:bg-[#F0F4F8] hover:text-[#18273A] lg:inline-flex">
                      {collapseQueue ? <PanelLeftOpen className="size-3.5" /> : <PanelLeftClose className="size-3.5" />}
                    </button>
                    <Badge variant="outline" className="hidden gap-1 rounded-[5px] border-[#DCE4ED] bg-[#F4F7FB] text-[10px] font-semibold text-[#344E73] sm:inline-flex">
                      <LockKeyhole className="size-3" aria-hidden="true" /> {humanSendUnlocked ? 'Gửi tin Pancake · Thủ công' : 'Chỉ đọc · Gửi tin bị khóa'}
                    </Badge>
                    <button type="button" onClick={() => setMobileShowSearch((p) => !p)} aria-expanded={mobileShowSearch} title="Tìm trong hội thoại" className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-0.5 text-[11px] font-medium text-[#52657A] hover:bg-[#F0F4F8] lg:hidden">
                      <Search className="size-3" aria-hidden="true" /> Tìm
                    </button>
                    <button type="button" onClick={() => setMobileShowNote((p) => !p)} aria-expanded={mobileShowNote} title="Ghi chú nội bộ" className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-0.5 text-[11px] font-medium text-[#52657A] hover:bg-[#F0F4F8] lg:hidden">
                      <StickyNote className="size-3" aria-hidden="true" /> Ghi chú
                    </button>
                    <button type="button" onClick={() => setShowProvenance((prev) => !prev)} aria-expanded={showProvenance} title="Xem chi tiết nguồn & độ tin cậy"
                      className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-0.5 text-[11px] font-medium text-[#52657A] hover:bg-[#F0F4F8] hover:text-[#18273A]">
                      <Info className="size-3" aria-hidden="true" /> Nguồn
                    </button>
                    <button type="button" onClick={() => setCollapseC360((p) => !p)} title={collapseC360 ? 'Mở hồ sơ 360' : 'Thu gọn hồ sơ 360'} aria-label={collapseC360 ? 'Mở hồ sơ 360' : 'Thu gọn hồ sơ 360'} data-testid="inbox-toggle-c360-pane" className="hidden size-6 items-center justify-center rounded-md border border-border text-[#52657A] hover:bg-[#F0F4F8] hover:text-[#18273A] lg:inline-flex">
                      {collapseC360 ? <PanelRightOpen className="size-3.5" /> : <PanelRightClose className="size-3.5" />}
                    </button>
                    <button type="button" onClick={() => setMobilePane('c360')} className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-0.5 text-[11px] font-semibold text-[#285BD1] lg:hidden">
                      <UserRound className="size-3" aria-hidden="true" /> 360
                    </button>
                  </div>
                </div>
                {showProvenance && (
                  <dl className="grid gap-x-4 gap-y-1.5 rounded-lg border border-border/80 bg-[#F4F7FB] px-3 py-2 text-[11px] sm:grid-cols-2" data-testid="inbox-provenance-drawer">
                    <div>
                      <dt className="text-[#52657A]">Xác minh nguồn</dt>
                      <dd className="font-medium text-[#18273A]">
                        {activeVerification === 'VERIFIED' ? 'Đã xác minh' : 'Chưa xác minh chữ ký nguồn'}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[#52657A]">Độ đầy đủ lịch sử</dt>
                      <dd className="font-medium text-[#18273A]">
                        {activeCompleteness === 'COMPLETE' ? 'Đầy đủ' : 'Chưa xác nhận toàn bộ'}
                      </dd>
                    </div>
                    <div className="min-w-0">
                      <dt className="text-[#52657A]">Mã Trang nguồn</dt>
                      <dd className="break-all font-mono text-[10px] text-[#18273A]">{activeConv?.pageId ?? 'Chưa xác định'}</dd>
                    </div>
                    <div className="min-w-0">
                      <dt className="text-[#52657A]">Mã hội thoại</dt>
                      <dd className="break-all font-mono text-[10px] text-[#18273A]">{activeConv?.conversationId}</dd>
                    </div>
                  </dl>
                )}
                {!contextError && (
                  <div className={`${mobileShowSearch ? 'flex' : 'hidden lg:flex'} flex-wrap items-center justify-between gap-2`}>
                    <div className="relative min-w-[160px] flex-1">
                      <Search className="absolute left-2.5 top-2 size-3.5 text-[#52657A]" aria-hidden="true" />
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

              <div ref={threadScrollRef} className="min-h-[240px] flex-1 space-y-3 overflow-y-auto bg-[#F4F7FB] px-4 py-3">
                {contextLoading && <p role="status" className="text-xs text-[#52657A]">Đang đồng bộ ngữ cảnh được bảo vệ…</p>}
                {contextError && <p role="alert" className="rounded-lg bg-[#FDE9E7] p-2.5 text-xs text-[#A52B28]">{contextError}</p>}
                {!contextError && (
                  <InboxMessageThreadView conversation={activeConv} messages={displayMessages} hasMoreOlder={hasMoreOlder} />
                )}
              </div>

              {!contextError && (
                <div className={`${mobileShowNote ? 'block' : 'hidden lg:block'} shrink-0 space-y-2 border-t border-border bg-card px-3.5 py-2.5`}>
                  <InboxHumanReplyComposer connectionId={(contextItem ?? activeConv)?.connectionId} conversationId={(contextItem ?? activeConv)?.conversationId} provider={(contextItem ?? activeConv)?.provider} internalDraft={internalDraft} onInternalDraftChange={setInternalDraft} notice={draftSavedNotice} onCapabilitiesChange={(c) => setHumanSendUnlocked(c.enabled)} onReplySent={() => { if (contextItem) void openProtectedContext(contextItem); }} />
                  {(contextItem ?? activeConv) && (
                    <InboxAiQualificationPanel connectionId={(contextItem ?? activeConv)!.connectionId} conversationId={(contextItem ?? activeConv)!.conversationId} defaultDisplayName={activeConv ? resolveConversationDisplayTitle(activeConv) : null} onLeadChanged={() => { if (contextItem) void openProtectedContext(contextItem); }} />
                  )}
                  {contextItem && (
                    <details className="rounded-lg border border-border/80 bg-[#F4F7FB]/60 px-2.5 py-1.5 text-xs">
                      <summary className="cursor-pointer select-none font-semibold text-[#146760]">Gợi ý AI cho hội thoại này</summary>
                      <div className="mt-2"><AiCopilotPanel mode="conversation" connectionId={contextItem.connectionId} conversationId={contextItem.conversationId} pageId={contextItem.pageId} provider={contextItem.provider} /></div>
                    </details>
                  )}
                  <details className="text-[11px] text-[#52657A]">
                    <summary className="cursor-pointer select-none font-medium hover:text-[#18273A]">
                      Ghi chú độ tin cậy &amp; ranh giới danh tính
                    </summary>
                    <p className="mt-1 rounded bg-[#F4F7FB] px-2 py-1 text-[11px] text-[#52657A]">
                      Xác minh: {activeVerification === 'VERIFIED' ? 'Đã xác minh' : 'Chưa xác minh'} · Độ đầy đủ: {activeCompleteness === 'COMPLETE' ? 'Đầy đủ' : 'Chưa xác nhận toàn bộ'} · Danh tính chưa xác nhận sẽ không tự suy diễn từ bản ghi nguồn.
                    </p>
                  </details>
                </div>
              )}
            </>
          )}
        </section>

        <div className={`min-h-0 overflow-hidden ${mobilePane === 'c360' ? 'flex flex-col' : 'hidden'} ${collapseC360 ? 'lg:hidden' : 'lg:flex lg:flex-col'}`}>
          <InboxCustomer360Pane
            item={activeConv} leads={activeLeads} verification={activeVerification} completeness={activeCompleteness}
            onMobileBack={() => setMobilePane('thread')}
            intakeSlot={contextItem ? <InboxLeadIntakeDrawer conversation={contextItem} onCreated={() => void openProtectedContext(contextItem)} /> : undefined}
          />
        </div>
      </div>
    </div>
  );
}
