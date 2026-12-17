export type ConnectionCoverageState =
  | 'UNKNOWN'
  | 'BACKFILL_PARTIAL'
  | 'BOUNDARY_EXHAUSTED'
  | 'RECONCILED_WITHIN_SCOPE';

export interface ConnectionDiagnosticInput {
  readonly authValid: boolean;
  readonly revoked?: boolean;
  readonly truncated?: boolean;
  readonly syncOutcome?: string | null;
  readonly lastSyncedAt?: string | null;
  readonly staleAfterHours?: number;
  readonly nowMs?: number;
}

export interface ConnectionDiagnosticBadges {
  readonly authLabel: string;
  readonly authTone: 'success' | 'warning' | 'danger' | 'neutral';
  readonly coverageState: ConnectionCoverageState;
  readonly coverageLabel: string;
  readonly writeLabel: 'Chỉ đọc (WRITE_GATED)';
  readonly isStale: boolean;
}

/**
 * §19 Multi-dimensional Integration Center status classifier.
 * Never reduces auth, coverage, truncation, staleness, and write gating into one ambiguous badge.
 */
export function classifyConnectionDiagnostics(input: ConnectionDiagnosticInput): ConnectionDiagnosticBadges {
  const staleHours = input.staleAfterHours ?? 24;
  const nowMs = input.nowMs ?? Date.now();
  const syncedMs = input.lastSyncedAt ? Date.parse(input.lastSyncedAt) : NaN;
  const isStale = Number.isFinite(syncedMs) ? (nowMs - syncedMs) > staleHours * 3_600_000 : false;

  const authLabel = input.revoked
    ? 'Đã thu hồi'
    : input.authValid
      ? 'Xác thực hợp lệ'
      : 'Cần xác thực lại';
  const authTone = input.revoked ? 'neutral' : input.authValid ? 'success' : 'danger';

  let coverageState: ConnectionCoverageState = 'UNKNOWN';
  let coverageLabel = 'Độ phủ: UNKNOWN';
  if (input.truncated) {
    coverageState = 'BOUNDARY_EXHAUSTED';
    coverageLabel = 'Cắt ngắn theo giới hạn (BOUNDARY_EXHAUSTED)';
  } else if (input.syncOutcome === 'partial_persistence' || input.syncOutcome === 'PARTIAL') {
    coverageState = 'BACKFILL_PARTIAL';
    coverageLabel = 'Đồng bộ một phần (BACKFILL_PARTIAL)';
  } else if (input.syncOutcome === 'reconciled_within_scope') {
    coverageState = 'RECONCILED_WITHIN_SCOPE';
    coverageLabel = 'Đã đối soát trong phạm vi';
  }

  return {
    authLabel,
    authTone,
    coverageState,
    coverageLabel,
    writeLabel: 'Chỉ đọc (WRITE_GATED)',
    isStale,
  };
}

export type AdaptiveRouteQualificationUi =
  | 'QUALIFIED_OFFLINE'
  | 'QUALIFIED_LIVE'
  | 'RESEARCH_ONLY'
  | 'COMPARATIVE_NOT_ACTIVATED'
  | 'UNSUPPORTED'
  | 'EXPIRED'
  | 'DENIED';

export interface AdaptiveRouteOverviewInput {
  readonly routeId: string;
  readonly provider: string;
  readonly routeFamily: string;
  readonly objectType: string;
  readonly qualificationState: AdaptiveRouteQualificationUi;
  readonly availableCapabilities: readonly string[];
  readonly qualifiedCapabilities: readonly string[];
  readonly freshnessMinutes: number | null;
  readonly missingPartitions: readonly string[];
  readonly fieldOrMediaGaps: readonly string[];
  readonly visibleConflictCount: number;
  readonly upstreamDenominatorKnown: boolean;
  readonly unavailableReason?: string | null;
}

export interface AdaptiveRouteOverviewItem {
  readonly routeId: string;
  readonly provider: string;
  readonly routeFamilyLabel: string;
  readonly objectType: string;
  readonly statusLabel: string;
  readonly tone: 'success' | 'warning' | 'danger' | 'neutral';
  readonly isActionableReadOnly: boolean;
  readonly whyUnavailable: string | null;
  readonly coverageDisplay: string;
  readonly missingPartitionCount: number;
  readonly gapCount: number;
  readonly visibleConflictCount: number;
  readonly repairProposalLabel: string | null;
}

