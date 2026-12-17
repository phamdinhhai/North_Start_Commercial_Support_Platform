import type { TikTokCampaignReportRow } from './tiktok-marketing-connector';

export const TIKTOK_CAMPAIGN_REPORT_QUERY = {
  version: 'tiktok-basic-auction-campaign-local-day-v1',
  reportType: 'BASIC',
  serviceType: 'AUCTION',
  dataLevel: 'AUCTION_CAMPAIGN',
  dimensions: ['campaign_id', 'stat_time_day'],
  metrics: ['impressions', 'clicks', 'spend'],
} as const;

export const TIKTOK_EXPANDED_CAMPAIGN_REPORT_QUERY = {
  version: 'tiktok-basic-auction-campaign-local-day-v2',
  reportType: 'BASIC',
  serviceType: 'AUCTION',
  dataLevel: 'AUCTION_CAMPAIGN',
  dimensions: ['campaign_id', 'stat_time_day'],
  metrics: [
    'campaign_name', 'currency', 'impressions', 'clicks', 'spend', 'reach', 'frequency',
    'conversion', 'cost_per_conversion', 'total_complete_payment_value', 'cpc', 'cpm', 'ctr',
    'video_play_actions', 'video_watched_2s', 'video_watched_6s', 'video_views_p100', 'likes', 'comments', 'shares',
  ],
} as const;

type Scope = {
  readonly workspaceId: string;
  readonly connectionId: string;
  readonly advertiserId: string;
  readonly localDay: string;
  readonly timezone: string;
  readonly currency: string;
};

type Delivery = {
  readonly key: string;
  readonly pageDigest: string;
  readonly observedAt: string;
  readonly credentialVersion: number;
};

export type TikTokReportObservation = ReturnType<typeof prepareTikTokReportObservation>;

/** Bounded technical draft for the eventual typed sink. The durable layer supplies delivery identity. */
export function prepareTikTokReportObservation(scope: Scope, delivery: Delivery, row: TikTokCampaignReportRow) {
  if (row.advertiserId !== scope.advertiserId || row.date !== scope.localDay) {
    throw new Error('TIKTOK_REPORT_SCOPE_MISMATCH');
  }
  const queryShape: string = TIKTOK_CAMPAIGN_REPORT_QUERY.version;
  return {
    scope: { ...scope },
    delivery: { ...delivery },
    campaignId: row.campaignId,
    queryShape,
    apiProduct: 'TIKTOK_MARKETING_BASIC_REPORT_V1_3',
    nativeMetrics: { impressions: row.impressions, clicks: row.clicks, spend: row.spend },
    units: { impressions: 'COUNT', clicks: 'COUNT', spend: 'CURRENCY_MAJOR_DECIMAL' },
    completeness: 'UNKNOWN',
  } as const;
}

function exactDecimal(value: string): string {
  const [whole, fraction] = value.split('.');
  const tail = fraction?.replace(/0+$/u, '');
  return BigInt(whole).toString() + (tail ? '.' + tail : '');
}

/** Compares observations from the same locked stream, keeping deliveries and metric revisions distinct. */
export function classifyTikTokReportObservation(prior: TikTokReportObservation, incoming: TikTokReportObservation) {
  const a = prior.scope;
  const b = incoming.scope;
  if (a.workspaceId !== b.workspaceId || a.connectionId !== b.connectionId || a.advertiserId !== b.advertiserId) {
    return 'IMMUTABLE_CONTEXT_CONFLICT';
  }
  const sameIdentity = prior.queryShape === incoming.queryShape && prior.campaignId === incoming.campaignId &&
    a.localDay === b.localDay;
  const sameContext = a.currency === b.currency && a.timezone === b.timezone;
  if (prior.delivery.key === incoming.delivery.key) {
    return sameIdentity && sameContext && prior.delivery.pageDigest === incoming.delivery.pageDigest
      ? 'DELIVERY_REPLAY' : 'DELIVERY_KEY_COLLISION';
  }
  if (!sameIdentity) return 'SEPARATE_OBSERVATION';
  if (!sameContext) return 'IMMUTABLE_CONTEXT_CONFLICT';
  const original = prior.nativeMetrics;
  const next = incoming.nativeMetrics;
  return exactDecimal(original.impressions) === exactDecimal(next.impressions) &&
    exactDecimal(original.clicks) === exactDecimal(next.clicks) && exactDecimal(original.spend) === exactDecimal(next.spend)
    ? 'DUPLICATE_OBSERVATION' : 'METRIC_REVISION';
}
