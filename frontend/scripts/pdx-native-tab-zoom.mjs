import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

// Chromium exposes native per-tab zoom through the extension API. A temporary,
// permissionless extension changes only the active tab of this private test profile.
export async function captureNativeTabZoom(chromium, url, screenshot, measureKpiClipping) {
  const extension = await mkdtemp(path.join(os.tmpdir(), 'north-start-zoom-'));
  let context;
  try {
    await writeFile(path.join(extension, 'manifest.json'), JSON.stringify({
      manifest_version: 3, name: 'North Start fixture zoom', version: '1.0',
      background: { service_worker: 'zoom.js' },
    }));
    await writeFile(path.join(extension, 'zoom.js'), 'chrome.runtime.onInstalled.addListener(() => {});');
    context = await chromium.launchPersistentContext('', {
      channel: 'chromium', headless: true, viewport: null, locale: 'vi-VN',
      args: ['--window-size=1366,768', '--force-device-scale-factor=1',
        `--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
    });
    const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
    const page = context.pages()[0];
    await page.goto(url, { waitUntil: 'networkidle' });
    await page.locator('[data-testid="server-kpi-grid"]').waitFor();
    const metrics = () => page.evaluate(() => ({
      width: innerWidth, height: innerHeight, pixelRatio: devicePixelRatio,
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    }));
    const before = await metrics();
    const tabZoom = await worker.evaluate(async () => {
      const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      await chrome.tabs.setZoom(tab.id, 2);
      return chrome.tabs.getZoom(tab.id);
    });
    await page.waitForFunction(width => Math.abs(innerWidth * 2 - width) <= 2, before.width);
    const after = await metrics();
    const clippedKpis = await page.evaluate(measureKpiClipping);
    // Let Chromium capture the compositor viewport. Playwright's default clip
    // uses the reduced CSS viewport after tab zoom and can crop the image.
    const cdp = await context.newCDPSession(page);
    const capture = await cdp.send('Page.captureScreenshot', {
      format: 'png', fromSurface: true, captureBeyondViewport: false,
    });
    const png = Buffer.from(capture.data, 'base64');
    const screenshotPixels = { width: png.readUInt32BE(16), height: png.readUInt32BE(20) };
    const expectedPixels = {
      width: Math.round(before.width * before.pixelRatio),
      height: Math.round(before.height * before.pixelRatio),
    };
    if (screenshotPixels.width !== expectedPixels.width || screenshotPixels.height !== expectedPixels.height) {
      throw new Error(`Native zoom screenshot was cropped: expected ${expectedPixels.width}x${expectedPixels.height}, got ${screenshotPixels.width}x${screenshotPixels.height}`);
    }
    await writeFile(screenshot, png);
    return { browser: context.browser()?.version(), tabZoom, before, after, clippedKpis,
      screenshotPixels, expectedPixels, screenshotMethod: 'CDP Page.captureScreenshot viewport surface',
      passed: tabZoom === 2 && after.pixelRatio === 2 * before.pixelRatio && after.overflow <= 2 && clippedKpis === 0 };
  } finally {
    try { await context?.close(); } finally { await rm(extension, { recursive: true, force: true }); }
  }
}
