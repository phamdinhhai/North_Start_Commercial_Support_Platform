import { useState, type ReactNode } from 'react';
import {
  ArrowLeft,
  ExternalLink,
  Megaphone,
  ShoppingBag,
  Sparkles,
  StickyNote,
  Tag,
  UserRound,
} from 'lucide-react';
import { Link } from 'react-router';
import { Badge } from '@/components/ui/badge';
import { CopyableContactChip } from '@/modules/crm/CopyableContactChip';
import { formatVnd } from '@/api/crm-types';
import type {
  ProtectedConversationItem,
  ProtectedConversationLead,
} from './protected-conversation-context';
import { CustomerAvatar, NativePlatformBadge } from './InboxCustomerAvatar';
import {
  formatVnFullDateTime,
  nativePlatformLabel,
  normalizeAttachmentKind,
  resolveConversationDisplayTitle,
  summarizeConversationLeads,
} from './inbox-display-helpers';

function safeValidIso(raw?: string | null): string | null {
  if (!raw || raw.includes('[REDACTED') || !/^\d{4}-\d{2}-\d{2}/.test(raw.trim())) return null;
  return Number.isFinite(Date.parse(raw)) ? raw : null;
}

function formatProfileGender(gender?: string): string | null {
  if (!gender) return null;
  const g = gender.trim().toLowerCase();
  if (g === 'male' || g === 'nam') return 'Nam';
  if (g === 'female' || g === 'nữ' || g === 'nu') return 'Nữ';
  return gender;
}

