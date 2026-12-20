import { useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { Activity, ChevronDown, Clock, Download, Filter, Info, Layers, RefreshCw, TrendingUp } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ErrorNotice, useRemote } from '@/app/shared';
import { CompactToolbar, MetricStrip, StatusChip, type MetricStripItem } from '@/design-system/components';
import { formatPipelineName, formatReportPerspective, formatStageLabel, formatUnavailableState } from '@/design-system/terminology';
import {
  formatVnd,
  resolveProfilePipelines,
  type CrmBranch,
  type CrmCommercialFunnelReports,
  type CrmFunnelStageRef,
  type CrmProfileResponse,
  type CrmRemainingStatusRow,
  type CrmRemainingStatusSummary,
} from '@/api/crm-types';

type DateRangePreset = '7d' | '30d' | '90d';

const RANGE_LABELS: ReadonlyArray<readonly [DateRangePreset, string]> = [
  ['7d', '7 ngày'],
  ['30d', '30 ngày'],
  ['90d', '90 ngày'],
];

// Canonical perspectives: Funnel Conversion, Funnel Status, Status Occurrence, Remaining Status
// — presented with clean Vietnamese titles via formatReportPerspective().
const PERSPECTIVES = {
  conversion: formatReportPerspective('funnel_conversion'),
  status: formatReportPerspective('funnel_status'),
  occurrence: formatReportPerspective('status_occurrence'),
  remaining: formatReportPerspective('remaining_status'),
} as const;

function computeDateWindow(preset: DateRangePreset): { from: string; to: string } {
  const now = new Date();
  const days = preset === '7d' ? 7 : preset === '30d' ? 30 : 90;
  return { from: new Date(now.getTime() - days * 24 * 60 * 60 * 1000).toISOString(), to: now.toISOString() };
}

function formatPct(value: number | null | undefined, denominator?: number | null): string {
  if (typeof denominator === 'number' && denominator <= 0) return '— (chưa có mẫu số)';
  return typeof value === 'number' && Number.isFinite(value)
    ? `${value.toFixed(1)}%`
    : formatUnavailableState('incomplete_data');
}

function formatMoneySafe(minor: number | null | undefined): string {
  return typeof minor === 'number' && Number.isFinite(minor)
    ? formatVnd(minor)
    : formatUnavailableState('incomplete_data');
}

function clampPct(value: number): number {
  return !Number.isFinite(value) || value <= 0 ? 0 : Math.min(100, value);
}

const resolveBranchId = (branch: CrmBranch): string => branch.branchId ?? branch.id ?? '';

function ProportionBar({ pct, barClassName = 'bg-primary', ariaLabel }: {
  readonly pct: number; readonly barClassName?: string; readonly ariaLabel: string;
}) {
  const width = clampPct(pct);
  return (
    <div
      role="progressbar"
      aria-label={ariaLabel}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(width)}
      className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-muted"
    >
      <div className={`h-full rounded-full transition-all ${barClassName}`} style={{ width: `${width}%` }} />
    </div>
  );
}

function StackedStatusBar({ active, delay, cancel, total, stageName }: {
  readonly active: number; readonly delay: number; readonly cancel: number; readonly total: number; readonly stageName: string;
}) {
  const safeTotal = total > 0 ? total : active + delay + cancel;
  if (safeTotal <= 0) return null;
  const activePct = clampPct((active / safeTotal) * 100);
  const delayPct = clampPct((delay / safeTotal) * 100);
  const cancelPct = clampPct((cancel / safeTotal) * 100);
  return (
    <div
      aria-label={`Phân bổ giai đoạn ${stageName}: ${active} đang xử lý, ${delay} tạm hoãn, ${cancel} đã hủy`}
      className="mt-1 flex h-1.5 w-full overflow-hidden rounded-full bg-muted"
    >
      {activePct > 0 && <div className="h-full bg-emerald-500" style={{ width: `${activePct}%` }} />}
      {delayPct > 0 && <div className="h-full bg-amber-500" style={{ width: `${delayPct}%` }} />}
      {cancelPct > 0 && <div className="h-full bg-rose-500" style={{ width: `${cancelPct}%` }} />}
    </div>
  );
}

