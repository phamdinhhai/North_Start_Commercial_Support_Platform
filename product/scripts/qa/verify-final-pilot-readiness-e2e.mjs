#!/usr/bin/env node
/**
 * Reproducible Final Commercial Integrity, Impeccable UX & Pilot Readiness E2E Verifier.
 * Retained in authoritative repository (`product/scripts/qa/verify-final-pilot-readiness-e2e.mjs`).
 *
 * Verifies against real PostgreSQL 16 (Migrations 001..102), real OIDC Fixture IdP (4 roles),
 * compiled NestJS + Fastify backend, and Chromium Playwright:
 * - 6 populated integrated commercial journeys + live command-boundary pricing bypass (403 -> approve -> 201)
 * - Connected candidate provenance (automatic_observation / system, NOT manual) + canonical customer link
 * - Event-driven nurture & retention suppression + Revenue corroborated cash (9.000.000 VND)
 * - Multi-viewport visual/overflow/Impeccable copy-hygiene checks (1920, 1440, 1280, 390 mobile)
 * - Negative RBAC/cross-tenant isolation (0 background 403s for Viewer & Sales UI)
 * - Real server process close + reboot restart recovery
 */
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PRODUCT_DIR = path.resolve(__dirname, '..', '..');
const require = createRequire(path.join(PRODUCT_DIR, 'package.json'));
require('reflect-metadata');
const { Client } = require('pg');
const { NestFactory } = require('@nestjs/core');
const { FastifyAdapter } = require('@nestjs/platform-fastify');
const { chromium } = require('@playwright/test');

const { startIdp } = await import(pathToFileURL(path.join(PRODUCT_DIR, 'e2e/oidc/fixture-idp.mjs')).href);
const { registerFrontend } = await import(pathToFileURL(path.join(PRODUCT_DIR, 'scripts/pilot/frontend.mjs')).href);
const { seedRealisticAcceptanceWorld } = await import(pathToFileURL(path.join(__dirname, 'seed-realistic-acceptance-world.mjs')).href);

const DB_NAME = process.env.E2E_DB_NAME || 'ns_pilot_readiness_e2e';
const ADMIN_URL = process.env.PG_ADMIN_URL;
const DB_URL = process.env.PG_DB_URL;
const EXEC_SHA = process.env.EXEC_SHA || 'UNCOMMITTED_LOCAL';
const REPORT_PATH = process.env.REPORT_PATH || path.join(PRODUCT_DIR, '..', 'docs/program/evidence/pilot-readiness-e2e.json');
const SCREENSHOT_DIR = process.env.SCREENSHOT_DIR || '';
assert.ok(ADMIN_URL && DB_URL, 'PG_ADMIN_URL and PG_DB_URL are required');

const APP_PORT = Number(process.env.E2E_APP_PORT || 3598);
const IDP_PORT = Number(process.env.E2E_IDP_PORT || 3597);
const ORIGIN = `http://127.0.0.1:${APP_PORT}`;
const ISSUER = `http://127.0.0.1:${IDP_PORT}`;

async function execPg(url, sql, params = []) {
  const c = new Client({ connectionString: url });
  await c.connect();
  try { return await c.query(sql, params); } finally { await c.end(); }
}

async function signIn(page, account) {
  await page.goto(`${ORIGIN}/v1/operator`, { waitUntil: 'networkidle' });
  await page.locator('#signin').click();
  await page.waitForURL(new RegExp(`127\\.0\\.0\\.1:${IDP_PORT}/authorize`));
  await page.getByLabel('Account').selectOption(account);
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.waitForFunction(() => (document.querySelector('#session-status')?.textContent || '').includes('Signed in'), null, { timeout: 15000 });
}

async function browserApi(page, route, init = {}) {
  return page.evaluate(async ({ route, init }) => {
    const session = await (await fetch('/v1/auth/session', { credentials: 'same-origin' })).json();
    const headers = { ...(init.body ? { 'content-type': 'application/json', 'X-CSRF-Token': session.csrfToken } : {}), ...(init.headers ?? {}) };
    const res = await fetch(route, { ...init, credentials: 'same-origin', headers });
    const text = await res.text();
    let body = null;
    try { body = JSON.parse(text); } catch { body = text; }
    return { status: res.status, body };
  }, { route, init });
}

async function bootApp(AppModule) {
  const app = await NestFactory.create(AppModule, new FastifyAdapter({ forceCloseConnections: true }), { logger: ['error', 'warn'] });
  app.setGlobalPrefix('v1');
  registerFrontend(app.getHttpAdapter().getInstance());
  await app.listen(APP_PORT, '127.0.0.1');
  return app;
}

