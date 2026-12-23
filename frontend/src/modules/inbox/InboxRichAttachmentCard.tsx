import { useState } from 'react';
import { ExternalLink, Film, MapPin, Megaphone, Play } from 'lucide-react';
import type { ProtectedConversationAttachment } from './protected-conversation-context';
import { getSafeTikTokEmbedUrl, isSafeRenderableMediaUrl } from './inbox-display-helpers';

export function InboxRichAttachmentCard({
  kind,
  att,
  idx,
}: {
  readonly kind: 'ad_click' | 'embed_video' | 'link' | 'address';
  readonly att: ProtectedConversationAttachment;
  readonly idx: number;
}) {
  const [embedOpen, setEmbedOpen] = useState(false);

  if (kind === 'ad_click' || kind === 'embed_video') {
    const safeEmbed = getSafeTikTokEmbedUrl(att.embedUrl ?? att.url);
    const safeLink = isSafeRenderableMediaUrl(att.link);
    const isAd = kind === 'ad_click';
    const caption = att.description?.trim() || att.title?.trim() || '';
    return (
      <div
        data-testid={`media-${isAd ? 'ad-click' : 'embed-video'}-card-${idx}`}
        className="w-[260px] max-w-full overflow-hidden rounded-xl border border-[#DCE5F0] bg-[#0F172A] text-white shadow-sm"
      >
        <div className="flex items-center justify-between gap-2 border-b border-white/10 bg-[#162238] px-2.5 py-1.5 text-[11px]">
          <span className="inline-flex items-center gap-1.5 font-semibold text-white">
            {isAd ? <Megaphone className="size-3 text-[#4ADE80]" aria-hidden="true" /> : <Film className="size-3 text-[#60A5FA]" aria-hidden="true" />}
            {isAd ? 'Quảng cáo TikTok' : 'Video TikTok'}
          </span>
          {att.adId && <span className="truncate font-mono text-[10px] text-white/70">#{att.adId}</span>}
        </div>
        {safeEmbed && embedOpen ? (
          <div className="relative bg-black">
            <iframe
              src={safeEmbed}
              title={caption || (isAd ? 'Video quảng cáo TikTok' : 'Video TikTok')}
              className="h-[380px] w-full border-0"
              allow="autoplay; encrypted-media; picture-in-picture"
              sandbox="allow-scripts allow-same-origin allow-presentation"
              referrerPolicy="no-referrer"
            />
            <button
              type="button"
              onClick={() => setEmbedOpen(false)}
              className="absolute right-2 top-2 rounded-full bg-black/70 px-2 py-0.5 text-[10px] font-medium text-white hover:bg-black"
            >
              Thu gọn
            </button>
          </div>
        ) : (
          <div className="space-y-2 p-2.5">
            {caption && (
              <p className="line-clamp-3 whitespace-pre-wrap text-[11px] leading-relaxed text-white/90" title={caption}>
                {caption}
              </p>
            )}
            <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
              {safeEmbed && (
                <button
                  type="button"
                  onClick={() => setEmbedOpen(true)}
                  data-testid={`media-play-tiktok-${idx}`}
                  className="inline-flex items-center gap-1 rounded-md bg-white px-2.5 py-1 text-[11px] font-semibold text-[#0F172A] transition-colors hover:bg-[#E2E8F0]"
                >
                  <Play className="size-3 fill-current" aria-hidden="true" />
                  Xem video TikTok
                </button>
              )}
              {(safeLink || safeEmbed) && (
                <a
                  href={safeLink ?? safeEmbed!}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 rounded-md border border-white/20 px-2 py-1 text-[11px] font-medium text-white/90 hover:bg-white/10"
                >
                  Mở nguồn <ExternalLink className="size-3" aria-hidden="true" />
                </a>
              )}
            </div>
          </div>
        )}
      </div>
    );
  }

  if (kind === 'link') {
    const safeLink = isSafeRenderableMediaUrl(att.link ?? att.url);
    return (
      <div
        data-testid={`media-link-card-${idx}`}
        className="w-full max-w-[280px] overflow-hidden rounded-xl border border-border/80 bg-white text-[11px] text-[#17233B] shadow-2xs"
      >
        <div className="space-y-1 p-2.5">
          {att.title && <p className="line-clamp-2 font-semibold text-[#17233B]">{att.title}</p>}
          {att.message && (
            <p className="rounded-md bg-[#F4F7FB] px-2 py-1 text-[11px] text-[#3B4C63]">
              {att.senderName ? <span className="font-semibold">{att.senderName}: </span> : null}
              “{att.message}”
            </p>
          )}
          {safeLink && (
            <a
              href={safeLink}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 pt-0.5 font-medium text-[#2457D6] hover:underline"
            >
              Mở bài viết / liên kết <ExternalLink className="size-3" aria-hidden="true" />
            </a>
          )}
        </div>
      </div>
    );
  }

  return (
    <div
      data-testid={`media-address-card-${idx}`}
      className="inline-flex items-center gap-1.5 rounded-lg bg-black/[0.04] px-2.5 py-1 text-[11px] text-[#344E73]"
    >
      <MapPin className="size-3 shrink-0 text-[#2457D6]" aria-hidden="true" />
      <span>{att.message || 'Địa chỉ khách hàng'}</span>
    </div>
  );
}
