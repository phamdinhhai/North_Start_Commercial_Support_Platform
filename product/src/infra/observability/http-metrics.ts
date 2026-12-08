import type {
  HttpMetricsReader,
  LatencyBucketName,
  LatencyBuckets,
  LatencyHistogramSnapshot,
  MetricsSnapshot,
  SloSummary,
} from '../../ports/http-metrics';

export type {
  HttpMetricsReader,
  LatencyBucketName,
  LatencyBuckets,
  LatencyHistogramSnapshot,
  MetricsSnapshot,
  SloSummary,
} from '../../ports/http-metrics';

/**
 * In-process HTTP counters and bounded latency histogram. Labels are bounded: HTTP method
 * (allowlisted), the registered route TEMPLATE (never the raw URL, IDs or query) and the
 * status code. Unmatched paths collapse into "(unmatched)". A hard series cap protects
 * memory; overflow is counted.
 *
 * Exposure policy: counters are process-wide (cross-tenant aggregates) and strictly operational
 * telemetry (never commercial evidence, zero PII, zero customer/lead data). HTTP exposition via
 * `GET /v1/ops/metrics` is fail-closed by default and gated to explicitly allowlisted platform
 * ops principals (`OBS_METRICS_OPS_ALLOWLIST`), never ordinary workspace roles.
 */
const METHODS = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']);
const INTAKE_ROUTE = /^\/v1\/integration\/(?:enroll|revoke|observations)$/;
const INTAKE_STATUSES = new Set([409, 413, 503]);
export const MAX_SERIES = 256;

const LATENCY_BOUNDS: readonly { readonly key: keyof LatencyBuckets; readonly le: string; readonly estimateMs: number }[] = [
  { key: 'le_50ms', le: '50', estimateMs: 50 },
  { key: 'le_200ms', le: '200', estimateMs: 200 },
  { key: 'le_500ms', le: '500', estimateMs: 500 },
  { key: 'le_1000ms', le: '1000', estimateMs: 1000 },
  { key: 'le_2500ms', le: '2500', estimateMs: 2500 },
  { key: 'gt_2500ms', le: '+Inf', estimateMs: 2501 },
];

function escapeLabelValue(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n');
}

function parseSeriesKey(key: string): { method: string; route: string; status: string } {
  const firstSpace = key.indexOf(' ');
  const lastSpace = key.lastIndexOf(' ');
  if (firstSpace < 0 || lastSpace <= firstSpace) {
    return { method: 'OTHER', route: '(unmatched)', status: '500' };
  }
  return {
    method: key.slice(0, firstSpace),
    route: key.slice(firstSpace + 1, lastSpace),
    status: key.slice(lastSpace + 1),
  };
}

function formatCounterSeries(metricName: string, map: ReadonlyMap<string, number>): string[] {
  const lines: string[] = [];
  for (const [key, count] of map.entries()) {
    const { method, route, status } = parseSeriesKey(key);
    lines.push(
      `${metricName}{method="${escapeLabelValue(method)}",route="${escapeLabelValue(route)}",status="${escapeLabelValue(status)}"} ${count}`,
    );
  }
  return lines;
}

export class HttpMetrics implements HttpMetricsReader {
  private readonly requests = new Map<string, number>();
  private readonly authFailures = new Map<string, number>();
  private readonly intakeRejections = new Map<string, number>();
  private readonly startedAtMs: number;
  private readonly nowMs: () => number;
  private dropped = 0;
  private totalRequestsCount = 0;
  private serverErrorsCount = 0;
  private latencyCount = 0;
  private latencySumMs = 0;
  private readonly latencyBuckets: Record<keyof LatencyBuckets, number> = {
    le_50ms: 0,
    le_200ms: 0,
    le_500ms: 0,
    le_1000ms: 0,
    le_2500ms: 0,
    gt_2500ms: 0,
  };

  constructor(nowMs: () => number = () => Date.now()) {
    this.nowMs = nowMs;
    this.startedAtMs = nowMs();
  }

  record(method: string, route: string, status: number): void {
    const m = METHODS.has(method) ? method : 'OTHER';
    const r = route || '(unmatched)';
    const s = Number.isInteger(status) && status >= 100 && status <= 599 ? status : 500;
    this.totalRequestsCount++;
    if (s >= 500) this.serverErrorsCount++;
    this.increment(this.requests, `${m} ${r} ${s}`);
    if (s === 401 || s === 403) this.increment(this.authFailures, `${m} ${r} ${s}`);
    if (INTAKE_STATUSES.has(s) && INTAKE_ROUTE.test(r)) this.increment(this.intakeRejections, `${m} ${r} ${s}`);
  }

  recordLatency(durationMs: number): void {
    if (typeof durationMs !== 'number' || !Number.isFinite(durationMs) || durationMs < 0) return;
    this.latencyCount++;
    this.latencySumMs += durationMs;
    if (durationMs <= 50) this.latencyBuckets.le_50ms++;
    else if (durationMs <= 200) this.latencyBuckets.le_200ms++;
    else if (durationMs <= 500) this.latencyBuckets.le_500ms++;
    else if (durationMs <= 1000) this.latencyBuckets.le_1000ms++;
    else if (durationMs <= 2500) this.latencyBuckets.le_2500ms++;
    else this.latencyBuckets.gt_2500ms++;
  }

