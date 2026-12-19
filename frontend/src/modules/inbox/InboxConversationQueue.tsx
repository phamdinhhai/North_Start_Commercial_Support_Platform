import { ExternalLink, Phone, RefreshCw, Search, UserCheck } from 'lucide-react';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { ProtectedConversationItem } from './protected-conversation-context';
import { CustomerAvatar } from './InboxCustomerAvatar';
import {
  formatAttachmentBadge,
  formatQueueTimestamp,
  formatTimeSourceTooltip,
  hasResolvedDisplayName,
  maskShortId,
  nativePlatformLabel,
  resolveConversationDisplayTitle,
  summarizeConversationLeads,
  threadTypeLabel,
} from './inbox-display-helpers';

export type QueueFilter = 'all' | 'unread' | 'unlinked';
export type ThreadTypeFilter = 'all' | 'INBOX' | 'COMMENT' | 'LIVESTREAM';

export interface QueuePageOption {
  readonly key: string;
  readonly label: string;
}

interface InboxConversationQueueProps {
  readonly items: readonly ProtectedConversationItem[];
  readonly selectedCanonicalId: string | null;
  readonly queueSearch: string;
  readonly queueFilter: QueueFilter;
  readonly threadTypeFilter: ThreadTypeFilter;
  readonly pageFilter: string;
  readonly pageOptions: readonly QueuePageOption[];
  readonly loading: boolean;
  readonly hasMore: boolean;
  readonly onSearchChange: (value: string) => void;
  readonly onFilterChange: (value: QueueFilter) => void;
  readonly onThreadTypeChange: (value: ThreadTypeFilter) => void;
  readonly onPageFilterChange: (value: string) => void;
  readonly onRefresh: () => void;
  readonly onSelect: (item: ProtectedConversationItem) => void;
  readonly onLoadMore: () => void;
}

function resolveTagChips(item: ProtectedConversationItem): readonly { readonly text: string; readonly color?: string }[] {
  if (Array.isArray(item.tagsDetailed) && item.tagsDetailed.length > 0) {
    return item.tagsDetailed.filter((t) => Boolean(t?.text?.trim()));
  }
  return (item.tags ?? []).filter(Boolean).map((text) => ({ text }));
}

function isSafeCssHexColor(color?: string): boolean {
  return typeof color === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(color.trim());
}

/**
 * Customer-first Omnichannel Inbox Conversation Queue.
 * Supports keyboard ArrowUp/ArrowDown/Enter navigation, same-name cross-page disambiguation,
 * native platform/page sublines, localized timestamps, unread dot, tags, and truncation disclosure.
 */
