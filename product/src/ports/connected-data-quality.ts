import type { IntegrationSyncCompleteness, IntegrationSyncDateCoverage } from './integration-sync';

export const CONNECTED_DATA_QUALITY_READER = Symbol('CONNECTED_DATA_QUALITY_READER');

export interface WorkspaceConnectedDataQualitySnapshot {
  readonly workspaceId: string;
  readonly generatedAt: string;
  readonly overall: ConnectedDataQualitySummary;
  readonly ads: ConnectedDataQualitySummary;
  readonly messaging: ConnectedDataQualitySummary;
  readonly totals: {
    readonly activeConnections: number;
    readonly partialConnections: number;
    readonly reauthRequiredConnections: number;
  };
}

export interface ConnectedDataQualityReaderPort {
  queryWorkspace(workspaceId: string): Promise<WorkspaceConnectedDataQualitySnapshot>;
}

export type ConnectedDataQualityStatus =
  | 'NO_ACTIVITY_CONFIRMED'
  | 'NO_RETURNED_ROWS'
  | 'MISSING_DATA'
  | 'PARTIAL_DATA'
  | 'STALE_DATA'
  | 'INTERNALLY_CONSISTENT'
  | 'SOURCE_RECONCILED'
  | 'REAUTHORIZATION_REQUIRED'
  | 'DISCONNECTED'
  | 'UNKNOWN';

export type ConnectedDataTruncationReason =
  | 'NONE'
  | 'ACQUISITION_CAP'
  | 'PROVIDER_PAGINATION_LIMIT'
  | 'RATE_LIMITED'
  | 'LEASE_EXPIRED'
  | 'PARTIAL_ERRORS'
  | 'UNKNOWN';

export interface ConnectedDataQualitySummary {
  readonly status: ConnectedDataQualityStatus;
  readonly completeness: IntegrationSyncCompleteness;
  readonly authenticationState: 'active' | 'reauthorization_required' | 'disconnected' | 'unknown';
  readonly synchronizationState: string;
  readonly requestedRange: { readonly since: string | null; readonly until: string | null } | null;
  readonly actualRange: { readonly since: string | null; readonly until: string | null } | null;
  readonly lastCheckpoint: string | null;
  readonly freshness: {
    readonly state: 'fresh' | 'stale' | 'unknown';
    readonly lastSyncedAt: string | null;
    readonly latestObservedAt: string | null;
    readonly stalenessHours: number | null;
  };
  readonly truncation: {
    readonly truncated: boolean;
    readonly reason: ConnectedDataTruncationReason;
    readonly resumable: boolean;
    readonly continuationCursor: string | null;
  };
  readonly integrity: {
    readonly quarantinedCount: number;
    readonly failedRecords: number;
    readonly unresolvedConflicts: number;
    readonly duplicatePeriodsResolved: number;
    readonly missingMetricRows: number;
    readonly internallyConsistent: boolean | null;
  };
  readonly reconciliation: {
    readonly status: 'UNVERIFIED' | 'RECONCILED_EXACT' | 'DISCREPANCY_DETECTED';
    readonly matchedKeys: number | null;
    readonly discrepancyCount: number | null;
    readonly verifiedAt: string | null;
  };
  readonly grainGuard?: {
    readonly activeEntityLevel: string | null;
    readonly multiLevelRollupPrevented: boolean;
    readonly distinctLevelsPresent: readonly string[];
  };
  readonly warnings: readonly string[];
}

export interface BuildConnectedDataQualityInput {
  readonly authenticationState?: 'active' | 'reauthorization_required' | 'disconnected' | 'unknown';
  readonly synchronizationState?: string | null;
  readonly completeness?: IntegrationSyncCompleteness | null;
  readonly truncated?: boolean;
  readonly truncationReason?: ConnectedDataTruncationReason | null;
  readonly continuationCursor?: string | null;
  readonly dateCoverage?: IntegrationSyncDateCoverage | null;
  readonly lastSyncedAt?: string | null;
  readonly latestObservedAt?: string | null;
  readonly returnedRowCount?: number | null;
  readonly quarantinedCount?: number;
  readonly failedRecords?: number;
  readonly unresolvedConflicts?: number;
  readonly duplicatePeriodsResolved?: number;
  readonly missingMetricRows?: number;
  readonly internallyConsistent?: boolean | null;
  readonly reconciliationStatus?: 'UNVERIFIED' | 'RECONCILED_EXACT' | 'DISCREPANCY_DETECTED';
  readonly reconciliationMatchedKeys?: number | null;
  readonly reconciliationDiscrepancyCount?: number | null;
  readonly reconciliationVerifiedAt?: string | null;
  readonly grainGuard?: ConnectedDataQualitySummary['grainGuard'];
  readonly staleAfterHours?: number;
  readonly now?: Date;
}

/**
 * Single reusable data-quality classifier shared across Integration Center, Ads Reporting,
 * Overview, Inbox, Customer 360, Universal Copilot and AI Workforce (Sec 3 / I-08).
 * Never treats 0 returned rows from an unverified sync as confirmed zero source activity.
 */
