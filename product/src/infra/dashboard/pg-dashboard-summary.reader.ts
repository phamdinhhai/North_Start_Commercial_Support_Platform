import {
  DASHBOARD_LEAD_STATUSES,
  emptyDashboardSummaryMetrics,
  emptyLeadStatusCounts,
  type DashboardLeadStatus,
  type DashboardRecentLead,
  type DashboardSummaryMetrics,
  type DashboardSummaryReader,
  type DashboardSummaryReaderQuery,
} from '../../ports/dashboard-summary';
import type { SqlExecutor } from '../postgres/postgres.service';
import { effectiveLeadNotSupersededSql } from '../source-continuity/effective-lead-projection';

interface DashboardSummaryRow {
  readonly leads_total: number;
  readonly leads_unassigned: number;
  readonly leads_by_status: Record<string, number> | null;
  readonly lead_trend: DashboardSummaryMetrics['leadTrend'];
  readonly work_open: number;
  readonly work_overdue: number;
  readonly work_due_today: number;
  readonly work_pending_acceptance: number;
  readonly attention_open: number;
  readonly attention_overdue: number;
  readonly attention_reconciliation: number;
  readonly incomplete_context: number;
  readonly outcomes_with_open_work: number;
  readonly integrations_active_connections: number;
  readonly integrations_active_schedules: number;
  readonly integrations_degraded_schedules: number;
  readonly recent_leads: readonly DashboardRecentLead[] | null;
}

const ATTENTION_METRICS_SQL = `
  SELECT
    COUNT(*) FILTER (
      WHERE ao.lifecycle_state IN ('OPEN_UNSCHEDULED', 'OPEN_SCHEDULED', 'BREACHING')
    )::int AS open_obligations,
    COUNT(*) FILTER (
      WHERE ao.lifecycle_state = 'BREACHING'
         OR (
           ao.lifecycle_state = 'OPEN_SCHEDULED'
           AND ao.deadline_status = 'COMPUTED'
           AND ao.due_at IS NOT NULL
           AND ao.due_at <= $6::timestamptz
         )
    )::int AS overdue_obligations,
    COUNT(*) FILTER (
      WHERE ao.lifecycle_state IN ('OPEN_UNSCHEDULED', 'OPEN_SCHEDULED', 'BREACHING', 'UNKNOWN')
        AND ao.deadline_status = 'RECONCILIATION_REQUIRED'
    )::int AS reconciliation_required
  FROM attention_obligation ao
  WHERE ao.workspace_id = $1
    AND ao.is_synthetic = $2
    AND ($3::timestamptz IS NULL OR GREATEST(ao.created_at, ao.updated_at) >= $3::timestamptz)
    AND (
      $4 = 'workspace'
      OR (ao.scope_kind = 'lead' AND ao.effective_lead_id IN (SELECT id FROM scoped_leads))
    )`;
const EMPTY_ATTENTION_METRICS_SQL = `
  SELECT 0 AS open_obligations, 0 AS overdue_obligations, 0 AS reconciliation_required`;

