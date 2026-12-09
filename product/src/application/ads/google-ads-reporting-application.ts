import type { AuthContext } from '../../ports/auth';
import type { HybridFixtureReader } from '../../ports/hybrid-fixture-reader';
import type { AdsReportingStore } from '../../ports/ads-reporting';
import { GoogleAdsReportingIngestService, type GoogleAdsReportingReader } from './google-ads-reporting-ingest';

export interface GoogleAdsAcquisitionInput {
  readonly actor: AuthContext;
  readonly workspaceId: string;
  readonly connectionId: string;
  readonly advertiserScope: string;
  readonly campaignIds: readonly string[];
  readonly periodStart: string;
  readonly periodEnd: string;
  readonly accountTimezone: string;
  readonly queryShape: string;
}

/** Application bridge for one authorized, synthetic Google Ads reporting acquisition. */
export class GoogleAdsReportingApplicationService {
  constructor(private readonly reader: HybridFixtureReader, private readonly store: AdsReportingStore) {}

  async acquire(input: GoogleAdsAcquisitionInput) {
    if (!Array.isArray(input.campaignIds) || input.campaignIds.length !== 1) {
      throw new Error('INPUT_INVALID');
    }
    const observations = [];
    for (const campaignId of input.campaignIds) {
      const scope = {
        workspaceId: input.workspaceId,
        connectionId: input.connectionId,
        accountId: input.advertiserScope,
        pageId: input.advertiserScope,
        providerSurface: 'google-ads' as const,
        target: { campaignId: `fixture-${campaignId}` },
      };
      const { periodStart, periodEnd, accountTimezone } = input;
      const result = await this.reader.read(scope, async () => input.actor, { periodStart, periodEnd, accountTimezone });
      const fence = result.credentialFence;
      if (!fence) throw new Error('CREDENTIAL_FENCE_REQUIRED');
      const nativeCampaignId = result.native.campaignId?.replace(/^fixture-/u, '');
      const facts = result.facts ?? {};
      const currency = typeof facts.currency === 'string' ? facts.currency : undefined;
      if (result.native.accountId !== input.advertiserScope || nativeCampaignId !== campaignId ||
          facts.periodStart !== periodStart || facts.periodEnd !== periodEnd || facts.timezone !== accountTimezone ||
          !currency) throw new Error('PROVIDER_RESPONSE_INVALID');
      const reader: GoogleAdsReportingReader = {
        async readPage() {
          return {
            records: [{
              customerId: input.advertiserScope,
              campaignId: nativeCampaignId,
              campaignName: typeof facts.campaignName === 'string' ? facts.campaignName : null,
              currencyCode: currency,
              impressions: typeof facts.impressions === 'string' ? facts.impressions : null,
              clicks: typeof facts.clicks === 'string' ? facts.clicks : null,
              costMicros: typeof facts.costMicros === 'string' ? facts.costMicros : null,
            }],
            nextCursor: null,
            completeness: 'UNKNOWN' as const,
          };
        },
      };
      const ingest = new GoogleAdsReportingIngestService(reader, this.store);
      const page = await ingest.ingestPage({
        workspaceId: input.workspaceId,
        connectionId: input.connectionId,
        credentialVersion: fence.version,
        advertiserScope: input.advertiserScope,
        periodStart: input.periodStart,
        periodEnd: input.periodEnd,
        accountTimezone: input.accountTimezone,
        queryShape: input.queryShape,
        contextDigest: {
          provider: 'google-ads',
          connectionId: input.connectionId,
          advertiserScope: input.advertiserScope,
          periodStart: input.periodStart,
          periodEnd: input.periodEnd,
          accountTimezone: input.accountTimezone,
          queryShape: input.queryShape,
          credentialId: fence.credentialId,
          credentialVersion: fence.version,
        },
      });
      observations.push(...page.observations);
    }
    return { observations, completeness: 'UNKNOWN' as const };
  }
}
