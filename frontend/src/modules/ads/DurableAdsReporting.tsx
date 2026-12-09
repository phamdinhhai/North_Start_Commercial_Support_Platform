import { useEffect, useState } from 'react';
import { PlatformLogo } from '@/components/PlatformLogo';
import { northStart, useSession } from '@/providers/north-start';

export const reportingProviders = { 'google-ads': 'Google Ads', 'meta-ads': 'Meta Ads', 'tiktok-ads': 'TikTok Ads' } as const;
export type ReportingProvider = keyof typeof reportingProviders;
export interface ReportingFilters {
  provider?: ReportingProvider;
  periodStart?: string;
  periodEnd?: string;
}

interface ReportingRow {
  id: string;
  provider: ReportingProvider;
  nativeResourceId: string;
  periodStart: string;
  periodEnd: string;
  accountTimezone: string;
  currency: string;
  units: string;
  revision?: number;
  dimensions: { campaignName?: string; entityLevel?: string };
  latestMetrics: {
    impressions?: string | number | null;
    clicks?: string | number | null;
    costMicros?: string | number | null;
    cost_micros?: string | number | null;
    spend?: string | number | null;
  };
}

type ReportingState = { status: 'error' } | { status: 'ready'; rows: readonly ReportingRow[] };
const missing = 'Chưa có dữ liệu';

export function DurableAdsReporting({ filters }: { filters: ReportingFilters }) {
  const query = new URLSearchParams({ ...filters }).toString();
  const path = query ? `/v1/ads/reporting?${query}` : '/v1/ads/reporting';
  const { generation } = useSession();
  return <ReportingRequest key={`${generation}:${path}`} path={path} filtered={Boolean(query)} />;
}

function ReportingRequest({ path, filtered }: { path: string; filtered: boolean }) {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<ReportingState>();

  useEffect(() => {
    const controller = new AbortController();
    void northStart.request<{ items: ReportingRow[] }>(path, { signal: controller.signal }).then(data => {
      if (!Array.isArray(data.items)) throw new Error('INVALID_REPORTING_RESPONSE');
      if (!controller.signal.aborted) setState({ status: 'ready', rows: data.items });
    }).catch(() => {
      if (!controller.signal.aborted) setState({ status: 'error' });
    });
    return () => controller.abort();
  }, [attempt, path]);

  function retry() {
    setState(undefined);
    setAttempt(n => n + 1);
  }

  return <section className="rounded-xl border border-border bg-card p-4 shadow-sm sm:p-5" aria-labelledby="ads-reporting-title"
    data-testid="ads-reporting">
    <h2 id="ads-reporting-title" className="font-semibold">Báo cáo chiến dịch</h2>
    {!state && <div role="status" data-testid="ads-reporting-loading" className="mt-4 min-h-20 text-sm text-muted-foreground">Đang tải báo cáo chiến dịch…</div>}
    {state?.status === 'error' && <div className="mt-4 space-y-3">
      <p role="alert" data-testid="ads-reporting-error" className="text-sm text-destructive">Không tải được báo cáo chiến dịch.</p>
      <button type="button" onClick={retry} className="rounded-md border border-input px-3 py-2 text-sm font-medium hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">Tải lại</button>
    </div>}
    {state?.status === 'ready' && (state.rows.length === 0
      ? <p role="status" data-testid="ads-reporting-empty" className="mt-4 text-sm text-muted-foreground">
          {filtered ? 'Không có báo cáo phù hợp. Hãy điều chỉnh bộ lọc.' : 'Workspace chưa có báo cáo chiến dịch.'}
        </p>
      : <>
        <p className="mt-2 text-sm text-muted-foreground">{state.rows.length} bản ghi báo cáo · Nguồn: nền tảng quảng cáo</p>
        <div className="mt-4 overflow-x-auto rounded-md border border-border focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          role="region" aria-label="Bảng số liệu chiến dịch" tabIndex={0}>
          <table className="w-full min-w-[760px] text-sm">
            <thead className="bg-muted/50 text-muted-foreground"><tr>
              {['Nền tảng', 'Chiến dịch / Mã nguồn', 'Kỳ báo cáo / Múi giờ', 'Tiền tệ / Đơn vị', 'Lượt hiển thị', 'Lượt nhấp', 'Chi tiêu'].map(name =>
                <th key={name} scope="col" className="px-3 py-2 text-left font-medium">{name}</th>,
              )}
            </tr></thead>
            <tbody className="divide-y divide-border">
              {state.rows.map(row => <tr key={row.id}>
                <td className="whitespace-nowrap px-3 py-3">
                  <span className="inline-flex items-center gap-2">
                    <PlatformLogo platform={row.provider} size="sm" />
                    <span>{reportingProviders[row.provider] ?? row.provider}</span>
                  </span>
                </td>
                <td className="px-3 py-3">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span>{row.dimensions.campaignName ?? (row.dimensions.entityLevel ? `Chiến dịch (${row.dimensions.entityLevel})` : missing)}</span>
                    {typeof row.revision === 'number' && row.revision > 0 && (
                      <span className="rounded border border-teal-200 bg-teal-50 px-1.5 py-0.5 font-mono text-[11px] text-teal-800">
                        Rev {row.revision}
                      </span>
                    )}
                  </div>
                  <div className="break-all font-mono text-xs text-muted-foreground">{row.nativeResourceId}</div>
                </td>
                <td className="px-3 py-3">
                  <div className="whitespace-nowrap">{row.periodStart} – {row.periodEnd}</div>
                  <div className="text-xs text-muted-foreground">{row.accountTimezone}</div>
                </td>
                <td className="px-3 py-3">{row.currency} / {row.units}</td>
                <td className="px-3 py-3 font-mono">{row.latestMetrics.impressions ?? missing}</td>
                <td className="px-3 py-3 font-mono">{row.latestMetrics.clicks ?? missing}</td>
                <td className="px-3 py-3 font-mono">{row.latestMetrics.spend ?? row.latestMetrics.costMicros ?? row.latestMetrics.cost_micros ?? missing}</td>
              </tr>)}
            </tbody>
          </table>
        </div>
        <p className="mt-3 text-xs text-muted-foreground">Chưa xác định độ đầy đủ của báo cáo, nguồn ghi nhận chuyển đổi và doanh thu.</p>
      </>)}
  </section>;
}