function dashboardSummarySql(includeAttention: boolean): string {
  return `
WITH scoped_leads AS (
  SELECT l.id, l.display_name, l.status, l.owner_user_id, l.created_at, l.updated_at
    FROM lead l
    JOIN commercial_envelope e
      ON e.id = l.source_envelope_id
     AND e.workspace_id = l.workspace_id
   WHERE l.workspace_id = $1
     AND e.is_synthetic = $2
     AND ${effectiveLeadNotSupersededSql('l')}
     AND ($3::timestamptz IS NULL OR GREATEST(l.created_at, l.updated_at) >= $3::timestamptz)
     AND (
       $4 = 'workspace'
       OR l.owner_user_id = $5
       OR EXISTS (
         SELECT 1
           FROM pilot_work_item w
          WHERE w.workspace_id = $1
            AND w.lead_id = l.id
            AND w.actor = $5
            AND w.status IN ('proposed', 'accepted', 'open', 'awaiting-external')
            AND NOT EXISTS (
              SELECT 1
                FROM pilot_work_item s
               WHERE s.workspace_id = $1
                 AND s.lead_id = l.id
                 AND s.supersedes_work_id = w.id
            )
       )
       OR (
         (l.owner_user_id IS NULL OR btrim(l.owner_user_id) = '')
         AND EXISTS (
           SELECT 1
             FROM (
               SELECT h.recipient_user_id
                 FROM handoff h
                WHERE h.workspace_id = $1
                  AND h.lead_id = l.id
                ORDER BY h.created_at DESC, h.id DESC
                LIMIT 1
             ) latest_h
            WHERE latest_h.recipient_user_id = $5
         )
       )
     )
),
lead_totals AS (
  SELECT
    COUNT(*)::int AS total,
    COUNT(*) FILTER (WHERE owner_user_id IS NULL OR btrim(owner_user_id) = '')::int AS unassigned
  FROM scoped_leads
),
lead_trend AS (
  SELECT jsonb_agg(jsonb_build_object('date', days.day::date::text, 'count', COALESCE(counts.total, 0))
    ORDER BY days.day) AS points
  FROM generate_series(
    COALESCE($3::timestamptz AT TIME ZONE 'UTC', ($7::timestamptz AT TIME ZONE 'UTC') - interval '29 days')::date::timestamp,
    $7::timestamptz AT TIME ZONE 'UTC',
    interval '1 day'
  ) AS days(day)
  LEFT JOIN (
    SELECT (created_at AT TIME ZONE 'UTC')::date AS day, COUNT(*)::int AS total
    FROM scoped_leads
    WHERE created_at >= COALESCE($3::timestamptz, $7::timestamptz - interval '29 days')
      AND created_at <= $6::timestamptz
    GROUP BY 1
  ) counts ON counts.day = days.day::date
),
lead_status_counts AS (
  SELECT COALESCE(jsonb_object_agg(status, cnt), '{}'::jsonb) AS by_status
  FROM (
    SELECT status, COUNT(*)::int AS cnt
      FROM scoped_leads
     GROUP BY status
  ) s
),
live_work AS (
  SELECT w.lead_id, w.status, w.due_at
    FROM pilot_work_item w
    JOIN scoped_leads sl ON sl.id = w.lead_id
   WHERE w.workspace_id = $1
     AND NOT EXISTS (
       SELECT 1
         FROM pilot_work_item s
        WHERE s.workspace_id = $1
          AND s.lead_id = w.lead_id
          AND s.supersedes_work_id = w.id
     )
     AND ($4 = 'workspace' OR sl.owner_user_id = $5 OR w.actor = $5)
),
work_metrics AS (
  SELECT
    COUNT(*) FILTER (WHERE status IN ('proposed', 'accepted', 'open', 'awaiting-external'))::int AS open,
    COUNT(*) FILTER (
      WHERE status IN ('proposed', 'accepted', 'open', 'awaiting-external')
        AND due_at IS NOT NULL
        AND due_at < $6::timestamptz
    )::int AS overdue,
    COUNT(*) FILTER (
      WHERE status IN ('proposed', 'accepted', 'open', 'awaiting-external')
        AND due_at IS NOT NULL
        AND due_at >= $7::timestamptz
        AND due_at < $8::timestamptz
    )::int AS due_today,
    COUNT(*) FILTER (WHERE status = 'proposed')::int AS pending_acceptance
  FROM live_work
),
manager_metrics AS (
  SELECT
    COUNT(*) FILTER (
      WHERE lower(btrim(COALESCE(c.text, h.context, 'unknown'))) IN
        ('', 'unknown', 'not_applicable', 'not_observed', 'not_requested', 'redacted')
    )::int AS incomplete_context,
    COUNT(*) FILTER (
      WHERE EXISTS (
        SELECT 1 FROM outcome o
        WHERE o.workspace_id = $1 AND o.lead_id = l.id
          AND o.assertion_status = 'claimed'
          AND NOT EXISTS (
            SELECT 1 FROM outcome subsequent
            WHERE subsequent.workspace_id = $1 AND subsequent.lead_id = l.id
              AND subsequent.supersedes_outcome_id = o.id
          )
      )
      AND EXISTS (
        SELECT 1 FROM live_work w
        WHERE w.lead_id = l.id AND w.status IN ('proposed', 'accepted', 'open', 'awaiting-external')
      )
    )::int AS outcomes_with_open_work
  FROM scoped_leads l
  LEFT JOIN LATERAL (
    SELECT text FROM pilot_context_revision c
    WHERE c.workspace_id = $1 AND c.lead_id = l.id
    ORDER BY c.recorded_at DESC, c.id DESC LIMIT 1
  ) c ON true
  LEFT JOIN LATERAL (
    SELECT context FROM handoff h
    WHERE h.workspace_id = $1 AND h.lead_id = l.id
    ORDER BY h.created_at DESC, h.id DESC LIMIT 1
  ) h ON true
  WHERE $4 = 'workspace'
),
attention_metrics AS (${includeAttention ? ATTENTION_METRICS_SQL : EMPTY_ATTENTION_METRICS_SQL}),
integration_metrics AS (
  SELECT
    CASE WHEN $4 = 'workspace' THEN (
      SELECT COUNT(*)::int
        FROM source_connection sc
       WHERE sc.workspace_id = $1
         AND sc.status = 'active'
         AND ((sc.route LIKE '%-synthetic') = $2)
    ) ELSE 0 END AS active_connections,
    CASE WHEN $4 = 'workspace' THEN (
      SELECT COUNT(*)::int
        FROM integration_sync_schedule iss
        JOIN source_connection sc
          ON sc.workspace_id = iss.workspace_id
         AND sc.id = iss.connection_id
       WHERE iss.workspace_id = $1
         AND sc.status = 'active'
         AND ((sc.route LIKE '%-synthetic') = $2)
         AND iss.enabled = true
         AND iss.paused = false
    ) ELSE 0 END AS active_schedules,
    CASE WHEN $4 = 'workspace' THEN (
      SELECT COUNT(*)::int
        FROM integration_sync_schedule iss
        JOIN source_connection sc
          ON sc.workspace_id = iss.workspace_id
         AND sc.id = iss.connection_id
       WHERE iss.workspace_id = $1
         AND sc.status = 'active'
         AND ((sc.route LIKE '%-synthetic') = $2)
         AND (iss.paused = true OR iss.consecutive_failures > 0)
    ) ELSE 0 END AS degraded_schedules
),
recent_leads AS (
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'leadId', r.id::text,
        'displayName', r.display_name,
        'status', r.status,
        'updatedAt', to_char(r.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
      )
      ORDER BY r.updated_at DESC, r.id ASC
    ),
    '[]'::jsonb
  ) AS items
  FROM (
    SELECT id, display_name, status, updated_at
      FROM scoped_leads
     ORDER BY updated_at DESC, id ASC
     LIMIT $9
  ) r
)
SELECT
  lt.total AS leads_total,
  lt.unassigned AS leads_unassigned,
  lsc.by_status AS leads_by_status,
  ltd.points AS lead_trend,
  wm.open AS work_open,
  wm.overdue AS work_overdue,
  wm.due_today AS work_due_today,
  wm.pending_acceptance AS work_pending_acceptance,
  am.open_obligations AS attention_open,
  am.overdue_obligations AS attention_overdue,
  am.reconciliation_required AS attention_reconciliation,
  mm.incomplete_context,
  mm.outcomes_with_open_work,
  im.active_connections AS integrations_active_connections,
  im.active_schedules AS integrations_active_schedules,
  im.degraded_schedules AS integrations_degraded_schedules,
  rl.items AS recent_leads
FROM lead_totals lt
CROSS JOIN lead_status_counts lsc
CROSS JOIN lead_trend ltd
CROSS JOIN work_metrics wm
CROSS JOIN manager_metrics mm
CROSS JOIN attention_metrics am
CROSS JOIN integration_metrics im
CROSS JOIN recent_leads rl`;
}

