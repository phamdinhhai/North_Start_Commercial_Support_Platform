import { AlertTriangle } from 'lucide-react';
import {
  formatEntityLevelLabel,
  reportingProviders,
  type AdsDataOriginFilter,
  type AdsEntityLevel,
} from './ads-reporting-helpers';
import type { AdsMetricBucket } from './ads-scope-chart-plan';

const ENTITY_LEVEL_OPTIONS: readonly { readonly value: AdsEntityLevel; readonly label: string }[] = [
  { value: 'campaign', label: 'Chiến dịch' },
  { value: 'ad_set', label: 'Nhóm quảng cáo' },
  { value: 'ad', label: 'Quảng cáo' },
];

const DATA_ORIGIN_OPTIONS: readonly { readonly value: AdsDataOriginFilter; readonly label: string }[] = [
  { value: 'live', label: 'Dữ liệu thật (Live)' },
  { value: 'synthetic', label: 'Dữ liệu mẫu (Synthetic)' },
  { value: 'all', label: 'Tất cả' },
];

export function AdsReportingControlBar({
  effectiveOrigin,
  entityLevel,
  syntheticOnlyNotice,
  onChangeOrigin,
  onChangeLevel,
}: {
  readonly effectiveOrigin: AdsDataOriginFilter;
  readonly entityLevel: AdsEntityLevel;
  readonly syntheticOnlyNotice: boolean;
  readonly onChangeOrigin: (next: AdsDataOriginFilter) => void;
  readonly onChangeLevel: (next: AdsEntityLevel) => void;
}) {
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-card px-3 py-2.5 text-xs" data-testid="ads-origin-level-bar">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium text-muted-foreground">Nguồn dữ liệu:</span>
          <div className="inline-flex rounded-lg border border-border bg-muted/30 p-0.5" role="group" aria-label="Chọn nguồn dữ liệu quảng cáo" data-testid="ads-data-origin-toggle">
            {DATA_ORIGIN_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                aria-pressed={effectiveOrigin === opt.value}
                data-testid={`ads-origin-${opt.value}`}
                onClick={() => onChangeOrigin(opt.value)}
                className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                  effectiveOrigin === opt.value ? 'bg-background text-[#2457D6] shadow-2xs' : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium text-muted-foreground">Cấp thực thể:</span>
          <div className="inline-flex rounded-lg border border-border bg-muted/30 p-0.5" role="group" aria-label="Chọn cấp thực thể quảng cáo" data-testid="ads-entity-level-selector">
            {ENTITY_LEVEL_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                aria-pressed={entityLevel === opt.value}
                data-testid={`ads-level-${opt.value}`}
                onClick={() => onChangeLevel(opt.value)}
                className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                  entityLevel === opt.value ? 'bg-background text-[#2457D6] shadow-2xs' : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {syntheticOnlyNotice && effectiveOrigin === 'synthetic' && (
        <div className="flex items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950" data-testid="ads-synthetic-only-banner">
          <AlertTriangle className="size-4 shrink-0 text-amber-700" aria-hidden="true" />
          <span>
            Không gian hiện chỉ có <strong>Dữ liệu mẫu (Synthetic)</strong>; hệ thống tự động tách biệt để không lẫn với dữ liệu quảng cáo thật (Live).
          </span>
        </div>
      )}
    </>
  );
}

export function AdsScopeSelectorStrip({
  buckets,
  safeBucketIndex,
  matchKpiScope,
  onSelectIndex,
  onToggleLock,
  onReset,
}: {
  readonly buckets: readonly AdsMetricBucket[];
  readonly safeBucketIndex: number;
  readonly matchKpiScope: boolean;
  readonly onSelectIndex: (idx: number) => void;
  readonly onToggleLock: () => void;
  readonly onReset: () => void;
}) {
  if (buckets.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
      <label className="inline-flex min-w-0 items-center gap-1.5">
        <span className="shrink-0">Phạm vi chỉ số</span>
        <select
          className="max-w-[380px] truncate rounded border px-2 py-1 text-xs"
          value={safeBucketIndex}
          onChange={(e) => onSelectIndex(Number(e.target.value))}
        >
          {buckets.map((b, i) => (
            <option key={i} value={i}>
              {reportingProviders[b.provider]} · {b.currency} · {formatEntityLevelLabel(b.level)} · {b.dataOrigin ? b.dataOrigin.toUpperCase() : 'ALL'} · {b.timezone} · {b.queryShape}
            </option>
          ))}
        </select>
      </label>
      {buckets.length > 1 && (
        <div className="inline-flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={onToggleLock}
            aria-pressed={matchKpiScope}
            data-testid="ads-scope-parity-toggle"
            className={`shrink-0 rounded-lg border px-2 py-1 text-xs font-medium ${matchKpiScope ? 'border-[#2457D6]/40 bg-[#EEF4FF] text-[#2457D6]' : 'border-amber-300 bg-amber-50 text-amber-900'}`}
          >
            {matchKpiScope ? 'Đang khóa 1 phạm vi KPI (truy vấn máy chủ)' : `Tách ${buckets.length} phạm vi · Bấm thẻ để khóa & truy vấn`}
          </button>
          {matchKpiScope && (
            <button type="button" data-testid="ads-scope-reset-btn" onClick={onReset} className="rounded-lg border border-border bg-card px-2 py-1 text-xs text-muted-foreground hover:text-foreground">
              Đặt lại
            </button>
          )}
        </div>
      )}
    </div>
  );
}
