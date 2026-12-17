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
