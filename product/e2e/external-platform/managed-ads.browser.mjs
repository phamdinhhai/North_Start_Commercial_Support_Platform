import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { expect } from '@playwright/test';

const reportDate = '2026-12-01';
const timezone = 'Asia/Ho_Chi_Minh';
const tiktokAccount = '/open_api/v1.3/advertiser/info/';
const tiktokReport = '/open_api/v1.3/report/integrated/get/';

export function reportingFixtures(token) {
  const meta = { provider: 'meta-ads', accountId: 'act_98234', connectionId: randomUUID(), scopes: ['ads_read'], token: token() };
  const tiktok = { provider: 'tiktok-ads', accountId: '7234567', connectionId: randomUUID(), scopes: ['ads.reporting.read'], token: token() };
  const metaPath = `/v27.0/${meta.accountId}/insights`;
  return [
    {
      ...meta, endpoint: 'acquire-meta', nativeResourceId: `${meta.accountId}/campaigns/42`, name: 'Meta Durable Browser Campaign',
      metrics: { impressions: '59', spend: '18.123456' }, dispatches: [metaPath],
      input: { campaignId: 'fixture-42', periodStart: reportDate, periodEnd: reportDate, accountTimezone: timezone, currency: 'USD' },
    },
    {
      ...tiktok, endpoint: 'acquire-tiktok', nativeResourceId: `advertisers/${tiktok.accountId}/campaigns/654321`,
      metrics: { impressions: '61', clicks: '0', spend: '24.123456' }, dispatches: [tiktokAccount, tiktokReport],
      input: { campaignIds: ['654321'], reportDate, accountTimezone: timezone, queryShape: 'tiktok-basic-auction-campaign-local-day-v1' },
    },
  ];
}

export function serveManagedAds(fixtures, calls, request, url, response) {
  const provider = fixtures.find(fixture => fixture.dispatches.includes(url.pathname));
  if (!provider) return false;
  calls.push(url.pathname);
  const send = body => response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(body));
  const deny = () => response.writeHead(403).end();
  const query = url.searchParams;
  if (request.method !== 'GET') return deny();
  if (provider.provider === 'meta-ads') {
    if (request.headers.authorization !== `Bearer ${provider.token}` || query.has('access_token') || query.get('level') !== 'campaign' ||
        query.get('time_range') !== JSON.stringify({ since: reportDate, until: reportDate })) return deny();
    return send({ data: [{ account_id: provider.accountId.slice(4), account_currency: 'USD', campaign_id: '42',
      campaign_name: provider.name, date_start: reportDate, date_stop: reportDate, ...provider.metrics }] });
  }
  if (request.headers['access-token'] !== provider.token) return deny();
  if (url.pathname === tiktokAccount) {
    if (query.get('advertiser_ids') !== JSON.stringify([provider.accountId])) return deny();
    return send({ code: 0, data: { list: [{ advertiser_id: provider.accountId, currency: 'USD', timezone }] } });
  }
  if (query.get('advertiser_id') !== provider.accountId || query.get('data_level') !== 'AUCTION_CAMPAIGN' ||
      query.get('start_date') !== reportDate || query.get('end_date') !== reportDate) return deny();
  return send({ code: 0, data: { list: [{ dimensions: { campaign_id: '654321', stat_time_day: `${reportDate} 00:00:00` },
    metrics: provider.metrics }], page_info: { page: 1, page_size: 100, total_page: 1 } } });
}

export function acquireManagedAds(page, fixture, connectionId = fixture.connectionId) {
  return page.evaluate(async ({ endpoint, payload }) => {
    const session = await (await fetch('/v1/auth/session')).json();
    const response = await fetch(`/v1/ads/reporting/${endpoint}`, { method: 'POST',
      headers: { 'content-type': 'application/json', 'X-CSRF-Token': session.csrfToken }, body: JSON.stringify(payload) });
    return { status: response.status, body: await response.json() };
  }, { endpoint: fixture.endpoint, payload: { ...fixture.input, connectionId } });
}

