import type { Google as GoogleAdsNamespace } from '@openpromo/google-ads';
import { SdkReadError, validateSdkEndpoint } from './sdk-connectors';

const MAX_ROWS = 10_000; // Google Ads API v25 Search has a fixed page size.
const MAX_RESPONSE_BYTES = 4 * 1024 * 1024;
const GOOGLE_ADS_ORIGIN = 'https://googleads.googleapis.com';
const CUSTOMER_ID = /^\d{10}$/u;
const INTEGER = /^(0|[1-9]\d{0,18})$/u;
const FIXTURE_ACCESS_TOKEN = /^google-fixture(?:-[A-Za-z0-9_-]{1,128})?$/u;
const FIXTURE_DEVELOPER_TOKEN = /^google-dev-fixture(?:-[A-Za-z0-9_-]{1,128})?$/u;
// Google documents customer as an attributed campaign resource. The SDK's GAQL
// builder currently omits attributed resources from its campaign field union.
const CAMPAIGN_QUERY = 'SELECT customer.id, customer.currency_code, campaign.id, '
  + 'metrics.impressions, metrics.clicks, metrics.cost_micros FROM campaign';

type GoogleAdsSdk = typeof GoogleAdsNamespace;

export interface GoogleAdsFixtureConfig {
  readonly baseUrl: string;
  readonly accessToken: string;
  readonly developerToken: string;
  readonly customerId: string;
}

export interface GoogleAdsCampaignMetric {
  readonly customerId: string;
  readonly campaignId: string;
  readonly currencyCode: string;
  readonly impressions: string | null;
  readonly clicks: string | null;
  readonly costMicros: string | null;
}

export interface GoogleAdsReadPage {
  readonly records: readonly GoogleAdsCampaignMetric[];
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
  if (value === undefined) return null;
  if (!int64(value)) throw new Error('GOOGLE_ADS_SCHEMA_INVALID');
  return value;
}

function cursor(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 4096 && !/[\s\x00-\x1f\x7f]/u.test(value);
}

function parsePage(value: unknown, customerId: string, campaignId?: string): GoogleAdsReadPage {
  const page = record(value);
  if (!page || 'error' in page) throw new Error('GOOGLE_ADS_SCHEMA_INVALID');
  const rows = page.results === undefined ? [] : page.results;
  if (!Array.isArray(rows) || rows.length > MAX_ROWS) throw new Error('GOOGLE_ADS_SCHEMA_INVALID');
  const nextCursor = page.nextPageToken === undefined || page.nextPageToken === '' ? null : page.nextPageToken;
  if (nextCursor !== null && !cursor(nextCursor)) throw new Error('GOOGLE_ADS_SCHEMA_INVALID');
  const records = rows.map((value: unknown) => {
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
      currencyCode: customer.currencyCode,
      impressions: metric(metrics.impressions),
      clicks: metric(metrics.clicks),
      costMicros: metric(metrics.costMicros),
    };
  });
  return { records, nextCursor, completeness: 'UNKNOWN' };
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

function fixtureFetch(baseUrl: string, customerId: string): typeof fetch {
  const expected = GOOGLE_ADS_ORIGIN + '/v25/customers/' + customerId + '/googleAds:search';
  const destination = new URL('/v25/customers/' + customerId + '/googleAds:search', baseUrl);
  return async (input, init) => {
    const request = new Request(input, init);
    if (request.url !== expected || request.method !== 'POST') throw new Error('GOOGLE_ADS_OPERATION_NOT_ALLOWED');
    const response = await fetch(destination, {
      method: 'POST',
      headers: {
        authorization: request.headers.get('authorization') ?? '',
        'developer-token': request.headers.get('developer-token') ?? '',
        'content-type': 'application/json',
      },
      body: await request.text(),
      redirect: 'error',
      signal: AbortSignal.timeout(2500),
    });
    return boundedResponse(response);
  };
}

/** Read one fixed-size customer-scoped Google Ads Search page from a local emulator. */
export class GoogleAdsReadConnector {
  private readonly clientOptions: Parameters<GoogleAdsSdk['createClient']>[0];
  private readonly customerId: string;
  private sdk?: Promise<{ Google: GoogleAdsSdk; client: ReturnType<GoogleAdsSdk['createClient']> }>;

  constructor(config: GoogleAdsFixtureConfig) {
    if (typeof config.customerId !== 'string' || !CUSTOMER_ID.test(config.customerId)) throw new Error('GOOGLE_ADS_SCOPE_INVALID');
    if (typeof config.accessToken !== 'string' || !FIXTURE_ACCESS_TOKEN.test(config.accessToken)
      || typeof config.developerToken !== 'string' || !FIXTURE_DEVELOPER_TOKEN.test(config.developerToken)) {
      throw new Error('FABRICATED_FIXTURE_TOKEN_REQUIRED');
    }
    this.customerId = config.customerId;
    const { accessToken } = config;
    this.clientOptions = {
      apiVersion: 'v25',
      getAccessToken: () => accessToken,
      developerToken: config.developerToken,
      fetch: fixtureFetch(validateSdkEndpoint(config.baseUrl), config.customerId),
      retry: { maxRetries: 0 },
    };
  }

  async readPage(input: { pageToken?: string; campaignId?: string } = {}): Promise<GoogleAdsReadPage> {
    const { campaignId, pageToken } = input;
    if (campaignId !== undefined && (!int64(campaignId) || campaignId === '0')) throw new Error('GOOGLE_ADS_SCOPE_INVALID');
    if (pageToken !== undefined && !cursor(pageToken)) throw new Error('GOOGLE_ADS_CURSOR_INVALID');
    const query = campaignId === undefined ? CAMPAIGN_QUERY : CAMPAIGN_QUERY + ' WHERE campaign.id = ' + campaignId;
    this.sdk ??= import('@openpromo/google-ads').then(({ Google }) => ({
      Google,
      client: Google.createClient(this.clientOptions),
    }));
    const { Google, client } = await this.sdk;
    let response: unknown;
    try {
      response = await Google.Ads.googleAdsService.search(client.http, this.customerId, {
        query,
        ...(pageToken === undefined ? {} : { pageToken }),
      });
    } catch (error) {
      if (error instanceof SyntaxError) throw new Error('GOOGLE_ADS_SCHEMA_INVALID');
      if (error instanceof Error && error.message === 'GOOGLE_ADS_RESPONSE_TOO_LARGE') throw error;
      const status = error instanceof Google.Errors.GoogleAdsError ? error.httpStatus : null;
      throw new SdkReadError(status === 401 ? 'AUTH_EXPIRED' : status === 403 ? 'FORBIDDEN'
        : status === 429 ? 'RATE_LIMITED' : 'PROVIDER_UNAVAILABLE', status);
    }
    const page = parsePage(response, this.customerId, campaignId);
    if (page.nextCursor !== null && page.nextCursor === pageToken) throw new Error('GOOGLE_ADS_CURSOR_REPEATED');
    return page;
  }
}
