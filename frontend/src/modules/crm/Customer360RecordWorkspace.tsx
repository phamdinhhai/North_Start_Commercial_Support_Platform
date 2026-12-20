import { useEffect, useState } from 'react';
import {
  ArrowLeft, Briefcase, Clock, ExternalLink, FileText, Link2, MessageSquare,
  RefreshCcw, Repeat, ShoppingCart, UserRound,
} from 'lucide-react';
import { Link } from 'react-router';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { StatusChip } from '@/design-system/components';
import { StageStepper, type StageStepSpec } from '@/design-system/pdx-primitives';
import { formatLeadStatus, formatShortCode, formatStageLabel, formatWorkItemStatus } from '@/design-system/terminology';
import { useRemote } from '@/app/shared';
import { formatVnd, type CrmCustomerLinkedLead, type CrmCustomerRecord, type CrmDealRecord } from '@/api/crm-types';
import type { LeadRecord } from '@/providers/north-start';
import { formatW1Money, type W1OrderRecord, type W1QuoteRecord } from '../revenue/w1-commerce-contract';
import { CustomerAvatar, NativePlatformBadge } from '../inbox/InboxCustomerAvatar';
import { formatQueueTimestamp, formatVnFullDateTime, maskShortId, nativePlatformLabel } from '../inbox/inbox-display-helpers';
import { CopyableContactChip } from './CopyableContactChip';
import { CustomerIntelligenceSection } from './CustomerIntelligenceSection';
import { Customer360MediaAndNotesTab } from './Customer360MediaAndNotesTab';
import { CustomerSuccessRetentionPanel } from './CustomerSuccessRetentionPanel';

type WorkspaceTab = 'overview' | 'conversations' | 'notes' | 'deals' | 'commerce' | 'tasks';
type TimelineKind = 'lead' | 'deal' | 'quote' | 'order';

interface TimelineEventItem {
  readonly id: string; readonly kind: TimelineKind; readonly badge: string;
  readonly title: string; readonly valueLabel?: string; readonly detail: string;
}

interface CustomerTimelineConversation {
  readonly conversationId: string;
  readonly pageId: string | null;
  readonly pageName?: string | null;
  readonly pagePlatform?: string | null;
  readonly lastActivityAt: string;
  readonly messageCount: number;
}

const TIMELINE_META: Readonly<Record<TimelineKind, { readonly icon: typeof Link2; readonly iconClass: string; readonly pillClass: string }>> = {
  lead: { icon: Link2, iconClass: 'border-blue-200 bg-[#EEF4FF] text-[#2457D6]', pillClass: 'bg-[#EEF4FF] text-[#2457D6]' },
  deal: { icon: Briefcase, iconClass: 'border-indigo-200 bg-indigo-50 text-indigo-700', pillClass: 'bg-indigo-50 text-indigo-700' },
  quote: { icon: FileText, iconClass: 'border-teal-200 bg-teal-50 text-teal-700', pillClass: 'bg-teal-50 text-teal-700' },
  order: { icon: ShoppingCart, iconClass: 'border-emerald-200 bg-emerald-50 text-emerald-700', pillClass: 'bg-emerald-50 text-emerald-700' },
};

interface QueueWorkItem {
  readonly id?: string; readonly leadId?: string; readonly action?: string;
  readonly status: string; readonly dueAt?: string; readonly actorDisplayName?: string;
}

function buildStageSteps(stageKey?: string): readonly StageStepSpec[] {
  const order = [
    { key: 'new_inquiry', label: 'Tiếp nhận' },
    { key: 'qualified', label: 'Đang tư vấn' },
    { key: 'proposal_sent', label: 'Báo giá' },
    { key: 'won', label: 'Chốt đơn' },
  ];
  const norm = (stageKey ?? '').toLowerCase();
  const curIdx = Math.max(0, order.findIndex((s) => norm.includes(s.key.split('_')[0]!)));
  return order.map((s, idx) => ({
    key: s.key, label: s.label,
    state: idx < curIdx ? 'completed' : idx === curIdx ? 'current' : 'upcoming',
  }));
}

