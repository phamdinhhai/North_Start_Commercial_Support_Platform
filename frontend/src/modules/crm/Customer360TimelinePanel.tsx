import { useMemo, useState } from 'react';
import {
  Briefcase, Clock, ExternalLink, FileText, Link2, Megaphone,
  MessageSquare, Send, ShoppingCart, StickyNote, Tag,
} from 'lucide-react';
import { Link } from 'react-router';
import { formatLeadStatus, formatShortCode, formatStageLabel } from '@/design-system/terminology';
import type { CrmCustomerLinkedLead, CrmDealRecord } from '@/api/crm-types';
import type { LeadRecord } from '@/providers/north-start';
import { formatW1Money, type W1OrderRecord, type W1QuoteRecord } from '../revenue/w1-commerce-contract';
import { formatVnFullDateTime } from '../inbox/inbox-display-helpers';
import { labelStatus } from '../operations/business-labels';

export interface Customer360TimelineNote {
  readonly id: string;
  readonly body: string;
  readonly authorUserId: string;
  readonly createdAt: string;
}

export interface Customer360TimelineTag {
  readonly tagKey: string;
  readonly tagLabel: string;
  readonly createdAt: string;
}

export interface Customer360InteractionEvent {
  readonly eventId: string;
  readonly kind: 'ad_click' | 'message_in' | 'message_out';
  readonly occurredAt: string;
  readonly timeSource: 'source_message_time' | 'ingested_at';
  readonly conversationId: string;
  readonly pageName: string | null;
  readonly pagePlatform: string | null;
  readonly actorLabel: string | null;
  readonly summary: string;
  readonly adId: string | null;
  readonly adName: string | null;
  readonly campaignName: string | null;
}

type TimelineKind = 'ad_click' | 'message_in' | 'message_out' | 'note' | 'tag' | 'lead' | 'deal' | 'quote' | 'order';
type TimelineFilter = 'all' | 'ads' | 'messages' | 'commercial';

interface UnifiedTimelineEvent {
  readonly id: string;
  readonly kind: TimelineKind;
  readonly occurredAt: string | null;
  readonly sortMs: number;
  readonly badge: string;
  readonly title: string;
  readonly valueLabel?: string;
  readonly detail: string;
  readonly conversationId?: string | null;
}

const TIMELINE_META: Readonly<Record<TimelineKind, { readonly icon: typeof Link2; readonly iconClass: string; readonly pillClass: string }>> = {
  ad_click: { icon: Megaphone, iconClass: 'border-[#B8E6CB] bg-[#E5F7EC] text-[#15803D]', pillClass: 'bg-[#E5F7EC] text-[#115E3B]' },
  message_in: { icon: MessageSquare, iconClass: 'border-sky-200 bg-sky-50 text-sky-700', pillClass: 'bg-sky-50 text-sky-800' },
  message_out: { icon: Send, iconClass: 'border-blue-200 bg-[#EEF4FF] text-[#2457D6]', pillClass: 'bg-[#EEF4FF] text-[#2457D6]' },
  note: { icon: StickyNote, iconClass: 'border-amber-200 bg-amber-50 text-amber-700', pillClass: 'bg-amber-50 text-amber-800' },
  tag: { icon: Tag, iconClass: 'border-slate-200 bg-slate-100 text-slate-700', pillClass: 'bg-slate-100 text-slate-700' },
  lead: { icon: Link2, iconClass: 'border-blue-200 bg-[#EEF4FF] text-[#2457D6]', pillClass: 'bg-[#EEF4FF] text-[#2457D6]' },
  deal: { icon: Briefcase, iconClass: 'border-indigo-200 bg-indigo-50 text-indigo-700', pillClass: 'bg-indigo-50 text-indigo-700' },
  quote: { icon: FileText, iconClass: 'border-teal-200 bg-teal-50 text-teal-700', pillClass: 'bg-teal-50 text-teal-700' },
  order: { icon: ShoppingCart, iconClass: 'border-emerald-200 bg-emerald-50 text-emerald-700', pillClass: 'bg-emerald-50 text-emerald-700' },
};

function toSortMs(iso?: string | null): number {
  if (!iso) return 0;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : 0;
}

