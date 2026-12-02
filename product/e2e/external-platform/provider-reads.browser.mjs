import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { chromium, expect } from '@playwright/test';

const product = fileURLToPath(new URL('../../', import.meta.url));
const frontend = fileURLToPath(new URL('../../../frontend/', import.meta.url));
const backend = 'http://127.0.0.1:3440';
const web = 'http://127.0.0.1:5174';
const cases = [
  { providerSurface: 'meta-ads', accountId: 'act_12345', target: { campaignId: 'fixture-111' },
    accessToken: 'meta-fixture-browser', currency: 'USD', timezone: 'Asia/Ho_Chi_Minh', path: '/v27.0/act_12345/insights',
    method: 'GET', result: { data: [{ account_id: '12345', account_currency: 'USD', campaign_id: 'fixture-111',
      date_start: '2026-11-01', date_stop: '2026-11-20', impressions: '42', spend: '3.50' }] } },
  { providerSurface: 'tiktok-campaigns', accountId: '456', target: { campaignId: 'fixture-123' },
    accessToken: 'tiktok-fixture-browser', path: '/open_api/v1.3/campaign/get/', method: 'GET',
    result: { code: 0, data: { list: [{ advertiser_id: '456', campaign_id: '123' }],
      page_info: { page: 1, page_size: 100, total_page: 1 } } } },
  { providerSurface: 'tiktok-ad-groups', accountId: '456', target: { campaignId: 'fixture-123', adGroupId: 'fixture-222' },
    accessToken: 'tiktok-fixture-browser', path: '/open_api/v1.3/adgroup/get/', method: 'GET',
    result: { code: 0, data: { list: [{ advertiser_id: '456', campaign_id: '123', adgroup_id: '222' }],
      page_info: { page: 1, page_size: 100, total_page: 1 } } } },
  { providerSurface: 'tiktok-ads', accountId: '456', target: { campaignId: 'fixture-123', adGroupId: 'fixture-222', adId: 'fixture-333' },
    accessToken: 'tiktok-fixture-browser', path: '/open_api/v1.3/ad/get/', method: 'GET',
    result: { code: 0, data: { list: [{ advertiser_id: '456', campaign_id: '123', adgroup_id: '222', ad_id: '333' }],
      page_info: { page: 1, page_size: 100, total_page: 1 } } } },
  { providerSurface: 'meta-lead-forms', accountId: '789', target: { formId: 'fixture-900' },
    accessToken: 'meta-fixture-forms', path: '/v27.0/789/leadgen_forms', method: 'GET',
    result: { data: [{ id: '900', page_id: '789' }] } },
  { providerSurface: 'google-ads-ad-groups', accountId: '9999999999', target: { adGroupId: 'fixture-222', campaignId: 'fixture-111' },
    accessToken: 'google-fixture-browser', developerToken: 'google-dev-fixture-browser',
    path: '/v25/customers/9999999999/googleAds:search', method: 'POST',
    result: { results: [{ customer: { id: '9999999999', currencyCode: 'USD' }, campaign: { id: '111' },
      adGroup: { id: '222', status: 'ENABLED' }, metrics: { clicks: '42' } }] } },
  { providerSurface: 'pancake-pos-orders', accountId: '99', target: { shopId: 'fixture-99' },
    accessToken: 'pancake-pos-fixture-browser', path: '/api/v1/shops/99/orders', method: 'GET',
    result: { success: true, data: [{ id: 42, shop_id: 99, status: 1 }], page_number: 1, total_pages: 2 } },
];
const scope = item => ({
  workspaceId: 'qa-browser-a', connectionId: 'fixture-browser-' + item.providerSurface,
  providerSurface: item.providerSurface, accountId: item.accountId, pageId: item.accountId, target: item.target,
});
const calls = [];
const emulator = createServer(async (request, response) => {
  const pathname = new URL(request.url ?? '/', 'http://localhost').pathname;
  const item = cases.find(entry => pathname === entry.path && request.method === entry.method);
  if (!item) return response.writeHead(404).end();
  if (request.method === 'POST') {
    let body = '';
    for await (const chunk of request) body += chunk;
    if (!JSON.parse(body).query.includes('campaign.id = 111')) return response.writeHead(400).end();
  }
  calls.push(item.providerSurface);
  return response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(item.result));
});
await new Promise(resolve => emulator.listen(0, '127.0.0.1', resolve));
const baseUrl = 'http://127.0.0.1:' + emulator.address().port;
const appEnv = {
  ...process.env, QA_CONTROL_SECRET: randomBytes(32).toString('hex'),
  AIL_RESEARCH_ENABLED: 'true', HYBRID_FIXTURE_ENABLED: 'true',
  AIL_SIGNING_SECRET: randomBytes(32).toString('hex'), AIL_SCOPE_ALLOWLIST: JSON.stringify(cases.map(scope)),
  HYBRID_API_FIXTURES_JSON: JSON.stringify(cases.map(item => ({
    ...scope(item), baseUrl, expiresAt: '2099-01-01T00:00:00Z', accessToken: item.accessToken,
    developerToken: item.developerToken, currency: item.currency, timezone: item.timezone,
  }))),
};
const children = [];
let log = '';
function start(args, cwd, env) {
  const child = spawn(process.execPath, args, { cwd, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  for (const stream of [child.stdout, child.stderr]) {
    stream.on('data', chunk => { log = (log + chunk).slice(-8_000); });
  }
  children.push(child);
}
async function ready(url) {
  for (let step = 0; step < 100; step++) {
    if (children.some(child => child.exitCode !== null)) throw Error('Fixture service exited');
    const result = await fetch(url).catch(() => null);
    if (result?.ok) return;
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw Error('Fixture service startup timed out');
}
async function openIntegrations(page, account) {
  await page.goto(backend + '/v1/operator');
  await page.locator('#signin').click();
  await expect(page).toHaveURL(/3441\/authorize/);
  await page.getByLabel('Account').selectOption(account);
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.locator('#session-status')).toHaveText('Signed in.');
  await page.goto(web + '/v1/app/');
  await page.locator('a[href*=integrations]').first().click();
}

let browser;
try {
  start(['e2e/r412/server.mjs'], product, appEnv);
  start(['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '5174'], frontend,
    { ...process.env, NORTH_START_BACKEND_URL: backend });
  await Promise.all([ready(backend + '/v1/operator'), ready(web + '/v1/app/')]);
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  await openIntegrations(page, 'admin');
  const chooser = page.getByLabel('Tài nguyên');
  for (const item of cases) {
    await chooser.selectOption(scope(item).connectionId);
    const [read] = await Promise.all([
      page.waitForResponse(response => response.url().endsWith('/v1/hybrid/provider-read') && response.request().method() === 'POST'),
      page.getByRole('button', { name: 'Đọc và lưu receipt' }).click(),
    ]);
    assert.equal(read.status(), 201, item.providerSurface);
    await expect(page.getByRole('status').filter({ hasText: 'Receipt' })).toContainText('UNKNOWN');
  }
  assert.deepEqual(calls, cases.map(item => item.providerSurface));

  const counts = await page.evaluate(async () => {
    const response = await fetch('/v1/integration/health');
    if (!response.ok) throw Error('Health response failed');
    const state = await response.json();
    return state.enrollments.map(item => [item.providerSurface, item.delivery.receiptCount]).sort();
  });
  assert.deepEqual(counts, cases.map(item => [item.providerSurface, 1]).sort());
  const foreign = await browser.newPage();
  await openIntegrations(foreign, 'foreign');
  const other = await foreign.evaluate(async () => {
    const paths = ['/v1/integration/provider-read/targets', '/v1/integration/health'];
    return Promise.all(paths.map(async path => {
      const res = await fetch(path);
      if (!res.ok) throw Error('Foreign workspace read failed');
      const body = await res.json();
      return { workspaceId: body.workspaceId, count: (body.enrollments ?? body.items).length };
    }));
  });
  assert.deepEqual(other, [{ workspaceId: 'qa-browser-b', count: 0 }, { workspaceId: 'qa-browser-b', count: 0 }]);
  await expect(foreign.getByRole('button', { name: 'Đọc và lưu receipt' })).toHaveCount(0);
  console.log(JSON.stringify({ result: 'PASS', synthetic: true, providerCalls: calls, receipts: counts, foreignWorkspaceDenied: true }));
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Provider browser fixture failed');
  console.error(log);
  process.exitCode = 1;
} finally {
  await browser?.close();
  for (const child of children) child.kill();
  emulator.closeAllConnections();
  await new Promise(resolve => emulator.close(resolve));
}
