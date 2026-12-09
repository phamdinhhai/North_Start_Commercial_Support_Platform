import { createHash } from 'node:crypto';
import type { ScheduledTikTokAdsTarget } from '../../ports/tiktok-ads-recurring-sync';
import type { DurablePageRequest } from '../../ports/durable-sync';
import { SourceIntegrationError } from '../../ports/source-observation';
import { runDurableOfflineSync, type DurableSyncOptions } from '../durable-sync/offline-sync';

export function createTikTokAdsRecurringPageRequest(job: ScheduledTikTokAdsTarget['tiktokAds']): DurablePageRequest {
  const scope = job.scope;
  return async (cursor, signal) => {
    if (cursor !== null && !/^(?:[1-9]\d{0,2}|1000)$/u.test(cursor)) return { status: 'page', page: null };
    const ordinal = cursor === null ? 1 : Number(cursor);
    try {
      const page = await job.readPage(ordinal, signal);
      const fence = page.credentialFence;
      if (!fence || !fence.credentialId || !Number.isSafeInteger(fence.version) || fence.version < 1) {
        throw new SourceIntegrationError('CREDENTIAL_REVOKED', 403);
      }
      if (page.currency !== scope.currency || page.timezone !== scope.accountTimezone ||
          (page.nextPage !== null && (page.nextPage !== ordinal + 1 || page.nextPage > 1000)) ||
          page.records.length > 1) return { status: 'page', page: null };
      const observations = [];
      for (const row of page.records) {
        if (row.advertiserId !== scope.advertiserScope || row.campaignId !== scope.campaignId ||
            row.date !== scope.periodStart || row.date !== scope.periodEnd ||
            !/^\d{1,20}$/u.test(row.impressions) || !/^\d{1,20}$/u.test(row.clicks) ||
            !/^\d{1,20}(?:\.\d{1,12})?$/u.test(row.spend)) return { status: 'page', page: null };
        observations.push({
          nativeDeliveryId: `tiktok-ads:${scope.connectionId}:${scope.advertiserScope}:${scope.campaignId}:${row.date}`,
          observation: {
            workspaceId: scope.workspaceId, connectionId: scope.connectionId, provider: 'tiktok-ads' as const,
            credentialVersion: fence.version, advertiserScope: scope.advertiserScope, currency: page.currency,
            nativeResourceId: `advertisers/${scope.advertiserScope}/campaigns/${scope.campaignId}`,
            periodStart: row.date, periodEnd: row.date, accountTimezone: page.timezone,
            units: 'currency-major-decimal', queryShape: scope.queryShape,
            dimensions: { advertiserId: row.advertiserId, campaignId: row.campaignId, reportDate: row.date },
            metrics: { impressions: row.impressions, clicks: row.clicks, spend: row.spend },
            contextDigest: { ...scope, provider: 'tiktok-ads', credentialId: fence.credentialId,
              credentialVersion: fence.version, timezoneSource: 'provider-reported', currencySource: 'provider-reported' },
            completeness: 'unknown' as const,
          },
        });
      }
      const hash = createHash('sha256').update(JSON.stringify([scope, ordinal])).digest('hex');
      return { status: 'page', credentialFence: fence, page: {
        observations, pageKey: 'tiktok-ads:' + hash, nextCursor: page.nextPage === null ? null : String(page.nextPage),
        completed: page.nextPage === null,
      } };
    } catch (error) {
      const e = (error ?? {}) as { status?: number; code?: string };
      if (e.status === 401 || e.status === 403 || e.code === 'AUTH_EXPIRED' || e.code === 'FORBIDDEN') {
        throw new SourceIntegrationError('CREDENTIAL_REVOKED', 403);
      }
      if (e.code === 'CREDENTIAL_VERSION_CONFLICT') throw new SourceIntegrationError('SYNC_CREDENTIAL_CHANGED', 409);
      if (e.status === 429 || e.code === 'RATE_LIMITED') return { status: 'rate-limited' };
      if (['INVALID_RESPONSE', 'INVALID_REPORT_INPUT', 'PAGINATION_LIMIT', 'SCOPE_MISMATCH'].includes(e.code ?? '')) {
        return { status: 'page', page: null };
      }
      return { status: 'provider-error' };
    }
  };
}

export function runTikTokAdsRecurringSync(job: ScheduledTikTokAdsTarget, owner: string, options: Omit<DurableSyncOptions, 'authorizeFetch'>) {
  const { scope, store, authorizeFetch } = job.tiktokAds;
  return runDurableOfflineSync({
    mode: 'offline-synthetic', provider: 'tiktok-ads', connectionId: scope.connectionId, accountId: scope.advertiserScope,
  }, scope.workspaceId, job.streamId, owner, { ...options, authorizeFetch }, createTikTokAdsRecurringPageRequest(job.tiktokAds), store);
}
