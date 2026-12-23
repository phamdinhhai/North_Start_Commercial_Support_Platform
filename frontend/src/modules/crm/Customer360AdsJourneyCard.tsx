import { useState } from 'react';
import { ChevronDown, ChevronUp, Clock, ExternalLink, Megaphone } from 'lucide-react';
import { Link } from 'react-router';
import { formatVnFullDateTime } from '../inbox/inbox-display-helpers';

export interface Customer360AdTouchpoint {
  readonly touchpointId: string;
  readonly adId: string | null;
  readonly postId: string | null;
  readonly adName: string | null;
  readonly adGroupName: string | null;
  readonly campaignId: string | null;
  readonly campaignName: string | null;
  readonly platform: string;
  readonly conversationId: string | null;
  readonly pageName: string | null;
  readonly occurredAt: string | null;
  readonly embedUrl: string | null;
  readonly source: 'chat_ad_click' | 'conversation_referral' | 'customer_profile';
}

function formatAdPlatform(platform?: string | null): string {
  const p = (platform ?? '').toLowerCase();
  if (p.includes('tiktok')) return 'TikTok Ads';
  if (p.includes('meta') || p.includes('facebook') || p.includes('instagram')) return 'Meta Ads';
  return 'Quảng cáo';
}

export function Customer360AdsJourneyCard({
  touchpoints,
}: {
  readonly touchpoints: readonly Customer360AdTouchpoint[];
}) {
  const [expanded, setExpanded] = useState(false);

  if (touchpoints.length === 0) {
    return (
      <div className="rounded-lg border border-border/80 bg-muted/20 p-3 text-xs" data-testid="c360-ads-journey-empty">
        <p className="flex items-center gap-1.5 font-semibold text-[#17233B]">
          <Megaphone className="size-3.5 text-muted-foreground" aria-hidden="true" />
          Nguồn quảng cáo
        </p>
        <p className="mt-1 text-muted-foreground">Chưa ghi nhận lượt truy cập từ quảng cáo cho khách hàng này.</p>
      </div>
    );
  }

  const distinctAdCount = new Set(touchpoints.map((t) => t.adId ?? t.postId ?? t.touchpointId)).size;
  const visible = expanded ? touchpoints : touchpoints.slice(0, 4);

  return (
    <div
      className="space-y-2.5 rounded-lg border border-[#B8E6CB] bg-[#F3FBF6] p-3 text-xs"
      data-testid="c360-ads-journey-card"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-1.5 font-semibold text-[#115E3B]">
          <Megaphone className="size-3.5 text-[#15803D]" aria-hidden="true" />
          Nguồn &amp; Hành trình Quảng cáo
        </p>
        <span className="rounded-full bg-[#DCFCE7] px-2 py-0.5 text-[10px] font-semibold text-[#14532D] tabular-nums">
          {distinctAdCount} mẫu QC · {touchpoints.length} lượt chạm
        </span>
      </div>

      <ol className="space-y-2" data-testid="c360-ads-touchpoints-list">
        {visible.map((tp, idx) => {
          const title = tp.adName?.trim() || (tp.adId ? `Quảng cáo #${tp.adId}` : tp.postId ? `Bài viết #${tp.postId}` : 'Quảng cáo');
          return (
            <li
              key={tp.touchpointId || `${tp.adId ?? 'ad'}-${idx}`}
              className="rounded-md border border-[#CBEBD7] bg-white/95 p-2.5 shadow-2xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <span className="inline-flex items-center gap-1 rounded bg-[#E5F7EC] px-1.5 py-0.5 text-[10px] font-semibold text-[#115E3B]">
                  {formatAdPlatform(tp.platform)}
                </span>
                <span className="inline-flex items-center gap-1 text-[10px] font-medium text-[#4A5E75] tabular-nums">
                  <Clock className="size-2.5 shrink-0" aria-hidden="true" />
                  {tp.occurredAt ? formatVnFullDateTime(tp.occurredAt) : 'Chưa ghi nhận mốc giờ'}
                </span>
              </div>
              <p className="mt-1 line-clamp-2 font-semibold text-[#17233B]" title={title}>
                {title}
              </p>
              {(tp.campaignName || tp.adGroupName) && (
                <p className="mt-0.5 truncate text-[11px] text-[#3B4C63]" title={tp.campaignName ?? tp.adGroupName ?? ''}>
                  {tp.campaignName ? `Chiến dịch: ${tp.campaignName}` : `Nhóm QC: ${tp.adGroupName}`}
                </p>
              )}
              <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[10px] text-muted-foreground">
                <span className="truncate font-mono">
                  {tp.adId ? `Ad #${tp.adId}` : tp.postId ? `Post #${tp.postId}` : ''}
                  {tp.pageName ? ` · ${tp.pageName}` : ''}
                </span>
                {tp.conversationId && (
                  <Link
                    to={`/inbox?conversationId=${encodeURIComponent(tp.conversationId)}`}
                    className="inline-flex shrink-0 items-center gap-0.5 font-sans font-semibold text-[#2457D6] hover:underline"
                  >
                    Xem hội thoại <ExternalLink className="size-2.5" aria-hidden="true" />
                  </Link>
                )}
              </div>
            </li>
          );
        })}
      </ol>

      {touchpoints.length > 4 && (
        <button
          type="button"
          onClick={() => setExpanded((p) => !p)}
          data-testid="c360-ads-toggle-more"
          className="inline-flex w-full items-center justify-center gap-1 rounded-md border border-[#B8E6CB] bg-white py-1 text-[11px] font-semibold text-[#115E3B] hover:bg-[#E5F7EC]"
        >
          {expanded ? (
            <>Thu gọn <ChevronUp className="size-3.5" aria-hidden="true" /></>
          ) : (
            <>Xem tất cả {touchpoints.length} lượt chạm quảng cáo <ChevronDown className="size-3.5" aria-hidden="true" /></>
          )}
        </button>
      )}
    </div>
  );
}