async function checkViewportAndCapture(page, route, label, width, height, report) {
  await page.setViewportSize({ width, height });
  await page.goto(`${ORIGIN}/v1/app/#${route}`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(350);
  const metrics = await page.evaluate(() => {
    const overflowPx = Math.max(0, document.documentElement.scrollWidth - window.innerWidth);
    const bodyText = document.body.innerText || '';
    const leakedBg = /\(BG-\d+/i.test(bodyText);
    const leakedHold = /O-ACTIONS HOLD/.test(bodyText);
    const leakedAppend = /\(append-only\)/i.test(bodyText);
    const leakedTech = /\(W1\)|W2 \/ Kho W3|\bOD-05\b|\/v1\/distribution\/proposals|\(ADR-008 \/ I-08\)|\bzalo_personal\b|\bMODEL_PROVIDER_MODE\b|Khách pancake:/.test(bodyText);
    return { overflowPx, leakedBg, leakedHold, leakedAppend, leakedTech };
  });
  let screenshotFile = null;
  if (SCREENSHOT_DIR) {
    fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
    screenshotFile = `${label}-${width}x${height}.png`;
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, screenshotFile), fullPage: false });
  }
  const pass = metrics.overflowPx <= 2 && !metrics.leakedBg && !metrics.leakedHold && !metrics.leakedAppend && !metrics.leakedTech;
  report.viewportChecks.push({ route, label, width, height, ...metrics, screenshotFile, pass });
  assert.ok(pass, `Viewport/Impeccable check failed on ${route} @ ${width}x${height}: ${JSON.stringify(metrics)}`);
}

