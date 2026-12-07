import { useEffect, useState } from 'react';
import { northStart } from '@/providers/north-start';

interface ReportingRow {
  id: string;
  provider: string;
  nativeResourceId: string;
  periodStart: string;
  periodEnd: string;
  accountTimezone: string;
  currency: string;
  units: string;
  dimensions: { campaignName?: string };
  latestMetrics: { impressions?: string | number | null; clicks?: string | number | null; costMicros?: string | null; spend?: string | null };
  completeness: string;
}

type ReportingState =
  | { status: 'loading' | 'error' }
  | { status: 'ready'; rows: readonly ReportingRow[] };

export function useDurableAdsReporting() {
  const [state, setState] = useState<ReportingState>({ status: 'loading' });
  useEffect(() => {
    let active = true;
    void northStart.request<{ items: ReportingRow[] }>('/v1/ads/reporting').then(data => {
      if (active) setState({ status: 'ready', rows: data.items });
    }).catch(() => {
      if (active) setState({ status: 'error' });
    });
    return () => { active = false; };
  }, []);
  return state;
}

export function DurableAdsReporting({ state }: { state: ReportingState }) {
  if (state.status === 'loading') return <p role="status">Loading provider reporting…</p>;
  if (state.status !== 'ready') return <p role="alert">Provider reporting is unavailable.</p>;
  if (state.rows.length === 0) return <p role="status">No provider observations in this workspace.</p>;

  return <section className="rounded-xl border border-emerald-200 bg-card p-5 shadow-sm" aria-label="Durable reporting rows">
    <div className="flex items-center justify-between gap-3">
      <h2 className="font-semibold">Provider-backed observations</h2>
      <span className="text-xs text-muted-foreground">Authorized synthetic reporting · {state.rows.length} observations</span>
    </div>
    <div className="mt-4 overflow-x-auto">
      <table className="w-full min-w-[760px] text-sm">
        <thead className="bg-muted/50 text-muted-foreground"><tr>
          {['Provider', 'Campaign / native resource', 'Period / timezone', 'Currency / units', 'Impressions', 'Clicks', 'Spend'].map(name =>
            <th key={name} scope="col" className="px-3 py-2 text-left font-medium">{name}</th>,
          )}
        </tr></thead>
        <tbody className="divide-y divide-border">
          {state.rows.map(row => <tr key={row.id}>
            <td className="whitespace-nowrap px-3 py-3">{row.provider}</td>
            <td className="px-3 py-3">
              <div>{row.dimensions.campaignName ?? 'UNKNOWN'}</div>
              <div className="break-all font-mono text-xs text-muted-foreground">{row.nativeResourceId}</div>
            </td>
            <td className="px-3 py-3">
              <div className="whitespace-nowrap">{row.periodStart} → {row.periodEnd}</div>
              <div className="text-xs text-muted-foreground">{row.accountTimezone}</div>
            </td>
            <td className="px-3 py-3">{row.currency} / {row.units}</td>
            <td className="px-3 py-3 font-mono">{row.latestMetrics.impressions ?? 'UNKNOWN'}</td>
            <td className="px-3 py-3 font-mono">{row.latestMetrics.clicks ?? 'UNKNOWN'}</td>
            <td className="px-3 py-3 font-mono">{row.latestMetrics.spend ?? row.latestMetrics.costMicros ?? 'UNKNOWN'}</td>
          </tr>)}
        </tbody>
      </table>
    </div>
    <p className="mt-3 text-xs text-muted-foreground">Attribution and revenue remain UNKNOWN. The preview below uses separate fixture data.</p>
  </section>;
}
