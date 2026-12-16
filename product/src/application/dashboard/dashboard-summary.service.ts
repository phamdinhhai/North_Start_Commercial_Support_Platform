/**
 * Operational Command Center Dashboard Summary Service.
 *
 * Guardrails:
 * - I-08: Verified revenue is always explicitly `UNKNOWN` with `REQUIRES_CORROBORATED_ORDER_PAYMENT_EVIDENCE`.
 * - I-09 / ADR-006: Workspace and actor come solely from server-resolved `AuthContext`.
 *   `admin` (`owner_admin`) and `manager` aggregate workspace-wide; `sales` and `viewer`
 *   aggregate only Leads, WorkItems, and Attention Obligations they own or are active
 *   handoff/work recipients of (zero cross-rep leakage).
 */

import type { AuthContext, AuthRole } from '../../ports/auth';
import {
  DASHBOARD_CLASSIFICATIONS,
  DASHBOARD_WINDOWS,
  DashboardSummaryError,
  type DashboardClassification,
  type DashboardPersonaView,
  type DashboardSummaryQuery,
  type DashboardSummaryReader,
  type DashboardSummaryResponse,
  type DashboardWindow,
} from '../../ports/dashboard-summary';

const CLASSIFICATION_SET = new Set<string>(DASHBOARD_CLASSIFICATIONS);
const WINDOW_SET = new Set<string>(DASHBOARD_WINDOWS);
const PRIVILEGED_ROLES = new Set<AuthRole>(['admin', 'manager']);
const ALLOWED_ROLES = new Set<AuthRole>(['admin', 'manager', 'sales', 'viewer']);
const CONTROL_CHAR_RE = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/;
const DEFAULT_RECENT_LEADS_LIMIT = 10;

function hasValidIdentity(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= 256 && !CONTROL_CHAR_RE.test(value);
}

function personaViewFor(role: AuthRole): DashboardPersonaView {
  if (role === 'admin') return 'owner_admin';
  if (role === 'manager') return 'manager';
  if (role === 'sales') return 'sales';
  return 'viewer';
}

function computeWindowStartIso(window: DashboardWindow, now: Date): string | null {
  if (window === 'all') return null;
  const days = window === '7d' ? 7 : 30;
  return new Date(now.getTime() - days * 86_400_000).toISOString();
}

function computeUtcDayBounds(now: Date): { readonly startIso: string; readonly endIso: string } {
  const startMs = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return {
    startIso: new Date(startMs).toISOString(),
    endIso: new Date(startMs + 86_400_000).toISOString(),
  };
}

export class DashboardSummaryService {
  constructor(
    private readonly reader: DashboardSummaryReader,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  private authorize(ctx: AuthContext | null | undefined): AuthContext {
    if (!ctx) throw new DashboardSummaryError('UNAUTHORIZED', 401);
    if (!hasValidIdentity(ctx.workspaceId) || !hasValidIdentity(ctx.userId) || !ALLOWED_ROLES.has(ctx.role)) {
      throw new DashboardSummaryError('FORBIDDEN', 403);
    }
    if (ctx.isDemo && !(ctx.role === 'viewer' && ctx.workspaceId.startsWith('demo:'))) {
      throw new DashboardSummaryError('FORBIDDEN', 403);
    }
    return ctx;
  }

  async getSummary(
    ctx: AuthContext | null,
    query: DashboardSummaryQuery = {},
  ): Promise<DashboardSummaryResponse> {
    const actor = this.authorize(ctx);

    const classification = query.classification ?? 'real';
    if (!CLASSIFICATION_SET.has(classification)) {
      throw new DashboardSummaryError('INPUT_INVALID', 400);
    }
    const window = query.window ?? '7d';
    if (!WINDOW_SET.has(window)) {
      throw new DashboardSummaryError('INPUT_INVALID', 400);
    }

    const now = this.clock();
    const nowIso = now.toISOString();
    const windowStartIso = computeWindowStartIso(window as DashboardWindow, now);
    const dayBounds = computeUtcDayBounds(now);
    const scope = PRIVILEGED_ROLES.has(actor.role) ? 'workspace' : 'user';

    const metrics = await this.reader.readSummary({
      workspaceId: actor.workspaceId,
      actorId: actor.userId,
      scope,
      classification: classification as DashboardClassification,
      windowStartIso,
      nowIso,
      startOfTodayUtcIso: dayBounds.startIso,
      endOfTodayUtcIso: dayBounds.endIso,
      recentLeadsLimit: DEFAULT_RECENT_LEADS_LIMIT,
    });

    return {
      classification: classification as DashboardClassification,
      window: window as DashboardWindow,
      personaView: personaViewFor(actor.role),
      generatedAt: nowIso,
      leads: metrics.leads,
      ...(metrics.leadTrend ? { leadTrend: metrics.leadTrend } : {}),
      workItems: metrics.workItems,
      attention: metrics.attention,
      ...(metrics.attentionAvailable !== undefined ? { attentionAvailable: metrics.attentionAvailable } : {}),
      integrations: metrics.integrations,
      revenue: {
        verifiedRevenue: 'UNKNOWN',
        unknownReason: 'REQUIRES_CORROBORATED_ORDER_PAYMENT_EVIDENCE',
      },
      recentLeads: metrics.recentLeads,
      ...(scope === 'workspace' && metrics.managerCockpit ? { managerCockpit: metrics.managerCockpit } : {}),
    };
  }
}
