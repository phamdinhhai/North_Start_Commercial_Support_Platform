export interface LatencyBuckets {
  readonly le_50ms: number;
  readonly le_200ms: number;
  readonly le_500ms: number;
  readonly le_1000ms: number;
  readonly le_2500ms: number;
  readonly gt_2500ms: number;
}

export interface LatencyHistogramSnapshot {
  readonly buckets: LatencyBuckets;
  readonly count: number;
  readonly sumMs: number;
}

export type LatencyBucketName = keyof LatencyBuckets | 'none';

export interface MetricsSnapshot {
  readonly requests: Record<string, number>;
  readonly authFailures: Record<string, number>;
  readonly intakeRejections: Record<string, number>;
  readonly droppedSeries: number;
  readonly latency: LatencyHistogramSnapshot;
}

export interface SloSummary {
  readonly totalRequests: number;
  readonly serverErrors: number;
  readonly errorRateRatio: number;
  readonly errorRatePercent: number;
  readonly p95Bucket: LatencyBucketName;
  readonly p95EstimateMs: number | null;
  readonly droppedSeries: number;
}

/**
 * Read-only operational telemetry port for process HTTP counters, latency buckets,
 * SLO summary, and Prometheus text exposition. Never commercial evidence.
 */
export interface HttpMetricsReader {
  snapshot(): MetricsSnapshot;
  sloSummary(): SloSummary;
  prometheusText(): string;
  uptimeSeconds(): number;
}

export const HTTP_METRICS_READER = Symbol('HTTP_METRICS_READER');
