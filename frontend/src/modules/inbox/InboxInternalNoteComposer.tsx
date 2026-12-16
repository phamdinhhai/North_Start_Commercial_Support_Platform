import { useState } from 'react';
import { Check, Copy, ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';

const QUICK_DRAFT_CHIPS: ReadonlyArray<{ readonly label: string; readonly text: string }> = [
  {
    label: 'Hỏi khung giờ học',
    text: 'Chào bạn, bạn thuận tiện học vào buổi tối thứ 2-4-6 hay 3-5-7 để mình xếp lịch kiểm tra đầu vào miễn phí nhé?',
  },
  {
    label: 'Gửi học phí chuẩn',
    text: 'Gói Kaiwa nhóm nhỏ 24 buổi hiện có mức học phí 4.800.000đ theo bảng giá đã duyệt. Bạn muốn nhận lịch khai giảng gần nhất không ạ?',
  },
];

/**
 * Callio-inspired warm amber internal note / draft composer + Pancake 1-click reply chips.
 * Visually unmistakable from outbound messaging so Sales never confuses internal drafts with sending.
 */
export function InboxInternalNoteComposer({
  value,
  onChange,
  notice,
}: {
  readonly value: string;
  readonly onChange: (next: string) => void;
  readonly notice?: string;
}) {
  const [copied, setCopied] = useState(false);

  function copyDraft() {
    if (!value.trim() || typeof navigator === 'undefined' || !navigator.clipboard) return;
    void navigator.clipboard.writeText(value).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    }).catch(() => undefined);
  }

  return (
    <div className="space-y-2 rounded-xl border border-amber-200 bg-amber-50/70 p-3" data-testid="inbox-internal-note-composer">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 rounded-md bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-950">
          Ghi chú nội bộ · Không gửi ra ngoài
        </span>
        <div className="flex flex-wrap items-center gap-1">
          {QUICK_DRAFT_CHIPS.map(chip => (
            <button
              key={chip.label}
              type="button"
              onClick={() => onChange(chip.text)}
              className="rounded-full border border-amber-300/80 bg-white px-2 py-0.5 text-[10px] font-medium text-amber-950 hover:bg-amber-100/70"
            >
              + {chip.label}
            </button>
          ))}
        </div>
      </div>
      <textarea
        rows={2}
        value={value}
        onChange={e => onChange(e.target.value)}
        aria-label="Ghi chú nội bộ hoặc bản nháp (không gửi ra ngoài)"
        placeholder="Ghi chú nội bộ / bản nháp (không gửi ra ngoài)…"
        className="w-full rounded-lg border border-amber-200/90 bg-white px-3 py-2 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-amber-400"
      />
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-amber-950/80">
        <span className="flex items-center gap-1">
          <ShieldCheck className="size-3.5 text-[#0D9488]" aria-hidden="true" />
          Chỉ lưu cục bộ để Sales đối chiếu; gửi tin ra ngoài hiện bị khóa.
        </span>
        <div className="flex items-center gap-2">
          {notice && <span className="font-medium text-[#0D9488]">{notice}</span>}
          {value.trim() && (
            <Button type="button" size="sm" variant="outline" className="h-7 bg-white px-2.5 text-[11px]" onClick={copyDraft}>
              {copied ? <Check className="mr-1 size-3 text-[#15803D]" /> : <Copy className="mr-1 size-3" />}
              {copied ? 'Đã sao chép' : 'Sao chép nháp'}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
