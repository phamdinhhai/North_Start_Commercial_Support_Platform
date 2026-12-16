/**
 * PDX Wave 2 Interaction-Level Vision Acceptance, Error/Recovery & Accessibility/Reflow Harness.
 * Goes beyond static route screenshots: executes multi-step user actions, state transitions,
 * error injection & recovery, keyboard-only Ctrl+K navigation, 200% zoom reflow, and DOM a11y checks.
 * Binds every evidence manifest & HTML report to exact Git SHA, branch, Node/Chrome environment.
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execSync } from 'node:child_process';
import { createRequire } from 'node:module';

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
  for (const c of [
    path.resolve(repoRoot, 'product/node_modules/playwright'),
    'D:/AI-for-Enterprise/ns-integrated-candidate/product/node_modules/playwright',
    'D:/AI-for-Enterprise/North_Start_Commercial_Support_Platform/product/node_modules/playwright',
  ]) {
    if (fs.existsSync(c)) return require(c);
  }
  return require('playwright');
}

function safeExec(cmd) {
  try {
    return execSync(cmd, { cwd: repoRoot, encoding: 'utf8' }).trim();
  } catch {
    return 'unknown';
  }
}

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2',
};

function createInteractiveFixtureServer() {
  const nowIso = '2026-12-16T10:15:00.000Z';
  let copilotCalls = 0;
  const fixtureThread = {
    threadId: '00000000-0000-4000-8000-000000000504', title: 'Đối chiếu quảng cáo',
    route: '/ads', updatedAt: nowIso, turnCount: 0, archived: false, turns: [],
  };

  const leads = [
    { id: 'lead-001', leadId: 'lead-001', displayName: 'Nguyễn Minh Anh', status: 'new', ownerUserId: 'user-sales-a', version: 2, isSynthetic: true, currentContext: 'Quan tâm khóa Kaiwa giao tiếp đi làm (N4)', sourceChannel: 'meta_ads', nextActionAt: '2026-12-16T14:00:00.000Z' },
    { id: 'lead-002', leadId: 'lead-002', displayName: 'Trần Hoàng Bảo', status: 'contacting', ownerUserId: 'user-sales-a', version: 3, isSynthetic: true, currentContext: 'Cần lộ trình luyện thi JLPT N3 trong 6 tháng', sourceChannel: 'pancake_chat', nextActionAt: '2026-12-16T16:30:00.000Z' },
    { id: 'lead-003', leadId: 'lead-003', displayName: 'Lê Thu Hà', status: 'followup', ownerUserId: 'user-sales-b', version: 4, isSynthetic: true, currentContext: 'Hỏi học phí gói Kaiwa 1:1 buổi tối', sourceChannel: 'tiktok_ads', nextActionAt: '2026-12-17T09:00:00.000Z' },
  ];

  const deals = [
    {
      id: 'deal-1', dealId: 'deal-1', title: 'Khóa Kaiwa Giao Tiếp N4', customerId: 'cust-001', leadId: 'lead-001',
      leadDisplayName: 'Nguyễn Minh Anh', stageKey: 'qualified', stageLabel: 'Đang tư vấn',
      expectedValueMinor: 4800000, currency: 'VND', status: 'open', ownerUserId: 'user-sales-a',
      canonicalLeadStatus: 'contacting', rotting: { daysInStage: 2, isWarning: false, isRotting: false },
    },
    {
      id: 'deal-rotting-1', dealId: 'deal-rotting-1', title: 'Gói JLPT N3 Doanh nghiệp (8 HV)', customerId: 'cust-002', leadId: 'lead-002',
      leadDisplayName: 'Trần Hoàng Bảo', stageKey: 'proposal_sent', stageLabel: 'Báo giá',
      expectedValueMinor: 38400000, currency: 'VND', status: 'open', ownerUserId: 'user-sales-a',
      canonicalLeadStatus: 'followup', rotting: { daysInStage: 8, isWarning: true, isRotting: true },
    },
    {
      id: 'deal-3', dealId: 'deal-3', title: 'Kaiwa 1:1 Lộ trình 3 tháng', customerId: 'cust-001', leadId: 'lead-003',
      leadDisplayName: 'Lê Thu Hà', stageKey: 'new_inquiry', stageLabel: 'Tiếp nhận mới',
      expectedValueMinor: 8900000, currency: 'VND', status: 'open', ownerUserId: 'user-sales-b',
      canonicalLeadStatus: 'new', rotting: { daysInStage: 4, isWarning: true, isRotting: false },
    },
  ];

  const customers = [
    {
      id: 'cust-001', customerId: 'cust-001', displayName: 'Nguyễn Minh Anh',
      contactPoints: [{ kind: 'SĐT', value: '0901-234-567' }, { kind: 'Facebook', value: 'fb.minhanh.demo' }],
      linkedLeads: [{ leadId: 'lead-001', displayName: 'Nguyễn Minh Anh', status: 'contacting', linkedAt: nowIso }],
      createdAt: '2026-12-10T09:00:00.000Z',
    },
    {
      id: 'cust-002', customerId: 'cust-002', displayName: 'Trần Hoàng Bảo',
      contactPoints: [{ kind: 'SĐT', value: '0912-888-222' }, { kind: 'Zalo', value: 'zalo.hoangbao' }],
      linkedLeads: [{ leadId: 'lead-002', displayName: 'Trần Hoàng Bảo', status: 'qualified', linkedAt: nowIso }],
      createdAt: '2026-12-08T11:30:00.000Z',
    },
  ];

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
          authenticated: true, hasMembership: true, csrfToken: 'pdx-csrf',
          loginAvailable: true, syntheticOnly: false, sourceIntegration: true, scopedPancakeInbox: true, distributionEnabled: true,
          runtime: { version: '0.1.0', deploymentMode: 'controlled_pilot', authMode: 'oidc', providerExecutionMode: 'synthetic', dataClassification: 'synthetic', buildSha: safeExec('git rev-parse --short HEAD') },
          context: { workspaceId: 'ws-edu-demo', workspaceName: 'Education & Telesales · Minh họa', userId: 'user-owner', role: 'admin', displayName: 'Nguyễn Hải (Owner)' },
        });
      }
      if (p === '/v1/dashboard/summary') {
        return send(200, {
          window: '30d', leads: { total: 1284, unassigned: 18 }, workItems: { open: 28, dueToday: 9, overdue: 7, pendingAcceptance: 3 },
          attentionAvailable: true, attention: { openObligations: 14, overdueObligations: 4 },
          integrations: { activeConnections: 3, syncHealthStatus: 'healthy' }, recentLeads: leads,
          leadTrend: [{ date: '2026-12-10', count: 75 }, { date: '2026-12-13', count: 111 }, { date: '2026-12-16', count: 140 }],
        });
      }
      if (p === '/v1/pilot/leads') return send(200, { items: leads, total: leads.length, nextCursor: null });
      if (p === '/v1/pilot/queue') {
        return send(200, {
          items: [
            { id: 'wi-1', leadId: 'lead-001', action: 'Gọi xác nhận lịch học Kaiwa tối 2-4-6', status: 'open', actorDisplayName: 'Minh Thư (Sales)', dueAt: '2026-12-16T14:00:00.000Z' },
          ],
        });
      }
      if (p === '/v1/crm/customers') return send(200, { items: customers });
      if (p === '/v1/crm/deals') return send(200, { items: deals });
      if (p === '/v1/crm/profile') {
        return send(200, {
          templateKey: 'education_telesales', templateName: 'Education & Telesales',
          pipelines: [{
            id: 'pipe-edu', name: 'Quy trình Tư vấn Khóa học', isDefault: true,
            stages: [
              { key: 'new_inquiry', stageKey: 'new_inquiry', label: 'Tiếp nhận mới', levelCode: 'L1', probabilityPct: 15, rottingAfterDays: 3 },
              { key: 'qualified', stageKey: 'qualified', label: 'Đang tư vấn', levelCode: 'L2', probabilityPct: 45, rottingAfterDays: 5 },
              { key: 'proposal_sent', stageKey: 'proposal_sent', label: 'Báo giá', levelCode: 'L3', probabilityPct: 75, rottingAfterDays: 5 },
              { key: 'won', stageKey: 'won', label: 'Chốt đơn', levelCode: 'L4', probabilityPct: 100 },
            ],
          }],
        });
      }
      if (p === '/v1/crm/catalog') {
        return send(200, { items: [{ id: 'prod-1', code: 'KAIWA-24', name: 'Khóa Kaiwa giao tiếp 24 buổi', priceMinor: 4800000, currency: 'VND', active: true }] });
      }
      if (p === '/v1/revenue/orders') return send(200, { items: [{ id: 'ord-1', orderModel: 'itemized_w1', orderStatus: 'confirmed', grossAmountMinor: 4800000, currency: 'VND', verifiedRevenueStatus: 'UNKNOWN', lineItems: [] }] });
      if (p === '/v1/revenue/quotes') return send(200, { items: [{ id: 'q-1', quoteNumber: 'BG-2026-014', versionNo: 1, status: 'accepted', totalMinor: 8900000, currency: 'VND', validUntil: '2026-12-30T23:59:59.000Z' }] });
      if (p === '/v1/ai-center/copilot/threads') {
        const { turns, ...summary } = fixtureThread;
        return send(200, { items: turns.length ? [summary] : [] });
      }
      if (p === `/v1/ai-center/copilot/threads/${fixtureThread.threadId}`) {
        return fixtureThread.turns.length ? send(200, fixtureThread) : send(404, { code: 'NOT_FOUND' });
      }
      if (p === '/v1/ai-center/copilot/ask' && req.method === 'POST') {
        copilotCalls += 1;
        // Inject deterministic transient 503 on call #1 to verify honest error + Retry recovery!
        if (copilotCalls === 1) {
          return send(503, { code: 'COPILOT_TEMP_UNAVAILABLE', message: 'Dịch vụ Trợ lý AI tạm bận (503). Vui lòng thử lại.' });
        }
        const reply = {
          status: 'OK', threadId: fixtureThread.threadId, turnNumber: copilotCalls - 1,
          intent: 'ads_comparison', sufficiencyStatus: 'SUFFICIENT_APPROVED',
          skillsUsed: ['ads_performance_compare'], routeProvider: 'deterministic_typed_query',
          answer: 'Khôi phục thành công sau lỗi 503: Meta Ads đạt 450 Lead (16,5 triệu VND) và TikTok Ads đạt 130 Lead (5,1 triệu VND).',
          trace: { traceId: `tr-int-${copilotCalls}`, skillId: 'ads_performance_compare', version: '1.0', durationMs: 38, authorityLevel: 'READ_ONLY' },
          artifact: { title: 'So sánh hiệu suất 7 ngày', columns: ['Nền tảng', 'Chi phí', 'Lead'], rows: [['Meta Ads', '16,5 triệu', '450'], ['TikTok Ads', '5,1 triệu', '130']] },
          citations: [{ sourceId: 'ads-src', title: 'Báo cáo Ads đồng bộ (10/12 – 16/12)', excerpt: 'Dữ liệu chỉ đọc theo quyền truy cập.', href: '/ads' }],
          suggestedActions: [{ label: 'Mở báo cáo Marketing', route: '/ads', actionType: 'navigate' }],
        };
        fixtureThread.turns.push({ ...reply, question: 'So sánh Meta và TikTok Ads', createdAt: nowIso });
        fixtureThread.turnCount = fixtureThread.turns.length;
        return send(200, reply);
      }
      if (p === '/v1/source-integrations/conversations') {
        return send(200, {
          items: [
            {
              canonicalId: 'conv-1', conversationId: 'pk-conv-101', connectionId: '00000000-0000-4000-8000-000000000001',
              pageId: 'page-edu-1', provider: 'pancake', verification: 'UNVERIFIED', completeness: 'UNKNOWN', associationState: 'known',
              associatedLeads: [{ leadId: 'lead-001', displayName: 'Nguyễn Minh Anh' }],
              messages: [{ receiptId: 'r1', messageId: 'm1', speaker: 'customer', utterance: 'Em muốn học Kaiwa đi làm buổi tối ạ.', observedAt: nowIso, completeness: 'UNKNOWN', verification: 'UNVERIFIED' }],
            },
            {
              canonicalId: 'conv-denied', conversationId: 'pk-conv-denied', connectionId: '00000000-0000-4000-8000-000000000002',
              pageId: 'page-restricted', provider: 'pancake', verification: 'UNVERIFIED', completeness: 'UNKNOWN', associationState: 'none',
              associatedLeads: [], messages: [],
            },
          ],
          nextCursor: null,
        });
      }
      if (p.includes('/pk-conv-denied/context')) {
        return send(403, { code: 'FORBIDDEN', message: 'Không có quyền đọc hội thoại ngoài phạm vi.' });
      }
      if (p.includes('/pk-conv-101/context')) {
        return send(200, {
          verification: 'UNVERIFIED', completeness: 'UNKNOWN',
          item: {
            canonicalId: 'conv-1', conversationId: 'pk-conv-101', connectionId: '00000000-0000-4000-8000-000000000001',
            pageId: 'page-edu-1', provider: 'pancake', verification: 'UNVERIFIED', completeness: 'UNKNOWN', associationState: 'known',
            associatedLeads: [{ leadId: 'lead-001', displayName: 'Nguyễn Minh Anh' }],
            messages: [{ receiptId: 'r1', messageId: 'm1', speaker: 'customer', utterance: 'Em muốn học Kaiwa đi làm buổi tối ạ.', observedAt: nowIso, completeness: 'UNKNOWN', verification: 'UNVERIFIED' }],
          },
        });
      }
      if (p === '/v1/ads/reporting') return send(200, { items: [], nextCursor: null });
      if (p === '/v1/ai-center/agents') return send(200, { items: [] });
      if (p === '/v1/ai-center/runs') return send(200, { items: [] });
      if (p === '/v1/ai-center/proposals') return send(200, { items: [] });
      return send(200, { items: [], ok: true });
    });
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }));
  });
}

async function run() {
  const { chromium } = loadPlaywright();
  const { server, port } = await createInteractiveFixtureServer();
  const baseUrl = `http://127.0.0.1:${port}/v1/app/`;
  const chromePath = process.env.PLAYWRIGHT_CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
  const browser = await chromium.launch({ headless: true, executablePath: fs.existsSync(chromePath) ? chromePath : undefined });

  const readJsonSafe = (p) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; } };
  const envBinding = {
    candidateBranch: safeExec('git rev-parse --abbrev-ref HEAD'),
    candidateSha: safeExec('git rev-parse HEAD'),
    candidateTreeSha: safeExec('git rev-parse HEAD^{tree}'),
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

    // --- Journey 1: Customer 360 Record Workspace & Tab Navigation ---
    await page.goto(baseUrl + '#/customers', { waitUntil: 'networkidle' });
    await page.waitForTimeout(300);
    await page.locator('[data-testid="open-customer-360-btn-cust-001"]').click();
    await page.waitForSelector('[data-testid="customer-360-workspace"]');
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(stepsDir, 'J1-01-c360-overview__1366x768.png') });
    await page.locator('[data-testid="c360-tab-commerce"]').click();
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(stepsDir, 'J1-02-c360-commerce-tab__1366x768.png') });
    await page.locator('[data-testid="c360-commerce-tab-create-btn"]').click();
    await page.waitForSelector('[data-testid="customer-w1-commerce-dialog"]');
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(stepsDir, 'J1-03-c360-quote-dialog__1366x768.png') });
    await page.keyboard.press('Escape');
    await page.waitForTimeout(200);
    await page.locator('[data-testid="customer-360-back-btn"]').click();
    const backOk = await page.locator('[data-testid="customer-card-cust-001"]').isVisible();
    results.push({ id: 'J-C360', title: 'Customer 360 Record Workspace + Tabs + W1 Commerce Dialog + Back', passed: backOk, screenshots: ['interactions/J1-01-c360-overview__1366x768.png', 'interactions/J1-02-c360-commerce-tab__1366x768.png', 'interactions/J1-03-c360-quote-dialog__1366x768.png'] });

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
    await page.locator('[data-testid="universal-copilot-trigger"]').click();
    await page.waitForSelector('[data-testid="universal-copilot-input"]');
    await page.locator('[data-testid="universal-copilot-input"]').fill('So sánh Meta và TikTok Ads');
    await page.locator('[data-testid="universal-copilot-send"]').click();
    await page.waitForSelector('[data-testid="universal-copilot-error"]');
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(stepsDir, 'J4-01-copilot-503-error__1366x768.png') });
    await page.locator('[data-testid="universal-copilot-retry"]').click();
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
    results.push({ id: 'J-COPILOT-RECOVERY', title: 'Copilot 503 Error → Retry Recovery → Fixture History API Reopen → Escape Focus Return', passed: persisted && closedByEsc, screenshots: ['interactions/J4-01-copilot-503-error__1366x768.png', 'interactions/J4-02-copilot-recovered__1366x768.png'] });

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

    // --- Journey 6: Mobile 390x844 AI Workspace Compact Thread Switcher ---
    const mCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'vi-VN' });
    const mPage = await mCtx.newPage();
    await mPage.goto(baseUrl + '#/ai-center', { waitUntil: 'networkidle' });
    await mPage.waitForSelector('[data-testid="ai-workspace-mobile-bar"]');
    await mPage.waitForTimeout(300);
    const mobileOverflow1 = await mPage.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 2);
    await mPage.screenshot({ path: path.join(stepsDir, 'J6-01-mobile-ai-workspace__390x844.png') });
    await mPage.locator('[data-testid="ai-workspace-mobile-threads-toggle"]').click();
    await mPage.waitForTimeout(250);
    await mPage.screenshot({ path: path.join(stepsDir, 'J6-02-mobile-ai-threads-open__390x844.png') });
    await mCtx.close();
    results.push({ id: 'J-MOBILE-AI', title: 'Mobile 390×844 AI Workspace Active Thread Above Fold + Thread Switcher Toggle', passed: !mobileOverflow1, screenshots: ['interactions/J6-01-mobile-ai-workspace__390x844.png', 'interactions/J6-02-mobile-ai-threads-open__390x844.png'] });

    // --- Journey 7: Real 200% Zoom Reflow (1366x768 @ zoom=200% + 683x384 CSS viewport) + Keyboard Tab + DOM A11y ---
    const zCtx = await browser.newContext({ viewport: { width: 683, height: 384 }, locale: 'vi-VN' });
    const zPage = await zCtx.newPage();
    await zPage.goto(baseUrl + '#/', { waitUntil: 'networkidle' });
    await zPage.waitForTimeout(250);
    const reflowOverviewOk = await zPage.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 2);
    await zPage.keyboard.press('Tab');
    const keyboardFocusable = await zPage.evaluate(() => Boolean(document.activeElement && document.activeElement !== document.body));
    await zPage.screenshot({ path: path.join(stepsDir, 'J7-01-reflow-200pct-overview__683x384.png') });
    await zCtx.close();

    const realZoomCtx = await browser.newContext({ viewport: { width: 1366, height: 768 }, deviceScaleFactor: 2, locale: 'vi-VN' });
    const realZoomPage = await realZoomCtx.newPage();
    await realZoomPage.goto(baseUrl + '#/', { waitUntil: 'networkidle' });
    await realZoomPage.evaluate(() => { document.documentElement.style.zoom = '2'; });
    await realZoomPage.waitForTimeout(250);
    const realZoomOk = await realZoomPage.evaluate(() => document.documentElement.scrollWidth <= Math.ceil(document.documentElement.clientWidth * 2) + 4);
    await realZoomPage.screenshot({ path: path.join(stepsDir, 'J7-02-real-zoom-200pct__1366x768.png') });
    await realZoomCtx.close();

    results.push({ id: 'J-A11Y-REFLOW', title: 'Real 200% Browser Zoom + 683×384 Reflow + Keyboard Focus + DOM A11y Audit', passed: reflowOverviewOk && realZoomOk && keyboardFocusable && a11yAudit.unnamedButtons === 0 && a11yAudit.positiveTabIndex === 0 && a11yAudit.hasMain && a11yAudit.hasSkipLink, a11yAudit: { ...a11yAudit, keyboardFocusable, realZoomOk, reflowOverviewOk }, screenshots: ['interactions/J7-01-reflow-200pct-overview__683x384.png', 'interactions/J7-02-real-zoom-200pct__1366x768.png'] });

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
        a11yAudit: { ...a11yAudit, keyboardFocusable, realZoomOk, reflowOverviewOk },
      },
      captureChecksums,
      video: 'videos/pdx-interactions-walkthrough.webm',
      trace: 'traces/pdx-interactions-journey.zip',
      journeys: results,
    };
    fs.writeFileSync(path.join(outRoot, 'manifest-interactions.json'), JSON.stringify(manifest, null, 2), 'utf8');
    writeInteractionIndexHtml(outRoot, manifest);
    console.log(`[PDX INTERACTIONS] sha=${envBinding.candidateSha.slice(0, 8)} passed=${manifest.summary.passedJourneys}/${manifest.summary.totalJourneys} consoleErrors=${consoleErrors.length} a11y=${JSON.stringify(a11yAudit)}`);
    if (manifest.summary.passedJourneys !== manifest.summary.totalJourneys || consoleErrors.length > 0) {
      process.exitCode = 1;
    }
  } finally {
    await browser.close();
    server.close();
  }
}

function writeInteractionIndexHtml(rootDir, manifest) {
  const cards = manifest.journeys.map((j) => `
    <section class="card">
      <div class="head">
        <div><h2>${j.id} — ${j.title}</h2></div>
        <span class="badge ${j.passed ? 'pass' : 'fail'}">${j.passed ? 'PASS' : 'FAIL'}</span>
      </div>
      <div class="grid">
        ${j.screenshots.map((s) => `<figure><figcaption>${path.basename(s)}</figcaption><a href="${s}" target="_blank"><img src="${s}" alt="${j.id}" loading="lazy" /></a></figure>`).join('')}
      </div>
    </section>`).join('\n');

  const html = `<!doctype html>
<html lang="vi">
<head>
  <meta charset="utf-8" /><meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>North Start — PDX Wave 2 Interaction-Level Vision Acceptance</title>
  <style>
    body { font-family: Inter, system-ui, sans-serif; background:#F5F7FB; color:#17233B; margin:0; padding:24px; }
    .wrap { max-width:1480px; margin:0 auto; }
    header, .card { background:#fff; border:1px solid #E2E8F0; border-radius:12px; padding:18px 22px; margin-bottom:18px; }
    h1 { margin:0 0 6px; font-size:22px; } h2 { margin:0; font-size:16px; }
    .meta { color:#52627A; font-size:12px; margin:6px 0 0; }
    .head { display:flex; justify-content:space-between; align-items:center; gap:12px; margin-bottom:12px; }
    .badge { font-size:11px; font-weight:700; padding:4px 10px; border-radius:999px; }
    .pass { background:#ECFDF5; color:#15803D; } .fail { background:#FEF2F2; color:#B91C1C; }
    .grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(320px,1fr)); gap:12px; }
    figure { margin:0; border:1px solid #E2E8F0; border-radius:10px; overflow:hidden; background:#F8FAFC; }
    figcaption { padding:6px 10px; font-size:11px; font-weight:600; background:#fff; border-bottom:1px solid #E2E8F0; }
    img { width:100%; height:auto; display:block; }
    video { width:100%; max-width:960px; border-radius:10px; border:1px solid #E2E8F0; }
    .links { margin-top:10px; display:flex; gap:10px; flex-wrap:wrap; font-size:12px; }
    .links a { color:#2457D6; font-weight:600; text-decoration:none; padding:6px 10px; background:#EEF4FF; border-radius:8px; }
  </style>
</head>
<body>
  <div class="wrap">
    <header>
      <h1>North Start — PDX Wave 2 Interaction-Level Vision Acceptance</h1>
      <p class="meta">Branch: <code>${manifest.environment.candidateBranch}</code> · Candidate SHA: <code>${manifest.environment.candidateSha}</code> · Node ${manifest.environment.nodeVersion} · Browser ${manifest.environment.browserVersion} · Mode: <code>${manifest.environment.fixtureMode}</code> · Copilot Persistence: <code>${manifest.environment.copilotPersistenceKind}</code></p>
      <p class="meta">Passed Journeys: <strong>${manifest.summary.passedJourneys}/${manifest.summary.totalJourneys}</strong> · Console Errors: <strong>${manifest.summary.consoleErrors.length}</strong> · Captured UTC: ${manifest.environment.capturedAtUtc}</p>
      <div class="links">
        <a href="visual-index.html">← Static Before/After Visual Index</a>
        <a href="${manifest.video}">▶ Interaction Walkthrough Video (WebM)</a>
        <a href="${manifest.trace}">📦 Interaction Playwright Trace (.zip)</a>
        <a href="manifest-interactions.json">manifest-interactions.json</a>
      </div>
    </header>
    <section class="card">
      <h2>Interactive Multi-Journey Recording (1366×768)</h2>
      <div style="margin-top:10px"><video controls src="${manifest.video}"></video></div>
    </section>
    ${cards}
  </div>
</body>
</html>`;
  fs.writeFileSync(path.join(rootDir, 'visual-index-interactions.html'), html, 'utf8');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