export function InboxCustomer360Pane({
  item,
  leads,
  intakeSlot,
  aiSlot,
  onMobileBack,
}: {
  readonly item: ProtectedConversationItem | null;
  readonly leads: readonly ProtectedConversationLead[];
  readonly verification?: string;
  readonly completeness?: string;
  readonly intakeSlot?: ReactNode;
  readonly aiSlot?: ReactNode;
  readonly onMobileBack?: () => void;
}) {
  const [rightTab, setRightTab] = useState<'info' | 'ai'>('info');
  const leadSummary = summarizeConversationLeads(leads);
  const profile = item?.customerProfile ?? null;
  const displayTitle = resolveConversationDisplayTitle(item);
  const phones = profile?.phoneNumbers?.filter(Boolean) ?? [];
  const emails = profile?.emails?.filter(Boolean) ?? [];
  const tags = item?.tagsDetailed?.length
    ? item.tagsDetailed.filter((t) => Boolean(t?.text?.trim()))
    : (item?.tags ?? []).filter(Boolean).map((text) => ({ text }));
  const pancakeNotes = profile?.notes?.filter((n) => Boolean(n?.message?.trim())) ?? [];
  const recentOrders = profile?.recentOrders ?? [];
  const msgAdClicks = (item?.messages ?? []).flatMap((m) =>
    (m.attachments ?? [])
      .filter((a) => {
        const k = normalizeAttachmentKind(a);
        return (k === 'ad_click' || k === 'ad_referral') && Boolean(a.adId);
      })
      .map((a) => ({
        adId: a.adId ?? undefined,
        postId: undefined as string | undefined,
        label: a.description?.trim() || a.title?.trim() || undefined,
        insertedAt: safeValidIso(m.occurredAt ?? m.observedAt) ?? undefined,
      })),
  );
  const profileAdClicks = (profile?.adClicks ?? []).map((click) => ({
    adId: click.adId,
    postId: click.postId,
    label: undefined as string | undefined,
    insertedAt: safeValidIso(click.insertedAt) ?? undefined,
  }));
  const adClicks: Array<{ adId?: string; postId?: string; label?: string; insertedAt?: string }> = [];
  for (const click of [...msgAdClicks, ...profileAdClicks]) {
    const existing = adClicks.find((c) => {
      if ((c.adId ?? c.postId) !== (click.adId ?? click.postId)) return false;
      if (!c.insertedAt || !click.insertedAt) return true;
      return Math.abs(Date.parse(c.insertedAt) - Date.parse(click.insertedAt)) <= 10_000;
    });
    if (!existing) adClicks.push({ ...click });
    else {
      if (!existing.label && click.label) existing.label = click.label;
      if (!existing.insertedAt && click.insertedAt) existing.insertedAt = click.insertedAt;
    }
  }
  const referral = item?.referral ?? null;
  const genderLabel = formatProfileGender(profile?.gender);

  return (
    <aside
      className="flex h-full min-h-0 flex-col bg-card"
      aria-label="Thông tin khách hàng"
      data-testid="inbox-customer-360-pane"
    >
      <div className="flex shrink-0 items-center justify-between border-b border-border px-2.5 pt-1.5">
        <div className="flex items-center gap-1">
          {onMobileBack && (
            <button
              type="button"
              onClick={onMobileBack}
              aria-label="Quay lại hội thoại"
              className="mb-1.5 rounded-md p-1 text-muted-foreground hover:bg-muted lg:hidden"
            >
              <ArrowLeft className="size-4" />
            </button>
          )}
          <button
            type="button"
            onClick={() => setRightTab('info')}
            className={`inline-flex items-center gap-1 border-b-2 px-2.5 pb-2 pt-1 text-xs font-semibold transition-colors ${
              rightTab === 'info' ? 'border-[#2457D6] text-[#2457D6]' : 'border-transparent text-[#52657A] hover:text-[#18273A]'
            }`}
          >
            <UserRound className="size-3.5" aria-hidden="true" />
            Thông tin
          </button>
          {aiSlot && (
            <button
              type="button"
              onClick={() => setRightTab('ai')}
              data-testid="inbox-right-tab-ai"
              className={`inline-flex items-center gap-1 border-b-2 px-2.5 pb-2 pt-1 text-xs font-semibold transition-colors ${
                rightTab === 'ai' ? 'border-[#2457D6] text-[#2457D6]' : 'border-transparent text-[#52657A] hover:text-[#18273A]'
              }`}
            >
              <Sparkles className="size-3.5" aria-hidden="true" />
              Trợ lý AI
            </button>
          )}
        </div>
        {item?.crmCustomerId && (
          <Link
            to={`/customers?customerId=${encodeURIComponent(item.crmCustomerId)}`}
            data-testid="inbox-open-full-customer-360"
            className="mb-1.5 inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold text-[#2457D6] hover:bg-[#EEF4FF]"
          >
            Hồ sơ 360 <ExternalLink className="size-3" aria-hidden="true" />
          </Link>
        )}
      </div>

      {!item ? (
        <p className="p-4 text-xs text-muted-foreground">Chọn hội thoại để xem thông tin khách hàng.</p>
      ) : rightTab === 'ai' && aiSlot ? (
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3 text-xs">{aiSlot}</div>
      ) : (
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3.5 text-xs">
          {/* Customer Identity Header */}
          <div className="flex items-start gap-2.5">
            <CustomerAvatar
              name={displayTitle}
              avatarUrl={item.customerAvatarUrl}
              seed={item.canonicalId}
              pagePlatform={item.pagePlatform}
              provider={item.provider}
              size="lg"
              showPlatformBadge
            />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold text-[#17233B]">{displayTitle}</p>
              <div className="mt-0.5 flex flex-wrap items-center gap-1 text-[11px] text-muted-foreground">
                <NativePlatformBadge pagePlatform={item.pagePlatform} provider={item.provider} size="xs" />
                <span className="truncate font-medium text-foreground">
                  {item.pageName?.trim() || nativePlatformLabel(item.pagePlatform, item.provider)}
                </span>
              </div>
              <div className="mt-1.5 flex flex-wrap gap-1">
                {profile?.levelName && (
                  <Badge variant="secondary" className="text-[10px]">{profile.levelName}</Badge>
                )}
                {profile?.isBanned && (
                  <Badge variant="destructive" className="text-[10px]">Đã chặn</Badge>
                )}
                {profile?.canInbox === false && (
                  <Badge variant="outline" className="border-amber-300 bg-amber-50 text-[10px] text-amber-900">
                    Không thể nhắn trực tiếp
                  </Badge>
                )}
              </div>
            </div>
          </div>

          {/* Contact Chips */}
          {(phones.length > 0 || emails.length > 0) && (
            <div className="space-y-1.5 rounded-lg border border-border/80 bg-muted/20 p-2.5">
              <p className="text-[11px] font-semibold text-muted-foreground">Liên hệ</p>
              <div className="flex flex-wrap gap-1.5">
                {phones.map((p) => (
                  <CopyableContactChip key={`phone-${p}`} kind="SĐT" value={p} />
                ))}
                {emails.map((e) => (
                  <CopyableContactChip key={`email-${e}`} kind="Email" value={e} />
                ))}
              </div>
            </div>
          )}

          {/* Profile Attributes */}
          {(genderLabel || profile?.birthday || profile?.livesIn || typeof profile?.orderCount === 'number' || typeof profile?.purchasedAmount === 'number') && (
            <dl className="divide-y divide-border/60 rounded-lg border border-border/80 px-2.5">
              {genderLabel && (
                <div className="flex justify-between gap-2 py-1.5">
                  <dt className="text-muted-foreground">Giới tính</dt>
                  <dd className="font-medium text-foreground">{genderLabel}</dd>
                </div>
              )}
              {profile?.birthday && (
                <div className="flex justify-between gap-2 py-1.5">
                  <dt className="text-muted-foreground">Ngày sinh</dt>
                  <dd className="font-medium text-foreground">{profile.birthday}</dd>
                </div>
              )}
              {profile?.livesIn && (
                <div className="flex justify-between gap-2 py-1.5">
                  <dt className="text-muted-foreground">Khu vực</dt>
                  <dd className="text-right font-medium text-foreground">{profile.livesIn}</dd>
                </div>
              )}
              {typeof profile?.orderCount === 'number' && (
                <div className="flex justify-between gap-2 py-1.5">
                  <dt className="text-muted-foreground">Số đơn</dt>
                  <dd className="font-semibold tabular-nums text-foreground">{profile.orderCount}</dd>
                </div>
              )}
              {typeof profile?.purchasedAmount === 'number' && (
                <div className="flex justify-between gap-2 py-1.5">
                  <dt className="text-muted-foreground">Tổng mua</dt>
                  <dd className="font-semibold tabular-nums text-foreground">{formatVnd(profile.purchasedAmount)}</dd>
                </div>
              )}
            </dl>
          )}

          {/* Tags */}
          {tags.length > 0 && (
            <div className="space-y-1.5">
              <p className="flex items-center gap-1 font-semibold text-muted-foreground">
                <Tag className="size-3" aria-hidden="true" /> Nhãn ({tags.length})
              </p>
              <div className="flex flex-wrap gap-1">
                {tags.map((t, idx) => (
                  <Badge key={`${t.text}-${idx}`} variant="secondary" className="text-[10px]">
                    {t.text}
                  </Badge>
                ))}
              </div>
            </div>
          )}

          {/* Ads / Post Source */}
          {(referral?.adId || referral?.postId || adClicks.length > 0) && (
            <div className="space-y-1.5 rounded-lg border border-[#B8E6CB] bg-[#E5F7EC]/60 p-2.5" data-testid="inbox-c360-attribution">
              <div className="flex items-center justify-between gap-2">
                <p className="flex items-center gap-1 font-semibold text-[#115E3B]">
                  <Megaphone className="size-3.5 text-[#15803D]" aria-hidden="true" /> Nguồn quảng cáo
                </p>
                {adClicks.length > 1 && (
                  <span className="rounded-full bg-[#DCFCE7] px-1.5 py-0.5 text-[10px] font-semibold text-[#14532D] tabular-nums">
                    {adClicks.length} lượt chạm
                  </span>
                )}
              </div>
              {adClicks.length === 0 && referral?.adId && <p className="font-mono text-[11px] text-[#115E3B]">Ad #{referral.adId}</p>}
              {adClicks.length === 0 && referral?.postId && <p className="font-mono text-[11px] text-[#115E3B]">Post #{referral.postId}</p>}
              {adClicks.slice(0, 6).map((click, idx) => (
                <div key={`${click.adId ?? click.postId ?? idx}-${click.insertedAt ?? idx}`} className="rounded border border-[#CBEBD7] bg-white/80 px-2 py-1 text-[11px] text-[#115E3B]">
                  {click.label && <p className="line-clamp-1 font-semibold text-[#17233B]" title={click.label}>{click.label}</p>}
                  <p className="flex items-center justify-between gap-1 text-[10px] text-[#115E3B]/90">
                    <span className="font-mono">{click.adId ? `Ad #${click.adId}` : click.postId ? `Post #${click.postId}` : 'Quảng cáo'}</span>
                    {click.insertedAt && <span className="tabular-nums">{formatVnFullDateTime(click.insertedAt)}</span>}
                  </p>
                </div>
              ))}
            </div>
          )}

          {/* Recent Orders */}
          {recentOrders.length > 0 && (
            <div className="space-y-1.5">
              <p className="flex items-center gap-1 font-semibold text-muted-foreground">
                <ShoppingBag className="size-3" aria-hidden="true" /> Đơn hàng ({recentOrders.length})
              </p>
              <ul className="space-y-1">
                {recentOrders.slice(0, 3).map((order, idx) => (
                  <li key={order.id ?? idx} className="flex items-center justify-between gap-2 rounded-md border border-border/70 px-2 py-1.5">
                    <span className="truncate font-medium text-foreground">{order.status || 'Đơn hàng'}</span>
                    <span className="shrink-0 font-semibold tabular-nums text-[#17233B]">
                      {typeof order.total === 'number' ? formatVnd(order.total) : '—'}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Notes */}
          {pancakeNotes.length > 0 && (
            <div className="space-y-1.5">
              <p className="flex items-center gap-1 font-semibold text-muted-foreground">
                <StickyNote className="size-3" aria-hidden="true" /> Ghi chú ({pancakeNotes.length})
              </p>
              <ul className="space-y-1">
                {pancakeNotes.slice(0, 3).map((note, idx) => (
                  <li key={note.id ?? idx} className="rounded-md border border-amber-200/70 bg-amber-50/40 px-2.5 py-1.5 text-[11px] text-foreground">
                    <p className="whitespace-pre-wrap">{note.message}</p>
                    {(note.createdBy || note.createdAt) && (
                      <p className="mt-0.5 text-[10px] text-muted-foreground">
                        {note.createdBy ? `${note.createdBy} · ` : ''}{note.createdAt ? formatVnFullDateTime(note.createdAt) : ''}
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Linked Leads */}
          <div data-testid="conversation-leads" className="space-y-1.5 border-t border-border/70 pt-2.5">
            <p className="font-semibold text-muted-foreground">Lead liên kết ({leadSummary.all.length})</p>
            {leadSummary.all.length > 0 ? (
              <div className="space-y-1.5">
                {leadSummary.all.slice(0, 5).map((lead) => (
                  <Link
                    key={lead.leadId}
                    to={`/leads/${encodeURIComponent(lead.leadId)}/show`}
                    data-testid={`conversation-lead-${lead.leadId}`}
                    className="flex items-center justify-between rounded-lg border border-border px-2.5 py-2 font-medium text-[#17233B] hover:border-[#2457D6]/40 hover:bg-[#EEF4FF]/50"
                  >
                    <span className="truncate">{lead.displayName?.trim() || 'Hồ sơ Lead'}</span>
                    <ExternalLink className="size-3.5 shrink-0 text-[#2457D6]" />
                  </Link>
                ))}
              </div>
            ) : (
              <p className="text-muted-foreground">Chưa gắn Lead.</p>
            )}
          </div>

          {intakeSlot}
        </div>
      )}
    </aside>
  );
}
