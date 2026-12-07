import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { ScheduledMetaAdsTarget } from '../../ports/meta-ads-recurring-sync';
import type { SyncLease, SyncCheckpointStore } from '../../ports/durable-sync';
import type { AdsRecurringSyncObservation } from '../../ports/google-ads-recurring-sync';
import { createMetaAdsRecurringPageRequest } from './meta-ads-recurring-sync';

const scope = {
  workspaceId: 'fixture-workspace', connectionId: randomUUID(), advertiserScope: 'act_1234',
  campaignId: '42', periodStart: '2026-12-01', periodEnd: '2026-12-01', accountTimezone: 'UTC', currency: 'USD',
  queryShape: 'meta-insights.campaign.period.v1',
};
const row = { accountId: scope.advertiserScope, campaignId: scope.campaignId, dateStart: scope.periodStart,
  dateStop: scope.periodEnd, currency: scope.currency, timezone: scope.accountTimezone, impressions: 0,
  spendDecimal: '1234567890123.123456789012' };
const lease = {} as SyncLease;
const signal = new AbortController().signal;
function job(overrides = {}) {
  return {
    scope, authorizeFetch: async () => {}, store: {} as SyncCheckpointStore<AdsRecurringSyncObservation>,
    readPage: vi.fn(async () => ({
      records: [{ ...row, ...overrides }], nextCursor: null,
      completeness: 'UNKNOWN' as const, timezoneSource: 'caller-supplied' as const, credentialFence: { credentialId: randomUUID(), version: 2 },
    })),
  } satisfies ScheduledMetaAdsTarget['metaAds'];
}

describe('Meta recurring scoped page', () => {
  it('uses the opaque provider cursor and preserves Meta decimal spend, zero and provenance', async () => {
    const source = job();
    const request = createMetaAdsRecurringPageRequest(source);
    const result = await request('opaque', signal, lease);
    expect(source.readPage).toHaveBeenCalledWith('opaque', signal, lease);
    expect(result).toMatchObject({
      status: 'page', credentialFence: { version: 2 }, page: { completed: true, observations: [{
        observation: { provider: 'meta-ads', nativeResourceId: 'act_1234/campaigns/42', completeness: 'unknown',
          units: 'currency-major-decimal', metrics: { impressions: '0', spend: row.spendDecimal },
          contextDigest: { timezoneSource: 'caller-supplied', currencySource: 'provider-reported' } },
      }] },
    });
  });

  it.each([{ campaignId: '43' }, { currency: 'JPY' }, { accountId: 'act_5678' }, { dateStart: '2026-11-30' }])(
    'rejects a provider row outside the authorized scope: %o', async value => {
      expect(await createMetaAdsRecurringPageRequest(job(value))(null, signal, lease)).toEqual({ status: 'page', page: null });
    },
  );
});

