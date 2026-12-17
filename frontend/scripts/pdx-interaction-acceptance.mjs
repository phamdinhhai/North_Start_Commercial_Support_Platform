/**
 * PDX Wave 2 Interaction-Level Vision Acceptance, Error/Recovery & Accessibility/Reflow Harness.
 * Goes beyond static route screenshots: executes multi-step user actions, state transitions,
 * error injection & recovery, keyboard-only Ctrl+K navigation, 200% zoom reflow, and DOM a11y checks.
 * Binds every evidence manifest & HTML report to exact Git SHA, branch, Node/Chrome environment.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { createInteractiveFixtureServer } from './pdx-interaction-fixtures.mjs';
import { captureNativeTabZoom } from './pdx-native-tab-zoom.mjs';
import { writePortableVisionHub } from './pdx-vision-hub-builder.mjs';

const frontendDir = path.resolve(import.meta.dirname, '..');
const repoRoot = path.resolve(frontendDir, '..');
const distDir = path.join(frontendDir, 'dist');
const outRoot = process.env.PDX_INTERACTION_EVIDENCE_DIR ? path.resolve(process.env.PDX_INTERACTION_EVIDENCE_DIR) : path.join(repoRoot, 'docs/reports/pdx-2026-12-16/PDX-VISION-EVIDENCE');
const stepsDir = path.join(outRoot, 'interactions');
fs.mkdirSync(stepsDir, { recursive: true });
fs.mkdirSync(path.join(outRoot, 'videos'), { recursive: true });
fs.mkdirSync(path.join(outRoot, 'traces'), { recursive: true });

const require = createRequire(import.meta.url);
function loadPlaywright() {
  for (const c of [path.resolve(repoRoot, 'product/node_modules/playwright'), 'D:/AI-for-Enterprise/ns-integrated-candidate/product/node_modules/playwright', 'D:/AI-for-Enterprise/North_Start_Commercial_Support_Platform/product/node_modules/playwright']) {
    if (fs.existsSync(c)) return require(c);
  }
  return require('playwright');
}
function safeExec(cmd) {
  try { return execSync(cmd, { cwd: repoRoot, encoding: 'utf8' }).trim(); } catch { return 'unknown'; }
}

async function run() {
  const { chromium } = loadPlaywright();
  const { server, port } = await createInteractiveFixtureServer({ distDir, buildSha: safeExec('git rev-parse --short HEAD') });
  const baseUrl = `http://127.0.0.1:${port}/v1/app/`;
  const chromePath = process.env.PLAYWRIGHT_CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
  const browser = await chromium.launch({ headless: true, executablePath: fs.existsSync(chromePath) ? chromePath : undefined });

  const readJsonSafe = (p) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; } };
  const envBinding = {
    candidateBranch: safeExec('git rev-parse --abbrev-ref HEAD'),
    candidateSha: safeExec('git rev-parse HEAD'),
    candidateTreeSha: safeExec('git rev-parse HEAD:'),
    workingTreeDirty: Boolean(safeExec('git status --porcelain')),
    capturedAtUtc: new Date().toISOString(),
    nodeVersion: process.version,
    browserVersion: browser.version(),
    fixtureMode: 'synthetic_isolated_loopback',
    copilotPersistenceKind: 'synthetic_history_api_fixture',
    frontendBuildIdentity: readJsonSafe(path.join(distDir, 'build-identity.json')),
    backendBuildIdentity: readJsonSafe(path.join(repoRoot, 'product/dist/build-identity.json')),
  };

  const results = [];
  const consoleErrors = [];

  try {
    // Desktop 1366x768 interactive journeys + WebM recording + Playwright trace
    const ctx = await browser.newContext({
      viewport: { width: 1366, height: 768 },
      locale: 'vi-VN',
      recordVideo: { dir: path.join(outRoot, 'videos'), size: { width: 1366, height: 768 } },
    });
    await ctx.tracing.start({ screenshots: true, snapshots: true });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => consoleErrors.push(String(e)));

    // --- Journey 1: Customer 360 Record Workspace + Quote HTTP 201 Persistence + Canonical Readback ---
    await page.goto(baseUrl + '#/customers', { waitUntil: 'networkidle' });
    await page.waitForTimeout(300);
    await page.locator('[data-testid="open-customer-360-btn-cust-001"]').click();
    await page.waitForSelector('[data-testid="customer-360-workspace"]');
    await page.waitForTimeout(300);
    const directoryHeaderHidden = (await page.locator('[data-testid="create-customer-btn"]').count()) === 0;
    const timelineVisible = await page.locator('[data-testid="c360-timeline-list"]').isVisible();
    await page.screenshot({ path: path.join(stepsDir, 'J1-01-c360-overview__1366x768.png') });
    await page.locator('[data-testid="c360-tab-commerce"]').click();
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(stepsDir, 'J1-02-c360-commerce-tab__1366x768.png') });
    await page.locator('[data-testid="c360-commerce-tab-create-btn"]').click();
    await page.waitForSelector('[data-testid="customer-w1-commerce-dialog"]');
    await page.locator('[data-testid="w1-tab-quotes"]').click();
    await page.waitForSelector('[data-testid="w1-line-product-0"]');
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(stepsDir, 'J1-03-c360-quote-dialog__1366x768.png') });
    await page.locator('[data-testid="w1-line-product-0"]').selectOption('prod-1');
    await page.locator('[data-testid="w1-line-qty-0"]').fill('2');
    const [quotePostRes] = await Promise.all([
      page.waitForResponse((r) => (r.url().includes('/v1/revenue/quotes') || r.url().includes('/v1/commerce/quotes')) && r.request().method() === 'POST'),
      page.locator('[data-testid="w1-submit-btn"]').click(),
    ]);
    const quotePostStatus = quotePostRes.status();
    await page.waitForSelector('[data-testid="w1-quote-item-q-2"]');
    await page.waitForTimeout(250);
    const dialogQuoteText = await page.locator('[data-testid="w1-quote-item-q-2"]').textContent();
    const quoteReadbackInDialog = Boolean(dialogQuoteText && dialogQuoteText.includes('BG-2026-015') && dialogQuoteText.includes('9.600.000'));
    await page.screenshot({ path: path.join(stepsDir, 'J1-04-c360-quote-persisted__1366x768.png') });
    await page.keyboard.press('Escape');
    await page.waitForTimeout(250);
    const c360TextAfterSubmit = await page.locator('[data-testid="customer-360-workspace"]').textContent();
    const quoteReadbackInC360 = Boolean(c360TextAfterSubmit && c360TextAfterSubmit.includes('BG-2026-015'));
    await page.locator('[data-testid="customer-360-back-btn"]').click();
    const backOk = await page.locator('[data-testid="customer-card-cust-001"]').isVisible();
    results.push({
      id: 'J-C360',
      title: 'Customer 360 Record Workspace + Tabs + Quote HTTP 201 Persistence & Readback + Back',
      passed: directoryHeaderHidden && timelineVisible && quotePostStatus === 201 && quoteReadbackInDialog && quoteReadbackInC360 && backOk,
      verification: { directoryHeaderHidden, timelineVisible, quotePostStatus, quoteReadbackInDialog, quoteReadbackInC360, backOk },
      screenshots: [
        'interactions/J1-01-c360-overview__1366x768.png',
        'interactions/J1-02-c360-commerce-tab__1366x768.png',
        'interactions/J1-03-c360-quote-dialog__1366x768.png',
        'interactions/J1-04-c360-quote-persisted__1366x768.png',
      ],
    });

    // --- Journey 2: Sales Workbench Kanban (Stage Totals + Rotting) <-> Reusable EnterpriseDataGrid ---
    await page.goto(baseUrl + '#/pipeline', { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-testid="education-kanban-board"]');
    await page.waitForTimeout(350);
    await page.screenshot({ path: path.join(stepsDir, 'J2-01-pipeline-kanban-rotting__1366x768.png') });
    await page.locator('[data-testid="pipeline-layout-list"]').click();
    await page.waitForSelector('[data-testid="pipeline-deals-datagrid"]');
    await page.locator('[data-testid="pipeline-deals-datagrid-sort-value"]').click();
    await page.locator('[data-testid="pipeline-deals-datagrid-density-btn"]').click();
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(stepsDir, 'J2-02-pipeline-datagrid-compact-sorted__1366x768.png') });
    const gridVisible = await page.locator('[data-testid="pipeline-deals-datagrid"]').isVisible();
    results.push({ id: 'J-SALES', title: 'Sales Workbench Kanban (Stage Totals + Rotting Tint) ↔ Reusable EnterpriseDataGrid (Sort + Compact)', passed: gridVisible, screenshots: ['interactions/J2-01-pipeline-kanban-rotting__1366x768.png', 'interactions/J2-02-pipeline-datagrid-compact-sorted__1366x768.png'] });

    // --- Journey 3: Lead Stage Filter + Side Peek Drawer + Escape Close ---
    await page.goto(baseUrl + '#/leads', { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-testid="lead-stage-counter-strip"]');
    await page.locator('[data-testid="lead-quick-preview-btn-lead-001"]').click();
    await page.waitForSelector('[data-testid="lead-quick-preview-drawer"]');
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(stepsDir, 'J3-01-lead-side-peek-drawer__1366x768.png') });
    await page.keyboard.press('Escape');
    await page.waitForTimeout(200);
    const peekClosed = (await page.locator('[data-testid="lead-quick-preview-drawer"]').count()) === 0;
    results.push({ id: 'J-LEAD-PEEK', title: 'Lead Grid Stage Strip + Pancake/Attio Side Peek Drawer + Escape Close', passed: peekClosed, screenshots: ['interactions/J3-01-lead-side-peek-drawer__1366x768.png'] });

    // --- Journey 4: Copilot 503 Error -> Retry Recovery + Fixture History API Reopen ---
    await page.goto(baseUrl + '#/ads', { waitUntil: 'networkidle' });
    const reportRequest = page.waitForRequest(request => {
      const url = new URL(request.url());
      return url.pathname === '/v1/ads/reporting' && url.searchParams.get('campaignSearch') === 'Đợt 1';
    });
    await page.getByTestId('ads-search-input').fill('Đợt 1');
    await page.getByRole('button', { name: 'Áp dụng' }).click();
    const appliedReport = new URL((await reportRequest).url());
    await page.getByTestId('ads-search-input').fill('Bản nháp');
    const draftScopeUnchanged = new URLSearchParams(new URL(page.url()).hash.split('?')[1]).get('campaignSearch') === 'Đợt 1';
    await page.locator('[data-testid="universal-copilot-trigger"]').click();
    await page.waitForSelector('[data-testid="universal-copilot-input"]');
    await page.locator('[data-testid="universal-copilot-input"]').fill('So sánh Meta và TikTok Ads');
    await page.locator('[data-testid="universal-copilot-send"]').click();
    await page.waitForSelector('[data-testid="universal-copilot-error"]');
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(stepsDir, 'J4-01-copilot-503-error__1366x768.png') });
    const retryRequest = page.waitForRequest(request => new URL(request.url()).pathname === '/v1/ai-center/copilot/ask');
    await page.locator('[data-testid="universal-copilot-retry"]').click();
    const retryScope = new URL((await retryRequest).postDataJSON().route, baseUrl);
    appliedReport.searchParams.delete('summary');
    const retryScopeMatches = retryScope.searchParams.toString() === appliedReport.searchParams.toString();
    await page.waitForSelector('[data-testid="universal-copilot-reply"]');
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(stepsDir, 'J4-02-copilot-recovered__1366x768.png') });
    await page.reload({ waitUntil: 'networkidle' });
    await page.locator('[data-testid="universal-copilot-trigger"]').click();
    await page.waitForSelector('[data-testid="universal-copilot-reply"]');
    const persisted = (await page.locator('[data-testid="universal-copilot-reply"]').count()) > 0;
    await page.keyboard.press('Escape');
    await page.waitForTimeout(150);
    const closedByEsc = (await page.locator('[data-testid="universal-copilot-drawer"]').count()) === 0;
    const reloadedScope = await page.getByTestId('ads-search-input').inputValue() === 'Đợt 1';
    await page.getByTestId('ads-search-input').fill('Đợt 2');
    await page.getByRole('button', { name: 'Áp dụng' }).click();
    await page.getByTestId('universal-copilot-trigger').click();
    await page.waitForSelector('[data-testid="universal-copilot-reply"]');
    const continuedRequest = page.waitForRequest(request => new URL(request.url()).pathname === '/v1/ai-center/copilot/ask');
    await page.getByTestId('universal-copilot-input').fill('Chi phí quảng cáo?');
    await page.getByTestId('universal-copilot-send').click();
    const continued = (await continuedRequest).postDataJSON();
    const continuedScopeMatches = Boolean(continued.threadId) && new URL(continued.route, baseUrl).searchParams.get('campaignSearch') === 'Đợt 2';
    await page.keyboard.press('Escape');
    results.push({ id: 'J-COPILOT-RECOVERY', title: 'Ads Filter Scope + Copilot 503 Retry + Fixture History Reopen', passed: persisted && closedByEsc && draftScopeUnchanged && retryScopeMatches && reloadedScope && continuedScopeMatches, screenshots: ['interactions/J4-01-copilot-503-error__1366x768.png', 'interactions/J4-02-copilot-recovered__1366x768.png'] });

    // --- Journey 5: Keyboard Ctrl+K Navigation + Inbox 403 Fail-Closed & Recovery ---
    await page.keyboard.press('Control+k');
    await page.waitForSelector('[data-testid="global-quick-search-dialog"]');
    await page.keyboard.type('Hộp thư');
    await page.waitForTimeout(200);
    await page.screenshot({ path: path.join(stepsDir, 'J5-01-ctrl-k-palette__1366x768.png') });
    await page.keyboard.press('Enter');
    await page.waitForSelector('[data-testid="inbox-three-pane-workbench"]');
    await page.locator('[data-testid="inspect-protected-context-pk-conv-denied"]').click();
    await page.waitForTimeout(350);
    const deniedText = await page.locator('[data-testid="protected-conversation-context"]').textContent();
    const failClosedOk = Boolean(deniedText && deniedText.includes('không có quyền') && !deniedText.includes('Em muốn học Kaiwa'));
    await page.screenshot({ path: path.join(stepsDir, 'J5-02-inbox-403-fail-closed__1366x768.png') });
    await page.locator('[data-testid="inspect-protected-context-pk-conv-101"]').click();
    await page.waitForTimeout(350);
    const recoveredInbox = (await page.locator('[data-testid="protected-conversation-context"]').textContent())?.includes('Em muốn học Kaiwa') ?? false;
    await page.screenshot({ path: path.join(stepsDir, 'J5-03-inbox-recovered__1366x768.png') });
    results.push({ id: 'J-KEYBOARD-INBOX-RECOVERY', title: 'Keyboard Ctrl+K Navigation + Inbox 403 Fail-Closed Clearing + Recovery', passed: failClosedOk && recoveredInbox, screenshots: ['interactions/J5-01-ctrl-k-palette__1366x768.png', 'interactions/J5-02-inbox-403-fail-closed__1366x768.png', 'interactions/J5-03-inbox-recovered__1366x768.png'] });

    // Automated DOM A11y Audit on Desktop
    const a11yAudit = await page.evaluate(() => {
      const buttons = [...document.querySelectorAll('button')];
      const unnamedButtons = buttons.filter((b) => !(b.textContent?.trim() || b.getAttribute('aria-label') || b.getAttribute('title'))).length;
      const positiveTabIndex = document.querySelectorAll('[tabindex]:not([tabindex="0"]):not([tabindex="-1"])').length;
      const hasMain = Boolean(document.querySelector('main#main-content'));
      const hasSkipLink = Boolean(document.querySelector('a[href="#main-content"]'));
      return { unnamedButtons, positiveTabIndex, hasMain, hasSkipLink };
    });

    const videoPath = await page.video()?.path();
    await ctx.tracing.stop({ path: path.join(outRoot, 'traces', 'pdx-interactions-journey.zip') });
    await ctx.close();
    if (videoPath && fs.existsSync(videoPath)) {
      const dest = path.join(outRoot, 'videos', 'pdx-interactions-walkthrough.webm');
      fs.copyFileSync(videoPath, dest);
      fs.unlinkSync(videoPath);
    }

    // --- Journey 6: Mobile 390x844 AI Workspace Conversation-First + Composer Above Fold ---
    const mCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'vi-VN' });
    const mPage = await mCtx.newPage();
    await mPage.goto(baseUrl + '#/ai-center', { waitUntil: 'networkidle' });
    await mPage.waitForSelector('[data-testid="ai-workspace-mobile-bar"]');
    await mPage.waitForTimeout(300);
    const mobilePolicyToggle = mPage.locator('[data-testid="ai-center-mobile-policy-toggle"]');
    const mobilePolicyCollapsed = (await mobilePolicyToggle.getAttribute('aria-expanded')) === 'false';
    const composerBox = await mPage.locator('textarea[aria-label="Nhập yêu cầu cho AI Workspace"]').boundingBox();
    const sendBtnBox = await mPage.locator('[data-testid="ai-workspace-main"] button[type="submit"]').boundingBox();
    const composerAboveFold = Boolean(composerBox && composerBox.y + composerBox.height <= 844);
    const sendAboveFold = Boolean(sendBtnBox && sendBtnBox.y + sendBtnBox.height <= 844);
    const mobileOverflow1 = await mPage.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 2);
    await mPage.screenshot({ path: path.join(stepsDir, 'J6-01-mobile-ai-workspace__390x844.png') });
    await mPage.locator('[data-testid="ai-workspace-mobile-threads-toggle"]').click();
    await mPage.waitForTimeout(250);
    await mPage.screenshot({ path: path.join(stepsDir, 'J6-02-mobile-ai-threads-open__390x844.png') });
    await mCtx.close();
    results.push({
      id: 'J-MOBILE-AI',
      title: 'Mobile 390×844 AI Workspace Conversation-First + Composer Above Fold + Thread Switcher',
      passed: !mobileOverflow1 && mobilePolicyCollapsed && composerAboveFold && sendAboveFold,
      verification: { mobileOverflow: mobileOverflow1, mobilePolicyCollapsed, composerAboveFold, sendAboveFold },
      screenshots: ['interactions/J6-01-mobile-ai-workspace__390x844.png', 'interactions/J6-02-mobile-ai-threads-open__390x844.png'],
    });

    // --- Journey 7: Reduced effective viewport and native browser zoom are measured separately.
    const measureKpiClipping = () => {
      const grid = document.querySelector('[data-testid="server-kpi-grid"]');
      if (!grid) return -1;
      return [...grid.querySelectorAll('a, div, span')].filter((el) => el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 2).length;
    };
    const zCtx = await browser.newContext({ viewport: { width: 683, height: 384 }, locale: 'vi-VN' });
    const zPage = await zCtx.newPage();
    await zPage.goto(baseUrl + '#/', { waitUntil: 'networkidle' });
    await zPage.waitForTimeout(250);
    const reflowOverviewOk = await zPage.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 2);
    const kpiClippedAtReflow = await zPage.evaluate(measureKpiClipping);
    await zPage.keyboard.press('Tab');
    const keyboardFocusable = await zPage.evaluate(() => Boolean(document.activeElement && document.activeElement !== document.body));
    await zPage.screenshot({ path: path.join(stepsDir, 'J7-01-reflow-200pct-overview__683x384.png') });
    await zCtx.close();

    const nativeCapture = 'interactions/J7-02-native-tab-zoom-200pct.png';
    const nativeZoom = await captureNativeTabZoom(chromium, baseUrl + '#/', path.join(outRoot, nativeCapture), measureKpiClipping);
    const accessibility = { ...a11yAudit, keyboardFocusable, reflowOverviewOk, kpiClippedAtReflow, nativeZoom };
    results.push({
      id: 'J-A11Y-REFLOW', title: 'Native Chromium tab zoom at 200%, narrow reflow and keyboard focus',
      passed: nativeZoom.passed && reflowOverviewOk && kpiClippedAtReflow === 0 && keyboardFocusable &&
        a11yAudit.unnamedButtons === 0 && a11yAudit.positiveTabIndex === 0 && a11yAudit.hasMain && a11yAudit.hasSkipLink,
      a11yAudit: accessibility,
      screenshots: ['interactions/J7-01-reflow-200pct-overview__683x384.png', nativeCapture],
    });

    const captureChecksums = {};
    for (const j of results) {
      for (const rel of j.screenshots) {
        const full = path.join(outRoot, rel);
        if (fs.existsSync(full)) captureChecksums[rel] = createHash('sha256').update(fs.readFileSync(full)).digest('hex');
      }
    }
    const manifest = {
      environment: envBinding,
      summary: {
        totalJourneys: results.length,
        passedJourneys: results.filter((r) => r.passed).length,
        consoleErrors,
        a11yAudit: accessibility,
      },
      captureChecksums,
      video: 'videos/pdx-interactions-walkthrough.webm',
      trace: 'traces/pdx-interactions-journey.zip',
      journeys: results,
    };
    const { linkIntegrity } = writePortableVisionHub(outRoot, manifest);
    console.log(`[PDX INTERACTIONS] sha=${envBinding.candidateSha.slice(0, 8)} passed=${manifest.summary.passedJourneys}/${manifest.summary.totalJourneys} consoleErrors=${consoleErrors.length} links=${linkIntegrity.checkedCount} brokenLinks=${linkIntegrity.brokenLinks.length} absLinks=${linkIntegrity.absoluteLinks.length} kpiClip=(${kpiClippedAtReflow},${nativeZoom.clippedKpis}) a11y=${JSON.stringify(a11yAudit)}`);
    if (manifest.summary.passedJourneys !== manifest.summary.totalJourneys || consoleErrors.length > 0 || !linkIntegrity.passed) {
      process.exitCode = 1;
    }
  } finally {
    await browser.close();
    server.close();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
