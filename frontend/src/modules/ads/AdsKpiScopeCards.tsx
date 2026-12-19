import { PlatformLogo } from '@/components/PlatformLogo';
import {
  formatCurrencyAmount,
  formatEntityLevelLabel,
  formatIntegerMetric,
  reportingProviders,
} from './ads-reporting-helpers';
import {
  buildBucketScopeId,
  computeBucketCpl,
  computeBucketDerivedMetrics,
  type AdsMetricBucket,
} from './ads-scope-chart-plan';

const MISSING = 'UNKNOWN';

export function AdsKpiScopeCards({
  buckets,
  activeBucket,
  matchKpiScope,
  activeScopeId,
  onSelectBucket,
}: {
  readonly buckets: readonly AdsMetricBucket[];
  readonly activeBucket: AdsMetricBucket | undefined;
  readonly matchKpiScope: boolean;
  readonly activeScopeId: string | null;
  readonly onSelectBucket: (bucket: AdsMetricBucket, index: number) => void;
}) {
  if (buckets.length > 1 && !matchKpiScope) {
    return (
      <div className="grid gap-2.5 md:grid-cols-2 xl:grid-cols-3" data-testid="ads-split-scope-kpis">
        {buckets.map((b, i) => {
          const metrics = computeBucketDerivedMetrics(b);
          const cpl = computeBucketCpl(b);
          const bCtr = metrics.ctrPercent !== null ? `${metrics.ctrPercent.toFixed(2)}%` : MISSING;
          const bCpc = metrics.cpc !== null ? formatCurrencyAmount(metrics.cpc, b.currency) : MISSING;
          const originBadge = b.dataOrigin === 'synthetic' ? 'SYNTHETIC' : b.dataOrigin === 'live' ? 'LIVE' : null;
          const countPill = b.rows != null || b.distinctEntities != null
            ? `${b.rows ?? '—'} dòng / ${b.distinctEntities ?? '—'} thực thể`
            : null;
          return (
            <button
              key={`${buildBucketScopeId(b)}-${i}`}
              type="button"
              data-testid={`ads-scope-card-${b.provider}`}
              onClick={() => onSelectBucket(b, i)}
              className="rounded-xl border border-border bg-card p-3 text-left shadow-xs transition-colors hover:border-[#2457D6]/60 hover:bg-[#EEF4FF]/30 focus-visible:outline-2 focus-visible:outline-primary"
            >
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="inline-flex min-w-0 items-center gap-1.5 font-semibold text-[#17233B]">
                  <PlatformLogo platform={b.provider} size="sm" />
                  <span className="truncate">{reportingProviders[b.provider] ?? b.provider} · {b.currency}</span>
                </span>
                <span className="shrink-0 font-semibold tabular-nums text-[#17233B]">
                  {typeof b.spend === 'number' ? formatCurrencyAmount(b.spend, b.currency) : MISSING}
                </span>
              </div>
              <div className="mt-1.5 flex flex-wrap items-center gap-1 text-[10px]">
                <span className="rounded bg-slate-100 px-1.5 py-0.5 font-medium text-slate-700">
                  {formatEntityLevelLabel(b.level)}
                </span>
                {originBadge && (
                  <span
                    className={`rounded px-1.5 py-0.5 font-semibold ${
                      originBadge === 'LIVE'
                        ? 'bg-emerald-100 text-emerald-800'
                        : 'bg-amber-100 text-amber-900'
                    }`}
                  >
                    {originBadge}
                  </span>
                )}
                <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-muted-foreground">{b.timezone}</span>
                <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-muted-foreground">{b.queryShape}</span>
                {countPill && (
                  <span className="rounded bg-[#EEF4FF] px-1.5 py-0.5 font-medium text-[#2457D6]">{countPill}</span>
                )}
              </div>
              <p className="mt-1.5 truncate text-[11px] tabular-nums text-muted-foreground">
                HT {typeof b.impressions === 'number' ? formatIntegerMetric(b.impressions) : MISSING}
                {' · '}Click {typeof b.clicks === 'number' ? formatIntegerMetric(b.clicks) : MISSING}
                {' · '}CTR {bCtr} · CPC {bCpc}
                {typeof b.leads === 'number' ? ` · Leads ${formatIntegerMetric(b.leads)}${cpl !== null ? ` (CPL ${formatCurrencyAmount(cpl, b.currency)})` : ''}` : ''}
              </p>
            </button>
          );
        })}
      </div>
    );
  }

  const activeMetrics = computeBucketDerivedMetrics(activeBucket);
  const activeCpl = computeBucketCpl(activeBucket);
  const ctr = activeMetrics.ctrPercent !== null ? `${activeMetrics.ctrPercent.toFixed(2)}%` : MISSING;
  const cpc = activeMetrics.cpc !== null && activeBucket ? formatCurrencyAmount(activeMetrics.cpc, activeBucket.currency) : MISSING;
  const cpm = activeMetrics.cpm !== null && activeBucket ? formatCurrencyAmount(activeMetrics.cpm, activeBucket.currency) : MISSING;
  const cpl = activeCpl !== null && activeBucket ? formatCurrencyAmount(activeCpl, activeBucket.currency) : MISSING;
  const leadsVal = typeof activeBucket?.leads === 'number' ? formatIntegerMetric(activeBucket.leads) : MISSING;

  return (
    <div className="space-y-2" data-testid="ads-kpi-strip" data-scope-id={activeScopeId ?? 'none'}>
      {activeBucket && (
        <div className="flex flex-wrap items-center gap-1.5 text-[11px]" data-testid="ads-active-scope-pills">
          <span className="inline-flex items-center gap-1 rounded-full border border-border bg-card px-2 py-0.5 font-semibold text-[#17233B]">
            <PlatformLogo platform={activeBucket.provider} size="sm" />
            {reportingProviders[activeBucket.provider] ?? activeBucket.provider} · {activeBucket.currency}
          </span>
          <span className="rounded-full bg-slate-100 px-2 py-0.5 font-medium text-slate-700">{formatEntityLevelLabel(activeBucket.level)}</span>
          {activeBucket.dataOrigin && (
            <span className={`rounded-full px-2 py-0.5 font-semibold ${activeBucket.dataOrigin === 'live' ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-900'}`}>
              {activeBucket.dataOrigin === 'live' ? 'LIVE' : 'SYNTHETIC'}
            </span>
          )}
          <span className="rounded-full bg-muted px-2 py-0.5 font-mono text-muted-foreground">{activeBucket.timezone}</span>
          <span className="rounded-full bg-muted px-2 py-0.5 font-mono text-muted-foreground">{activeBucket.queryShape}</span>
          {(activeBucket.rows != null || activeBucket.distinctEntities != null) && (
            <span className="rounded-full bg-[#EEF4FF] px-2 py-0.5 font-medium text-[#2457D6]">
              {activeBucket.rows ?? '—'} dòng / {activeBucket.distinctEntities ?? '—'} thực thể
            </span>
          )}
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        {[
          ['Chi phí', typeof activeBucket?.spend === 'number' ? formatCurrencyAmount(activeBucket.spend, activeBucket.currency) : MISSING, `CPC ${cpc}`],
          ['Lượt hiển thị', typeof activeBucket?.impressions === 'number' ? formatIntegerMetric(activeBucket.impressions) : MISSING, `CPM ${cpm}`],
          ['Lượt nhấp', typeof activeBucket?.clicks === 'number' ? formatIntegerMetric(activeBucket.clicks) : MISSING, `CTR ${ctr}`],
          ['Leads (Nền tảng)', leadsVal, `CPL ${cpl}`],
          ['Phạm vi đang khóa', activeBucket ? formatEntityLevelLabel(activeBucket.level) : MISSING, activeScopeId ? buildBucketScopeId(activeBucket!).split('|').slice(0, 2).join(' · ') : 'Chưa khóa'],
        ].map(([label, value, sub], i) => (
          <div className="rounded-xl border border-border bg-card p-3 shadow-xs" key={label} data-testid={i === 0 ? 'ads-kpi-spend' : undefined}>
            <p className="text-xs text-muted-foreground">{label}</p>
            <p className="mt-0.5 text-lg font-semibold tabular-nums text-[#17233B]">{value}</p>
            {sub && <p className="truncate font-mono text-[10px] text-muted-foreground">{sub}</p>}
          </div>
        ))}
      </div>
    </div>
  );
}
