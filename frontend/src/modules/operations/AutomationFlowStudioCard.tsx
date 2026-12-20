import { ArrowDown, Play, Power, ShieldCheck, TestTube2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { StatusChip } from '@/design-system/components';
import { AiIntelligenceBanner } from '@/design-system/pdx-primitives';
import type { AutomationRunRecord } from '@/api/w4-types';

const FLOW_NODES: ReadonlyArray<{
  readonly kind: string;
  readonly label: string;
  readonly title: string;
  readonly isAi?: boolean;
}> = [
  { kind: 'TRIGGER', label: 'KÍCH HOẠT', title: 'Lead chưa phân công / Công việc quá hạn' },
  { kind: 'CONDITION', label: 'ĐIỀU KIỆN', title: 'Đối chiếu ngưỡng quy tắc đã bật (tất định)' },
  { kind: 'GUARDRAIL', label: 'BẢO VỆ', title: 'Kiểm tra công tắc dừng & khử trùng lặp', isAi: true },
  { kind: 'GOVERNANCE', label: 'KIỂM TOÁN', title: 'Ghi nhận phát hiện kèm nhật ký kiểm toán' },
  { kind: 'CANONICAL ACTION', label: 'HÀNH ĐỘNG NỘI BỘ', title: 'Tạo công việc nội bộ có kiểm soát (không gửi ngoài)' },
];

/**
 * W09 Intelligent Automation Studio visual flow representation + side-by-side Dry-Run impact preview (PDX-08).
 * Represents bounded server rules & governed WorkItem approvals without claiming an arbitrary execution engine.
 */
export function AutomationFlowStudioCard({
  killSwitchActive,
  enabledRulesCount,
  totalRulesCount,
  busy,
  loading,
  lastDryRun,
  latestRun,
  onDryRun,
  onEvaluate,
  onToggleKillSwitch,
}: {
  readonly killSwitchActive: boolean;
  readonly enabledRulesCount?: number;
  readonly totalRulesCount?: number;
  readonly busy: string | null;
  readonly loading: boolean;
  readonly lastDryRun: AutomationRunRecord | null;
  readonly latestRun: AutomationRunRecord | null;
  readonly onDryRun: () => void;
  readonly onEvaluate: () => void;
  readonly onToggleKillSwitch: () => void;
}) {
  const previewRun = lastDryRun ?? (latestRun?.dryRun ? latestRun : null);
  const findingsCount = previewRun ? (previewRun.findingsCount ?? previewRun.findings.length) : null;
  const matchedLeads = previewRun?.dryRunImpact?.matchedLeadsCount;
  const existingWork = previewRun?.dryRunImpact?.existingOpenWorkItemsCount;
  const sideEffectsLabel = !previewRun
    ? 'Chưa chạy'
    : previewRun.killSwitchActive
      ? '0 — bị chặn bởi Kill-Switch'
      : previewRun.dryRun && previewRun.dryRunImpact?.sideEffectsBlocked
        ? '0 — dry-run (đã xác nhận)'
        : previewRun.dryRun
          ? '0 — dry-run'
          : 'UNKNOWN';

  return (
    <div className="space-y-4" data-testid="automation-flow-studio">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold tracking-tight text-[#17233B]">Quy trình follow-up có kiểm soát</h2>
          <p className="text-xs text-muted-foreground">
            Biểu diễn luồng xử lý · {killSwitchActive ? 'Đang tạm dừng (Kill-Switch bật)' : 'Sẵn sàng chạy thử & đánh giá'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy !== null || loading}
            onClick={onDryRun}
            data-testid="automation-dry-run-button"
            className="h-8 text-xs"
          >
            <TestTube2 className="mr-1.5 size-3.5" aria-hidden="true" />
            {busy === 'dry-run' ? 'Đang chạy thử…' : 'Chạy thử (Dry-run)'}
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={busy !== null || loading}
            onClick={onEvaluate}
            data-testid="automation-evaluate-button"
            className="h-8 text-xs"
          >
            <Play className="mr-1.5 size-3.5" aria-hidden="true" />
            {busy === 'evaluate' ? 'Đang đánh giá…' : 'Đánh giá ngay'}
          </Button>
        </div>
      </div>

      {/* W09 2-Column Visual Flow + Side-by-Side Dry-Run Impact Preview */}
      <div className="grid gap-4 lg:grid-cols-12">
        <section className="rounded-xl border border-border bg-card p-5 shadow-xs lg:col-span-7" aria-label="Luồng xử lý tự động hóa">
          <h3 className="mb-4 text-sm font-semibold text-[#17233B]">Mẫu quy trình tham khảo</h3>
          <ol className="mx-auto flex max-w-sm flex-col items-center gap-1.5">
            {FLOW_NODES.map((node, idx) => {
              const liveMeta = node.kind === 'CONDITION' && typeof enabledRulesCount === 'number' && typeof totalRulesCount === 'number'
                ? `${enabledRulesCount}/${totalRulesCount} quy tắc đang bật`
                : node.kind === 'GUARDRAIL'
                  ? (killSwitchActive ? 'Kill-Switch đang bật (Chặn thực thi)' : 'Kill-Switch tắt · Đang bảo vệ')
                  : null;
              return (
              <li key={node.kind} className="flex w-full flex-col items-center">
                <div
                  className={`w-full rounded-xl border px-4 py-3 ${
                    node.kind === 'GUARDRAIL' && killSwitchActive
                      ? 'border-rose-300 bg-rose-50/70'
                      : node.isAi
                        ? 'border-teal-300 bg-[#ECFDF5]/60'
                        : 'border-border bg-card'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <p className={`text-[10px] font-semibold tracking-wider uppercase ${node.isAi ? 'text-[#0D9488]' : 'text-muted-foreground'}`}>
                      {node.label}
                    </p>
                    {liveMeta && (
                      <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${node.kind === 'GUARDRAIL' && killSwitchActive ? 'bg-rose-100 text-rose-800' : 'bg-muted text-muted-foreground'}`}>
                        {liveMeta}
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 text-sm font-semibold text-[#17233B]">{node.title}</p>
                </div>
                {idx < FLOW_NODES.length - 1 && (
                  <ArrowDown className="my-1 size-4 text-muted-foreground/60" aria-hidden="true" />
                )}
              </li>
              );
            })}
          </ol>
        </section>

        <section className="flex flex-col justify-between gap-4 rounded-xl border border-border bg-card p-5 shadow-xs lg:col-span-5" aria-label="Xem trước tác động">
          <div className="space-y-3">
            <h3 className="text-sm font-semibold text-[#17233B]">Xem trước tác động</h3>
            <dl className="divide-y divide-border/70 text-xs">
              <div className="flex justify-between py-2">
                <dt className="text-muted-foreground">Lead phù hợp</dt>
                <dd className="font-semibold tabular-nums text-[#17233B]">{matchedLeads ?? 'UNKNOWN'}</dd>
              </div>
              <div className="flex justify-between py-2">
                <dt className="text-muted-foreground">Đã có công việc</dt>
                <dd className="font-semibold tabular-nums text-[#17233B]">{existingWork ?? 'UNKNOWN'}</dd>
              </div>
              <div className="flex justify-between py-2">
                <dt className="text-muted-foreground">Mục phát hiện</dt>
                <dd className="font-semibold tabular-nums text-[#17233B]">{findingsCount ?? 'Chưa chạy'}</dd>
              </div>
              <div className="flex justify-between py-2">
                <dt className="text-muted-foreground">Thay đổi nghiệp vụ</dt>
                <dd className="font-semibold text-[#15803D]">{sideEffectsLabel}</dd>
              </div>
            </dl>

            <AiIntelligenceBanner title="Quyền thực thi">
              Chỉ tạo đề xuất nội bộ. Mọi hành động thay đổi công việc hoặc phân giao đều cần quyền và phê duyệt tương ứng.
            </AiIntelligenceBanner>
          </div>

          <div className="space-y-3 border-t border-border pt-3">
            <h4 className="text-xs font-semibold text-[#17233B]">Trạng thái & Kiểm soát</h4>
            <div className="flex items-center justify-between text-xs">
              <span className="text-muted-foreground">Dry-run gần nhất</span>
              <StatusChip label={previewRun?.killSwitchActive ? 'Đã chặn' : previewRun ? 'Hoàn tất' : 'Chưa chạy'} tone={previewRun?.killSwitchActive ? 'warning' : previewRun ? 'success' : 'neutral'} dot={false} />
            </div>
            <div className="flex items-center justify-between text-xs">
              <span className="text-muted-foreground">Công tắc dừng (Kill-Switch)</span>
              <StatusChip label={killSwitchActive ? 'Đang dừng toàn bộ' : 'Đang cho phép'} tone={killSwitchActive ? 'danger' : 'info'} dot={false} />
            </div>
            <div className="flex flex-wrap gap-2 pt-1">
              <Button
                type="button"
                size="sm"
                variant={killSwitchActive ? 'default' : 'outline'}
                aria-pressed={killSwitchActive}
                disabled={busy !== null || loading}
                onClick={onToggleKillSwitch}
                data-testid="automation-kill-switch-toggle"
                className="h-8 text-xs"
              >
                <Power className="mr-1.5 size-3.5" aria-hidden="true" />
                {killSwitchActive ? 'Khôi phục tự động hóa' : 'Dừng tự động hóa'}
              </Button>
              <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
                <ShieldCheck className="size-3.5 text-[#0D9488]" aria-hidden="true" />
                Không gửi tin ra ngoài
              </span>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
