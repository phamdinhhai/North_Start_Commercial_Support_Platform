/**
 * Operational Command Center Dashboard Summary Ports & Types.
 *
 * Architecture checker rule: ports may import only `domain/*` and sibling `ports/*`.
 * Guardrails:
 * - I-08: Verified revenue stays explicitly `UNKNOWN` until corroborated order/payment evidence exists.
 * - I-09 / ADR-006: Role-scoped aggregation (`admin`/`manager` workspace-wide; `sales`/`viewer` lead-scoped).
 */

export const DASHBOARD_CLASSIFICATIONS = ['real', 'synthetic'] as const;
export type DashboardClassification = (typeof DASHBOARD_CLASSIFICATIONS)[number];

export const DASHBOARD_WINDOWS = ['7d', '30d', 'all'] as const;
export type DashboardWindow = (typeof DASHBOARD_WINDOWS)[number];

export const DASHBOARD_PERSONA_VIEWS = ['owner_admin', 'manager', 'sales', 'viewer'] as const;
export type DashboardPersonaView = (typeof DASHBOARD_PERSONA_VIEWS)[number];

export const DASHBOARD_LEAD_STATUSES = [
  'New',
  'Accepted',
  'Contacting',
  'Follow-up',
  'Won',
  'Lost',
  'Unknown',
] as const;
export type DashboardLeadStatus = (typeof DASHBOARD_LEAD_STATUSES)[number];

export type DashboardSummaryErrorCode =
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'INPUT_INVALID'
  | 'DASHBOARD_UNAVAILABLE';

export class DashboardSummaryError extends Error {
  constructor(
    readonly code: DashboardSummaryErrorCode,
    readonly status: number,
    message?: string,
  ) {
    super(message ?? code);
    this.name = 'DashboardSummaryError';
  }
}

export interface DashboardSummaryQuery {
  readonly classification?: DashboardClassification;
  readonly window?: DashboardWindow;
}

export interface DashboardRecentLead {
  readonly leadId: string;
  readonly displayName: string;
  readonly status: DashboardLeadStatus;
  readonly updatedAt: string;
}

export interface ManagerCockpitCounts {
  readonly unassignedLeads: number;
  readonly pendingAcceptances: number;
  readonly overdueWork: number;
  readonly outcomesWithOpenWork: number;
  readonly incompleteContext: number;
  readonly overdueAttention: number | null;
  readonly attentionReconciliation: number | null;
  readonly degradedSchedules: number;
}

export interface DashboardSummaryMetrics {
  readonly leadTrend?: readonly { readonly date: string; readonly count: number }[];
  readonly managerCockpit?: ManagerCockpitCounts;
  readonly attentionAvailable?: boolean;
  readonly leads: {
    readonly total: number;
    readonly unassigned: number;
    readonly byStatus: Record<DashboardLeadStatus, number>;
  };
  readonly workItems: {
    readonly open: number;
    readonly overdue: number;
    readonly dueToday: number;
    readonly pendingAcceptance: number;
  };
  readonly attention: {
    readonly openObligations: number;
    readonly overdueObligations: number;
  };
  readonly integrations: {
    readonly activeConnections: number;
    readonly activeSchedules: number;
    readonly degradedSchedules: number;
  };
  readonly recentLeads: readonly DashboardRecentLead[];
}

export interface DashboardSummaryRevenue {
  readonly verifiedRevenue: 'UNKNOWN';
  readonly unknownReason: 'REQUIRES_CORROBORATED_ORDER_PAYMENT_EVIDENCE';
}

export interface DashboardSummaryResponse extends DashboardSummaryMetrics {
  readonly classification: DashboardClassification;
  readonly window: DashboardWindow;
  readonly personaView: DashboardPersonaView;
  readonly generatedAt: string;
  readonly revenue: DashboardSummaryRevenue;
}

export interface DashboardSummaryReaderQuery {
  readonly workspaceId: string;
  readonly actorId: string;
  readonly scope: 'workspace' | 'user';
  readonly classification: DashboardClassification;
  readonly windowStartIso: string | null;
  readonly nowIso: string;
  readonly startOfTodayUtcIso: string;
  readonly endOfTodayUtcIso: string;
  readonly recentLeadsLimit: number;
}

export interface DashboardSummaryReader {
  readSummary(query: DashboardSummaryReaderQuery): Promise<DashboardSummaryMetrics>;
}

export function emptyLeadStatusCounts(): Record<DashboardLeadStatus, number> {
  return {
    New: 0,
    Accepted: 0,
    Contacting: 0,
    'Follow-up': 0,
    Won: 0,
    Lost: 0,
    Unknown: 0,
  };
}

export function emptyDashboardSummaryMetrics(): DashboardSummaryMetrics {
  return {
    leads: {
      total: 0,
      unassigned: 0,
      byStatus: emptyLeadStatusCounts(),
    },
    workItems: {
      open: 0,
      overdue: 0,
      dueToday: 0,
      pendingAcceptance: 0,
    },
    attention: {
      openObligations: 0,
      overdueObligations: 0,
    },
    integrations: {
      activeConnections: 0,
      activeSchedules: 0,
      degradedSchedules: 0,
    },
    recentLeads: [],
  };
}

export const DASHBOARD_SUMMARY_READER = Symbol('DASHBOARD_SUMMARY_READER');
