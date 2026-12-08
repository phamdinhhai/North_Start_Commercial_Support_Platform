import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import {
  MetricsController,
  OBS_METRICS_OPS_ALLOWLIST_ENV,
  parseOpsMetricsAllowlist,
  type OpsMetricsJsonResponse,
} from './metrics.controller';
import {
  AUTH_CONTEXT_RESOLVER,
  MEMBERSHIP_STORE,
  type AuthContext,
  type AuthContextResolver,
  type MembershipReader,
  type WorkspaceMembership,
} from '../ports/auth';
import { HTTP_METRICS_READER, type HttpMetricsReader } from '../ports/http-metrics';
import { REQUEST_ANNOTATOR, type RequestAnnotator } from '../ports/request-context';
import { HttpMetrics } from '../infra/observability/http-metrics';
import { registerHttpObservability, type HookHost } from '../infra/observability/http-observability';
import { JsonLogger, resolveLogLevels } from '../infra/observability/json-logger';

const NOW_MS = 1_760_000_000_000;
const PII_EMAIL = 'tran.thi.b@example.com';
const PII_PHONE = '0987654321';

function activeMembership(
  userId: string,
  workspaceId: string,
  baseRole: AuthContext['role'] = 'admin',
  over: Partial<WorkspaceMembership> = {},
): WorkspaceMembership {
  return {
    id: 'mem-1',
    workspaceId,
    userId,
    baseRole,
    status: 'active',
    createdAt: new Date(NOW_MS - 60_000),
    revokedAt: null,
    ...over,
  };
}

