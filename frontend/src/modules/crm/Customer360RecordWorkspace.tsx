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
import type { CrmCustomerLinkedLead, CrmCustomerRecord, CrmDealRecord } from '@/api/crm-types';
import type { LeadRecord } from '@/providers/north-start';
import { formatW1Money, type W1OrderRecord, type W1QuoteRecord } from '../revenue/w1-commerce-contract';
import { CopyableContactChip } from './CopyableContactChip';
import { CustomerIntelligenceSection } from './CustomerIntelligenceSection';
import { Customer360MediaAndNotesTab } from './Customer360MediaAndNotesTab';
import { CustomerSuccessRetentionPanel } from './CustomerSuccessRetentionPanel';

type WorkspaceTab = 'overview' | 'conversations' | 'notes' | 'deals' | 'commerce' | 'tasks';
type TimelineKind = 'lead' | 'deal' | 'quote' | 'order';

interface TimelineEventItem {
  readonly id: string;
  readonly kind: TimelineKind;
  readonly badge: string;
  readonly title: string;
  readonly valueLabel?: string;
  readonly detail: string;
}

const TIMELINE_META: Readonly<Record<TimelineKind, { readonly icon: typeof Link2; readonly iconClass: string; readonly pillClass: string }>> = {
  lead: { icon: Link2, iconClass: 'border-blue-200 bg-[#EEF4FF] text-[#2457D6]', pillClass: 'bg-[#EEF4FF] text-[#2457D6]' },
  deal: { icon: Briefcase, iconClass: 'border-indigo-200 bg-indigo-50 text-indigo-700', pillClass: 'bg-indigo-50 text-indigo-700' },
  quote: { icon: FileText, iconClass: 'border-teal-200 bg-teal-50 text-teal-700', pillClass: 'bg-teal-50 text-teal-700' },
  order: { icon: ShoppingCart, iconClass: 'border-emerald-200 bg-emerald-50 text-emerald-700', pillClass: 'bg-emerald-50 text-emerald-700' },
};

interface QueueWorkItem {
  readonly id?: string;
  readonly leadId?: string;
  readonly action?: string;
  readonly status: string;
  readonly dueAt?: string;
  readonly actorDisplayName?: string;
}

function buildStageSteps(stageKey?: string): readonly StageStepSpec[] {
  const order = [
    { key: 'new_inquiry', label: 'Tiếp nhận' },
    { key: 'qualified', label: 'Đang tư vấn' },
    { key: 'proposal_sent', label: 'Báo giá' },
    { key: 'won', label: 'Chốt đơn' },
  ];
  const norm = (stageKey ?? '').toLowerCase();
  const curIdx = Math.max(0, order.findIndex((s) => norm.includes(s.key.split('_')[0])));
  return order.map((s, idx) => ({
    key: s.key,
    label: s.label,
    state: idx < curIdx ? 'completed' : idx === curIdx ? 'current' : 'upcoming',
  }));
}

/**
 * W04 Customer 360 Record Workspace (PDX-03).
 * Preserves Customer Directory search/scroll state while delivering full tabbed 360 inspection:
 * EntityHeader, unified chronological timeline, Conversations, Deals + StageStepper, Quotes & Orders, and Tasks.
 */
