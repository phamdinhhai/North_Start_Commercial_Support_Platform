import { Fragment, useMemo } from 'react';
import { Bot, Check, Megaphone, Reply, Sparkles } from 'lucide-react';
import type { ProtectedConversationItem, ProtectedConversationMessage } from './protected-conversation-context';
import { InboxMediaAttachmentView } from './InboxMediaAttachmentView';
import { CustomerAvatar } from './InboxCustomerAvatar';
import {
  formatDaySeparatorLabel,
  formatMessageTimestamp,
  getVnDateKey,
  maskShortId,
  nativePlatformLabel,
  normalizeAttachmentKind,
  resolveConversationDisplayTitle,
  resolveMessageSpeakerLabel,
} from './inbox-display-helpers';

function isOutboundMessage(m: ProtectedConversationMessage): boolean {
  return /agent|sales|page|staff|admin/i.test(m.speaker ?? '') || Boolean(m.adminId || m.adminName);
}

function isPlaceholderAttachmentText(utterance: string | null | undefined, hasAttachments: boolean): boolean {
  if (!hasAttachments) return false;
  const trimmed = (utterance ?? '').trim();
  return !trimmed || trimmed === '[Đính kèm]' || trimmed === '[Attachment]' || trimmed === '[Video]';
}

function isUnsupportedTikTokSystemNoise(m: ProtectedConversationMessage): boolean {
  if (m.isRemoved) return false;
  const atts = Array.isArray(m.attachments) ? m.attachments : [];
  if (atts.length === 0) return false;
  const allUnsupported = atts.every((a) => {
    const kind = normalizeAttachmentKind(a);
    return kind === 'system_message' && (
      a.contentType === 'tiktok_unsupported_message' ||
      /unsupported message type/i.test(a.message ?? '')
    );
  });
  if (!allUnsupported) return false;
  const trimmed = (m.utterance ?? '').trim();
  return !trimmed || /^\[(?:Hệ thống|System):\s*Unsupported message type/i.test(trimmed);
}

function extractInlineAdReferral(m: ProtectedConversationMessage): { readonly adId?: string | null } | null {
  const atts = Array.isArray(m.attachments) ? m.attachments : [];
  const referralAtt = atts.find((a) => normalizeAttachmentKind(a) === 'ad_referral');
  const rawText = (m.utterance ?? '').trim();
  if (referralAtt && (!rawText || /^tiktok\s+ads$/i.test(rawText) || /^\[Truy cập từ quảng cáo/.test(rawText))) {
    return { adId: referralAtt.adId ?? null };
  }
  if (/^tiktok\s+ads$/i.test(rawText) && (atts.length === 0 || atts.every((a) => !a.streamUrl && !a.previewUrl && !a.embedUrl))) {
    return { adId: null };
  }
  return null;
}

export function InboxMessageThreadView({
  conversation,
  messages,
  hasMoreOlder,
  loadingOlder,
  onLoadOlder,
}: {
  readonly conversation: ProtectedConversationItem | null;
  readonly messages: readonly ProtectedConversationMessage[];
  readonly hasMoreOlder: boolean;
  readonly loadingOlder?: boolean;
  readonly onLoadOlder?: () => void;
}) {
  const messageById = useMemo(() => {
    const map = new Map<string, ProtectedConversationMessage>();
    for (const m of messages) {
      if (m.messageId) map.set(m.messageId, m);
      map.set(m.receiptId, m);
    }
    return map;
  }, [messages]);

  const visibleMessages = useMemo(
    () => messages.filter((m) => !isUnsupportedTikTokSystemNoise(m)),
    [messages],
  );
  const hasInlineAdReferral = useMemo(
    () => visibleMessages.some((m) => extractInlineAdReferral(m) !== null),
    [visibleMessages],
  );

  const customerName = resolveConversationDisplayTitle(conversation);
  const platformName = nativePlatformLabel(conversation?.pagePlatform, conversation?.provider);
  const hasReferral = !hasInlineAdReferral && Boolean(conversation?.referral?.adId || conversation?.referral?.postId);

  return (
    <div className="space-y-3" data-testid="protected-conversation-messages">
      {hasMoreOlder && onLoadOlder && (
        <div className="flex justify-center pt-0.5">
          <button
            type="button"
            disabled={loadingOlder}
            onClick={onLoadOlder}
            data-testid="inbox-load-older-messages-btn"
            className="rounded-full border border-border/80 bg-white/90 px-3 py-1 text-[11px] font-medium text-[#344E73] shadow-2xs transition-colors hover:bg-white disabled:opacity-50"
          >
            {loadingOlder ? 'Đang tải tin cũ hơn…' : 'Xem tin nhắn cũ hơn'}
          </button>
        </div>
      )}

      {hasReferral && (
        <div className="flex justify-center" data-testid="inbox-ad-referral-banner">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[#B8E6CB] bg-[#E5F7EC] px-3 py-1 text-[11px] font-medium text-[#115E3B] shadow-2xs">
            <Megaphone className="size-3 shrink-0 text-[#15803D]" aria-hidden="true" />
            <span>
              {customerName} vừa truy cập từ quảng cáo {platformName}
              {conversation?.referral?.adId ? ` · #${conversation.referral.adId}` : ''}
              {!conversation?.referral?.adId && conversation?.referral?.postId ? ` · #${conversation.referral.postId}` : ''}
            </span>
          </span>
        </div>
      )}

      {visibleMessages.length === 0 ? (
        <p className="py-12 text-center text-xs text-[#52657A]">Chưa có tin nhắn trong hội thoại này.</p>
      ) : (
        visibleMessages.map((m, i) => {
          const isOutbound = isOutboundMessage(m);
          const msgIso = m.occurredAt ?? m.observedAt;
          const prevMsg = i > 0 ? visibleMessages[i - 1] : null;
          const nextMsg = i < visibleMessages.length - 1 ? visibleMessages[i + 1] : null;
          const currDayKey = getVnDateKey(msgIso);
          const prevDayKey = prevMsg ? getVnDateKey(prevMsg.occurredAt ?? prevMsg.observedAt) : null;
          const showDaySep = Boolean(currDayKey && currDayKey !== prevDayKey);

          const samePrevSide = Boolean(prevMsg && !showDaySep && isOutboundMessage(prevMsg) === isOutbound && !extractInlineAdReferral(prevMsg));
          const sameNextSide = Boolean(
            nextMsg &&
              getVnDateKey(nextMsg.occurredAt ?? nextMsg.observedAt) === currDayKey &&
              isOutboundMessage(nextMsg) === isOutbound &&
              !extractInlineAdReferral(nextMsg),
          );

          const allAttachments = Array.isArray(m.attachments) ? m.attachments : [];
          const inlineAdRef = extractInlineAdReferral(m);

          if (inlineAdRef) {
            return (
              <Fragment key={`${m.receiptId}-${i}`}>
                {showDaySep && (
                  <div className="flex justify-center py-1" data-testid="inbox-day-separator">
                    <span className="rounded-full bg-black/[0.08] px-3 py-0.5 text-[10px] font-medium text-[#3B4C63]">
                      {formatDaySeparatorLabel(msgIso)}
                    </span>
                  </div>
                )}
                <div className="flex justify-center py-0.5" data-testid="inbox-inline-ad-referral">
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-[#B8E6CB] bg-[#E5F7EC] px-3 py-1 text-[11px] font-medium text-[#115E3B]">
                    <Megaphone className="size-3 shrink-0 text-[#15803D]" aria-hidden="true" />
                    <span>
                      {customerName} vừa truy cập từ quảng cáo TikTok
                      {inlineAdRef.adId ? ` · #${inlineAdRef.adId}` : ''}
                    </span>
                  </span>
                </div>
              </Fragment>
            );
          }

          const reactions = allAttachments
            .filter((a) => normalizeAttachmentKind(a) === 'reaction' && a.emoji)
            .map((a) => a.emoji!);
          const inlineReplied = allAttachments.find((a) => normalizeAttachmentKind(a) === 'replied_message');
          const renderableAttachments = allAttachments.filter((a) => {
            const k = normalizeAttachmentKind(a);
            return k !== 'reaction' && k !== 'replied_message' && k !== 'ad_referral';
          });
          const hasRenderableAttachments = renderableAttachments.length > 0;
          const hideText = isPlaceholderAttachmentText(m.utterance, hasRenderableAttachments);
          const speakerLabel = resolveMessageSpeakerLabel(m, isOutbound);
          const repliedMsg = m.replyToMessageId ? messageById.get(m.replyToMessageId) : null;
          const showAvatar = !isOutbound && !sameNextSide;

          return (
            <Fragment key={`${m.receiptId}-${i}`}>
              {showDaySep && (
                <div className="flex justify-center py-1" data-testid="inbox-day-separator">
                  <span className="rounded-full bg-black/[0.08] px-3 py-0.5 text-[10px] font-medium text-[#3B4C63]">
                    {formatDaySeparatorLabel(msgIso)}
                  </span>
                </div>
              )}

              <div className={`flex items-end gap-2 ${isOutbound ? 'justify-end' : 'justify-start'} ${samePrevSide ? 'mt-0.5' : 'mt-2'} ${reactions.length > 0 ? 'mb-2' : ''}`}>
                {!isOutbound && (
                  <div className="w-7 shrink-0">
                    {showAvatar && (
                      <CustomerAvatar
                        name={customerName}
                        avatarUrl={conversation?.customerAvatarUrl}
                        seed={conversation?.canonicalId}
                        size="sm"
                      />
                    )}
                  </div>
                )}

                <div
                  className={`relative max-w-[76%] px-3 py-2 text-[13px] leading-[1.45] ${
                    m.isRemoved
                      ? 'rounded-2xl border border-dashed border-border bg-white/70 italic text-[#64748B]'
                      : isOutbound
                        ? `bg-[#DCEBFF] text-[#142236] shadow-[0_1px_1px_rgb(15_36_67/0.06)] ${
                            sameNextSide ? 'rounded-2xl rounded-r-md' : 'rounded-2xl rounded-br-sm'
                          }`
                        : `bg-white text-[#142236] shadow-[0_1px_2px_rgb(15_36_67/0.06)] ${
                            sameNextSide ? 'rounded-2xl rounded-l-md' : 'rounded-2xl rounded-bl-sm'
                          }`
                  }`}
                >
                  {(inlineReplied || m.replyToMessageId) && (
                    <div
                      data-testid="inbox-quoted-reply"
                      className="mb-1.5 flex items-start gap-1.5 rounded-lg border-l-2 border-[#2457D6] bg-black/[0.04] px-2 py-1 text-[11px] text-[#4A5E75]"
                    >
                      <Reply className="mt-0.5 size-3 shrink-0 text-[#2457D6]" aria-hidden="true" />
                      <div className="min-w-0">
                        {inlineReplied?.senderName && (
                          <p className="truncate text-[10px] font-semibold text-[#2457D6]">{inlineReplied.senderName}</p>
                        )}
                        <p className="line-clamp-2">
                          {inlineReplied?.message || repliedMsg?.utterance || `Tin nhắn ${maskShortId(m.replyToMessageId ?? inlineReplied?.id ?? '')}`}
                        </p>
                      </div>
                    </div>
                  )}

                  {m.isRemoved ? (
                    <p className="text-xs" data-testid="inbox-removed-message">
                      Tin nhắn đã bị thu hồi{m.removedBy ? ` bởi ${m.removedBy}` : ''}.
                    </p>
                  ) : (
                    <>
                      {!hideText && (
                        <p className="whitespace-pre-wrap break-words">
                          {m.utterance || (!hasRenderableAttachments ? 'Tin nhắn không có văn bản' : '')}
                        </p>
                      )}
                      {hasRenderableAttachments && <InboxMediaAttachmentView attachments={renderableAttachments} />}
                    </>
                  )}

                  <div className={`mt-1 flex items-center gap-1.5 text-[10px] text-[#5B6E84] ${isOutbound ? 'justify-end' : 'justify-start'}`}>
                    {isOutbound && m.adminName && <span className="font-medium">{speakerLabel}</span>}
                    {m.isAutomated && (
                      <span className="inline-flex items-center gap-0.5 rounded bg-black/[0.06] px-1 py-0.5 text-[9px] font-medium">
                        <Bot className="size-2.5" aria-hidden="true" /> Tự động
                      </span>
                    )}
                    {m.aiGenerated && (
                      <span className="inline-flex items-center gap-0.5 rounded bg-violet-100 px-1 py-0.5 text-[9px] font-medium text-violet-800">
                        <Sparkles className="size-2.5" aria-hidden="true" /> AI
                      </span>
                    )}
                    <span className="tabular-nums">{formatMessageTimestamp(m)}</span>
                    {isOutbound && !m.isRemoved && <Check className="size-3 text-[#2457D6]" aria-hidden="true" />}
                  </div>

                  {reactions.length > 0 && (
                    <span
                      data-testid="inbox-message-reactions"
                      aria-label={`Cảm xúc: ${reactions.join(' ')}`}
                      className={`absolute -bottom-2.5 ${isOutbound ? 'left-2' : 'right-2'} inline-flex items-center gap-0.5 rounded-full border border-border/80 bg-white px-1.5 py-0.5 text-[11px] leading-none shadow-xs`}
                    >
                      {reactions.map((emoji, rIdx) => (
                        <span key={`${emoji}-${rIdx}`}>{emoji}</span>
                      ))}
                    </span>
                  )}
                </div>
              </div>
            </Fragment>
          );
        })
      )}
    </div>
  );
}