describe('MetricsController (unit & policy)', () => {
  let clockMs: number;
  let metrics: HttpMetrics;
  let currentAuth: AuthContext | null;
  let membershipsByUser: Record<string, WorkspaceMembership[]>;
  const annotator: RequestAnnotator = { annotateWorkspace: vi.fn() };
  const authResolver: AuthContextResolver = { resolve: () => currentAuth };
  const membershipReader: MembershipReader = {
    resolveUserId: async () => null,
    listActive: async (userId) => membershipsByUser[userId] ?? [],
  };

  let prevAuthMode: string | undefined;
  let prevAllowlist: string | undefined;

  const makeController = (
    overrideMetrics: HttpMetricsReader = metrics,
    overrideAuth: AuthContextResolver = authResolver,
    overrideMemberships: MembershipReader = membershipReader,
  ) => new MetricsController(overrideMetrics, overrideAuth, overrideMemberships, annotator);

  beforeEach(() => {
    prevAuthMode = process.env.AUTH_MODE;
    prevAllowlist = process.env[OBS_METRICS_OPS_ALLOWLIST_ENV];
    process.env.AUTH_MODE = 'oidc';
    process.env[OBS_METRICS_OPS_ALLOWLIST_ENV] = 'ops-admin-1';

    clockMs = NOW_MS;
    metrics = new HttpMetrics(() => clockMs);
    metrics.record('GET', '/v1/pilot/leads/:id', 200);
    metrics.recordLatency(42);
    metrics.record('POST', '/v1/integration/observations', 409);
    metrics.recordLatency(180);
    metrics.record('GET', '/v1/pilot/leads/:id', 503);
    metrics.recordLatency(1200);
    clockMs = NOW_MS + 12_345;

    currentAuth = { workspaceId: 'ws-ops', userId: 'ops-admin-1', role: 'admin', isDemo: false };
    membershipsByUser = {
      'ops-admin-1': [activeMembership('ops-admin-1', 'ws-ops', 'admin')],
      'ws-admin-1': [activeMembership('ws-admin-1', 'ws-alpha', 'admin')],
      'ws-manager-1': [activeMembership('ws-manager-1', 'ws-alpha', 'manager')],
      'ws-sales-1': [activeMembership('ws-sales-1', 'ws-alpha', 'sales')],
      'ws-viewer-1': [activeMembership('ws-viewer-1', 'ws-alpha', 'viewer')],
    };
    vi.mocked(annotator.annotateWorkspace).mockClear();
  });

  afterEach(() => {
    if (prevAuthMode === undefined) delete process.env.AUTH_MODE;
    else process.env.AUTH_MODE = prevAuthMode;
    if (prevAllowlist === undefined) delete process.env[OBS_METRICS_OPS_ALLOWLIST_ENV];
    else process.env[OBS_METRICS_OPS_ALLOWLIST_ENV] = prevAllowlist;
  });

  it('parses OBS_METRICS_OPS_ALLOWLIST safely', () => {
    expect(parseOpsMetricsAllowlist(undefined).size).toBe(0);
    expect(parseOpsMetricsAllowlist('  ,  ').size).toBe(0);
    expect([...parseOpsMetricsAllowlist(' ops-1, ops-2 ,, ops-1 ')]).toEqual(['ops-1', 'ops-2']);
  });

  it('returns 401 UNAUTHORIZED for unauthenticated requests BEFORE validating query params', async () => {
    currentAuth = null;
    await expect(makeController().getMetrics({}, { format: 'invalid', extra: 'probe' })).rejects.toMatchObject({
      status: 401,
      response: { code: 'UNAUTHORIZED' },
    });
    expect(annotator.annotateWorkspace).not.toHaveBeenCalled();
  });

  it('denies ordinary workspace roles (including workspace admin and manager) when not in ops allowlist, BEFORE query validation', async () => {
    const cases: [string, AuthContext][] = [
      ['ordinary workspace admin', { workspaceId: 'ws-alpha', userId: 'ws-admin-1', role: 'admin', isDemo: false }],
      ['workspace manager', { workspaceId: 'ws-alpha', userId: 'ws-manager-1', role: 'manager', isDemo: false }],
      ['sales', { workspaceId: 'ws-alpha', userId: 'ws-sales-1', role: 'sales', isDemo: false }],
      ['viewer', { workspaceId: 'ws-alpha', userId: 'ws-viewer-1', role: 'viewer', isDemo: false }],
      ['demo admin', { workspaceId: 'demo:x', userId: 'ops-admin-1', role: 'admin', isDemo: true }],
    ];
    for (const [_label, ctx] of cases) {
      currentAuth = ctx;
      await expect(makeController().getMetrics({}, { format: 'bogus' })).rejects.toMatchObject({
        status: 403,
        response: { code: 'FORBIDDEN' },
      });
    }
    expect(annotator.annotateWorkspace).not.toHaveBeenCalled();
  });

  it('fails closed (403) when OBS_METRICS_OPS_ALLOWLIST is unset or empty, even for workspace admin', async () => {
    delete process.env[OBS_METRICS_OPS_ALLOWLIST_ENV];
    await expect(makeController().getMetrics({})).rejects.toMatchObject({
      status: 403,
      response: { code: 'FORBIDDEN' },
    });
  });

  it('denies an allowlisted user whose active membership is revoked, missing, or downgraded from admin', async () => {
    membershipsByUser['ops-admin-1'] = [
      activeMembership('ops-admin-1', 'ws-ops', 'admin', { status: 'revoked', revokedAt: new Date(NOW_MS) }),
    ];
    await expect(makeController().getMetrics({})).rejects.toMatchObject({ status: 403, response: { code: 'FORBIDDEN' } });

    membershipsByUser['ops-admin-1'] = [activeMembership('ops-admin-1', 'ws-ops', 'manager')];
    await expect(makeController().getMetrics({})).rejects.toMatchObject({ status: 403, response: { code: 'FORBIDDEN' } });

    membershipsByUser['ops-admin-1'] = [activeMembership('ops-admin-1', 'ws-other', 'admin')];
    await expect(makeController().getMetrics({})).rejects.toMatchObject({ status: 403, response: { code: 'FORBIDDEN' } });
  });

  it('uses canonical resolveAuthMode(): rejects unknown AUTH_MODE (503) and treats case-insensitive OIDC canonically', async () => {
    process.env.AUTH_MODE = 'OIDC';
    currentAuth = { workspaceId: 'bootstrap', userId: 'bootstrap-admin', role: 'admin', isDemo: false };
    process.env[OBS_METRICS_OPS_ALLOWLIST_ENV] = 'bootstrap-admin';
    // Even if allowlisted, bootstrap-admin has no membership row and AUTH_MODE=OIDC must NOT take the legacy bypass.
    await expect(makeController().getMetrics({})).rejects.toMatchObject({ status: 403, response: { code: 'FORBIDDEN' } });

    process.env.AUTH_MODE = 'bogus-mode';
    await expect(makeController().getMetrics({})).rejects.toMatchObject({
      status: 503,
      response: { code: 'METRICS_UNAVAILABLE' },
    });

    // In legacy mode, bootstrap-admin succeeds ONLY when explicitly allowlisted.
    process.env.AUTH_MODE = 'legacy';
    const res = (await makeController().getMetrics({})) as OpsMetricsJsonResponse;
    expect(res.telemetryOnly).toBe(true);
    expect(res.commercialEvidence).toBe(false);
    expect(annotator.annotateWorkspace).toHaveBeenCalledWith('bootstrap');
  });

  it('returns JSON snapshot + SLO summary with Cache-Control: no-store and annotates workspace for authorized ops admin', async () => {
    const replyHeaders: Record<string, string> = {};
    const reply = { header: (name: string, value: string) => { replyHeaders[name.toLowerCase()] = value; } };

    const body = (await makeController().getMetrics({}, {}, reply)) as OpsMetricsJsonResponse;
    expect(annotator.annotateWorkspace).toHaveBeenCalledWith('ws-ops');
    expect(replyHeaders['cache-control']).toBe('no-store');
    expect(body.telemetryOnly).toBe(true);
    expect(body.commercialEvidence).toBe(false);
    expect(body.uptimeSeconds).toBe(12.345);
    expect(body.slo).toMatchObject({
      totalRequests: 3,
      serverErrors: 1,
      p95Bucket: 'le_2500ms',
      p95EstimateMs: 2500,
      droppedSeries: 0,
    });
    expect(body.http.requests['GET /v1/pilot/leads/:id 200']).toBe(1);
    expect(body.http.intakeRejections['POST /v1/integration/observations 409']).toBe(1);
    expect(body.http.latency.count).toBe(3);
  });

  it('returns Prometheus text exposition via ?format=prometheus or Accept: text/plain', async () => {
    const replyHeaders: Record<string, string> = {};
    const reply = { header: (name: string, value: string) => { replyHeaders[name.toLowerCase()] = value; } };

    const promByQuery = (await makeController().getMetrics({}, { format: 'prometheus' }, reply)) as string;
    expect(replyHeaders['content-type']).toBe('text/plain; version=0.0.4; charset=utf-8');
    expect(promByQuery).toContain('# TYPE north_start_http_requests_total counter');
    expect(promByQuery).toContain('north_start_http_requests_total{method="GET",route="/v1/pilot/leads/:id",status="200"} 1');
    expect(promByQuery).toContain('# TYPE north_start_http_duration_ms histogram');
    expect(promByQuery).toContain('north_start_http_duration_ms_bucket{le="+Inf"} 3');
    expect(promByQuery).toContain('north_start_slo_error_rate_ratio');
    expect(promByQuery).toContain('north_start_uptime_seconds 12.345');

    const promByAccept = (await makeController().getMetrics({ accept: 'text/plain; version=0.0.4' }, {}, reply)) as string;
    expect(promByAccept).toContain('north_start_http_requests_total');

    // Explicit ?format=json overrides Accept: text/plain
    const jsonOverride = (await makeController().getMetrics({ accept: 'text/plain' }, { format: 'json' }, reply)) as OpsMetricsJsonResponse;
    expect(jsonOverride.telemetryOnly).toBe(true);
  });

  it('rejects invalid or extra query parameters with 400 INPUT_INVALID after authorization', async () => {
    await expect(makeController().getMetrics({}, { format: 'xml' })).rejects.toMatchObject({
      status: 400,
      response: { code: 'INPUT_INVALID' },
    });
    await expect(makeController().getMetrics({}, { format: 'json', unknown: '1' })).rejects.toMatchObject({
      status: 400,
      response: { code: 'INPUT_INVALID' },
    });
  });

  it('maps auth resolver, membership store, and metrics reader errors to 503 METRICS_UNAVAILABLE without leaking internals', async () => {
    const throwingAuth: AuthContextResolver = { resolve: () => { throw new Error('secret-dsn-password'); } };
    await expect(makeController(metrics, throwingAuth, membershipReader).getMetrics({})).rejects.toMatchObject({
      status: 503,
      response: { code: 'METRICS_UNAVAILABLE' },
    });

    const throwingMemberships: MembershipReader = {
      resolveUserId: async () => null,
      listActive: async () => { throw new Error('pg-connection-refused'); },
    };
    await expect(makeController(metrics, authResolver, throwingMemberships).getMetrics({})).rejects.toMatchObject({
      status: 503,
      response: { code: 'METRICS_UNAVAILABLE' },
    });

    const throwingMetrics: HttpMetricsReader = {
      snapshot: () => { throw new Error('internal-counter-boom'); },
      sloSummary: () => metrics.sloSummary(),
      prometheusText: () => { throw new Error('prom-boom'); },
      uptimeSeconds: () => 1,
    };
    await expect(makeController(throwingMetrics, authResolver, membershipReader).getMetrics({})).rejects.toMatchObject({
      status: 503,
      response: { code: 'METRICS_UNAVAILABLE' },
    });
    await expect(makeController(throwingMetrics, authResolver, membershipReader).getMetrics({}, { format: 'prometheus' })).rejects.toMatchObject({
      status: 503,
      response: { code: 'METRICS_UNAVAILABLE' },
    });
  });
});

