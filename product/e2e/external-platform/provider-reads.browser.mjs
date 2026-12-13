import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { setTimeout as wait } from 'node:timers/promises';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { mkdirSync } from 'node:fs';
import { chromium, expect } from '@playwright/test';
import { Client } from 'pg';
import { validateRootDatabase } from '../../scripts/hybrid-browser/durable-e2e-policy.mjs';
import { acquireManagedAds, assertAdsAvailabilityStates, assertManagedAdsRows, readManagedAds, reportingFixtures, serveManagedAds } from './managed-ads.browser.mjs';
import { verifyKnowledgeBrowser } from './knowledge.browser.mjs';
import { serveMetaFormBrowserFixture, verifyMetaBrowserContext } from './meta-context.browser.mjs';
import { startGoogleAdsDonor, verifyGoogleAdsDonor, verifyGoogleAdsDonorDenied,
  startMetaAdsDonor, verifyMetaAdsDonor, verifyMetaAdsDonorDenied,
  startTikTokAdsDonor, verifyTikTokAdsDonor, verifyTikTokAdsDonorDenied } from '../../scripts/mcp-interop/google-ads-durable.browser.mjs';

const product = fileURLToPath(new URL('../../', import.meta.url));
const frontend = fileURLToPath(new URL('../../../frontend/', import.meta.url));
const backend = 'http://127.0.0.1:3440';
const web = 'http://127.0.0.1:5174';
const dbTarget = validateRootDatabase(process.env.QA_DATABASE_URL, process.env.DATABASE_URL);
if (!/^\/qa_browser_[a-z0-9_]+$/.test(dbTarget.pathname)) throw new Error('Expected a disposable browser fixture database');
const donorPython = process.env.QA_GOOGLE_ADS_DONOR_PYTHON;
const metaDonorCheckout = process.env.QA_META_ADS_DONOR_CHECKOUT;
const tiktokDonorCheckout = process.env.QA_TIKTOK_ADS_DONOR_CHECKOUT;
if (process.env.CI === 'true' && (!donorPython || !metaDonorCheckout || !tiktokDonorCheckout)) {
  throw new Error('Hosted acceptance requires the three pinned Ads MCP donors');
}
const pageId = 'fixture-browser-managed-page';
const conversationId = 'fixture-browser-managed-conversation';
const managed = {
  workspaceId: 'qa-browser-a', providerSurface: 'pancake-conversations', accountId: pageId, pageId,
  connectionId: randomUUID(), target: { pageId, conversationId },
};
const opaque = () => randomBytes(32).toString('base64url');
const managedToken = 'oauth-fixture-' + opaque();
const googleToken = 'oauth-fixture-' + opaque();
const googleConnectionId = randomUUID();
const googleAccountId = '9999999999';
const adsFixtures = reportingFixtures(() => 'oauth-fixture-' + opaque());
const metaAds = adsFixtures.find(fixture => fixture.provider === 'meta-ads');
const tiktokAds = adsFixtures.find(fixture => fixture.provider === 'tiktok-ads');
const oauthFixtures = [
  { ...managed, provider: 'pancake', scopes: ['messages.read'], token: managedToken },
  { connectionId: googleConnectionId, provider: 'google-ads', accountId: googleAccountId, scopes: ['ads.reporting.read'], token: googleToken },
  ...adsFixtures,
];
const authorizationTargets = new Map();
const pendingCodes = new Map();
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
  { providerSurface: 'meta-page-conversations', accountId: '987', target: { conversationId: 'fixture-t_browser' },
    accessToken: 'meta-fixture-conversations', path: '/v27.0/987/conversations', method: 'GET',
    result: { data: [{ id: 't_browser' }] } },
  { providerSurface: 'meta-page-message-history', accountId: '988', target: { conversationId: 'fixture-t_history' },
    accessToken: 'meta-fixture-history', path: '/v27.0/t_history/messages', method: 'GET',
    result: { data: [{ id: 'm_browser' }] } },
  { providerSurface: 'google-ads-ad-groups', accountId: '9999999999', target: { adGroupId: 'fixture-222', campaignId: 'fixture-111' },
    accessToken: 'google-fixture-browser', developerToken: 'google-dev-fixture-browser',
    path: '/v25/customers/9999999999/googleAds:search', method: 'POST',
    result: { results: [{ customer: { id: '9999999999', currencyCode: 'USD' }, campaign: { id: '111' },
      adGroup: { id: '222', status: 'ENABLED' }, metrics: { clicks: '42' } }] } },
  { providerSurface: 'google-ads', accountId: '9999999999', target: { campaignId: 'fixture-111' },
    accessToken: 'google-fixture-browser', developerToken: 'google-dev-fixture-browser',
    path: '/v25/customers/9999999999/googleAds:search', method: 'POST',
    result: { results: [{ customer: { id: '9999999999', currencyCode: 'USD' }, campaign: { id: '111', name: 'Browser Durable Campaign' }, metrics: { impressions: '42', clicks: null, costMicros: '1200' } }] } },
  { providerSurface: 'pancake-pos-orders', accountId: '99', target: { shopId: 'fixture-99' },
    accessToken: 'pancake-pos-fixture-browser', path: '/api/v1/shops/99/orders', method: 'GET',
    result: { success: true, data: [{ id: 42, shop_id: 99, status: 1 }], page_number: 1, total_pages: 2 } },
  { providerSurface: 'pancake-pos-product-variations', accountId: '99', target: { shopId: 'fixture-99' },
    accessToken: 'pancake-pos-fixture-browser', path: '/api/v1/shops/99/products/variations', method: 'GET',
    result: { success: true, data: [{ id: 'e190db2b-1163-4cc3-b956-7a9528fbf5ef',
      product_id: '3b98a639-9d40-4faa-a692-6662f20e128d', is_hidden: false, is_locked: false }],
    page_number: 1, total_pages: 2 } },
];
const scope = item => ({
  workspaceId: 'qa-browser-a', connectionId: 'fixture-browser-' + item.providerSurface,
  providerSurface: item.providerSurface, accountId: item.accountId, pageId: item.accountId, target: item.target,
});
const calls = [];
const adsCalls = [];
let googleManagedCalls = 0;
const emulator = createServer(async (request, response) => {
  const url = new URL(request.url ?? '/', 'http://localhost');
  if (serveMetaFormBrowserFixture(request, url, response)) return;
  const { pathname } = url;
  const send = value => response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(value));
  if (pathname === '/authorize' && request.method === 'GET') {
    if (url.searchParams.get('code_challenge_method') !== 'S256') return response.writeHead(400).end();
    const state = url.searchParams.get('state');
    const fixture = authorizationTargets.get(state);
    authorizationTargets.delete(state);
    if (!fixture || url.searchParams.get('scope') !== fixture.scopes.join(' ')) return response.writeHead(400).end();
    const code = 'oauth-fixture-' + opaque();
    pendingCodes.set(code, { challenge: url.searchParams.get('code_challenge'), fixture });
    const redirect = new URL('/callback', baseUrl);
    redirect.search = new URLSearchParams({ code, state }).toString();
    return response.writeHead(302, { location: redirect.toString() }).end();
  }
  if (pathname === '/token' && request.method === 'POST') {
    let body = '';
    for await (const chunk of request) body += chunk;
    const form = new URLSearchParams(body);
    const code = form.get('code');
    const pending = pendingCodes.get(code);
    pendingCodes.delete(code);
    if (!pending || pending.challenge !== createHash('sha256').update(form.get('code_verifier') ?? '').digest('base64url')) {
      return response.writeHead(400).end();
    }
    const { token, scopes, accountId } = pending.fixture;
    return send({ token_type: 'Bearer', expires_in: 600, access_token: token, scope: scopes.join(' '), account_id: accountId });
  }
  if (serveManagedAds(adsFixtures, adsCalls, request, url, response)) return;
  if (pathname === `/api/public_api/v1/pages/${pageId}/conversations/${conversationId}/messages`) {
    if (request.method !== 'GET' || url.search || request.headers.authorization !== 'Bearer ' + managedToken) {
      return response.writeHead(403).end();
    }
    calls.push(managed.providerSurface);
    return send({ success: true, page_id: pageId, conversation_id: conversationId });
  }
  if (pathname === '/v27.0/988/conversations' && request.method === 'GET' &&
      url.searchParams.get('access_token') === 'meta-fixture-history' && url.searchParams.get('platform') === 'messenger') {
    return send({ data: [{ id: 't_history' }] });
  }
  if (pathname === '/v27.0/900/leads' && request.method === 'GET' &&
      url.searchParams.get('access_token') === 'meta-fixture-forms' && !url.search.includes('field_data')) {
    return send({ data: [{ id: '901', form_id: '900', created_time: '2026-11-03T10:30:00+0000' }] });
  }
  let googleCampaign = false;
  let requestBody;
  if (request.method === 'POST') {
    let body = '';
    for await (const chunk of request) body += chunk;
    requestBody = JSON.parse(body);
    if (!requestBody.query.includes('campaign.id = 111')) return response.writeHead(400).end();
    if (request.headers.authorization === 'Bearer ' + googleToken) {
      googleManagedCalls++;
      if (pathname !== `/v25/customers/${googleAccountId}/googleAds:search` ||
          !requestBody.query.includes('customer.time_zone') ||
          !requestBody.query.includes("segments.date BETWEEN '2026-11-01' AND '2026-11-20'")) return response.writeHead(403).end();
      return send({ results: [{ customer: { id: googleAccountId, currencyCode: 'USD', timeZone: 'Asia/Ho_Chi_Minh' },
        campaign: { id: '111', name: 'Browser Durable Campaign' }, metrics: { impressions: '42', clicks: null, costMicros: '1200' } }] });
    }
    googleCampaign = !requestBody.query.includes('ad_group.id');
  }
  const item = cases.find(entry => pathname === entry.path && request.method === entry.method &&
    (!googleCampaign || entry.providerSurface === 'google-ads'));
  if (!item) return response.writeHead(404).end();
  calls.push(item.providerSurface);
  return response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(item.result));
});
await new Promise(resolve => emulator.listen(0, '127.0.0.1', resolve));
const baseUrl = 'http://127.0.0.1:' + emulator.address().port;
const appEnv = {
  ...process.env, QA_CONTROL_SECRET: randomBytes(32).toString('hex'),
  PILOT_STORE_MODE: 'postgres', DATABASE_URL: dbTarget.href,
  KNOWLEDGE_ENABLED: 'true',
  AIL_RESEARCH_ENABLED: 'true', HYBRID_FIXTURE_ENABLED: 'true',
  AIL_SIGNING_SECRET: randomBytes(32).toString('hex'), AIL_SCOPE_ALLOWLIST: JSON.stringify([...cases.map(scope), managed]),
  EXTERNAL_OAUTH_FIXTURE_ENABLED: 'true', EXTERNAL_OAUTH_FIXTURE_CUSTODY_KEY: randomBytes(32).toString('base64'),
  PANCAKE_TAG_FIXTURE_ENABLED: 'true', PANCAKE_TAG_FIXTURE_JSON: JSON.stringify({
    workspaceId: managed.workspaceId, connectionId: managed.connectionId, pageId, conversationId, tagRef: 'fixture-follow-up',
  }),
  META_LEAD_ADS_FIXTURES_JSON: JSON.stringify([{
    workspaceId: 'qa-browser-a', connectionId: 'fixture-browser-meta-lead-forms', accountId: '789', pageId: '789',
    formId: '900', baseUrl, expiresAt: '2099-01-01T00:00:00Z',
    accessToken: 'meta-fixture-forms', appSecret: 'meta-lead-webhook-fixture-' + opaque(),
  }]),
  EXTERNAL_OAUTH_FIXTURE_JSON: JSON.stringify({
    authorizeUrl: baseUrl + '/authorize', redirectUri: baseUrl + '/callback', tokenUrl: baseUrl + '/token',
    clientId: 'oauth-fixture-browser', pancakeReadBaseUrl: baseUrl + '/', googleAdsReadBaseUrl: baseUrl + '/',
    metaAdsReadBaseUrl: baseUrl + '/', tiktokAdsReadBaseUrl: baseUrl + '/',
    connections: oauthFixtures.map(({ connectionId, provider, accountId, scopes }) =>
      ({ workspaceId: managed.workspaceId, connectionId, provider, accountId, scopes })),
  }),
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
  return child;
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
  const syncTab = page.getByRole('tab', { name: /Lịch sử đồng bộ/i });
  await syncTab.waitFor({ timeout: 10000 });
  await syncTab.click();
  const diagnostics = page.locator('summary', { hasText: 'Chẩn đoán & Công cụ môi trường cách ly' });
  await diagnostics.first().waitFor({ timeout: 10000 });
  await diagnostics.first().click();
}

