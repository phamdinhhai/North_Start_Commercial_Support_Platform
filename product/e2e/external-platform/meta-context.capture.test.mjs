import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { chromium } from '@playwright/test';
import { captureMetaLeadFormWindow, metaFixtureUrl } from '../../src/adapters/browser-companion/meta-form-window.mjs';
import { serveMetaFormBrowserFixture } from './meta-context.browser.mjs';

test('captures only the allowlisted synthetic Meta form date window in Chromium', async () => {
  const server = createServer((request, response) => {
    if (!serveMetaFormBrowserFixture(request, new URL(request.url, 'http://127.0.0.1'), response)) {
      response.writeHead(404).end();
    }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const scope = { pageId: '789', formId: '900' };
  let browser;
  try {
    browser = await chromium.launch();
    const page = await browser.newPage();
    assert.throws(() => metaFixtureUrl('https://meta.example', scope), /SCOPE_INVALID/);
    await page.goto(metaFixtureUrl(origin, scope));
    await page.locator('main').evaluate(root => root.setAttribute('data-private', 'never-capture-this'));
    assert.deepEqual(await captureMetaLeadFormWindow(page, origin, scope),
      { ...scope, since: '2026-11-02', until: '2026-11-05' });
    await assert.rejects(captureMetaLeadFormWindow(page, origin, { ...scope, formId: '901' }), /SCOPE_MISMATCH/);
    await page.locator('main').evaluate(root => root.setAttribute('data-until', '2026-11-12'));
    await assert.rejects(captureMetaLeadFormWindow(page, origin, scope), /WINDOW_INVALID/);
    await page.locator('main').evaluate(root => root.setAttribute('data-until', '2026-11-31'));
    await assert.rejects(captureMetaLeadFormWindow(page, origin, scope), /DATE_INVALID/);
    await page.locator('main').evaluate(root => root.setAttribute('data-page-id', '901'));
    await assert.rejects(captureMetaLeadFormWindow(page, origin, scope), /SCOPE_MISMATCH/);
  } finally {
    await browser?.close();
    await new Promise(resolve => server.close(resolve));
  }
});
