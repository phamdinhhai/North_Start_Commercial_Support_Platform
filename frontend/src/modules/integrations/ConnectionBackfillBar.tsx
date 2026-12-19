import { useState, type FormEvent } from 'react';
import { CalendarRange, History } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  EPX_SYNC_WINDOWS,
  validateCustomDateRange,
  type EpxHistoryMode,
} from './epx-profiles';

export interface BackfillTriggerPayload {
  readonly historyMode: EpxHistoryMode;
  readonly syncWindowDays: number;
  readonly sinceDate?: string;
  readonly untilDate?: string;
}

export function ConnectionBackfillBar({
  disabled,
  onTriggerBackfill,
}: {
  readonly disabled: boolean;
  readonly onTriggerBackfill: (payload: BackfillTriggerPayload) => Promise<void> | void;
}) {
  const [open, setOpen] = useState(false);
  const [historyMode, setHistoryMode] = useState<EpxHistoryMode>('preset_30d');
  const [syncWindowDays, setSyncWindowDays] = useState<number>(30);
  const [sinceDate, setSinceDate] = useState('');
  const [untilDate, setUntilDate] = useState('');
  const [validationError, setValidationError] = useState('');

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setValidationError('');
    if (historyMode === 'custom_range') {
      const check = validateCustomDateRange(sinceDate.trim(), untilDate.trim());
      if (!check.ok) {
        setValidationError(check.message);
        return;
      }
      await onTriggerBackfill({
        historyMode: 'custom_range',
        syncWindowDays: check.spanDays,
        sinceDate: sinceDate.trim(),
        untilDate: untilDate.trim(),
      });
      setOpen(false);
      return;
    }
    const windowDays = historyMode === 'all_available' ? 365 : syncWindowDays;
    await onTriggerBackfill({ historyMode, syncWindowDays: windowDays });
    setOpen(false);
  }

  return (
    <div className="mt-2" data-testid="connection-backfill-control">
      {!open ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={disabled}
          onClick={() => setOpen(true)}
          data-testid="open-backfill-btn"
        >
          <CalendarRange className="mr-1.5 size-3.5" aria-hidden="true" />
          Bù lịch sử (Backfill)
        </Button>
      ) : (
        <form
          onSubmit={(e) => void handleSubmit(e)}
          className="space-y-2.5 rounded-md border border-border bg-muted/25 p-3 text-xs"
          data-testid="connection-backfill-form"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-semibold text-foreground">
              <History className="size-3.5 text-primary" aria-hidden="true" />
              Bù lịch sử có chọn khoảng ngày (Backfill chỉ đọc)
            </span>
            <Button type="button" variant="ghost" size="sm" className="h-6 px-2 text-xs" onClick={() => setOpen(false)}>
              Đóng
            </Button>
          </div>
          <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Chọn khoảng bù lịch sử">
            {EPX_SYNC_WINDOWS.map((win) => (
              <button
                key={win.value}
                type="button"
                role="radio"
                aria-checked={historyMode === win.mode}
                onClick={() => { setHistoryMode(win.mode); setSyncWindowDays(win.value); }}
                className={`rounded-md border px-2 py-1 text-xs font-medium ${historyMode === win.mode ? 'border-primary bg-primary text-primary-foreground' : 'bg-background text-foreground'}`}
              >
                {win.shortLabel}
              </button>
            ))}
            <button
              type="button"
              role="radio"
              aria-checked={historyMode === 'custom_range'}
              onClick={() => setHistoryMode('custom_range')}
              data-testid="backfill-custom-range-btn"
              className={`rounded-md border px-2 py-1 text-xs font-medium ${historyMode === 'custom_range' ? 'border-primary bg-primary text-primary-foreground' : 'bg-background text-foreground'}`}
            >
              Tùy chỉnh ngày
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={historyMode === 'all_available'}
              onClick={() => { setHistoryMode('all_available'); setSyncWindowDays(365); }}
              className={`rounded-md border px-2 py-1 text-xs font-medium ${historyMode === 'all_available' ? 'border-primary bg-primary text-primary-foreground' : 'bg-background text-foreground'}`}
            >
              Toàn bộ khả dụng
            </button>
          </div>
          {historyMode === 'custom_range' && (
            <div className="grid gap-2 sm:grid-cols-2">
              <label className="space-y-0.5 text-[11px] text-muted-foreground">
                <span>Từ ngày</span>
                <input
                  type="date"
                  value={sinceDate}
                  onChange={(e) => setSinceDate(e.target.value)}
                  data-testid="backfill-since-date"
                  className="w-full rounded-md border border-input bg-background px-2 py-1 text-xs text-foreground"
                />
              </label>
              <label className="space-y-0.5 text-[11px] text-muted-foreground">
                <span>Đến ngày</span>
                <input
                  type="date"
                  value={untilDate}
                  onChange={(e) => setUntilDate(e.target.value)}
                  data-testid="backfill-until-date"
                  className="w-full rounded-md border border-input bg-background px-2 py-1 text-xs text-foreground"
                />
              </label>
            </div>
          )}
          {validationError && <p role="alert" className="text-xs text-destructive">{validationError}</p>}
          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" size="sm" disabled={disabled} data-testid="backfill-submit-btn">
              Chạy bù lịch sử
            </Button>
            <span className="text-[11px] text-muted-foreground">
              Tự động chống trùng lặp và lưu dấu mốc tiếp tục (checkpoint) nếu chạm giới hạn API.
            </span>
          </div>
        </form>
      )}
    </div>
  );
}