export async function readManagedAds(page, fixture) {
  const reporting = await page.evaluate(async provider => {
    const response = await fetch(`/v1/ads/reporting?provider=${provider}`);
    return { status: response.status, data: await response.json() };
  }, fixture.provider);
  assert.equal(reporting.status, 200);
  assert.equal(reporting.data.attribution, 'UNKNOWN');
  assert.equal(reporting.data.revenue, 'UNKNOWN');
  return reporting.data.items;
}

export async function adsMetricCell(page, row, column) {
  const headers = await page.getByTestId('ads-reporting').getByRole('columnheader').allTextContents();
  const index = headers.indexOf(column);
  assert.ok(index >= 0, `Missing Ads column: ${column}`);
  return row.getByRole('cell').nth(index);
}

export async function assertManagedAdsRows(page, fixture) {
  const rows = await readManagedAds(page, fixture);
  assert.equal(rows.length, 1, fixture.provider);
  const row = rows[0];
  for (const [key, value] of Object.entries({ provider: fixture.provider, connectionId: fixture.connectionId,
    advertiserScope: fixture.accountId, nativeResourceId: fixture.nativeResourceId,
    periodStart: reportDate, periodEnd: reportDate, accountTimezone: timezone, currency: 'USD',
    units: 'currency-major-decimal', completeness: 'unknown', revision: 0, credentialVersion: 1 })) {
    assert.equal(row[key], value, `${fixture.provider} ${key}`);
  }
  assert.deepEqual(row.latestMetrics, fixture.metrics);
  assert.equal(row.contextDigest.provider, fixture.provider);
  await page.getByTestId('ads-view-daily-btn').click();
  const rendered = page.getByTestId('ads-reporting').getByRole('row')
    .filter({ hasText: fixture.nativeResourceId });
  await expect(rendered).toContainText(fixture.name ?? /Chưa có tên từ nền tảng|Chưa có dữ liệu/);
  await expect(rendered).toContainText('USD / currency-major-decimal');
  await expect(rendered).toContainText(reportDate);
  await expect(rendered).toContainText(timezone);
  await expect(rendered).toContainText(fixture.metrics.spend);
  await expect(await adsMetricCell(page, rendered, 'Lượt hiển thị')).toHaveText(fixture.metrics.impressions);
  await expect(await adsMetricCell(page, rendered, 'Lượt nhấp')).toHaveText(fixture.metrics.clicks ?? 'Chưa có dữ liệu');
  const ctr = fixture.metrics.clicks == null ? 'Chưa có dữ liệu'
    : `${(Number(fixture.metrics.clicks) / Number(fixture.metrics.impressions) * 100).toFixed(2)}%`;
  await expect(await adsMetricCell(page, rendered, 'CTR')).toHaveText(ctr);
  const spend = await adsMetricCell(page, rendered, 'Chi tiêu');
  await expect(spend).toHaveText(fixture.metrics.spend);
  await expect(spend).toBeInViewport();
  return row.id;
}

export async function assertAdsAvailabilityStates(page, url) {
  const reporting = '**/v1/ads/reporting*';
  let release;
  const held = new Promise(resolve => { release = resolve; });
  const holdReporting = async route => { await held; await route.continue(); };
  await page.route(reporting, holdReporting);
  try {
    await page.goto(url);
    await expect(page.getByTestId('ads-reporting-loading')).toBeVisible();
  } finally {
    release();
    await page.unrouteAll({ behavior: 'wait' });
  }
  await expect(page.getByTestId('ads-reporting-empty')).toBeVisible();

  const failReporting = route => route.fulfill({ status: 503, json: { code: 'REPORTING_UNAVAILABLE' } });
  await page.route(reporting, failReporting);
  try {
    await page.reload();
    await expect(page.getByTestId('ads-reporting-error')).toBeVisible();
  } finally {
    await page.unroute(reporting, failReporting);
  }
}
