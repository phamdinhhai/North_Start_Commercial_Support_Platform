import { useState } from 'react';
import { AlertTriangle, CheckCircle2, Info, Wrench } from 'lucide-react';
import {
  summarizeAdaptiveRouteCoverage,
  type AdaptiveRouteOverviewInput,
} from './epx-status-diagnostics';

const DEFAULT_ADAPTIVE_ROUTES: readonly AdaptiveRouteOverviewInput[] = [
  {
    routeId: 'pancake-rest-history',
    provider: 'pancake',
    routeFamily: 'official_rest_sdk_mcp',
    objectType: 'pancake.messages & conversations',
    qualificationState: 'QUALIFIED_OFFLINE',
    availableCapabilities: ['backfill', 'incremental', 'reconciliation'],
    qualifiedCapabilities: ['backfill', 'reconciliation'],
    freshnessMinutes: null,
    missingPartitions: ['live-page-history-od04'],
    fieldOrMediaGaps: ['media_binaries_od04_separate_approval', 'upstream_total_denominator_unknown'],
    visibleConflictCount: 0,
    upstreamDenominatorKnown: false,
    unavailableReason: 'Live Pancake qualification đang chờ phê duyệt OD-04-ADAPTIVE-PAN-META (tách biệt tải media).',
  },
  {
    routeId: 'meta-ads-insights',
    provider: 'meta-ads',
    routeFamily: 'official_rest_sdk_mcp',
    objectType: 'meta_ads.campaigns & reporting_insights',
    qualificationState: 'QUALIFIED_OFFLINE',
    availableCapabilities: ['backfill', 'reconciliation'],
    qualifiedCapabilities: ['backfill', 'reconciliation'],
    freshnessMinutes: null,
    missingPartitions: ['live-7d-parity-od04'],
    fieldOrMediaGaps: [],
    visibleConflictCount: 0,
    upstreamDenominatorKnown: false,
    unavailableReason: 'Đang chờ phê duyệt OD-04-ADAPTIVE-META để đối chiếu live Graph API với Ads Manager CSV.',
  },
  {
    routeId: 'tiktok-ads-insights',
    provider: 'tiktok-ads',
    routeFamily: 'official_rest_sdk_mcp',
    objectType: 'tiktok_ads.campaigns & reporting_insights',
    qualificationState: 'QUALIFIED_OFFLINE',
    availableCapabilities: ['backfill', 'reconciliation'],
    qualifiedCapabilities: ['backfill', 'reconciliation'],
    freshnessMinutes: null,
    missingPartitions: ['live-7d-parity-od04'],
    fieldOrMediaGaps: ['lead_webhook_write_excluded'],
    visibleConflictCount: 0,
    upstreamDenominatorKnown: false,
    unavailableReason: 'Đang chờ phê duyệt OD-04-ADAPTIVE-TIK (chỉ đọc; loại trừ ghi đăng ký webhook).',
  },
];

export function AdaptiveRouteCoverageSection() {
  const [proposedRouteId, setProposedRouteId] = useState<string | null>(null);
  return (
    <div className="space-y-2">
      <AdaptiveRouteCoverageCard
        routes={DEFAULT_ADAPTIVE_ROUTES}
        onProposeRepair={(routeId) => setProposedRouteId(routeId)}
      />
      {proposedRouteId && (
        <p role="status" data-testid="adaptive-repair-proposal-notice" className="rounded-lg border border-[#2457D6]/30 bg-[#EEF4FF] px-3 py-2 text-xs text-[#17233B]">
          Đã ghi nhận đề xuất bù chỉ đọc cho tuyến <span className="font-mono font-semibold">{proposedRouteId}</span> (trạng thái chờ duyệt OD-04 — không tự gọi API ngoài).
        </p>
      )}
    </div>
  );
}

export function AdaptiveRouteCoverageCard({
  routes,
  onProposeRepair,
}: {
  readonly routes: readonly AdaptiveRouteOverviewInput[];
  readonly onProposeRepair?: (routeId: string) => void;
}) {
  const items = summarizeAdaptiveRouteCoverage(routes);
  if (items.length === 0) return null;

  return (
    <section
      className="rounded-xl border border-border bg-card p-4 shadow-xs space-y-3"
      aria-label="Tuyến thu thập dữ liệu thích ứng và độ phủ"
      data-testid="adaptive-route-coverage-card"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-[#17233B]">Tuyến thu thập & đối soát dữ liệu</h3>
          <p className="text-xs text-muted-foreground">
            Hiển thị rõ tuyến đã kiểm chứng, lý do tuyến chưa khả dụng, phân vùng thiếu và đề xuất bù chỉ đọc.
          </p>
        </div>
        <span className="rounded-full border border-border bg-muted/40 px-2.5 py-0.5 text-[11px] font-medium text-muted-foreground">
          Chỉ đọc · Không tự ghi ngoài
        </span>
      </div>

      <ul className="divide-y divide-border/70">
        {items.map((item) => (
          <li key={item.routeId} className="py-2.5 flex flex-wrap items-start justify-between gap-2 text-xs">
            <div className="space-y-1 min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                {item.tone === 'success' ? (
                  <CheckCircle2 className="size-3.5 text-emerald-600 shrink-0" aria-hidden="true" />
                ) : item.tone === 'danger' || item.tone === 'warning' ? (
                  <AlertTriangle className="size-3.5 text-amber-600 shrink-0" aria-hidden="true" />
                ) : (
                  <Info className="size-3.5 text-muted-foreground shrink-0" aria-hidden="true" />
                )}
                <span className="font-semibold text-[#17233B]">{item.routeFamilyLabel}</span>
                <span className="font-mono text-[10px] text-muted-foreground">({item.objectType})</span>
                <span className="rounded bg-muted/60 px-1.5 py-0.5 text-[10px] font-medium text-foreground">
                  {item.statusLabel}
                </span>
              </div>
              <p className="text-muted-foreground">
                {item.coverageDisplay}
                {item.visibleConflictCount > 0 ? ` · ${item.visibleConflictCount} xung đột cần đối soát` : ''}
              </p>
              {item.whyUnavailable && (
                <p className="text-[11px] text-amber-800">Lý do giới hạn: {item.whyUnavailable}</p>
              )}
            </div>

            {item.repairProposalLabel && onProposeRepair && (
              <button
                type="button"
                onClick={() => onProposeRepair(item.routeId)}
                data-testid={`propose-repair-${item.routeId}`}
                className="inline-flex items-center gap-1 rounded-lg border border-[#2457D6]/30 bg-[#EEF4FF] px-2.5 py-1 text-[11px] font-medium text-[#2457D6] hover:bg-[#E0ECFF]"
              >
                <Wrench className="size-3" aria-hidden="true" />
                <span>{item.repairProposalLabel}</span>
              </button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
