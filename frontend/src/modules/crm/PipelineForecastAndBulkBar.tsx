import { useMemo, useState, type FormEvent } from 'react';
import { ArrowRightLeft, Layers, ShieldAlert, TrendingUp } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { formatStageLabel } from '@/design-system/terminology';
import { northStart } from '@/providers/north-start';
import {
  formatVnd,
  type CrmBulkOperationResult,
  type CrmDealRecord,
  type CrmPipelineStage,
  type CrmSubStatusCategory,
} from '@/api/crm-types';

function resolveStageKey(stage: CrmPipelineStage): string {
  return stage.stageKey ?? stage.key;
}

export function PipelineForecastAndBulkBar({
  deals,
  stages,
  canManage,
  selectedDealIds,
  onClearSelection,
  onBulkCompleted,
  onError,
}: {
  readonly deals: readonly CrmDealRecord[];
  readonly stages: readonly CrmPipelineStage[];
  readonly canManage: boolean;
  readonly selectedDealIds: readonly string[];
  readonly onClearSelection: () => void;
  readonly onBulkCompleted: (message: string) => void;
  readonly onError: (message: string) => void;
}) {
  const [targetStageKey, setTargetStageKey] = useState('');
  const [subStatusCategory, setSubStatusCategory] = useState<CrmSubStatusCategory>('active');
  const [subStatusReason, setSubStatusReason] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  const stageMap = useMemo(() => {
    const map = new Map<string, CrmPipelineStage>();
    for (const s of stages) map.set(resolveStageKey(s), s);
    return map;
  }, [stages]);

  const metrics = useMemo(() => {
    const byCurrency = new Map<string, { expected: number; weighted: number }>();
    let rottingCount = 0;
    let openCount = 0;
    for (const deal of deals) {
      const stage = stageMap.get(deal.stageKey);
      const val = typeof deal.expectedValueMinor === 'number' && Number.isFinite(deal.expectedValueMinor)
        ? deal.expectedValueMinor
        : 0;
      const isClosedOrCancelled =
        Boolean(stage?.isTerminal) ||
        stage?.canonicalStateHint === 'Won' ||
        stage?.canonicalStateHint === 'Lost' ||
        deal.subStatusCategory === 'cancel';
      if (!isClosedOrCancelled) {
        openCount++;
        const cur = (deal.currency || 'VND').toUpperCase();
        const entry = byCurrency.get(cur) ?? { expected: 0, weighted: 0 };
        entry.expected += val;
        const pct = typeof stage?.probabilityPct === 'number' ? stage.probabilityPct : 0;
        entry.weighted += Math.round((val * pct) / 100);
        byCurrency.set(cur, entry);
      }
      if (deal.rotting?.isRotting) rottingCount++;
    }
    const formatBucket = (getter: (v: { expected: number; weighted: number }) => number) => {
      if (byCurrency.size === 0) return formatVnd(0);
      return [...byCurrency.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([cur, v]) => (cur === 'VND' ? formatVnd(getter(v)) : `${getter(v).toLocaleString('en-US')} ${cur}`))
        .join(' · ');
    };
    return {
      expectedFormatted: formatBucket((v) => v.expected),
      weightedFormatted: formatBucket((v) => v.weighted),
      rottingCount,
      openCount,
    };
  }, [deals, stageMap]);

  async function submitBulkMove(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canManage || busy || selectedDealIds.length === 0) return;
    const chosenStage = targetStageKey || (stages[0] ? resolveStageKey(stages[0]) : '');
    if (!chosenStage || !reason.trim()) {
      onError('Cần chọn giai đoạn đích và nhập lý do kiểm toán khi chuyển giai đoạn hàng loạt.');
      return;
    }
    if ((subStatusCategory === 'delay' || subStatusCategory === 'cancel') && !subStatusReason.trim()) {
      onError('Cần nhập lý do tạm hoãn hoặc hủy cho thao tác hàng loạt.');
      return;
    }
    const ticket = northStart.generation;
    setBusy(true);
    onError('');
    try {
      const res = await northStart.request<CrmBulkOperationResult>('/v1/crm/bulk/stage-move', {
        method: 'POST',
        body: JSON.stringify({
          dealIds: selectedDealIds,
          stageKey: chosenStage,
          subStatusCategory,
          ...(subStatusReason.trim() ? { subStatusReason: subStatusReason.trim() } : {}),
          reason: reason.trim(),
        }),
        redirectOnForbidden: false,
      });
      if (ticket !== northStart.generation) return;
      const ok = res.succeededCount ?? selectedDealIds.length;
      const failed = res.failedCount ?? 0;
      setReason('');
      setSubStatusReason('');
      onClearSelection();
      /* Governance: ADR-011 — bulk stage move never mutates canonical CE-1 Lead state. */
      onBulkCompleted(
        `Đã chuyển giai đoạn hàng loạt: ${ok} thành công${failed > 0 ? `, ${failed} không đạt điều kiện` : ''}. Trạng thái Lead không bị thay đổi tự động.`,
      );
    } catch (cause: any) {
      if (ticket !== northStart.generation) return;
      onError(
        cause?.status === 403
          ? 'Chỉ Quản trị viên hoặc Quản lý được phép chuyển giai đoạn hàng loạt.'
          : cause?.message || 'Không thể thực hiện chuyển giai đoạn hàng loạt.',
      );
    } finally {
      if (ticket === northStart.generation) setBusy(false);
    }
  }

  return (
    <div className="min-w-0 space-y-3">
      <div
        className="grid min-w-0 gap-3 rounded-xl border border-border/80 bg-card p-4 sm:grid-cols-3"
        data-testid="weighted-forecast-summary-strip"
      >
        <div className="min-w-0">
          <p className="text-xs font-medium text-muted-foreground">
            Tổng giá trị dự kiến ({metrics.openCount} cơ hội mở)
          </p>
          <p className="mt-1 truncate text-lg font-bold tabular-nums text-foreground">
            {metrics.expectedFormatted}
          </p>
        </div>

        <div className="min-w-0">
          <p className="flex items-center gap-1 text-xs font-medium text-primary">
            <TrendingUp className="size-3.5 shrink-0" aria-hidden="true" />
            <span>Dự báo theo trọng số</span>
          </p>
          <p className="mt-1 truncate text-lg font-bold tabular-nums text-foreground">
            {metrics.weightedFormatted}
          </p>
        </div>

        <div className="flex min-w-0 flex-col justify-center gap-1.5 text-xs">
          {/* Governance: ADR-008 — weighted pipeline forecast is never Verified Revenue. */}
          <div
            className="inline-flex max-w-full flex-wrap items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50/70 px-2.5 py-1 text-xs font-medium leading-snug text-indigo-950 whitespace-normal break-words"
            title="Dự báo cơ hội trong Pipeline không phải Doanh thu đã xác thực (Verified Revenue)"
            data-testid="adr008-forecast-badge"
          >
            <ShieldAlert className="size-3.5 shrink-0 text-indigo-700" aria-hidden="true" />
            <span>Dự báo Pipeline ≠ Doanh thu xác thực</span>
          </div>
          <p className="text-[11px] leading-4 text-muted-foreground">
            Quá hạn SLA: <strong className="text-foreground">{metrics.rottingCount}</strong> cơ hội · Doanh thu xác thực chỉ tính từ chứng từ đối soát.
          </p>
        </div>
      </div>

      {canManage && selectedDealIds.length > 0 && (
        <form
          onSubmit={event => void submitBulkMove(event)}
          className="flex flex-wrap items-end gap-2.5 rounded-xl border border-amber-300 bg-amber-50/70 p-3.5 text-xs"
          data-testid="bulk-stage-move-bar"
        >
          <div className="flex items-center gap-1.5 font-semibold text-amber-950">
            <Layers className="size-4" aria-hidden="true" />
            Đã chọn {selectedDealIds.length} cơ hội
          </div>
          <select
            aria-label="Giai đoạn đích hàng loạt"
            value={targetStageKey || (stages[0] ? resolveStageKey(stages[0]) : '')}
            onChange={e => setTargetStageKey(e.target.value)}
            className="h-8 rounded-md border bg-white px-2 text-xs"
          >
            {stages.map(s => (
              <option key={resolveStageKey(s)} value={resolveStageKey(s)}>
                {s.levelCode ? `[${s.levelCode}] ` : ''}{formatStageLabel(s.label)}
              </option>
            ))}
          </select>
          <select
            aria-label="Trạng thái phụ hàng loạt"
            value={subStatusCategory}
            onChange={e => setSubStatusCategory(e.target.value as CrmSubStatusCategory)}
            className="h-8 rounded-md border bg-white px-2 text-xs"
          >
            <option value="active">Đang xử lý</option>
            <option value="delay">Tạm hoãn</option>
            <option value="cancel">Đã hủy</option>
          </select>
          {subStatusCategory !== 'active' && (
            <Input
              value={subStatusReason}
              onChange={e => setSubStatusReason(e.target.value)}
              placeholder="Lý do tạm hoãn / hủy *"
              className="h-8 w-44 bg-white text-xs"
            />
          )}
          <Input
            value={reason}
            required
            onChange={e => setReason(e.target.value)}
            placeholder="Lý do kiểm toán bắt buộc *"
            className="h-8 w-52 max-w-full bg-white text-xs"
            data-testid="bulk-stage-reason-input"
          />
          <Button type="submit" size="sm" className="h-8 text-xs" disabled={busy} data-testid="bulk-stage-submit-btn">
            <ArrowRightLeft className="mr-1 size-3.5" aria-hidden="true" /> {busy ? 'Đang chuyển…' : 'Chuyển hàng loạt'}
          </Button>
          <Button type="button" size="sm" variant="ghost" className="h-8 text-xs" disabled={busy} onClick={onClearSelection}>
            Bỏ chọn
          </Button>
        </form>
      )}
    </div>
  );
}
