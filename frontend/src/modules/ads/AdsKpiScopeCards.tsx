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

const MISSING = '—';

interface CurrencyRollup {
  readonly currency: string;
  readonly spend: number | null;
  readonly impressions: number | null;
  readonly clicks: number | null;
  readonly leads: number | null;
  readonly conversions: number | null;
  readonly bucketCount: number;
  readonly distinctEntities: number;
  readonly providers: readonly string[];
}

function normalizeRollupLevel(level?: string): string {
  const v = (level ?? 'campaign').trim().toLowerCase();
  if (v === 'adset' || v === 'ad_set' || v === 'adgroup' || v === 'ad_group') return 'ad_set';
  return v;
}

function summarizeByCurrency(buckets: readonly AdsMetricBucket[]): readonly CurrencyRollup[] {
  const levels = buckets.map((b) => normalizeRollupLevel(b.level));
  const primaryLevel = levels.includes('campaign')
    ? 'campaign'
    : levels.includes('ad_set')
      ? 'ad_set'
      : (levels[0] ?? 'campaign');
  const sameLevelBuckets = buckets.filter((b) => normalizeRollupLevel(b.level) === primaryLevel);
  const map = new Map<string, {
    spend: number; hasSpend: boolean;
    impressions: number; hasImp: boolean;
    clicks: number; hasClk: boolean;
    leads: number; hasLeads: boolean;
    conversions: number; hasConv: boolean;
    bucketCount: number;
    distinctEntities: number;
    providers: Set<string>;
  }>();

  for (const b of sameLevelBuckets) {
    const cur = (b.currency || 'UNKNOWN').toUpperCase();
    const acc = map.get(cur) ?? {
      spend: 0, hasSpend: false,
      impressions: 0, hasImp: false,
      clicks: 0, hasClk: false,
      leads: 0, hasLeads: false,
      conversions: 0, hasConv: false,
      bucketCount: 0,
      distinctEntities: 0,
      providers: new Set<string>(),
    };
    if (typeof b.spend === 'number' && Number.isFinite(b.spend)) { acc.spend += b.spend; acc.hasSpend = true; }
    if (typeof b.impressions === 'number' && Number.isFinite(b.impressions)) { acc.impressions += b.impressions; acc.hasImp = true; }
    if (typeof b.clicks === 'number' && Number.isFinite(b.clicks)) { acc.clicks += b.clicks; acc.hasClk = true; }
    if (typeof b.leads === 'number' && Number.isFinite(b.leads)) { acc.leads += b.leads; acc.hasLeads = true; }
    if (typeof b.conversions === 'number' && Number.isFinite(b.conversions)) { acc.conversions += b.conversions; acc.hasConv = true; }
    acc.bucketCount += 1;
    acc.distinctEntities += b.distinctEntities ?? 0;
    acc.providers.add(reportingProviders[b.provider] ?? b.provider);
    map.set(cur, acc);
  }

  return [...map.entries()].map(([currency, a]) => ({
    currency,
    spend: a.hasSpend ? a.spend : null,
    impressions: a.hasImp ? a.impressions : null,
    clicks: a.hasClk ? a.clicks : null,
    leads: a.hasLeads ? a.leads : null,
    conversions: a.hasConv ? a.conversions : null,
    bucketCount: a.bucketCount,
    distinctEntities: a.distinctEntities,
    providers: [...a.providers],
  }));
}