const ROUTE_FAMILY_LABELS: Readonly<Record<string, string>> = {
  official_rest_sdk_mcp: 'Official REST / SDK / MCP',
  provider_webhook_push: 'Webhook Push (Sự kiện mới)',
  official_event_stream_ws: 'Event Stream / WebSocket',
  native_bulk_scheduled_export: 'Bulk / Scheduled CSV Export',
  browser_assisted_export: 'Browser Companion (ADR-009)',
  managed_oss_elt: 'Managed / OSS ELT (So sánh)',
  provider_downstream_destination: 'Downstream Sync (Sheets/Lark)',
  manual_controlled_import: 'Manual Controlled Import',
};

/**
 * §6 Integration Center Adaptive Route & Coverage Projector.
 * Surfaces available vs qualified capabilities, missing partitions, field/media gaps,
 * reconciliation conflicts, bounded read-only repair proposals, and explicit unavailable reasons.
 */
export function summarizeAdaptiveRouteCoverage(
  routes: readonly AdaptiveRouteOverviewInput[],
): readonly AdaptiveRouteOverviewItem[] {
  return routes.map((r) => {
    const isQualified = r.qualificationState === 'QUALIFIED_LIVE' || r.qualificationState === 'QUALIFIED_OFFLINE';
    const statusMap: Record<AdaptiveRouteQualificationUi, { label: string; tone: AdaptiveRouteOverviewItem['tone']; fallbackReason: string | null }> = {
      QUALIFIED_LIVE: { label: 'Đã đủ chuẩn (Live chỉ đọc)', tone: 'success', fallbackReason: null },
      QUALIFIED_OFFLINE: { label: 'Đã kiểm chứng Offline (Chờ OD-04)', tone: 'warning', fallbackReason: 'Chưa mở quyền đọc live (OD-04 HOLD).' },
      RESEARCH_ONLY: { label: 'Chỉ nghiên cứu (Không vận hành)', tone: 'neutral', fallbackReason: 'Giao thức chưa được nền tảng hỗ trợ chính thức.' },
      COMPARATIVE_NOT_ACTIVATED: { label: 'Đã đánh giá (Chưa kích hoạt)', tone: 'neutral', fallbackReason: 'Chưa phê duyệt chi phí/hạ tầng hoặc không cần thiết hiện tại.' },
      UNSUPPORTED: { label: 'Nền tảng chưa hỗ trợ', tone: 'neutral', fallbackReason: 'Nền tảng không cung cấp tuyến dữ liệu này.' },
      EXPIRED: { label: 'Hết hạn quyền truy cập', tone: 'danger', fallbackReason: 'Token hoặc cấp phép đã hết hạn; cần xác thực lại.' },
      DENIED: { label: 'Bị chặn bởi chính sách', tone: 'danger', fallbackReason: 'Thiếu quyền hoặc phạm vi workspace chưa cho phép.' },
    };
    const meta = statusMap[r.qualificationState];
    const hasGaps = r.missingPartitions.length > 0 || r.fieldOrMediaGaps.length > 0;
    const repairProposalLabel =
      isQualified && hasGaps
        ? r.missingPartitions.length > 0
          ? `Đề xuất bù ${r.missingPartitions.length} phân vùng ngày thiếu (chỉ đọc)`
          : `Đề xuất làm giàu ${r.fieldOrMediaGaps.length} trường/media thiếu (chỉ đọc)`
        : null;

    return {
      routeId: r.routeId,
      provider: r.provider,
      routeFamilyLabel: ROUTE_FAMILY_LABELS[r.routeFamily] ?? r.routeFamily,
      objectType: r.objectType,
      statusLabel: meta.label,
      tone: meta.tone,
      isActionableReadOnly: isQualified,
      whyUnavailable: r.unavailableReason ?? meta.fallbackReason,
      coverageDisplay: r.upstreamDenominatorKnown
        ? `${r.qualifiedCapabilities.length}/${r.availableCapabilities.length} năng lực · ${r.missingPartitions.length === 0 ? 'Không thiếu ngày' : `Thiếu ${r.missingPartitions.length} ngày`}`
        : `Độ phủ nguồn: UNKNOWN (${r.qualifiedCapabilities.length}/${r.availableCapabilities.length} năng lực)`,
      missingPartitionCount: r.missingPartitions.length,
      gapCount: r.fieldOrMediaGaps.length,
      visibleConflictCount: r.visibleConflictCount,
      repairProposalLabel,
    };
  });
}
