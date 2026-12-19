export type AdsReportingProvider = 'tiktok-ads' | 'google-ads' | 'meta-ads';
export type AdsDataOrigin = 'live' | 'synthetic' | 'imported' | 'unknown';
export type AdsDataOriginFilter = AdsDataOrigin | 'all';
export type AdsMetadataEntityLevel = 'account' | 'campaign' | 'ad_set' | 'adgroup' | 'ad' | 'creative';
export type AdsFilterEntityLevel = 'account' | 'campaign' | 'ad_set' | 'ad_group' | 'adgroup' | 'ad';

export interface AdsReportingObservationInput {
  readonly workspaceId: string;
  readonly connectionId: string;
  readonly provider: AdsReportingProvider;
  readonly credentialVersion: number;
  readonly nativeResourceId: string;
  readonly advertiserScope: string;
  readonly periodStart: string;
  readonly periodEnd: string;
  readonly accountTimezone: string;
  readonly currency: string;
  readonly units: string;
  readonly queryShape: string;
  readonly dimensions: Record<string, unknown>;
  readonly metrics: Record<string, unknown>;
  readonly contextDigest: Record<string, unknown>;
  readonly completeness: 'complete' | 'partial' | 'unknown';
  readonly dataOrigin?: AdsDataOrigin;
}

export interface AdsReportingObservation extends AdsReportingObservationInput {
  readonly id: string;
  readonly observedAt: string;
}

export interface AdsResolvedMetadata {
  readonly entityName: string | null;
  readonly campaignName: string | null;
  readonly campaignStatus: string | null;
  readonly objective: string | null;
  readonly campaignType: string | null;
  readonly parentEntityId: string | null;
}

export interface AdsReportingProjection extends AdsReportingObservation {
  readonly latestMetrics: Record<string, unknown>;
  readonly revision: number;
  readonly freshness: 'current' | 'unknown';
  readonly dataOrigin?: AdsDataOrigin;
  readonly provenance?: Record<string, unknown> | null;
  readonly resolvedMetadata?: AdsResolvedMetadata | null;
}

export interface AdsReportingAdmission {
  readonly duplicate: boolean;
  readonly revised: boolean;
  readonly contextConflict: boolean;
}

export interface AdsEntityMetadataInput {
  readonly workspaceId: string;
  readonly provider: AdsReportingProvider;
  readonly advertiserScope: string;
  readonly entityLevel: AdsMetadataEntityLevel;
  readonly entityId: string;
  readonly nativeResourceId?: string | null;
  readonly parentEntityId?: string | null;
  readonly campaignId?: string | null;
  readonly entityName?: string | null;
  readonly status?: string | null;
  readonly objective?: string | null;
  readonly campaignType?: string | null;
  readonly currency?: string | null;
  readonly accountTimezone?: string | null;
  readonly sourceUpdatedAt?: string | null;
}

