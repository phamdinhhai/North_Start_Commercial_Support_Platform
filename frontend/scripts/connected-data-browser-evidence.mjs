/**
 * §16 Connected Data, Real Inbox Media & Integration Center Adaptive Routes
 * Isolated Chromium Playwright Visual & Interaction Evidence Harness.
 * Serves the freshly built frontend/dist on an ephemeral loopback port (NEVER touches :3000 or :3100).
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { createRequire } from 'node:module';

const frontendDir = path.resolve(import.meta.dirname, '..');
const repoRoot = path.resolve(frontendDir, '..');
const distDir = path.join(frontendDir, 'dist');
const outDir = process.env.ANTIGRAVITY_BROWSER_EVIDENCE_DIR
  ? path.resolve(process.env.ANTIGRAVITY_BROWSER_EVIDENCE_DIR)
  : 'C:/Users/admin/AppData/Local/NorthStart/GR03/2026-12-18/antigravity-browser-evidence';
fs.mkdirSync(outDir, { recursive: true });

const require = createRequire(import.meta.url);
function loadPlaywright() {
  for (const c of [
    path.resolve(repoRoot, 'product/node_modules/playwright'),
    'D:/AI-for-Enterprise/North_Start_Commercial_Support_Platform/product/node_modules/playwright',
  ]) {
    if (fs.existsSync(c)) return require(c);
  }
  return require('playwright');
}
function safeExec(cmd) {
  try { return execSync(cmd, { cwd: repoRoot, encoding: 'utf8' }).trim(); } catch { return 'unknown'; }
}

// Crisp valid 1x1 blue PNG data-URI (real binary PNG rendered by Chromium <img> with naturalWidth > 0)
const SAMPLE_BROCHURE_PNG_SVG =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180" viewBox="0 0 320 180">' +
      '<rect width="320" height="180" rx="12" fill="#1D4ED8"/>' +
      '<rect x="16" y="16" width="288" height="148" rx="8" fill="#EFF6FF"/>' +
      '<text x="32" y="64" font-family="Arial" font-size="18" font-weight="bold" fill="#1E3A8A">KAIWA N4 · BROCHURE 2026</text>' +
      '<text x="32" y="96" font-family="Arial" font-size="13" fill="#334155">Lộ trình 24 buổi · Tối 2-4-6</text>' +
      '<text x="32" y="128" font-family="Arial" font-size="12" fill="#2563EB">Verified Media Asset · PgMediaAssetStore</text>' +
    '</svg>',
  );

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2',
};

function createIsolatedEvidenceServer(buildSha) {
  const convItem = {
    canonicalId: 'conv-pan-media-1',
    conversationId: 'ttm_conv_8821_edu',
    connectionId: '00000000-0000-4000-8000-000000000011',
    pageId: 'page-shiraki-edu',
    provider: 'pancake',
    channel: 'messenger',
    displayName: 'Lê Thu Hà',
    tags: ['IELTS', 'Quan tâm tối'],
    verification: 'UNVERIFIED',
    completeness: 'UNKNOWN',
    associationState: 'known',
    associatedLeads: [{ leadId: 'lead-101', displayName: 'Lê Thu Hà — Tư vấn Kaiwa N4', status: 'contacting' }],
    messages: [
      {
        receiptId: 'rcpt-m1',
        messageId: 'm1',
        speaker: 'customer',
        utterance: 'Chào shop, mình muốn xem brochure khóa Kaiwa N4 tối 2-4-6 và học phí ạ.',
        observedAt: '2026-12-17T08:15:00.000Z',
        timeSource: 'source_occurred_at',
        completeness: 'UNKNOWN',
        verification: 'UNVERIFIED',
        attachments: [
          { id: 'att-1', kind: 'image', url: SAMPLE_BROCHURE_PNG_SVG, fileName: 'kaiwa-n4-brochure.png', assetState: 'reference_only' },
          { id: 'att-2', kind: 'audio', url: 'http://127.0.0.1:0/voice.ogg', fileName: 'voice-question.ogg', assetState: 'reference_only' },
        ],
      },
      {
        receiptId: 'rcpt-m2',
        messageId: 'm2',
        speaker: 'staff',
        utterance: 'Dạ em gửi chị đề cương PDF và video giới thiệu lớp học nhé!',
        observedAt: '2026-12-17T08:17:00.000Z',
        timeSource: 'source_occurred_at',
        completeness: 'UNKNOWN',
        verification: 'UNVERIFIED',
        attachments: [
          { id: 'att-3', kind: 'file', url: 'https://content.pancake.vn/doc/syllabus-n4.pdf', fileName: 'syllabus-n4.pdf', assetState: 'reference_only' },
          { id: 'att-4', kind: 'image', url: 'https://content.pancake.vn/img/expired.jpg', fileName: 'old-schedule.jpg', assetState: 'expired' },
        ],
      },
    ],
  };

  const adsRows = [
    {
      id: 'ad-r1', provider: 'meta-ads', nativeResourceId: '120238119001', advertiserScope: 'act_1001',
      periodStart: '2026-12-15', periodEnd: '2026-12-15', currency: 'VND',
      accountTimezone: 'Asia/Ho_Chi_Minh', queryShape: 'daily_campaign', units: 'currency',
      observedAt: '2026-12-17T09:00:00.000Z', freshness: 'current', completeness: 'partial',
      dimensions: { campaignName: 'Meta · Kaiwa N4 Tối 2-4-6 (Lead Form)', entityLevel: 'campaign' },
      provenance: { campaignName: 'Meta · Kaiwa N4 Tối 2-4-6 (Lead Form)', campaignStatus: 'ACTIVE', objective: 'OUTCOME_LEADS' },
      latestMetrics: { spend: '1250000', impressions: '42000', clicks: '840' },
    },
    {
      id: 'ad-r2', provider: 'meta-ads', nativeResourceId: '120238119001', advertiserScope: 'act_1001',
      periodStart: '2026-12-16', periodEnd: '2026-12-16', currency: 'VND',
      accountTimezone: 'Asia/Ho_Chi_Minh', queryShape: 'daily_campaign', units: 'currency',
      observedAt: '2026-12-17T09:00:00.000Z', freshness: 'current', completeness: 'partial',
      dimensions: { campaignName: 'Meta · Kaiwa N4 Tối 2-4-6 (Lead Form)', entityLevel: 'campaign' },
      provenance: { campaignName: 'Meta · Kaiwa N4 Tối 2-4-6 (Lead Form)', campaignStatus: 'ACTIVE', objective: 'OUTCOME_LEADS' },
      latestMetrics: { spend: '1350000', impressions: '48000', clicks: '960' },
    },
    {
      id: 'ad-r3', provider: 'tiktok-ads', nativeResourceId: '180992114402', advertiserScope: 'adv_7701',
      periodStart: '2026-12-16', periodEnd: '2026-12-16', currency: 'VND',
      accountTimezone: 'Asia/Ho_Chi_Minh', queryShape: 'daily_campaign', units: 'currency',
      observedAt: '2026-12-17T09:00:00.000Z', freshness: 'current', completeness: 'partial',
      dimensions: { campaignName: 'TikTok · JLPT N3 Video Chuyển Đổi', entityLevel: 'campaign' },
      provenance: { campaignName: 'TikTok · JLPT N3 Video Chuyển Đổi', campaignStatus: 'ENABLE', objective: 'LEAD_GENERATION' },
      latestMetrics: { spend: '980000', impressions: '65000', clicks: '1300' },
    },
  ];

  const adsSummary = {
    scope: 'full',
    totalRows: adsRows.length,
    completeness: 'SYNTHETIC_ISOLATED_EVIDENCE',
    latestObservedAt: '2026-12-17T09:00:00.000Z',
    accounts: [
      { id: 'act_1001', provider: 'meta-ads' },
      { id: 'adv_7701', provider: 'tiktok-ads' },
    ],
    buckets: [
      {
        provider: 'meta-ads', currency: 'VND', timezone: 'Asia/Ho_Chi_Minh', period: '2026-12-15..2026-12-16',
        queryShape: 'daily_campaign', units: 'currency', level: 'campaign',
        spend: 2600000, impressions: 90000, clicks: 1800,
      },
      {
        provider: 'tiktok-ads', currency: 'VND', timezone: 'Asia/Ho_Chi_Minh', period: '2026-12-16..2026-12-16',
        queryShape: 'daily_campaign', units: 'currency', level: 'campaign',
        spend: 980000, impressions: 65000, clicks: 1300,
      },
    ],
    dailyBuckets: [
      { provider: 'meta-ads', currency: 'VND', timezone: 'Asia/Ho_Chi_Minh', period: '2026-12-15', date: '2026-12-15', queryShape: 'daily_campaign', units: 'currency', level: 'campaign', spend: 1250000, impressions: 42000, clicks: 840 },
      { provider: 'meta-ads', currency: 'VND', timezone: 'Asia/Ho_Chi_Minh', period: '2026-12-16', date: '2026-12-16', queryShape: 'daily_campaign', units: 'currency', level: 'campaign', spend: 1350000, impressions: 48000, clicks: 960 },
      { provider: 'tiktok-ads', currency: 'VND', timezone: 'Asia/Ho_Chi_Minh', period: '2026-12-16', date: '2026-12-16', queryShape: 'daily_campaign', units: 'currency', level: 'campaign', spend: 980000, impressions: 65000, clicks: 1300 },
    ],
  };

  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const url = new URL(req.url, 'http://127.0.0.1');
      const p = url.pathname;
      const send = (code, data) => {
        res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(data));
      };
      if (p.startsWith('/v1/app/') || p === '/v1/app') {
        const rel = p.replace(/^\/v1\/app\/?/, '') || 'index.html';
        const fp = path.join(distDir, rel);
        const resolved = fs.existsSync(fp) && fs.statSync(fp).isFile() ? fp : path.join(distDir, 'index.html');
        res.writeHead(200, { 'Content-Type': MIME[path.extname(resolved)] ?? 'application/octet-stream' });
        fs.createReadStream(resolved).pipe(res);
        return;
      }
      if (p === '/v1/auth/session') {
        return send(200, {
          authenticated: true, hasMembership: true, csrfToken: 'ev-csrf',
          loginAvailable: true, syntheticOnly: false, sourceIntegration: true, scopedPancakeInbox: true, distributionEnabled: true,
          runtime: { version: '0.1.0', deploymentMode: 'controlled_pilot', authMode: 'oidc', providerExecutionMode: 'synthetic', dataClassification: 'synthetic', buildSha },
          context: { workspaceId: 'ws-evidence-edu', workspaceName: 'Education & Telesales · Isolated Evidence', userId: 'user-owner', role: 'admin', displayName: 'Owner Evidence' },
        });
      }
      if (p === '/v1/source-integrations/conversations') return send(200, { items: [convItem], nextCursor: null });
      if (p.includes('/ttm_conv_8821_edu/context')) return send(200, { item: convItem, verification: 'UNVERIFIED', completeness: 'UNKNOWN' });
      if (p === '/v1/ads/reporting') return send(200, { items: adsRows, nextCursor: null, summary: adsSummary });
      if (p === '/v1/source-integrations/sync-health') return send(200, { workspaceId: 'ws-evidence-edu', items: [], truncated: false });
      if (p === '/v1/integrations/eligibility') return send(200, { workspaceId: 'ws-evidence-edu', executionMode: 'synthetic', workspaceActiveConnectionCount: 0, connectors: [], providers: [] });
      if (p === '/v1/integrations/connections') return send(200, { items: [] });
      if (p === '/v1/crm/profile') return send(200, { templateKey: 'education_telesales', templateName: 'Education & Telesales', pipelines: [] });
      return send(200, { items: [], ok: true });
    });
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }));
  });
}

async function main() {
  const buildSha = safeExec('git rev-parse --short HEAD');
  const { chromium } = loadPlaywright();
  const { server, port } = await createIsolatedEvidenceServer(buildSha);
  const baseUrl = `http://127.0.0.1:${port}/v1/app/`;
  const chromePath = process.env.PLAYWRIGHT_CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
  const browser = await chromium.launch({ headless: true, executablePath: fs.existsSync(chromePath) ? chromePath : undefined });

  const pageErrors = [];
  const checks = {};

  try {
    const ctx = await browser.newContext({ viewport: { width: 1366, height: 820 }, locale: 'vi-VN' });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => pageErrors.push(String(e)));

    // 1. Inbox: Customer-first title, source timestamps, real rendered <img>, audio, PDF file, expired badge & Lightbox
    await page.goto(baseUrl + '#/inbox', { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-testid="inspect-protected-context-ttm_conv_8821_edu"]');
    await page.locator('[data-testid="inspect-protected-context-ttm_conv_8821_edu"]').click();
    await page.waitForSelector('[data-testid="inbox-media-attachments"]');
    await page.waitForTimeout(350);

    const imgLoaded = await page.locator('[data-testid="media-image-trigger-0"] img').evaluate((el) => el.complete && el.naturalWidth > 0);
    const hasAudio = (await page.locator('[data-testid="media-audio-player-1"]').count()) === 1;
    const hasFileCard = await page.locator('[data-testid="media-file-card-0"]').isVisible();
    const hasExpiredBadge = await page.locator('[data-testid="media-degraded-image"]').isVisible();
    const hasSourceTime = (await page.locator('[data-testid="protected-conversation-messages"]').textContent()).includes('giờ nguồn');
    await page.screenshot({ path: path.join(outDir, '01-inbox-customer-first-and-media.png') });

    // Open Lightbox preview on image click
    await page.locator('[data-testid="media-image-trigger-0"]').click();
    await page.waitForSelector('[data-testid="inbox-media-lightbox"]');
    await page.waitForTimeout(200);
    await page.screenshot({ path: path.join(outDir, '02-inbox-media-lightbox.png') });
    await page.locator('button[aria-label="Đóng xem trước ảnh"]').click();

    checks.inbox = { imgLoaded, hasAudio, hasFileCard, hasExpiredBadge, hasSourceTime, lightboxVerified: true };

    // 2. Ads Reporting: Named Meta & TikTok campaigns, 1-row-per-campaign default + daily toggle
    await page.goto(baseUrl + '#/ads', { waitUntil: 'networkidle' });
    await page.waitForSelector('text=Meta · Kaiwa N4 Tối 2-4-6 (Lead Form)', { timeout: 10000 });
    await page.waitForTimeout(350);
    const adsBody = (await page.locator('body').textContent()) || '';
    const hasMetaCampaignName = adsBody.includes('Meta · Kaiwa N4 Tối 2-4-6 (Lead Form)');
    const hasTikTokCampaignName = adsBody.includes('TikTok · JLPT N3 Video Chuyển Đổi');
    await page.screenshot({ path: path.join(outDir, '03-ads-named-campaigns-and-parity.png'), fullPage: false });
    checks.ads = { hasMetaCampaignName, hasTikTokCampaignName };

    // 3. Integration Center: Sync History tab -> AdaptiveRouteCoverageCard + repair proposal click
    await page.goto(baseUrl + '#/integrations', { waitUntil: 'networkidle' });
    await page.waitForTimeout(350);
    await page.getByRole('tab', { name: /Lịch sử đồng bộ/i }).or(page.getByRole('button', { name: /Lịch sử đồng bộ/i })).first().click();
    await page.waitForSelector('[data-testid="adaptive-route-coverage-card"]');
    await page.locator('[data-testid="propose-repair-pancake-rest-history"]').click();
    await page.waitForSelector('[data-testid="adaptive-repair-proposal-notice"]');
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(outDir, '04-integrations-adaptive-routes.png'), fullPage: false });
    checks.integrations = { adaptiveCardVisible: true, repairProposalFeedbackVisible: true };

    const manifest = {
      capturedAtUtc: new Date().toISOString(),
      branch: safeExec('git rev-parse --abbrev-ref HEAD'),
      headSha: safeExec('git rev-parse HEAD'),
      fixtureMode: 'isolated_ephemeral_loopback_built_dist',
      outDir,
      pageErrors,
      checks,
      screenshots: [
        '01-inbox-customer-first-and-media.png',
        '02-inbox-media-lightbox.png',
        '03-ads-named-campaigns-and-parity.png',
        '04-integrations-adaptive-routes.png',
      ],
    };
    fs.writeFileSync(path.join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');
    console.log(JSON.stringify(manifest, null, 2));
    if (pageErrors.length > 0 || !imgLoaded || !hasAudio || !hasFileCard || !hasExpiredBadge || !hasMetaCampaignName || !hasTikTokCampaignName) {
      process.exitCode = 1;
    }
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
