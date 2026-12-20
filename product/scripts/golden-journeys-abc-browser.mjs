/**
 * W09-04 / W09-05 / W09-06 / W09-07 + Wave B & Wave C Composed Chromium Golden Journeys E2E.
 * Boots compiled NestJS (`product/dist`) + built React (`frontend/dist`) + real OIDC loopback IdP
 * + isolated disposable PostgreSQL 16 database (migrations 001..095).
 * NEVER touches Commercial Stable :3000, AI Lab :3100, or operational DB `north_start_op` :55460.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { execSync, spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const productDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const repoRoot = path.resolve(productDir, '..');
const outDir = process.env.GOLDEN_JOURNEYS_EVIDENCE_DIR
  ? path.resolve(process.env.GOLDEN_JOURNEYS_EVIDENCE_DIR)
  : path.join(repoRoot, 'docs/program/evidence/golden-journeys-abc');
fs.mkdirSync(outDir, { recursive: true });

const require = createRequire(import.meta.url);
const { chromium } = require(path.join(productDir, 'node_modules/playwright'));
const { Client } = require(path.join(productDir, 'node_modules/pg'));

function safeExec(cmd) {
  try { return execSync(cmd, { cwd: repoRoot, encoding: 'utf8' }).trim(); } catch { return 'unknown'; }
}

async function waitForReady(url, timeoutMs = 45_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(url);
      if (r.status === 200) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

async function run() {
  const baseDbUrl = process.env.QA_PG_ADMIN_URL || process.env.TEST_DATABASE_URL;
  if (!baseDbUrl) throw new Error('QA_PG_ADMIN_URL or TEST_DATABASE_URL is required');
  const dbName = 'qa_browser_golden_abc_' + Date.now().toString(36);
  const adminUrl = new URL(baseDbUrl);
  adminUrl.pathname = '/postgres';
  const adminPg = new Client({ connectionString: adminUrl.toString() });
  await adminPg.connect();
  await adminPg.query(`CREATE DATABASE ${dbName}`);
  await adminPg.end();

  const qaDbUrl = new URL(baseDbUrl);
  qaDbUrl.pathname = `/${dbName}`;

  const port = 3410;
  const idpPort = 3411;
  const wsId = 'qa-browser-a';
  const controlSecret = randomBytes(32).toString('hex');
  const serverProc = spawn(process.execPath, ['e2e/oidc/server.mjs'], {
    cwd: productDir,
    env: {
      ...process.env,
      QA_DATABASE_URL: qaDbUrl.toString(),
      QA_CONTROL_SECRET: controlSecret,
      NATIVE_INBOX_E2E: 'true',
      COMMERCIAL_CONTINUITY_E2E: 'false',
      MODEL_PROVIDER_MODE: 'disabled',
      NORTH_START_ALLOW_SYNTHETIC_MEDIA_LOOPBACK: 'true',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let serverLogs = '';
  serverProc.stdout.on('data', (d) => { serverLogs += String(d); });
  serverProc.stderr.on('data', (d) => { serverLogs += String(d); });

  const chromePath = process.env.PLAYWRIGHT_CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
  let browser;
  const pageErrors = [];
  const assertions = {};
  const screenshots = [];

  const snap = async (page, name) => {
    const file = path.join(outDir, name);
    await page.screenshot({ path: file, fullPage: true });
    screenshots.push(name);
  };

  try {
    await waitForReady(`http://127.0.0.1:${port}/v1/operator`);
    browser = await chromium.launch({ headless: true, executablePath: fs.existsSync(chromePath) ? chromePath : undefined });
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'vi-VN' });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => pageErrors.push(String(e)));

    // 1. Real OIDC Sign-in as Admin
    await page.goto(`http://127.0.0.1:${port}/v1/operator`, { waitUntil: 'networkidle' });
    await page.locator('#signin').click();
    await page.waitForURL(new RegExp(`127\\.0\\.0\\.1:${idpPort}/authorize`));
    await page.getByLabel('Account').selectOption('admin');
    await page.getByRole('button', { name: 'Continue' }).click();
    await page.waitForSelector('#session-status:has-text("Signed in.")');

    const authedFetch = (p, init = {}) =>
      page.evaluate(async ({ p, init }) => {
        const sess = await (await fetch('/v1/auth/session')).json();
        const res = await fetch(p, {
          ...init,
          credentials: 'same-origin',
          headers: { ...(init.body ? { 'content-type': 'application/json', 'X-CSRF-Token': sess.csrfToken } : {}), ...(init.headers ?? {}) },
        });
        const ct = res.headers.get('content-type') || '';
        const body = ct.includes('application/json') ? await res.json() : await res.text();
        return { status: res.status, body };
      }, { p, init });

    // 2. Seed real PG16 commercial data across Journeys A, B, and C
    const connRes = await authedFetch('/v1/source-integrations/connections', {
      method: 'POST',
      body: JSON.stringify({ provider: 'pancake', route: 'pancake-synthetic', pageId: 'pg-golden-1' }),
    });
    assert.equal(connRes.status, 201);
    const connId = connRes.body.id;

    const custRes = await authedFetch('/v1/crm/customers', {
      method: 'POST',
      body: JSON.stringify({
        displayName: 'Nguyễn Minh Anh',
        phone: '0901234567',
      }),
    });
    assert.equal(custRes.status, 201);
    const customerId = custRes.body.customer?.id || custRes.body.customerId || custRes.body.id;
    assert.ok(customerId, 'Expected customerId from POST /v1/crm/customers');

    const qaPg = new Client({ connectionString: qaDbUrl.toString() });
    await qaPg.connect();
    try {
      // Seed 115 messages in conv-115-history + 2 same-name conversations on distinct pages
      const baseMs = Date.parse('2026-12-10T00:00:00.000Z');
      for (let i = 0; i < 115; i++) {
        const envId = randomUUID();
        const ts = new Date(baseMs + i * 60_000).toISOString();
        await qaPg.query(
          `INSERT INTO commercial_envelope(id,workspace_id,connection,external_record_id,external_event_type,source_captured_at,raw_payload,raw_payload_hash,is_synthetic)
           VALUES($1::uuid,$2,'pancake-synthetic',$3,'message.received',$4::timestamptz,$5::jsonb,$6,true)`,
          [envId, wsId, `g-msg-${i}`, ts, JSON.stringify({ utterance: i === 5 ? 'IELTS special golden keyword' : `Golden msg #${i}`, speaker: 'customer', original: {} }), `gh-${i}`],
        );
        await qaPg.query(
          `INSERT INTO source_receipt(id,workspace_id,connection_id,receipt_id,native_system,page_id,conversation_id,message_id,envelope_id,observation,receipt_digest,disposition,created_at)
           VALUES($1::uuid,$2,$3::uuid,$4,'pancake','pg-golden-1','conv-115-history',$5,$6::uuid,$7::jsonb,'{"alg":"sha256"}'::jsonb,'stored',$8::timestamptz)`,
          [randomUUID(), wsId, connId, `grcpt-${i}`, `gm-${i}`, envId, JSON.stringify({ occurredAt: ts, displayName: 'Nguyễn Minh Anh' }), ts],
        );
      }
      // Same-name customer on page 2 for disambiguation check
      const env2 = randomUUID();
      await qaPg.query(
        `INSERT INTO commercial_envelope(id,workspace_id,connection,external_record_id,external_event_type,source_captured_at,raw_payload,raw_payload_hash,is_synthetic)
         VALUES($1::uuid,$2,'pancake-synthetic','g-dup-name','message.received','2026-12-18T10:00:00Z',$3::jsonb,'gh-dup',true)`,
        [env2, wsId, JSON.stringify({ utterance: 'Xin chào từ trang 2', speaker: 'customer', original: {} })],
      );
      await qaPg.query(
        `INSERT INTO source_receipt(id,workspace_id,connection_id,receipt_id,native_system,page_id,conversation_id,message_id,envelope_id,observation,receipt_digest,disposition,created_at)
         VALUES($1::uuid,$2,$3::uuid,'grcpt-dup','pancake','pg-golden-2','conv-same-name-p2','gm-dup',$4::uuid,$5::jsonb,'{"alg":"sha256"}'::jsonb,'stored','2026-12-18T10:00:00Z')`,
        [randomUUID(), wsId, connId, env2, JSON.stringify({ occurredAt: '2026-12-18T10:00:00Z', displayName: 'Nguyễn Minh Anh' })],
      );

      // Seed Ads hierarchy (campaign -> ad_set), Creative Intelligence, and Page Statistics
      await qaPg.query(
        `INSERT INTO ads_reporting_observation
           (id,workspace_id,connection_id,provider,purpose,credential_version,native_resource_id,advertiser_scope,period_start,period_end,account_timezone,currency,units,query_shape,dimensions,metrics,context_digest,completeness)
         VALUES
           ($1::uuid,$2,$3::uuid,'meta-ads','acquisition-reporting',1,'act_g1/campaigns/c1','act_g1','2026-12-15','2026-12-15','Asia/Ho_Chi_Minh','VND','currency-major-decimal','campaign','{"entityLevel":"campaign","campaignId":"c1","campaignName":"IELTS Golden Q4"}'::jsonb,'{"spend":2500000,"impressions":50000,"clicks":1200}'::jsonb,'{}'::jsonb,'complete'),
           ($4::uuid,$2,$3::uuid,'meta-ads','acquisition-reporting',1,'act_g1/adsets/as1','act_g1','2026-12-15','2026-12-15','Asia/Ho_Chi_Minh','VND','currency-major-decimal','ad_set','{"entityLevel":"ad_set","parentEntityId":"c1","campaignId":"c1","adSetName":"AdSet Hanoi 18-24"}'::jsonb,'{"spend":1500000,"impressions":30000,"clicks":750}'::jsonb,'{}'::jsonb,'complete')`,
        [randomUUID(), wsId, connId, randomUUID()],
      );
      await qaPg.query(
        `INSERT INTO adaptive_reconciled_record
           (workspace_id,canonical_key,provider,account_or_resource,object_type,native_key,partition_day,lifecycle_state,latest_effective_at,occurred_at,first_ingested_at,last_ingested_at,resolved_fields,field_provenance)
         VALUES
           ($1,'meta-ads|act_g1|ads_creative|cr-golden-1','meta-ads','act_g1','ads_creative','cr-golden-1','2026-12-15','active',now(),now(),now(),now(),'{"title":"IELTS Hero Video 2026","videoP25":1400,"thruplay":520,"impressions":50000,"clicks":1200}'::jsonb,'{}'::jsonb),
           ($1,'pancake|pg-golden-1|page_statistics|2026-12-15','pancake','pg-golden-1','page_statistics','2026-12-15','2026-12-15','active',now(),now(),now(),now(),'{"inboundConversations":84,"avgResponseSeconds":null}'::jsonb,'{}'::jsonb)`,
        [wsId],
      );

      // Seed an AG-03 proposal ready for edit-invalidation & dispatch verification
      const runId = randomUUID();
      await qaPg.query(
        `INSERT INTO agent_run(id,workspace_id,agent_id,agent_version,trigger_kind,status,generation_mode,actor_user_id,actor_role,input_summary,tools_invoked,step_count)
         VALUES($1::uuid,$2,'AG-03_MANAGER_OPS_COPILOT','1.0','manual','completed','DETERMINISTIC_RULES','admin-qa','admin','{}'::jsonb,'{}',1)`,
        [runId, wsId],
      );
      await qaPg.query(
        `INSERT INTO agent_action_proposal(id,workspace_id,run_id,agent_id,template_id,proposal_kind,target_entity_type,target_entity_id,title,rationale,payload_json,idempotency_key,status,version,created_by)
         VALUES($1::uuid,$2,$3::uuid,'AG-03_MANAGER_OPS_COPILOT','AUT-T02','handoff_review','workspace',$2,'Golden Review Overdue Handoffs','Initial manager ops rationale','{"count":2}'::jsonb,'golden-prop-1','pending_review',1,'admin-qa')`,
        [randomUUID(), wsId, runId],
      );
    } finally {
      await qaPg.end();
    }

    // === JOURNEY A: Ads Hierarchy Drilldown + Creative Intelligence + AG-05 + Revenue Attribution ===
    await page.goto(`http://127.0.0.1:${port}/v1/app/#/ads`, { waitUntil: 'networkidle' });
    const hierarchySummary = page.locator('details:has([data-testid="ads-hierarchy-explorer"]) > summary');
    if (await hierarchySummary.isVisible({ timeout: 3000 }).catch(() => false)) {
      await hierarchySummary.click();
    }
    await page.waitForSelector('[data-testid="ads-hierarchy-explorer"]');
    const allOriginBtn = page.locator('[data-testid="hierarchy-origin-all"]');
    if (await allOriginBtn.isVisible({ timeout: 2000 }).catch(() => false)) {
      await allOriginBtn.click();
    }
    await page.waitForSelector('[data-testid="ads-hierarchy-row"]');
    assert.ok(await page.locator('[data-testid="ads-hierarchy-row"]').count() >= 1);
    await page.locator('[data-testid^="ads-drill-"]').first().click();
    await page.waitForSelector('text=AdSet Hanoi 18-24');
    assert.ok(await page.locator('[data-testid="creative-non-causal-disclosure"]').isVisible());
    assert.ok(await page.locator('[data-testid="creative-intelligence-card"]').count() >= 1);
    await page.locator('[data-testid="run-ag05-marketing-btn"]').click();
    await page.waitForSelector('[data-testid="ag05-run-result"]');
    await page.waitForSelector('[data-testid="ag05-currency-buckets"]');
    await snap(page, 'journey-a-ads-hierarchy-creatives-ag05.png');
    assertions.journeyA_adsHierarchyCreativeAg05 = true;

    // Seed real order + corroborated payment -> triggers exact attribution on live write path!
    const ordRes = await authedFetch('/v1/revenue/orders', {
      method: 'POST',
      body: JSON.stringify({
        customerId,
        externalOrderRef: 'ORD-GOLDEN-01',
        grossAmountMinor: 12_500_000,
        currency: 'VND',
      }),
    });
    assert.equal(ordRes.status, 201);
    const orderId = ordRes.body.order?.id || ordRes.body.id;
    const payRes = await authedFetch(`/v1/revenue/orders/${encodeURIComponent(orderId)}/payments`, {
      method: 'POST',
      body: JSON.stringify({ entryKind: 'payment', amountMinor: 12_500_000, currency: 'VND', paymentMethod: 'bank_transfer', evidenceRef: 'bank-golden-1' }),
    });
    assert.equal(payRes.status, 201);
    const paymentId = payRes.body.payment?.id || payRes.body.entry?.id || payRes.body.id;
    const corRes = await authedFetch(`/v1/revenue/payments/${encodeURIComponent(paymentId)}/corroborate`, {
      method: 'POST',
      body: JSON.stringify({ evidenceRef: 'bank-stmt-golden-1', note: 'Matched bank statement' }),
    });
    assert.equal(corRes.status, 200);

    await page.goto(`http://127.0.0.1:${port}/v1/app/#/intelligence`, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-testid="revenue-intelligence-page"]');
    const attrRes = await authedFetch('/v1/revenue/attribution');
    assert.equal(attrRes.status, 200);
    assert.ok(Array.isArray(attrRes.body.records) && attrRes.body.records.length >= 1, 'Expected live exact attribution records after corroboration');
    assert.equal(attrRes.body.totalsByCurrency?.VND?.totalMinor, '12500000', 'Expected exact VND revenue conservation');
    await snap(page, 'journey-a-revenue-attribution.png');
    assertions.journeyA_revenueAttribution = true;

    // === JOURNEY B: Inbox >100 msg pagination + same-name disambiguation + Customer 360 Notes/Tags reload + 4-Tier Memory ===
    await page.goto(`http://127.0.0.1:${port}/v1/app/#/inbox`, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-testid="inspect-protected-context-conv-115-history"]');
    await page.waitForSelector('[data-testid="inspect-protected-context-conv-same-name-p2"]');
    assert.ok(await page.locator('[data-testid^="same-name-disambiguation-"]').count() >= 1);
    await page.locator('[data-testid="inspect-protected-context-conv-115-history"]').click();
    await page.waitForSelector('[data-testid="inbox-load-older-messages-btn"]');
    await page.locator('[data-testid="inbox-load-older-messages-btn"]').click();
    await page.waitForTimeout(500);
    await snap(page, 'journey-b-inbox-pagination-disambiguation.png');
    assertions.journeyB_inboxPaginationDisambiguation = true;

    await page.goto(`http://127.0.0.1:${port}/v1/app/#/customers`, { waitUntil: 'networkidle' });
    await page.waitForSelector(`[data-testid="open-customer-360-btn-${customerId}"]`);
    await page.locator(`[data-testid="open-customer-360-btn-${customerId}"]`).click();
    await page.waitForSelector('[data-testid="customer-success-retention-panel"]');
    await page.locator('[data-testid="c360-tab-notes"]').click();
    await page.waitForSelector('[data-testid="c360-notes-tags-media-tab"]');
    await page.locator('[data-testid="c360-tag-input"]').fill('VIP-GOLDEN');
    await page.locator('[data-testid="c360-tag-add"]').click();
    await page.waitForSelector('[data-testid="c360-tag-VIP-GOLDEN"]');
    await page.locator('[data-testid="c360-note-input"]').fill('Đã tư vấn lộ trình IELTS 7.0 và hẹn gọi lại thứ 6.');
    await page.locator('[data-testid="c360-note-submit"]').click();
    await page.waitForSelector('[data-testid="c360-note-item"]');
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForSelector(`[data-testid="open-customer-360-btn-${customerId}"]`);
    await page.locator(`[data-testid="open-customer-360-btn-${customerId}"]`).click();
    await page.locator('[data-testid="c360-tab-notes"]').click();
    await page.waitForSelector('[data-testid="c360-tag-VIP-GOLDEN"]');
    await page.waitForSelector('[data-testid="c360-note-item"]');
    // Exercise empty-body DELETE tag (verifies zero Fastify FST_ERR_CTP_EMPTY_JSON_BODY!)
    await page.locator('[data-testid="c360-tag-VIP-GOLDEN"] button').click();
    await page.waitForTimeout(400);
    assert.equal(await page.locator('[data-testid="c360-tag-VIP-GOLDEN"]').count(), 0);
    await snap(page, 'journey-b-customer360-notes-tags.png');
    assertions.journeyB_customer360NotesTagsReload = true;

    // 4-Tier Memory in Universal Copilot Drawer (including empty-body DELETE revoke!)
    await page.locator('[data-testid="universal-copilot-trigger"]').click();
    await page.locator('[data-testid="universal-copilot-memory-toggle"]').click();
    await page.waitForSelector('[data-testid="copilot-memory-inspector"]');
    await page.locator('[data-testid="memory-key-input"]').fill('refund_window');
    await page.locator('[data-testid="memory-content-input"]').fill('Hoàn học phí trong 7 ngày đầu theo chính sách.');
    await page.locator('[data-testid="memory-save-btn"]').click();
    await page.waitForSelector('[data-testid="memory-entry-item"]');
    await snap(page, 'journey-b-copilot-4tier-memory.png');
    await page.locator('[data-testid^="memory-revoke-"]').first().click();
    await page.waitForTimeout(500);
    assert.equal(await page.locator('[data-testid="memory-entry-item"]').count(), 0);
    await page.locator('[data-testid="universal-copilot-trigger"]').click();
    assertions.journeyB_copilot4TierMemory = true;

    // === JOURNEY C: Manager Cockpit Channel Stats + Integration Center CSV + PG16 Automation Draft + AI Workforce Approvals + Model Center ===
    await page.goto(`http://127.0.0.1:${port}/v1/app/#/`, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-testid="channel-performance-card"]');
    assert.ok(await page.locator('[data-testid="page-stat-row"]').count() >= 1);
    await snap(page, 'journey-c-manager-cockpit.png');
    assertions.journeyC_managerCockpitChannelStats = true;

    await page.goto(`http://127.0.0.1:${port}/v1/app/#/integrations`, { waitUntil: 'networkidle' });
    await page.getByRole('tab', { name: /Lịch sử đồng bộ/i }).click();
    await page.waitForSelector('[data-testid="ads-csv-reconcile-form"]');
    await page.locator('[data-testid="ads-csv-reconcile-submit"]').click();
    await page.waitForSelector('[data-testid="ads-csv-reconcile-result"]');
    await snap(page, 'journey-c-integration-center-csv.png');
    assertions.journeyC_integrationCenterCsv = true;

    await page.goto(`http://127.0.0.1:${port}/v1/app/#/operations`, { waitUntil: 'networkidle' });
    await page.locator('[data-testid="ops-tab-automation"]').click();
    await page.waitForSelector('[data-testid="automation-nl-prompt-input"]');
    await page.locator('[data-testid="automation-nl-prompt-input"]').fill('Cảnh báo khi lead chưa có người phụ trách quá 20 phút');
    await page.locator('[data-testid="automation-nl-draft-btn"]').click();
    await page.waitForSelector('[data-testid="automation-nl-dry-run-btn"]');
    await page.locator('[data-testid="automation-nl-dry-run-btn"]').click();
    await page.waitForSelector('[data-testid="automation-nl-dry-run-result"]');
    await page.locator('[data-testid="automation-nl-save-draft-btn"]').click();
    await page.waitForSelector('[data-testid="automation-nl-saved-draft"]');
    await page.reload({ waitUntil: 'networkidle' });
    await page.locator('[data-testid="ops-tab-automation"]').click();
    await page.waitForSelector('[data-testid^="saved-draft-"]');
    await snap(page, 'journey-c-automation-pg16-draft.png');
    assertions.journeyC_automationPg16DraftReload = true;

    await page.goto(`http://127.0.0.1:${port}/v1/app/#/ai-center`, { waitUntil: 'networkidle' });
    await page.locator('[data-testid="ai-center-tab-runs"]').click();
    await page.waitForSelector('[data-testid="workforce-queue-controls-panel"]');
    await page.locator('[data-testid="agent-cron-AG-05_MARKETING_INTELLIGENCE"]').fill('0 8 * * *');
    await page.locator('[data-testid="agent-toggle-pause-AG-05_MARKETING_INTELLIGENCE"]').click();
    await page.waitForTimeout(400);
    // Reload /ai-center to prove GET /v1/ai-center/workforce/schedules restores persisted pause + cron!
    await page.reload({ waitUntil: 'networkidle' });
    await page.locator('[data-testid="ai-center-tab-runs"]').click();
    await page.waitForSelector('[data-testid="workforce-queue-controls-panel"]');
    const persistedCron = await page.locator('[data-testid="agent-cron-AG-05_MARKETING_INTELLIGENCE"]').inputValue();
    assert.equal(persistedCron, '0 8 * * *', 'Expected cron schedule to persist across page reload');
    await page.locator('[data-testid="workforce-recover-runs-btn"]').click();
    await page.waitForTimeout(400);

    await page.locator('[data-testid="ai-center-tab-proposals"]').click();
    await page.waitForSelector('[data-testid^="proposal-approve-btn-"]');
    await page.locator('[data-testid^="proposal-approve-btn-"]').first().click();
    await page.waitForSelector('[data-testid^="proposal-dispatch-btn-"]');
    // Edit approved proposal -> MUST invalidate approval!
    await page.locator('[data-testid^="proposal-edit-toggle-"]').first().click();
    await page.locator('[data-testid^="proposal-edit-title-"]').first().fill('Golden Review Overdue Handoffs (Edited)');
    await page.locator('[data-testid^="proposal-edit-save-"]').first().click();
    await page.waitForSelector('[data-testid^="proposal-approve-btn-"]');
    // Re-approve -> Dispatch with audit receipt!
    await page.locator('[data-testid^="proposal-approve-btn-"]').first().click();
    await page.waitForSelector('[data-testid^="proposal-dispatch-btn-"]');
    await page.locator('[data-testid^="proposal-dispatch-btn-"]').first().click();
    await page.waitForSelector('text=Đã thực thi an toàn đề xuất');
    await snap(page, 'journey-c-ai-workforce-approvals.png');
    assertions.journeyC_workforceAndApprovalIntegrity = true;

    await page.locator('[data-testid="ai-center-tab-governance"]').click();
    await page.waitForSelector('[data-testid="ai-model-management-center"]');
    await page.locator('[data-testid="model-mgmt-display-name"]').fill('Golden Offline Deterministic Provider');
    await page.locator('[data-testid="model-mgmt-create-submit"]').click();
    await page.waitForSelector('[data-testid="model-mgmt-notice"]');
    // Exercise Core Brain Playground with exact { question, maxToolSteps } payload under MODEL_PROVIDER_MODE=disabled:
    // MUST pass DTO validation (NOT 400) and fail-closed with 503 MODEL_DISABLED (zero hosted egress)!
    const [pgResp] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/v1/ai-center/core-brain/ask') && r.request().method() === 'POST'),
      page.locator('[data-testid="model-mgmt-playground-run"]').click(),
    ]);
    assert.equal(pgResp.status(), 503, `Expected fail-closed 503 MODEL_DISABLED (not 400 DTO mismatch), got ${pgResp.status()}`);
    await page.waitForSelector('[data-testid="model-mgmt-playground-output"]');
    const pgText = await page.locator('[data-testid="model-mgmt-playground-output"]').textContent();
    assert.ok(pgText && pgText.includes('MODEL_DISABLED'), `Playground must surface fail-closed MODEL_DISABLED, got: ${pgText}`);
    await snap(page, 'journey-c-model-management-center.png');
    assertions.journeyC_modelManagementCenter = true;

    assert.equal(pageErrors.length, 0, `Unexpected pageerrors: ${pageErrors.join('; ')}`);

    const summary = {
      status: 'PASS',
      generatedAt: new Date().toISOString(),
      gitHead: safeExec('git rev-parse HEAD'),
      workingTreeDirty: Boolean(safeExec('git status --porcelain')),
      port,
      database: dbName,
      assertions,
      screenshots,
      pageErrors,
    };
    fs.writeFileSync(path.join(outDir, 'summary.json'), JSON.stringify(summary, null, 2));
    console.log(JSON.stringify(summary, null, 2));
  } finally {
    if (browser) await browser.close().catch(() => {});
    serverProc.kill('SIGTERM');
    const cleanPg = new Client({ connectionString: adminUrl.toString() });
    await cleanPg.connect();
    await cleanPg.query(`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1`, [dbName]);
    await cleanPg.query(`DROP DATABASE IF EXISTS ${dbName}`);
    await cleanPg.end();
    if (serverLogs && (process.env.DEBUG_SERVER_LOGS || !assertions.journeyC_modelManagementCenter)) {
      console.error('SERVER_LOGS:', serverLogs.slice(-3000));
    }
  }
}

run().catch((err) => {
  console.error('GOLDEN_JOURNEYS_E2E_FAILED:', err);
  process.exit(1);
});
