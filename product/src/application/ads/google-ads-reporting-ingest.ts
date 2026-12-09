import type { AdsReportingObservation, AdsReportingObservationInput, AdsReportingStore } from '../../ports/ads-reporting';
import { isDeepStrictEqual } from 'node:util';
import { createHash } from 'node:crypto';

export interface GoogleAdsReportingRow {
  readonly customerId: string;
  readonly campaignId: string;
  readonly campaignName?: string | null;
  readonly currencyCode: string;
  readonly impressions: string | null;
  readonly clicks: string | null;
  readonly costMicros: string | null;
}

export interface GoogleAdsReportingReader {
  readPage(input?: { readonly pageToken?: string }): Promise<{
    readonly records: readonly GoogleAdsReportingRow[];
    readonly nextCursor: string | null;
    readonly completeness: 'UNKNOWN';
  }>;
}

export interface GoogleAdsReportingIngestInput {
  readonly workspaceId: string;
  readonly connectionId: string;
  readonly credentialVersion: number;
  readonly advertiserScope: string;
  readonly periodStart: string;
  readonly periodEnd: string;
  readonly accountTimezone: string;
  readonly queryShape: string;
  readonly contextDigest: Record<string, unknown>;
}

export interface GoogleAdsReportingIngestResult {
  readonly observations: readonly AdsReportingObservation[];
  readonly nextCursor: string | null;
  readonly completeness: 'UNKNOWN';
}

/** Reads one authorized synthetic Google Ads page and persists typed observations. */
export class GoogleAdsReportingIngestService {
  constructor(private readonly reader: GoogleAdsReportingReader, private readonly store: AdsReportingStore) {}

  async ingestPage(input: GoogleAdsReportingIngestInput, pageToken?: string): Promise<GoogleAdsReportingIngestResult> {
    const page = await this.reader.readPage(pageToken === undefined ? undefined : { pageToken });
    const observations: AdsReportingObservation[] = [];
    for (const row of page.records) {
      const observationInput: AdsReportingObservationInput = {
        workspaceId: input.workspaceId,
        connectionId: input.connectionId,
        provider: 'google-ads',
        credentialVersion: input.credentialVersion,
        nativeResourceId: `customers/${row.customerId}/campaigns/${row.campaignId}`,
        advertiserScope: input.advertiserScope,
        periodStart: input.periodStart,
        periodEnd: input.periodEnd,
        accountTimezone: input.accountTimezone,
        currency: row.currencyCode,
        units: 'micros',
        queryShape: input.queryShape,
        dimensions: { customerId: row.customerId, campaignId: row.campaignId, ...(typeof row.campaignName === 'string' ? { campaignName: row.campaignName } : {}) },
        metrics: { impressions: row.impressions, clicks: row.clicks, costMicros: row.costMicros },
        contextDigest: input.contextDigest,
        completeness: page.completeness.toLowerCase() as 'unknown',
      };
      const payloadHash = createHash('sha256')
        .update(JSON.stringify({ queryShape: input.queryShape, currency: row.currencyCode, accountTimezone: input.accountTimezone, dimensions: observationInput.dimensions, metrics: observationInput.metrics }))
        .digest('hex');
      const deliveryId = `google-ads:${input.connectionId}:${input.advertiserScope}:${row.customerId}:${row.campaignId}:${input.periodStart}:${input.periodEnd}:${payloadHash}`;
      if (this.store.recordWithDelivery) {
        const observation = await this.store.recordWithDelivery(observationInput, deliveryId, { provider: 'google-ads', queryShape: input.queryShape });
        observations.push(observation);
        continue;
      }
      const observation = await this.store.record(observationInput);
      const delivery = await this.store.recordDelivery(observation.id, input.workspaceId, deliveryId,
        { provider: 'google-ads', queryShape: input.queryShape });
      if (delivery.duplicate) {
        observations.push(observation);
        continue;
      }
      if (!isDeepStrictEqual(observation.metrics, observationInput.metrics)) {
        await this.store.revise(observation.id, observationInput.metrics, observationInput.contextDigest);
      }
      observations.push(observation);
    }
    return { observations, nextCursor: page.nextCursor, completeness: page.completeness };
  }
}
