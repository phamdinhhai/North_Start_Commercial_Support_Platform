import { useEffect, useState } from 'react';
import { ArrowUpRight, CalendarClock, Check, Copy, Sparkles, UserRound, X } from 'lucide-react';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { StatusChip } from '@/design-system/components';
import { AiIntelligenceBanner } from '@/design-system/pdx-primitives';
import { formatLeadStatus, stripInlineUuid } from '@/design-system/terminology';
import type { LeadRecord } from '@/providers/north-start';
import { resolveAssigneeDisplayName, type AuthorizedAssigneeEntry } from './assignee-display';

const SOURCE_LABELS: Readonly<Record<string, string>> = {
  meta_ads: 'Meta Ads',
  meta_lead_ads: 'Meta Lead Form',
  tiktok_ads: 'TikTok Ads',
  pancake_chat: 'Pancake Chat',
  google_ads: 'Google Ads',
  manual: 'Nhập trực tiếp',
};

/**
 * Pancake CRM 2026 + Attio Side-Peek Quick-Preview Drawer for Leads.
 * Lets Sales/Managers inspect Lead details, copy context, or jump straight to full record
 * without losing table filters or scroll position.
 */
export function LeadQuickPreviewDrawer({
  lead,
  directory,
  currentUserId,
  onClose,
}: {
  readonly lead: LeadRecord | null;
  readonly directory: ReadonlyMap<string, AuthorizedAssigneeEntry>;
  readonly currentUserId?: string;
  readonly onClose: () => void;
}) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!lead) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [lead, onClose]);

  if (!lead) return null;

  const displayName = stripInlineUuid(lead.displayName) || lead.displayName || 'Khách tiềm năng';
  const status = formatLeadStatus(lead.status);
  const owner = resolveAssigneeDisplayName(lead.ownerUserId, directory, {
    emptyLabel: 'Chưa phân công',
    currentUserId,
  });
  const sourceRaw = typeof lead.sourceChannel === 'string' ? lead.sourceChannel : '';
  const sourceLabel = SOURCE_LABELS[sourceRaw] ?? (sourceRaw || 'Nội bộ');
  const contextText = typeof lead.currentContext === 'string' && lead.currentContext.trim()
    ? lead.currentContext.trim()
    : 'Chưa ghi nhận nhu cầu chi tiết.';
  const nextActionRaw = typeof lead.nextActionAt === 'string' ? lead.nextActionAt : '';
  const nextActionLabel = nextActionRaw && !Number.isNaN(Date.parse(nextActionRaw))
    ? new Date(nextActionRaw).toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' })
    : 'Chưa đặt lịch theo dõi';

  function copyBrief() {
    const summary = `${displayName} · ${status.label} · Nguồn: ${sourceLabel} · Nhu cầu: ${contextText}`;
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      void navigator.clipboard.writeText(summary).then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1800);
      }).catch(() => undefined);
    }
  }

  return (
    <aside
      role="complementary"
      aria-label={`Xem nhanh ${displayName}`}
      data-testid="lead-quick-preview-drawer"
      className="fixed right-0 top-14 bottom-0 z-40 flex w-full max-w-md flex-col border-l border-border bg-card shadow-2xl"
    >
      <div className="flex items-start justify-between gap-2 border-b border-border px-4 py-3.5">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="truncate text-base font-bold text-[#17233B]">{displayName}</h2>
            <StatusChip label={status.label} tone={status.tone} dot={false} />
          </div>
          <p className="text-xs text-muted-foreground">Xem nhanh hồ sơ · Không làm mất bộ lọc danh sách</p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <Link
            to={`/leads/${encodeURIComponent(lead.leadId ?? lead.id)}/show`}
            title="Mở toàn trang hồ sơ Lead"
            aria-label="Mở toàn trang hồ sơ Lead"
            className="inline-flex size-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-[#2457D6]"
          >
            <ArrowUpRight className="size-4" />
          </Link>
          <Button type="button" size="icon" variant="ghost" className="size-8" aria-label="Đóng xem nhanh" onClick={onClose}>
            <X className="size-4" />
          </Button>
        </div>
      </div>

      <div className="flex-1 space-y-4 overflow-y-auto p-4 text-xs">
        {/* Pancake-inspired Quick Action Strip */}
        <div className="grid grid-cols-3 gap-2">
          <Link
            to={`/leads/${encodeURIComponent(lead.leadId ?? lead.id)}/show`}
            className="flex flex-col items-center gap-1 rounded-lg border border-border bg-muted/25 px-2 py-2.5 text-center font-medium text-[#17233B] transition hover:border-[#2457D6]/40 hover:bg-[#EEF4FF]"
          >
            <ArrowUpRight className="size-4 text-[#2457D6]" aria-hidden="true" />
            <span>Mở hồ sơ</span>
          </Link>
          <button
            type="button"
            onClick={copyBrief}
            className="flex flex-col items-center gap-1 rounded-lg border border-border bg-muted/25 px-2 py-2.5 text-center font-medium text-[#17233B] transition hover:border-[#2457D6]/40 hover:bg-[#EEF4FF]"
          >
            {copied ? <Check className="size-4 text-[#15803D]" aria-hidden="true" /> : <Copy className="size-4 text-[#2457D6]" aria-hidden="true" />}
            <span>{copied ? 'Đã sao chép' : 'Chép tóm tắt'}</span>
          </button>
          <Link
            to="/ai-center"
            className="flex flex-col items-center gap-1 rounded-lg border border-teal-200 bg-[#ECFDF5]/60 px-2 py-2.5 text-center font-medium text-[#17233B] transition hover:bg-[#ECFDF5]"
          >
            <Sparkles className="size-4 text-[#0D9488]" aria-hidden="true" />
            <span>Hỏi AI</span>
          </Link>
        </div>

        <dl className="divide-y divide-border/70 rounded-xl border border-border bg-background/50 px-3.5">
          <div className="flex items-center justify-between gap-2 py-2.5">
            <dt className="flex items-center gap-1.5 text-muted-foreground">
              <UserRound className="size-3.5" aria-hidden="true" /> Người phụ trách
            </dt>
            <dd className="font-semibold text-[#17233B]">{owner}</dd>
          </div>
          <div className="flex items-center justify-between gap-2 py-2.5">
            <dt className="text-muted-foreground">Nguồn tiếp nhận</dt>
            <dd className="font-semibold text-[#17233B]">{sourceLabel}</dd>
          </div>
          <div className="flex items-center justify-between gap-2 py-2.5">
            <dt className="flex items-center gap-1.5 text-muted-foreground">
              <CalendarClock className="size-3.5" aria-hidden="true" /> Lịch theo dõi
            </dt>
            <dd className="font-medium tabular-nums text-[#17233B]">{nextActionLabel}</dd>
          </div>
        </dl>

        <div className="space-y-1.5">
          <p className="font-semibold text-[#17233B]">Nhu cầu & Ngữ cảnh hiện tại</p>
          <p className="rounded-lg border border-border bg-background p-3 leading-5 text-foreground">
            {contextText}
          </p>
        </div>

        <AiIntelligenceBanner title="Gợi ý bước tiếp theo (chỉ đọc)">
          {lead.ownerUserId
            ? 'Xác nhận lịch gọi tư vấn và kiểm tra tài liệu bảng giá đã duyệt trước khi gửi báo giá.'
            : 'Hồ sơ này chưa có Sales phụ trách — Quản lý nên tạo đề xuất phân giao có kiểm toán.'}
        </AiIntelligenceBanner>
      </div>

      <div className="flex items-center justify-between gap-2 border-t border-border bg-muted/20 px-4 py-3">
        <Button type="button" size="sm" variant="outline" className="h-8 text-xs" onClick={onClose}>
          Đóng
        </Button>
        <Button size="sm" className="h-8 text-xs" render={<Link to={`/leads/${encodeURIComponent(lead.leadId ?? lead.id)}/show`} />}>
          Mở hồ sơ đầy đủ <ArrowUpRight className="ml-1 size-3.5" />
        </Button>
      </div>
    </aside>
  );
}
