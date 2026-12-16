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
  neutral: 'border-slate-200 bg-slate-100/90 text-slate-700',
  info: 'border-blue-200 bg-blue-50 text-blue-800',
  success: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  warning: 'border-amber-200 bg-amber-50 text-amber-900',
  danger: 'border-rose-200 bg-rose-50 text-rose-800',
};

const TONE_DOTS: Readonly<Record<SemanticTone, string>> = {
  neutral: 'bg-slate-400',
  info: 'bg-blue-600',
  success: 'bg-emerald-600',
  warning: 'bg-amber-500',
  danger: 'bg-rose-600',
};

export function StatusChip({
  label,
  tone = 'neutral',
  className,
  dot = true,
}: {
  readonly label: string;
  readonly tone?: SemanticTone;
  readonly className?: string;
  readonly dot?: boolean;
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium whitespace-nowrap',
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
    <header className={cn('flex flex-col gap-3 border-b border-border/80 pb-4 sm:flex-row sm:flex-wrap sm:items-start sm:justify-between', className)}>
      <div className="w-full min-w-0 space-y-1 sm:w-auto sm:min-w-[240px] sm:flex-1">
        {eyebrow && (
          <p className="text-[11px] font-semibold tracking-wide text-primary/90 uppercase">{eyebrow}</p>
        )}
        <div className="flex flex-wrap items-center gap-2.5">
          <h1 className="text-2xl font-bold tracking-tight text-foreground">{title}</h1>
          {meta}
        </div>
        {description && <p className="max-w-3xl text-sm text-muted-foreground">{description}</p>}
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
        'flex flex-wrap items-center justify-between gap-2.5 rounded-lg border border-border/80 bg-card/90 px-3.5 py-2.5',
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
        'grid gap-px overflow-hidden rounded-xl border border-border/80 bg-border/70 sm:grid-cols-2 lg:grid-cols-4',
        items.length === 3 && 'lg:grid-cols-3',
        items.length >= 5 && 'lg:grid-cols-5',
        className,
      )}
    >
      {items.map((item) => {
        const inner = (
          <div className="flex h-full flex-col justify-between bg-card px-4 py-3 transition-colors hover:bg-muted/25">
            <p className="text-xs font-medium text-muted-foreground">{item.label}</p>
            <div className="mt-1.5 flex items-baseline gap-2">
              <span
                className={cn(
                  'text-xl font-bold tracking-tight tabular-nums text-foreground',
                  item.tone === 'danger' && 'text-rose-700',
                  item.tone === 'warning' && 'text-amber-700',
                  item.tone === 'success' && 'text-emerald-700',
                )}
              >
                {item.value}
              </span>
            </div>
            {item.hint && <p className="mt-1 text-xs text-muted-foreground">{item.hint}</p>}
          </div>
        );
        return item.to ? (
          <Link key={item.key} to={item.to} className="block focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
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
