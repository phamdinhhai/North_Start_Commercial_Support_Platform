import {
  buildConnectedDataQualitySummary,
  type ConnectedDataQualityReaderPort,
  type WorkspaceConnectedDataQualitySnapshot,
} from '../../ports/connected-data-quality';
import type { PostgresService } from '../postgres/postgres.service';

interface ConnJobRow {
  readonly id: string;
  readonly provider: string;
  readonly status: string;
  readonly state: string | null;
  readonly error_code: string | null;
  readonly truncation_reason: string | null;
  readonly continuation_cursor: string | null;
  readonly finished_at: Date | string | null;
  readonly updated_at: Date | string | null;
}

const iso = (v: Date | string | null | undefined): string | null =>
  v === null || v === undefined ? null : (v instanceof Date ? v.toISOString() : new Date(v).toISOString());

function isAdsProvider(p: string): boolean {
  return p.includes('ads') || p === 'meta-ads' || p === 'tiktok-ads' || p === 'google-ads';
}

function isMessagingProvider(p: string): boolean {
  return p.includes('pancake') || p.includes('zalo') || p.includes('messenger');
}

function summarizeDomain(
  rows: readonly ConnJobRow[],
  rowCount: number,
  quarantinedCount: number,
  latestObservedAt: string | null,
  nowMs: number,
) {
  if (rows.length === 0) {
    return buildConnectedDataQualitySummary({
      authenticationState: 'disconnected',
      synchronizationState: 'DISCONNECTED',
      returnedRowCount: 0,
      now: new Date(nowMs),
    });
  }
  const hasReauth = rows.some((r) => r.status !== 'active' || r.state === 'REAUTHORIZATION_REQUIRED');
  const partialRow = rows.find((r) => r.state === 'PARTIAL' || r.state === 'RETRY_SCHEDULED' || r.state === 'FAILED' || r.error_code === 'LEASE_EXPIRED');
  const lastSyncedMs = rows.reduce((max, r) => {
    const t = r.finished_at ? Date.parse(iso(r.finished_at)!) : 0;
    return t > max ? t : max;
  }, 0);
  const lastSyncedAt = lastSyncedMs > 0 ? new Date(lastSyncedMs).toISOString() : null;

  return buildConnectedDataQualitySummary({
    authenticationState: hasReauth ? 'reauthorization_required' : 'active',
    synchronizationState: hasReauth
      ? 'REAUTHORIZATION_REQUIRED'
      : partialRow
        ? (partialRow.state ?? 'PARTIAL')
        : lastSyncedAt
          ? 'COMPLETED'
          : 'AUTHENTICATED',
    returnedRowCount: rowCount,
    truncated: Boolean(partialRow),
    truncationReason: partialRow?.error_code === 'LEASE_EXPIRED'
      ? 'LEASE_EXPIRED'
      : partialRow?.truncation_reason === 'ACQUISITION_CAP'
        ? 'ACQUISITION_CAP'
        : partialRow
          ? 'PARTIAL_ERRORS'
          : 'NONE',
    continuationCursor: partialRow?.continuation_cursor ?? null,
    lastSyncedAt,
    latestObservedAt,
    quarantinedCount,
    internallyConsistent: partialRow ? false : (rowCount > 0 ? true : null),
    now: new Date(nowMs),
  });
}

/**
 * Shared PostgreSQL reader producing workspace-scoped ConnectedDataQualitySummary across
 * Integration Center, Ads Reporting, Optimization, Inbox, Customer 360, Copilot & Workforce (Sec 5).
 */
export class PgConnectedDataQualityReader implements ConnectedDataQualityReaderPort {
  constructor(private readonly db: PostgresService) {}

  async queryWorkspace(workspaceId: string): Promise<WorkspaceConnectedDataQualitySnapshot> {
    const nowMs = Date.now();
    const [connRes, adsStatsRes, msgStatsRes] = await Promise.all([
      this.db.query<ConnJobRow>(
        `SELECT sc.id::text, sc.provider, sc.status,
                j.state, j.error_code, j.truncation_reason, j.continuation_cursor, j.finished_at, j.updated_at
           FROM source_connection sc
           LEFT JOIN LATERAL (
             SELECT state, error_code, truncation_reason, continuation_cursor, finished_at, updated_at
               FROM integration_sync_job
              WHERE workspace_id = sc.workspace_id AND connection_id = sc.id
              ORDER BY requested_at DESC, id DESC LIMIT 1
           ) j ON TRUE
          WHERE sc.workspace_id = $1`,
        [workspaceId],
      ),
      this.db.query<{ c: string; latest: string | null }>(
        `SELECT count(*)::text AS c, MAX(period_end)::text AS latest FROM ads_reporting_observation WHERE workspace_id = $1`,
        [workspaceId],
      ),
      this.db.query<{ c: string; latest: Date | string | null; q: string }>(
        `SELECT count(*)::text AS c, MAX(created_at) AS latest,
                count(*) FILTER (WHERE disposition = 'quarantined')::text AS q
           FROM source_receipt WHERE workspace_id = $1`,
        [workspaceId],
      ),
    ]);

    const rows = connRes.rows;
    const adsRows = rows.filter((r) => isAdsProvider(r.provider));
    const msgRows = rows.filter((r) => isMessagingProvider(r.provider));
    const adsCount = Number(adsStatsRes.rows[0]?.c ?? 0);
    const msgCount = Number(msgStatsRes.rows[0]?.c ?? 0);
    const quarantinedCount = Number(msgStatsRes.rows[0]?.q ?? 0);

    const ads = summarizeDomain(adsRows, adsCount, 0, adsStatsRes.rows[0]?.latest ? `${adsStatsRes.rows[0].latest}T00:00:00Z` : null, nowMs);
    const messaging = summarizeDomain(msgRows, msgCount, quarantinedCount, iso(msgStatsRes.rows[0]?.latest), nowMs);
    const overall = summarizeDomain(rows, adsCount + msgCount, quarantinedCount, iso(msgStatsRes.rows[0]?.latest), nowMs);

    const activeConnections = rows.filter((r) => r.status === 'active').length;
    const partialConnections = rows.filter((r) => r.state === 'PARTIAL' || r.state === 'RETRY_SCHEDULED' || r.state === 'FAILED' || r.error_code === 'LEASE_EXPIRED').length;
    const reauthRequiredConnections = rows.filter((r) => r.status !== 'active' || r.state === 'REAUTHORIZATION_REQUIRED').length;

    return Object.freeze({
      workspaceId,
      generatedAt: new Date(nowMs).toISOString(),
      overall,
      ads,
      messaging,
      totals: Object.freeze({ activeConnections, partialConnections, reauthRequiredConnections }),
    });
  }
}
