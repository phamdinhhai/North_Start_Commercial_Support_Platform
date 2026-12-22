import { useEffect, useState } from 'react';
import {
  AlertCircle,
  Download,
  ExternalLink,
  FileText,
  ImageOff,
  Info,
  Loader2,
  Maximize2,
  X,
} from 'lucide-react';
import type { ProtectedConversationAttachment } from './protected-conversation-context';
import {
  formatAttachmentBadge,
  isSafeRenderableMediaUrl,
  normalizeAssetState,
  normalizeAttachmentKind,
} from './inbox-display-helpers';

function localizeMediaReason(state?: string, reason?: string | null): string {
  if (reason && reason.trim()) return reason.trim();
  switch (state) {
    case 'expired': return 'Liên kết đã hết hạn';
    case 'denied': return 'Không có quyền truy cập tệp này';
    case 'unsupported': return 'Định dạng chưa hỗ trợ xem trước';
    case 'unavailable': return 'Tệp phương tiện không khả dụng';
    default: return 'Không khả dụng';
  }
}

function useAuthenticatedMediaSrc(rawUrl: string | null, disabled: boolean): {
  readonly src: string | null;
  readonly loading: boolean;
  readonly errorReason: string | null;
} {
  const isProtectedStream = Boolean(rawUrl && rawUrl.startsWith('/v1/media/'));
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(isProtectedStream && !disabled);
  const [errorReason, setErrorReason] = useState<string | null>(null);

  useEffect(() => {
    if (!rawUrl || disabled || !isProtectedStream) {
      setBlobUrl(null);
      setLoading(false);
      setErrorReason(null);
      return;
    }
    const controller = new AbortController();
    let createdUrl: string | null = null;
    setLoading(true);
    setErrorReason(null);

    void fetch(rawUrl, {
      credentials: 'same-origin',
      cache: 'no-store',
      signal: controller.signal,
    })
      .then(async (res) => {
        if (!res.ok) {
          if (res.status === 401 || res.status === 403) {
            throw new Error('Không có quyền xem tệp phương tiện này');
          }
          if (res.status === 410) {
            throw new Error('Liên kết tệp phương tiện đã hết hạn');
          }
          if (res.status === 404) {
            throw new Error('Chế độ chỉ tham chiếu — tính năng tải tệp nhị phân chưa được bật');
          }
          throw new Error('Tệp phương tiện hiện không khả dụng');
        }
        const blob = await res.blob();
        if (controller.signal.aborted) return;
        createdUrl = URL.createObjectURL(blob);
        setBlobUrl(createdUrl);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setBlobUrl(null);
        setErrorReason(err instanceof Error ? err.message : 'Không thể tải tệp phương tiện');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => {
      controller.abort();
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [rawUrl, disabled, isProtectedStream]);

  if (disabled || !rawUrl) return { src: null, loading: false, errorReason: null };
  if (!isProtectedStream) return { src: rawUrl, loading: false, errorReason: null };
  return { src: blobUrl, loading, errorReason };
}

function AttachmentItem({
  att,
  idx,
  onOpenLightbox,
}: {
  readonly att: ProtectedConversationAttachment;
  readonly idx: number;
  readonly onOpenLightbox: (payload: { readonly url: string; readonly label: string }) => void;
}) {
  const [renderFailed, setRenderFailed] = useState(false);
  const kind = normalizeAttachmentKind(att);
  const state = normalizeAssetState(att.assetState);
  const isSameOriginGovernedUrl = (url: string | null): string | null => {
    if (!url) return null;
    if (url.startsWith('/v1/media/') || url.startsWith('data:') || url.startsWith('blob:')) return url;
    return null;
  };
  const primaryUrl = isSameOriginGovernedUrl(isSafeRenderableMediaUrl(att.streamUrl ?? att.previewUrl ?? att.url));
  const posterUrl = isSameOriginGovernedUrl(isSafeRenderableMediaUrl(att.previewUrl));
  const referenceOnlyHold = state === 'reference_only' && !primaryUrl;
  const blockedByState =
    referenceOnlyHold || state === 'expired' || state === 'unavailable' || state === 'unsupported' || state === 'denied';

  const { src, loading, errorReason } = useAuthenticatedMediaSrc(
    primaryUrl,
    blockedByState || kind === 'template' || kind === 'system_message',
  );

  if (kind === 'system_message') {
    const text = att.message?.trim() || att.title?.trim() || formatAttachmentBadge(att);
    return (
      <div
        data-testid={`media-system-card-${idx}`}
        className="inline-flex items-start gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[11px] text-slate-700"
      >
        <Info className="mt-0.5 size-3.5 shrink-0 text-slate-500" aria-hidden="true" />
        <span className="whitespace-pre-wrap">{text}</span>
      </div>
    );
  }

  if (kind === 'template') {
    const safeButtons = (att.buttons ?? []).filter((b) => Boolean(b?.title?.trim()));
    const safeLink = isSafeRenderableMediaUrl(att.link ?? att.url);
    return (
      <div
        data-testid={`media-template-card-${idx}`}
        className="w-full max-w-[280px] overflow-hidden rounded-lg border border-border bg-white text-[11px] text-[#17233B] shadow-2xs"
      >
        {posterUrl && (
          <img
            src={posterUrl}
            alt={att.title || 'Ảnh thẻ đính kèm'}
            loading="lazy"
            className="max-h-32 w-full object-cover"
          />
        )}
        <div className="space-y-1 p-2.5">
          {att.title && <p className="font-semibold text-[#17233B]">{att.title}</p>}
          {att.message && <p className="whitespace-pre-wrap text-muted-foreground">{att.message}</p>}
          {safeButtons.length > 0 && (
            <div className="flex flex-col gap-1 pt-1">
              {safeButtons.map((btn, bIdx) => {
                const btnUrl = isSafeRenderableMediaUrl(btn.url);
                return btnUrl ? (
                  <a
                    key={`${btn.title}-${bIdx}`}
                    href={btnUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center justify-center gap-1 rounded-md border border-[#2457D6]/30 bg-[#EEF4FF]/60 px-2 py-1 font-medium text-[#2457D6] hover:bg-[#EEF4FF]"
                  >
                    <span className="truncate">{btn.title}</span>
                    <ExternalLink className="size-3 shrink-0" aria-hidden="true" />
                  </a>
                ) : (
                  <span
                    key={`${btn.title}-${bIdx}`}
                    className="rounded-md border border-border bg-muted/40 px-2 py-1 text-center font-medium text-muted-foreground"
                  >
                    {btn.title}
                  </span>
                );
              })}
            </div>
          )}
          {safeButtons.length === 0 && safeLink && (
            <a
              href={safeLink}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 pt-0.5 font-medium text-[#2457D6] hover:underline"
            >
              Mở liên kết <ExternalLink className="size-3" aria-hidden="true" />
            </a>
          )}
        </div>
      </div>
    );
  }

  if (loading) {
    return (
      <div
        data-testid={`media-loading-${kind}`}
        className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-muted/30 px-2.5 py-1.5 text-[11px] text-muted-foreground"
      >
        <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
        <span>Đang tải {formatAttachmentBadge(att)}…</span>
      </div>
    );
  }

  const isUnavailable = blockedByState || !src || Boolean(errorReason) || renderFailed;
  const degradedReason = errorReason
    || (referenceOnlyHold ? 'Chế độ chỉ tham chiếu — tính năng tải tệp nhị phân chưa được bật' : localizeMediaReason(state, att.unavailableReason));

  if (kind === 'image' || kind === 'sticker') {
    if (isUnavailable || !src) {
      return (
        <div
          data-testid={`media-degraded-${kind}`}
          className="inline-flex items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50/80 px-2.5 py-1.5 text-[11px] font-medium text-amber-900"
        >
          <ImageOff className="size-3.5 shrink-0" aria-hidden="true" />
          <span>{formatAttachmentBadge(att)} · {degradedReason}</span>
        </div>
      );
    }
    const label = att.fileName || att.title || (kind === 'sticker' ? 'Nhãn dán' : 'Hình ảnh đính kèm');
    return (
      <div className="group relative overflow-hidden rounded-lg border border-border/80 bg-white">
        <button
          type="button"
          onClick={() => onOpenLightbox({ url: src, label })}
          aria-label={`Xem phóng to ${label}`}
          data-testid={`media-image-trigger-${idx}`}
          className="block focus:outline-none focus:ring-2 focus:ring-[#2457D6]"
        >
          <img
            src={src}
            alt={label}
            loading="lazy"
            onError={() => setRenderFailed(true)}
            className={
              kind === 'sticker'
                ? 'h-16 w-16 object-contain p-1'
                : 'max-h-44 max-w-[220px] object-cover'
            }
          />
          <span className="absolute bottom-1 right-1 inline-flex items-center gap-0.5 rounded bg-black/65 px-1.5 py-0.5 text-[10px] text-white opacity-90">
            <Maximize2 className="size-2.5" aria-hidden="true" />
            {kind === 'sticker' ? 'Sticker' : 'Xem ảnh'}
          </span>
        </button>
      </div>
    );
  }

  if (kind === 'video') {
    if (isUnavailable || !src) {
      return (
        <div
          data-testid="media-degraded-video"
          className="inline-flex items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50/80 px-2.5 py-1.5 text-[11px] font-medium text-amber-900"
        >
          <AlertCircle className="size-3.5 shrink-0" aria-hidden="true" />
          <span>{formatAttachmentBadge(att)} · {degradedReason}</span>
        </div>
      );
    }
    return (
      <video
        controls
        preload="metadata"
        poster={posterUrl && !posterUrl.startsWith('/v1/media/') ? posterUrl : undefined}
        src={src}
        onError={() => setRenderFailed(true)}
        aria-label={att.fileName || att.title || 'Video đính kèm'}
        data-testid={`media-video-player-${idx}`}
        className="max-h-48 max-w-[260px] rounded-lg border border-border bg-black"
      />
    );
  }

  if (kind === 'audio') {
    if (isUnavailable || !src) {
      return (
        <div
          data-testid="media-degraded-audio"
          className="inline-flex items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50/80 px-2.5 py-1.5 text-[11px] font-medium text-amber-900"
        >
          <AlertCircle className="size-3.5 shrink-0" aria-hidden="true" />
          <span>{formatAttachmentBadge(att)} · {degradedReason}</span>
        </div>
      );
    }
    return (
      <audio
        controls
        preload="metadata"
        src={src}
        onError={() => setRenderFailed(true)}
        aria-label={att.fileName || att.title || 'Tin nhắn thoại'}
        data-testid={`media-audio-player-${idx}`}
        className="h-9 max-w-[260px]"
      />
    );
  }

  const fileLabel = att.fileName || att.title || formatAttachmentBadge(att);
  return (
    <div
      data-testid={`media-file-card-${idx}`}
      className="inline-flex items-center gap-2 rounded-lg border border-border bg-white px-2.5 py-1.5 text-[11px] text-[#17233B]"
    >
      <FileText className="size-3.5 shrink-0 text-[#2457D6]" aria-hidden="true" />
      <span className="max-w-[160px] truncate font-medium">{fileLabel}</span>
      {src && !isUnavailable ? (
        <a
          href={src}
          download={att.fileName || undefined}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-0.5 text-[#2457D6] hover:underline"
        >
          <Download className="size-3" aria-hidden="true" />
          <span>Tải tệp</span>
        </a>
      ) : (
        <span className="text-[10px] text-amber-800">{degradedReason}</span>
      )}
    </div>
  );
}

export function InboxMediaAttachmentView({
  attachments,
}: {
  readonly attachments: readonly ProtectedConversationAttachment[];
}) {
  const [lightbox, setLightbox] = useState<{ readonly url: string; readonly label: string } | null>(null);

  useEffect(() => {
    if (!lightbox) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        setLightbox(null);
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [lightbox]);

  if (!attachments.length) return null;

  return (
    <div className="mt-2 space-y-1.5" data-testid="inbox-media-attachments">
      <div className="flex flex-wrap gap-2">
        {attachments.map((att, idx) => (
          <AttachmentItem
            key={att.id ?? att.mediaAssetId ?? `${normalizeAttachmentKind(att)}-${idx}`}
            att={att}
            idx={idx}
            onOpenLightbox={setLightbox}
          />
        ))}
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
