import type { AdsReportingObservation, AdsReportingStore } from '../../ports/ads-reporting';
import { createHash } from 'node:crypto';

export interface TikTokAdsReportRow {
  readonly advertiserId: string;
  readonly campaignId: string;
  readonly date: string;
  readonly impressions: string;
  readonly clicks: string;
  readonly spend: string;
}

export interface TikTokAdsAcquisitionInput {
  readonly workspaceId: string;
  readonly connectionId: string;
  readonly credentialVersion: number;
  readonly credentialId: string;
  readonly advertiserScope: string;
  readonly periodStart: string;
  readonly periodEnd: string;
  readonly accountTimezone: string;
  readonly queryShape: string;
}

/** Normalizes one authorized TikTok report row into the shared durable Ads authority. */
export class TikTokAdsReportingApplicationService {
  constructor(private readonly store: AdsReportingStore) {}

  async persist(input: TikTokAdsAcquisitionInput, row: TikTokAdsReportRow): Promise<AdsReportingObservation> {
    if (row.advertiserId !== input.advertiserScope || row.date < input.periodStart || row.date > input.periodEnd) {
      throw new Error('PROVIDER_SCOPE_MISMATCH');
    }
    const metrics = { impressions: row.impressions, clicks: row.clicks, spend: row.spend };
    const dimensions = { advertiserId: row.advertiserId, campaignId: row.campaignId, reportDate: row.date };
    const contextDigest = {
      provider: 'tiktok-ads', connectionId: input.connectionId, advertiserScope: input.advertiserScope,
      periodStart: input.periodStart, periodEnd: input.periodEnd, accountTimezone: input.accountTimezone,
      queryShape: input.queryShape, credentialId: input.credentialId, credentialVersion: input.credentialVersion,
    };
    const observationInput = {
      workspaceId: input.workspaceId, connectionId: input.connectionId, provider: 'tiktok-ads' as const,
      credentialVersion: input.credentialVersion, nativeResourceId: `advertisers/${row.advertiserId}/campaigns/${row.campaignId}`,
      advertiserScope: input.advertiserScope, periodStart: input.periodStart, periodEnd: input.periodEnd,
      accountTimezone: input.accountTimezone, currency: 'UNKNOWN', units: 'currency-major-decimal', queryShape: input.queryShape,
      dimensions, metrics, contextDigest, completeness: 'unknown' as const,
    };
    const deliveryId = `${row.advertiserId}:${row.campaignId}:${row.date}:${createHash('sha256').update(JSON.stringify(metrics)).digest('hex')}`;
    if (this.store.recordWithDelivery) {
      return this.store.recordWithDelivery(observationInput, deliveryId, { provider: 'tiktok-ads', queryShape: input.queryShape });
    }
    const observation = await this.store.record(observationInput);
    const delivery = await this.store.recordDelivery(observation.id, input.workspaceId, deliveryId, { provider: 'tiktok-ads', queryShape: input.queryShape });
    if (!delivery.duplicate) await this.store.revise(observation.id, metrics, contextDigest);
    return observation;
  }
}