export function buildConnectedDataQualitySummary(input: BuildConnectedDataQualityInput): ConnectedDataQualitySummary {
  const nowMs = (input.now ?? new Date()).getTime();
  const staleHoursThreshold = input.staleAfterHours ?? 24;
  const authState = input.authenticationState ?? 'unknown';
  const syncState = (input.synchronizationState ?? 'UNKNOWN').toUpperCase();
  const refIso = input.lastSyncedAt ?? input.latestObservedAt ?? null;
  const refMs = refIso ? Date.parse(refIso) : Number.NaN;
  const stalenessHours = Number.isFinite(refMs) ? Number(Math.max(0, (nowMs - refMs) / 3_600_000).toFixed(1)) : null;
  const freshnessState: 'fresh' | 'stale' | 'unknown' =
    stalenessHours === null ? 'unknown' : stalenessHours > staleHoursThreshold ? 'stale' : 'fresh';

  const truncated = Boolean(input.truncated)
    || syncState === 'PARTIAL'
    || syncState === 'RETRY_SCHEDULED'
    || Boolean(input.continuationCursor);
  const truncationReason: ConnectedDataTruncationReason = input.truncationReason
    ?? (syncState === 'RETRY_SCHEDULED'
      ? 'LEASE_EXPIRED'
      : truncated
        ? 'ACQUISITION_CAP'
        : 'NONE');

  const quarantinedCount = Math.max(0, Math.trunc(input.quarantinedCount ?? 0));
  const failedRecords = Math.max(0, Math.trunc(input.failedRecords ?? 0));
  const unresolvedConflicts = Math.max(0, Math.trunc(input.unresolvedConflicts ?? 0));
  const missingMetricRows = Math.max(0, Math.trunc(input.missingMetricRows ?? 0));
  const reconciliationStatus = input.reconciliationStatus ?? 'UNVERIFIED';
  const internallyConsistent = input.internallyConsistent ?? (unresolvedConflicts === 0 && failedRecords === 0 && !truncated ? null : false);

  const warnings: string[] = [];
  if (authState === 'reauthorization_required' || syncState === 'REAUTHORIZATION_REQUIRED') {
    warnings.push('Kết nối cần xác thực lại trước khi đồng bộ tiếp.');
  }
  if (truncated) {
    warnings.push(`Dữ liệu đang ở trạng thái một phần (PARTIAL_DATA, lý do: ${truncationReason}); không kết luận độ phủ 100%.`);
  }
  if (freshnessState === 'stale' && stalenessHours !== null) {
    warnings.push(`Dữ liệu đã cũ (${stalenessHours} giờ chưa cập nhật).`);
  }
  if (quarantinedCount > 0 || failedRecords > 0) {
    warnings.push(`Có ${quarantinedCount} bản ghi cách ly và ${failedRecords} bản ghi lỗi cần rà soát.`);
  }
  if (reconciliationStatus === 'DISCREPANCY_DETECTED') {
    warnings.push('Phát hiện sai lệch khi đối soát với tệp xuất gốc từ nhà cung cấp.');
  }
  if (input.returnedRowCount === 0 && reconciliationStatus !== 'RECONCILED_EXACT') {
    warnings.push('Đồng bộ trả về 0 dòng nhưng chưa có đối soát nguồn gốc — không tự kết luận nguồn không có hoạt động.');
  }

  let status: ConnectedDataQualityStatus = 'UNKNOWN';
  if (authState === 'disconnected') status = 'DISCONNECTED';
  else if (authState === 'reauthorization_required' || syncState === 'REAUTHORIZATION_REQUIRED') status = 'REAUTHORIZATION_REQUIRED';
  else if (truncated || unresolvedConflicts > 0 || failedRecords > 0 || reconciliationStatus === 'DISCREPANCY_DETECTED') status = 'PARTIAL_DATA';
  else if (reconciliationStatus === 'RECONCILED_EXACT' && input.returnedRowCount === 0) status = 'NO_ACTIVITY_CONFIRMED';
  else if (reconciliationStatus === 'RECONCILED_EXACT') status = 'SOURCE_RECONCILED';
  else if (freshnessState === 'stale') status = 'STALE_DATA';
  else if (input.returnedRowCount === 0 && syncState === 'COMPLETED') status = 'NO_RETURNED_ROWS';
  else if (internallyConsistent === true && syncState === 'COMPLETED') status = 'INTERNALLY_CONSISTENT';
  else if (missingMetricRows > 0) status = 'MISSING_DATA';

  const completeness: IntegrationSyncCompleteness =
    truncated || status === 'PARTIAL_DATA'
      ? 'PARTIAL'
      : reconciliationStatus === 'RECONCILED_EXACT'
        ? 'COMPLETE'
        : (input.completeness ?? 'UNKNOWN');

  return Object.freeze({
    status,
    completeness,
    authenticationState: authState,
    synchronizationState: syncState,
    requestedRange: input.dateCoverage
      ? { since: input.dateCoverage.requestedSince, until: input.dateCoverage.requestedUntil }
      : null,
    actualRange: input.dateCoverage
      ? { since: input.dateCoverage.effectiveSince, until: input.dateCoverage.effectiveUntil }
      : null,
    lastCheckpoint: input.continuationCursor ?? null,
    freshness: Object.freeze({
      state: freshnessState,
      lastSyncedAt: input.lastSyncedAt ?? null,
      latestObservedAt: input.latestObservedAt ?? null,
      stalenessHours,
    }),
    truncation: Object.freeze({
      truncated,
      reason: truncationReason,
      resumable: Boolean(input.continuationCursor) || truncated,
      continuationCursor: input.continuationCursor ?? null,
    }),
    integrity: Object.freeze({
      quarantinedCount,
      failedRecords,
      unresolvedConflicts,
      duplicatePeriodsResolved: Math.max(0, Math.trunc(input.duplicatePeriodsResolved ?? 0)),
      missingMetricRows,
      internallyConsistent,
    }),
    reconciliation: Object.freeze({
      status: reconciliationStatus,
      matchedKeys: input.reconciliationMatchedKeys ?? null,
      discrepancyCount: input.reconciliationDiscrepancyCount ?? null,
      verifiedAt: input.reconciliationVerifiedAt ?? null,
    }),
    ...(input.grainGuard ? { grainGuard: Object.freeze({ ...input.grainGuard }) } : {}),
    warnings: Object.freeze(warnings),
  });
}