export function Customer360TimelinePanel({
  interactionEvents,
  notes,
  tags,
  linkedLeads,
  leadById,
  customerDeals,
  quotes,
  orders,
  openContext,
}: {
  readonly interactionEvents: readonly Customer360InteractionEvent[];
  readonly notes: readonly Customer360TimelineNote[];
  readonly tags: readonly Customer360TimelineTag[];
  readonly linkedLeads: readonly CrmCustomerLinkedLead[];
  readonly leadById: ReadonlyMap<string, LeadRecord>;
  readonly customerDeals: readonly CrmDealRecord[];
  readonly quotes: readonly W1QuoteRecord[];
  readonly orders: readonly W1OrderRecord[];
  readonly openContext: string;
}) {
  const [filter, setFilter] = useState<TimelineFilter>('all');
  const [limit, setLimit] = useState(15);

  const allEvents = useMemo<readonly UnifiedTimelineEvent[]>(() => {
    const list: UnifiedTimelineEvent[] = [
      ...interactionEvents.map((ev): UnifiedTimelineEvent => {
        if (ev.kind === 'ad_click') {
          const title = ev.adName || (ev.adId ? `Quảng cáo #${ev.adId}` : 'Truy cập từ quảng cáo');
          const detailParts = [
            ev.campaignName ? `Chiến dịch: ${ev.campaignName}` : null,
            ev.adId ? `Ad #${ev.adId}` : null,
            ev.pageName ? `Trang: ${ev.pageName}` : null,
          ].filter(Boolean);
          return {
            id: ev.eventId,
            kind: 'ad_click',
            occurredAt: ev.occurredAt,
            sortMs: toSortMs(ev.occurredAt),
            badge: 'Chạm quảng cáo',
            title,
            detail: detailParts.join(' · ') || ev.summary,
            conversationId: ev.conversationId,
          };
        }
        return {
          id: ev.eventId,
          kind: ev.kind,
          occurredAt: ev.occurredAt,
          sortMs: toSortMs(ev.occurredAt),
          badge: ev.kind === 'message_in' ? 'Khách nhắn tin' : `${ev.actorLabel || 'Nhân viên'} phản hồi`,
          title: ev.pageName || 'Hội thoại đa kênh',
          detail: ev.summary,
          conversationId: ev.conversationId,
        };
      }),
      ...notes.map((n): UnifiedTimelineEvent => ({
        id: `note-${n.id}`,
        kind: 'note',
        occurredAt: n.createdAt,
        sortMs: toSortMs(n.createdAt),
        badge: 'Ghi chú',
        title: 'Ghi chú chăm sóc khách hàng',
        detail: n.body,
      })),
      ...tags.map((t): UnifiedTimelineEvent => ({
        id: `tag-${t.tagKey}-${t.createdAt}`,
        kind: 'tag',
        occurredAt: t.createdAt,
        sortMs: toSortMs(t.createdAt),
        badge: 'Gắn nhãn',
        title: t.tagLabel,
        detail: `Đã gắn nhãn phân loại "${t.tagLabel}" vào hồ sơ khách hàng.`,
      })),
      ...linkedLeads.map((l): UnifiedTimelineEvent => {
        const matched = leadById.get(l.leadId);
        const ts = typeof matched?.createdAt === 'string' ? matched.createdAt : null;
        return {
          id: `lead-${l.leadId}`,
          kind: 'lead',
          occurredAt: ts,
          sortMs: toSortMs(ts),
          badge: 'Lead liên kết',
          title: l.displayName ?? matched?.displayName ?? formatShortCode(l.leadId),
          valueLabel: l.status ? formatLeadStatus(l.status).label : undefined,
          detail: openContext || 'Hồ sơ Lead đã liên kết với khách hàng.',
        };
      }),
      ...customerDeals.map((d): UnifiedTimelineEvent => {
        const ts = d.updatedAt ?? d.createdAt ?? null;
        return {
          id: `deal-${d.id ?? d.dealId ?? d.title}`,
          kind: 'deal',
          occurredAt: ts,
          sortMs: toSortMs(ts),
          badge: formatStageLabel(d.stageKey),
          title: d.title,
          valueLabel: typeof d.expectedValueMinor === 'number' ? formatW1Money(d.expectedValueMinor, d.currency ?? 'VND') : undefined,
          detail: 'Cơ hội đang theo dõi trên bảng tiến độ bán hàng.',
        };
      }),
      ...quotes.map((q): UnifiedTimelineEvent => ({
        id: `quote-${q.id}`,
        kind: 'quote',
        occurredAt: q.createdAt,
        sortMs: toSortMs(q.createdAt),
        badge: `Báo giá ${q.quoteNumber} · v${q.versionNo}`,
        title: `Trạng thái: ${labelStatus(q.status)}`,
        valueLabel: formatW1Money(q.totalMinor, q.currency),
        detail: 'Báo giá lưu phiên bản và mức giá cố định theo danh mục tại thời điểm lập.',
      })),
      ...orders.map((o): UnifiedTimelineEvent => ({
        id: `order-${o.id}`,
        kind: 'order',
        occurredAt: o.createdAt,
        sortMs: toSortMs(o.createdAt),
        badge: `Đơn hàng · ${labelStatus(o.orderStatus)}`,
        title: 'Đơn hàng trực tiếp gắn Khách hàng 360',
        valueLabel: formatW1Money(o.grossAmountMinor, o.currency),
        detail: `Doanh thu xác minh: ${o.verifiedRevenueStatus === 'CORROBORATED' && o.verifiedRevenueMinor != null ? formatW1Money(o.verifiedRevenueMinor, o.currency) : 'Chưa đối soát chứng từ'}`,
      })),
    ];
    return list.sort((a, b) => b.sortMs - a.sortMs);
  }, [interactionEvents, notes, tags, linkedLeads, leadById, customerDeals, quotes, orders, openContext]);

  const filtered = useMemo(() => {
    if (filter === 'ads') return allEvents.filter((e) => e.kind === 'ad_click');
    if (filter === 'messages') return allEvents.filter((e) => e.kind === 'message_in' || e.kind === 'message_out');
    if (filter === 'commercial') return allEvents.filter((e) => !['ad_click', 'message_in', 'message_out'].includes(e.kind));
    return allEvents;
  }, [allEvents, filter]);

  const visible = filtered.slice(0, limit);
  const adCount = allEvents.filter((e) => e.kind === 'ad_click').length;
  const msgCount = allEvents.filter((e) => e.kind === 'message_in' || e.kind === 'message_out').length;
  const commCount = allEvents.length - adCount - msgCount;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-[#17233B]">Lịch sử tương tác &amp; Dòng thời gian</h2>
        <div className="flex flex-wrap items-center gap-1 text-[11px]" role="group" aria-label="Lọc dòng thời gian">
          {([
            ['all', `Tất cả (${allEvents.length})`],
            ['ads', `Quảng cáo (${adCount})`],
            ['messages', `Tin nhắn (${msgCount})`],
            ['commercial', `Thương mại (${commCount})`],
          ] as const).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => { setFilter(key); setLimit(15); }}
              className={`rounded-md px-2 py-0.5 font-medium transition-colors ${
                filter === key
                  ? 'bg-[#E7EFFF] font-semibold text-[#244FA8]'
                  : 'text-muted-foreground hover:bg-muted/70 hover:text-foreground'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {visible.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border p-3 text-xs text-muted-foreground">
          Chưa có sự kiện nào trong mục này cho khách hàng.
        </p>
      ) : (
        <ol
          className="relative space-y-2.5 text-xs before:absolute before:bottom-2 before:left-3.5 before:top-2 before:w-px before:bg-border"
          data-testid="c360-timeline-list"
        >
          {visible.map((ev) => {
            const meta = TIMELINE_META[ev.kind];
            const Icon = meta.icon;
            return (
              <li key={ev.id} className="relative flex items-start gap-3" data-testid={`c360-timeline-item-${ev.kind}`}>
                <span className={`relative z-10 grid size-7 shrink-0 place-items-center rounded-full border ${meta.iconClass}`}>
                  <Icon className="size-3.5" aria-hidden="true" />
                </span>
                <div className="min-w-0 flex-1 rounded-lg border border-border/80 bg-background/80 px-3 py-2">
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                      <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${meta.pillClass}`}>{ev.badge}</span>
                      <span className="truncate font-semibold text-[#17233B]">{ev.title}</span>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      {ev.valueLabel && <span className="font-semibold tabular-nums text-[#17233B]">{ev.valueLabel}</span>}
                      <time
                        dateTime={ev.occurredAt ?? undefined}
                        data-testid="c360-event-timestamp"
                        className="inline-flex items-center gap-1 rounded bg-muted/60 px-1.5 py-0.5 text-[10px] font-medium text-[#4A5E75] tabular-nums"
                      >
                        <Clock className="size-2.5 shrink-0" aria-hidden="true" />
                        {ev.occurredAt ? formatVnFullDateTime(ev.occurredAt) : 'Chưa ghi nhận mốc giờ'}
                      </time>
                    </div>
                  </div>
                  <div className="mt-1 flex items-end justify-between gap-2">
                    <p className="min-w-0 flex-1 whitespace-pre-wrap break-words text-muted-foreground">{ev.detail}</p>
                    {ev.conversationId && (
                      <Link
                        to={`/inbox?conversationId=${encodeURIComponent(ev.conversationId)}`}
                        className="inline-flex shrink-0 items-center gap-0.5 text-[10px] font-semibold text-[#2457D6] hover:underline"
                      >
                        Mở chat <ExternalLink className="size-2.5" aria-hidden="true" />
                      </Link>
                    )}
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
      )}

      {filtered.length > visible.length && (
        <button
          type="button"
          onClick={() => setLimit((prev) => prev + 20)}
          className="w-full rounded-lg border border-border bg-card py-1.5 text-xs font-medium text-[#2457D6] hover:bg-muted/40"
        >
          Xem thêm sự kiện ({filtered.length - visible.length} sự kiện cũ hơn)
        </button>
      )}
    </div>
  );
}