function StageCell({ row, visual }: { readonly row: CrmFunnelStageRef; readonly visual: ReactNode }) {
  const stageName = formatStageLabel(row.stageLabel ?? row.label ?? row.stageKey);
  return (
    <td className="py-2.5 pr-3">
      <div className="font-medium text-foreground">
        {row.levelCode ? <Badge variant="outline" className="mr-1.5 font-mono text-[10px]">{row.levelCode}</Badge> : null}
        {stageName}
      </div>
      {visual}
    </td>
  );
}

function PerspectiveCard({ testId, icon: Icon, title, subtitle, hasRows, emptyText, children }: {
  readonly testId: string;
  readonly icon: typeof TrendingUp;
  readonly title: string;
  readonly subtitle: string;
  readonly hasRows: boolean;
  readonly emptyText: string;
  readonly children: ReactNode;
}) {
  return (
    <Card className="border-border/80 shadow-panel" data-testid={testId}>
      <CardHeader className="pb-2.5">
        <CardTitle className="flex items-center gap-2 text-base font-semibold">
          <Icon className="size-4 text-primary" aria-hidden="true" />
          {title}
        </CardTitle>
        <p className="text-xs text-muted-foreground">{subtitle}</p>
      </CardHeader>
      <CardContent>
        {hasRows ? <div className="overflow-x-auto">{children}</div> : <p className="text-xs text-muted-foreground">{emptyText}</p>}
      </CardContent>
    </Card>
  );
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
    () => pipelines.find((p) => p.id === selectedPipelineId) ?? pipelines.find((p) => p.isDefault) ?? pipelines[0],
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

  const report = useRemote<CrmCommercialFunnelReports>(`/v1/crm/reports/funnel?${queryParams.toString()}&format=json`, revision);
  const data = report.data;

  async function downloadCsv() {
    if (exportBusy) return;
    setExportBusy(true);
    setExportError('');
    setExportNotice('');
    try {
      const response = await fetch(`/v1/crm/reports/funnel?${queryParams.toString()}&format=csv`, {
        cache: 'no-store',
        credentials: 'same-origin',
      });
      if (!response.ok) throw new Error(`Xuất CSV thất bại (HTTP ${response.status}).`);
      const blob = new Blob([await response.text()], { type: 'text/csv;charset=utf-8;' });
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
    return {
      expected: remainingSummary?.expectedValueMinorTotal
        ?? t?.expectedValueMinor
        ?? remainingRows.reduce((acc, r) => acc + (r.expectedValueMinorTotal ?? r.expectedValueMinor ?? 0), 0),
      forecast: remainingSummary?.weightedForecastMinorTotal
        ?? t?.weightedForecastMinor
        ?? remainingRows.reduce((acc, r) => acc + (r.weightedForecastMinorTotal ?? r.weightedForecastMinor ?? 0), 0),
      open: remainingSummary?.totalOpenDeals
        ?? t?.openDeals
        ?? remainingRows.reduce((acc, r) => acc + (r.openCount ?? r.count ?? 0), 0),
      rotting: remainingSummary?.totalRottingDeals
        ?? t?.rottingDeals
        ?? remainingRows.reduce((acc, r) => acc + (r.rottingCount ?? 0), 0),
    };
  }, [data, remainingSummary, remainingRows]);

  const maxOccurrence = useMemo(
    () => Math.max(1, ...occurrenceRows.map((r) => r.transitionCount ?? r.enteredCount ?? r.occurrences ?? 0)),
    [occurrenceRows],
  );
  const maxRemainingOpen = useMemo(
    () => Math.max(1, ...remainingRows.map((r) => r.openCount ?? r.count ?? 0)),
    [remainingRows],
  );

  const rawVerified = data?.verifiedRevenueStatus?.trim();
  const verifiedRevenueHint = !rawVerified || rawVerified.toUpperCase().includes('UNKNOWN')
    ? formatUnavailableState('revenue_unknown')
    : rawVerified;

  const summaryMetrics: MetricStripItem[] = [
    { key: 'open-deals', label: 'Cơ hội đang mở', value: totals.open, hint: 'Tổng số cơ hội chưa kết thúc trong phễu' },
    {
      key: 'rotting-deals',
      label: 'Chậm xử lý',
      value: totals.rotting,
      tone: totals.rotting > 0 ? 'danger' : 'neutral',
      hint: 'Cơ hội vượt ngưỡng thời gian lưu tại giai đoạn',
    },
    { key: 'open-pipeline-value', label: 'Tổng giá trị mở', value: formatMoneySafe(totals.expected), hint: 'Tổng giá trị kỳ vọng của cơ hội đang mở' },
    { key: 'weighted-forecast', label: 'Dự báo theo trọng số', value: formatMoneySafe(totals.forecast), tone: 'info', hint: `Doanh thu xác thực: ${verifiedRevenueHint}` },
  ];

  return (
    <div className="space-y-4" data-testid="commercial-funnel-reports-panel">
      <CompactToolbar ariaLabel="Bộ lọc báo cáo phễu thương mại">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
            <Filter className="size-3.5" aria-hidden="true" /> Bộ lọc:
          </span>
          <select
            aria-label="Chọn quy trình bán hàng báo cáo"
            value={activePipelineId}
            onChange={(e) => setSelectedPipelineId(e.target.value)}
            className="h-8 rounded-md border bg-background px-2.5 text-xs"
            data-testid="funnel-report-pipeline-select"
          >
            {pipelines.map((p) => <option key={p.id} value={p.id}>{formatPipelineName(p.name)}</option>)}
          </select>
          {branchesEnabled && (
            <select
              aria-label="Lọc theo chi nhánh báo cáo"
              value={selectedBranchId}
              onChange={(e) => setSelectedBranchId(e.target.value)}
              className="h-8 rounded-md border bg-background px-2.5 text-xs"
              data-testid="funnel-report-branch-select"
            >
              <option value="">Tất cả chi nhánh / cơ sở</option>
              {branchItems.map((b) => <option key={resolveBranchId(b)} value={resolveBranchId(b)}>{b.name}</option>)}
            </select>
          )}
          <div className="inline-flex rounded-md border bg-background p-0.5" role="group" aria-label="Khoảng thời gian báo cáo">
            {RANGE_LABELS.map(([preset, label]) => (
              <Button
                key={preset}
                type="button"
                size="sm"
                variant={dateRange === preset ? 'default' : 'ghost'}
                className="h-7 px-2.5 text-xs"
                onClick={() => setDateRange(preset)}
                data-testid={`funnel-range-${preset}`}
              >
                {label}
              </Button>
            ))}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" size="sm" variant="outline" disabled={exportBusy} onClick={() => void downloadCsv()} data-testid="funnel-export-csv-btn">
            <Download className="mr-1.5 size-3.5" /> {exportBusy ? 'Đang xuất…' : 'Xuất CSV'}
          </Button>
          <Button type="button" size="sm" variant="outline" aria-label="Làm mới báo cáo" onClick={() => setRevision((v) => v + 1)}>
            <RefreshCw className="size-3.5" />
          </Button>
        </div>
      </CompactToolbar>

      {/* Governance: ADR-008 — Weighted pipeline forecast is operational only and NEVER Verified Revenue. */}
      <details className="group rounded-lg border border-border/80 bg-muted/30 text-xs text-muted-foreground" data-testid="funnel-adr008-truth-banner">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-3.5 py-2 select-none hover:bg-muted/50">
          <span className="flex min-w-0 items-center gap-2">
            <Info className="size-3.5 shrink-0 text-primary" aria-hidden="true" />
            <span className="truncate font-medium text-foreground">Dự báo Pipeline ≠ Doanh thu xác thực</span>
            <span className="hidden truncate sm:inline">— Ước lượng theo trọng số giai đoạn, không thay thế chứng từ thanh toán đối soát.</span>
          </span>
          <span className="inline-flex shrink-0 items-center gap-1 font-medium text-primary">
            Chi tiết <ChevronDown className="size-3.5 transition-transform group-open:rotate-180" aria-hidden="true" />
          </span>
        </summary>
        <p className="border-t border-border/70 px-3.5 py-2 leading-5">
          Tổng giá trị mở và Dự báo theo trọng số chỉ phục vụ theo dõi tiến độ cơ hội kinh doanh. Doanh thu xác thực chỉ được ghi nhận khi có chứng từ thanh toán đã đối soát trong mục Doanh thu &amp; Đối soát.
        </p>
      </details>

      <ErrorNotice message={exportError || report.error} />
      {exportNotice && <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-900">{exportNotice}</p>}
      <div aria-live="polite" aria-atomic="true">
        {report.loading && <p className="text-sm text-muted-foreground">Đang tổng hợp 4 góc nhìn báo cáo phễu thương mại…</p>}
      </div>

      <MetricStrip items={summaryMetrics} />

      {!report.loading && totals.open === 0 && conversionRows.every((r) => (r.cohortSize ?? data?.cohortSize ?? 0) === 0) && occurrenceRows.every((r) => (r.transitionCount ?? r.enteredCount ?? r.occurrences ?? 0) === 0) && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed border-border bg-card px-5 py-3.5 text-xs" data-testid="funnel-empty-diagnostic">
          <div>
            <p className="text-sm font-semibold text-foreground">Chưa có cơ hội bán hàng trong kỳ {RANGE_LABELS.find(([k]) => k === dateRange)?.[1] ?? dateRange}</p>
            <p className="mt-0.5 text-muted-foreground">Số liệu chuyển đổi sẽ cập nhật khi nhóm kinh doanh tạo cơ hội trong Tiến độ bán hàng.</p>
          </div>
          <div className="flex gap-2">
            <Button size="sm" className="h-8 text-xs" render={<Link to="/pipeline" />}>Mở Tiến độ bán hàng</Button>
            <Button size="sm" variant="outline" className="h-8 text-xs" render={<Link to="/leads" />}>Danh sách Lead</Button>
          </div>
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <PerspectiveCard testId="report-funnel-conversion" icon={TrendingUp} title={PERSPECTIVES.conversion.title} subtitle={PERSPECTIVES.conversion.subtitle} hasRows={conversionRows.length > 0} emptyText="Chưa có dữ liệu nhóm kỳ tiếp nhận trong khoảng thời gian đã chọn.">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b text-muted-foreground">
                <th className="py-2 pr-2 font-medium">Giai đoạn</th>
                <th className="py-2 px-2 text-right font-medium">Đạt giai đoạn</th>
                <th className="py-2 px-2 text-right font-medium">Nhóm kỳ tiếp nhận</th>
                <th className="py-2 pl-2 text-right font-medium">Tỷ lệ chuyển đổi</th>
              </tr>
            </thead>
            <tbody>
              {conversionRows.map((row) => {
                const stageName = formatStageLabel(row.stageLabel ?? row.label ?? row.stageKey);
                const pctVal = row.conversionPct ?? row.conversionFromStartPct ?? row.conversionRatePct;
                const cohortDenom = row.cohortSize ?? data?.cohortSize ?? 0;
                return (
                  <tr key={row.stageKey} className="border-b last:border-b-0">
                    <StageCell row={row} visual={<ProportionBar pct={cohortDenom > 0 && typeof pctVal === 'number' ? pctVal : 0} ariaLabel={`Tỷ lệ chuyển đổi giai đoạn ${stageName}: ${formatPct(pctVal, cohortDenom)}`} />} />
                    <td className="py-2.5 px-2 text-right font-mono tabular-nums">{row.reachedCount ?? row.count ?? 0}</td>
                    <td className="py-2.5 px-2 text-right font-mono tabular-nums text-muted-foreground">{cohortDenom}</td>
                    <td className="py-2.5 pl-2 text-right font-semibold tabular-nums">{formatPct(pctVal, cohortDenom)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </PerspectiveCard>

        <PerspectiveCard testId="report-funnel-status" icon={Layers} title={PERSPECTIVES.status.title} subtitle={PERSPECTIVES.status.subtitle} hasRows={statusRows.length > 0} emptyText="Chưa có phân bổ theo giai đoạn trong khoảng thời gian đã chọn.">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b text-muted-foreground">
                <th className="py-2 pr-2 font-medium">Giai đoạn</th>
                <th className="py-2 px-2 text-right font-medium">Đang xử lý</th>
                <th className="py-2 px-2 text-right font-medium">Tạm hoãn</th>
                <th className="py-2 px-2 text-right font-medium">Đã hủy</th>
                <th className="py-2 pl-2 text-right font-medium">Tổng</th>
              </tr>
            </thead>
            <tbody>
              {statusRows.map((row) => {
                const stageName = formatStageLabel(row.stageLabel ?? row.label ?? row.stageKey);
                const active = row.activeCount ?? 0;
                const delay = row.delayCount ?? 0;
                const cancel = row.cancelCount ?? 0;
                const total = row.totalCount ?? 0;
                return (
                  <tr key={row.stageKey} className="border-b last:border-b-0">
                    <StageCell row={row} visual={<StackedStatusBar active={active} delay={delay} cancel={cancel} total={total} stageName={stageName} />} />
                    <td className="py-2.5 px-2 text-right tabular-nums text-emerald-700">{active}</td>
                    <td className="py-2.5 px-2 text-right tabular-nums text-amber-700">{delay}</td>
                    <td className="py-2.5 px-2 text-right tabular-nums text-rose-700">{cancel}</td>
                    <td className="py-2.5 pl-2 text-right font-semibold tabular-nums">{total}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </PerspectiveCard>

        <PerspectiveCard
          testId="report-status-occurrence"
          icon={Activity}
          title={PERSPECTIVES.occurrence.title}
          subtitle={PERSPECTIVES.occurrence.subtitle}
          hasRows={occurrenceRows.length > 0}
          emptyText="Chưa có biến động chuyển giai đoạn phát sinh trong kỳ."
        >
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b text-muted-foreground">
                <th className="py-2 pr-2 font-medium">Giai đoạn</th>
                <th className="py-2 px-2 text-right font-medium">Lượt chuyển giai đoạn</th>
                <th className="py-2 pl-2 text-right font-medium">Cơ hội duy nhất</th>
              </tr>
            </thead>
            <tbody>
              {occurrenceRows.map((row) => {
                const stageName = formatStageLabel(row.stageLabel ?? row.label ?? row.stageKey);
                const transitions = row.transitionCount ?? row.enteredCount ?? row.occurrences ?? 0;
                return (
                  <tr key={row.stageKey} className="border-b last:border-b-0">
                    <StageCell row={row} visual={<ProportionBar pct={(transitions / maxOccurrence) * 100} barClassName="bg-blue-600" ariaLabel={`Lưu lượng chuyển giai đoạn ${stageName}: ${transitions} lượt`} />} />
                    <td className="py-2.5 px-2 text-right font-mono font-semibold tabular-nums">{transitions}</td>
                    <td className="py-2.5 pl-2 text-right font-mono tabular-nums text-muted-foreground">{row.uniqueDealCount ?? row.exitedCount ?? 0}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </PerspectiveCard>

        <PerspectiveCard
          testId="report-remaining-status"
          icon={Clock}
          title={PERSPECTIVES.remaining.title}
          subtitle={PERSPECTIVES.remaining.subtitle}
          hasRows={remainingRows.length > 0}
          emptyText="Không có cơ hội còn mở trong phễu hiện tại."
        >
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b text-muted-foreground">
                <th className="py-2 pr-2 font-medium">Giai đoạn</th>
                <th className="py-2 px-2 text-right font-medium">Đang mở</th>
                <th className="py-2 px-2 text-right font-medium">Chậm xử lý</th>
                <th className="py-2 pl-2 text-right font-medium">Dự báo theo trọng số</th>
              </tr>
            </thead>
            <tbody>
              {remainingRows.map((row) => {
                const stageName = formatStageLabel(row.stageLabel ?? row.label ?? row.stageKey);
                const openCount = row.openCount ?? row.count ?? 0;
                const rottingCount = row.rottingCount ?? 0;
                return (
                  <tr key={row.stageKey} className="border-b last:border-b-0">
                    <StageCell row={row} visual={<ProportionBar pct={(openCount / maxRemainingOpen) * 100} barClassName={rottingCount > 0 ? 'bg-amber-500' : 'bg-emerald-600'} ariaLabel={`Cơ hội đang mở giai đoạn ${stageName}: ${openCount}`} />} />
                    <td className="py-2.5 px-2 text-right font-mono tabular-nums">{openCount}</td>
                    <td className="py-2.5 px-2 text-right tabular-nums">
                      {rottingCount > 0 ? <StatusChip label={String(rottingCount)} tone="danger" dot={false} /> : <span className="text-muted-foreground">0</span>}
                    </td>
                    <td className="py-2.5 pl-2 text-right font-semibold tabular-nums">{formatMoneySafe(row.weightedForecastMinorTotal ?? row.weightedForecastMinor)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </PerspectiveCard>
      </div>
    </div>
  );
}
