import { Controller, Get, Header, Headers, HttpException, Inject, Optional, Query, Res } from '@nestjs/common';
import {
  AUTH_CONTEXT_RESOLVER,
  MEMBERSHIP_STORE,
  type AuthContext,
  type AuthContextResolver,
  type AuthMode,
  type AuthRole,
  type MembershipReader,
} from '../ports/auth';
import {
  HTTP_METRICS_READER,
  type HttpMetricsReader,
  type MetricsSnapshot,
  type SloSummary,
} from '../ports/http-metrics';
import { REQUEST_ANNOTATOR, type RequestAnnotator } from '../ports/request-context';
import { resolveAuthMode } from '../infra/auth/oidc-config';

const OPS_REQUIRED_ROLES: ReadonlySet<AuthRole> = new Set(['admin']);
const ALLOWED_FORMATS = new Set(['json', 'prometheus']);
const ALLOWED_QUERY_KEYS = new Set(['format']);

/**
 * Env var listing internal platform user IDs (comma-separated) permitted to scrape process-wide
 * cross-workspace operational metrics via `GET /v1/ops/metrics`.
 *
 * Empty / unset = fail closed (403) for all ordinary workspace principals, including workspace
 * `admin` and `manager` roles, because process counters aggregate traffic across workspaces.
 * Does not invent any new role (ADR-006 / PM-1); uses existing `admin` role + explicit ops gate.
 */
export const OBS_METRICS_OPS_ALLOWLIST_ENV = 'OBS_METRICS_OPS_ALLOWLIST';

type RequestHeaders = Record<string, string | undefined>;
type HeaderSetter = { header(name: string, value: string): unknown };

export interface OpsMetricsJsonResponse {
  readonly telemetryOnly: true;
  readonly commercialEvidence: false;
  readonly generatedAt: string;
  readonly uptimeSeconds: number;
  readonly slo: SloSummary;
  readonly http: MetricsSnapshot;
}

/** Parses `OBS_METRICS_OPS_ALLOWLIST` into a bounded set of non-empty principal user IDs. */
export function parseOpsMetricsAllowlist(raw: string | undefined): ReadonlySet<string> {
  if (!raw || typeof raw !== 'string') return new Set();
  const entries = raw
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0 && entry.length <= 128);
  return new Set(entries);
}

/**
 * Operational SLO & Prometheus Metrics Endpoint (`GET /v1/ops/metrics`).
 *
 * Guardrails:
 * - Strictly operational telemetry (`telemetryOnly: true, commercialEvidence: false`); zero PII,
 *   zero customer/lead records.
 * - Process-wide metrics are cross-workspace aggregates: ordinary workspace roles (`admin`,
 *   `manager`, `sales`, `viewer`, demo) are DENIED by default.
 * - Requires authenticated `admin` verified through `AUTH_CONTEXT_RESOLVER`, active server-side
 *   workspace membership via `MEMBERSHIP_STORE` (in OIDC mode, or non-bootstrap legacy), AND
 *   explicit inclusion in `OBS_METRICS_OPS_ALLOWLIST` (including legacy `bootstrap-admin` when
 *   `AUTH_MODE` is legacy — fail closed unless explicitly allowlisted).
 * - Authorizes BEFORE validating query parameters so unauthenticated/unauthorized callers cannot
 *   probe query parsing.
 * - Always sends `Cache-Control: no-store`.
 */
@Controller('ops')
export class MetricsController {
  constructor(
    @Inject(HTTP_METRICS_READER) private readonly metrics: HttpMetricsReader,
    @Inject(AUTH_CONTEXT_RESOLVER) private readonly auth: AuthContextResolver,
    @Inject(MEMBERSHIP_STORE) private readonly memberships: MembershipReader,
    @Optional() @Inject(REQUEST_ANNOTATOR) private readonly annotator?: RequestAnnotator,
  ) {}