const STATUS_SET = new Set<string>(DASHBOARD_LEAD_STATUSES);

function normalizeByStatus(raw: Record<string, number> | null): Record<DashboardLeadStatus, number> {
  const counts = emptyLeadStatusCounts();
  if (!raw || typeof raw !== 'object') return counts;
  for (const [key, value] of Object.entries(raw)) {
    if (STATUS_SET.has(key)) {
      counts[key as DashboardLeadStatus] = Number(value) || 0;
    }
  }
  return counts;
}

function normalizeRecentLeads(raw: readonly DashboardRecentLead[] | null): readonly DashboardRecentLead[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((item) => ({
    leadId: String(item.leadId),
    displayName: String(item.displayName),
    status: STATUS_SET.has(item.status) ? item.status : 'Unknown',
    updatedAt: String(item.updatedAt),
  }));
}

/**
 * PostgreSQL single-snapshot reader for role-scoped command center summary.
 * Enforces workspace isolation and I-09 rep scoping directly in SQL.
 */
export class PgDashboardSummaryReader implements DashboardSummaryReader {
  constructor(
    private readonly db: SqlExecutor,
    private readonly attentionAllowed: (workspaceId: string) => boolean = () => false,
  ) {}

  async readSummary(query: DashboardSummaryReaderQuery): Promise<DashboardSummaryMetrics> {
    const includeAttention = this.attentionAllowed(query.workspaceId);
    const res = await this.db.query<DashboardSummaryRow>(dashboardSummarySql(includeAttention), [
      query.workspaceId,
      query.classification === 'synthetic',
      query.windowStartIso,
      query.scope,
      query.actorId,
      query.nowIso,
      query.startOfTodayUtcIso,
      query.endOfTodayUtcIso,
      query.recentLeadsLimit,
    ]);
    const row = res.rows[0];
    if (!row) return emptyDashboardSummaryMetrics();
    return {
      leads: {
        total: Number(row.leads_total) || 0,
        unassigned: Number(row.leads_unassigned) || 0,
        byStatus: normalizeByStatus(row.leads_by_status),
      },
      workItems: {
        open: Number(row.work_open) || 0,
        overdue: Number(row.work_overdue) || 0,
        dueToday: Number(row.work_due_today) || 0,
        pendingAcceptance: Number(row.work_pending_acceptance) || 0,
      },
      attentionAvailable: includeAttention,
      attention: {
        openObligations: Number(row.attention_open) || 0,
        overdueObligations: Number(row.attention_overdue) || 0,
      },
      integrations: {
        activeConnections: Number(row.integrations_active_connections) || 0,
        activeSchedules: Number(row.integrations_active_schedules) || 0,
        degradedSchedules: Number(row.integrations_degraded_schedules) || 0,
      },
      recentLeads: normalizeRecentLeads(row.recent_leads),
      leadTrend: row.lead_trend,
      ...(query.scope === 'workspace' ? { managerCockpit: {
        unassignedLeads: Number(row.leads_unassigned) || 0,
        pendingAcceptances: Number(row.work_pending_acceptance) || 0,
        overdueWork: Number(row.work_overdue) || 0,
        outcomesWithOpenWork: Number(row.outcomes_with_open_work) || 0,
        incompleteContext: Number(row.incomplete_context) || 0,
        overdueAttention: includeAttention ? Number(row.attention_overdue) || 0 : null,
        attentionReconciliation: includeAttention ? Number(row.attention_reconciliation) || 0 : null,
        degradedSchedules: Number(row.integrations_degraded_schedules) || 0,
      } } : {}),
    };
  }
}

/**
 * Safe DB-less fallback reader for local/test NestJS runs without PostgreSQL.
 * Never fabricates leads, work items, obligations, or revenue.
 */
export class InMemoryDashboardSummaryReader implements DashboardSummaryReader {
  async readSummary(_query: DashboardSummaryReaderQuery): Promise<DashboardSummaryMetrics> {
    return emptyDashboardSummaryMetrics();
  }
}
