import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { type AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { TikTokMarketingConnector } from './tiktok-marketing-connector';

const advertiserId = '1900000000000123456';
const campaignId = '1900000000000654321';
const accessToken = 'tiktok-fixture-ads';
const window = { startDate: '2026-11-01', endDate: '2026-11-03' };
const reportPath = '/open_api/v1.3/report/integrated/get/';
const advertiserPath = '/open_api/v1.3/advertiser/info/';
const row = {
  dimensions: { campaign_id: campaignId, stat_time_day: '2026-11-02 00:00:00' },
  metrics: { impressions: '42', clicks: '4', spend: '19.75000000' },
};

interface ObservedRequest {
  method: string | undefined;
  url: URL;
  token: string | string[] | undefined;
}

function report(page: number, totalPages: number, list: unknown[] = [row]) {
  return { code: 0, data: { list, page_info: { page, page_size: 100, total_page: totalPages } } };
}

function sendJson(response: ServerResponse, body: unknown, status = 200): void {
  response.writeHead(status, { 'Content-Type': 'application/json' });
  response.end(JSON.stringify(body));
}

describe('TikTok Marketing fixture connector', () => {
  let server: Server;
  let base: string;
  let requests: ObservedRequest[];
  let respond: (response: ServerResponse, request: ObservedRequest) => void;
  let connector: TikTokMarketingConnector;

  beforeEach(async () => {
    requests = [];
    respond = (response, request) => {
      if (request.url.pathname === advertiserPath) {
        sendJson(response, { code: 0, data: { list: [{ advertiser_id: advertiserId, irrelevant: 'omitted' }] } });
        return;
      }
      sendJson(response, report(Number(request.url.searchParams.get('page')), 2));
    };
    server = createServer((request: IncomingMessage, response) => {
      const observed = {
        method: request.method, url: new URL(request.url ?? '/', base), token: request.headers['access-token'],
      };
      requests.push(observed);
      respond(response, observed);
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    connector = new TikTokMarketingConnector(base, accessToken, advertiserId);
  });

  afterEach(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  });

  it('invokes upstream-derived advertiser and reporting operations over HTTP and resumes at the given page', async () => {
    expect(await connector.discoverAdvertiser()).toEqual({ advertiserId });
    const first = await connector.readReportPage(window);
    expect(first).toEqual({
      nextPage: 2,
      records: [{ advertiserId, campaignId, date: '2026-11-02', impressions: '42', clicks: '4', spend: '19.75000000' }],
    });
    const resumed = new TikTokMarketingConnector(base, accessToken, advertiserId);
    expect(await resumed.readReportPage({ ...window, page: first.nextPage! })).toEqual({
      ...first, nextPage: null,
    });
    expect(requests.map(request => [request.method, request.url.pathname, request.token])).toEqual([
      ['GET', advertiserPath, accessToken], ['GET', reportPath, accessToken], ['GET', reportPath, accessToken],
    ]);
    expect(Object.fromEntries(requests[0].url.searchParams)).toEqual({
      advertiser_ids: JSON.stringify([advertiserId]), fields: '["advertiser_id"]',
    });
    expect(Object.fromEntries(requests[1].url.searchParams)).toEqual({
      page: '1', page_size: '100', advertiser_id: advertiserId, service_type: 'AUCTION',
      report_type: 'BASIC', data_level: 'AUCTION_CAMPAIGN', dimensions: '["campaign_id","stat_time_day"]',
      metrics: '["impressions","clicks","spend"]', start_date: window.startDate, end_date: window.endDate,
    });
    expect(requests[2].url.searchParams.get('page')).toBe('2');
  });

  it('pushes the exact campaign filter to TikTok recurring report and rejects filter violations', async () => {
    respond = (response, request) => {
      if (request.url.pathname === advertiserPath) {
        sendJson(response, { code: 0, data: { list: [{ advertiser_id: advertiserId, currency: 'USD', timezone: 'UTC' }] } });
      } else {
        sendJson(response, report(1, 1));
      }
    };
    const scoped = { campaignId, date: '2026-11-02', page: 1, signal: new AbortController().signal, currency: 'USD', timezone: 'UTC' };
    await expect(connector.readScopedDailyReportPage(scoped)).resolves.toMatchObject({
      timezone: 'UTC', currency: 'USD', records: [{ campaignId, spend: '19.75000000' }],
    });
    expect(JSON.parse(requests[1].url.searchParams.get('filtering') ?? '')).toEqual([
      { field_name: 'campaign_ids', filter_type: 'IN', filter_value: JSON.stringify([campaignId]) },
    ]);
    await expect(connector.readScopedDailyReportPage({ ...scoped, campaignId: '42' })).rejects.toMatchObject({ code: 'SCOPE_MISMATCH' });
    await expect(connector.readScopedDailyReportPage({ ...scoped, currency: 'EUR' })).rejects.toMatchObject({ code: 'SCOPE_MISMATCH' });
    expect(requests.filter(r => r.url.pathname === reportPath)).toHaveLength(2);
  });

  it('rejects a foreign advertiser, foreign report row and data outside the requested interval', async () => {
    respond = response => sendJson(response, { code: 0, data: { list: [{ advertiser_id: '123' }] } });
    await expect(connector.discoverAdvertiser()).rejects.toMatchObject({ code: 'SCOPE_MISMATCH' });
    respond = response => sendJson(response, report(1, 1, [{ ...row, advertiser_id: '123' }]));
    await expect(connector.readReportPage(window)).rejects.toMatchObject({ code: 'SCOPE_MISMATCH' });
    respond = response => sendJson(response, report(1, 1, [{
      ...row, dimensions: { ...row.dimensions, stat_time_day: '2026-11-04' },
    }]));
    await expect(connector.readReportPage(window)).rejects.toMatchObject({ code: 'SCOPE_MISMATCH' });
  });

  it('rejects malformed or unprovable pagination and preserves a known empty result', async () => {
    respond = response => sendJson(response, report(1, 0, []));
    expect(await connector.readReportPage(window)).toEqual({ records: [], nextPage: null });
    respond = response => sendJson(response, report(1, 3, []));
    await expect(connector.readReportPage(window)).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
    respond = response => sendJson(response, report(1, 3));
    await expect(connector.readReportPage({ ...window, page: 2 })).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
    respond = response => sendJson(response, report(1000, 1001));
    await expect(connector.readReportPage({ ...window, page: 1000 })).rejects.toMatchObject({ code: 'PAGINATION_LIMIT' });
    await expect(connector.readReportPage({ ...window, page: 1001 })).rejects.toMatchObject({ code: 'PAGINATION_LIMIT' });
    expect(requests).toHaveLength(4);
  });

  it('rejects invalid bounds, non-fixture credentials and non-loopback endpoints before any dispatch', async () => {
    expect(() => new TikTokMarketingConnector('https://business-api.tiktok.com', accessToken, advertiserId))
      .toThrow('INVALID_SCOPE');
    expect(() => new TikTokMarketingConnector(base, 'unknown-credential', advertiserId)).toThrow('INVALID_SCOPE');
    expect(() => new TikTokMarketingConnector(base, accessToken, '../123')).toThrow('INVALID_SCOPE');
    await expect(connector.readReportPage({ ...window, endDate: '2026-11-31' }))
      .rejects.toMatchObject({ code: 'INVALID_REPORT_INPUT' });
    await expect(connector.readReportPage({ ...window, page: 0 })).rejects.toMatchObject({ code: 'INVALID_REPORT_INPUT' });
    expect(requests).toHaveLength(0);
  });

  it('returns safe rate-limit and upstream errors and preserves caller-controlled retry and redirect refusal', async () => {
    respond = response => sendJson(response, { code: 40100, message: accessToken });
    await expect(connector.readReportPage(window)).rejects.toMatchObject({ code: 'RATE_LIMITED', message: 'RATE_LIMITED' });
    respond = response => sendJson(response, { message: accessToken }, 429);
    await expect(connector.readReportPage(window)).rejects.toMatchObject({ code: 'RATE_LIMITED', status: 429 });
    respond = response => response.writeHead(302, { Location: `${base}/redirect-target` }).end();
    await expect(connector.readReportPage(window)).rejects.toMatchObject({ code: 'PROVIDER_UNAVAILABLE' });
    expect(requests.map(request => request.url.pathname)).toEqual([reportPath, reportPath, reportPath]);
  });

  it('rejects malformed metrics and an oversized payload before yielding any records', async () => {
    respond = response => sendJson(response, report(1, 1, [{ ...row, metrics: { ...row.metrics, spend: 'nan' } }]));
    await expect(connector.readReportPage(window)).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
    respond = response => sendJson(response, { ...report(1, 1), extra: 'x'.repeat(1024 * 1024) });
    await expect(connector.readReportPage(window)).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
  });

  it('reads the inventory hierarchy using the scoped upstream campaign, ad-group and ad operations', async () => {
    const adGroupId = '1900000000000234567';
    const adId = '1900000000000345678';
    const anotherCampaignId = '1900000000000654310';
    const inventory = { advertiser_id: advertiserId, campaign_id: campaignId };
    const group = { ...inventory, adgroup_id: adGroupId };
    respond = (response, request) => {
      const page = Number(request.url.searchParams.get('page'));
      if (request.url.pathname.endsWith('/campaign/get/')) {
        if (!JSON.parse(request.url.searchParams.get('filtering') ?? '{}').campaign_ids) {
          sendJson(response, report(page, 2, page === 1 ? [inventory] : [{ ...inventory, campaign_id: anotherCampaignId }]));
          return;
        }
        sendJson(response, report(1, 1, [inventory]));
        return;
      }
      if (request.url.pathname.endsWith('/adgroup/get/')) {
        sendJson(response, report(1, 1, [group]));
        return;
      }
      sendJson(response, report(1, 1, [{ ...group, ad_id: adId }]));
    };

    const firstPage = await connector.readCampaignPage();
    expect(firstPage).toEqual({ records: [{ advertiserId, campaignId }], nextPage: 2 });
    await expect(connector.readCampaignPage({ page: firstPage.nextPage! })).resolves.toEqual({
      records: [{ advertiserId, campaignId: anotherCampaignId }], nextPage: null,
    });
    await expect(connector.readCampaignPage({ campaignId })).resolves.toEqual({ ...firstPage, nextPage: null });
    await expect(connector.readAdGroupPage({ campaignId, adGroupId })).resolves.toEqual({
      records: [{ advertiserId, campaignId, adGroupId }], nextPage: null,
    });
    await expect(connector.readAdPage({ campaignId, adGroupId, adId })).resolves.toEqual({
      records: [{ advertiserId, campaignId, adGroupId, adId }], nextPage: null,
    });
    expect(requests.map(request => [request.method, request.url.pathname, request.token])).toEqual([
      ['GET', '/open_api/v1.3/campaign/get/', accessToken],
      ['GET', '/open_api/v1.3/campaign/get/', accessToken],
      ['GET', '/open_api/v1.3/campaign/get/', accessToken],
      ['GET', '/open_api/v1.3/adgroup/get/', accessToken],
      ['GET', '/open_api/v1.3/ad/get/', accessToken],
    ]);
    expect(requests.every(request => request.url.searchParams.get('advertiser_id') === advertiserId)).toBe(true);
    expect(requests.map(request => JSON.parse(request.url.searchParams.get('filtering') ?? 'null'))).toEqual([
      {}, {}, { campaign_ids: [campaignId] }, { campaign_ids: [campaignId], adgroup_ids: [adGroupId] },
      { campaign_ids: [campaignId], adgroup_ids: [adGroupId], ad_ids: [adId] },
    ]);
    expect(JSON.parse(requests[4].url.searchParams.get('fields') ?? 'null')).toEqual([
      'advertiser_id', 'campaign_id', 'adgroup_id', 'ad_id',
    ]);
  });

  it('refuses unscoped, duplicated or invalid inventory entries without returning partial records', async () => {
    const adGroupId = '1900000000000234567';
    const adId = '1900000000000345678';
    const campaign = { advertiser_id: advertiserId, campaign_id: campaignId };
    const ad = { ...campaign, adgroup_id: adGroupId, ad_id: adId };
    respond = response => sendJson(response, report(1, 1, [campaign, { ...campaign, advertiser_id: '8765' }]));
    await expect(connector.readCampaignPage()).rejects.toMatchObject({ code: 'SCOPE_MISMATCH' });
    respond = response => sendJson(response, report(1, 1, [{ ...ad, campaign_id: '8765' }]));
    await expect(connector.readAdGroupPage({ campaignId })).rejects.toMatchObject({ code: 'SCOPE_MISMATCH' });
    respond = response => sendJson(response, report(1, 1, [{ ...ad, adgroup_id: '8765' }]));
    await expect(connector.readAdPage({ campaignId, adGroupId })).rejects.toMatchObject({ code: 'SCOPE_MISMATCH' });
    respond = response => sendJson(response, report(1, 1, [ad, ad]));
    await expect(connector.readAdPage({ campaignId, adGroupId })).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
    await expect(connector.readAdGroupPage({ campaignId: '../123' })).rejects.toMatchObject({ code: 'INVALID_SCOPE' });
    await expect(connector.readCampaignPage({ page: 1001 })).rejects.toMatchObject({ code: 'PAGINATION_LIMIT' });
    expect(requests).toHaveLength(4);
  });
});
