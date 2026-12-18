import { useState } from 'react';
import { AlertCircle, Download, FileText, ImageOff, Maximize2, X } from 'lucide-react';
import type { ProtectedConversationAttachment } from './protected-conversation-context';
import { formatAttachmentBadge, isSafeRenderableMediaUrl } from './inbox-display-helpers';

export function InboxMediaAttachmentView({
  attachments,
}: {
  readonly attachments: readonly ProtectedConversationAttachment[];
}) {
  const [failedUrls, setFailedUrls] = useState<ReadonlySet<string>>(() => new Set());
  const [lightbox, setLightbox] = useState<{ readonly url: string; readonly label: string } | null>(null);

  if (!attachments.length) return null;

  const markFailed = (url: string) => {
    setFailedUrls((prev) => {
      const next = new Set(prev);
      next.add(url);
      return next;
    });
  };

  return (
    <div className="mt-2 space-y-1.5" data-testid="inbox-media-attachments">
      <div className="flex flex-wrap gap-2">
        {attachments.map((att, idx) => {
          const key = att.id ?? `${att.kind}-${idx}`;
          const candidateUrl = isSafeRenderableMediaUrl(att.previewUrl ?? att.url);
          const isUnavailable =
            att.assetState === 'expired' ||
            att.assetState === 'unavailable' ||
            att.assetState === 'unsupported' ||
            !candidateUrl ||
            failedUrls.has(candidateUrl);

          if (att.kind === 'image' || att.kind === 'sticker') {
            if (isUnavailable) {
              return (
                <div
                  key={key}
                  data-testid={`media-degraded-${att.kind}`}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50/80 px-2.5 py-1.5 text-[11px] font-medium text-amber-900"
                >
                  <ImageOff className="size-3.5 shrink-0" aria-hidden="true" />
                  <span>
                    {formatAttachmentBadge(att)}
                    {att.assetState === 'expired' ? ' · Liên kết đã hết hạn' : ' · Không khả dụng'}
                  </span>
                </div>
              );
            }
            const label = att.fileName || (att.kind === 'sticker' ? 'Nhãn dán' : 'Hình ảnh đính kèm');
            return (
              <div key={key} className="group relative overflow-hidden rounded-lg border border-border/80 bg-white">
                <button
                  type="button"
                  onClick={() => setLightbox({ url: candidateUrl, label })}
                  aria-label={`Xem phóng to ${label}`}
                  data-testid={`media-image-trigger-${idx}`}
                  className="block focus:outline-none focus:ring-2 focus:ring-[#2457D6]"
                >
                  <img
                    src={candidateUrl}
                    alt={label}
                    loading="lazy"
                    onError={() => markFailed(candidateUrl)}
                    className={
                      att.kind === 'sticker'
                        ? 'h-16 w-16 object-contain p-1'
                        : 'max-h-44 max-w-[220px] object-cover'
                    }
                  />
                  <span className="absolute bottom-1 right-1 inline-flex items-center gap-0.5 rounded bg-black/65 px-1.5 py-0.5 text-[10px] text-white opacity-90">
                    <Maximize2 className="size-2.5" aria-hidden="true" />
                    {att.kind === 'sticker' ? 'Sticker' : 'Xem ảnh'}
                  </span>
                </button>
              </div>
            );
          }

          if (att.kind === 'video') {
            if (isUnavailable) {
              return (
                <div
                  key={key}
                  data-testid="media-degraded-video"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50/80 px-2.5 py-1.5 text-[11px] font-medium text-amber-900"
                >
                  <AlertCircle className="size-3.5 shrink-0" aria-hidden="true" />
                  <span>{formatAttachmentBadge(att)} · Video chưa khả dụng</span>
                </div>
              );
            }
            return (
              <video
                key={key}
                controls
                preload="metadata"
                src={candidateUrl}
                aria-label={att.fileName || 'Video đính kèm'}
                data-testid={`media-video-player-${idx}`}
                className="max-h-48 max-w-[260px] rounded-lg border border-border bg-black"
              />
            );
          }

          if (att.kind === 'audio') {
            if (isUnavailable) {
              return (
                <div
                  key={key}
                  data-testid="media-degraded-audio"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50/80 px-2.5 py-1.5 text-[11px] font-medium text-amber-900"
                >
                  <AlertCircle className="size-3.5 shrink-0" aria-hidden="true" />
                  <span>{formatAttachmentBadge(att)} · Âm thanh chưa khả dụng</span>
                </div>
              );
            }
            return (
              <audio
                key={key}
                controls
                preload="metadata"
                src={candidateUrl}
                aria-label={att.fileName || 'Tin nhắn thoại'}
                data-testid={`media-audio-player-${idx}`}
                className="h-9 max-w-[260px]"
              />
            );
          }

          return (
            <div
              key={key}
              data-testid={`media-file-card-${idx}`}
              className="inline-flex items-center gap-2 rounded-lg border border-border bg-white px-2.5 py-1.5 text-[11px] text-[#17233B]"
            >
              <FileText className="size-3.5 shrink-0 text-[#2457D6]" aria-hidden="true" />
              <span className="max-w-[160px] truncate font-medium">{att.fileName || formatAttachmentBadge(att)}</span>
              {candidateUrl && !isUnavailable ? (
                <a
                  href={candidateUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-0.5 text-[#2457D6] hover:underline"
                >
                  <Download className="size-3" aria-hidden="true" />
                  <span>Tải tệp</span>
                </a>
              ) : (
                <span className="text-[10px] text-amber-800">Chưa khả dụng</span>
              )}
            </div>
          );
        })}
      </div>

      {lightbox && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Xem trước ${lightbox.label}`}
          data-testid="inbox-media-lightbox"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
          onClick={() => setLightbox(null)}
        >
          <div
            className="relative max-h-[88vh] max-w-[90vw] rounded-xl bg-white p-3 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-2 flex items-center justify-between gap-4">
              <p className="truncate text-xs font-semibold text-[#17233B]">{lightbox.label}</p>
              <button
                type="button"
                aria-label="Đóng xem trước ảnh"
                onClick={() => setLightbox(null)}
                className="rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <X className="size-4" />
              </button>
            </div>
            <img src={lightbox.url} alt={lightbox.label} className="max-h-[76vh] max-w-[84vw] rounded-lg object-contain" />
          </div>
        </div>
      )}
    </div>
  );
}
