/**
 * Captures real full-page PNG screenshots of EVERY primary North Start Product surface
 * on the live Owner UAT Acceptance Environment (`http://127.0.0.1:3500/v1/app/`),
 * and verifies all 5 authorized UAT roles (Admin, Manager, Marketing, Sales, Customer Service)
 * authenticate via OIDC with truthful RBAC boundaries.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const productDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const repoRoot = path.resolve(productDir, '..');
const require = createRequire(import.meta.url);
const { chromium } = require(path.join(productDir, 'node_modules/playwright'));

const APP_ORIGIN = process.env.OWNER_UAT_ORIGIN || 'http://127.0.0.1:3500';
const IDP_PORT = Number(process.env.OWNER_UAT_IDP_PORT || 3501);
const OUT_DIR = path.resolve(process.env.OWNER_UAT_SCREENSHOT_DIR || path.join(repoRoot, 'docs/program/evidence/uat-surfaces'));
fs.mkdirSync(OUT_DIR, { recursive: true });

async function signInAs(page, account, capturePickerPath) {
  await page.goto(`${APP_ORIGIN}/v1/operator`, { waitUntil: 'networkidle' });
  await page.locator('#signin').click();
  await page.waitForURL(new RegExp(`127\\.0\\.0\\.1:${IDP_PORT}/authorize`));
  if (capturePickerPath) {
    await page.screenshot({ path: capturePickerPath, fullPage: true });
  }
  await page.locator('#account').selectOption(account);
  await page.getByRole('button', { name: /Tiếp tục đăng nhập/i }).click();
  await page.waitForSelector('#session-status:has-text("Signed in.")');
}

async function main() {
  const chromePath = process.env.PLAYWRIGHT_CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
  const browser = await chromium.launch({ headless: true, executablePath: fs.existsSync(chromePath) ? chromePath : undefined });
  const roleChecks = [];
  const screenshots = [];
  const pageErrors = [];

  try {
    // 1. Verify all 5 Owner UAT roles authenticate cleanly + RBAC enforcement
    for (const r of [
      { account: 'uat-admin', expectedRole: 'admin', expectModelsStatus: 200 },
      { account: 'uat-manager', expectedRole: 'manager', expectModelsStatus: 403 },
      { account: 'uat-marketing', expectedRole: 'manager', expectModelsStatus: 403 },
      { account: 'uat-sales', expectedRole: 'sales', expectModelsStatus: 403 },
      { account: 'uat-customer-service', expectedRole: 'sales', expectModelsStatus: 403 },
    ]) {
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'vi-VN' });
      const page = await ctx.newPage();
      const pickerFile = r.account === 'uat-admin' ? path.join(OUT_DIR, '01-uat-oidc-role-picker.png') : null;
      await signInAs(page, r.account, pickerFile);
      if (pickerFile) screenshots.push('01-uat-oidc-role-picker.png');
      const check = await page.evaluate(async () => {
        const sess = await (await fetch('/v1/auth/session', { credentials: 'same-origin' })).json();
        const models = await fetch('/v1/ai-center/models', { credentials: 'same-origin' });
        const agents = await fetch('/v1/ai-center/agents', { credentials: 'same-origin' });
        return { role: sess.context?.role ?? sess.role, workspaceId: sess.context?.workspaceId ?? sess.workspaceId, modelsStatus: models.status, agentsStatus: agents.status };
      });
      assert.equal(check.role, r.expectedRole, `Role mismatch for ${r.account}`);
      assert.equal(check.modelsStatus, r.expectModelsStatus, `Models RBAC mismatch for ${r.account}`);
      assert.equal(check.agentsStatus, 200, `Agents status mismatch for ${r.account}`);
      roleChecks.push({ account: r.account, ...check });

      // Keep admin session open for full primary-surface screenshot tour
      if (r.account === 'uat-admin') {
        page.on('pageerror', (e) => pageErrors.push(String(e)));
        const routes = [
          { hash: '#/', file: '02-uat-manager-cockpit-overview.png', wait: 900 },
          { hash: '#/inbox', file: '03-uat-omnichannel-inbox.png', wait: 900 },
          { hash: '#/customers', file: '04-uat-customers-and-c360.png', wait: 900, clickFirst: '[data-testid^="open-customer-360-btn-"]' },
          { hash: '#/leads', file: '05-uat-leads-pipeline.png', wait: 900 },
          { hash: '#/tasks', file: '06-uat-daily-work-center-tasks.png', wait: 900 },
          { hash: '#/ads', file: '07-uat-ads-hierarchy-creatives.png', wait: 900 },
          { hash: '#/intelligence', file: '08-uat-revenue-intelligence.png', wait: 900 },
          { hash: '#/operations', file: '09-uat-operations-automation.png', wait: 900 },
          { hash: '#/ai-center', file: '10-uat-ai-center-workforce-proposals.png', wait: 900 },
          { hash: '#/knowledge', file: '11-uat-knowledge-base.png', wait: 900 },
          { hash: '#/integrations', file: '12-uat-integration-center.png', wait: 900 },
        ];
        for (const rt of routes) {
          await page.goto(`${APP_ORIGIN}/v1/app/${rt.hash}`, { waitUntil: 'networkidle' });
          await page.waitForTimeout(rt.wait);
          if (rt.clickFirst && (await page.locator(rt.clickFirst).count()) > 0) {
            await page.locator(rt.clickFirst).first().click();
            await page.waitForTimeout(700);
          }
          await page.screenshot({ path: path.join(OUT_DIR, rt.file), fullPage: true });
          screenshots.push(rt.file);
        }
      }
      await ctx.close();
    }

    assert.equal(pageErrors.length, 0, `Unexpected page errors on UAT surfaces: ${pageErrors.join('; ')}`);
    const manifest = {
      status: 'PASS',
      capturedAt: new Date().toISOString(),
      appUrl: `${APP_ORIGIN}/v1/app/`,
      roleChecks,
      screenshots,
      pageErrors,
    };
    fs.writeFileSync(path.join(OUT_DIR, 'uat-surfaces-manifest.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');
    console.log(JSON.stringify(manifest, null, 2));
  } finally {
    await browser.close().catch(() => {});
  }
}

main().catch((err) => {
  console.error('UAT_CAPTURE_FAILED:', err);
  process.exit(1);
});
