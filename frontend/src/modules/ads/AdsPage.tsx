import { useCallback, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router';
import { RotateCcw, Search } from 'lucide-react';
import { PlatformLogo } from '@/components/PlatformLogo';
import { Button } from '@/components/ui/button';
import { computeDatePresetRange } from './ads-reporting-helpers';
import { AdsHierarchyExplorer } from './AdsHierarchyExplorer';
import { CreativeIntelligenceTab } from './CreativeIntelligenceTab';
import { MarketingIntelligenceAgentCard } from './MarketingIntelligenceAgentCard';
import {
  DurableAdsReporting,
  reportingProviders,
  type ReportingAccountOption,
  type ReportingFilters,
  type ReportingProvider,
} from './DurableAdsReporting';

const fieldClass = 'h-10 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary';

const DATE_PRESETS = [
  { days: 7 as const, label: '7 ngày', testId: 'ads-preset-7d' },
  { days: 30 as const, label: '30 ngày', testId: 'ads-preset-30d' },
  { days: 90 as const, label: '90 ngày', testId: 'ads-preset-90d' },
];

export function AdsPage() {
  const [params, setParams] = useSearchParams();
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

  const invalidDates = Boolean(periodStart && periodEnd && periodStart > periodEnd);
  const hasActiveControls = Boolean(provider || accountFilter || searchKeyword.trim() || periodStart || periodEnd);

  function applyScope(start: string, end: string) {
    const next = new URLSearchParams();
    const slash = accountFilter.indexOf('/');
    const selectedProvider = slash >= 0 ? accountFilter.slice(0, slash) : provider;
    if (selectedProvider) next.set('provider', selectedProvider);
    if (slash >= 0) next.set('advertiserScope', accountFilter.slice(slash + 1));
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
    setParams({}, { replace: true });
  }

  return (
    <section className="min-w-0 space-y-5" aria-labelledby="ads-title">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 id="ads-title" className="text-2xl font-semibold tracking-tight">Quảng cáo và chiến dịch</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            Theo dõi hiệu suất chiến dịch, chi tiêu theo tiền tệ gốc và nguồn dữ liệu đồng bộ từ các nền tảng quảng cáo.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2" aria-label="Nền tảng quảng cáo được hỗ trợ">
          {(Object.entries(reportingProviders) as [ReportingProvider, string][]).map(([id, label]) => (
            <span
              key={id}
              className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-2.5 py-1 text-xs font-medium text-foreground"
            >
              <PlatformLogo platform={id} size="sm" />
              <span>{label}</span>
            </span>
          ))}
        </div>
      </header>

      <form onSubmit={applyFilters} aria-label="Bộ lọc báo cáo" className="space-y-3 rounded-xl border border-border bg-card p-4">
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
                className="h-8 px-2.5 text-xs"
              >
                {preset.label}
              </Button>
            ))}
          </div>
          {hasActiveControls && (
            <Button type="button" variant="ghost" size="sm" onClick={resetAllFilters} className="h-8 px-2.5 text-xs">
              <RotateCcw className="mr-1 size-3.5" aria-hidden="true" />
              Đặt lại
            </Button>
          )}
        </div>

        <div className="grid items-end gap-3 sm:grid-cols-2 xl:grid-cols-[1.2fr_1.3fr_1.4fr_1fr_1fr_auto]">
          <label className="grid gap-1 text-sm font-medium">
            Nền tảng
            <select
              aria-label="Lọc theo nền tảng quảng cáo"
              className={fieldClass}
              value={provider}
              onChange={(e) => {
                const next = e.target.value as ReportingProvider | '';
                setProvider(next);
                setAccountFilter('');
              }}
            >
              <option value="">Tất cả nền tảng</option>
              {Object.entries(reportingProviders).map(([id, label]) => (
                <option key={id} value={id}>{label}</option>
              ))}
            </select>
          </label>

          <label className="grid gap-1 text-sm font-medium">
            Tài khoản / Nguồn
            <select
              aria-label="Lọc theo tài khoản quảng cáo"
              className={fieldClass}
              value={accountFilter}
              onChange={(e) => setAccountFilter(e.target.value)}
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

          <label className="grid gap-1 text-sm font-medium">
            Tìm chiến dịch
            <span className="relative block">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <input
                type="search"
                aria-label="Tìm kiếm chiến dịch"
                className={`${fieldClass} pl-9`}
                value={searchKeyword}
                maxLength={160}
                onChange={(e) => setSearchKeyword(e.target.value)}
                placeholder="Tên chiến dịch, mã nguồn…"
                data-testid="ads-search-input"
              />
            </span>
          </label>

          <label className="grid gap-1 text-sm font-medium">
            Từ ngày
            <input
              className={fieldClass}
              type="date"
              value={periodStart}
              onChange={(e) => { setPeriodStart(e.target.value); setActivePreset(null); }}
            />
          </label>

          <label className="grid gap-1 text-sm font-medium">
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
            className="h-10 rounded-md bg-primary px-4 text-sm font-semibold text-primary-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-50"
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

      <DurableAdsReporting
        filters={filters}
        accountFilter={advertiserScope}
        searchKeyword={appliedSearch}
        onAccountsDiscovered={handleAccountsDiscovered}
      />

      <AdsHierarchyExplorer filters={filters} accountFilter={advertiserScope} />
      <CreativeIntelligenceTab provider={appliedProvider ?? ''} />
      <MarketingIntelligenceAgentCard provider={appliedProvider ?? undefined} />
    </section>
  );
}

export default AdsPage;