  @Get('metrics')
  @Header('Cache-Control', 'no-store')
  async getMetrics(
    @Headers() headers: RequestHeaders,
    @Query() query: Record<string, unknown> = {},
    @Res({ passthrough: true }) reply?: HeaderSetter,
  ): Promise<OpsMetricsJsonResponse | string> {
    reply?.header('Cache-Control', 'no-store');
    const ctx = await this.authorize(headers);
    this.annotator?.annotateWorkspace(ctx.workspaceId);
    const format = this.parseFormat(query);

    const accept = (headers['accept'] ?? headers['Accept'] ?? '').toLowerCase();
    const wantsPrometheus = format === 'prometheus' || (format !== 'json' && accept.includes('text/plain'));
    try {
      if (wantsPrometheus) {
        reply?.header('Content-Type', 'text/plain; version=0.0.4; charset=utf-8');
        return this.metrics.prometheusText();
      }

      return {
        telemetryOnly: true,
        commercialEvidence: false,
        generatedAt: new Date().toISOString(),
        uptimeSeconds: this.metrics.uptimeSeconds(),
        slo: this.metrics.sloSummary(),
        http: this.metrics.snapshot(),
      };
    } catch {
      throw new HttpException({ code: 'METRICS_UNAVAILABLE' }, 503);
    }
  }

  private parseFormat(query: Record<string, unknown>): 'json' | 'prometheus' | undefined {
    if (!query || typeof query !== 'object' || Array.isArray(query)) {
      throw new HttpException({ code: 'INPUT_INVALID' }, 400);
    }
    for (const [key, value] of Object.entries(query)) {
      if (!ALLOWED_QUERY_KEYS.has(key) || typeof value !== 'string') {
        throw new HttpException({ code: 'INPUT_INVALID' }, 400);
      }
    }
    const raw = query.format;
    if (raw === undefined || raw === '') return undefined;
    if (typeof raw !== 'string') throw new HttpException({ code: 'INPUT_INVALID' }, 400);
    const normalized = raw.trim().toLowerCase();
    if (!ALLOWED_FORMATS.has(normalized)) {
      throw new HttpException({ code: 'INPUT_INVALID' }, 400);
    }
    return normalized as 'json' | 'prometheus';
  }

  private async authorize(headers: RequestHeaders): Promise<AuthContext> {
    let ctx: AuthContext | null;
    try {
      ctx = this.auth.resolve({ headers });
    } catch {
      throw new HttpException({ code: 'METRICS_UNAVAILABLE' }, 503);
    }
    if (!ctx || typeof ctx.workspaceId !== 'string' || !ctx.workspaceId.trim() || typeof ctx.userId !== 'string' || !ctx.userId.trim()) {
      throw new HttpException({ code: 'UNAUTHORIZED' }, 401);
    }
    if (ctx.isDemo || !OPS_REQUIRED_ROLES.has(ctx.role)) {
      throw new HttpException({ code: 'FORBIDDEN' }, 403);
    }

    let authMode: AuthMode;
    try {
      authMode = resolveAuthMode(process.env);
    } catch {
      // Unknown AUTH_MODE fails closed as unavailable/misconfigured.
      throw new HttpException({ code: 'METRICS_UNAVAILABLE' }, 503);
    }

    const allowlist = parseOpsMetricsAllowlist(process.env[OBS_METRICS_OPS_ALLOWLIST_ENV]);
    if (!allowlist.has(ctx.userId)) {
      throw new HttpException({ code: 'FORBIDDEN' }, 403);
    }

    // Legacy bootstrap admin token (only reachable in legacy AUTH_MODE) has no membership row,
    // and still requires explicit inclusion in OBS_METRICS_OPS_ALLOWLIST above.
    const isLegacyBootstrapAdmin =
      authMode === 'legacy' &&
      ctx.workspaceId === 'bootstrap' &&
      ctx.userId === 'bootstrap-admin' &&
      ctx.role === 'admin';
    if (isLegacyBootstrapAdmin) {
      return ctx;
    }

    let activeMemberships;
    try {
      activeMemberships = await this.memberships.listActive(ctx.userId);
    } catch {
      throw new HttpException({ code: 'METRICS_UNAVAILABLE' }, 503);
    }

    const authorized = activeMemberships.some(
      (membership) =>
        membership.workspaceId === ctx.workspaceId &&
        membership.status === 'active' &&
        membership.revokedAt === null &&
        OPS_REQUIRED_ROLES.has(membership.baseRole),
    );
    if (!authorized) {
      throw new HttpException({ code: 'FORBIDDEN' }, 403);
    }
    return ctx;
  }
}
