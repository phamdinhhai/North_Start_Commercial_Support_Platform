import { AlertTriangle, Filter, X } from 'lucide-react';
import { isProductionMode, useSession } from '@/providers/north-start';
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
  { value: 'live', label: 'Dữ liệu thật' },
  { value: 'synthetic', label: 'Dữ liệu mẫu' },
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
  const { session } = useSession();
  const prodMode = isProductionMode(session);
  const originOptions = prodMode ? DATA_ORIGIN_OPTIONS.filter((o) => o.value === 'live') : DATA_ORIGIN_OPTIONS;
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200/90 bg-card px-3 py-1.5 text-xs shadow-2xs" data-testid="ads-origin-level-bar">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium text-muted-foreground">Cấp xem:</span>
          <div className="inline-flex rounded-lg border border-border bg-muted/40 p-0.5" role="group" aria-label="Chọn cấp thực thể quảng cáo" data-testid="ads-entity-level-selector">
            {ENTITY_LEVEL_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                aria-pressed={entityLevel === opt.value}
                data-testid={`ads-level-${opt.value}`}
                onClick={() => onChangeLevel(opt.value)}
                className={`rounded-md px-3 py-1 font-medium transition-colors ${
                  entityLevel === opt.value ? 'bg-background text-[#2457D6] shadow-2xs' : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium text-muted-foreground">Nguồn:</span>
          <div className="inline-flex rounded-lg border border-border bg-muted/40 p-0.5" role="group" aria-label="Chọn nguồn dữ liệu quảng cáo" data-testid="ads-data-origin-toggle">
            {originOptions.map((opt) => (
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
      </div>

      {!prodMode && syntheticOnlyNotice && effectiveOrigin === 'synthetic' && (
        <div className="flex items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1 text-xs text-amber-950" data-testid="ads-synthetic-only-banner">
          <AlertTriangle className="size-4 shrink-0 text-amber-700" aria-hidden="true" />
          <span>
            Không gian hiện chỉ có <strong>Dữ liệu mẫu thử nghiệm</strong>; hệ thống tự động tách biệt để không lẫn với dữ liệu quảng cáo thật.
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
  if (buckets.length <= 1 && !matchKpiScope) return null;
  const current = buckets[safeBucketIndex];
  const { session } = useSession();
  const prodMode = isProductionMode(session);
  const originOptions = prodMode ? DATA_ORIGIN_OPTIONS.filter((o) => o.value === 'live') : DATA_ORIGIN_OPTIONS;
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200/80 bg-slate-50/70 px-3 py-1 text-xs">
      <div className="inline-flex min-w-0 items-center gap-2 text-slate-700">
        <Filter className="size-3.5 shrink-0 text-[#2457D6]" aria-hidden="true" />
        {matchKpiScope && current ? (
          <span className="truncate">
            Đang lọc sâu theo nhóm:{' '}
            <strong className="text-[#17233B]">
              {reportingProviders[current.provider]} · {current.currency} · {formatEntityLevelLabel(current.level)}
            </strong>
          </span>
        ) : (
          <span className="truncate">
            Đang hiển thị tổng quan <strong>{buckets.length} nhóm nguồn</strong> — bấm trực tiếp vào thẻ nền tảng bên dưới để lọc sâu.
          </span>
        )}
      </div>
      <div className="inline-flex shrink-0 items-center gap-1.5">
        {matchKpiScope && buckets.length > 1 && (
          <select
            aria-label="Chuyển nhanh nhóm phạm vi"
            className="max-w-[260px] truncate rounded-md border border-slate-200 bg-white px-2 py-1 text-xs text-slate-700"
            value={safeBucketIndex}
            onChange={(e) => onSelectIndex(Number(e.target.value))}
          >
            {buckets.map((b, i) => (
              <option key={i} value={i}>
                {reportingProviders[b.provider]} · {b.currency} · {b.timezone === 'Asia/Bangkok' ? 'TH (UTC+7)' : b.timezone === 'Asia/Ho_Chi_Minh' ? 'VN (UTC+7)' : b.timezone}
              </option>
            ))}
          </select>
        )}
        <button
          type="button"
          onClick={onToggleLock}
          aria-pressed={matchKpiScope}
          data-testid="ads-scope-parity-toggle"
          className={`shrink-0 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
            matchKpiScope
              ? 'border-[#2457D6]/30 bg-[#EEF4FF] text-[#2457D6] hover:bg-[#E0EBFF]'
              : 'border-slate-200 bg-white text-slate-700 hover:border-[#2457D6]/40 hover:text-[#2457D6]'
          }`}
        >
          {matchKpiScope ? 'Đang khóa 1 nhóm' : 'Khóa nhóm đầu tiên'}
        </button>
        {matchKpiScope && (
          <button
            type="button"
            data-testid="ads-scope-reset-btn"
            onClick={onReset}
            className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
          >
            <X className="size-3" aria-hidden="true" />
            Xem tất cả
          </button>
        )}
      </div>
    </div>
  );
}
