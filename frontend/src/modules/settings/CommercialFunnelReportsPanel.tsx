import { useMemo, useState } from 'react';
import { Activity, Clock, Download, Filter, Flame, Layers, RefreshCw, ShieldAlert, TrendingUp } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ErrorNotice, useRemote } from '@/app/shared';
import {
  formatVnd,
  resolveProfilePipelines,
  type CrmBranch,
  type CrmCommercialFunnelReports,
  type CrmProfileResponse,
  type CrmRemainingStatusRow,
  type CrmRemainingStatusSummary,
} from '@/api/crm-types';

type DateRangePreset = '7d' | '30d' | '90d';

function computeDateWindow(preset: DateRangePreset): { from: string; to: string } {
  const now = new Date();
  const days = preset === '7d' ? 7 : preset === '30d' ? 30 : 90;
  const start = new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
  return { from: start.toISOString(), to: now.toISOString() };
}

function formatPct(value: number | null | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 'UNKNOWN';
  return `${value.toFixed(1)}%`;
}

function resolveBranchId(branch: CrmBranch): string {
  return branch.branchId ?? branch.id ?? '';
}

export function CommercialFunnelReportsPanel() {
  const [revision, setRevision] = useState(0);
  const [selectedPipelineId, setSelectedPipelineId] = useState('');
  const [selectedBranchId, setSelectedBranchId] = useState('');
  const [dateRange, setDateRange] = useState<DateRangePreset>('30d');
  const [exportBusy, setExportBusy] = useState(false);
  const [exportError, setExportError] = useState('');
  const [exportNotice, setExportNotice] = useState('');

  const profile = useRemote<CrmProfileResponse>('/v1/crm/profile', revision);
  const pipelines = useMemo(() => resolveProfilePipelines(profile.data), [profile.data]);
  const activePipeline = useMemo(
    () => pipelines.find(p => p.id === selectedPipelineId) ?? pipelines.find(p => p.isDefault) ?? pipelines[0],
    [pipelines, selectedPipelineId],
  );
  const activePipelineId = activePipeline?.id ?? '';
  const branchesEnabled = Boolean(profile.data?.branchesEnabled);

  const branches = useRemote<{ enabled?: boolean; items?: CrmBranch[] }>(
    branchesEnabled ? '/v1/crm/branches' : null,
    revision,
  );
  const branchItems = branches.data?.items ?? [];

  const queryParams = useMemo(() => {
    const { from, to } = computeDateWindow(dateRange);
    const params = new URLSearchParams({ windowStart: from, windowEnd: to });
    if (activePipelineId) params.set('pipelineId', activePipelineId);
    if (branchesEnabled && selectedBranchId) params.set('branchId', selectedBranchId);
    return params;
  }, [activePipelineId, branchesEnabled, selectedBranchId, dateRange, revision]);

  const jsonPath = `/v1/crm/reports/funnel?${queryParams.toString()}&format=json`;
  const report = useRemote<CrmCommercialFunnelReports>(jsonPath, revision);
  const data = report.data;

  async function downloadCsv() {
    if (exportBusy) return;
    setExportBusy(true);
    setExportError('');
    setExportNotice('');
    try {
      const csvPath = `/v1/crm/reports/funnel?${queryParams.toString()}&format=csv`;
      const response = await fetch(csvPath, { cache: 'no-store', credentials: 'same-origin' });
      if (!response.ok) {
        throw new Error(`Xuất CSV thất bại (HTTP ${response.status}).`);
      }
      const csvText = await response.text();
      const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `north-start-funnel-${activePipelineId || 'default'}-${dateRange}.csv`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
      setExportNotice(`Đã xuất báo cáo phễu thương mại CSV (${dateRange}).`);
    } catch (cause: any) {
      setExportError(cause?.message || 'Không thể xuất file CSV báo cáo phễu thương mại.');
    } finally {
      setExportBusy(false);
    }
  }

  const conversionRows = data?.funnelConversion ?? [];
  const statusRows = data?.funnelStatus ?? [];
  const occurrenceRows = data?.statusOccurrence ?? [];
  const rawRemaining = data?.remainingStatus;
  const remainingSummary: CrmRemainingStatusSummary | null = rawRemaining && !Array.isArray(rawRemaining)
    ? (rawRemaining as CrmRemainingStatusSummary)
    : null;
  const remainingRows: readonly CrmRemainingStatusRow[] = Array.isArray(rawRemaining)
    ? rawRemaining
    : (remainingSummary?.stages ?? []);

  const totals = useMemo(() => {
    const t = data?.totals;
    const expected = remainingSummary?.expectedValueMinorTotal
      ?? t?.expectedValueMinor
      ?? remainingRows.reduce((acc, r) => acc + (r.expectedValueMinorTotal ?? r.expectedValueMinor ?? 0), 0);
    const forecast = remainingSummary?.weightedForecastMinorTotal
      ?? t?.weightedForecastMinor
      ?? remainingRows.reduce((acc, r) => acc + (r.weightedForecastMinorTotal ?? r.weightedForecastMinor ?? 0), 0);
    const open = remainingSummary?.totalOpenDeals
      ?? t?.openDeals
      ?? remainingRows.reduce((acc, r) => acc + (r.openCount ?? r.count ?? 0), 0);
    const rotting = remainingSummary?.totalRottingDeals
      ?? t?.rottingDeals
      ?? remainingRows.reduce((acc, r) => acc + (r.rottingCount ?? 0), 0);
    return { expected, forecast, open, rotting };
  }, [data, remainingSummary, remainingRows]);

  return (
    <div className="space-y-5" data-testid="commercial-funnel-reports-panel">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card p-4">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
            <Filter className="size-3.5" /> Bộ lọc báo cáo:
          </span>
          <select
            aria-label="Chọn Pipeline báo cáo"
            value={activePipelineId}
            onChange={e => setSelectedPipelineId(e.target.value)}
            className="h-9 rounded-md border bg-background px-2.5 text-xs"
            data-testid="funnel-report-pipeline-select"
          >
            {pipelines.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>

          {branchesEnabled && (
            <select
              aria-label="Lọc theo Chi nhánh báo cáo"
              value={selectedBranchId}
              onChange={e => setSelectedBranchId(e.target.value)}
              className="h-9 rounded-md border bg-background px-2.5 text-xs"
              data-testid="funnel-report-branch-select"
            >
              <option value="">Tất cả chi nhánh / cơ sở</option>
              {branchItems.map(b => <option key={resolveBranchId(b)} value={resolveBranchId(b)}>{b.name}</option>)}
            </select>
          )}

          <div className="inline-flex rounded-md border p-0.5" role="group" aria-label="Khoảng thời gian báo cáo">
            {(['7d', '30d', '90d'] as const).map(preset => (
              <Button
                key={preset}
                type="button"
                size="sm"
                variant={dateRange === preset ? 'default' : 'ghost'}
                className="h-7 px-2.5 text-xs"
                onClick={() => setDateRange(preset)}
                data-testid={`funnel-range-${preset}`}
              >
                {preset}
              </Button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={exportBusy}
            onClick={() => void downloadCsv()}
            data-testid="funnel-export-csv-btn"
          >
            <Download className="mr-1.5 size-3.5" /> {exportBusy ? 'Đang xuất…' : 'Xuất CSV'}
          </Button>
          <Button type="button" size="sm" variant="outline" onClick={() => setRevision(v => v + 1)}>
            <RefreshCw className="size-3.5" />
          </Button>
        </div>
      </div>

      {/* Governance: ADR-008 — Weighted pipeline forecast is operational only and NEVER Verified Revenue. */}
      <div
        className="flex flex-wrap items-start gap-2.5 rounded-xl border border-indigo-200 bg-indigo-50/70 p-4 text-xs text-indigo-950"
        data-testid="funnel-adr008-truth-banner"
      >
        <ShieldAlert className="mt-0.5 size-4 shrink-0 text-indigo-700" />
        <div className="space-y-1">
          <p className="font-semibold">
            Dự báo Pipeline (Forecast) ≠ Doanh thu xác thực (Verified Revenue)
          </p>
          <p className="leading-5">
            Các chỉ số Dự báo Pipeline (Forecast) và Tổng giá trị dự kiến chỉ phản ánh ước lượng cơ hội đang mở theo trọng số giai đoạn, không phải Doanh thu xác thực (chỉ tính từ chứng từ thanh toán đã đối soát).
          </p>
        </div>
      </div>

      <ErrorNotice message={exportError || report.error} />
      {exportNotice && (
        <p role="status" className="rounded-lg border border-teal-200 bg-teal-50 p-3 text-xs text-teal-900">
          {exportNotice}
        </p>
      )}

      <div aria-live="polite" aria-atomic="true">
        {report.loading && <p className="text-sm text-muted-foreground">Đang tổng hợp 4 góc nhìn báo cáo phễu thương mại…</p>}
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Cơ hội đang mở (Remaining)</p>
            <p className="mt-1 text-2xl font-semibold">{totals.open}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="flex items-center gap-1 text-xs text-red-700"><Flame className="size-3.5" /> Quá hạn SLA (Rotting)</p>
            <p className="mt-1 text-2xl font-semibold text-red-900">{totals.rotting}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Tổng dự kiến (Open Pipeline)</p>
            <p className="mt-1 text-xl font-semibold">{formatVnd(totals.expected)}</p>
          </CardContent>
        </Card>
        <Card className="border-indigo-200 bg-indigo-50/30">
          <CardContent className="p-4">
            <p className="flex items-center gap-1 text-xs font-medium text-indigo-900">
              <TrendingUp className="size-3.5" /> Dự báo Pipeline (Forecast)
            </p>
            <p className="mt-1 text-xl font-semibold text-indigo-950">{formatVnd(totals.forecast)}</p>
            <p className="mt-1 text-[11px] text-muted-foreground">Doanh thu xác thực: {data?.verifiedRevenueStatus ?? 'UNKNOWN (xem Doanh thu)'}</p>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card data-testid="report-funnel-conversion">
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <TrendingUp className="size-4 text-primary" />
              1. Funnel Conversion · Tỷ lệ chuyển đổi theo cohort
            </CardTitle>
          </CardHeader>
          <CardContent>
            {conversionRows.length > 0 ? (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b text-muted-foreground">
                      <th className="py-2 pr-2">Giai đoạn</th>
                      <th className="py-2 px-2 text-right">Đạt tầng</th>
                      <th className="py-2 px-2 text-right">Cohort</th>
                      <th className="py-2 pl-2 text-right">Tỷ lệ chuyển đổi</th>
                    </tr>
                  </thead>
                  <tbody>
                    {conversionRows.map(row => (
                      <tr key={row.stageKey} className="border-b last:border-b-0">
                        <td className="py-2 pr-2 font-medium">
                          {row.levelCode ? <Badge variant="outline" className="mr-1.5 font-mono text-[10px]">{row.levelCode}</Badge> : null}
                          {row.stageLabel ?? row.label ?? row.stageKey}
                        </td>
                        <td className="py-2 px-2 text-right font-mono">{row.reachedCount ?? row.count ?? 0}</td>
                        <td className="py-2 px-2 text-right font-mono text-muted-foreground">{row.cohortSize ?? data?.cohortSize ?? 0}</td>
                        <td className="py-2 pl-2 text-right font-semibold">{formatPct(row.conversionPct ?? row.conversionFromStartPct ?? row.conversionRatePct)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">Chưa có dữ liệu cohort trong khoảng thời gian đã chọn.</p>
            )}
          </CardContent>
        </Card>

        <Card data-testid="report-funnel-status">
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <Layers className="size-4 text-primary" />
              2. Funnel Status · Phân bổ trạng thái cohort
            </CardTitle>
          </CardHeader>
          <CardContent>
            {statusRows.length > 0 ? (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b text-muted-foreground">
                      <th className="py-2 pr-2">Giai đoạn</th>
                      <th className="py-2 px-2 text-right">Đang xử lý</th>
                      <th className="py-2 px-2 text-right">Tạm hoãn</th>
                      <th className="py-2 px-2 text-right">Đã hủy</th>
                      <th className="py-2 pl-2 text-right">Tổng</th>
                    </tr>
                  </thead>
                  <tbody>
                    {statusRows.map(row => (
                      <tr key={row.stageKey} className="border-b last:border-b-0">
                        <td className="py-2 pr-2 font-medium">
                          {row.levelCode ? <Badge variant="outline" className="mr-1.5 font-mono text-[10px]">{row.levelCode}</Badge> : null}
                          {row.stageLabel ?? row.label ?? row.stageKey}
                        </td>
                        <td className="py-2 px-2 text-right text-teal-800">{row.activeCount ?? 0}</td>
                        <td className="py-2 px-2 text-right text-amber-800">{row.delayCount ?? 0}</td>
                        <td className="py-2 px-2 text-right text-red-800">{row.cancelCount ?? 0}</td>
                        <td className="py-2 pl-2 text-right font-semibold">{row.totalCount ?? 0}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">Chưa có phân bổ trạng thái cohort trong kỳ.</p>
            )}
          </CardContent>
        </Card>

        <Card data-testid="report-status-occurrence">
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <Activity className="size-4 text-primary" />
              3. Status Occurrence · Lưu lượng chuyển tầng phát sinh trong kỳ
            </CardTitle>
          </CardHeader>
          <CardContent>
            {occurrenceRows.length > 0 ? (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b text-muted-foreground">
                      <th className="py-2 pr-2">Giai đoạn</th>
                      <th className="py-2 px-2 text-right">Lượt chuyển tầng</th>
                      <th className="py-2 pl-2 text-right">Cơ hội duy nhất</th>
                    </tr>
                  </thead>
                  <tbody>
                    {occurrenceRows.map(row => (
                      <tr key={row.stageKey} className="border-b last:border-b-0">
                        <td className="py-2 pr-2 font-medium">
                          {row.levelCode ? <Badge variant="outline" className="mr-1.5 font-mono text-[10px]">{row.levelCode}</Badge> : null}
                          {row.stageLabel ?? row.label ?? row.stageKey}
                        </td>
                        <td className="py-2 px-2 text-right font-mono font-semibold">{row.transitionCount ?? row.enteredCount ?? row.occurrences ?? 0}</td>
                        <td className="py-2 pl-2 text-right font-mono text-muted-foreground">{row.uniqueDealCount ?? row.exitedCount ?? 0}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">Chưa có sự kiện chuyển tầng phát sinh trong kỳ.</p>
            )}
          </CardContent>
        </Card>

        <Card data-testid="report-remaining-status">
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <Clock className="size-4 text-primary" />
              4. Remaining Status · Tồn đọng, Rotting SLA & Dự báo Pipeline (Forecast)
            </CardTitle>
          </CardHeader>
          <CardContent>
            {remainingRows.length > 0 ? (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b text-muted-foreground">
                      <th className="py-2 pr-2">Giai đoạn</th>
                      <th className="py-2 px-2 text-right">Đang mở</th>
                      <th className="py-2 px-2 text-right">Quá hạn SLA</th>
                      <th className="py-2 pl-2 text-right">Dự báo (Forecast)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {remainingRows.map(row => (
                      <tr key={row.stageKey} className="border-b last:border-b-0">
                        <td className="py-2 pr-2 font-medium">
                          {row.levelCode ? <Badge variant="outline" className="mr-1.5 font-mono text-[10px]">{row.levelCode}</Badge> : null}
                          {row.stageLabel ?? row.label ?? row.stageKey}
                        </td>
                        <td className="py-2 px-2 text-right font-mono">{row.openCount ?? row.count ?? 0}</td>
                        <td className="py-2 px-2 text-right text-red-800">{row.rottingCount ?? 0}</td>
                        <td className="py-2 pl-2 text-right font-semibold text-indigo-950">{formatVnd(row.weightedForecastMinorTotal ?? row.weightedForecastMinor)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">Không có cơ hội tồn đọng đang mở.</p>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
