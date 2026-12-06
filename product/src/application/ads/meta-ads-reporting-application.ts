import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { AuthContext } from '../../ports/auth';
import type { HybridFixtureReader } from '../../ports/hybrid-fixture-reader';
import type { AdsReportingObservationInput, AdsReportingStore } from '../../ports/ads-reporting';

export interface MetaAdsAcquisitionInput {
  readonly actor: AuthContext;
  readonly workspaceId: string;
  readonly connectionId: string;
  readonly advertiserScope: string;
  readonly campaignId: string;
  readonly periodStart: string;
  readonly periodEnd: string;
  readonly accountTimezone: string;
  readonly currency: string;
}

/** Application bridge for one authorized, synthetic Meta Ads reporting acquisition. */
export class MetaAdsReportingApplicationService {
  constructor(private readonly reader: HybridFixtureReader, private readonly store: AdsReportingStore) {}

  async acquire(input: MetaAdsAcquisitionInput) {
    const scope = {
      workspaceId: input.workspaceId,
      connectionId: input.connectionId,
      accountId: input.advertiserScope,
      pageId: input.advertiserScope,
      providerSurface: 'meta-ads' as const,
      target: { campaignId: input.campaignId },
    };
    const result = await this.reader.read(scope, async () => input.actor, {
      periodStart: input.periodStart,
      periodEnd: input.periodEnd,
      accountTimezone: input.accountTimezone,
      currency: input.currency,
    });
    const fence = result.credentialFence;
    if (!fence) throw new Error('CREDENTIAL_FENCE_REQUIRED');
    const campaignId = result.native.campaignId;
    const facts = result.facts ?? {};
    if (!campaignId || typeof facts.currency !== 'string' || facts.currency !== input.currency) {
      throw new Error('PROVIDER_RESPONSE_INVALID');
    }
    const bareCampaignId = campaignId.replace(/^fixture-/u, '');
    const campaignName = typeof facts.campaignName === 'string'
      ? facts.campaignName
      : typeof facts.label === 'string' ? facts.label : undefined;
    const dimensions = {
      accountId: input.advertiserScope,
      campaignId: bareCampaignId,
      ...(campaignName ? { campaignName } : {}),
      ...(typeof facts.dateStart === 'string' ? { dateStart: facts.dateStart } : {}),
      ...(typeof facts.dateStop === 'string' ? { dateStop: facts.dateStop } : {}),
    };
    const metrics = {
      impressions: typeof facts.impressions === 'number'
        ? String(facts.impressions)
        : typeof facts.impressions === 'string' ? facts.impressions : null,
      spend: typeof facts.spend === 'string' ? facts.spend : null,
    };
    const contextDigest = {
      provider: 'meta-ads',
      connectionId: input.connectionId,
      advertiserScope: input.advertiserScope,
      periodStart: input.periodStart,
      periodEnd: input.periodEnd,
      accountTimezone: input.accountTimezone,
      timezoneSource: 'caller-supplied',
      currencySource: 'provider-reported',
      queryShape: 'meta-insights.campaign.v1',
      credentialId: fence.credentialId,
      credentialVersion: fence.version,
    };
    const observation: AdsReportingObservationInput = {
      workspaceId: input.workspaceId,
      connectionId: input.connectionId,
      provider: 'meta-ads',
      credentialVersion: fence.version,
      nativeResourceId: `act_${input.advertiserScope.replace(/^act_/u, '')}/campaigns/${bareCampaignId}`,
      advertiserScope: input.advertiserScope,
      periodStart: input.periodStart,
      periodEnd: input.periodEnd,
      accountTimezone: input.accountTimezone,
      currency: facts.currency,
      units: 'currency-major-decimal',
      queryShape: 'meta-insights.campaign.v1',
      dimensions,
      metrics,
      contextDigest,
      completeness: 'unknown',
    };
    const payloadHash = createHash('sha256')
      .update(JSON.stringify({ queryShape: observation.queryShape, currency: facts.currency, accountTimezone: input.accountTimezone, dimensions, metrics }))
      .digest('hex');
    const deliveryId = `meta-ads:${input.connectionId}:${input.advertiserScope}:${bareCampaignId}:${input.periodStart}:${input.periodEnd}:${payloadHash}`;
    const provenance = { provider: 'meta-ads', queryShape: observation.queryShape };
    if (this.store.recordWithDelivery) {
      return this.store.recordWithDelivery(observation, deliveryId, provenance);
    }
    const stored = await this.store.record(observation);
    const delivery = await this.store.recordDelivery(stored.id, input.workspaceId, deliveryId, provenance);
    if (!delivery.duplicate && !isDeepStrictEqual(stored.metrics, observation.metrics)) {
      await this.store.revise(stored.id, observation.metrics, observation.contextDigest);
    }
    return stored;
  }
}