export function Customer360RecordWorkspace({
  customer,
  leadById,
  allDeals,
  canUseW1Commerce,
  canCreateRepeatEpisode,
  canManageLinks,
  revision,
  onBack,
  onOpenCommerce,
  onOpenRepeat,
  onOpenLinkLead,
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
      if (e.key === 'Escape' && !document.querySelector('[role="dialog"][aria-modal="true"]')) {
        onBack();
      }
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
  const queueRes = useRemote<{ items?: QueueWorkItem[] }>('/v1/pilot/queue?limit=50', revision);

  const orders = ordersRes.data?.items ?? [];
  const quotes = quotesRes.data?.items ?? [];
  const linkedLeadIds = new Set(linkedLeads.map((l) => l.leadId));
  const relatedTasks = (queueRes.data?.items ?? []).filter((w) => !w.leadId || linkedLeadIds.has(w.leadId));
  const primaryDeal = customerDeals[0];
  const primaryLead = linkedLeads[0] ? leadById.get(linkedLeads[0].leadId) : undefined;
  const ownerLabel = primaryDeal?.ownerUserId ?? primaryLead?.ownerUserId ?? null;
  const contactPoints = customer.contactPoints ?? [];
  const isRepeat = customerDeals.length > 1 || linkedLeads.length > 1;

  const timelineEvents: readonly TimelineEventItem[] = [
    ...linkedLeads.map((l): TimelineEventItem => ({
      id: `lead-${l.leadId}`,
      kind: 'lead',
      badge: 'Lead liên kết',
      title: l.displayName ?? formatShortCode(l.leadId),
      valueLabel: l.status ? formatLeadStatus(l.status).label : undefined,
      detail: openContext || 'Liên kết thủ công có kiểm chứng (I-01/I-06, không tự gộp danh tính).',
    })),
    ...customerDeals.map((d): TimelineEventItem => ({
      id: `deal-${d.id ?? d.dealId ?? d.title}`,
      kind: 'deal',
      badge: formatStageLabel(d.stageKey),
      title: d.title,
      valueLabel: typeof d.expectedValueMinor === 'number' ? formatW1Money(d.expectedValueMinor, d.currency ?? 'VND') : undefined,
      detail: 'Cơ hội đang theo dõi trên bảng tiến độ bán hàng.',
    })),
    ...quotes.map((q): TimelineEventItem => ({
      id: `quote-${q.id}`,
      kind: 'quote',
      badge: `Báo giá ${q.quoteNumber} · v${q.versionNo}`,
      title: `Trạng thái: ${q.status}`,
      valueLabel: formatW1Money(q.totalMinor, q.currency),
      detail: 'Báo giá có phiên bản và snapshot giá bất biến từ danh mục.',
    })),
    ...orders.map((o): TimelineEventItem => ({
      id: `order-${o.id}`,
      kind: 'order',
      badge: `Đơn hàng · ${o.orderStatus}`,
      title: 'Đơn hàng trực tiếp gắn Khách hàng 360',
      valueLabel: formatW1Money(o.grossAmountMinor, o.currency),
      detail: `Doanh thu xác minh: ${o.verifiedRevenueStatus === 'CORROBORATED' && o.verifiedRevenueMinor != null ? formatW1Money(o.verifiedRevenueMinor, o.currency) : 'UNKNOWN (chờ đối soát chứng từ)'}`,
    })),
  ];

  return (
    <div className="space-y-3" data-testid="customer-360-workspace">
      {/* Compact & Actionable EntityHeader (W04) */}
      <div className="rounded-xl border border-border bg-card p-4 shadow-xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 pb-2.5 text-xs">
          <button
            type="button"
            onClick={onBack}
            data-testid="customer-360-back-btn"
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
            <span>{linkedLeads.length} Lead · {customerDeals.length} Cơ hội · {quotes.length + orders.length} Báo giá/Đơn</span>
          </div>
        </div>

        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl font-bold tracking-tight text-[#17233B]">{customer.displayName}</h1>
              <Badge variant="outline" className="font-mono text-[11px]">{formatShortCode(customerId)}</Badge>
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

        {/* 5 Real Tabbed Views (W04) */}
        <div className="flex flex-wrap gap-5 border-t border-border pt-3 text-xs" role="tablist" aria-label="Phân mục Hồ sơ Khách hàng 360">
          {([
            ['overview', 'Tổng quan'],
            ['conversations', 'Hội thoại'],
            ['notes', 'Ghi chú & Media'],
            ['deals', `Cơ hội (${customerDeals.length})`],
            ['commerce', `Báo giá & Đơn (${quotes.length + orders.length})`],
            ['tasks', `Công việc (${relatedTasks.length})`],
          ] as const).map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={tab === key}
              data-testid={`c360-tab-${key}`}
              onClick={() => setTab(key)}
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
              <h2 className="text-sm font-semibold text-[#17233B]">Hồ sơ & Ngữ cảnh thương mại</h2>
              <dl className="divide-y divide-border/70 text-xs">
                <div className="flex justify-between gap-2 py-2.5">
                  <dt className="text-muted-foreground">Nhu cầu ghi nhận</dt>
                  <dd className="text-right font-semibold text-[#17233B]">{openContext || 'Chưa cập nhật'}</dd>
                </div>
                <div className="flex justify-between gap-2 py-2.5">
                  <dt className="text-muted-foreground">Lead đã liên kết</dt>
                  <dd className="font-semibold text-[#17233B]">{linkedLeads.length} hồ sơ</dd>
                </div>
                <div className="flex justify-between gap-2 py-2.5">
                  <dt className="text-muted-foreground">Cơ hội mở</dt>
                  <dd className="font-semibold text-[#17233B]">{customerDeals.length} cơ hội</dd>
                </div>
                <div className="flex justify-between gap-2 py-2.5">
                  <dt className="text-muted-foreground">Định danh</dt>
                  <dd className="font-medium text-emerald-700">Tách biệt Lead · Không tự gộp</dd>
                </div>
              </dl>

              {canUseW1Commerce && <CustomerIntelligenceSection customerId={customerId} />}
              <CustomerSuccessRetentionPanel
                deals={customerDeals}
                canCreateRepeat={canCreateRepeatEpisode}
                onOpenRepeatEpisode={onOpenRepeat}
              />
            </div>

            <div className="space-y-3 lg:col-span-7">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-[#17233B]">Lịch sử tương tác & Dòng thời gian</h2>
                <span className="text-[11px] font-medium text-muted-foreground">{timelineEvents.length} sự kiện</span>
              </div>
              {timelineEvents.length === 0 ? (
                <p className="rounded-lg border border-dashed border-border p-3 text-xs text-muted-foreground">
                  Chưa có sự kiện thương mại nào được ghi nhận cho khách hàng này.
                </p>
              ) : (
                <ol className="relative space-y-2.5 before:absolute before:left-3.5 before:top-2 before:bottom-2 before:w-px before:bg-border text-xs" data-testid="c360-timeline-list">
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
                            {ev.valueLabel && (
                              <span className="shrink-0 font-semibold tabular-nums text-[#17233B]">{ev.valueLabel}</span>
                            )}
                          </div>
                          <p className="mt-1 text-muted-foreground">{ev.detail}</p>
                        </div>
                      </li>
                    );
                  })}
                </ol>
              )}

              <div className="border-t border-border pt-3 space-y-2">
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
          <div className="space-y-3 pt-2 text-xs">
            <p className="text-muted-foreground">
              Hội thoại đồng bộ từ Pancake/Meta được đọc theo quyền truy cập và bảo toàn nguồn chứng cứ gốc.
            </p>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" render={<Link to="/inbox" />}>
                <MessageSquare className="mr-1.5 size-3.5" /> Mở Hộp thư đa kênh
              </Button>
              {linkedLeads.map((l) => (
                <Button key={l.leadId} size="sm" variant="outline" render={<Link to={`/leads/${encodeURIComponent(l.leadId)}/show`} />}>
                  Xem Lead {l.displayName ?? formatShortCode(l.leadId)} <ExternalLink className="ml-1 size-3" />
                </Button>
              ))}
            </div>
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
                    <p className="flex items-center gap-1.5 font-semibold text-[#17233B]">
                      <Briefcase className="size-3.5 text-[#2457D6]" /> {deal.title}
                    </p>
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
              <p className="text-muted-foreground">Báo giá ({quotes.length}) & Đơn hàng trực tiếp ({orders.length}) — Doanh thu chỉ xác minh khi có chứng từ đối soát.</p>
              {canUseW1Commerce && (
                <Button type="button" size="sm" variant="outline" onClick={onOpenCommerce} data-testid="c360-commerce-tab-create-btn">
                  <FileText className="mr-1.5 size-3.5" /> Tạo / Quản lý Báo giá & Đơn
                </Button>
              )}
            </div>
            <div className="grid gap-3 md:grid-cols-2">
              {quotes.map((q) => (
                <div key={q.id} className="rounded-lg border border-border p-3 space-y-1">
                  <div className="flex justify-between font-semibold text-[#17233B]">
                    <span>{q.quoteNumber} (v{q.versionNo})</span>
                    <span className="tabular-nums">{formatW1Money(q.totalMinor, q.currency)}</span>
                  </div>
                  <p className="text-muted-foreground">Trạng thái: {q.status}</p>
                </div>
              ))}
              {orders.map((o) => (
                <div key={o.id} className="rounded-lg border border-border p-3 space-y-1">
                  <div className="flex justify-between font-semibold text-[#17233B]">
                    <span>Đơn hàng ({o.orderStatus})</span>
                    <span className="tabular-nums">{formatW1Money(o.grossAmountMinor, o.currency)}</span>
                  </div>
                  <p className="text-muted-foreground">
                    Xác minh tiền thu: {o.verifiedRevenueStatus === 'CORROBORATED' && o.verifiedRevenueMinor != null ? formatW1Money(o.verifiedRevenueMinor, o.currency) : 'UNKNOWN'}
                  </p>
                </div>
              ))}
            </div>
          </div>
        )}

        {tab === 'notes' && (
          <Customer360MediaAndNotesTab customerId={customerId} canEdit={canUseW1Commerce} />
        )}

        {tab === 'tasks' && (
          <div className="space-y-2 pt-2 text-xs">
            {relatedTasks.length === 0 ? (
              <p className="text-muted-foreground">Chưa có công việc nào gắn với khách hàng này.</p>
            ) : (
              relatedTasks.map((t, idx) => {
                const st = formatWorkItemStatus(t.status);
                const leadStatus = linkedLeads[0]?.status ? formatLeadStatus(linkedLeads[0].status) : null;
                return (
                  <div key={t.id ?? idx} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border p-3">
                    <div>
                      <p className="font-semibold text-[#17233B]">{t.action || 'Công việc theo dõi'}</p>
                      <p className="mt-0.5 flex items-center gap-1.5 text-muted-foreground">
                        <Clock className="size-3" /> {t.actorDisplayName || 'Nhân sự phụ trách'}
                        {leadStatus && <span>· Lead: {leadStatus.label}</span>}
                      </p>
                    </div>
                    <StatusChip label={st.label} tone={st.tone} dot={false} />
                  </div>
                );
              })
            )}
          </div>
        )}
      </div>

      {/* W04 Bottom Stage Stepper */}
      <StageStepper steps={buildStageSteps(primaryDeal?.stageKey)} />
    </div>
  );
}