async function main() {
  const report = {
    executableSha: EXEC_SHA,
    verifiedAt: new Date().toISOString(),
    environment: { appOrigin: ORIGIN, oidcIssuer: ISSUER, database: DB_NAME, liveMediaLazyFetch: false, hostedAiEnabled: false, externalSendLiveEnabled: false },
    scenarios: [],
    commercialIntegrityChecks: [],
    viewportChecks: [],
    negativeSecurityChecks: [],
    restartRecovery: null,
    pageErrors: [],
    http5xx: [],
    verdict: 'PENDING',
  };

  let app = null; let idp = null; let browser = null;
  try {
    await execPg(ADMIN_URL, `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${DB_NAME}' AND pid <> pg_backend_pid();`);
    await execPg(ADMIN_URL, `DROP DATABASE IF EXISTS ${DB_NAME};`);
    await execPg(ADMIN_URL, `CREATE DATABASE ${DB_NAME};`);

    const b64Key = () => randomBytes(32).toString('base64');
    Object.assign(process.env, {
      DATABASE_URL: DB_URL, DEPLOYMENT_MODE: 'test', NODE_ENV: 'test', PILOT_STORE_MODE: 'postgres',
      AUTH_MODE: 'oidc', AUTH_DEV_UNSIGNED_TOKENS: 'false', DEMO_WORKSPACES: 'false',
      OIDC_BROWSER_ENABLED: 'true', OIDC_BROWSER_ORIGIN: ORIGIN,
      OIDC_AUTHORIZATION_ENDPOINT: `${ISSUER}/authorize`, OIDC_TOKEN_ENDPOINT: `${ISSUER}/token`,
      OIDC_CLIENT_ID: 'qa-browser', OIDC_AUDIENCE: 'qa-api', OIDC_ISSUER: ISSUER, OIDC_JWKS_URI: `${ISSUER}/jwks`,
      OIDC_SESSION_SECRET: b64Key(), CONTENT_DIGEST_MASTER_KEY: b64Key(), CONNECTOR_CREDENTIAL_KEY: b64Key(),
      SOURCE_INTEGRATION_SYNTHETIC_ENABLED: 'true', KNOWLEDGE_ENABLED: 'true',
      NORTH_START_ALLOW_LIVE_MEDIA_LAZY_FETCH: 'false', NORTH_START_FRONTEND_DIST: path.join(PRODUCT_DIR, '..', 'frontend', 'dist'),
    });

    const { PostgresService } = require(path.join(PRODUCT_DIR, 'dist/infra/postgres/postgres.service'));
    const { Migrator, loadMigrations } = require(path.join(PRODUCT_DIR, 'dist/infra/postgres/migrator'));
    const { installContentDigester } = require(path.join(PRODUCT_DIR, 'dist/ports/content-digester-runtime'));
    const { configuredContentDigester } = require(path.join(PRODUCT_DIR, 'dist/infra/crypto/configured-content-digester'));
    const { AppModule } = require(path.join(PRODUCT_DIR, 'dist/app.module'));
    installContentDigester(configuredContentDigester(process.env));
    const migDb = new PostgresService({ connectionString: DB_URL, max: 4 });
    await new Migrator(migDb, loadMigrations()).up();
    await migDb.onModuleDestroy();

    idp = await startIdp(IDP_PORT, ORIGIN);
    await execPg(DB_URL, `INSERT INTO workspace(id, name) VALUES('qa-pilot-a', 'North Start Pilot A'),('qa-pilot-b', 'Foreign Tenant B') ON CONFLICT DO NOTHING`);
    const roles = [
      { key: 'admin', sub: 'admin', ws: 'qa-pilot-a', role: 'admin' },
      { key: 'owner', sub: 'owner', ws: 'qa-pilot-a', role: 'sales' },
      { key: 'viewer', sub: 'viewer', ws: 'qa-pilot-a', role: 'viewer' },
      { key: 'foreign', sub: 'foreign', ws: 'qa-pilot-b', role: 'admin' },
    ];
    const memberships = {};
    for (const r of roles) {
      const uid = randomUUID(); const eid = randomUUID();
      await execPg(DB_URL, `INSERT INTO platform_user(id) VALUES($1::uuid)`, [uid]);
      await execPg(DB_URL, `INSERT INTO external_identity(id, issuer, subject, user_id) VALUES($1::uuid, $2, $3, $4::uuid)`, [eid, ISSUER, r.sub, uid]);
      await execPg(DB_URL, `INSERT INTO memberships(workspace_id, user_id, identity_id, base_role) VALUES($1, $2::uuid, $3::uuid, $4)`, [r.ws, uid, eid, r.role]);
      memberships[r.key] = { userId: uid };
    }

    const prodId = randomUUID();
    await execPg(DB_URL, `INSERT INTO crm_product_catalog (id, workspace_id, code, name, category, price_minor, currency, active, created_by) VALUES ($1::uuid, 'qa-pilot-a', 'IELTS-800', 'Khóa IELTS 8.0 Chuyên Sâu', 'course', 10000000, 'VND', TRUE, $2)`, [prodId, memberships.admin.userId]);
    await execPg(DB_URL, `INSERT INTO crm_pricing_policy (workspace_id, policy_code, display_name, policy_kind, eligible_segment, discount_pct, max_sales_discount_pct, allow_stacking, effective_from, active, created_by) VALUES ('qa-pilot-a', 'SALES-CAP-5', 'Giới hạn chiết khấu Sales 5%', 'sales_discount_cap', 'all', 0, 5, FALSE, '2026-01-01T00:00:00Z', TRUE, $1), ('qa-pilot-a', 'VIP-10', 'Ưu đãi VIP 10%', 'promotion', 'vip', 10, NULL, FALSE, '2026-01-01T00:00:00Z', TRUE, $1)`, [memberships.admin.userId]);
    await seedRealisticAcceptanceWorld(execPg, DB_URL, 'qa-pilot-a', memberships.admin.userId);

    app = await bootApp(AppModule);
    browser = await chromium.launch({ headless: true });
    const makeCtxPage = async (account) => {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const page = await context.newPage();
      page.on('pageerror', (err) => report.pageErrors.push(`${account}: ${err.message}`));
      page.on('response', (res) => { if (res.status() >= 500) report.http5xx.push(`${account} ${res.status()} ${res.url()}`); });
      await signIn(page, account);
      return page;
    };
    const [adminPage, salesPage, viewerPage, foreignPage] = await Promise.all([makeCtxPage('admin'), makeCtxPage('owner'), makeCtxPage('viewer'), makeCtxPage('foreign')]);

    // SCENARIO 1: CSV Import + Identity Candidate Manual Promotion + Conversation Assignment
    const csvPayload = { csvText: 'fullName,phone,channel,course_interest\nNguyễn Minh Quân,0901112233,facebook,IELTS 8.0\nTrần Lan Anh,0909998877,tiktok,IELTS 8.0', intakeKind: 'contact_only', fileName: 'pilot-s1.csv' };
    assert.equal((await browserApi(adminPage, '/v1/crm/import/preview', { method: 'POST', body: JSON.stringify(csvPayload) })).status, 200);
    const imp1 = await browserApi(adminPage, '/v1/crm/import/commit', { method: 'POST', body: JSON.stringify(csvPayload) });
    assert.equal(imp1.status, 201);
    assert.equal((await browserApi(adminPage, '/v1/crm/import/commit', { method: 'POST', body: JSON.stringify(csvPayload) })).body.idempotentReplay, true);
    const customerId = imp1.body.items[0].customerId;
    const customer2Id = imp1.body.items[1].customerId;

    const candId = randomUUID();
    await execPg(DB_URL, `INSERT INTO crm_identity_candidate (id, workspace_id, source_entity_type, source_entity_id, matched_entity_type, matched_entity_id, match_signal, rationale, status, evidence_tier, confidence, window_days) VALUES ($1::uuid, 'qa-pilot-a', 'customer', $2, 'customer', $3, 'phone', 'Trùng số điện thoại người giám hộ', 'pending_review', 'inferred', 0.850, 0)`, [candId, customerId, customer2Id]);
    await adminPage.goto(`${ORIGIN}/v1/app/#/customers`, { waitUntil: 'networkidle' });
    await adminPage.locator('summary', { hasText: /Tổ chức|định danh/i }).first().click();
    await adminPage.locator(`[data-testid="identity-promote-${candId}"]`).waitFor({ state: 'visible', timeout: 10000 });
    await adminPage.locator(`[data-testid="identity-promote-${candId}"]`).click();
    await adminPage.waitForTimeout(600);
    assert.ok((await browserApi(adminPage, '/v1/crm/identity/links')).body.items.length >= 1);
    assert.equal((await browserApi(adminPage, '/v1/governance/conversations/assign', { method: 'POST', body: JSON.stringify({ nativeSystem: 'pancake', pageId: 'pg-pilot-01', conversationId: 'conv-pilot-01', assigneeUserId: memberships.owner.userId, status: 'active', reason: 'Phân công Sales phụ trách hội thoại' }) })).status, 201);
    report.scenarios.push({ id: 'SCENARIO_1_IDENTITY_IMPORT_CONTINUITY', pass: true, customerId });

    // SCENARIO 2: Qualification Candidate (preserving connected provenance & customer link!) + Pool + Nurture + Zalo
    const candCreate = await browserApi(adminPage, '/v1/execution/candidates', {
      method: 'POST',
      body: JSON.stringify({ sourceKind: 'conversation', sourceRef: 'pancake:pg-pilot-01:conv-pilot-01', customerId, intentClass: 'sales_inquiry', productCode: 'IELTS-800', evidenceRefs: ['rcpt-pilot-01'] }),
    });
    assert.equal(candCreate.status, 201);
    const qCandId = candCreate.body.candidate.id;
    await adminPage.goto(`${ORIGIN}/v1/app/#/operations`, { waitUntil: 'networkidle' });
    await adminPage.locator('[data-testid="ops-tab-execution"]').click();
    await adminPage.locator(`[data-testid="cand-promote-${qCandId}"]`).waitFor({ state: 'visible', timeout: 10000 });
    await adminPage.locator(`[data-testid="cand-promote-${qCandId}"]`).click();
    await adminPage.waitForTimeout(700);
    const promotedCand = (await browserApi(adminPage, '/v1/execution/candidates')).body.items.find((c) => c.id === qCandId);
    const promotedLeadId = promotedCand.promotedLeadId;
    assert.ok(promotedLeadId, 'Candidate promoted to canonical Lead');

    // Seam 1 check: verify connected acquisition provenance (NOT manual) + automatic customer link!
    const envProv = await execPg(DB_URL, `SELECT acquisition_mode, acquisition_source FROM commercial_envelope WHERE workspace_id='qa-pilot-a' AND external_record_id=$1`, [`cand-promo:${qCandId}:pancake:pg-pilot-01:conv-pilot-01`]);
    assert.equal(envProv.rows[0]?.acquisition_mode, 'automatic_observation');
    assert.equal(envProv.rows[0]?.acquisition_source, 'system');
    const custLink = await execPg(DB_URL, `SELECT count(*)::text AS c FROM crm_customer_lead_link WHERE workspace_id='qa-pilot-a' AND customer_id=$1::uuid AND lead_id=$2::uuid AND action='link'`, [customerId, promotedLeadId]);
    assert.equal(Number(custLink.rows[0]?.c), 1);
    report.commercialIntegrityChecks.push({ check: 'SEAM1_CONNECTED_PROVENANCE_AND_CUSTOMER_LINK', pass: true });

    await adminPage.locator('[data-testid="exec-subtab-pool"]').click();
    await adminPage.locator('[data-testid="pool-reclaim-lead-input"]').fill(promotedLeadId);
    await adminPage.locator('[data-testid="pool-reclaim-reason-input"]').fill('Thu hồi kiểm thử kho Lead chung');
    await adminPage.locator('[data-testid="pool-reclaim-submit"]').click();
    await adminPage.waitForTimeout(600);
    assert.equal((await browserApi(salesPage, `/v1/execution/leads/${promotedLeadId}/claim`, { method: 'POST', body: JSON.stringify({ reason: 'Sales nhận Lead từ kho chung' }) })).status, 200);
    assert.equal((await browserApi(adminPage, `/v1/execution/leads/${promotedLeadId}/claim`, { method: 'POST', body: JSON.stringify({ reason: 'Tranh chấp lần 2 phải 409' }) })).status, 409);

    await salesPage.goto(`${ORIGIN}/v1/app/#/leads/${promotedLeadId}/show`, { waitUntil: 'networkidle' });
    await salesPage.locator('[data-testid="lead-nurture-enroll-btn"]').waitFor({ state: 'visible', timeout: 10000 });
    await salesPage.locator('[data-testid="lead-nurture-enroll-btn"]').click();
    await salesPage.waitForTimeout(500);
    await salesPage.locator('[data-testid^="nurture-stop-reply-"]').first().click();
    await salesPage.waitForTimeout(500);
    assert.equal((await browserApi(salesPage, `/v1/pilot/leads/${promotedLeadId}/contact-attempts`, { method: 'POST', body: JSON.stringify({ expectedVersion: 1, idempotencyKey: `ca-zalo-${Date.now()}`, occurredAt: 'unknown', channel: 'zalo_personal', claimedResult: 'reached', followUpImplication: 'Gửi đề cương khóa học', reason: 'Đã trao đổi qua Zalo cá nhân', evidenceClass: 'manual_declared' }) })).status, 201);
    report.scenarios.push({ id: 'SCENARIO_2_INTAKE_QUALIFICATION_POOL_EXECUTION', pass: true, promotedLeadId });

    // SCENARIO 3: Deals + Command-Boundary Discount Bypass (403 -> Approve -> 201) + Quote -> Order -> Corroborated Revenue
    const deal1 = await browserApi(salesPage, '/v1/crm/deals', { method: 'POST', body: JSON.stringify({ leadId: promotedLeadId, customerId, productId: prodId, title: 'IELTS Gói Tiêu chuẩn', expectedValueMinor: 8_000_000, currency: 'VND', expectedCloseDate: '2026-12-28', alternativeGroupId: 'alt-ielts', forecastCategory: 'commit' }) });
    const deal2 = await browserApi(salesPage, '/v1/crm/deals', { method: 'POST', body: JSON.stringify({ leadId: promotedLeadId, customerId, productId: prodId, title: 'IELTS Gói Chuyên sâu', expectedValueMinor: 12_000_000, currency: 'VND', expectedCloseDate: '2026-12-29', alternativeGroupId: 'alt-ielts', forecastCategory: 'commit' }) });
    assert.equal(deal1.status, 201); assert.equal(deal2.status, 201);
    const dealId = deal2.body.deal.id;

    // Seam 5 LIVE BYPASS TEST: Sales tries 10% discounted Quote directly over 5% cap WITHOUT approval -> MUST be 403!
    const bypassQuote = await browserApi(salesPage, '/v1/revenue/quotes', {
      method: 'POST', body: JSON.stringify({ customerId, leadId: promotedLeadId, dealId, currency: 'VND', lines: [{ productId: prodId, quantity: 1, discountMinor: 0 }], discountMinor: 1_000_000, notes: 'Bypass attempt' }),
    });
    assert.equal(bypassQuote.status, 403, `Expected 403 DISCOUNT_APPROVAL_REQUIRED, got ${bypassQuote.status}: ${JSON.stringify(bypassQuote.body)}`);
    assert.equal(bypassQuote.body.code, 'DISCOUNT_APPROVAL_REQUIRED');
    report.commercialIntegrityChecks.push({ check: 'SEAM5_COMMAND_BOUNDARY_DISCOUNT_BYPASS_BLOCKED', status: 403, code: bypassQuote.body.code, pass: true });

    const apReq = await browserApi(salesPage, '/v1/governance/approvals', { method: 'POST', body: JSON.stringify({ approvalKind: 'discount_exception', targetEntityType: 'crm_deal', targetEntityId: dealId, impactPreview: { requestedDiscountPct: 10 }, idempotencyKey: `ap-${dealId}` }) });
    const approvalId = apReq.body.approval.id;
    assert.equal((await browserApi(salesPage, `/v1/governance/approvals/${approvalId}/decision`, { method: 'POST', body: JSON.stringify({ decision: 'approve', reason: 'Self-approve must fail' }) })).status, 403);
    await adminPage.goto(`${ORIGIN}/v1/app/#/operations`, { waitUntil: 'networkidle' });
    await adminPage.locator('[data-testid="ops-tab-approvals"]').click();
    await adminPage.locator(`[data-testid="approval-approve-${approvalId}"]`).waitFor({ state: 'visible', timeout: 10000 });
    await adminPage.locator(`[data-testid="approval-approve-${approvalId}"]`).click();
    await adminPage.waitForTimeout(600);

    // Now that manager approved dealId, Quote -> Issue -> Accept -> Order -> Corroborate succeeds!
    const qRes = await browserApi(salesPage, '/v1/revenue/quotes', { method: 'POST', body: JSON.stringify({ customerId, leadId: promotedLeadId, dealId, currency: 'VND', lines: [{ productId: prodId, quantity: 1, discountMinor: 0 }], discountMinor: 1_000_000, notes: 'Báo giá đã duyệt' }) });
    assert.equal(qRes.status, 201);
    const quoteId = qRes.body.quote.id;
    assert.equal((await browserApi(salesPage, `/v1/revenue/quotes/${quoteId}/issue`, { method: 'POST', body: JSON.stringify({}) })).status, 200);
    assert.equal((await browserApi(salesPage, `/v1/revenue/quotes/${quoteId}/accept`, { method: 'POST', body: JSON.stringify({}) })).status, 200);
    const ordRes = await browserApi(salesPage, `/v1/revenue/quotes/${quoteId}/convert-to-order`, { method: 'POST', body: JSON.stringify({ idempotencyKey: `conv-${quoteId}` }) });
    const orderId = ordRes.body.order.id;
    const payRes = await browserApi(salesPage, `/v1/revenue/orders/${orderId}/payments`, { method: 'POST', body: JSON.stringify({ entryKind: 'payment', amountMinor: 9_000_000, currency: 'VND', paymentMethod: 'bank_transfer', occurredAt: '2026-12-20T08:00:00.000Z', evidenceRef: 'rcpt-pilot-01' }) });
    assert.equal((await browserApi(adminPage, `/v1/revenue/payments/${payRes.body.payment.id}/corroborate`, { method: 'POST', body: JSON.stringify({ note: 'Đã đối soát sao kê ngân hàng', evidenceRef: 'bank-stmt-01' }) })).status, 200);
    assert.equal((await browserApi(salesPage, '/v1/governance/approvals', { method: 'POST', body: JSON.stringify({ approvalKind: 'outcome_correction', targetEntityType: 'crm_order', targetEntityId: orderId, impactPreview: { reason: 'Verify crm_order target' }, idempotencyKey: `ap-ord-${orderId}` }) })).status, 201);

    await adminPage.goto(`${ORIGIN}/v1/app/#/intelligence`, { waitUntil: 'networkidle' });
    await adminPage.locator('[data-testid="rev-period-net-VND"]').waitFor({ state: 'visible', timeout: 10000 });
    assert.ok((await adminPage.locator('[data-testid="rev-period-net-VND"]').textContent() || '').includes('9.000.000'));
    report.scenarios.push({ id: 'SCENARIO_3_DEAL_PRICING_APPROVAL_QUOTE_ORDER_REVENUE', pass: true, dealId, quoteId, orderId });

    // SCENARIO 4: Onboarding, Service Case, Event-Driven Retention Suppression & Consent Opt-Out
    await adminPage.goto(`${ORIGIN}/v1/app/#/customers?customerId=${customerId}`, { waitUntil: 'networkidle' });
    await adminPage.locator('[data-testid="c360-tab-service"]').click();
    await adminPage.locator('[data-testid="sc-title-input"]').fill('Hỗ trợ đổi lịch học E2E');
    await adminPage.locator('[data-testid="sc-create-submit"]').click();
    await adminPage.waitForTimeout(500);
    await adminPage.locator('[data-testid^="sc-reply-"]').first().click();
    await adminPage.waitForTimeout(400);
    await adminPage.locator('[data-testid^="sc-resolve-"]').first().click();
    await adminPage.waitForTimeout(400);
    await adminPage.locator('[data-testid^="sc-reopen-"]').first().click();
    await adminPage.waitForTimeout(500);

    await adminPage.locator('[data-testid="c360-tab-onboarding"]').click();
    await adminPage.locator('[data-testid="ob-create-submit"]').click();
    await adminPage.waitForTimeout(500);
    await adminPage.locator('[data-testid^="ob-accept-"]').first().click();
    await adminPage.waitForTimeout(400);
    await adminPage.locator('[data-testid^="ob-step-done-"]').first().click();
    await adminPage.waitForTimeout(400);
    await adminPage.locator('[data-testid="ret-create-submit"]').click();
    await adminPage.waitForTimeout(500);
    assert.ok((await adminPage.locator('[data-testid^="retention-suppressed-"]').count()) >= 1);
    assert.ok((await adminPage.locator('[data-testid="c360-onboarding-retention-panel"] [role="status"]').textContent() || '').includes('TỰ ĐỘNG TẠM CHẶN'));

    await adminPage.locator('[data-testid="c360-tab-consent"]').click();
    await adminPage.locator('[data-testid="consent-reason-input"]').fill('Khách từ chối nhận tin quảng bá');
    await adminPage.locator('[data-testid="consent-submit-btn"]').click();
    await adminPage.waitForTimeout(500);
    assert.equal((await browserApi(adminPage, `/v1/governance/consent/evaluate?customerId=${customerId}&channel=all&purpose=marketing`)).body.allowed, false);
    report.scenarios.push({ id: 'SCENARIO_4_ONBOARDING_SERVICE_CASE_RETENTION_CONSENT', pass: true });

    // SCENARIO 5: Marketing Initiatives, Experiments & Conserved Attribution
    await adminPage.goto(`${ORIGIN}/v1/app/#/ads?tab=optimization`, { waitUntil: 'networkidle' });
    await adminPage.locator('[data-testid="init-code-input"]').fill('PILOT-Q1-2027');
    await adminPage.locator('[data-testid="init-name-input"]').fill('Tuyển sinh IELTS Q1');
    await adminPage.locator('[data-testid="init-create-submit"]').click();
    await adminPage.waitForTimeout(500);
    await adminPage.locator('[data-testid="exp-target-input"]').fill('meta:camp-pilot-01');
    await adminPage.locator('[data-testid="exp-hypothesis-input"]').fill('Điều chỉnh ngân sách thủ công nhóm QC hiệu quả cao');
    await adminPage.locator('[data-testid="exp-create-submit"]').click();
    await adminPage.waitForTimeout(500);
    assert.equal((await browserApi(adminPage, '/v1/commercial/attribution-conservation?model=last_touch')).status, 200);
    report.scenarios.push({ id: 'SCENARIO_5_MARKETING_INITIATIVES_EXPERIMENTS_ATTRIBUTION', pass: true });

    // SCENARIO 6: Exceptions, Workflow DAG, Resource Scope, Offboarding, Multi-Viewport Screenshots, Negative RBAC & Restart
    await adminPage.goto(`${ORIGIN}/v1/app/#/operations`, { waitUntil: 'networkidle' });
    await adminPage.locator('[data-testid="ops-tab-exceptions"]').click();
    await adminPage.locator('[data-testid="exceptions-toggle-create"]').click();
    await adminPage.locator('[data-testid="ex-entity-id-input"]').fill(promotedLeadId);
    await adminPage.locator('[data-testid="ex-summary-input"]').fill('Ngoại lệ bàn giao quá hạn');
    await adminPage.locator('[data-testid="exceptions-submit-create"]').click();
    await adminPage.waitForTimeout(500);
    await adminPage.locator('[data-testid^="exception-resolve-"]').first().click();
    await adminPage.waitForTimeout(500);

    await adminPage.locator('[data-testid="ops-tab-execution"]').click();
    await adminPage.locator('[data-testid="exec-subtab-workflows"]').click();
    await adminPage.locator('[data-testid="wf-publish-btn"]').click();
    await adminPage.waitForTimeout(400);
    await adminPage.locator('[data-testid="wf-target-id-input"]').fill(promotedLeadId);
    await adminPage.locator('[data-testid="wf-start-btn"]').click();
    await adminPage.waitForTimeout(500);
    await adminPage.locator('[data-testid$="-finance_check"]').first().click();
    await adminPage.waitForTimeout(400);
    await adminPage.locator('[data-testid$="-ops_check"]').first().click();
    await adminPage.waitForTimeout(500);
    assert.equal((await browserApi(adminPage, '/v1/execution/workflows/instances')).body.items[0].status, 'completed');

    await adminPage.goto(`${ORIGIN}/v1/app/#/settings`, { waitUntil: 'networkidle' });
    await adminPage.getByRole('tab', { name: /Nhân sự/i }).click();
    await adminPage.locator('[data-testid="scope-user-input"]').fill(memberships.owner.userId);
    await adminPage.locator('[data-testid="scope-resource-input"]').fill('pg-pilot-01');
    await adminPage.locator('[data-testid="scope-assign-submit"]').click();
    await adminPage.waitForTimeout(500);
    await adminPage.locator('[data-testid="offboard-user-input"]').fill(memberships.owner.userId);
    await adminPage.locator('[data-testid="offboard-preview-submit"]').click();
    await adminPage.locator('[data-testid="offboard-preview-result"]').waitFor({ state: 'visible', timeout: 10000 });

    // Multi-viewport Impeccable visual & copy-hygiene checks across 1920, 1440, 1280, and 390 mobile (populated data!)
    const matrix = [
      ['/operations', 'operations', 1920, 1080],
      ['/inbox', 'inbox-desktop', 1440, 900],
      [`/customers?customerId=${customerId}`, 'customer360', 1440, 900],
      ['/pipeline', 'pipeline', 1440, 900],
      [`/leads/${promotedLeadId}/show`, 'lead-detail', 1440, 900],
      ['/ads', 'ads-performance', 1440, 900],
      ['/ads?tab=creatives', 'ads-creatives', 1280, 800],
      ['/ads?tab=optimization', 'ads-optimization', 1280, 800],
      ['/intelligence', 'revenue', 1280, 800],
      ['/ai-center', 'ai-center', 1280, 800],
      ['/settings', 'settings', 1280, 800],
      ['/inbox', 'inbox', 390, 844],
      ['/operations', 'operations-mobile', 390, 844],
    ];
    for (const [route, label, w, h] of matrix) {
      await checkViewportAndCapture(adminPage, route, label, w, h, report);
    }

    // Negative Security Checks (Viewer & Sales UI zero-403 + API 403 + Cross-Tenant Isolation)
    const viewer403s = []; const sales403s = [];
    viewerPage.on('response', (r) => { if (r.status() === 403 && r.url().includes('/v1/')) viewer403s.push(r.url()); });
    salesPage.on('response', (r) => { if (r.status() === 403 && r.url().includes('/v1/')) sales403s.push(r.url()); });
    await viewerPage.goto(`${ORIGIN}/v1/app/#/pipeline`, { waitUntil: 'networkidle' });
    await viewerPage.goto(`${ORIGIN}/v1/app/#/customers?customerId=${customerId}`, { waitUntil: 'networkidle' });
    await salesPage.goto(`${ORIGIN}/v1/app/#/pipeline`, { waitUntil: 'networkidle' });
    await viewerPage.waitForTimeout(300);
    assert.equal(viewer403s.length, 0, `Viewer 403s: ${viewer403s.join(', ')}`);
    assert.equal(sales403s.length, 0, `Sales /pipeline 403s: ${sales403s.join(', ')}`);
    assert.equal((await browserApi(viewerPage, '/v1/execution/candidates')).status, 403);
    assert.equal((await browserApi(viewerPage, '/v1/lifecycle/initiatives')).status, 403);
    assert.equal((await browserApi(foreignPage, `/v1/governance/consent?customerId=${customerId}`)).status, 404);
    assert.equal((await browserApi(foreignPage, `/v1/commercial/service-cases?customerId=${customerId}`)).body.items.length, 0);
    report.negativeSecurityChecks.push(
      { check: 'VIEWER_AND_SALES_UI_ZERO_403', viewer403: 0, sales403: 0, pass: true },
      { check: 'VIEWER_AND_FOREIGN_TENANT_ISOLATION', pass: true },
    );

    // REAL PROCESS RESTART RECOVERY
    await app.close();
    app = await bootApp(AppModule);
    await signIn(adminPage, 'admin');
    const [rCands, rPlans, rInits, rWf] = await Promise.all([
      browserApi(adminPage, '/v1/execution/candidates'),
      browserApi(adminPage, `/v1/lifecycle/onboarding?customerId=${customerId}`),
      browserApi(adminPage, '/v1/lifecycle/initiatives'),
      browserApi(adminPage, '/v1/execution/workflows/instances'),
    ]);
    assert.ok(rCands.body.items.length >= 1 && rPlans.body.items.length >= 1 && rInits.body.items.length >= 1 && rWf.body.items[0].status === 'completed');
    report.restartRecovery = { pass: true, candidates: rCands.body.items.length, onboardingPlans: rPlans.body.items.length, initiatives: rInits.body.items.length, workflowCompleted: true };
    report.scenarios.push({ id: 'SCENARIO_6_GOVERNED_OPS_WORKFLOW_SCOPE_VIEWPORTS_RESTART', pass: true });

    assert.equal(report.pageErrors.length, 0, `Page errors: ${report.pageErrors.join('; ')}`);
    assert.equal(report.http5xx.length, 0, `HTTP 5xx: ${report.http5xx.join('; ')}`);
    report.verdict = 'PASS';
  } catch (err) {
    report.verdict = 'FAIL';
    report.failure = err instanceof Error ? `${err.message}\n${err.stack}` : String(err);
    throw err;
  } finally {
    fs.mkdirSync(path.dirname(REPORT_PATH), { recursive: true });
    fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2));
    if (browser) await browser.close().catch(() => {});
    if (app) await app.close().catch(() => {});
    if (idp) { try { await idp.close(); } catch {} }
    await execPg(ADMIN_URL, `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${DB_NAME}' AND pid <> pg_backend_pid();`).catch(() => {});
    await execPg(ADMIN_URL, `DROP DATABASE IF EXISTS ${DB_NAME};`).catch(() => {});
  }
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
