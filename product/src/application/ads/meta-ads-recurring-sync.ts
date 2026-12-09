import { createHash } from 'node:crypto';
import type { DurablePageRequest } from '../../ports/durable-sync';
import type { ScheduledMetaAdsTarget } from '../../ports/meta-ads-recurring-sync';
import { SourceIntegrationError } from '../../ports/source-observation';
import { runDurableOfflineSync, type DurableSyncOptions } from '../durable-sync/offline-sync';

export function createMetaAdsRecurringPageRequest(job: ScheduledMetaAdsTarget['metaAds']): DurablePageRequest {
  const scope = job.scope;
  return async (cursor, signal, lease) => {
    try {
      const page = await job.readPage(cursor, signal, lease);
      const fence = page.credentialFence;
      if (!fence || !Number.isSafeInteger(fence.version) || fence.version < 1 || !fence.credentialId) {
        throw new SourceIntegrationError('CREDENTIAL_REVOKED', 403);
      }
      if (page.completeness !== 'UNKNOWN' || page.timezoneSource !== 'caller-supplied' ||
          page.records.length > 1 || (page.nextCursor !== null && page.nextCursor === cursor)) return { status: 'page', page: null };
      const observations = [];
      for (const row of page.records) {
        if (row.accountId !== scope.advertiserScope || row.campaignId !== scope.campaignId ||
            row.dateStart !== scope.periodStart || row.dateStop !== scope.periodEnd ||
            row.currency !== scope.currency || row.timezone !== scope.accountTimezone ||
            !Number.isSafeInteger(row.impressions) || row.impressions < 0 ||
            !/^\d{1,24}(?:\.\d{1,12})?$/u.test(row.spendDecimal)) return { status: 'page', page: null };
        observations.push({
          nativeDeliveryId: `meta-ads:${scope.connectionId}:${scope.advertiserScope}:${scope.campaignId}:${row.dateStart}:${row.dateStop}`,
          observation: {
            workspaceId: scope.workspaceId, connectionId: scope.connectionId, provider: 'meta-ads' as const,
            credentialVersion: fence.version, advertiserScope: scope.advertiserScope, currency: row.currency,
            nativeResourceId: `${scope.advertiserScope}/campaigns/${scope.campaignId}`,
            periodStart: row.dateStart, periodEnd: row.dateStop, accountTimezone: row.timezone,
            units: 'currency-major-decimal', queryShape: scope.queryShape,
            dimensions: { accountId: row.accountId, campaignId: row.campaignId,
              ...(row.campaignName ? { campaignName: row.campaignName } : {}) },
            metrics: { impressions: String(row.impressions), spend: row.spendDecimal },
            contextDigest: { ...scope, provider: 'meta-ads', credentialId: fence.credentialId, credentialVersion: fence.version,
              timezoneSource: 'caller-supplied', currencySource: 'provider-reported' },
            completeness: 'unknown' as const,
          },
        });
      }
      const hash = createHash('sha256').update(JSON.stringify([scope, cursor])).digest('hex');
      return { status: 'page', credentialFence: fence, page: {
        observations, pageKey: 'meta-ads:' + hash, nextCursor: page.nextCursor, completed: page.nextCursor === null,
      } };
    } catch (error) {
      const e = (error ?? {}) as { status?: number; code?: string; message?: string };
      if (e.status === 401 || e.status === 403) throw new SourceIntegrationError('CREDENTIAL_REVOKED', 403);
      if (e.code === 'CREDENTIAL_VERSION_CONFLICT') throw new SourceIntegrationError('SYNC_CREDENTIAL_CHANGED', 409);
      if (e.status === 429 || e.code === 'RATE_LIMITED') return { status: 'rate-limited' };
      if (e.message && /^META_(SCOPE|SCHEMA|WINDOW|CURSOR)_/u.test(e.message)) return { status: 'page', page: null };
      return { status: 'provider-error' };
    }
  };
}

export function runMetaAdsRecurringSync(job: ScheduledMetaAdsTarget, owner: string, options: Omit<DurableSyncOptions, 'authorizeFetch'>) {
  const { scope, store, authorizeFetch } = job.metaAds;
  return runDurableOfflineSync({
    mode: 'offline-synthetic', provider: 'meta-ads', connectionId: scope.connectionId, accountId: scope.advertiserScope,
  }, scope.workspaceId, job.streamId, owner, { ...options, authorizeFetch }, createMetaAdsRecurringPageRequest(job.metaAds), store);
}
