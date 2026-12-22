import { useCallback, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router';
import { BarChart3, Film, GitBranch, RotateCcw, Search, Sparkles } from 'lucide-react';
import { PlatformLogo } from '@/components/PlatformLogo';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ConnectedDataQualityStrip } from '@/design-system/ConnectedDataQualityStrip';
import { computeDatePresetRange } from './ads-reporting-helpers';
import { AdsOptimizationQueuePanel } from './AdsOptimizationQueuePanel';
import { CreativeIntelligenceTab } from './CreativeIntelligenceTab';
import { MarketingAttributionContinuityPanel } from './MarketingAttributionContinuityPanel';
import { MarketingIntelligenceAgentCard } from './MarketingIntelligenceAgentCard';
import {
  MarketingInitiativesExperimentsPanel,
  type ExperimentPrefillRequest,
} from './MarketingInitiativesExperimentsPanel';
import {
  DurableAdsReporting,
  reportingProviders,
  type ReportingAccountOption,
  type ReportingFilters,
  type ReportingProvider,
} from './DurableAdsReporting';

type AdsWorkspaceTab = 'performance' | 'attribution' | 'creatives' | 'optimization';

const fieldClass = 'h-8 w-full rounded-md border border-input bg-background px-2.5 text-xs text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary';

const DATE_PRESETS = [
  { days: 7 as const, label: '7 ngày', testId: 'ads-preset-7d' },
  { days: 30 as const, label: '30 ngày', testId: 'ads-preset-30d' },
  { days: 90 as const, label: '90 ngày', testId: 'ads-preset-90d' },
];

const WORKSPACE_TABS: readonly { readonly id: AdsWorkspaceTab; readonly label: string; readonly icon: typeof BarChart3; readonly testId: string }[] = [
  { id: 'performance', label: 'Hiệu suất Quảng cáo', icon: BarChart3, testId: 'ads-tab-performance' },
  { id: 'attribution', label: 'Hành trình Doanh thu', icon: GitBranch, testId: 'ads-tab-attribution' },
  { id: 'creatives', label: 'Nội dung quảng cáo', icon: Film, testId: 'ads-tab-creatives' },
  { id: 'optimization', label: 'Tối ưu & Thí nghiệm', icon: Sparkles, testId: 'ads-tab-optimization' },
];

function resolveTab(raw: string | null): AdsWorkspaceTab {
  if (raw === 'attribution' || raw === 'creatives' || raw === 'optimization') return raw;
  return 'performance';
}

