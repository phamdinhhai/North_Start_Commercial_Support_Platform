import type { SyncCheckpointStore, SyncLease } from './durable-sync';
import type { AdsRecurringSyncObservation } from './google-ads-recurring-sync';
import type { ProviderReadCredentialFence } from './provider-credentials';

export interface MetaAdsRecurringScope {
  readonly workspaceId: string;
  readonly connectionId: string;
  readonly advertiserScope: string;
  readonly campaignId: string;
  readonly periodStart: string;
  readonly periodEnd: string;
  readonly accountTimezone: string;
  readonly currency: string;
  readonly queryShape: string;
}

export interface MetaAdsRecurringReadPage {
  readonly records: readonly {
    accountId: string; campaignId?: string; campaignName?: string; dateStart: string; dateStop: string;
    impressions: number; spendDecimal: string; currency: string; timezone: string;
  }[];
  readonly nextCursor: string | null;
  readonly completeness: 'UNKNOWN';
  readonly timezoneSource: 'caller-supplied';
}

export interface ScheduledMetaAdsTarget {
  readonly streamId: string;
  readonly cadenceMs: number;
  readonly rescanCompleted: true;
  readonly metaAds: {
    readonly scope: MetaAdsRecurringScope;
    readonly readPage: (cursor: string | null, signal: AbortSignal, lease: SyncLease) =>
      Promise<MetaAdsRecurringReadPage & { credentialFence: ProviderReadCredentialFence }>;
    readonly store: SyncCheckpointStore<AdsRecurringSyncObservation>;
    readonly authorizeFetch: () => Promise<void>;
  };
}