function shortTimezoneTag(tz: string): string {
  if (tz === 'Asia/Ho_Chi_Minh' || tz === 'Asia/Saigon') return 'VN (UTC+7)';
  if (tz === 'Asia/Bangkok') return 'TH (UTC+7)';
  return tz;
}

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
    const rollups = summarizeByCurrency(buckets);
    const providerCounts = new Map<string, number>();
    for (const b of buckets) providerCounts.set(b.provider, (providerCounts.get(b.provider) ?? 0) + 1);

    return (
      <div className="space-y-2" data-testid="ads-split-scope-kpis">
        {rollups.map((r) => {
          const ctr = r.impressions && r.impressions > 0 && r.clicks !== null ? `${((r.clicks / r.impressions) * 100).toFixed(2)}%` : MISSING;
          const cpc = r.spend !== null && r.clicks && r.clicks > 0 ? formatCurrencyAmount(r.spend / r.clicks, r.currency) : MISSING;
          const cpm = r.spend !== null && r.impressions && r.impressions > 0 ? formatCurrencyAmount((r.spend / r.impressions) * 1000, r.currency) : MISSING;
          const outcomeCount = r.leads !== null && r.leads > 0 ? r.leads : r.conversions !== null && r.conversions > 0 ? r.conversions : null;
          const outcomeLabel = r.leads !== null && r.leads > 0 ? 'Leads (Nền tảng)' : r.conversions !== null && r.conversions > 0 ? 'Chuyển đổi (Nền tảng)' : 'Leads / Chuyển đổi';
          const costPerOutcome = r.spend !== null && outcomeCount && outcomeCount > 0 ? formatCurrencyAmount(r.spend / outcomeCount, r.currency) : MISSING;
          return (
            <div key={r.currency} className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" data-testid={`ads-currency-rollup-${r.currency}`}>
              <div className="rounded-[10px] border border-border bg-card px-4 py-3 shadow-[0_1px_2px_rgb(15_36_67/0.03)]" data-testid="ads-kpi-spend">
                <p className="text-xs font-medium text-muted-foreground">Tổng chi tiêu ({r.currency})</p>
                <p className="mt-1.5 text-[22px] leading-tight font-bold tracking-tight tabular-nums text-foreground">
                  {r.spend !== null ? formatCurrencyAmount(r.spend, r.currency) : MISSING}
                </p>
                <p className="mt-1 truncate text-[11px] text-muted-foreground">
                  {r.providers.join(' + ')} · {formatIntegerMetric(r.distinctEntities)} thực thể
                </p>
              </div>
              <div className="rounded-[10px] border border-border bg-card px-4 py-3 shadow-[0_1px_2px_rgb(15_36_67/0.03)]">
                <p className="text-xs font-medium text-muted-foreground">Lượt hiển thị</p>
                <p className="mt-1.5 text-[22px] leading-tight font-bold tracking-tight tabular-nums text-foreground">
                  {r.impressions !== null ? formatIntegerMetric(r.impressions) : MISSING}
                </p>
                <p className="mt-1 truncate text-[11px] tabular-nums text-muted-foreground">CPM: {cpm}</p>
              </div>
              <div className="rounded-[10px] border border-border bg-card px-4 py-3 shadow-[0_1px_2px_rgb(15_36_67/0.03)]">
                <p className="text-xs font-medium text-muted-foreground">Lượt nhấp &amp; CTR</p>
                <p className="mt-1.5 text-[22px] leading-tight font-bold tracking-tight tabular-nums text-foreground">
                  {r.clicks !== null ? formatIntegerMetric(r.clicks) : MISSING}
                  <span className="ml-1.5 text-xs font-semibold text-primary">{ctr}</span>
                </p>
                <p className="mt-1 truncate text-[11px] tabular-nums text-muted-foreground">CPC: {cpc}</p>
              </div>
              <div className="rounded-[10px] border border-border bg-card px-4 py-3 shadow-[0_1px_2px_rgb(15_36_67/0.03)]">
                <p className="text-xs font-medium text-muted-foreground">{outcomeLabel}</p>
                <p className="mt-1.5 text-[22px] leading-tight font-bold tracking-tight tabular-nums text-foreground">
                  {outcomeCount !== null ? formatIntegerMetric(outcomeCount) : MISSING}
                </p>
                <p className="mt-1 truncate text-[11px] tabular-nums text-muted-foreground">
                  {outcomeCount !== null ? `Chi phí / KQ: ${costPerOutcome}` : 'Tách theo loại sự kiện'}
                </p>
              </div>
            </div>
          );
        })}

        <details className="rounded-lg border border-slate-200/80 bg-slate-50/40 px-2.5 py-1" data-testid="ads-scope-breakdown-details">
          <summary className="flex cursor-pointer list-none items-center justify-between text-xs font-medium text-slate-700 hover:text-[#2457D6]">
            <span>Chi tiết theo từng phạm vi nguồn ({buckets.length} nhóm · bấm để lọc riêng)</span>
            <span className="text-[11px] text-muted-foreground">Mở rộng / Thu gọn</span>
          </summary>
          <div className="mt-2.5 grid gap-2 md:grid-cols-2 xl:grid-cols-3">
            {buckets.map((b, i) => {
              const metrics = computeBucketDerivedMetrics(b);
              const cpl = computeBucketCpl(b);
              const bCtr = metrics.ctrPercent !== null ? `${metrics.ctrPercent.toFixed(2)}%` : MISSING;
              const bCpc = metrics.cpc !== null ? formatCurrencyAmount(metrics.cpc, b.currency) : MISSING;
              const showTz = (providerCounts.get(b.provider) ?? 0) > 1;
              const countPill = b.rows != null || b.distinctEntities != null
                ? `${b.rows ?? '—'} dòng / ${b.distinctEntities ?? '—'} thực thể`
                : null;
              return (
                <button
                  key={`${buildBucketScopeId(b)}-${i}`}
                  type="button"
                  data-testid={`ads-scope-card-${b.provider}`}
                  title={`Phạm vi kỹ thuật: ${b.provider} · ${b.currency} · ${b.timezone} · ${b.queryShape}`}
                  onClick={() => onSelectBucket(b, i)}
                  className="group rounded-xl border border-slate-200/90 bg-card p-2.5 text-left shadow-2xs transition-all hover:border-[#2457D6]/60 hover:bg-[#EEF4FF]/30 focus-visible:outline-2 focus-visible:outline-primary"
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="inline-flex min-w-0 items-center gap-1.5 font-semibold text-[#17233B]">
                      <PlatformLogo platform={b.provider} size="sm" />
                      <span className="truncate">{reportingProviders[b.provider] ?? b.provider}</span>
                      {showTz && (
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                          {shortTimezoneTag(b.timezone)}
                        </span>
                      )}
                      {b.dataOrigin === 'synthetic' && (
                        <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900">Mẫu</span>
                      )}
                    </span>
                    <span className="shrink-0 font-semibold tabular-nums text-[#17233B]">
                      {typeof b.spend === 'number' ? formatCurrencyAmount(b.spend, b.currency) : MISSING}
                    </span>
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center justify-between gap-1.5 text-[11px] tabular-nums text-muted-foreground">
                    <span className="truncate">
                      Hiển thị {typeof b.impressions === 'number' ? formatIntegerMetric(b.impressions) : MISSING}
                      {' · '}Nhấp {typeof b.clicks === 'number' ? formatIntegerMetric(b.clicks) : MISSING}
                      {' · '}CTR {bCtr} · CPC {bCpc}
                      {typeof b.leads === 'number' ? ` · Leads ${formatIntegerMetric(b.leads)}${cpl !== null ? ` (${formatCurrencyAmount(cpl, b.currency)})` : ''}` : ''}
                    </span>
                  </div>
                  {countPill && (
                    <div className="mt-1.5 flex items-center justify-between text-[10px]">
                      <span className="rounded-full bg-[#EEF4FF] px-2 py-0.5 font-medium text-[#2457D6]">{countPill}</span>
                      <span className="font-medium text-muted-foreground group-hover:text-[#2457D6]">Lọc riêng nhóm này →</span>
                    </div>
                  )}
                </button>
              );
            })}
          </div>
        </details>
      </div>
    );
  }

  const activeMetrics = computeBucketDerivedMetrics(activeBucket);
  const activeCpl = computeBucketCpl(activeBucket);
  const ctr = activeMetrics.ctrPercent !== null ? `${activeMetrics.ctrPercent.toFixed(2)}%` : MISSING;
  const cpc = activeMetrics.cpc !== null && activeBucket ? formatCurrencyAmount(activeMetrics.cpc, activeBucket.currency) : MISSING;
  const cpm = activeMetrics.cpm !== null && activeBucket ? formatCurrencyAmount(activeMetrics.cpm, activeBucket.currency) : MISSING;
  const cpl = activeCpl !== null && activeBucket ? formatCurrencyAmount(activeCpl, activeBucket.currency) : MISSING;
  const leadsVal = typeof activeBucket?.leads === 'number' ? formatIntegerMetric(activeBucket.leads) : 'Chưa có dữ liệu';

  return (
    <div className="space-y-2.5" data-testid="ads-kpi-strip" data-scope-id={activeScopeId ?? 'none'}>
      {activeBucket && (
        <div
          className="flex flex-wrap items-center gap-1.5 text-xs"
          data-testid="ads-active-scope-pills"
          title={`Nguồn kỹ thuật: ${activeBucket.timezone} · ${activeBucket.queryShape}`}
        >
          <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-card px-2.5 py-0.5 font-semibold text-[#17233B]">
            <PlatformLogo platform={activeBucket.provider} size="sm" />
            {reportingProviders[activeBucket.provider] ?? activeBucket.provider} · {activeBucket.currency}
          </span>
          <span className="rounded-full bg-slate-100 px-2.5 py-0.5 font-medium text-slate-700">
            {formatEntityLevelLabel(activeBucket.level)}
          </span>
          {activeBucket.dataOrigin === 'synthetic' && (
            <span className="rounded-full bg-amber-100 px-2.5 py-0.5 font-semibold text-amber-900">Dữ liệu mẫu</span>
          )}
          {(activeBucket.rows != null || activeBucket.distinctEntities != null) && (
            <span className="rounded-full bg-[#EEF4FF] px-2.5 py-0.5 font-medium text-[#2457D6]">
              {activeBucket.rows ?? '—'} dòng / {activeBucket.distinctEntities ?? '—'} thực thể
            </span>
          )}
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {[
          ['Chi phí', typeof activeBucket?.spend === 'number' ? formatCurrencyAmount(activeBucket.spend, activeBucket.currency) : MISSING, `CPC: ${cpc}`],
          ['Lượt hiển thị', typeof activeBucket?.impressions === 'number' ? formatIntegerMetric(activeBucket.impressions) : MISSING, `CPM: ${cpm}`],
          ['Lượt nhấp', typeof activeBucket?.clicks === 'number' ? formatIntegerMetric(activeBucket.clicks) : MISSING, `CTR: ${ctr}`],
          ['Leads (Nền tảng)', leadsVal, typeof activeBucket?.leads === 'number' ? `CPL: ${cpl}` : 'Chưa ghi nhận từ nền tảng'],
        ].map(([label, value, sub], i) => (
          <div className="rounded-xl border border-slate-200/90 bg-card p-3.5 shadow-2xs" key={label} data-testid={i === 0 ? 'ads-kpi-spend' : undefined}>
            <p className="text-xs font-medium text-muted-foreground">{label}</p>
            <p className="mt-1 text-xl font-semibold tracking-tight tabular-nums text-[#17233B]">{value}</p>
            {sub && <p className="mt-1 truncate text-[11px] tabular-nums text-muted-foreground">{sub}</p>}
          </div>
        ))}
      </div>
    </div>
  );
}
