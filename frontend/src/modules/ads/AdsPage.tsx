import { useState, type FormEvent } from 'react';
import { PlatformLogo } from '@/components/PlatformLogo';
import { DurableAdsReporting, reportingProviders, type ReportingFilters, type ReportingProvider } from './DurableAdsReporting';

const fieldClass = 'h-10 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary';

export function AdsPage() {
  const [provider, setProvider] = useState<ReportingProvider | ''>('');
  const [periodStart, setPeriodStart] = useState('');
  const [periodEnd, setPeriodEnd] = useState('');
  const [filters, setFilters] = useState<ReportingFilters>({});
  const invalidDates = Boolean(periodStart && periodEnd && periodStart > periodEnd);

  function applyFilters(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (invalidDates) return;
    setFilters({
      ...(provider ? { provider } : {}),
      ...(periodStart ? { periodStart } : {}),
      ...(periodEnd ? { periodEnd } : {}),
    });
  }

  return <section className="min-w-0 space-y-5" aria-labelledby="ads-title">
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 id="ads-title" className="text-2xl font-semibold tracking-tight">Quảng cáo và chiến dịch</h1>
        <p className="mt-2 text-sm text-muted-foreground">Xem hiệu suất chiến dịch theo nền tảng, kỳ báo cáo và đơn vị gốc.</p>
      </div>
      <div className="flex flex-wrap items-center gap-2" aria-label="Nền tảng quảng cáo được hỗ trợ">
        {(Object.entries(reportingProviders) as [ReportingProvider, string][]).map(([id, label]) => (
          <span key={id} className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-2.5 py-1 text-xs font-medium text-foreground">
            <PlatformLogo platform={id} size="sm" />
            <span>{label}</span>
          </span>
        ))}
      </div>
    </header>
    <form onSubmit={applyFilters} aria-label="Bộ lọc báo cáo" className="rounded-xl border border-border bg-card p-4">
      <div className="grid items-end gap-3 sm:grid-cols-2 xl:grid-cols-[2fr_1fr_1fr_auto]">
        <label className="grid gap-1 text-sm font-medium">Nền tảng
          <select aria-label="Lọc theo nền tảng quảng cáo" className={fieldClass} value={provider} onChange={e => setProvider(e.target.value as ReportingProvider | '')}>
            <option value="">Tất cả nền tảng</option>
            {Object.entries(reportingProviders).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>
        <label className="grid gap-1 text-sm font-medium">Từ ngày
          <input className={fieldClass} type="date" value={periodStart} onChange={e => setPeriodStart(e.target.value)} />
        </label>
        <label className="grid gap-1 text-sm font-medium">Đến ngày
          <input className={fieldClass} type="date" value={periodEnd} onChange={e => setPeriodEnd(e.target.value)}
            aria-invalid={invalidDates} aria-describedby={invalidDates ? 'ads-date-error' : undefined} />
        </label>
        <button type="submit" disabled={invalidDates} className="h-10 rounded-md bg-primary px-4 text-sm font-semibold text-primary-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-50">Áp dụng</button>
      </div>
      {invalidDates && <p id="ads-date-error" role="alert" className="mt-2 text-sm text-destructive">Ngày kết thúc phải bằng hoặc sau ngày bắt đầu.</p>}
    </form>
    <DurableAdsReporting filters={filters} />
  </section>;
}

export default AdsPage;