let browser;
let donor;
let metaDonor;
let tiktokDonor;
try {
  if (donorPython) {
    donor = await startGoogleAdsDonor({ python: donorPython, accountId: googleAccountId, token: googleToken, cwd: product });
    appEnv.NORTHSTAR_DONOR_GOOGLE_MCP_URL = donor.endpointUrl;
  }
  if (donorPython && metaDonorCheckout) {
    metaDonor = await startMetaAdsDonor({ python: donorPython, checkout: metaDonorCheckout,
      accountId: metaAds.accountId, token: metaAds.token, cwd: product });
    appEnv.NORTHSTAR_DONOR_META_MCP_URL = metaDonor.endpointUrl;
  }
  if (donorPython && tiktokDonorCheckout) {
    tiktokDonor = await startTikTokAdsDonor({ python: donorPython, checkout: tiktokDonorCheckout,
      accountId: tiktokAds.accountId, token: tiktokAds.token, cwd: product });
    appEnv.NORTHSTAR_DONOR_TIKTOK_MCP_URL = tiktokDonor.endpointUrl;
  }
  const originalBackend = start(['e2e/r412/server.mjs'], product, appEnv);
  start(['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '5174'], frontend,
    { ...process.env, NORTH_START_BACKEND_URL: backend });
  await Promise.all([ready(backend + '/v1/operator'), ready(web + '/v1/app/')]);
  const seed = new Client({ connectionString: dbTarget.href });
  try {
    await seed.connect();
    for (const { connectionId, provider, accountId } of oauthFixtures) {
      const route = provider === 'pancake' ? 'pancake-synthetic' : `${provider}-reporting`;
      await seed.query(`INSERT INTO source_connection (id,workspace_id,provider,route,page_id,status)
        VALUES($1,$2,$3,$4,$5,'active')`, [connectionId, managed.workspaceId, provider, route, accountId]);
    }
  } finally {
    await seed.end();
  }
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
  await chooser.selectOption(managed.connectionId);
  await expect(page.getByText('Chưa cấp quyền OAuth')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Đọc và lưu receipt' })).toBeDisabled();
  const oauth = async (action, payload) => page.evaluate(async ({ action, payload }) => {
    const session = await (await fetch('/v1/auth/session')).json();
    const result = await fetch('/v1/integration/oauth-fixture/' + action, { method: 'POST',
      headers: { 'content-type': 'application/json', 'X-CSRF-Token': session.csrfToken }, body: JSON.stringify(payload) });
    if (result.status !== 201) throw Error('OAuth fixture request failed');
    return result.json();
  }, { action, payload });
  const credentials = new Map();
  for (const fixture of oauthFixtures) {
    const start = await oauth('start', { connectionId: fixture.connectionId });
    const state = new URL(start.authorizationUrl).searchParams.get('state');
    authorizationTargets.set(state, fixture);
    const approval = await fetch(start.authorizationUrl, { redirect: 'manual' });
    assert.equal(approval.status, 302, fixture.provider);
    const params = new URL(approval.headers.get('location')).searchParams;
    const status = await oauth('callback', { state: params.get('state'), code: params.get('code') });
    assert.equal(status.state, 'CONFIGURED', fixture.provider);
    assert.ok(!JSON.stringify(status).includes(fixture.token));
    credentials.set(fixture.provider, status.credentialId);
  }
  const googleMcpProvenance = donor && await verifyGoogleAdsDonor({ page, connectionId: googleConnectionId, accountId: googleAccountId, dbTarget, donor });
  const metaMcpProvenance = metaDonor && await verifyMetaAdsDonor({ page, connectionId: metaAds.connectionId,
    accountId: metaAds.accountId, dbTarget, donor: metaDonor });
  const tiktokMcpProvenance = tiktokDonor && await verifyTikTokAdsDonor({ page, connectionId: tiktokAds.connectionId,
    accountId: tiktokAds.accountId, dbTarget, donor: tiktokDonor });
  await assertAdsAvailabilityStates(page, web + '/v1/app/#/ads');
  const googleAcquisition = await page.evaluate(async connectionId => {
    const session = await (await fetch('/v1/auth/session')).json();
    const response = await fetch('/v1/ads/reporting/acquire', { method: 'POST', credentials: 'same-origin',
      headers: { 'content-type': 'application/json', 'X-CSRF-Token': session.csrfToken },
      body: JSON.stringify({ connectionId, campaignIds: ['111'], periodStart: '2026-11-01', periodEnd: '2026-11-20', accountTimezone: 'Asia/Ho_Chi_Minh', queryShape: 'campaign.metrics.v1' }) });
    return { status: response.status, body: await response.json() };
  }, googleConnectionId);
  assert.equal(googleAcquisition.status, 201, JSON.stringify(googleAcquisition.body));
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Báo cáo chiến dịch' })).toBeVisible();
  const googleRow = page.getByTestId('ads-reporting').getByRole('row')
    .filter({ hasText: 'customers/9999999999/campaigns/111' });
  await expect(googleRow).toContainText('Browser Durable Campaign');
  const adsHeaders = await page.getByTestId('ads-reporting').getByRole('columnheader').allTextContents();
  for (const column of ['Lượt nhấp', 'CTR']) {
    const index = adsHeaders.indexOf(column);
    assert.ok(index >= 0, `Missing Ads column: ${column}`);
    await expect(googleRow.getByRole('cell').nth(index)).toHaveText('Chưa có dữ liệu');
  }
  mkdirSync('artifacts', { recursive: true });
  await page.screenshot({ path: 'artifacts/google-ads-durable-reporting.png', fullPage: true });
  const googleReporting = await page.evaluate(async () => (await (await fetch('/v1/ads/reporting?provider=google-ads')).json()));
  assert.equal(googleReporting.items.length, 1);
  assert.equal(googleReporting.items[0].nativeResourceId, 'customers/9999999999/campaigns/111');
  const adsObservationIds = new Map();
  for (const fixture of adsFixtures) {
    assert.deepEqual(await readManagedAds(page, fixture), []);
    const wrongProvider = await acquireManagedAds(page, fixture, googleConnectionId);
    assert.equal(wrongProvider.status, 403, JSON.stringify(wrongProvider));
    const acquired = await acquireManagedAds(page, fixture);
    assert.equal(acquired.status, 201, JSON.stringify(acquired));
    await page.reload();
    adsObservationIds.set(fixture.provider, await assertManagedAdsRows(page, fixture));
    await page.screenshot({ path: `artifacts/${fixture.provider}-durable-reporting.png`, fullPage: true });
  }
  const expectedAdsCalls = adsFixtures.flatMap(item => item.dispatches);
  assert.deepEqual(adsCalls, expectedAdsCalls);
  const stopped = once(originalBackend, 'exit');
  originalBackend.kill();
  await stopped;
  children.splice(children.indexOf(originalBackend), 1);
  const restoredBackend = start(['e2e/r412/server.mjs'], product, { ...appEnv, QA_MANAGED_OAUTH_RESTART: 'true' });
  assert.notEqual(restoredBackend.pid, originalBackend.pid);
  await ready(backend + '/v1/operator');
  assert.equal(await page.evaluate(async () => (await (await fetch('/v1/auth/session')).json()).authenticated), false);
  await openIntegrations(page, 'admin');
  const replayReadyAt = new Map();
  for (const fixture of adsFixtures) {
    const replayed = await acquireManagedAds(page, fixture);
    assert.equal(replayed.status, 201, JSON.stringify(replayed));
    const rows = await readManagedAds(page, fixture);
    assert.deepEqual(rows.map(row => [row.id, row.revision]), [[adsObservationIds.get(fixture.provider), 0]]);
    // The shared provider budget admits one request per connection per second.
    replayReadyAt.set(fixture.provider, performance.now() + 1_000);
  }
  assert.deepEqual(adsCalls, [...expectedAdsCalls, ...expectedAdsCalls]);
  await chooser.selectOption(managed.connectionId);
  await expect(page.getByText('Credential OAuth đang hoạt động', { exact: false })).toBeVisible();
  await page.getByRole('button', { name: 'Đọc và lưu receipt' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Receipt' })).toContainText('UNKNOWN');
  await page.getByRole('button', { name: 'Thu hồi credential' }).click();
  await expect(page.getByText('Credential đã thu hồi', { exact: false })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Đọc và lưu receipt' })).toBeDisabled();
  const expectedSurfaces = [...cases.filter(item => item.providerSurface !== 'google-ads').map(item => item.providerSurface), managed.providerSurface];
  for (const surface of expectedSurfaces) assert.ok(calls.includes(surface), `missing provider dispatch ${surface}`);
  assert.equal(googleManagedCalls, 1, 'durable Google acquisition dispatches once with the requested reporting period');

  const counts = await page.evaluate(async () => {
    const response = await fetch('/v1/integration/health');
    if (!response.ok) throw Error('Health response failed');
    const state = await response.json();
    return state.enrollments.map(item => [item.providerSurface, item.delivery.receiptCount]).sort();
  });
  const expectedCounts = [...expectedSurfaces, 'google-ads'];
  assert.deepEqual(counts, expectedCounts.map(surface => [surface, 1]).sort());
  const metaBrowserDb = new Client({ connectionString: dbTarget.href });
  let metaBrowserContext;
  try {
    await metaBrowserDb.connect();
    metaBrowserContext = await verifyMetaBrowserContext({ browser, admin: page, emulatorOrigin: baseUrl, database: metaBrowserDb });
  } finally {
    await metaBrowserDb.end();
  }
  const leadStatus = page.getByRole('status').filter({ hasText: 'Receipt' });
  await page.getByLabel('Từ ngày UTC').fill('2026-11-01');
  // The fixture connection has a one-second provider admission cadence.
  await new Promise(resolve => setTimeout(resolve, 1_010));
  await page.getByRole('button', { name: 'Tìm lead theo form' }).click();
  await expect(leadStatus).toContainText('UNKNOWN · Mới 0 · Đã thấy 1');
  const governedStatus = active => active.getByRole('status').filter({ hasText: 'Đề xuất' });
  const governedId = active => active.getByLabel('Mã đề xuất');
  const openTagTools = active => active.getByText('Công cụ gắn thẻ Pancake', { exact: true }).click();
  await openTagTools(page);
  await page.getByRole('button', { name: 'Tạo đề xuất gắn thẻ' }).click();
  await expect(governedStatus(page)).toHaveText('Đề xuất · PROPOSED');
  const proposalId = await governedId(page).inputValue();
  const proposalPath = '/v1/source-integrations/connections/' + managed.connectionId + '/governed-tag-proposals/' + proposalId;
  await page.getByRole('button', { name: 'Xem trước' }).click();
  await expect(governedStatus(page)).toHaveText('Đề xuất · PREVIEWED');
  await expect(page.getByText('Cần một quản trị viên khác phê duyệt.')).toBeVisible();
  assert.equal(await page.evaluate(async path => {
    const session = await (await fetch('/v1/auth/session')).json();
    const proposal = await (await fetch(path)).json();
    return (await fetch(path + '/authorize', { method: 'POST',
      headers: { 'content-type': 'application/json', 'X-CSRF-Token': session.csrfToken },
      body: JSON.stringify({ reason: 'Self-approval regression', reviewedArgumentDigest: proposal.preview.reviewedArgumentDigest,
        reviewedPreviewDigest: proposal.preview.reviewedPreviewDigest }) })).status;
  }, proposalPath), 403);
  const reviewer = await browser.newPage();
  await openIntegrations(reviewer, 'recipient');
  await openTagTools(reviewer);
  await governedId(reviewer).fill(proposalId);
  await reviewer.getByRole('button', { name: 'Mở đề xuất' }).click();
  await expect(governedStatus(reviewer)).toHaveText('Đề xuất · PREVIEWED');
  await reviewer.getByRole('button', { name: 'Phê duyệt mô phỏng' }).click();
  await expect(governedStatus(reviewer)).toHaveText('Đề xuất · AUTHORIZED');
  await reviewer.getByRole('button', { name: 'Chạy mô phỏng' }).click();
  await expect(governedStatus(reviewer)).toContainText('UNKNOWN');
  await expect(reviewer.getByRole('button', { name: 'Chạy mô phỏng' })).toHaveCount(0);
  await reviewer.getByRole('button', { name: 'Kiểm tra lại hiệu ứng' }).click();
  await expect(governedStatus(reviewer)).toHaveText('Đề xuất · SUCCEEDED_VERIFIED · EXECUTED');
  const evidence = new Client({ connectionString: dbTarget.href });
  try {
    await evidence.connect();
    const starts = await evidence.query(`SELECT count(*)::int AS n FROM governed_action_event
      WHERE proposal_id=$1 AND event_type='EXECUTION_STARTED'`, [proposalId]);
    assert.equal(starts.rows[0].n, 1);
  } finally {
    await evidence.end();
  }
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
  await openTagTools(foreign);
  await expect(foreign.getByRole('status').filter({ hasText: 'Chưa có cấu hình gắn thẻ' })).toBeVisible();
  await expect(foreign.getByRole('button', { name: 'Tạo đề xuất gắn thẻ' })).toHaveCount(0);
  assert.equal(await foreign.evaluate(async path => (await fetch(path)).status, proposalPath), 404);
  await verifyKnowledgeBrowser(page, foreign);
  for (const fixture of adsFixtures) {
    assert.deepEqual(await readManagedAds(foreign, fixture), []);
    const foreignAcquisition = await acquireManagedAds(foreign, fixture);
    assert.equal(foreignAcquisition.status, 404, JSON.stringify(foreignAcquisition));
    const revoked = await oauth('revoke', { credentialId: credentials.get(fixture.provider) });
    assert.equal(revoked.state, 'REVOKED');
    const remaining = replayReadyAt.get(fixture.provider) - performance.now();
    if (remaining > 0) await wait(Math.ceil(remaining));
    const revokedAcquisition = await acquireManagedAds(page, fixture);
    assert.equal(revokedAcquisition.status, 403, JSON.stringify(revokedAcquisition));
    assert.equal(revokedAcquisition.body.code, 'CREDENTIAL_UNAVAILABLE');
    assert.deepEqual((await readManagedAds(page, fixture)).map(row => row.id), [adsObservationIds.get(fixture.provider)]);
  }
  assert.deepEqual(adsCalls, [...expectedAdsCalls, ...expectedAdsCalls]);
  const googleMcp = donor && await verifyGoogleAdsDonorDenied({ page, foreign, connectionId: googleConnectionId,
    dbTarget, provenanceId: googleMcpProvenance, donor, revoke: () => oauth('revoke', { credentialId: credentials.get('google-ads') }) });
  const metaMcp = metaDonor && await verifyMetaAdsDonorDenied({ page, foreign, connectionId: metaAds.connectionId,
    dbTarget, provenanceId: metaMcpProvenance, donor: metaDonor });
  const tiktokMcp = tiktokDonor && await verifyTikTokAdsDonorDenied({ page, foreign, connectionId: tiktokAds.connectionId,
    dbTarget, provenanceId: tiktokMcpProvenance, donor: tiktokDonor });
  console.log(JSON.stringify({ result: 'PASS', synthetic: true, providerCalls: calls, receipts: counts,
    managedOAuthReadAndRevoke: true, managedOAuthSurvivedProcessRestart: true, governedTagVerified: true,
    metaFormDiscoveryCrossEnrollment: true, metaBrowserContext, foreignWorkspaceDenied: true, knowledgeBrowser: true,
    managedAdsObservationIds: Object.fromEntries(adsObservationIds), managedAdsDispatches: adsCalls, googleMcp, metaMcp, tiktokMcp }));
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Provider browser fixture failed');
  console.error(log);
  process.exitCode = 1;
} finally {
  await browser?.close();
  for (const child of children) child.kill();
  await Promise.all([donor?.close(), metaDonor?.close(), tiktokDonor?.close()]);
  emulator.closeAllConnections();
  await new Promise(resolve => emulator.close(resolve));
}
