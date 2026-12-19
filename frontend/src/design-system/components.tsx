/**
 * Unified North Start Design System primitives (CONTROLLED-PILOT-02 §8, §9).
 * Establishes crisp visual hierarchy through typography, spacing, and semantic color
 * instead of oversized bordered cards and visual fragmentation.
 */
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { ChevronDown, ShieldAlert } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { SemanticTone } from './terminology';

const TONE_STYLES: Readonly<Record<SemanticTone, string>> = {
  neutral: 'border-[#DCE4ED] bg-[#E9EFF8] text-[#344E73]',
  info: 'border-[#C9DBFD] bg-[#E7EFFF] text-[#244FA8]',
  success: 'border-[#BCE3CE] bg-[#E4F4EC] text-[#136342]',
  warning: 'border-[#F5D69D] bg-[#FFF0D6] text-[#8A4D08]',
  danger: 'border-[#F5C2BE] bg-[#FDE9E7] text-[#A52B28]',
};

const TONE_DOTS: Readonly<Record<SemanticTone, string>> = {
  neutral: 'bg-[#61748B]',
  info: 'bg-[#285BD1]',
  success: 'bg-[#1C9363]',
  warning: 'bg-[#DD942D]',
  danger: 'bg-[#C93B36]',
};

const KPI_TOP_ACCENTS = [
  'border-t-[#3268D7]',
  'border-t-[#168C82]',
  'border-t-[#8258C7]',
  'border-t-[#DD942D]',
  'border-t-[#244FA8]',
] as const;

export function StatusChip({
  label,
  tone = 'neutral',
  className,
  dot = false,
}: {
  readonly label: string;
  readonly tone?: SemanticTone;
  readonly className?: string;
  readonly dot?: boolean;
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-[5px] border px-2 py-0.5 text-xs font-semibold whitespace-nowrap',
        TONE_STYLES[tone],
        className,
      )}
    >
      {dot && <span aria-hidden="true" className={cn('size-1.5 shrink-0 rounded-full', TONE_DOTS[tone])} />}
      <span>{label}</span>
    </span>
  );
}