function formatGenderLabel(gender?: string | null): string | null {
  if (!gender) return null;
  const g = gender.trim().toLowerCase();
  if (g === 'male' || g === 'nam') return 'Nam';
  if (g === 'female' || g === 'nữ' || g === 'nu') return 'Nữ';
  return gender;
}

export function Customer360RecordWorkspace({
  customer, leadById, allDeals, canUseW1Commerce, canCreateRepeatEpisode, canManageLinks,
  revision, onBack, onOpenCommerce, onOpenRepeat, onOpenLinkLead,
}: {
  readonly customer: CrmCustomerRecord;
  readonly leadById: ReadonlyMap<string, LeadRecord>;
  readonly allDeals: readonly CrmDealRecord[];
  readonly canUseW1Commerce: boolean;
  readonly canCreateRepeatEpisode: boolean;
  readonly canManageLinks: boolean;
  readonly revision: number;
  readonly onBack: () => void;
  readonly onOpenCommerce: () => void;
  readonly onOpenRepeat: () => void;
  readonly onOpenLinkLead: () => void;
}) {
  const [tab, setTab] = useState<WorkspaceTab>('overview');
  const customerId = customer.customerId ?? customer.id ?? '';
  const rawLinked: readonly CrmCustomerLinkedLead[] =
    customer.linkedLeads ?? (customer.linkedLeadIds ?? []).map((id) => ({ leadId: id }));
  const linkedLeads = rawLinked.map((entry) => {
    const matched = leadById.get(entry.leadId);
    return { ...entry, displayName: entry.displayName ?? matched?.displayName, status: entry.status ?? matched?.status };
  });
  const linkedIdSet = new Set(linkedLeads.map((l) => l.leadId));
  const customerDeals = allDeals.filter((d) => d.customerId === customerId || linkedIdSet.has(d.leadId));
  const openContext = customer.notes?.trim()
    || linkedLeads.map((l) => leadById.get(l.leadId)?.currentContext).find((c): c is string => typeof c === 'string' && c.trim().length > 0)
    || '';

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape' && !document.querySelector('[role="dialog"][aria-modal="true"]')) onBack();
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onBack]);

  const ordersRes = useRemote<{ items?: W1OrderRecord[] }>(
    customerId ? `/v1/revenue/orders?customerId=${encodeURIComponent(customerId)}` : null,
    revision,
  );
  const quotesRes = useRemote<{ items?: W1QuoteRecord[] }>(
    customerId ? `/v1/revenue/quotes?customerId=${encodeURIComponent(customerId)}` : null,
    revision,
  );
  const timelineRes = useRemote<{ conversations?: readonly CustomerTimelineConversation[] }>(
    customerId ? `/v1/crm/customers/${encodeURIComponent(customerId)}/timeline` : null,
    revision,
  );
  const queueRes = useRemote<{ items?: QueueWorkItem[] }>('/v1/pilot/queue?limit=50', revision);

  const orders = ordersRes.data?.items ?? [];
  const quotes = quotesRes.data?.items ?? [];
  const conversations = timelineRes.data?.conversations ?? [];
  const linkedLeadIds = new Set(linkedLeads.map((l) => l.leadId));
  const relatedTasks = (queueRes.data?.items ?? []).filter((w) => Boolean(w.leadId && linkedLeadIds.has(w.leadId)));
  const primaryDeal = customerDeals[0];
  const primaryLead = linkedLeads[0] ? leadById.get(linkedLeads[0].leadId) : undefined;
  const ownerLabel = primaryDeal?.ownerUserId ?? primaryLead?.ownerUserId ?? null;
  const contactPoints = customer.contactPoints ?? [];
  const channels = customer.channels ?? [];
  const isRepeat = customerDeals.length > 1 || linkedLeads.length > 1;
  const genderLabel = formatGenderLabel(customer.gender);

  const timelineEvents: readonly TimelineEventItem[] = [
    ...conversations.map((cv): TimelineEventItem => ({
      id: `conv-${cv.conversationId}`, kind: 'lead', badge: `${cv.messageCount} tin nhắn`,
      title: cv.pageName || 'Hội thoại đồng bộ',
      detail: `Hoạt động gần nhất: ${cv.lastActivityAt ? new Date(cv.lastActivityAt).toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' }) : 'Chưa rõ'}`,
    })),
    ...linkedLeads.map((l): TimelineEventItem => ({
      id: `lead-${l.leadId}`, kind: 'lead', badge: 'Lead liên kết',
      title: l.displayName ?? formatShortCode(l.leadId),
      valueLabel: l.status ? formatLeadStatus(l.status).label : undefined,
      detail: openContext || 'Liên kết thủ công có kiểm chứng (I-01/I-06, không tự gộp danh tính).',
    })),
    ...customerDeals.map((d): TimelineEventItem => ({
      id: `deal-${d.id ?? d.dealId ?? d.title}`, kind: 'deal', badge: formatStageLabel(d.stageKey),
      title: d.title,
      valueLabel: typeof d.expectedValueMinor === 'number' ? formatW1Money(d.expectedValueMinor, d.currency ?? 'VND') : undefined,
      detail: 'Cơ hội đang theo dõi trên bảng tiến độ bán hàng.',
    })),
    ...quotes.map((q): TimelineEventItem => ({
      id: `quote-${q.id}`, kind: 'quote', badge: `Báo giá ${q.quoteNumber} · v${q.versionNo}`,
      title: `Trạng thái: ${q.status}`, valueLabel: formatW1Money(q.totalMinor, q.currency),
      detail: 'Báo giá có phiên bản và snapshot giá bất biến từ danh mục.',
    })),
    ...orders.map((o): TimelineEventItem => ({
      id: `order-${o.id}`, kind: 'order', badge: `Đơn hàng · ${o.orderStatus}`,
      title: 'Đơn hàng trực tiếp gắn Khách hàng 360', valueLabel: formatW1Money(o.grossAmountMinor, o.currency),
      detail: `Doanh thu xác minh: ${o.verifiedRevenueStatus === 'CORROBORATED' && o.verifiedRevenueMinor != null ? formatW1Money(o.verifiedRevenueMinor, o.currency) : 'UNKNOWN (chờ đối soát chứng từ)'}`,
    })),
  ];

  return (
    <div className="space-y-3" data-testid="customer-360-workspace">
      <div className="space-y-3 rounded-xl border border-border bg-card p-4 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 pb-2.5 text-xs">
          <button
            type="button" onClick={onBack} data-testid="customer-360-back-btn"
            className="inline-flex items-center gap-1.5 font-semibold text-[#2457D6] hover:underline"
          >
            <ArrowLeft className="size-3.5" aria-hidden="true" /> Quay lại danh bạ Khách hàng 360
          </button>
          <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
            <span className="inline-flex items-center gap-1 rounded-md bg-muted/60 px-2 py-0.5 text-foreground">
              <UserRound className="size-3 text-muted-foreground" aria-hidden="true" />
              Phụ trách: <strong className="font-medium">{ownerLabel ? formatShortCode(ownerLabel) : 'Chưa phân công'}</strong>
            </span>
            <span className="hidden sm:inline">·</span>
            <span>{conversations.length} Hội thoại · {linkedLeads.length} Lead · {customerDeals.length} Cơ hội</span>
          </div>
        </div>

        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 items-start gap-3">
            <CustomerAvatar
              name={customer.displayName}
              avatarUrl={customer.avatarUrl}
              seed={customerId}
              size="lg"
            />
            <div className="min-w-0 space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-xl font-bold tracking-tight text-[#17233B]">{customer.displayName}</h1>
                <Badge variant="outline" className="font-mono text-[11px]">{formatShortCode(customerId)}</Badge>
                {customer.levelName && <Badge variant="secondary" className="text-[11px]">{customer.levelName}</Badge>}
                {primaryDeal && <StatusChip label={formatStageLabel(primaryDeal.stageKey)} tone="info" dot={false} />}
                {isRepeat && (
                  <Badge variant="secondary" className="gap-1 text-[11px]">
                    <Repeat className="size-3" aria-hidden="true" /> Tái mua / Nhiều cơ hội
                  </Badge>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {customer.phone && <CopyableContactChip kind="SĐT" value={customer.phone} />}
                {customer.email && <CopyableContactChip kind="Email" value={customer.email} />}
                {contactPoints.map((cp, idx) => (
                  <CopyableContactChip key={cp.id ?? `${cp.kind}-${idx}`} kind={cp.kind} value={cp.maskedValue ?? cp.value ?? ''} />
                ))}
                {channels.map((ch, idx) => (
                  <span
                    key={`${ch.channel}-${ch.handle}-${idx}`}
                    data-testid="c360-channel-identity-badge"
                    className="inline-flex items-center gap-1 rounded-md border border-border bg-muted/40 px-2 py-0.5 text-[11px] font-medium text-foreground"
                  >
                    <NativePlatformBadge pagePlatform={ch.channel} size="xs" />
                    <span>{nativePlatformLabel(ch.channel)}:</span>
                    <span className="font-mono text-muted-foreground">{ch.label || ch.handle}</span>
                  </span>
                ))}
                {primaryLead && (
                  <Link
                    to={`/leads/${encodeURIComponent(primaryLead.leadId)}/show`}
                    className="inline-flex items-center gap-1 rounded-md border border-border/80 bg-muted/30 px-2 py-0.5 text-[11px] font-medium text-[#2457D6] hover:border-[#2457D6]/40 hover:bg-[#EEF4FF]/60"
                  >
                    Hồ sơ Lead chính <ExternalLink className="size-3" aria-hidden="true" />
                  </Link>
                )}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {canUseW1Commerce && (
              <Button type="button" size="sm" className="h-8 text-xs" onClick={onOpenCommerce} data-testid="c360-open-commerce-btn">
                <ShoppingCart className="mr-1.5 size-3.5" aria-hidden="true" /> Tạo báo giá / Đơn hàng
              </Button>
            )}
            {canCreateRepeatEpisode && (
              <Button type="button" size="sm" variant="outline" className="h-8 text-xs" onClick={onOpenRepeat}>
                <RefreshCcw className="mr-1.5 size-3.5" aria-hidden="true" /> Cơ hội tái mua
              </Button>
            )}
            {canManageLinks && (
              <Button type="button" size="sm" variant="outline" className="h-8 text-xs" onClick={onOpenLinkLead}>
                <Link2 className="mr-1.5 size-3.5" aria-hidden="true" /> Liên kết Lead
              </Button>
            )}
          </div>
        </div>

        <div className="flex flex-wrap gap-5 border-t border-border pt-3 text-xs" role="tablist" aria-label="Phân mục Hồ sơ Khách hàng 360">
          {([
            ['overview', 'Tổng quan'],
            ['conversations', `Hội thoại (${conversations.length})`],
            ['notes', 'Ghi chú & Media'],
            ['deals', `Cơ hội (${customerDeals.length})`],
            ['commerce', `Báo giá & Đơn (${quotes.length + orders.length})`],
            ['tasks', `Công việc (${relatedTasks.length})`],
          ] as const).map(([key, label]) => (
            <button
              key={key} type="button" role="tab" aria-selected={tab === key}
              data-testid={`c360-tab-${key}`} onClick={() => setTab(key)}
              className={`border-b-2 pb-2 font-medium transition-colors ${
                tab === key ? 'border-[#2457D6] font-semibold text-[#2457D6]' : 'border-transparent text-muted-foreground hover:text-foreground'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {tab === 'overview' && (
          <div className="grid gap-5 pt-2 lg:grid-cols-12">
            <div className="space-y-4 lg:col-span-5">
              <h2 className="text-sm font-semibold text-[#17233B]">Hồ sơ &amp; Ngữ cảnh thương mại</h2>
              <dl className="divide-y divide-border/70 text-xs">
                <div className="flex justify-between gap-2 py-2"><dt className="text-muted-foreground">Nhu cầu ghi nhận</dt><dd className="text-right font-semibold text-[#17233B]">{openContext || 'Chưa cập nhật'}</dd></div>
                {genderLabel && <div className="flex justify-between gap-2 py-2"><dt className="text-muted-foreground">Giới tính</dt><dd className="font-medium text-[#17233B]">{genderLabel}</dd></div>}
                {customer.birthday && <div className="flex justify-between gap-2 py-2"><dt className="text-muted-foreground">Ngày sinh</dt><dd className="font-medium text-[#17233B]">{customer.birthday}</dd></div>}
                {customer.livesIn && <div className="flex justify-between gap-2 py-2"><dt className="text-muted-foreground">Khu vực</dt><dd className="text-right font-medium text-[#17233B]">{customer.livesIn}</dd></div>}
                {customer.levelName && <div className="flex justify-between gap-2 py-2"><dt className="text-muted-foreground">Phân hạng</dt><dd className="font-semibold text-[#17233B]">{customer.levelName}</dd></div>}
                {typeof customer.orderCount === 'number' && <div className="flex justify-between gap-2 py-2"><dt className="text-muted-foreground">Số đơn tích lũy</dt><dd className="font-semibold tabular-nums text-[#17233B]">{customer.orderCount} đơn</dd></div>}
                {typeof customer.purchasedAmount === 'number' && <div className="flex justify-between gap-2 py-2"><dt className="text-muted-foreground">Tổng chi tiêu (tham chiếu)</dt><dd className="font-semibold tabular-nums text-[#17233B]">{formatVnd(customer.purchasedAmount)}</dd></div>}
                <div className="flex justify-between gap-2 py-2"><dt className="text-muted-foreground">Lead đã liên kết</dt><dd className="font-semibold text-[#17233B]">{linkedLeads.length} hồ sơ</dd></div>
                <div className="flex justify-between gap-2 py-2"><dt className="text-muted-foreground">Cơ hội mở</dt><dd className="font-semibold text-[#17233B]">{customerDeals.length} cơ hội</dd></div>
                <div className="flex justify-between gap-2 py-2"><dt className="text-muted-foreground">Định danh</dt><dd className="font-medium text-emerald-700">Tách biệt Lead · Không tự gộp</dd></div>
              </dl>
              {canUseW1Commerce && <CustomerIntelligenceSection customerId={customerId} />}
              <CustomerSuccessRetentionPanel deals={customerDeals} canCreateRepeat={canCreateRepeatEpisode} onOpenRepeatEpisode={onOpenRepeat} />
            </div>

            <div className="space-y-3 lg:col-span-7">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-[#17233B]">Lịch sử tương tác &amp; Dòng thời gian</h2>
                <span className="text-[11px] font-medium text-muted-foreground">{timelineEvents.length} sự kiện</span>
              </div>
              {timelineEvents.length === 0 ? (
                <p className="rounded-lg border border-dashed border-border p-3 text-xs text-muted-foreground">Chưa có sự kiện thương mại nào được ghi nhận cho khách hàng này.</p>
              ) : (
                <ol className="relative space-y-2.5 text-xs before:absolute before:bottom-2 before:left-3.5 before:top-2 before:w-px before:bg-border" data-testid="c360-timeline-list">
                  {timelineEvents.map((ev) => {
                    const meta = TIMELINE_META[ev.kind];
                    const Icon = meta.icon;
                    return (
                      <li key={ev.id} className="relative flex items-start gap-3">
                        <span className={`relative z-10 grid size-7 shrink-0 place-items-center rounded-full border ${meta.iconClass}`}>
                          <Icon className="size-3.5" aria-hidden="true" />
                        </span>
                        <div className="min-w-0 flex-1 rounded-lg border border-border/80 bg-background/70 px-3 py-2">
                          <div className="flex flex-wrap items-center justify-between gap-1.5">
                            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                              <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${meta.pillClass}`}>{ev.badge}</span>
                              <span className="truncate font-semibold text-[#17233B]">{ev.title}</span>
                            </div>
                            {ev.valueLabel && <span className="shrink-0 font-semibold tabular-nums text-[#17233B]">{ev.valueLabel}</span>}
                          </div>
                          <p className="mt-1 text-muted-foreground">{ev.detail}</p>
                        </div>
                      </li>
                    );
                  })}
                </ol>
              )}
              <div className="space-y-2 border-t border-border pt-3">
                <h3 className="text-xs font-semibold text-[#17233B]">Công việc đang mở ({relatedTasks.length})</h3>
                {relatedTasks.length === 0 ? (
                  <p className="text-xs text-muted-foreground">Không có công việc quá hạn hoặc đang chờ.</p>
                ) : (
                  <ul className="divide-y divide-border/70 text-xs">
                    {relatedTasks.slice(0, 4).map((t, idx) => {
                      const st = formatWorkItemStatus(t.status);
                      return (
                        <li key={t.id ?? idx} className="flex items-center justify-between gap-2 py-2">
                          <span className="font-medium text-foreground">{t.action || 'Theo dõi khách hàng'}</span>
                          <StatusChip label={st.label} tone={st.tone} dot={false} />
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </div>
          </div>
        )}

        {tab === 'conversations' && (
          <div className="space-y-3 pt-2 text-xs" data-testid="c360-conversations-tab">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-muted-foreground">
                Hội thoại đồng bộ được liên kết theo phạm vi quyền truy cập và bảo toàn nguồn chứng cứ gốc.
              </p>
              <Button size="sm" variant="outline" render={<Link to="/inbox" />}>
                <MessageSquare className="mr-1.5 size-3.5" /> Mở Hộp thư đa kênh
              </Button>
            </div>
            {timelineRes.loading ? (
              <p role="status" className="text-muted-foreground">Đang tải danh sách hội thoại…</p>
            ) : conversations.length === 0 ? (
              <div className="space-y-2 rounded-lg border border-dashed border-border p-4 text-muted-foreground">
                <p>Chưa tìm thấy hội thoại nào gắn trực tiếp với khách hàng này trong dòng thời gian.</p>
                <div className="flex flex-wrap gap-2">
                  {linkedLeads.map((l) => (
                    <Button key={l.leadId} size="sm" variant="outline" render={<Link to={`/leads/${encodeURIComponent(l.leadId)}/show`} />}>
                      Xem Lead {l.displayName ?? formatShortCode(l.leadId)} <ExternalLink className="ml-1 size-3" />
                    </Button>
                  ))}
                </div>
              </div>
            ) : (
              <ul className="space-y-2" data-testid="c360-conversations-list">
                {conversations.map((conv) => (
                  <li key={`${conv.pageId ?? 'page'}-${conv.conversationId}`} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border p-3">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <NativePlatformBadge pagePlatform={conv.pagePlatform} size="sm" />
                      <div className="min-w-0">
                        <p className="truncate font-semibold text-[#17233B]">
                          {conv.pageName?.trim() || (conv.pageId ? `Trang ${maskShortId(conv.pageId)}` : 'Hội thoại đa kênh')}
                        </p>
                        <p className="text-[11px] text-muted-foreground" title={formatVnFullDateTime(conv.lastActivityAt)}>
                          {conv.messageCount} tin nhắn · Hoạt động gần nhất: {formatQueueTimestamp(conv.lastActivityAt)}
                        </p>
                      </div>
                    </div>
                    <Link
                      to={`/inbox?conversationId=${encodeURIComponent(conv.conversationId)}`}
                      data-testid={`c360-open-conversation-${conv.conversationId}`}
                      className="inline-flex items-center gap-1 rounded-md border border-[#2457D6]/30 bg-[#EEF4FF] px-2.5 py-1.5 font-semibold text-[#2457D6] hover:bg-[#DDE9FF]"
                    >
                      Mở trong Hộp thư <ExternalLink className="size-3" aria-hidden="true" />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {tab === 'deals' && (
          <div className="space-y-3 pt-2 text-xs">
            {customerDeals.length === 0 ? (
              <p className="text-muted-foreground">Chưa có cơ hội bán hàng gắn với khách hàng này.</p>
            ) : (
              customerDeals.map((deal) => (
                <div key={deal.id ?? deal.dealId ?? deal.title} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border p-3">
                  <div className="space-y-0.5">
                    <p className="flex items-center gap-1.5 font-semibold text-[#17233B]"><Briefcase className="size-3.5 text-[#2457D6]" /> {deal.title}</p>
                    <p className="text-muted-foreground">Giai đoạn: {formatStageLabel(deal.stageKey)}</p>
                  </div>
                  <Link to="/pipeline" className="font-medium text-[#2457D6] hover:underline">Mở Tiến độ bán hàng →</Link>
                </div>
              ))
            )}
          </div>
        )}

        {tab === 'commerce' && (
          <div className="space-y-3 pt-2 text-xs">
            <div className="flex items-center justify-between gap-2">
              <p className="text-muted-foreground">Báo giá ({quotes.length}) &amp; Đơn hàng trực tiếp ({orders.length}) — Doanh thu chỉ xác minh khi có chứng từ đối soát.</p>
              {canUseW1Commerce && (
                <Button type="button" size="sm" variant="outline" onClick={onOpenCommerce} data-testid="c360-commerce-tab-create-btn">
                  <FileText className="mr-1.5 size-3.5" /> Tạo / Quản lý Báo giá &amp; Đơn
                </Button>
              )}
            </div>
            <div className="grid gap-3 md:grid-cols-2">
              {quotes.map((q) => (
                <div key={q.id} className="space-y-1 rounded-lg border border-border p-3">
                  <div className="flex justify-between font-semibold text-[#17233B]"><span>{q.quoteNumber} (v{q.versionNo})</span><span className="tabular-nums">{formatW1Money(q.totalMinor, q.currency)}</span></div>
                  <p className="text-muted-foreground">Trạng thái: {q.status}</p>
                </div>
              ))}
              {orders.map((o) => (
                <div key={o.id} className="space-y-1 rounded-lg border border-border p-3">
                  <div className="flex justify-between font-semibold text-[#17233B]"><span>Đơn hàng ({o.orderStatus})</span><span className="tabular-nums">{formatW1Money(o.grossAmountMinor, o.currency)}</span></div>
                  <p className="text-muted-foreground">Xác minh tiền thu: {o.verifiedRevenueStatus === 'CORROBORATED' && o.verifiedRevenueMinor != null ? formatW1Money(o.verifiedRevenueMinor, o.currency) : 'UNKNOWN'}</p>
                </div>
              ))}
            </div>
          </div>
        )}

        {tab === 'notes' && <Customer360MediaAndNotesTab customerId={customerId} canEdit={canUseW1Commerce} />}

        {tab === 'tasks' && (
          <div className="space-y-2 pt-2 text-xs">
            {relatedTasks.length === 0 ? (
              <p className="text-muted-foreground">Chưa có công việc nào gắn với khách hàng này.</p>
            ) : (
              relatedTasks.map((t, idx) => {
                const st = formatWorkItemStatus(t.status);
                const matchedLead = t.leadId ? leadById.get(t.leadId) : undefined;
                const leadStatus = matchedLead?.status ? formatLeadStatus(matchedLead.status) : null;
                return (
                  <div key={t.id ?? idx} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border p-3">
                    <div>
                      <p className="font-semibold text-[#17233B]">{t.action || 'Công việc theo dõi'}</p>
                      <p className="mt-0.5 flex items-center gap-1.5 text-muted-foreground"><Clock className="size-3" /> {t.actorDisplayName || 'Nhân sự phụ trách'}{leadStatus && <span>· Lead: {leadStatus.label}</span>}</p>
                    </div>
                    <StatusChip label={st.label} tone={st.tone} dot={false} />
                  </div>
                );
              })
            )}
          </div>
        )}
      </div>
      {customerDeals.length > 0 && <StageStepper steps={buildStageSteps(primaryDeal?.stageKey)} />}
    </div>
  );
}
