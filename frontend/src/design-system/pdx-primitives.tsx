/**
 * PDX Shared Enterprise Primitives (W01–W09):
 * AiIntelligenceBanner, SparkLineChart (pure SVG), EntityHeader, StageStepper,
 * DataCoveragePanel, and SyncProgressBar.
 * Uses existing Tailwind v4 + North Start tokens without adding a second UI library.
 */
import type { ReactNode } from 'react';
import { Check, Sparkles } from 'lucide-react';
import { cn } from '@/lib/utils';
import { StatusChip } from './components';
import type { SemanticTone } from './terminology';

export function AiIntelligenceBanner({
  title,
  children,
  meta,
  actions,
  className,
  testId,
}: {
  readonly title: string;
  readonly children: ReactNode;
  readonly meta?: ReactNode;
  readonly actions?: ReactNode;
  readonly className?: string;
  readonly testId?: string;
}) {
  return (
    <div
      data-testid={testId}
      className={cn(
        'rounded-lg border border-teal-200/90 bg-[#EDF8F6] px-3.5 py-2.5 text-xs text-foreground',
        className,
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-1.5 font-semibold text-[#17233B]">
          <Sparkles className="size-3.5 shrink-0 text-[#0D9488]" aria-hidden="true" />
          <span>{title}</span>
        </p>
        {meta}
      </div>
      <div className="mt-1 leading-5 text-[#334155]">{children}</div>
      {actions && <div className="mt-2.5 flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export interface ChartSeriesSpec {
  readonly key: string;
  readonly label: string;
  readonly color: string;
  readonly values: readonly number[];
}

export function SparkLineChart({
  labels,
  series,
  height = 176,
  footnote,
  ariaLabel,
  className,
}: {
  readonly labels: readonly string[];
  readonly series: readonly ChartSeriesSpec[];
  readonly height?: number;
  readonly footnote?: string;
  readonly ariaLabel: string;
  readonly className?: string;
}) {
  const allValues = series.flatMap((s) => s.values).filter((v) => Number.isFinite(v));
  if (labels.length === 0 || allValues.length === 0) {
    return (
      <div className={cn('grid min-h-36 place-items-center rounded-lg border border-dashed border-border text-xs text-muted-foreground', className)}>
        Chưa có chuỗi dữ liệu theo ngày trong kỳ đã chọn.
      </div>
    );
  }

  const rawMax = Math.max(...allValues, 1);
  const rawMin = Math.min(...allValues, 0);
  const maxVal = Math.ceil(rawMax / 10) * 10 || 10;
  const minVal = Math.max(0, Math.floor(rawMin / 10) * 10);
  const span = Math.max(maxVal - minVal, 1);
  const w = 480;
  const h = height;
  const padL = 48;
  const padR = 14;
  const padT = 14;
  const padB = 26;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;
  const ticks = [minVal, Math.round(minVal + span / 3), Math.round(minVal + (span * 2) / 3), maxVal];
  const formatTick = (v: number): string => {
    if (v >= 1_000_000_000) return `${(v / 1_000_000_000).toFixed(1).replace(/\.0$/, '')}B`;
    if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
    if (v >= 10_000) return `${Math.round(v / 1_000)}K`;
    return v.toLocaleString('vi-VN');
  };

  const xOf = (idx: number) => padL + (labels.length === 1 ? plotW / 2 : (idx / (labels.length - 1)) * plotW);
  const yOf = (val: number) => padT + plotH - ((val - minVal) / span) * plotH;

  return (
    <div className={cn('space-y-2', className)}>
      <svg
        viewBox={`0 0 ${w} ${h}`}
        role="img"
        aria-label={ariaLabel}
        className="w-full overflow-visible"
      >
        {ticks.map((tick) => {
          const y = yOf(tick);
          return (
            <g key={tick}>
              <line x1={padL} y1={y} x2={w - padR} y2={y} stroke="#E2E8F0" strokeWidth="1" />
              <text x={padL - 8} y={y + 4} textAnchor="end" fontSize="10.5" fill="#52657A">
                {formatTick(tick)}
              </text>
            </g>
          );
        })}
        {series.map((s) => {
          const points = s.values.map((v, i) => `${xOf(i).toFixed(1)},${yOf(v).toFixed(1)}`).join(' ');
          return (
            <g key={s.key}>
              <polyline
                fill="none"
                stroke={s.color}
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeLinejoin="round"
                points={points}
              />
              {s.values.map((v, i) => (
                <circle key={`${s.key}-${i}`} cx={xOf(i)} cy={yOf(v)} r="3" fill={s.color}>
                  <title>{`${s.label} (${labels[i] ?? ''}): ${v}`}</title>
                </circle>
              ))}
            </g>
          );
        })}
        {labels.map((lbl, i) => {
          const show = labels.length <= 5 || i === 0 || i === labels.length - 1 || i === Math.floor(labels.length / 2);
          if (!show) return null;
          return (
            <text key={`${lbl}-${i}`} x={xOf(i)} y={h - 6} textAnchor="middle" fontSize="11" fill="#64748B">
              {lbl}
            </text>
          );
        })}
      </svg>
      <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
        {series.map((s) => (
          <span key={s.key} className="inline-flex items-center gap-1.5">
            <span className="inline-block size-2 rounded-full" style={{ backgroundColor: s.color }} aria-hidden="true" />
            <span>{s.label}</span>
          </span>
        ))}
        {footnote && <span className="text-muted-foreground/80">· {footnote}</span>}
      </div>
    </div>
  );
}

export interface CoverageItem {
  readonly key: string;
  readonly label: string;
  readonly statusLabel: string;
  readonly tone?: SemanticTone;
}

export function DataCoveragePanel({
  title = 'Độ phủ dữ liệu',
  items,
  footer,
  className,
}: {
  readonly title?: string;
  readonly items: readonly CoverageItem[];
  readonly footer?: ReactNode;
  readonly className?: string;
}) {
  return (
    <div className={cn('rounded-xl border border-border bg-card p-4 space-y-3', className)}>
      <h3 className="text-sm font-semibold text-foreground">{title}</h3>
      <dl className="divide-y divide-border/70 text-xs">
        {items.map((item) => (
          <div key={item.key} className="flex items-center justify-between gap-3 py-2.5 first:pt-0">
            <dt className="text-muted-foreground">{item.label}</dt>
            <dd className="font-semibold text-foreground">
              {item.tone ? <StatusChip label={item.statusLabel} tone={item.tone} dot={false} /> : item.statusLabel}
            </dd>
          </div>
        ))}
      </dl>
      {footer}
    </div>
  );
}

export interface StageStepSpec {
  readonly key: string;
  readonly label: string;
  readonly state: 'completed' | 'current' | 'upcoming';
}

export function StageStepper({
  title = 'Tiến độ bán hàng',
  steps,
  onSelect,
}: {
  readonly title?: string;
  readonly steps: readonly StageStepSpec[];
  readonly onSelect?: (key: string) => void;
}) {
  return (
    <section className="rounded-xl border border-border bg-card p-4 space-y-3">
      <h3 className="text-sm font-semibold text-foreground">{title}</h3>
      <ol className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        {steps.map((step) => {
          const isCurrent = step.state === 'current';
          const isDone = step.state === 'completed';
          const cls = cn(
            'flex items-center gap-2 rounded-lg border px-3 py-2.5 text-left text-xs font-medium transition-colors',
            isCurrent
              ? 'border-[#2457D6]/40 bg-[#EEF4FF] text-[#2457D6] font-semibold'
              : isDone
                ? 'border-border bg-card text-foreground'
                : 'border-border/80 bg-card text-muted-foreground hover:bg-muted/30',
          );
          return (
            <li key={step.key}>
              {onSelect ? (
                <button type="button" onClick={() => onSelect(step.key)} className={cn('w-full', cls)}>
                  {isDone && <Check className="size-3.5 shrink-0 text-[#15803D]" aria-hidden="true" />}
                  <span className="truncate">{step.label}</span>
                </button>
              ) : (
                <div className={cls}>
                  {isDone && <Check className="size-3.5 shrink-0 text-[#15803D]" aria-hidden="true" />}
                  <span className="truncate">{step.label}</span>
                </div>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

export function SyncProgressBar({
  completed,
  total,
  caption,
}: {
  readonly completed: number;
  readonly total: number;
  readonly caption: string;
}) {
  const pct = total > 0 ? Math.min(100, Math.max(0, Math.round((completed / total) * 100))) : 0;
  return (
    <div className="space-y-1.5">
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200/80" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
        <div className="h-full rounded-full bg-[#2457D6] transition-all" style={{ width: `${pct}%` }} />
      </div>
      <p className="text-[11px] text-muted-foreground">{caption}</p>
    </div>
  );
}