describe('GET /v1/ops/metrics HTTP routing, observability wiring, and zero-PII (Nest + Fastify)', () => {
  let app: NestFastifyApplication;
  const metrics = new HttpMetrics();
  const logLines: string[] = [];
  const logger = new JsonLogger((line) => logLines.push(line), resolveLogLevels('verbose'));
  let prevAuthMode: string | undefined;
  let prevAllowlist: string | undefined;

  const resolver: AuthContextResolver = {
    resolve: (req) => {
      const role = req.headers['x-test-role'] as AuthContext['role'] | undefined;
      if (!role) return null;
      return {
        workspaceId: req.headers['x-test-ws'] ?? 'ws-ops',
        userId: req.headers['x-test-user'] ?? 'ops-admin-1',
        role,
        isDemo: req.headers['x-test-demo'] === 'true',
      };
    },
  };

  const memberships: MembershipReader = {
    resolveUserId: async () => null,
    listActive: async (userId) => {
      if (userId === 'ops-admin-1') return [activeMembership('ops-admin-1', 'ws-ops', 'admin')];
      if (userId === 'ws-admin-1') return [activeMembership('ws-admin-1', 'ws-alpha', 'admin')];
      if (userId === 'ws-manager-1') return [activeMembership('ws-manager-1', 'ws-alpha', 'manager')];
      return [];
    },
  };

  @Module({
    controllers: [MetricsController],
    providers: [
      { provide: HTTP_METRICS_READER, useValue: metrics },
      { provide: AUTH_CONTEXT_RESOLVER, useValue: resolver },
      { provide: MEMBERSHIP_STORE, useValue: memberships },
      { provide: REQUEST_ANNOTATOR, useValue: { annotateWorkspace: () => undefined } },
    ],
  })
  class TestMetricsModule {}

  beforeAll(async () => {
    prevAuthMode = process.env.AUTH_MODE;
    prevAllowlist = process.env[OBS_METRICS_OPS_ALLOWLIST_ENV];
    process.env.AUTH_MODE = 'oidc';
    process.env[OBS_METRICS_OPS_ALLOWLIST_ENV] = 'ops-admin-1';

    app = await NestFactory.create<NestFastifyApplication>(TestMetricsModule, new FastifyAdapter(), { logger: false });
    registerHttpObservability(app.getHttpAdapter().getInstance() as unknown as HookHost, logger, metrics);
    app.setGlobalPrefix('v1', { exclude: ['health', 'health/readiness', 'v1/health', 'v1/health/readiness'] });
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterAll(async () => {
    await app?.close();
    if (prevAuthMode === undefined) delete process.env.AUTH_MODE;
    else process.env.AUTH_MODE = prevAuthMode;
    if (prevAllowlist === undefined) delete process.env[OBS_METRICS_OPS_ALLOWLIST_ENV];
    else process.env[OBS_METRICS_OPS_ALLOWLIST_ENV] = prevAllowlist;
  });

  const inject = (url: string, headers: Record<string, string> = {}) =>
    app.getHttpAdapter().getInstance().inject({ method: 'GET', url, headers });

  it('enforces RBAC + ops allowlist over HTTP and never exposes PII in JSON or Prometheus output', async () => {
    // Trigger an unmatched request carrying PII in path and query
    const piiProbe = await inject(`/v1/unknown/${PII_PHONE}?email=${PII_EMAIL}`);
    expect(piiProbe.statusCode).toBe(404);

    // Unauthenticated -> 401 (even with invalid query)
    expect((await inject('/v1/ops/metrics?format=invalid')).statusCode).toBe(401);

    // Ordinary workspace admin & manager -> 403
    expect((await inject('/v1/ops/metrics', { 'x-test-role': 'admin', 'x-test-user': 'ws-admin-1', 'x-test-ws': 'ws-alpha' })).statusCode).toBe(403);
    expect((await inject('/v1/ops/metrics', { 'x-test-role': 'manager', 'x-test-user': 'ws-manager-1', 'x-test-ws': 'ws-alpha' })).statusCode).toBe(403);

    // Authorized allowlisted ops admin -> 200 JSON
    const jsonRes = await inject('/v1/ops/metrics', { 'x-test-role': 'admin', 'x-test-user': 'ops-admin-1', 'x-test-ws': 'ws-ops' });
    expect(jsonRes.statusCode).toBe(200);
    expect(jsonRes.headers['cache-control']).toBe('no-store');
    const jsonBody = jsonRes.json() as OpsMetricsJsonResponse;
    expect(jsonBody.telemetryOnly).toBe(true);
    expect(jsonBody.commercialEvidence).toBe(false);
    expect(jsonBody.http.requests['GET (unmatched) 404']).toBeGreaterThanOrEqual(1);
    expect(jsonBody.http.authFailures['GET /v1/ops/metrics 401']).toBeGreaterThanOrEqual(1);
    expect(jsonBody.http.authFailures['GET /v1/ops/metrics 403']).toBeGreaterThanOrEqual(2);
    expect(jsonRes.body).not.toContain(PII_EMAIL);
    expect(jsonRes.body).not.toContain(PII_PHONE);

    // Authorized allowlisted ops admin -> 200 Prometheus text
    const promRes = await inject('/v1/ops/metrics?format=prometheus', { 'x-test-role': 'admin', 'x-test-user': 'ops-admin-1', 'x-test-ws': 'ws-ops' });
    expect(promRes.statusCode).toBe(200);
    expect(promRes.headers['cache-control']).toBe('no-store');
    expect(promRes.headers['content-type']).toContain('text/plain');
    expect(promRes.body).toContain('north_start_http_requests_total');
    expect(promRes.body).toContain('north_start_http_duration_ms_bucket{le="+Inf"}');
    expect(promRes.body).not.toContain(PII_EMAIL);
    expect(promRes.body).not.toContain(PII_PHONE);

    // Not exposed without /v1 prefix
    expect((await inject('/ops/metrics', { 'x-test-role': 'admin', 'x-test-user': 'ops-admin-1', 'x-test-ws': 'ws-ops' })).statusCode).toBe(404);
  });
});
