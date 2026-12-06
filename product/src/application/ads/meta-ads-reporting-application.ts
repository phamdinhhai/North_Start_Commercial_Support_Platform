import type { AuthContext } from '../../ports/auth';
import type { HybridFixtureReader } from '../../ports/hybrid-fixture-reader';
import type { AdsReportingStore } from '../../ports/ads-reporting';
import { createHash } from 'node:crypto';
export interface MetaAdsAcquisitionInput { readonly actor: AuthContext; readonly workspaceId: string; readonly connectionId: string; readonly advertiserScope: string; readonly campaignId: string; readonly periodStart: string; readonly periodEnd: string; readonly accountTimezone: string; readonly currency: string; }
export class MetaAdsReportingApplicationService {
  constructor(private readonly reader: HybridFixtureReader, private readonly store: AdsReportingStore) {}
  async acquire(input: MetaAdsAcquisitionInput) {
    const result = await this.reader.read({ workspaceId: input.workspaceId, connectionId: input.connectionId, accountId: input.advertiserScope, pageId: input.advertiserScope, providerSurface: 'meta-ads', target: { campaignId: input.campaignId } }, async () => input.actor);
    const fence = result.credentialFence; if (!fence) throw new Error('CREDENTIAL_FENCE_REQUIRED');
    const campaignId = result.native.campaignId; const facts = result.facts ?? {};
    if (!campaignId || typeof facts.currency !== 'string') throw new Error('PROVIDER_RESPONSE_INVALID');
    const dimensions = { customerId: input.advertiserScope, campaignId: campaignId.replace(/^fixture-/u, ''), ...(typeof facts.dateStart === 'string' ? { dateStart: facts.dateStart } : {}), ...(typeof facts.dateStop === 'string' ? { dateStop: facts.dateStop } : {}) };
    const metrics = { impressions: typeof facts.impressions === 'number' ? String(facts.impressions) : null, spend: typeof facts.spend === 'string' ? facts.spend : null };
    const observation = { workspaceId: input.workspaceId, connectionId: input.connectionId, provider: 'meta-ads' as const, credentialVersion: fence.version, nativeResourceId: `act_${input.advertiserScope.replace(/^act_/u, '')}/campaigns/${campaignId.replace(/^fixture-/u, '')}`, advertiserScope: input.advertiserScope, periodStart: input.periodStart, periodEnd: input.periodEnd, accountTimezone: input.accountTimezone, currency: input.currency, units: 'currency-major-decimal', queryShape: 'meta-insights.campaign.v1', dimensions, metrics, contextDigest: { provider: 'meta-ads', connectionId: input.connectionId, advertiserScope: input.advertiserScope, periodStart: input.periodStart, periodEnd: input.periodEnd, accountTimezone: input.accountTimezone, credentialId: fence.credentialId, credentialVersion: fence.version }, completeness: 'unknown' as const };
    const deliveryId = `${input.advertiserScope}:${dimensions.campaignId}:${input.periodStart}:${input.periodEnd}:${createHash('sha256').update(JSON.stringify(metrics)).digest('hex')}`;
    if (this.store.recordWithDelivery) return this.store.recordWithDelivery(observation, deliveryId, { provider: 'meta-ads', queryShape: observation.queryShape });
    const stored = await this.store.record(observation); await this.store.recordDelivery(stored.id, input.workspaceId, deliveryId, { provider: 'meta-ads', queryShape: observation.queryShape }); return stored;
  }
}
