import type { Google as GoogleAdsNamespace } from '@openpromo/google-ads';
import { SdkReadError, validateSdkEndpoint } from './sdk-connectors';

const MAX_ROWS = 10_000; // Google Ads API v25 Search has a fixed page size.
const MAX_RESPONSE_BYTES = 4 * 1024 * 1024;
const GOOGLE_ADS_ORIGIN = 'https://googleads.googleapis.com';
const CUSTOMER_ID = /^\d{10}$/u;
const INTEGER = /^(0|[1-9]\d{0,18})$/u;
const FIXTURE_ACCESS_TOKEN = /^google-fixture(?:-[A-Za-z0-9_-]{1,128})?$/u;
const MANAGED_FIXTURE_ACCESS_TOKEN = /^oauth-fixture-(?!refresh-)[A-Za-z0-9_-]{32,256}$/u;
const FIXTURE_DEVELOPER_TOKEN = /^google-dev-fixture(?:-[A-Za-z0-9_-]{1,128})?$/u;
// Google documents customer as an attributed campaign resource. The SDK's GAQL
// builder currently omits attributed resources from its campaign field union.
const CUSTOMER_CAMPAIGN_FIELDS = 'customer.id, customer.currency_code, campaign.id, campaign.name';
const METRIC_FIELDS = 'metrics.impressions, metrics.clicks, metrics.cost_micros';
const CAMPAIGN_QUERY = 'SELECT ' + CUSTOMER_CAMPAIGN_FIELDS + ', ' + METRIC_FIELDS + ' FROM campaign';
const AD_GROUP_QUERY = 'SELECT ' + CUSTOMER_CAMPAIGN_FIELDS + ', ad_group.id, ad_group.status, '
  + METRIC_FIELDS + ' FROM ad_group WHERE campaign.id = ';
const AD_GROUP_STATUSES = ['UNSPECIFIED', 'UNKNOWN', 'ENABLED', 'PAUSED', 'REMOVED'] as const;
type AdGroupStatus = typeof AD_GROUP_STATUSES[number];

type GoogleAdsSdk = typeof GoogleAdsNamespace;

export interface GoogleAdsFixtureConfig {
  readonly baseUrl: string;
  readonly accessToken: string;
  /** Legacy synthetic fixture option for the pinned SDK. */
  readonly developerToken?: string;
  readonly customerId: string;
  readonly signal?: AbortSignal;
}

export interface GoogleAdsCampaignMetric {
  readonly customerId: string;
  readonly campaignId: string;
  readonly campaignName?: string;
  readonly currencyCode: string;
  readonly impressions: string | null;
  readonly clicks: string | null;
  readonly costMicros: string | null;
}

export interface GoogleAdsAdGroupMetric extends GoogleAdsCampaignMetric {
  readonly adGroupId: string;
  readonly status: AdGroupStatus | null;
}

export interface GoogleAdsReadPage<Row = GoogleAdsCampaignMetric> {
  readonly records: readonly Row[];
  readonly nextCursor: string | null;
  readonly completeness: 'UNKNOWN';
}

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function int64(value: unknown): value is string {
  return typeof value === 'string' && INTEGER.test(value) && BigInt(value) <= 9_223_372_036_854_775_807n;
}

function metric(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (!int64(value)) throw new Error('GOOGLE_ADS_SCHEMA_INVALID');
  return value;
}

function cursor(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 4096 && !/[\s\x00-\x1f\x7f]/u.test(value);
}

function parsePage<Row>(value: unknown, requestedCursor: string | undefined, parseRow: (row: unknown) => Row): GoogleAdsReadPage<Row> {
  const page = record(value);
  if (!page || 'error' in page) throw new Error('GOOGLE_ADS_SCHEMA_INVALID');
  const rows = page.results === undefined ? [] : page.results;
  if (!Array.isArray(rows) || rows.length > MAX_ROWS) throw new Error('GOOGLE_ADS_SCHEMA_INVALID');
  const nextCursor = page.nextPageToken === undefined || page.nextPageToken === '' ? null : page.nextPageToken;
  if (nextCursor !== null && !cursor(nextCursor)) throw new Error('GOOGLE_ADS_SCHEMA_INVALID');
  if (nextCursor !== null && nextCursor === requestedCursor) throw new Error('GOOGLE_ADS_CURSOR_REPEATED');
  return { records: rows.map(parseRow), nextCursor, completeness: 'UNKNOWN' };
}