  uptimeSeconds(): number {
    const elapsedMs = Math.max(0, this.nowMs() - this.startedAtMs);
    return Math.round((elapsedMs / 1000) * 1000) / 1000;
  }

  snapshot(): MetricsSnapshot {
    return {
      requests: Object.fromEntries(this.requests),
      authFailures: Object.fromEntries(this.authFailures),
      intakeRejections: Object.fromEntries(this.intakeRejections),
      droppedSeries: this.dropped,
      latency: {
        buckets: { ...this.latencyBuckets },
        count: this.latencyCount,
        sumMs: Math.round(this.latencySumMs * 1000) / 1000,
      },
    };
  }

  sloSummary(): SloSummary {
    const totalRequests = this.totalRequestsCount;
    const serverErrors = this.serverErrorsCount;
    const errorRateRatio = totalRequests === 0 ? 0 : Math.round((serverErrors / totalRequests) * 1_000_000) / 1_000_000;
    const errorRatePercent = totalRequests === 0 ? 0 : Math.round((serverErrors / totalRequests) * 100 * 10_000) / 10_000;
    const { p95Bucket, p95EstimateMs } = this.estimateP95();
    return {
      totalRequests,
      serverErrors,
      errorRateRatio,
      errorRatePercent,
      p95Bucket,
      p95EstimateMs,
      droppedSeries: this.dropped,
    };
  }

  prometheusText(): string {
    const slo = this.sloSummary();
    const lines: string[] = [
      '# HELP north_start_http_requests_total Total HTTP requests by method, route template, and status code.',
      '# TYPE north_start_http_requests_total counter',
      ...formatCounterSeries('north_start_http_requests_total', this.requests),
      '# HELP north_start_http_duration_ms HTTP request latency distribution in milliseconds.',
      '# TYPE north_start_http_duration_ms histogram',
    ];
    let cumulative = 0;
    for (const bound of LATENCY_BOUNDS) {
      cumulative += this.latencyBuckets[bound.key];
      lines.push(`north_start_http_duration_ms_bucket{le="${bound.le}"} ${cumulative}`);
    }
    lines.push(`north_start_http_duration_ms_sum ${Math.round(this.latencySumMs * 1000) / 1000}`);
    lines.push(`north_start_http_duration_ms_count ${this.latencyCount}`);
    lines.push('# HELP north_start_auth_failures_total Total HTTP 401 and 403 authentication or authorization failures.');
    lines.push('# TYPE north_start_auth_failures_total counter');
    lines.push(...formatCounterSeries('north_start_auth_failures_total', this.authFailures));
    lines.push('# HELP north_start_intake_rejections_total Total integration intake 409, 413, and 503 rejections.');
    lines.push('# TYPE north_start_intake_rejections_total counter');
    lines.push(...formatCounterSeries('north_start_intake_rejections_total', this.intakeRejections));
    lines.push('# HELP north_start_slo_error_rate_ratio Ratio of HTTP 5xx responses to total HTTP requests.');
    lines.push('# TYPE north_start_slo_error_rate_ratio gauge');
    lines.push(`north_start_slo_error_rate_ratio ${slo.errorRateRatio}`);
    lines.push('# HELP north_start_uptime_seconds Process uptime in seconds since metrics initialization.');
    lines.push('# TYPE north_start_uptime_seconds gauge');
    lines.push(`north_start_uptime_seconds ${this.uptimeSeconds()}`);
    return `${lines.join('\n')}\n`;
  }

  private estimateP95(): { p95Bucket: LatencyBucketName; p95EstimateMs: number | null } {
    if (this.latencyCount === 0) return { p95Bucket: 'none', p95EstimateMs: null };
    const threshold = this.latencyCount * 0.95;
    let cumulative = 0;
    for (const bound of LATENCY_BOUNDS) {
      cumulative += this.latencyBuckets[bound.key];
      if (cumulative >= threshold) {
        return { p95Bucket: bound.key, p95EstimateMs: bound.estimateMs };
      }
    }
    return { p95Bucket: 'gt_2500ms', p95EstimateMs: 2501 };
  }

  private increment(map: Map<string, number>, key: string): void {
    const current = map.get(key);
    if (current === undefined && map.size >= MAX_SERIES) {
      this.dropped++;
      return;
    }
    map.set(key, (current ?? 0) + 1);
  }
}

let activeHttpMetrics: HttpMetrics | null = null;

/** Binds the process's registered observability metrics instance for read-only ops exposure. */
export function bindActiveHttpMetrics(metrics: HttpMetrics): void {
  activeHttpMetrics = metrics;
}

/** Clears the bound process metrics reference (for isolated test teardown). */
export function resetActiveHttpMetrics(): void {
  activeHttpMetrics = null;
}

/**
 * Returns a live reader delegating to the metrics instance registered via `registerHttpObservability`,
 * falling back to the module-local instance when observability hooks are not mounted.
 */
export function createActiveHttpMetricsReader(fallback: HttpMetrics): HttpMetricsReader {
  const resolve = (): HttpMetrics => activeHttpMetrics ?? fallback;
  return {
    snapshot: () => resolve().snapshot(),
    sloSummary: () => resolve().sloSummary(),
    prometheusText: () => resolve().prometheusText(),
    uptimeSeconds: () => resolve().uptimeSeconds(),
  };
}
