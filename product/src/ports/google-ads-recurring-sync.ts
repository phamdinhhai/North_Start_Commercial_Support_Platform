import type { SyncCheckpointStore, SyncLease } from './durable-sync';
import type { AdsReportingObservationInput } from './ads-reporting';
import type { ProviderReadCredentialFence } from './provider-credentials';

export interface GoogleAdsRecurringCampaignRow {
  readonly customerId: string;
  readonly campaignId: string;
  readonly campaignName?: string | null;
  readonly currencyCode: string;
  readonly impressions: string | null;
  readonly clicks: string | null;
  readonly costMicros: string | null;
}

export interface GoogleAdsRecurringPage {
  readonly records: readonly GoogleAdsRecurringCampaignRow[];
  readonly nextCursor: string | null;
  readonly completeness: 'UNKNOWN';
  readonly credentialFence?: ProviderReadCredentialFence;
}

export interface GoogleAdsRecurringReader {
  readPage(
    input: { readonly pageToken?: string; readonly signal: AbortSignal; readonly lease: SyncLease },
  ): Promise<GoogleAdsRecurringPage>;
}

export interface GoogleAdsRecurringSyncTarget {
  readonly workspaceId: string;
  readonly connectionId: string;
  readonly streamId: string;
  readonly advertiserScope: string;
  readonly periodStart: string;
  readonly periodEnd: string;
  readonly accountTimezone: string;
  readonly queryShape: string;
  readonly credentialVersion: number;
  readonly credentialId?: string;
}

export interface AdsRecurringSyncObservation {
  readonly observation: AdsReportingObservationInput;
  readonly nativeDeliveryId: string;
}

export type GoogleAdsRecurringSyncObservation = AdsRecurringSyncObservation;

export interface GoogleAdsRecurringSyncPorts {
  readonly reader: GoogleAdsRecurringReader;
  readonly store: SyncCheckpointStore<GoogleAdsRecurringSyncObservation>;
  readonly authorizeFetch: () => Promise<void>;
}

export interface ScheduledGoogleAdsTarget {
  readonly streamId: string;
  readonly cadenceMs: number;
  readonly rescanCompleted: true;
  readonly googleAds: { readonly target: GoogleAdsRecurringSyncTarget; readonly ports: GoogleAdsRecurringSyncPorts };
}