export function PageHeader({
  eyebrow,
  title,
  description,
  actions,
  meta,
  className,
}: {
  readonly eyebrow?: string;
  readonly title: string;
  readonly description?: string;
  readonly actions?: ReactNode;
  readonly meta?: ReactNode;
  readonly className?: string;
}) {
  return (
    <header className={cn('flex flex-col gap-2.5 pb-1 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between', className)}>
      <div className="w-full min-w-0 space-y-0.5 sm:w-auto sm:min-w-[220px] sm:flex-1">
        {eyebrow && (
          <p className="text-[11px] font-semibold tracking-wider text-[#52657A] uppercase">{eyebrow}</p>
        )}
        <div className="flex flex-wrap items-center gap-2.5">
          <h1 className="text-[24px] leading-tight font-bold tracking-[-0.02em] text-[#18273A]">{title}</h1>
          {meta}
        </div>
        {description && <p className="max-w-3xl text-[13px] text-[#52657A]">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}

export function CompactToolbar({
  children,
  className,
  ariaLabel,
}: {
  readonly children: ReactNode;
  readonly className?: string;
  readonly ariaLabel?: string;
}) {
  return (
    <div
      role={ariaLabel ? 'region' : undefined}
      aria-label={ariaLabel}
      className={cn(
        'flex flex-wrap items-center justify-between gap-2.5 rounded-[10px] border border-border bg-card px-3.5 py-2.5 shadow-[0_1px_2px_rgb(15_36_67/0.03)]',
        className,
      )}
    >
      {children}
    </div>
  );
}

export interface MetricStripItem {
  readonly key: string;
  readonly label: string;
  readonly value: ReactNode;
  readonly hint?: string;
  readonly tone?: SemanticTone;
  readonly to?: string;
}

export function MetricStrip({
  items,
  className,
}: {
  readonly items: readonly MetricStripItem[];
  readonly className?: string;
}) {
  return (
    <div
      className={cn(
        'grid gap-3.5 sm:grid-cols-2 lg:grid-cols-4',
        items.length === 3 && 'lg:grid-cols-3',
        items.length >= 5 && 'lg:grid-cols-5',
        className,
      )}
    >
      {items.map((item, idx) => {
        const accent =
          item.tone === 'danger'
            ? 'border-t-[#C93B36]'
            : item.tone === 'warning'
              ? 'border-t-[#DD942D]'
              : item.tone === 'success'
                ? 'border-t-[#168C82]'
                : KPI_TOP_ACCENTS[idx % KPI_TOP_ACCENTS.length];
        const inner = (
          <div
            className={cn(
              'flex h-full flex-col justify-between rounded-[10px] border border-border border-t-[3px] bg-card px-4 py-3.5 shadow-[0_1px_2px_rgb(15_36_67/0.04)] transition-colors hover:border-[#C2D0E0]',
              accent,
            )}
          >
            <p className="text-[13px] font-medium text-[#4C617A]">{item.label}</p>
            <div className="mt-2 flex items-baseline gap-2">
              <span
                className={cn(
                  'text-[26px] leading-none font-bold tracking-[-0.02em] tabular-nums text-[#18273A]',
                  item.tone === 'danger' && 'text-[#A52B28]',
                  item.tone === 'warning' && 'text-[#8A4D08]',
                  item.tone === 'success' && 'text-[#136342]',
                )}
              >
                {item.value}
              </span>
            </div>
            {item.hint && (
              <p
                className={cn(
                  'mt-2 text-xs',
                  item.tone === 'danger'
                    ? 'text-[#A52B28]'
                    : item.tone === 'warning'
                      ? 'text-[#8A4D08]'
                      : 'text-[#287456]',
                )}
              >
                {item.hint}
              </p>
            )}
          </div>
        );
        return item.to ? (
          <Link key={item.key} to={item.to} className="block rounded-[10px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            {inner}
          </Link>
        ) : (
          <div key={item.key}>{inner}</div>
        );
      })}
    </div>
  );
}

export function DisclosureSection({
  title,
  summary,
  defaultOpen = false,
  children,
  className,
  testId,
}: {
  readonly title: string;
  readonly summary?: string;
  readonly defaultOpen?: boolean;
  readonly children: ReactNode;
  readonly className?: string;
  readonly testId?: string;
}) {
  return (
    <details
      open={defaultOpen}
      data-testid={testId}
      className={cn('group rounded-xl border border-border/80 bg-card/80', className)}
    >
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-sm font-medium text-foreground select-none hover:bg-muted/30">
        <span className="min-w-0">
          <span>{title}</span>
          {summary && <span className="ml-2 text-xs font-normal text-muted-foreground">{summary}</span>}
        </span>
        <ChevronDown
          aria-hidden="true"
          className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180"
        />
      </summary>
      <div className="border-t border-border/70 px-4 py-3.5">{children}</div>
    </details>
  );
}

export function PermissionRecoveryNotice({
  title,
  description,
  recoveryTo = '/',
  recoveryLabel = 'Quay về Tổng quan',
}: {
  readonly title: string;
  readonly description: string;
  readonly recoveryTo?: string;
  readonly recoveryLabel?: string;
}) {
  return (
    <section
      role="status"
      className="mx-auto max-w-xl rounded-xl border border-border bg-card p-6 text-center shadow-panel"
    >
      <div className="mx-auto mb-3 grid size-10 place-items-center rounded-full bg-amber-50 text-amber-700">
        <ShieldAlert className="size-5" aria-hidden="true" />
      </div>
      <h2 className="text-base font-semibold text-foreground">{title}</h2>
      <p className="mt-1.5 text-sm text-muted-foreground">{description}</p>
      <div className="mt-4">
        <Link
          to={recoveryTo}
          className="inline-flex h-9 items-center justify-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
        >
          {recoveryLabel}
        </Link>
      </div>
    </section>
  );
}
