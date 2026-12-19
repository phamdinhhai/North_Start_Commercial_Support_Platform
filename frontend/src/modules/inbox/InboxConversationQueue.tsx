import { ExternalLink, RefreshCw, Search } from 'lucide-react';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { ProtectedConversationItem } from './protected-conversation-context';
import {
  formatAttachmentBadge,
  providerShortLabel,
  resolveConversationDisplayTitle,
  summarizeConversationLeads,
} from './inbox-display-helpers';

export type QueueFilter = 'all' | 'unlinked';

interface InboxConversationQueueProps {
  readonly items: readonly ProtectedConversationItem[];
  readonly selectedCanonicalId: string | null;
  readonly queueSearch: string;
  readonly queueFilter: QueueFilter;
  readonly loading: boolean;
  readonly hasMore: boolean;
  readonly onSearchChange: (value: string) => void;
  readonly onFilterChange: (value: QueueFilter) => void;
  readonly onRefresh: () => void;
  readonly onSelect: (item: ProtectedConversationItem) => void;
  readonly onLoadMore: () => void;
}

/**
 * W06-02 Omnichannel Inbox Conversation Queue.
 * Supports keyboard ArrowUp/ArrowDown/Enter navigation, same-name customer disambiguation
 * via page/channel badges, and explicit truncation/zero-message disclosures.
 */
export function InboxConversationQueue({
  items,
  selectedCanonicalId,
  queueSearch,
  queueFilter,
  loading,
  hasMore,
  onSearchChange,
  onFilterChange,
  onRefresh,
  onSelect,
  onLoadMore,
}: InboxConversationQueueProps) {
  const titleCounts = new Map<string, number>();
  for (const item of items) {
    const t = resolveConversationDisplayTitle(item).trim().toLowerCase();
    titleCounts.set(t, (titleCounts.get(t) ?? 0) + 1);
  }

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
      className="flex flex-col rounded-xl border border-border bg-card p-3.5 shadow-xs lg:col-span-3"
      aria-label="Danh sách hội thoại"
      data-testid="inbox-conversation-queue"
    >
      <div className="flex items-center justify-between gap-2 pb-2.5">
        <h2 className="text-sm font-semibold text-[#17233B]">Hội thoại ({items.length})</h2>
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
      <div className="relative mb-2.5">
        <Search className="absolute left-2.5 top-2.5 size-3.5 text-muted-foreground" />
        <Input
          type="search"
          value={queueSearch}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder="Tìm khách hàng, nội dung…"
          aria-label="Tìm hội thoại"
          className="h-8 pl-8 text-xs"
        />
      </div>
      <div className="mb-2.5 flex gap-3 border-b border-border text-xs">
        <button
          type="button"
          onClick={() => onFilterChange('all')}
          className={`border-b-2 pb-1.5 font-medium ${queueFilter === 'all' ? 'border-[#2457D6] text-[#2457D6]' : 'border-transparent text-muted-foreground hover:text-foreground'}`}
        >
          Tất cả
        </button>
        <button
          type="button"
          onClick={() => onFilterChange('unlinked')}
          className={`border-b-2 pb-1.5 font-medium ${queueFilter === 'unlinked' ? 'border-[#2457D6] text-[#2457D6]' : 'border-transparent text-muted-foreground hover:text-foreground'}`}
        >
          Chưa gắn Lead
        </button>
      </div>

      {!items.length ? (
        <p role="status" className="py-8 text-center text-xs text-muted-foreground">
          {loading ? 'Đang tải hội thoại…' : 'Chưa có hội thoại trong phạm vi truy cập.'}
        </p>
      ) : (
        <ul
          className="max-h-[540px] space-y-1.5 overflow-y-auto focus-visible:outline-2 focus-visible:outline-[#2457D6]"
          tabIndex={0}
          aria-label="Hàng đợi hội thoại (dùng phím mũi tên lên xuống)"
          onKeyDown={handleListKeyDown}
        >
          {items.map((item) => {
            const isSelected = selectedCanonicalId === item.canonicalId;
            const displayTitle = resolveConversationDisplayTitle(item);
            const isSameNameCollision = (titleCounts.get(displayTitle.trim().toLowerCase()) ?? 0) > 1;
            const leadSummary = summarizeConversationLeads(item.associatedLeads);
            const lastMsg = item.messages?.[item.messages.length - 1];
            const preview =
              lastMsg?.utterance ||
              (lastMsg?.attachments?.length
                ? formatAttachmentBadge(lastMsg.attachments[0]!)
                : 'Hội thoại chưa có tin nhắn văn bản');
            return (
              <li key={item.canonicalId}>
                <article
                  className={`rounded-lg border px-3 py-2.5 transition-colors ${
                    isSelected
                      ? 'border-[#2457D6]/40 bg-[#EEF4FF] text-[#17233B]'
                      : 'border-transparent hover:bg-muted/40'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onSelect(item)}
                    data-testid={`inspect-protected-context-${item.conversationId}`}
                    aria-pressed={isSelected}
                    className="w-full text-left"
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <div className="min-w-0">
                        {displayTitle !== item.conversationId && (
                          <p className="truncate text-xs font-semibold text-[#17233B]">{displayTitle}</p>
                        )}
                        <h3 className={displayTitle !== item.conversationId ? 'truncate font-mono text-[10px] text-muted-foreground' : 'truncate text-xs font-semibold text-[#17233B]'}>
                          {item.conversationId}
                        </h3>
                      </div>
                      {isSameNameCollision && (
                        <span
                          className="shrink-0 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900"
                          data-testid={`same-name-disambiguation-${item.conversationId}`}
                        >
                          Trang {item.pageId ? item.pageId.slice(-6) : 'UNKNOWN'}
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 line-clamp-1 text-xs text-muted-foreground">{preview}</p>
                    <p className="mt-1 text-[11px] text-muted-foreground">
                      {providerShortLabel(item.provider)}
                      {item.channel ? ` · ${item.channel}` : ''} · {lastMsg?.observedAt?.slice(11, 16) || 'Đã đồng bộ'}
                    </p>
                    {item.messageHistoryTruncated && (
                      <p className="mt-1 text-[11px] font-medium text-amber-800">
                        Giới hạn {item.messageHistoryLimit ?? item.messages.length} tin gần nhất · completeness vẫn UNKNOWN · Có thể tải thêm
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
        <Button className="mt-3 h-8 text-xs" variant="outline" onClick={onLoadMore} disabled={loading}>
          {loading ? 'Đang tải…' : 'Tải thêm hội thoại'}
        </Button>
      )}
    </section>
  );
}
