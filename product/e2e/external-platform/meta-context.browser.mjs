import assert from 'node:assert/strict';
import { expect } from '@playwright/test';
import { captureMetaLeadFormWindow, metaFixtureUrl } from '../../src/adapters/browser-companion/meta-form-window.mjs';

const scope = { pageId: '789', formId: '900' };
const path = '/fixture/meta/lead-forms/789/900';

/** Mount only on the existing loopback emulator. Never navigate to a live provider. */
export function serveMetaFormBrowserFixture(request, url, response) {
  if (request.method !== 'GET' || url.pathname !== path || url.search) return false;
  response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
  response.end('<!doctype html><title>Synthetic Meta lead form</title>' +
    '<main data-north-star-meta-fixture data-page-id="789" data-form-id="900" data-since="2026-11-02" data-until="2026-11-05">' +
    '<h1>Lead form 900 · Synthetic</h1></main>');
  return true;
}

/** Read a provider emulator page in a separate browser context, then use the scoped Product UI. */
export async function verifyMetaBrowserContext({ browser, admin, emulatorOrigin, database }) {
  const fixtureContext = await browser.newContext();
  let window;
  try {
    const fixturePage = await fixtureContext.newPage();
    const allowed = metaFixtureUrl(emulatorOrigin, scope);
    await fixtureContext.route('**/*', (route) => route.request().url() === allowed ? route.continue() : route.abort());
    await fixturePage.goto(allowed);
    await expect(fixturePage.getByRole('heading', { name: 'Lead form 900 · Synthetic' })).toBeVisible();
    window = await captureMetaLeadFormWindow(fixturePage, emulatorOrigin, scope);
    await assert.rejects(captureMetaLeadFormWindow(fixturePage, emulatorOrigin, { ...scope, formId: '901' }), /SCOPE_MISMATCH/);
  } finally {
    await fixtureContext.close();
  }

  // Select the connection from authorized Product targets, never from an untrusted provider page.
  const target = await admin.evaluate(async ({ pageId, formId }) => {
    const response = await fetch('/v1/integration/provider-read/targets');
    if (!response.ok) throw new Error('Provider targets unavailable');
    const catalogue = await response.json();
    if (catalogue.executionEnvironment !== 'synthetic_fixture') throw new Error('Expected synthetic targets');
    const matches = catalogue.items.filter((item) => item.providerSurface === 'meta-lead-forms' &&
      item.leadDiscoveryEnabled && item.accountId === pageId && item.target?.formId === 'fixture-' + formId);
    if (matches.length !== 1) throw new Error('Provider form scope not uniquely authorized');
    return { connectionId: matches[0].connectionId, workspaceId: catalogue.workspaceId };
  }, window);

  await admin.getByLabel('Tài nguyên').selectOption(target.connectionId);
  await admin.getByLabel('Từ ngày UTC').fill(window.since);
  await admin.getByLabel('Đến trước ngày UTC').fill(window.until);
  const [response] = await Promise.all([
    admin.waitForResponse(item => new URL(item.url()).pathname === '/v1/hybrid/meta-lead-ads/fixture/discover'
      && item.request().method() === 'POST'),
    admin.getByRole('button', { name: 'Tìm lead theo form' }).click(),
  ]);
  assert.equal(response.status(), 201, 'browser-sourced Meta form discovery');
  const command = response.request().postDataJSON();
  assert.equal(command.since, window.since + 'T00:00:00.000Z');
  assert.equal(command.until, window.until + 'T00:00:00.000Z');
  const receipt = await response.json();
  assert.equal(receipt.disposition, 'stored');
  assert.equal(receipt.completeness, 'UNKNOWN');
  await expect(admin.getByRole('status').filter({ hasText: 'Receipt' })).toContainText('UNKNOWN · Mới 1 · Đã thấy 0');

  const persisted = await database.query(
    'SELECT id FROM integration_receipt WHERE id=$1 AND enrollment_id=$2',
    [receipt.receiptId, command.enrollmentId],
  );
  assert.equal(persisted.rowCount, 1, 'browser-selected lead discovery has a durable receipt');
  return { receiptId: receipt.receiptId, formId: window.formId, workspaceId: target.workspaceId };
}
