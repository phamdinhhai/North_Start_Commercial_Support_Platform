import type { SyncCheckpointStore } from './durable-sync';
import type { AdsRecurringSyncObservation } from './google-ads-recurring-sync';
import type { MetaAdsRecurringScope } from './meta-ads-recurring-sync';
import type { ProviderReadCredentialFence } from './provider-credentials';

export interface TikTokAdsRecurringPage {
  readonly currency: string;
  readonly timezone: string;
  readonly nextPage: number | null;
  readonly records: readonly {
    advertiserId: string; campaignId: string; date: string; impressions: string; clicks: string; spend: string;
  }[];
}

export interface ScheduledTikTokAdsTarget {
  readonly streamId: string;
  readonly cadenceMs: number;
  readonly rescanCompleted: true;
  readonly tiktokAds: {
    readonly scope: MetaAdsRecurringScope;
    readonly readPage: (page: number, signal: AbortSignal) =>
      Promise<TikTokAdsRecurringPage & { credentialFence: ProviderReadCredentialFence }>;
    readonly store: SyncCheckpointStore<AdsRecurringSyncObservation>;
    readonly authorizeFetch: () => Promise<void>;
  };
}
