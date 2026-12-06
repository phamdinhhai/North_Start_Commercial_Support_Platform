import { createHash } from 'node:crypto';
import type { AuthContext } from '../../ports/auth';
import type { HybridFixtureReader } from '../../ports/hybrid-fixture-reader';
import type { AdsReportingObservation, AdsReportingStore } from '../../ports/ads-reporting';

const ADVERTISER_ID = /^\d{1,24}$/u;
const CAMPAIGN_ID = /^[1-9]\d{0,19}$/u;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/u;
const CURRENCY = /^[A-Z]{3}$/u;
const TIMEZONE = /^[A-Za-z0-9_+\-/]{1,64}$/u;
const COUNT = /^\d{1,20}$/u;
const SPEND = /^\d{1,20}(?:\.\d{1,12})?$/u;
const CONTROL_CHARS = /[\x00-\x1f\x7f]/u;

function isIsoDay(value: unknown): value is string {
  if (typeof value !== 'string' || !ISO_DAY.test(value)) return false;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) && new Date(parsed).toISOString().slice(0, 10) === value;
}

function isIanaTimezone(value: unknown): value is string {
  if (typeof value !== 'string' || !TIMEZONE.test(value)) return false;
  try {
    new Intl.DateTimeFormat('en', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

export interface TikTokAdsAcquisitionInput {
  readonly actor: AuthContext;
  readonly workspaceId: string;
  readonly connectionId: string;
  readonly advertiserScope: string;
  readonly campaignIds: readonly string[];
  readonly reportDate: string;
  readonly accountTimezone: string;
  readonly queryShape: string;
}

/** Acquires and normalizes authorized synthetic TikTok campaign reports through a verified credential fence. */
export class TikTokAdsReportingApplicationService {
  constructor(
    private readonly reader: HybridFixtureReader,
    private readonly store: AdsReportingStore,
  ) {}

  async acquire(input: TikTokAdsAcquisitionInput): Promise<{
    readonly observations: readonly AdsReportingObservation[];
    readonly completeness: 'UNKNOWN';
  }> {
    this.validateInput(input);
    if (!this.store.recordWithDelivery) {
      throw new Error('ATOMIC_REPORTING_STORE_REQUIRED');
    }
    const observations: AdsReportingObservation[] = [];
    for (const campaignId of input.campaignIds) {
      const scope = {
        workspaceId: input.workspaceId,
        connectionId: input.connectionId,
        accountId: input.advertiserScope,
        pageId: input.advertiserScope,
        providerSurface: 'tiktok-marketing' as const,
        target: { campaignId: `fixture-${campaignId}`, reportDate: input.reportDate },
      };
      const result = await this.reader.read(scope, async () => input.actor);
      const fence = result.credentialFence;
      if (!fence || typeof fence.credentialId !== 'string' || fence.credentialId.length === 0 ||
          !Number.isSafeInteger(fence.version) || fence.version < 1) {
        throw new Error('CREDENTIAL_FENCE_REQUIRED');
      }
      const nativeAccountId = result.native.accountId;
      const nativeCampaignId = result.native.campaignId?.replace(/^fixture-/u, '');
      const facts = result.facts ?? {};
      const date = typeof facts.reportDate === 'string' ? facts.reportDate : undefined;
      const impressions = typeof facts.impressions === 'string' ? facts.impressions : undefined;
      const clicks = typeof facts.clicks === 'string' ? facts.clicks : undefined;
      const spend = typeof facts.spend === 'string' ? facts.spend : undefined;
      const currency = typeof facts.currency === 'string' ? facts.currency : undefined;
      const timezone = typeof facts.timezone === 'string' ? facts.timezone : undefined;
      const completeness = facts.completeness;

      if (nativeAccountId !== input.advertiserScope || nativeCampaignId !== campaignId || date !== input.reportDate) {
        throw new Error('PROVIDER_SCOPE_MISMATCH');
      }
      if (!impressions || !COUNT.test(impressions) || !clicks || !COUNT.test(clicks) ||
          !spend || !SPEND.test(spend) || !currency || !CURRENCY.test(currency) ||
          (completeness !== undefined && completeness !== 'UNKNOWN')) {
        throw new Error('PROVIDER_RESPONSE_INVALID');
      }
      if (!isIanaTimezone(timezone) || timezone !== input.accountTimezone) {
        throw new Error('PROVIDER_REPORT_CONTEXT_MISMATCH');
      }

      const metrics = { impressions, clicks, spend };
      const dimensions = { advertiserId: input.advertiserScope, campaignId: nativeCampaignId, reportDate: date };
      const contextDigest = {
        provider: 'tiktok-ads',
        connectionId: input.connectionId,
        advertiserScope: input.advertiserScope,
        periodStart: input.reportDate,
        periodEnd: input.reportDate,
        accountTimezone: timezone,
        currency,
        queryShape: input.queryShape,
        credentialId: fence.credentialId,
        credentialVersion: fence.version,
      };
      const observationInput = {
        workspaceId: input.workspaceId,
        connectionId: input.connectionId,
        provider: 'tiktok-ads' as const,
        credentialVersion: fence.version,
        nativeResourceId: `advertisers/${input.advertiserScope}/campaigns/${nativeCampaignId}`,
        advertiserScope: input.advertiserScope,
        periodStart: input.reportDate,
        periodEnd: input.reportDate,
        accountTimezone: timezone,
        currency,
        units: 'currency-major-decimal',
        queryShape: input.queryShape,
        dimensions,
        metrics,
        contextDigest,
        completeness: 'unknown' as const,
      };
      const payloadHash = createHash('sha256')
        .update(JSON.stringify({ queryShape: input.queryShape, currency, accountTimezone: timezone, metrics }))
        .digest('hex');
      const deliveryId = `tiktok-ads:${input.connectionId}:${input.advertiserScope}:${nativeCampaignId}:${date}:${payloadHash}`;
      const observation = await this.store.recordWithDelivery(observationInput, deliveryId, {
        provider: 'tiktok-ads',
        queryShape: input.queryShape,
      });
      observations.push(observation);
    }
    return { observations, completeness: 'UNKNOWN' as const };
  }

  private validateInput(input: TikTokAdsAcquisitionInput): void {
    if (!input || !input.actor || input.actor.isDemo || input.actor.role !== 'admin' ||
        input.actor.workspaceId !== input.workspaceId ||
        typeof input.connectionId !== 'string' || input.connectionId.length < 1 || input.connectionId.length > 256 ||
        CONTROL_CHARS.test(input.connectionId) ||
        !ADVERTISER_ID.test(input.advertiserScope) ||
        !Array.isArray(input.campaignIds) || input.campaignIds.length < 1 || input.campaignIds.length > 100 ||
        new Set(input.campaignIds).size !== input.campaignIds.length ||
        input.campaignIds.some(id => typeof id !== 'string' || !CAMPAIGN_ID.test(id)) ||
        !isIsoDay(input.reportDate) || !isIanaTimezone(input.accountTimezone) ||
        typeof input.queryShape !== 'string' || input.queryShape.length < 1 || input.queryShape.length > 2048 ||
        CONTROL_CHARS.test(input.queryShape)) {
      throw new Error('INPUT_INVALID');
    }
  }
}