function parseCampaignRow(value: unknown, customerId: string, campaignId?: string): GoogleAdsCampaignMetric {
  const row = record(value);
  const customer = record(row?.customer);
  const campaign = record(row?.campaign);
  const metrics = row?.metrics === undefined ? {} : record(row.metrics);
  if (!customer || !campaign || !metrics || !int64(campaign.id) || campaign.id === '0'
    || typeof customer.currencyCode !== 'string' || !/^[A-Z]{3}$/u.test(customer.currencyCode)) {
    throw new Error('GOOGLE_ADS_SCHEMA_INVALID');
  }
  if (customer.id !== customerId || (campaignId !== undefined && campaign.id !== campaignId)) {
    throw new Error('GOOGLE_ADS_SCOPE_MISMATCH');
  }
  return {
    customerId,
    campaignId: campaign.id,
    ...(typeof campaign.name === 'string' ? { campaignName: campaign.name } : {}),
    currencyCode: customer.currencyCode,
    impressions: metric(metrics.impressions),
    clicks: metric(metrics.clicks),
    costMicros: metric(metrics.costMicros),
  };
}

function adGroupStatus(value: unknown): AdGroupStatus | null {
  if (value === undefined) return null;
  const status = AD_GROUP_STATUSES.find(candidate => candidate === value);
  if (!status) throw new Error('GOOGLE_ADS_SCHEMA_INVALID');
  return status;
}

function parseAdGroupRow(value: unknown, customerId: string, campaignId: string, adGroupId?: string): GoogleAdsAdGroupMetric {
  const adGroup = record(record(value)?.adGroup);
  if (!adGroup || !int64(adGroup.id) || adGroup.id === '0') throw new Error('GOOGLE_ADS_SCHEMA_INVALID');
  if (adGroupId !== undefined && adGroup.id !== adGroupId) throw new Error('GOOGLE_ADS_SCOPE_MISMATCH');
  return { ...parseCampaignRow(value, customerId, campaignId), adGroupId: adGroup.id, status: adGroupStatus(adGroup.status) };
}

async function boundedResponse(response: Response): Promise<Response> {
  if (!response.ok) {
    await response.body?.cancel();
    // Retain only the status. The upstream SDK exposes the original error body.
    return new Response(null, { status: response.status });
  }
  if (!response.body) return response;
  const reader = response.body.getReader();
  const chunks: Buffer[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > MAX_RESPONSE_BYTES) throw new Error('GOOGLE_ADS_RESPONSE_TOO_LARGE');
      chunks.push(Buffer.from(value));
    }
    return new Response(Buffer.concat(chunks), { status: response.status });
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

function fixtureFetch(baseUrl: string, customerId: string, signal?: AbortSignal): typeof fetch {
  const expected = GOOGLE_ADS_ORIGIN + '/v25/customers/' + customerId + '/googleAds:search';
  const destination = new URL('/v25/customers/' + customerId + '/googleAds:search', baseUrl);
  return async (input, init) => {
    const request = new Request(input, init);
    if (request.url !== expected || request.method !== 'POST') throw new Error('GOOGLE_ADS_OPERATION_NOT_ALLOWED');
    const legacyFixtureToken = request.headers.get('developer-token');
    const response = await fetch(destination, {
      method: 'POST',
      headers: {
        authorization: request.headers.get('authorization') ?? '',
        ...(legacyFixtureToken ? { 'developer-token': legacyFixtureToken } : {}),
        'content-type': 'application/json',
      },
      body: await request.text(),
      redirect: 'error',
      signal: signal ?? AbortSignal.timeout(5_000),
    });
    return boundedResponse(response);
  };
}

let googleAdsSdkPromise: Promise<GoogleAdsSdk> | undefined;

/** Preload the OpenPromo Google Ads SDK module once per process so scheduled request deadlines measure I/O, not cold ESM loading. */
export function preloadGoogleAdsSdk(): Promise<GoogleAdsSdk> {
  googleAdsSdkPromise ??= import('@openpromo/google-ads').then(({ Google }) => Google);
  return googleAdsSdkPromise;
}

/** Read one fixed-size customer-scoped Google Ads Search page from a local emulator. */
export class GoogleAdsReadConnector {
  private readonly clientOptions: Parameters<GoogleAdsSdk['createClient']>[0];
  private readonly customerId: string;
  private sdk?: Promise<{ Google: GoogleAdsSdk; client: ReturnType<GoogleAdsSdk['createClient']> }>;

