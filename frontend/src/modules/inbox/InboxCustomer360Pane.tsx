import type { ReactNode } from 'react';
import {
  ArrowLeft,
  ChevronDown,
  ExternalLink,
  Megaphone,
  ShieldCheck,
  ShoppingBag,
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
  maskShortId,
  nativePlatformLabel,
  providerShortLabel,
  resolveConversationDisplayTitle,
  summarizeConversationLeads,
} from './inbox-display-helpers';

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
  verification,
  completeness,
  intakeSlot,
  onMobileBack,
}: {
  readonly item: ProtectedConversationItem | null;
  readonly leads: readonly ProtectedConversationLead[];
  readonly verification: string;
  readonly completeness: string;
  readonly intakeSlot?: ReactNode;
  readonly onMobileBack?: () => void;
}) {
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
  const rawAdClicks = profile?.adClicks ?? [];
  const adClicks = rawAdClicks.filter((click, idx, arr) => {
    const key = `${click.adId ?? ''}|${click.postId ?? ''}|${click.insertedAt ?? ''}`;
    return arr.findIndex((c) => `${c.adId ?? ''}|${c.postId ?? ''}|${c.insertedAt ?? ''}` === key) === idx;
  });
  const referral = item?.referral ?? null;
  const genderLabel = formatProfileGender(profile?.gender);

  return (
    <aside
      className="flex h-full min-h-0 flex-col bg-card"
      aria-label="Khách hàng 360"
      data-testid="inbox-customer-360-pane"
    >
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border px-3.5 py-2.5">
        <div className="flex items-center gap-2">
          {onMobileBack && (
            <button
              type="button"
              onClick={onMobileBack}
              aria-label="Quay lại hội thoại"
              className="rounded-md p-1 text-muted-foreground hover:bg-muted lg:hidden"
            >
              <ArrowLeft className="size-4" />
            </button>
          )}
          <UserRound className="size-4 text-[#2457D6]" aria-hidden="true" />
          <h3 className="text-sm font-semibold text-[#17233B]">Khách hàng 360</h3>
        </div>
        {item?.crmCustomerId && (
          <Link
            to={`/customers?customerId=${encodeURIComponent(item.crmCustomerId)}`}
            data-testid="inbox-open-full-customer-360"
            className="inline-flex items-center gap-1 rounded-md border border-[#2457D6]/30 bg-[#EEF4FF] px-2 py-0.5 text-[11px] font-semibold text-[#2457D6] hover:bg-[#DDE9FF]"
          >
            Mở hồ sơ 360 <ExternalLink className="size-3" aria-hidden="true" />
          </Link>
        )}
      </div>

      {!item ? (
        <p className="p-4 text-xs text-muted-foreground">Chọn hội thoại để xem ngữ cảnh Khách hàng 360.</p>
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
                  <Badge variant="destructive" className="text-[10px]">Đã chặn trên kênh</Badge>
                )}
                {profile?.canInbox === false && (
                  <Badge variant="outline" className="border-amber-300 bg-amber-50 text-[10px] text-amber-900">
                    Không thể nhắn trực tiếp
                  </Badge>
                )}
                {(profile as Record<string, unknown> | null)?.allowUseDataForTrainingAi === false && (
                  <Badge variant="outline" className="border-slate-300 bg-slate-50 text-[10px] text-slate-700">
                    Cấm dùng dữ liệu huấn luyện AI
                  </Badge>
                )}
              </div>
            </div>
          </div>

          {/* Authorized Contact Chips */}
          {(phones.length > 0 || emails.length > 0) && (
            <div className="space-y-1.5 rounded-lg border border-border/80 bg-muted/20 p-2.5">
              <p className="text-[11px] font-semibold text-muted-foreground">Liên hệ được phép xem</p>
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
                  <dt className="text-muted-foreground">Số đơn từ nguồn</dt>
                  <dd className="font-semibold tabular-nums text-foreground">{profile.orderCount}</dd>
                </div>
              )}
              {typeof profile?.purchasedAmount === 'number' && (
                <div className="flex justify-between gap-2 py-1.5">
                  <dt className="text-muted-foreground">Tổng mua (tham chiếu)</dt>
                  <dd className="font-semibold tabular-nums text-foreground">{formatVnd(profile.purchasedAmount)}</dd>
                </div>
              )}
            </dl>
          )}

          {/* Native Identity & I-01/I-06 Boundary */}
          <div className="space-y-1.5 rounded-lg border border-border/80 bg-muted/20 p-2.5">
            <div className="flex items-center justify-between gap-1.5">
              <span className="font-semibold text-foreground">Định danh kênh nguồn</span>
              <span className="inline-flex items-center gap-1 rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-medium text-emerald-800">
                <ShieldCheck className="size-3" aria-hidden="true" /> Không tự gộp
              </span>
            </div>
            <div className="flex flex-wrap gap-1 text-[10px]">
              <Badge variant="outline">Trang: {item.pageName?.trim() || maskShortId(item.pageId)}</Badge>
              {item.crmCustomerId ? (
                <Badge variant="secondary" className="bg-[#EEF4FF] text-[#2457D6]">Đã gắn Khách hàng 360</Badge>
              ) : (
                <Badge variant="outline" className="text-amber-800">Chưa liên kết Lead</Badge>
              )}
            </div>
          </div>

          {/* Tags */}
          {tags.length > 0 && (
            <div className="space-y-1.5">
              <p className="flex items-center gap-1 font-semibold text-muted-foreground">
                <Tag className="size-3" aria-hidden="true" /> Nhãn hội thoại ({tags.length})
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

          {/* Referral / Ad-click Attribution */}
          {(referral?.adId || referral?.postId || adClicks.length > 0) && (
            <div className="space-y-1.5 rounded-lg border border-indigo-200/80 bg-indigo-50/50 p-2.5" data-testid="inbox-c360-attribution">
              <p className="flex items-center gap-1 font-semibold text-indigo-950">
                <Megaphone className="size-3.5 text-indigo-700" aria-hidden="true" /> Nguồn quảng cáo / Bài viết
              </p>
              {referral?.adId && <p className="font-mono text-[11px] text-indigo-900">Ad ID: {referral.adId}</p>}
              {referral?.postId && <p className="font-mono text-[11px] text-indigo-900">Post ID: {referral.postId}</p>}
              {adClicks.slice(0, 3).map((click, idx) => (
                <p key={`${click.adId ?? click.postId ?? idx}`} className="text-[11px] text-indigo-900/90">
                  {click.adId ? `Ad ${click.adId}` : click.postId ? `Post ${click.postId}` : 'Lượt nhấp QC'}
                  {click.insertedAt ? ` · ${formatVnFullDateTime(click.insertedAt)}` : ''}
                </p>
              ))}
              <p className="text-[10px] text-indigo-900/75">Quan sát nguồn tham chiếu — không tự khẳng định phân bổ doanh thu.</p>
            </div>
          )}

          {/* Recent Orders from Source */}
          {recentOrders.length > 0 && (
            <div className="space-y-1.5">
              <p className="flex items-center gap-1 font-semibold text-muted-foreground">
                <ShoppingBag className="size-3" aria-hidden="true" /> Đơn gần đây từ nguồn ({recentOrders.length})
              </p>
              <ul className="space-y-1">
                {recentOrders.slice(0, 3).map((order, idx) => (
                  <li key={order.id ?? idx} className="flex items-center justify-between gap-2 rounded-md border border-border/70 px-2 py-1.5">
                    <span className="truncate font-medium text-foreground">{order.status || 'Đơn hàng'}</span>
                    <span className="shrink-0 font-semibold tabular-nums text-[#17233B]">
                      {typeof order.total === 'number' ? formatVnd(order.total) : 'Chưa rõ'}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Notes: Distinguish Imported Pancake Notes vs Internal CRM Notes */}
          <div className="space-y-1.5">
            <p className="flex items-center gap-1 font-semibold text-muted-foreground">
              <StickyNote className="size-3" aria-hidden="true" /> Ghi chú đồng bộ từ Pancake ({pancakeNotes.length})
            </p>
            {pancakeNotes.length > 0 ? (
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
            ) : (
              <p className="text-[11px] text-muted-foreground">Chưa có ghi chú đồng bộ từ kênh nguồn.</p>
            )}
            <p className="text-[10px] text-muted-foreground">
              Ghi chú nội bộ CRM được lưu tách biệt trong{' '}
              {item.crmCustomerId ? (
                <Link to={`/customers?customerId=${encodeURIComponent(item.crmCustomerId)}`} className="font-medium text-[#2457D6] hover:underline">
                  tab Ghi chú &amp; Media của Khách hàng 360
                </Link>
              ) : (
                'hồ sơ Khách hàng 360 sau khi liên kết'
              )}.
            </p>
          </div>

          {/* Linked Leads */}
          <div data-testid="conversation-leads" className="space-y-1.5 border-t border-border/70 pt-2.5">
            <p className="font-semibold text-muted-foreground">
              Lead liên kết ({leadSummary.all.length})
              {leadSummary.additionalCount > 0 ? ` · ${leadSummary.additionalCount} bản ghi lịch sử trùng` : ''}
            </p>
            {leadSummary.all.length > 0 ? (
              <div className="space-y-1.5">
                {leadSummary.all.slice(0, 5).map((lead) => (
                  <Link
                    key={lead.leadId}
                    to={`/leads/${encodeURIComponent(lead.leadId)}/show`}
                    data-testid={`conversation-lead-${lead.leadId}`}
                    className="flex items-center justify-between rounded-lg border border-border px-2.5 py-2 font-medium text-[#17233B] hover:border-[#2457D6]/40 hover:bg-[#EEF4FF]/50"
                  >
                    <span className="truncate">{lead.displayName?.trim() || 'Hồ sơ Lead chưa đặt tên'}</span>
                    <ExternalLink className="size-3.5 shrink-0 text-[#2457D6]" />
                  </Link>
                ))}
              </div>
            ) : (
              <p className="text-muted-foreground">Chưa có liên kết Lead đã xác nhận trong phạm vi truy cập.</p>
            )}
          </div>

          {/* Lead Intake Drawer Slot */}
          {intakeSlot}

          {/* Honest Collapsible Provenance Accordion (I-08) */}
          <details className="rounded-lg border border-border/80 bg-muted/25 text-[11px]" data-testid="inbox-provenance-accordion">
            <summary className="flex cursor-pointer list-none items-center justify-between px-2.5 py-2 font-semibold text-muted-foreground hover:text-foreground">
              <span>Nguồn &amp; Độ tin cậy</span>
              <ChevronDown className="size-3.5" aria-hidden="true" />
            </summary>
            <dl className="divide-y divide-border/60 border-t border-border/60 px-2.5 text-[11px]">
              <div className="flex justify-between gap-2 py-1.5">
                <dt className="text-muted-foreground">Nguồn đồng bộ</dt>
                <dd className="font-medium text-foreground">{providerShortLabel(item.provider)}</dd>
              </div>
              <div className="flex justify-between gap-2 py-1.5">
                <dt className="text-muted-foreground">Xác minh nguồn</dt>
                <dd className="text-right font-medium text-foreground">
                  {verification === 'VERIFIED' ? 'Đã xác minh' : 'Chưa xác minh chữ ký'}
                </dd>
              </div>
              <div className="flex justify-between gap-2 py-1.5">
                <dt className="text-muted-foreground">Độ đầy đủ lịch sử</dt>
                <dd className="text-right font-medium text-foreground">
                  {completeness === 'COMPLETE' ? 'Đầy đủ' : 'Chưa xác nhận toàn bộ'}
                </dd>
              </div>
              <div className="flex justify-between gap-2 py-1.5">
                <dt className="text-muted-foreground">Mã Trang nguồn</dt>
                <dd className="truncate font-mono text-foreground">{item.pageId ?? 'Chưa xác định'}</dd>
              </div>
              <div className="flex justify-between gap-2 py-1.5">
                <dt className="text-muted-foreground">Conversation ID</dt>
                <dd className="truncate font-mono text-foreground" title={item.conversationId}>{item.conversationId}</dd>
              </div>
              {profile?.psid && (
                <div className="flex justify-between gap-2 py-1.5">
                  <dt className="text-muted-foreground">PSID</dt>
                  <dd className="truncate font-mono text-foreground" title={profile.psid}>{maskShortId(profile.psid, 10)}</dd>
                </div>
              )}
              {profile?.globalCustomerId && (
                <div className="flex justify-between gap-2 py-1.5">
                  <dt className="text-muted-foreground">Global ID</dt>
                  <dd className="truncate font-mono text-foreground" title={profile.globalCustomerId}>{maskShortId(profile.globalCustomerId, 10)}</dd>
                </div>
              )}
            </dl>
          </details>
        </div>
      )}
    </aside>
  );
}
