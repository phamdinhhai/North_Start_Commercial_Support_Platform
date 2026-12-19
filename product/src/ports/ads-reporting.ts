export type AdsReportingProvider = 'tiktok-ads' | 'google-ads' | 'meta-ads';
export interface AdsReportingObservationInput {
  readonly workspaceId: string; readonly connectionId: string; readonly provider: AdsReportingProvider;
  readonly credentialVersion: number; readonly nativeResourceId: string; readonly advertiserScope: string;
  readonly periodStart: string; readonly periodEnd: string; readonly accountTimezone: string;
  readonly currency: string; readonly units: string; readonly queryShape: string;
  readonly dimensions: Record<string, unknown>; readonly metrics: Record<string, unknown>;
  readonly contextDigest: Record<string, unknown>; readonly completeness: 'complete'|'partial'|'unknown';
}
export interface AdsReportingObservation extends AdsReportingObservationInput { readonly id: string; readonly observedAt: string; }
export interface AdsReportingProjection extends AdsReportingObservation {
  readonly latestMetrics: Record<string, unknown>;
  readonly revision: number;
  readonly freshness: 'current' | 'unknown';
}
export interface AdsReportingAdmission {
  readonly duplicate: boolean;
  readonly revised: boolean;
  readonly contextConflict: boolean;
}
export interface AdsReportingStore {
  admitReportingRow?(input: AdsReportingObservationInput, nativeDeliveryId: string, provenance: Record<string, unknown>): Promise<AdsReportingAdmission>;
  record(input: AdsReportingObservationInput): Promise<AdsReportingObservation>;
  recordWithDelivery?(input: AdsReportingObservationInput, nativeDeliveryId: string, provenance?: Record<string, unknown>): Promise<AdsReportingObservation>;
  recordDelivery(observationId: string, workspaceId: string, nativeDeliveryId: string, provenance?: Record<string, unknown>): Promise<{ duplicate: boolean }>;
  revise(observationId: string, metrics: Record<string, unknown>, contextDigest: Record<string, unknown>): Promise<{ revision: number; conflict: boolean }>;
  list(workspaceId: string, options?: AdsReportingFilters): Promise<readonly AdsReportingProjection[]>;
}

export type AdsSummaryMetric = number | 'UNKNOWN';

export interface AdsSummaryBucket {
  provider: string;
  currency: string;
  units: string;
  timezone: string;
  queryShape: string;
  level: string;
  period: string;
  rows: number;
  impressions: AdsSummaryMetric;
  clicks: AdsSummaryMetric;
  spend: AdsSummaryMetric;
  ambiguousRows?: number;
}

export interface AdsObservationSummary {
  readonly scope: 'full' | 'bounded_partial';
  readonly summaryCoverage: 'complete' | 'bounded_partial';
  readonly truncated: boolean;
  readonly scannedRows: number;
  readonly totalRows: number;
  readonly buckets: readonly AdsSummaryBucket[];
  readonly dailyBuckets: readonly (AdsSummaryBucket & { readonly date: string })[];
  readonly latestObservedAt: string | null;
  readonly accounts: readonly { readonly id: string; readonly provider: string }[];
  readonly completeness: 'UNKNOWN';
}

export interface AdsReportingPageStore {
  listPage(workspaceId: string, options: AdsReportingFilters & {
    readonly limit: number;
    readonly after?: string;
  }): Promise<{ readonly items: readonly AdsReportingProjection[]; readonly nextCursor: string | null }>;
  summarize?(workspaceId: string, options: AdsReportingFilters): Promise<AdsObservationSummary>;
}

export interface AdsReportingFilters {
  readonly provider?: AdsReportingProvider;
  readonly periodStart?: string;
  readonly periodEnd?: string;
  /** Account and campaign filters are applied before pagination and totals. */
  readonly advertiserScope?: string;
  readonly campaignSearch?: string;
  /** W06-04 Multi-level hierarchy drilldown filters. */
  readonly entityLevel?: 'account' | 'campaign' | 'ad_set' | 'ad_group' | 'ad';
  readonly parentEntityId?: string;
}