  constructor(config: GoogleAdsFixtureConfig) {
    if (typeof config.customerId !== 'string' || !CUSTOMER_ID.test(config.customerId)) throw new Error('GOOGLE_ADS_SCOPE_INVALID');
    if (typeof config.accessToken !== 'string' || (!FIXTURE_ACCESS_TOKEN.test(config.accessToken) && !MANAGED_FIXTURE_ACCESS_TOKEN.test(config.accessToken))
      || (config.developerToken !== undefined &&
        (typeof config.developerToken !== 'string' || !FIXTURE_DEVELOPER_TOKEN.test(config.developerToken)))) {
      throw new Error('FABRICATED_FIXTURE_TOKEN_REQUIRED');
    }
    this.customerId = config.customerId;
    const { accessToken } = config;
    this.clientOptions = {
      apiVersion: 'v25',
      getAccessToken: () => accessToken,
      // OpenPromo 0.13.0 requires the option. The relay omits its empty header.
      developerToken: config.developerToken ?? '',
      fetch: fixtureFetch(validateSdkEndpoint(config.baseUrl), config.customerId, config.signal),
      retry: { maxRetries: 0 },
    };
  }

  async readPage(input: { pageToken?: string; campaignId?: string } = {}): Promise<GoogleAdsReadPage> {
    const { campaignId, pageToken } = input;
    if (campaignId !== undefined && (!int64(campaignId) || campaignId === '0')) throw new Error('GOOGLE_ADS_SCOPE_INVALID');
    const query = campaignId === undefined ? CAMPAIGN_QUERY : CAMPAIGN_QUERY + ' WHERE campaign.id = ' + campaignId;
    const response = await this.search(query, pageToken);
    return parsePage(response, pageToken, row => parseCampaignRow(row, this.customerId, campaignId));
  }

  async readCampaignPeriodPage({ campaignId, periodStart, periodEnd, accountTimezone, pageToken }: {
    campaignId: string; periodStart: string; periodEnd: string; accountTimezone: string; pageToken?: string;
  }): Promise<GoogleAdsReadPage> {
    const day = (value: string) => /^\d{4}-\d{2}-\d{2}$/u.test(value) &&
      Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
    if (!int64(campaignId) || campaignId === '0' || !day(periodStart) || !day(periodEnd) || periodStart > periodEnd) {
      throw new Error('GOOGLE_ADS_SCOPE_INVALID');
    }
    const query = 'SELECT ' + CUSTOMER_CAMPAIGN_FIELDS + ', customer.time_zone, ' + METRIC_FIELDS
      + ' FROM campaign WHERE campaign.id = ' + campaignId
      + " AND segments.date BETWEEN '" + periodStart + "' AND '" + periodEnd + "'";
    return parsePage(await this.search(query, pageToken), pageToken, row => {
      if (record(record(row)?.customer)?.timeZone !== accountTimezone) throw new Error('GOOGLE_ADS_SCOPE_MISMATCH');
      return parseCampaignRow(row, this.customerId, campaignId);
    });
  }

  async readAdGroupPage({ campaignId, adGroupId, pageToken }: { campaignId: string; adGroupId?: string; pageToken?: string }): Promise<GoogleAdsReadPage<GoogleAdsAdGroupMetric>> {
    if (!int64(campaignId) || campaignId === '0' || (adGroupId !== undefined && (!int64(adGroupId) || adGroupId === '0'))) {
      throw new Error('GOOGLE_ADS_SCOPE_INVALID');
    }
    const query = adGroupId === undefined
      ? AD_GROUP_QUERY + campaignId
      : AD_GROUP_QUERY + campaignId + ' AND ad_group.id = ' + adGroupId;
    const response = await this.search(query, pageToken);
    return parsePage(response, pageToken, row => parseAdGroupRow(row, this.customerId, campaignId, adGroupId));
  }

  private async search(query: string, pageToken?: string): Promise<unknown> {
    if (pageToken !== undefined && !cursor(pageToken)) throw new Error('GOOGLE_ADS_CURSOR_INVALID');
    this.sdk ??= preloadGoogleAdsSdk().then((Google) => ({
      Google,
      client: Google.createClient(this.clientOptions),
    }));
    const { Google, client } = await this.sdk;
    try {
      return await Google.Ads.googleAdsService.search(client.http, this.customerId, {
        query,
        ...(pageToken === undefined ? {} : { pageToken }),
      });
    } catch (error) {
      if (error instanceof SyntaxError) throw new Error('GOOGLE_ADS_SCHEMA_INVALID');
      if (error instanceof Error && (error.message === 'GOOGLE_ADS_RESPONSE_TOO_LARGE' || error.name === 'AbortError' || error.name === 'TimeoutError')) throw error;
      const status = error instanceof Google.Errors.GoogleAdsError ? error.httpStatus : null;
      throw new SdkReadError(status === 401 ? 'AUTH_EXPIRED' : status === 403 ? 'FORBIDDEN'
        : status === 429 ? 'RATE_LIMITED' : 'PROVIDER_UNAVAILABLE', status);
    }
  }
}