export function InboxConversationQueue({
  items,
  selectedCanonicalId,
  queueSearch,
  queueFilter,
  threadTypeFilter,
  pageFilter,
  pageOptions,
  loading,
  hasMore,
  onSearchChange,
  onFilterChange,
  onThreadTypeChange,
  onPageFilterChange,
  onRefresh,
  onSelect,
  onLoadMore,
}: InboxConversationQueueProps) {
  const titlePages = new Map<string, Set<string>>();
  for (const item of items) {
    if (!hasResolvedDisplayName(item)) continue;
    const key = resolveConversationDisplayTitle(item).trim().toLowerCase();
    const pages = titlePages.get(key) ?? new Set<string>();
    pages.add(item.pageId ?? item.pageName ?? item.connectionId);
    titlePages.set(key, pages);
  }
  const unreadCount = items.filter((item) => item.seen === false).length;

  function handleListKeyDown(event: React.KeyboardEvent<HTMLUListElement>) {
    if (!items.length) return;
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp' && event.key !== 'Enter') return;
    const currentIndex = items.findIndex((i) => i.canonicalId === selectedCanonicalId);
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      const next = items[Math.min(items.length - 1, currentIndex < 0 ? 0 : currentIndex + 1)];
      if (next) onSelect(next);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      const prev = items[Math.max(0, currentIndex <= 0 ? 0 : currentIndex - 1)];
      if (prev) onSelect(prev);
    } else if (event.key === 'Enter' && currentIndex >= 0) {
      event.preventDefault();
      onSelect(items[currentIndex]!);
    }
  }

  return (
    <section
      className="flex h-full min-h-0 flex-col rounded-xl border border-border bg-card p-3 shadow-xs"
      aria-label="Danh sách hội thoại"
      data-testid="inbox-conversation-queue"
    >
      <div className="flex shrink-0 items-center justify-between gap-2 pb-2">
        <div className="flex items-center gap-1.5">
          <h2 className="text-sm font-semibold text-[#17233B]">Hội thoại ({items.length})</h2>
          {unreadCount > 0 && (
            <span className="rounded-full bg-[#2457D6] px-1.5 py-0.5 text-[10px] font-semibold text-white">
              {unreadCount} mới
            </span>
          )}
        </div>
        <Button
          size="icon"
          variant="ghost"
          className="size-7"
          aria-label="Làm mới danh sách hội thoại"
          onClick={onRefresh}
          disabled={loading}
        >
          <RefreshCw className={`size-3.5 ${loading ? 'animate-spin' : ''}`} />
        </Button>
      </div>

      <div className="relative mb-2 shrink-0">
        <Search className="absolute left-2.5 top-2.5 size-3.5 text-muted-foreground" aria-hidden="true" />
        <Input
          type="search"
          value={queueSearch}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder="Tìm khách hàng, trang, tin đã tải…"
          aria-label="Tìm trong danh sách hội thoại đã tải"
          title="Tìm kiếm trên danh sách hội thoại đang hiển thị (tên khách hàng, trang, thẻ, tin nhắn)"
          className="h-8 pl-8 text-xs"
        />
      </div>

      <div className="mb-2 grid shrink-0 grid-cols-2 gap-1.5">
        <select
          aria-label="Lọc theo Trang hoặc Nền tảng"
          value={pageFilter}
          onChange={(e) => onPageFilterChange(e.target.value)}
          className="h-7 truncate rounded-md border border-border bg-background px-2 text-[11px] text-foreground focus:outline-none focus:ring-1 focus:ring-[#2457D6]"
          data-testid="inbox-page-filter"
        >
          <option value="all">Tất cả trang</option>
          {pageOptions.map((opt) => (
            <option key={opt.key} value={opt.key}>{opt.label}</option>
          ))}
        </select>
        <select
          aria-label="Lọc theo loại tương tác"
          value={threadTypeFilter}
          onChange={(e) => onThreadTypeChange(e.target.value as ThreadTypeFilter)}
          className="h-7 rounded-md border border-border bg-background px-2 text-[11px] text-foreground focus:outline-none focus:ring-1 focus:ring-[#2457D6]"
          data-testid="inbox-thread-type-filter"
        >
          <option value="all">Mọi loại</option>
          <option value="INBOX">Tin nhắn</option>
          <option value="COMMENT">Bình luận</option>
          <option value="LIVESTREAM">Livestream</option>
        </select>
      </div>

      <div className="mb-2 flex shrink-0 gap-3 border-b border-border text-xs">
        {([
          ['all', 'Tất cả'],
          ['unread', 'Chưa đọc'],
          ['unlinked', 'Chưa gắn Lead'],
        ] as const).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => onFilterChange(key)}
            className={`border-b-2 pb-1.5 font-medium transition-colors ${
              queueFilter === key
                ? 'border-[#2457D6] text-[#2457D6]'
                : 'border-transparent text-muted-foreground hover:text-foreground'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {!items.length ? (
        <p role="status" className="py-8 text-center text-xs text-muted-foreground">
          {loading ? 'Đang tải hội thoại…' : 'Chưa có hội thoại trong phạm vi truy cập.'}
        </p>
      ) : (
        <ul
          className="min-h-0 flex-1 space-y-1.5 overflow-y-auto pr-0.5 focus-visible:outline-2 focus-visible:outline-[#2457D6]"
          tabIndex={0}
          aria-label="Hàng đợi hội thoại (dùng phím mũi tên lên xuống)"
          onKeyDown={handleListKeyDown}
        >
          {items.map((item) => {
            const isSelected = selectedCanonicalId === item.canonicalId;
            const resolved = hasResolvedDisplayName(item);
            const displayTitle = resolveConversationDisplayTitle(item);
            const isSameNameCollision =
              resolved && (titlePages.get(displayTitle.trim().toLowerCase())?.size ?? 0) > 1;
            const leadSummary = summarizeConversationLeads(item.associatedLeads);
            const lastMsg = item.messages?.[item.messages.length - 1];
            const activityIso = item.lastActivityAt ?? lastMsg?.occurredAt ?? lastMsg?.observedAt ?? null;
            const activitySource = item.lastActivityTimeSource ?? lastMsg?.timeSource ?? null;
            const timestampText = formatQueueTimestamp(activityIso);
            const timestampTitle = formatTimeSourceTooltip(activityIso, activitySource);
            const pageLabel =
              item.pageName?.trim() ||
              (item.pageId ? `Trang ${maskShortId(item.pageId)}` : nativePlatformLabel(item.pagePlatform, item.provider));
            const threadLabel = threadTypeLabel(item.threadType ?? item.channel);
            const tags = resolveTagChips(item);
            const assignees = (item.currentAssignUsers ?? []).filter((u) => Boolean(u?.name?.trim() || u?.email?.trim()));
            const isUnread = item.seen === false;
            const preview =
              lastMsg?.isRemoved
                ? 'Tin nhắn đã bị thu hồi'
                : lastMsg?.utterance ||
                  (lastMsg?.attachments?.length
                    ? formatAttachmentBadge(lastMsg.attachments[0]!)
                    : 'Hội thoại chưa có tin nhắn văn bản');

            return (
              <li key={item.canonicalId}>
                <article
                  className={`rounded-lg border px-2.5 py-2 transition-colors ${
                    isSelected
                      ? 'border-[#2457D6]/40 bg-[#EEF4FF] text-[#17233B]'
                      : isUnread
                        ? 'border-blue-100 bg-blue-50/35 hover:bg-[#EEF4FF]/40'
                        : 'border-transparent hover:bg-muted/40'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onSelect(item)}
                    data-testid={`inspect-protected-context-${item.conversationId}`}
                    aria-pressed={isSelected}
                    className="flex w-full items-start gap-2.5 text-left"
                  >
                    <CustomerAvatar
                      name={displayTitle}
                      avatarUrl={item.customerAvatarUrl}
                      seed={item.canonicalId}
                      pagePlatform={item.pagePlatform}
                      provider={item.provider}
                      size="md"
                      showPlatformBadge
                    />

                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-1.5">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            {isUnread && (
                              <span
                                aria-label="Chưa đọc"
                                data-testid={`unread-dot-${item.conversationId}`}
                                className="size-2 shrink-0 rounded-full bg-[#2457D6]"
                              />
                            )}
                            {resolved ? (
                              <h3 className={`truncate text-[13px] ${isUnread ? 'font-bold' : 'font-semibold'} text-[#17233B]`}>
                                {displayTitle}
                              </h3>
                            ) : (
                              <p className="truncate text-[13px] font-semibold text-[#17233B]">
                                Khách hàng chưa rõ tên
                              </p>
                            )}
                            {item.hasPhone && (
                              <Phone className="size-3 shrink-0 text-emerald-600" aria-label="Có số điện thoại" />
                            )}
                          </div>
                          {!resolved && (
                            <h3
                              className="truncate font-mono text-[10px] text-muted-foreground"
                              title={item.conversationId}
                            >
                              {item.conversationId}
                            </h3>
                          )}
                        </div>
                        <span
                          className="shrink-0 text-[10px] tabular-nums text-muted-foreground"
                          title={timestampTitle}
                        >
                          {timestampText}
                        </span>
                      </div>

                      <p className="mt-0.5 truncate text-[11px] font-medium text-slate-600" title={`${pageLabel} · ${threadLabel}`}>
                        {pageLabel} · {threadLabel}
                      </p>

                      <p className={`mt-0.5 line-clamp-1 text-xs ${isUnread ? 'font-medium text-[#17233B]' : 'text-muted-foreground'}`}>
                        {preview}
                      </p>

                      {(isSameNameCollision || tags.length > 0 || assignees.length > 0) && (
                        <div className="mt-1.5 flex flex-wrap items-center gap-1">
                          {isSameNameCollision && (
                            <span
                              className="shrink-0 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900"
                              data-testid={`same-name-disambiguation-${item.conversationId}`}
                            >
                              {item.pageName?.trim() || `Trang ${item.pageId ? item.pageId.slice(-6) : 'UNKNOWN'}`}
                            </span>
                          )}
                          {tags.slice(0, 2).map((tag, idx) => {
                            const colored = isSafeCssHexColor(tag.color);
                            return (
                              <span
                                key={`${tag.text}-${idx}`}
                                className={
                                  colored
                                    ? 'max-w-[96px] truncate rounded px-1.5 py-0.5 text-[10px] font-medium'
                                    : 'max-w-[96px] truncate rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-700'
                                }
                                style={
                                  colored
                                    ? { backgroundColor: `${tag.color}1F`, color: tag.color, border: `1px solid ${tag.color}44` }
                                    : undefined
                                }
                              >
                                {tag.text}
                              </span>
                            );
                          })}
                          {tags.length > 2 && (
                            <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                              +{tags.length - 2}
                            </span>
                          )}
                          {assignees[0] && (
                            <span className="inline-flex max-w-[100px] items-center gap-0.5 truncate rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-medium text-emerald-800">
                              <UserCheck className="size-2.5 shrink-0" aria-hidden="true" />
                              <span className="truncate">{assignees[0].name || assignees[0].email}</span>
                            </span>
                          )}
                        </div>
                      )}

                      {item.messageHistoryTruncated && (
                        <p className="mt-1 text-[10px] font-medium text-amber-800">
                          Giới hạn {item.messageHistoryLimit ?? item.messages.length} tin gần nhất · completeness vẫn UNKNOWN · Có thể tải thêm
                        </p>
                      )}
                    </div>
                  </button>

                  {leadSummary.primary && (
                    <div className="mt-1.5 flex flex-wrap items-center gap-1 border-t border-border/50 pt-1.5 pl-11">
                      <Link
                        to={`/leads/${encodeURIComponent(leadSummary.primary.leadId)}/show`}
                        data-testid={`conversation-lead-${leadSummary.primary.leadId}`}
                        className="inline-flex items-center gap-1 rounded bg-white/80 px-1.5 py-0.5 text-[11px] font-medium text-[#2457D6] hover:underline"
                      >
                        <span className="max-w-[140px] truncate">{leadSummary.primary.displayName ?? leadSummary.primary.leadId}</span>
                        <ExternalLink className="size-2.5 shrink-0" />
                      </Link>
                      {leadSummary.additionalCount > 0 && (
                        <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-800">
                          +{leadSummary.additionalCount} hồ sơ lịch sử
                        </span>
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
        <Button className="mt-2.5 h-8 shrink-0 text-xs" variant="outline" onClick={onLoadMore} disabled={loading}>
          {loading ? 'Đang tải…' : 'Tải thêm hội thoại'}
        </Button>
      )}
    </section>
  );
}