export interface AdsReportingStore {
  admitReportingRow?(input: AdsReportingObservationInput, nativeDeliveryId: string, provenance: Record<string, unknown>): Promise<AdsReportingAdmission>;
  record(input: AdsReportingObservationInput): Promise<AdsReportingObservation>;
  recordWithDelivery?(input: AdsReportingObservationInput, nativeDeliveryId: string, provenance?: Record<string, unknown>): Promise<AdsReportingObservation>;
  recordDelivery(observationId: string, workspaceId: string, nativeDeliveryId: string, provenance?: Record<string, unknown>): Promise<{ duplicate: boolean }>;
  revise(observationId: string, metrics: Record<string, unknown>, contextDigest: Record<string, unknown>): Promise<{ revision: number; conflict: boolean }>;
  list(workspaceId: string, options?: AdsReportingFilters): Promise<readonly AdsReportingProjection[]>;
  upsertEntityMetadata?(entries: readonly AdsEntityMetadataInput[]): Promise<number>;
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
  dataOrigin?: AdsDataOrigin;
  rows: number;
  distinctEntities?: number;
  impressions: AdsSummaryMetric;
  clicks: AdsSummaryMetric;
  spend: AdsSummaryMetric;
  leads?: AdsSummaryMetric;
  conversions?: AdsSummaryMetric;
  conversionValue?: AdsSummaryMetric;
  ambiguousRows?: number;
  duplicatePeriodsResolved?: number;
  missingSpendRows?: number;
  missingMetricRows?: number;
  nonAdditiveMetricsSkipped?: readonly string[];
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

export type AdsReportingEntitiesSortBy = 'spend' | 'impressions' | 'clicks' | 'leads' | 'periodEnd';

export interface AdsReportingEntitiesFilters extends AdsReportingFilters {
  readonly currency?: string;
  readonly timezone?: string;
  readonly queryShape?: string;
  readonly sortBy?: AdsReportingEntitiesSortBy;
  readonly sortDir?: 'asc' | 'desc';
  readonly limit?: number;
  readonly offset?: number;
}

export interface AdsReportingEntityRow {
  readonly provider: AdsReportingProvider;
  readonly advertiserScope: string;
  readonly entityLevel: string;
  readonly entityId: string;
  readonly nativeResourceId: string;
  readonly parentEntityId: string | null;
  readonly campaignId: string | null;
  readonly displayName: string | null;
  readonly metadataStatus: 'resolved' | 'unresolved';
  readonly status: string | null;
  readonly objective: string | null;
  readonly currency: string;
  readonly accountTimezone: string;
  readonly units: string;
  readonly queryShape: string;
  readonly dataOrigin: AdsDataOrigin;
  readonly dayCount: number;
  readonly minPeriodStart: string;
  readonly maxPeriodEnd: string;
  readonly spend: number | null;
  readonly exactSingleDaySpend?: string | null;
  readonly impressions: number | null;
  readonly clicks: number | null;
  readonly linkClicks: number | null;
  readonly leads: number | null;
  readonly messagingStarted: number | null;
  readonly conversions: number | null;
  readonly conversionValue: number | null;
  readonly engagements: number | null;
  readonly videoViews: number | null;
  readonly ctr: number | null;
  readonly cpc: number | null;
  readonly cpm: number | null;
  readonly cpl: number | null;
  readonly roas: number | null;
  readonly reach: number | null;
  readonly frequency: number | null;
  readonly nonAdditiveMetricsSkipped: readonly string[];
}

export interface AdsReportingEntitiesPage {
  readonly items: readonly AdsReportingEntityRow[];
  readonly totalEntities: number;
  readonly totalObservations: number;
  readonly limit: number;
  readonly offset: number;
  readonly nextOffset: number | null;
  readonly attribution: 'UNKNOWN';
  readonly revenue: 'UNKNOWN';
}

export interface AdsReportingPageStore {
  listPage(workspaceId: string, options: AdsReportingFilters & {
    readonly limit: number;
    readonly after?: string;
  }): Promise<{ readonly items: readonly AdsReportingProjection[]; readonly nextCursor: string | null }>;
  summarize?(workspaceId: string, options: AdsReportingFilters): Promise<AdsObservationSummary>;
  listEntitiesPage?(workspaceId: string, options?: AdsReportingEntitiesFilters): Promise<AdsReportingEntitiesPage>;
}

export interface AdsReportingFilters {
  readonly provider?: AdsReportingProvider;
  readonly periodStart?: string;
  readonly periodEnd?: string;
  /** Account and campaign filters are applied before pagination and totals. */
  readonly advertiserScope?: string;
  readonly campaignSearch?: string;
  /** W06-04 Multi-level hierarchy drilldown filters. */
  readonly entityLevel?: AdsFilterEntityLevel;
  readonly parentEntityId?: string;
  readonly dataOrigin?: AdsDataOriginFilter;
}
