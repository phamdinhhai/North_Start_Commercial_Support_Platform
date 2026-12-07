import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { GoogleAdsReadConnector } from './google-ads-reader';

const config = {
  accessToken: 'google-fixture-access',
  developerToken: 'google-dev-fixture-token',
  customerId: '1234567890',
};
const row = {
  customer: { id: config.customerId, currencyCode: 'USD' },
  campaign: { id: '42' },
  metrics: { impressions: '9007199254740993', clicks: '18', costMicros: '150000' },
};

describe('Google Ads OpenPromo fixture connector', () => {
  let server: Server | undefined;
  const requests: Array<{ query: string; pageToken?: string }> = [];

  async function emulate(respond: (body: { pageToken?: string }) => { status?: number; data: unknown; location?: string },
    legacyHeader = true) {
    server = createServer(async (request, response) => {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(Buffer.from(chunk));
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { query: string; pageToken?: string };
      requests.push(body);
      const matchingRequest = request.method === 'POST'
        && request.url === '/v25/customers/1234567890/googleAds:search'
        && request.headers.authorization === 'Bearer google-fixture-access'
        && request.headers['developer-token'] === (legacyHeader ? config.developerToken : undefined)
        && request.headers['login-customer-id'] === undefined;
      const fixture = matchingRequest ? respond(body) : { status: 400, data: {} };
      response.writeHead(fixture.status ?? 200, {
        'content-type': 'application/json',
        ...(fixture.location ? { location: fixture.location } : {}),
      });
      response.end(JSON.stringify(fixture.data));
    });
    await new Promise<void>(resolve => server!.listen(0, '127.0.0.1', resolve));
    return 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
  }

  afterEach(async () => {
    requests.length = 0;
    if (server) {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) => server!.close(error => error ? reject(error) : resolve()));
      server = undefined;
    }
  });

  it('calls the generated v25 Search operation, scopes the GAQL and resumes with the exact opaque cursor', async () => {
    const baseUrl = await emulate(body => ({
      data: body.pageToken === 'opaque_token+/='
        ? { results: [{ ...row, metrics: { impressions: '0' } }] }
        : { results: [row], nextPageToken: 'opaque_token+/=' },
    }));
    const connector = new GoogleAdsReadConnector({ ...config, baseUrl });
    const first = await connector.readPage({ campaignId: '42' });
    expect(first).toEqual({
      records: [{
        customerId: config.customerId, campaignId: '42', currencyCode: 'USD',
        impressions: '9007199254740993', clicks: '18', costMicros: '150000',
      }],
      nextCursor: 'opaque_token+/=', completeness: 'UNKNOWN',
    });
    const second = await connector.readPage({ campaignId: '42', pageToken: first.nextCursor! });
    expect(second).toEqual({
      records: [{
        customerId: config.customerId, campaignId: '42', currencyCode: 'USD',
        impressions: '0', clicks: null, costMicros: null,
      }],
      nextCursor: null, completeness: 'UNKNOWN',
    });
    expect(requests).toHaveLength(2);
    expect(requests[0].query).toContain('metrics.impressions, metrics.clicks, metrics.cost_micros FROM campaign WHERE campaign.id = 42');
    expect(requests[0]).not.toHaveProperty('pageToken');
    expect(requests[1]).toEqual({ query: requests[0].query, pageToken: 'opaque_token+/=' });
  });

  it('scopes recurring reads to the explicit campaign and period and rejects a different timezone', async () => {
    const baseUrl = await emulate(() => ({
      data: { results: [{ ...row, customer: { ...row.customer, timeZone: 'Asia/Saigon' } }] },
    }));
    const connector = new GoogleAdsReadConnector({ ...config, baseUrl });
    const period = { campaignId: '42', periodStart: '2026-12-01', periodEnd: '2026-12-02' };
    await expect(connector.readCampaignPeriodPage({ ...period, accountTimezone: 'Asia/Saigon' }))
      .resolves.toMatchObject({ completeness: 'UNKNOWN', records: [{ campaignId: '42' }] });
    expect(requests[0]?.query).toContain("campaign.id = 42 AND segments.date BETWEEN '2026-12-01' AND '2026-12-02'");
    await expect(connector.readCampaignPeriodPage({ ...period, accountTimezone: 'UTC' }))
      .rejects.toThrow('GOOGLE_ADS_SCOPE_MISMATCH');
    await expect(connector.readCampaignPeriodPage({ ...period, periodStart: '2026-11-31', accountTimezone: 'UTC' }))
      .rejects.toThrow('GOOGLE_ADS_SCOPE_INVALID');
    expect(requests).toHaveLength(2);
  });

  it('executes scoped ad-group GAQL through the same SDK transport and resumes the returned page token', async () => {
    const baseUrl = await emulate(body => ({
      data: body.pageToken === 'group-page-2'
        ? { results: [{ ...row, adGroup: { id: '11' }, metrics: {} }] }
        : { results: [{ ...row, adGroup: { id: '9223372036854775807', status: 'PAUSED' } }], nextPageToken: 'group-page-2' },
    }));
    const connector = new GoogleAdsReadConnector({ ...config, baseUrl });
    const first = await connector.readAdGroupPage({ campaignId: row.campaign.id });
    expect(first).toEqual({
      records: [{
        customerId: config.customerId, campaignId: '42', adGroupId: '9223372036854775807', status: 'PAUSED',
        impressions: '9007199254740993', clicks: '18', costMicros: '150000', currencyCode: 'USD',
      }],
      nextCursor: 'group-page-2', completeness: 'UNKNOWN',
    });
    const second = await connector.readAdGroupPage({ campaignId: row.campaign.id, pageToken: first.nextCursor! });
    expect(second).toEqual({
      records: [{
        customerId: config.customerId, campaignId: '42', adGroupId: '11', status: null,
        impressions: null, clicks: null, costMicros: null, currencyCode: 'USD',
      }],
      nextCursor: null, completeness: 'UNKNOWN',
    });
    expect(requests).toHaveLength(2);
    expect(requests[0].query).toContain('ad_group.id, ad_group.status, metrics.');
    expect(requests[0].query).toMatch(/ FROM ad_group WHERE campaign.id = 42$/u);
    expect(requests[1]).toEqual({ query: requests[0].query, pageToken: 'group-page-2' });
  });

  it.each([
    { fields: { customer: { id: '8765432100', currencyCode: 'USD' } }, code: 'GOOGLE_ADS_SCOPE_MISMATCH' },
    { fields: { campaign: { id: '2' } }, code: 'GOOGLE_ADS_SCOPE_MISMATCH' },
    { fields: { adGroup: { id: '0' } }, code: 'GOOGLE_ADS_SCHEMA_INVALID' },
    { fields: { adGroup: { id: 123 } }, code: 'GOOGLE_ADS_SCHEMA_INVALID' },
    { fields: { adGroup: { id: '123', status: 'unexpected' } }, code: 'GOOGLE_ADS_SCHEMA_INVALID' },
  ])('rejects invalid ad-group response: $code', async ({ fields, code }) => {
    const baseUrl = await emulate(() => ({ data: { results: [{ ...row, adGroup: { id: '123', status: 'ENABLED' }, ...fields }] } }));
    const connector = new GoogleAdsReadConnector({ ...config, baseUrl });
    await expect(connector.readAdGroupPage({ campaignId: '42' })).rejects.toThrow(code);
  });

  it('requires a validated campaign before sending an ad-group request', async () => {
    const baseUrl = await emulate(() => ({ data: {} }));
    const connector = new GoogleAdsReadConnector({ ...config, baseUrl });
    await expect(connector.readAdGroupPage({ campaignId: '42 OR 1 = 1' })).rejects.toThrow('GOOGLE_ADS_SCOPE_INVALID');
    expect(requests).toHaveLength(0);
  });

  it('reads a scoped report without developer-token configuration or header', async () => {
    const baseUrl = await emulate(() => ({ data: { results: [row] } }), false);
    const connector = new GoogleAdsReadConnector({ baseUrl, accessToken: config.accessToken, customerId: config.customerId });
    await expect(connector.readPage({ campaignId: '42' })).resolves.toMatchObject({ records: [{ campaignId: '42' }] });
  });

  it('accepts managed OAuth tokens across the 32..256 suffix range while rejecting refresh or out-of-range tokens', async () => {
    const token32 = 'oauth-fixture-' + 'a'.repeat(32);
    const token256 = 'oauth-fixture-' + 'b'.repeat(256);
    const shortToken = 'oauth-fixture-' + 'c'.repeat(31);
    const longToken = 'oauth-fixture-' + 'd'.repeat(257);
    const refreshToken = 'oauth-fixture-refresh-' + 'r'.repeat(40);
    const baseUrl = await emulate(() => ({ data: { results: [row] } }), false);
    expect(() => new GoogleAdsReadConnector({ baseUrl, accessToken: token32, customerId: config.customerId })).not.toThrow();
    expect(() => new GoogleAdsReadConnector({ baseUrl, accessToken: token256, customerId: config.customerId })).not.toThrow();
    for (const bad of [shortToken, longToken, refreshToken]) {
      expect(() => new GoogleAdsReadConnector({ baseUrl, accessToken: bad, customerId: config.customerId }))
        .toThrow('FABRICATED_FIXTURE_TOKEN_REQUIRED');
    }
  });

  it('filters ad-group queries by requested adGroupId and fails closed on mismatched ad-group rows', async () => {
    const baseUrl = await emulate(() => ({
      data: { results: [{ ...row, adGroup: { id: '777', status: 'ENABLED' } }] },
    }));
    const connector = new GoogleAdsReadConnector({ ...config, baseUrl });
    const matched = await connector.readAdGroupPage({ campaignId: '42', adGroupId: '777' });
    expect(matched.records).toHaveLength(1);
    expect(matched.records[0].adGroupId).toBe('777');
    expect(requests[0].query).toMatch(/ FROM ad_group WHERE campaign\.id = 42 AND ad_group\.id = 777$/u);

    await expect(connector.readAdGroupPage({ campaignId: '42', adGroupId: '888' })).rejects.toThrow('GOOGLE_ADS_SCOPE_MISMATCH');
    await expect(connector.readAdGroupPage({ campaignId: '42', adGroupId: '0' })).rejects.toThrow('GOOGLE_ADS_SCOPE_INVALID');
  });

  it('rejects non-fixture credentials, external egress, invalid resource inputs and cursor controls', async () => {
    const baseUrl = await emulate(() => ({ data: {} }));
    expect(() => new GoogleAdsReadConnector({ ...config, baseUrl: 'https://googleads.googleapis.com' }))
      .toThrow('PROVIDER_BASE_NOT_ALLOWLISTED');
    expect(() => new GoogleAdsReadConnector({ ...config, baseUrl, developerToken: 'real-or-unknown' }))
      .toThrow('FABRICATED_FIXTURE_TOKEN_REQUIRED');
    const connector = new GoogleAdsReadConnector({ ...config, baseUrl });
    await expect(connector.readPage({ campaignId: '42 OR 1 = 1' })).rejects.toThrow('GOOGLE_ADS_SCOPE_INVALID');
    await expect(connector.readPage({ pageToken: 'bad token' })).rejects.toThrow('GOOGLE_ADS_CURSOR_INVALID');
    expect(requests).toHaveLength(0);
  });

  it.each([
    { data: { results: [{ ...row, customer: { ...row.customer, id: '8765432100' } }] }, code: 'GOOGLE_ADS_SCOPE_MISMATCH' },
    { data: { results: [{ ...row, campaign: { id: '99' } }] }, code: 'GOOGLE_ADS_SCOPE_MISMATCH' },
    { data: { results: [{ ...row, metrics: { clicks: '9223372036854775808' } }] }, code: 'GOOGLE_ADS_SCHEMA_INVALID' },
    { data: { results: [row], nextPageToken: 'same' }, code: 'GOOGLE_ADS_CURSOR_REPEATED' },
    { data: { results: [row], nextPageToken: { unsupported: true } }, code: 'GOOGLE_ADS_SCHEMA_INVALID' },
  ])('fails closed for $code', async ({ data, code }) => {
    const baseUrl = await emulate(() => ({ data }));
    const connector = new GoogleAdsReadConnector({ ...config, baseUrl });
    await expect(connector.readPage({ campaignId: '42', pageToken: 'same' })).rejects.toThrow(code);
  });

  it('rejects a redirect without contacting its destination', async () => {
    const baseUrl = await emulate(() => ({ status: 307, data: {}, location: '/redirect-target' }));
    const connector = new GoogleAdsReadConnector({ ...config, baseUrl });
    await expect(connector.readPage()).rejects.toMatchObject({ code: 'PROVIDER_UNAVAILABLE' });
    expect(requests).toHaveLength(1);
  });

  it('rejects an oversized successful provider response', async () => {
    const baseUrl = await emulate(() => ({ data: { results: [], extra: 'x'.repeat(4 * 1024 * 1024) } }));
    const connector = new GoogleAdsReadConnector({ ...config, baseUrl });
    await expect(connector.readPage()).rejects.toThrow('GOOGLE_ADS_RESPONSE_TOO_LARGE');
  });

  it('classifies 429 without exposing bodies or retrying in the SDK', async () => {
    const baseUrl = await emulate(() => ({ status: 429, data: { error: { message: 'fixture-secret' } } }));
    const connector = new GoogleAdsReadConnector({ ...config, baseUrl });
    await expect(connector.readPage()).rejects.toMatchObject({ message: 'RATE_LIMITED', code: 'RATE_LIMITED', status: 429 });
    expect(requests).toHaveLength(1);
  });
});