export function AdsPage() {
  const [params, setParams] = useSearchParams();
  const activeTab = resolveTab(params.get('tab'));
  const appliedProvider = params.get('provider') as ReportingProvider | null;
  const advertiserScope = params.get('advertiserScope') ?? '';
  const appliedSearch = params.get('campaignSearch') ?? '';
  const filters: ReportingFilters = {
    ...(appliedProvider ? { provider: appliedProvider } : {}),
    ...(params.has('periodStart') ? { periodStart: params.get('periodStart')! } : {}),
    ...(params.has('periodEnd') ? { periodEnd: params.get('periodEnd')! } : {}),
  };
  const [provider, setProvider] = useState<ReportingProvider | ''>(appliedProvider ?? '');
  const [accountFilter, setAccountFilter] = useState(appliedProvider && advertiserScope ? `${appliedProvider}/${advertiserScope}` : '');
  const [searchKeyword, setSearchKeyword] = useState(appliedSearch);
  const [periodStart, setPeriodStart] = useState(filters.periodStart ?? '');
  const [periodEnd, setPeriodEnd] = useState(filters.periodEnd ?? '');
  const [activePreset, setActivePreset] = useState<7 | 30 | 90 | null>(null);
  const [accounts, setAccounts] = useState<readonly ReportingAccountOption[]>([]);
  const [prefillExperiment, setPrefillExperiment] = useState<ExperimentPrefillRequest | null>(null);

  const invalidDates = Boolean(periodStart && periodEnd && periodStart > periodEnd);
  const hasActiveControls = Boolean(provider || accountFilter || searchKeyword.trim() || periodStart || periodEnd);

  function applyScope(
    start: string,
    end: string,
    overrides?: { readonly provider?: ReportingProvider | ''; readonly accountFilter?: string; readonly tab?: AdsWorkspaceTab },
  ) {
    const next = new URLSearchParams();
    const effTab = overrides?.tab ?? activeTab;
    if (effTab !== 'performance') next.set('tab', effTab);
    const effAccount = overrides?.accountFilter !== undefined ? overrides.accountFilter : accountFilter;
    const effProvider = overrides?.provider !== undefined ? overrides.provider : provider;
    const slash = effAccount.indexOf('/');
    const selectedProvider = slash >= 0 ? effAccount.slice(0, slash) : effProvider;
    if (selectedProvider) next.set('provider', selectedProvider);
    if (slash >= 0) next.set('advertiserScope', effAccount.slice(slash + 1));
    if (searchKeyword.trim()) next.set('campaignSearch', searchKeyword.trim());
    if (start) next.set('periodStart', start);
    if (end) next.set('periodEnd', end);
    setParams(next, { replace: true });
  }

  const handleAccountsDiscovered = useCallback((nextAccounts: readonly ReportingAccountOption[]) => {
    setAccounts(nextAccounts);
  }, []);

  function applyFilters(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (invalidDates) return;
    applyScope(periodStart, periodEnd);
  }

  function applyDatePreset(days: 7 | 30 | 90) {
    const range = computeDatePresetRange(days);
    setPeriodStart(range.periodStart);
    setPeriodEnd(range.periodEnd);
    setActivePreset(days);
    applyScope(range.periodStart, range.periodEnd);
  }

  function resetAllFilters() {
    setProvider('');
    setAccountFilter('');
    setSearchKeyword('');
    setPeriodStart('');
    setPeriodEnd('');
    setActivePreset(null);
    const next = new URLSearchParams();
    if (activeTab !== 'performance') next.set('tab', activeTab);
    setParams(next, { replace: true });
  }

  function selectTab(nextTab: AdsWorkspaceTab) {
    applyScope(periodStart, periodEnd, { tab: nextTab });
  }

  return (
    <section className="min-w-0 space-y-3" aria-labelledby="ads-title">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 id="ads-title" className="text-lg font-semibold tracking-tight text-[#17233B]">Quảng cáo &amp; Chiến dịch</h1>
          <p className="text-xs text-muted-foreground">Theo dõi hiệu suất đa nền tảng, phân tích Creative và hàng đợi tối ưu theo dữ liệu đồng bộ.</p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Lọc theo nền tảng quảng cáo">
          <button
            type="button"
            aria-pressed={!appliedProvider}
            data-testid="ads-provider-pill-all"
            onClick={() => {
              setProvider('');
              setAccountFilter('');
              applyScope(periodStart, periodEnd, { provider: '', accountFilter: '' });
            }}
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
              !appliedProvider
                ? 'border-[#2457D6] bg-[#EEF4FF] text-[#2457D6] shadow-2xs'
                : 'border-border bg-card text-foreground hover:border-[#2457D6]/40 hover:bg-slate-50'
            }`}
          >
            <span>Tất cả</span>
          </button>
          {(Object.entries(reportingProviders) as [ReportingProvider, string][]).map(([id, label]) => {
            const active = appliedProvider === id;
            return (
              <button
                key={id}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  const nextProv: ReportingProvider | '' = active ? '' : id;
                  setProvider(nextProv);
                  setAccountFilter('');
                  applyScope(periodStart, periodEnd, { provider: nextProv, accountFilter: '' });
                }}
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
                  active
                    ? 'border-[#2457D6] bg-[#EEF4FF] text-[#2457D6] shadow-2xs'
                    : 'border-border bg-card text-foreground hover:border-[#2457D6]/40 hover:bg-slate-50'
                }`}
              >
                <PlatformLogo platform={id} size="sm" />
                <span>{label}</span>
              </button>
            );
          })}
        </div>
      </header>

      <Tabs value={activeTab} onValueChange={(v) => selectTab(resolveTab(String(v)))} className="space-y-3">
        <TabsList
          className="flex-wrap justify-start gap-1 max-w-full group-data-[orientation=horizontal]/tabs:h-auto min-h-9 [&_[data-slot=tabs-trigger]]:h-auto [&_[data-slot=tabs-trigger]]:min-h-8 [&_[data-slot=tabs-trigger]]:flex-none"
          aria-label="Phân khu Quảng cáo"
        >
          {WORKSPACE_TABS.map((tab) => {
            const Icon = tab.icon;
            return (
              <TabsTrigger key={tab.id} value={tab.id} data-testid={tab.testId}>
                <Icon className="mr-1.5 size-4" aria-hidden="true" />
                {tab.label}
              </TabsTrigger>
            );
          })}
        </TabsList>

        <form onSubmit={applyFilters} aria-label="Bộ lọc báo cáo" className="space-y-1.5 rounded-xl border border-border bg-card px-3 py-2 shadow-2xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Chọn nhanh khoảng thời gian">
              <span className="mr-1 text-xs font-medium text-muted-foreground">Khoảng nhanh:</span>
              {DATE_PRESETS.map((preset) => (
                <Button
                  key={preset.days}
                  type="button"
                  size="sm"
                  variant={activePreset === preset.days ? 'default' : 'outline'}
                  onClick={() => applyDatePreset(preset.days)}
                  data-testid={preset.testId}
                  className="h-6 px-2 text-xs"
                >
                  {preset.label}
                </Button>
              ))}
            </div>
            {hasActiveControls && (
              <Button type="button" variant="ghost" size="sm" onClick={resetAllFilters} className="h-6 px-2 text-xs">
                <RotateCcw className="mr-1 size-3" aria-hidden="true" />
                Đặt lại
              </Button>
            )}
          </div>

          <div className="grid items-end gap-2 sm:grid-cols-2 xl:grid-cols-[1.2fr_1.4fr_0.9fr_0.9fr_auto]">
            <label className="grid gap-0.5 text-xs font-medium">
              Tài khoản / Nguồn
              <select
                aria-label="Lọc theo tài khoản quảng cáo"
                className={fieldClass}
                value={accountFilter}
                onChange={(e) => {
                  const nextAcc = e.target.value;
                  setAccountFilter(nextAcc);
                  applyScope(periodStart, periodEnd, { accountFilter: nextAcc });
                }}
              >
                <option value="">Tất cả tài khoản ({accounts.length})</option>
                {accountFilter && !accounts.some(acc => `${acc.provider}/${acc.id}` === accountFilter) && (
                  <option value={accountFilter}>Tài khoản đang lọc</option>
                )}
                {accounts.map((acc) => (
                  <option key={acc.provider + acc.id} value={acc.provider + '/' + acc.id}>{acc.label}</option>
                ))}
              </select>
            </label>

            <label className="grid gap-0.5 text-xs font-medium">
              Tìm chiến dịch / Quảng cáo
              <span className="relative block">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                <input
                  type="search"
                  aria-label="Tìm kiếm chiến dịch"
                  className={`${fieldClass} pl-8`}
                  value={searchKeyword}
                  maxLength={160}
                  onChange={(e) => setSearchKeyword(e.target.value)}
                  placeholder="Tên chiến dịch, mã quảng cáo…"
                  data-testid="ads-search-input"
                />
              </span>
            </label>

            <label className="grid gap-0.5 text-xs font-medium">
              Từ ngày
              <input
                className={fieldClass}
                type="date"
                value={periodStart}
                onChange={(e) => { setPeriodStart(e.target.value); setActivePreset(null); }}
              />
            </label>

            <label className="grid gap-0.5 text-xs font-medium">
              Đến ngày
              <input
                className={fieldClass}
                type="date"
                value={periodEnd}
                onChange={(e) => { setPeriodEnd(e.target.value); setActivePreset(null); }}
                aria-invalid={invalidDates}
                aria-describedby={invalidDates ? 'ads-date-error' : undefined}
              />
            </label>

            <button
              type="submit"
              disabled={invalidDates}
              className="h-8 rounded-md bg-primary px-3 text-xs font-semibold text-primary-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-50"
            >
              Áp dụng
            </button>
          </div>

          {invalidDates && (
            <p id="ads-date-error" role="alert" className="text-sm text-destructive">
              Ngày kết thúc phải bằng hoặc sau ngày bắt đầu.
            </p>
          )}
        </form>

        <TabsContent value="performance" className="mt-0 space-y-3">
          <ConnectedDataQualityStrip scope="ads" />
          <DurableAdsReporting
            filters={filters}
            accountFilter={advertiserScope}
            searchKeyword={appliedSearch}
            onAccountsDiscovered={handleAccountsDiscovered}
            onResetFilters={resetAllFilters}
          />
        </TabsContent>

        <TabsContent value="attribution" className="mt-0">
          <MarketingAttributionContinuityPanel defaultWindow="all" />
        </TabsContent>

        <TabsContent value="creatives" className="mt-0">
          <CreativeIntelligenceTab provider={appliedProvider ?? ''} accountFilter={advertiserScope} />
        </TabsContent>

        <TabsContent value="optimization" className="mt-0 space-y-3">
          <ConnectedDataQualityStrip scope="ads" />
          <AdsOptimizationQueuePanel
            filters={filters}
            accountFilter={advertiserScope}
            onSelectTargetForExperiment={(prov, targetRef, hypothesis) => {
              setPrefillExperiment({ provider: prov, targetRef, hypothesis, nonce: Date.now() });
            }}
          />
          <MarketingIntelligenceAgentCard provider={appliedProvider ?? undefined} />
          <MarketingInitiativesExperimentsPanel prefillExperiment={prefillExperiment} />
        </TabsContent>
      </Tabs>
    </section>
  );
}

export default AdsPage;
