import { Fragment, useMemo } from 'react';
import { Bot, Clock, Megaphone, Reply, Sparkles } from 'lucide-react';
import type { ProtectedConversationItem, ProtectedConversationMessage } from './protected-conversation-context';
import { InboxMediaAttachmentView } from './InboxMediaAttachmentView';
import {
  formatAttachmentBadge,
  formatDaySeparatorLabel,
  formatMessageTimestamp,
  formatTimeSourceTooltip,
  getVnDateKey,
  maskShortId,
  resolveMessageSpeakerLabel,
} from './inbox-display-helpers';

export function InboxMessageThreadView({
  conversation,
  messages,
  hasMoreOlder,
}: {
  readonly conversation: ProtectedConversationItem | null;
  readonly messages: readonly ProtectedConversationMessage[];
  readonly hasMoreOlder: boolean;
}) {
  const messageById = useMemo(() => {
    const map = new Map<string, ProtectedConversationMessage>();
    for (const m of messages) {
      if (m.messageId) map.set(m.messageId, m);
      map.set(m.receiptId, m);
    }
    return map;
  }, [messages]);

  return (
    <>
      {(conversation?.referral?.adId || conversation?.referral?.postId) && (
        <div
          className="flex items-center gap-2 rounded-lg border border-indigo-200 bg-indigo-50/70 px-3 py-2 text-[11px] text-indigo-950"
          data-testid="inbox-ad-referral-banner"
        >
          <Megaphone className="size-3.5 shrink-0 text-indigo-700" aria-hidden="true" />
          <span>
            Khách bắt đầu từ quảng cáo/bài viết:{' '}
            {conversation.referral.adId && <strong className="font-mono">Ad {conversation.referral.adId}</strong>}
            {conversation.referral.adId && conversation.referral.postId ? ' · ' : ''}
            {conversation.referral.postId && <strong className="font-mono">Post {conversation.referral.postId}</strong>}
          </span>
        </div>
      )}

      {(conversation?.messageHistoryTruncated || hasMoreOlder) && (
        <div className="rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-1.5 text-[11px] text-amber-900">
          Lịch sử đang hiển thị bị giới hạn ({conversation?.messageHistoryLimit ?? messages.length} tin gần nhất) · completeness vẫn UNKNOWN · Nhấn &ldquo;Tải tin nhắn cũ hơn&rdquo; để xem thêm.
        </div>
      )}

      <div className="space-y-2.5" data-testid="protected-conversation-messages">
        {messages.length === 0 ? (
          <p className="rounded-lg bg-muted/40 p-3 text-xs text-muted-foreground">
            Chưa có tin nhắn nào trong trang quan sát này.
          </p>
        ) : (
          messages.map((m, i) => {
            const isOutbound =
              /agent|sales|page|staff|admin/i.test(m.speaker ?? '') ||
              Boolean(m.adminId || m.adminName);
            const msgIso = m.occurredAt ?? m.observedAt;
            const prevMsg = i > 0 ? messages[i - 1] : null;
            const currDayKey = getVnDateKey(msgIso);
            const prevDayKey = prevMsg ? getVnDateKey(prevMsg.occurredAt ?? prevMsg.observedAt) : null;
            const showDaySep = currDayKey && currDayKey !== prevDayKey;
            const speakerLabel = resolveMessageSpeakerLabel(m, isOutbound);
            const repliedMsg = m.replyToMessageId ? messageById.get(m.replyToMessageId) : null;

            return (
              <Fragment key={`${m.receiptId}-${i}`}>
                {showDaySep && (
                  <div className="flex items-center gap-2 py-1" data-testid="inbox-day-separator">
                    <span className="h-px flex-1 bg-border/80" />
                    <span className="rounded-full bg-muted px-2.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                      {formatDaySeparatorLabel(msgIso)}
                    </span>
                    <span className="h-px flex-1 bg-border/80" />
                  </div>
                )}
                <div className={`flex ${isOutbound ? 'justify-end' : 'justify-start'}`}>
                  <div
                    className={`max-w-[85%] rounded-2xl px-3.5 py-2 text-xs leading-5 ${
                      m.isRemoved
                        ? 'border border-dashed border-border bg-muted/30 italic text-muted-foreground'
                        : isOutbound
                          ? 'border border-[#D1E3FC] bg-[#E4EFFF] text-[#18273A]'
                          : 'border border-[#DCE4ED] bg-card text-[#18273A] shadow-[0_1px_1px_rgb(15_36_67/0.03)]'
                    }`}
                  >
                    {m.replyToMessageId && (
                      <div className="mb-1.5 flex items-start gap-1 rounded-md border-l-2 border-[#2457D6] bg-white/70 px-2 py-1 text-[10px] text-muted-foreground">
                        <Reply className="mt-0.5 size-3 shrink-0 text-[#2457D6]" aria-hidden="true" />
                        <span className="line-clamp-1">
                          {repliedMsg?.utterance || `Trả lời tin nhắn ${maskShortId(m.replyToMessageId)}`}
                        </span>
                      </div>
                    )}

                    {m.isRemoved ? (
                      <p data-testid="inbox-removed-message">
                        Tin nhắn đã bị thu hồi{m.removedBy ? ` bởi ${m.removedBy}` : ''}.
                      </p>
                    ) : (
                      <>
                        <p className="whitespace-pre-wrap break-words">
                          {m.utterance ||
                            (m.attachments?.length
                              ? formatAttachmentBadge(m.attachments[0]!)
                              : 'Bản ghi không có nội dung văn bản.')}
                        </p>
                        {Array.isArray(m.attachments) && m.attachments.length > 0 && (
                          <InboxMediaAttachmentView attachments={m.attachments} />
                        )}
                      </>
                    )}

                    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px] text-muted-foreground">
                      <span className="font-medium text-foreground/80">{speakerLabel}</span>
                      {m.isAutomated && (
                        <span className="inline-flex items-center gap-0.5 rounded bg-slate-200/80 px-1 py-0.5 text-[9px] font-semibold text-slate-700">
                          <Bot className="size-2.5" aria-hidden="true" /> Bot
                        </span>
                      )}
                      {m.aiGenerated && (
                        <span className="inline-flex items-center gap-0.5 rounded bg-violet-100 px-1 py-0.5 text-[9px] font-semibold text-violet-800">
                          <Sparkles className="size-2.5" aria-hidden="true" /> AI
                        </span>
                      )}
                      <span>·</span>
                      <span
                        className="inline-flex items-center gap-0.5 tabular-nums"
                        title={formatTimeSourceTooltip(msgIso, m.timeSource)}
                      >
                        {m.timeSource === 'ingested_at' && (
                          <Clock className="size-2.5 text-amber-600" aria-hidden="true" />
                        )}
                        {formatMessageTimestamp(m)}
                      </span>
                    </div>
                  </div>
                </div>
              </Fragment>
            );
          })
        )}
      </div>
    </>
  );
}
