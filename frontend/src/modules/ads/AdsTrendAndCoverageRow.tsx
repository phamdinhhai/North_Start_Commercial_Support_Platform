import { Link } from 'react-router';
import { AiIntelligenceBanner, DataCoveragePanel, SparkLineChart, type CoverageItem } from '@/design-system/pdx-primitives';
import type { AdsTrendChartPlan } from './ads-scope-chart-plan';

export function AdsTrendAndCoverageRow({
  trendPlan,
  bucketCount,
  activeCurrency,
  activeScopeId,
  coverageItems,
  latestObservedAt,
  missingLabel,
}: {
  readonly trendPlan: AdsTrendChartPlan;
  readonly bucketCount: number;
  readonly activeCurrency: string;
  readonly activeScopeId: string | null;
  readonly coverageItems: readonly CoverageItem[];
  readonly latestObservedAt: string | null;
  readonly missingLabel: string;
}) {
  return (
    <div className="grid gap-4 lg:grid-cols-12">
      <section
        className="rounded-xl border border-border bg-card p-4 shadow-xs lg:col-span-7 space-y-3"
        data-testid="ads-daily-trend-section"
        data-trend-mode={trendPlan.mode}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold text-[#17233B]">Hiệu suất theo ngày</h2>
          <span className="text-xs text-muted-foreground" data-testid="ads-trend-scope-badge">
            {trendPlan.mode === 'single_scope'
              ? `1 phạm vi khóa · ${activeCurrency}`
              : trendPlan.mode === 'multi_scope_split_currency'
                ? `Tách ${trendPlan.charts.length} biểu đồ theo tiền tệ`
                : `Đa phạm vi (${bucketCount} chuỗi tách biệt · ${activeCurrency})`}
          </span>
        </div>
        {trendPlan.charts.length > 0 ? trendPlan.charts.map((panel) => (
          <div key={panel.chartKey} className="space-y-1.5" data-testid="ads-trend-chart-panel" data-currency={panel.currency}>
            {trendPlan.charts.length > 1 && (
              <p className="text-xs font-medium text-[#17233B]">{panel.title}</p>
            )}
            <SparkLineChart
              labels={[...panel.labels]}
              series={panel.series.map((s) => ({ key: s.key, label: s.label, color: s.color, values: [...s.values] }))}
              ariaLabel={`Biểu đồ hiệu suất quảng cáo theo ngày (${panel.currency})`}
              footnote={`Nguồn quảng cáo chỉ đọc · ${panel.scopeIds.length} phạm vi · đối soát nguồn: UNKNOWN`}
            />
          </div>
        )) : (
          <SparkLineChart labels={[]} series={[]} ariaLabel="Biểu đồ hiệu suất quảng cáo theo ngày" footnote="Chưa có dữ liệu theo ngày trong phạm vi này." />
        )}
      </section>

      <DataCoveragePanel
        className="shadow-xs lg:col-span-5"
        items={[
          ...coverageItems,
          {
            key: 'period',
            label: 'Cập nhật gần nhất',
            statusLabel: latestObservedAt?.slice(0, 16).replace('T', ' ') ?? missingLabel,
          },
        ]}
        footer={
          <AiIntelligenceBanner title="AI phân tích">
            Kiểm tra chênh lệch chi phí và độ phủ dữ liệu theo chiến dịch trước khi điều chỉnh ngân sách.{' '}
            <Link
              to={activeScopeId ? `/ai-center?adsScope=${encodeURIComponent(activeScopeId)}` : '/ai-center'}
              data-testid="ads-ai-workspace-link"
              className="font-medium text-[#0D9488] hover:underline"
            >
              Mở AI Workspace →
            </Link>
          </AiIntelligenceBanner>
        }
      />
    </div>
  );
}
