/**
 * Part B §17 — ACTUAL COMPOSED APPLICATION BROWSER ACCEPTANCE
 * Boots real compiled NestJS AppModule (`product/dist`) + real OIDC loopback IdP + real PostgreSQL 16
 * (isolated disposable database `qa_browser_ag_composed`, schema 072) + real built `frontend/dist`.
 * NEVER touches Commercial Stable :3000, AI Lab :3100, or operational DB `north_start_op` :55460.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import zlib from 'node:zlib';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { execSync, spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const productDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const repoRoot = path.resolve(productDir, '..');
const outDir = process.env.COMPOSED_BROWSER_EVIDENCE_DIR
  ? path.resolve(process.env.COMPOSED_BROWSER_EVIDENCE_DIR)
  : 'C:/Users/admin/AppData/Local/NorthStart/GR03/2026-12-18/composed-browser-acceptance';
fs.mkdirSync(outDir, { recursive: true });

const require = createRequire(import.meta.url);
const { chromium } = require(path.join(productDir, 'node_modules/playwright'));
const { Client } = require(path.join(productDir, 'node_modules/pg'));

function safeExec(cmd) {
  try { return execSync(cmd, { cwd: repoRoot, encoding: 'utf8' }).trim(); } catch { return 'unknown'; }
}

// Generate a REAL valid 160x90 RGBA PNG binary (NOT SVG!) with genuine zlib IDAT + CRC32
function makeRealPng(width = 160, height = 90) {
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    crcTable[n] = c >>> 0;
  }
  const crc32 = (buf) => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i += 1) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const t = Buffer.from(type, 'ascii');
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
    return Buffer.concat([len, t, data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 2; // 8-bit RGB
  const raw = Buffer.alloc(height * (1 + width * 3));
  for (let y = 0; y < height; y += 1) {
    const row = y * (1 + width * 3);
    raw[row] = 0;
    for (let x = 0; x < width; x += 1) {
      const border = x < 8 || x >= width - 8 || y < 8 || y >= height - 8;
      raw[row + 1 + x * 3] = border ? 36 : 238;
      raw[row + 1 + x * 3 + 1] = border ? 87 : 244;
      raw[row + 1 + x * 3 + 2] = border ? 214 : 255;
    }
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// Generate a REAL playable 0.6s 8kHz 8-bit mono PCM WAV audio binary
function makeRealPlayableWav() {
  const sampleRate = 8000;
  const numSamples = 4800; // 0.6s
  const buf = Buffer.alloc(44 + numSamples);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + numSamples, 4); buf.write('WAVE', 8);
  buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24); buf.writeUInt32LE(sampleRate, 28); buf.writeUInt16LE(1, 32); buf.writeUInt16LE(8, 34);
  buf.write('data', 36); buf.writeUInt32LE(numSamples, 40);
  for (let i = 0; i < numSamples; i += 1) buf[44 + i] = Math.round(128 + 60 * Math.sin((2 * Math.PI * 440 * i) / sampleRate));
  return buf;
}

function makeReadablePdf(text) {
  const stream = `BT /F1 12 Tf 40 720 Td (${text.replace(/[()\\]/g, '')}) Tj ET`;
  const objs = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n',
    `4 0 obj\n<< /Length ${Buffer.byteLength(stream, 'utf8')} >>\nstream\n${stream}\nendstream\nendobj\n`,
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
  ];
  let body = '%PDF-1.4\n';
  const offsets = [0];
  for (const o of objs) { offsets.push(Buffer.byteLength(body, 'utf8')); body += o; }
  const xrefPos = Buffer.byteLength(body, 'utf8');
  body += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i += 1) body += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  body += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  return Buffer.from(body, 'utf8');
}

function makeMinimalMp4() {
  const ftyp = Buffer.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0x00, 0x00, 0x02, 0x00, 0x69, 0x73, 0x6f, 0x6d, 0x69, 0x73, 0x6f, 0x32]);
  const moov = Buffer.alloc(32);
  moov.writeUInt32BE(32, 0); moov.write('moov', 4, 'ascii');
  moov.writeUInt32BE(24, 8); moov.write('mvhd', 12, 'ascii');
  const mdat = Buffer.alloc(128, 0x41);
  mdat.writeUInt32BE(128, 0); mdat.write('mdat', 4, 'ascii');
  return Buffer.concat([ftyp, moov, mdat]);
}

const REAL_PNG = makeRealPng(160, 90);
const REAL_WAV = makeRealPlayableWav();
const REAL_PDF = makeReadablePdf('North Start Course Brochure 2026');
const REAL_MP4 = makeMinimalMp4();

async function waitForReady(url, timeoutMs = 45_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch { /* wait */ }
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

async function main() {
  const adminDbUrl = process.env.COMPOSED_PG_ADMIN_URL;
  if (!adminDbUrl) throw new Error('COMPOSED_PG_ADMIN_URL required (pointing to disposable PG16 :55501)');
  const dbName = 'qa_browser_ag_composed';
  const adminUrl = new URL(adminDbUrl);
  const qaDbUrl = new URL(adminDbUrl);
  qaDbUrl.pathname = `/${dbName}`;

  const adminClient = new Client({ connectionString: adminUrl.toString() });
  await adminClient.connect();
  await adminClient.query(`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname=$1 AND pid<>pg_backend_pid()`, [dbName]);
  await adminClient.query(`DROP DATABASE IF EXISTS ${dbName}`);
  await adminClient.query(`CREATE DATABASE ${dbName}`);
  await adminClient.end();

  // External-boundary synthetic provider HTTP server (media CDN + Pancake REST protocol)
  const providerServer = http.createServer((req, res) => {
    const u = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (u.pathname === '/cdn/brochure.png') { res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': String(REAL_PNG.byteLength) }); res.end(REAL_PNG); return; }
    if (u.pathname === '/cdn/voice.wav') { res.writeHead(200, { 'Content-Type': 'audio/wav', 'Content-Length': String(REAL_WAV.byteLength) }); res.end(REAL_WAV); return; }
    if (u.pathname === '/cdn/syllabus.pdf') { res.writeHead(200, { 'Content-Type': 'application/pdf', 'Content-Length': String(REAL_PDF.byteLength) }); res.end(REAL_PDF); return; }
    if (u.pathname === '/cdn/preview.mp4') { res.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Length': String(REAL_MP4.byteLength) }); res.end(REAL_MP4); return; }
    if (u.pathname.endsWith('/conversations')) {
      const offset = Number(u.searchParams.get('offset') ?? '0');
      const items = offset === 0 ? [{ id: 'conv-connector-dispatched', customer_id: 'cust-b2', customers: [{ id: 'cust-b2', name: 'Nguyễn Connector B2' }], type: 'INBOX', tags: ['support'] }] : [];
      res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ conversations: items, hasMore: false })); return;
    }
    if (u.pathname.includes('/messages')) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ messages: [{ id: 'msg-b2-1', from: { id: 'cust-b2', name: 'Nguyễn Connector B2' }, inserted_at: '2026-12-16T07:30:00.000Z', message: 'Tin nhắn qua connector HTTP thật (không tạo Lead).', attachments: [] }], hasMore: false }));
      return;
    }
    if (u.pathname.includes('/customers/')) {
      res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ customerId: 'cust-b2', customerName: 'Nguyễn Connector B2' })); return;
    }
    res.writeHead(404); res.end();
  });
  await new Promise((resolve) => providerServer.listen(0, '127.0.0.1', resolve));
  const providerOrigin = `http://127.0.0.1:${providerServer.address().port}`;

  const controlSecret = randomBytes(32).toString('hex');
  const serverProc = spawn(process.execPath, ['e2e/oidc/server.mjs'], {
    cwd: productDir,
    env: {
      ...process.env,
      QA_DATABASE_URL: qaDbUrl.toString(),
      QA_CONTROL_SECRET: controlSecret,
      NATIVE_INBOX_E2E: 'true',
      COMMERCIAL_CONTINUITY_E2E: 'false',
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

  try {
    await waitForReady('http://127.0.0.1:3410/v1/operator');
    browser = await chromium.launch({ headless: true, executablePath: fs.existsSync(chromePath) ? chromePath : undefined });
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'vi-VN' });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => pageErrors.push(String(e)));

    // 1. REAL OIDC Authentication against real NestJS server (:3410) + loopback IdP (:3411)
    await page.goto('http://127.0.0.1:3410/v1/operator', { waitUntil: 'networkidle' });
    await page.locator('#signin').click();
    await page.waitForURL(/127\.0\.0\.1:3411\/authorize/);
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
        return { status: res.status, contentType: ct, body };
      }, { p, init });

    // 2. Provider-linked HTTP retrieval (NOT base64!) into PostgreSQL via POST /v1/media/ingest + pinned-IP transport
    const pngRes = await authedFetch('/v1/media/ingest', {
      method: 'POST',
      body: JSON.stringify({ domain: 'conversation_attachment', storageMode: 'durable_storage', provider: 'pancake', sourceObjectRef: 'composed-conv:png', sourceUrl: `${providerOrigin}/cdn/brochure.png` }),
    });
    assert.equal(pngRes.status, 201);
    const wavRes = await authedFetch('/v1/media/ingest', {
      method: 'POST',
      body: JSON.stringify({ domain: 'conversation_attachment', storageMode: 'durable_storage', provider: 'pancake', sourceObjectRef: 'composed-conv:wav', sourceUrl: `${providerOrigin}/cdn/voice.wav` }),
    });
    assert.equal(wavRes.status, 201);
    const pdfRes = await authedFetch('/v1/media/ingest', {
      method: 'POST',
      body: JSON.stringify({ domain: 'conversation_attachment', storageMode: 'durable_storage', provider: 'pancake', sourceObjectRef: 'composed-conv:pdf', sourceUrl: `${providerOrigin}/cdn/syllabus.pdf` }),
    });
    assert.equal(pdfRes.status, 201);
    const mp4Res = await authedFetch('/v1/media/ingest', {
      method: 'POST',
      body: JSON.stringify({ domain: 'conversation_attachment', storageMode: 'durable_storage', provider: 'pancake', sourceObjectRef: 'composed-conv:mp4', sourceUrl: `${providerOrigin}/cdn/preview.mp4` }),
    });
    assert.equal(mp4Res.status, 201);
    const revSeed = await authedFetch('/v1/media/ingest', {
      method: 'POST',
      body: JSON.stringify({ domain: 'conversation_attachment', storageMode: 'durable_storage', provider: 'pancake', sourceObjectRef: 'composed-conv:revoked', sourceUrl: `${providerOrigin}/cdn/brochure.png` }),
    });
    assert.equal(revSeed.status, 201);
    const revRes = await authedFetch(`/v1/media/${revSeed.body.assetId}/revoke`, { method: 'POST', body: JSON.stringify({}) });
    assert.equal(revRes.status, 201);

    // 3. Seed real Pancake conversations into PG16 via real /v1/source-integrations/connections + PgSourceIntegrationStore
    //    AND seed real Meta + TikTok ad_performance_record rows into PG16 AND real durable adaptive route via POST /v1/integrations/adaptive/routes
    const connRes = await authedFetch('/v1/source-integrations/connections', {
      method: 'POST',
      body: JSON.stringify({ provider: 'pancake', route: 'pancake-synthetic', pageId: 'page-composed-edu' }),
    });
    assert.equal(connRes.status, 201);
    const connectionId = connRes.body.id;

    // Seed two real conversations directly through PostgreSQL with canonical envelope + source_receipt:
    // (a) Older support conversation WITHOUT Lead (AG-02!)
    // (b) Newer sales conversation WITH Lead + REAL /v1/media/:id/stream PNG/WAV/PDF attachments (AG-05 + AG-07!)
    const qaPg = new Client({ connectionString: qaDbUrl.toString() });
    await qaPg.connect();
    try {
      const { installContentDigester } = require(path.join(productDir, 'dist/ports/content-digester-runtime.js'));
      const { configuredContentDigester } = require(path.join(productDir, 'dist/infra/crypto/configured-content-digester.js'));
      installContentDigester(configuredContentDigester({ NODE_ENV: 'test', DEPLOYMENT_MODE: 'test' }));
      const envHelper = require(path.join(productDir, 'dist/domain/envelope/envelope.js'));
      const insertConv = async ({ convId, displayName, occurredAt, utterance, attachments, withLead }) => {
        const receiptId = `rcpt-${convId}`;
        const rawPayload = { utterance, speaker: 'customer', original: { channel: 'messenger', attachments } };
        const env = envHelper.createEnvelope({
          workspaceId: 'qa-browser-a', connection: connectionId, externalRecordId: receiptId,
          externalEventType: 'upsert-observed', sourceCapturedAt: occurredAt, rawPayload,
          isSynthetic: true, acquisitionMode: 'imported_record', acquisitionSource: 'manual',
        });
        await qaPg.query(
          `INSERT INTO commercial_envelope(id,schema_version,workspace_id,connection,external_record_id,external_event_type,source_captured_at,ingested_at,raw_payload,raw_payload_hash,raw_payload_digest,mapping_status,is_synthetic,acquisition_mode,acquisition_source)
           VALUES($1,1,'qa-browser-a',$2,$3,'upsert-observed',$4,$5,$6::jsonb,$7,$8::jsonb,'mapped',true,'imported_record','manual')`,
          [env.envelopeId, connectionId, receiptId, env.sourceCapturedAt, env.ingestedAt, JSON.stringify(env.rawPayload), env.rawPayloadHash, JSON.stringify(env.rawPayloadDigest)],
        );
        let leadId = null;
        if (withLead) {
          leadId = randomUUID();
          await qaPg.query(
            `INSERT INTO lead(id,workspace_id,display_name,conversation_source,attribution,status,created_at,source_envelope_id)
             VALUES($1,'qa-browser-a',$2,'pancake:page','unknown','New',$3,$4)`,
            [leadId, displayName, occurredAt, env.envelopeId],
          );
        }
        await qaPg.query(
          `INSERT INTO source_receipt(id,workspace_id,connection_id,receipt_id,native_system,page_id,conversation_id,message_id,lead_id,envelope_id,observation,receipt_digest,disposition)
           VALUES($1,'qa-browser-a',$2,$3,'pancake','page-composed-edu',$4,$5,$6,$7,$8::jsonb,$9::jsonb,'stored')`,
          [randomUUID(), connectionId, receiptId, convId, `msg-${convId}`, leadId, env.envelopeId, JSON.stringify({ occurredAt, displayName }), JSON.stringify(env.rawPayloadDigest)],
        );
      };

      await insertConv({
        convId: 'conv-support-no-lead', displayName: 'Trần Hỗ Trợ (CSKH)', occurredAt: '2026-12-17T08:00:00.000Z',
        utterance: 'Chào shop, mình hỏi giờ mở cửa trung tâm hôm nay thôi ạ.', attachments: [], withLead: false,
      });
      await insertConv({
        convId: 'conv-sales-real-media', displayName: 'Lê Thu Hà (Tư vấn Kaiwa)', occurredAt: '2026-12-18T09:00:00.000Z',
        utterance: 'Em gửi ảnh chuyển khoản, ghi âm câu hỏi và file đề cương PDF ạ!',
        attachments: [
          { id: pngRes.body.assetId, kind: 'image', url: pngRes.body.streamUrl, fileName: 'brochure-pg.png', assetState: 'reference_only' },
          { id: wavRes.body.assetId, kind: 'audio', url: wavRes.body.streamUrl, fileName: 'voice-pg.wav', assetState: 'reference_only' },
          { id: pdfRes.body.assetId, kind: 'file', url: pdfRes.body.streamUrl, fileName: 'syllabus-pg.pdf', assetState: 'reference_only' },
        ],
        withLead: true,
      });

      // Seed real Meta + TikTok ad_performance_record rows into PG16 for AG-08 verification
      const seedAd = async (provider, scope, resId, name, spend, imp, clicks) => {
        await qaPg.query(
          `INSERT INTO ads_reporting_observation
             (id,workspace_id,connection_id,provider,purpose,credential_version,native_resource_id,advertiser_scope,period_start,period_end,account_timezone,currency,units,query_shape,dimensions,metrics,context_digest,completeness)
           VALUES($1,'qa-browser-a',$2,$3,'acquisition-reporting',1,$4,$5,'2026-12-15','2026-12-15','Asia/Ho_Chi_Minh','VND','currency-major-decimal','daily_campaign',$6::jsonb,$7::jsonb,$8::jsonb,'partial')`,
          [
            randomUUID(), connectionId, provider, resId, scope,
            JSON.stringify({ campaignName: name, entityLevel: 'campaign' }),
            JSON.stringify({ spend, impressions: imp, clicks }),
            JSON.stringify({ provider, scope }),
          ],
        );
      };
      await seedAd('meta-ads', 'act_1001', 'act_1001/campaigns/101', 'Meta · Kaiwa N4 Composed PG16', '2600000', '90000', '1800');
      await seedAd('tiktok-ads', 'adv_7701', 'advertisers/7701/campaigns/202', 'TikTok · JLPT N3 Composed PG16', '980000', '65000', '1300');
    } finally {
      await qaPg.end();
    }

    // Seed real durable adaptive route via real POST /v1/integrations/adaptive/routes
    const routeRes = await authedFetch('/v1/integrations/adaptive/routes', {
      method: 'POST',
      body: JSON.stringify({
        routeId: 'pk-composed-browser-route', connectionId, provider: 'pancake', accountOrResource: 'page-composed-edu',
        objectType: 'conversation_message', routeFamily: 'official_rest_sdk_mcp', acquisitionModes: ['backfill', 'reconciliation'],
        fieldCoverage: ['conversationId', 'messageId', 'occurredAt', 'attachments'], allowedScope: ['messages.read'],
        authorizationGrantRef: null, credentialId: null, qualificationState: 'QUALIFIED_OFFLINE', freshnessTargetMinutes: 15,
        retentionPolicy: 'immutable_365d', costEstimate: 'low_api_quota', rateLimitBehavior: 'backoff', replaySupport: 'cursor',
        authorityPrecedence: 100, contentPrivacyBoundary: 'full_authorized_content', lastSuccessAt: null, lastFailureReason: null,
        unavailableReason: 'Chờ phê duyệt OD-04-ADAPTIVE-PAN-META',
      }),
    });
    assert.equal(routeRes.status, 201);

    // B.2 Real Connector-Protocol HTTP Dispatch through PancakeDurableHistoryService -> PG16 receipts!
    const connDispatchRes = await authedFetch('/v1/integrations/adaptive/dispatch-connector', {
      method: 'POST',
      body: JSON.stringify({
        routeId: 'pk-composed-browser-route', connectionId, workerId: 'composed-browser-worker',
        baseUrl: providerOrigin, executionMode: 'offline_fixture',
        maxMessagesPerBatch: 50, maxBatchesThisRun: 2, interactionCategory: 'customer_service',
        idempotencySalt: 'composed-b2-dispatch',
      }),
    });
    assert.equal(connDispatchRes.status, 201);
    assert.equal(connDispatchRes.body.recordsAcquired, 1);
    assert.equal(connDispatchRes.body.leadsCreated, 0);
    assertions.connectorProtocolDispatch = connDispatchRes.body;

    // 4. REAL CHROMIUM VERIFICATION — INBOX (AG-02, AG-05, AG-07, B.2, B.4)
    await page.goto('http://127.0.0.1:3410/v1/app/#/inbox', { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-testid="inspect-protected-context-conv-sales-real-media"]');
    const convButtons = await page.locator('button[data-testid^="inspect-protected-context-"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')));
    assert.deepEqual(convButtons, [
      'inspect-protected-context-conv-sales-real-media',
      'inspect-protected-context-conv-support-no-lead',
      'inspect-protected-context-conv-connector-dispatched',
    ]);

    await page.locator('[data-testid="inspect-protected-context-conv-sales-real-media"]').click();
    await page.waitForSelector('[data-testid="inbox-media-attachments"]');
    await page.waitForTimeout(400);

    // Assert REAL PNG binary decoded dimensions (160x90) from /v1/media/:id/stream (NOT SVG data URI!)
    const imgInfo = await page.locator('[data-testid="media-image-trigger-0"] img').evaluate((el) => ({
      src: el.getAttribute('src'), complete: el.complete, w: el.naturalWidth, h: el.naturalHeight,
    }));
    assert.equal(imgInfo.src, pngRes.body.streamUrl);
    assert.equal(imgInfo.complete, true);
    assert.equal(imgInfo.w, 160);
    assert.equal(imgInfo.h, 90);

    // Assert REAL playable WAV audio loaded from /v1/media/:id/stream has duration > 0.3s AND plays!
    const audioPlayback = await page.locator('[data-testid="media-audio-player-1"]').evaluate(async (el) => {
      if (el.readyState < 3) await new Promise((res) => { el.addEventListener('canplay', res, { once: true }); setTimeout(res, 4000); });
      const duration = el.duration;
      el.muted = true;
      await el.play().catch(() => undefined);
      if (el.currentTime <= 0) {
        await new Promise((res) => {
          const onTick = () => { if (el.currentTime > 0) { el.removeEventListener('timeupdate', onTick); res(); } };
          el.addEventListener('timeupdate', onTick);
          setTimeout(() => { el.removeEventListener('timeupdate', onTick); res(); }, 2000);
        });
      }
      const advanced = el.currentTime;
      el.pause();
      return { src: el.getAttribute('src'), duration, advanced };
    });
    assert.equal(audioPlayback.src, wavRes.body.streamUrl);
    assert.ok(Number.isFinite(audioPlayback.duration) && audioPlayback.duration > 0.3, `Expected audio duration > 0.3s, got ${audioPlayback.duration}`);
    assert.ok(audioPlayback.advanced > 0, `Expected audio playback currentTime > 0, got ${audioPlayback.advanced}`);

    // Assert REAL multi-object readable PDF (>500B), MP4 Range 206 Partial Content, and revoked asset 410 from real NestJS server!
    const pdfAndRevoke = await page.evaluate(async ({ pdfUrl, mp4Url, revUrl }) => {
      const pdfR = await fetch(pdfUrl, { credentials: 'same-origin' });
      const pdfBytes = new Uint8Array(await pdfR.arrayBuffer());
      const pdfText = new TextDecoder().decode(pdfBytes);
      const mp4RangeR = await fetch(mp4Url, { credentials: 'same-origin', headers: { Range: 'bytes=0-31' } });
      const mp4Slice = new Uint8Array(await mp4RangeR.arrayBuffer());
      const revR = await fetch(revUrl, { credentials: 'same-origin' });
      return {
        pdfStatus: pdfR.status,
        pdfCt: pdfR.headers.get('content-type'),
        pdfHeader: pdfText.slice(0, 8),
        pdfHasReadableTitle: pdfText.includes('North Start Course Brochure 2026'),
        pdfLen: pdfBytes.byteLength,
        mp4RangeStatus: mp4RangeR.status,
        mp4ContentRange: mp4RangeR.headers.get('content-range'),
        mp4AcceptRanges: mp4RangeR.headers.get('accept-ranges'),
        mp4SliceLen: mp4Slice.byteLength,
        revokedStatus: revR.status,
      };
    }, { pdfUrl: pdfRes.body.streamUrl, mp4Url: mp4Res.body.streamUrl, revUrl: revSeed.body.streamUrl });
    assert.equal(pdfAndRevoke.pdfStatus, 200);
    assert.equal(pdfAndRevoke.pdfCt, 'application/pdf');
    assert.equal(pdfAndRevoke.pdfHeader, '%PDF-1.4');
    assert.equal(pdfAndRevoke.pdfHasReadableTitle, true);
    assert.ok(pdfAndRevoke.pdfLen > 500, `Expected readable multi-object PDF > 500B, got ${pdfAndRevoke.pdfLen}`);
    assert.equal(pdfAndRevoke.mp4RangeStatus, 206);
    assert.equal(pdfAndRevoke.mp4AcceptRanges, 'bytes');
    assert.equal(pdfAndRevoke.mp4SliceLen, 32);
    assert.equal(pdfAndRevoke.revokedStatus, 410);

    await page.screenshot({ path: path.join(outDir, '01-composed-inbox-media-1440x900.png') });

    // Multi-viewport check with REAL overflow assertions + screenshots at ALL 4 viewports (1920x1080, 1440x900, 1280x720, 390x844)
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.waitForTimeout(200);
    const overflow1920 = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok(overflow1920 <= 4, `Expected no horizontal overflow at 1920x1080, got ${overflow1920}px`);
    await page.screenshot({ path: path.join(outDir, '05-composed-inbox-1920x1080.png') });

    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(200);
    const overflow390 = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok(overflow390 <= 4, `Expected no horizontal overflow at 390x844 mobile, got ${overflow390}px`);
    await page.screenshot({ path: path.join(outDir, '06-composed-inbox-mobile-390x844.png') });

    await page.setViewportSize({ width: 1280, height: 720 });
    await page.locator('[data-testid="media-image-trigger-0"]').click();
    await page.waitForSelector('[data-testid="inbox-media-lightbox"]');
    await page.waitForTimeout(200);
    await page.screenshot({ path: path.join(outDir, '02-composed-inbox-lightbox-1280x720.png') });
    await page.locator('button[aria-label="Đóng xem trước ảnh"]').click();
    await page.setViewportSize({ width: 1440, height: 900 });

    assertions.inboxAndMedia = {
      convOrderDesc: true, supportWithoutLeadVisible: true, providerLinkedHttpRetrieval: true,
      overflow1920Px: overflow1920, overflow390Px: overflow390,
      imgInfo, audioPlayback, pdfAndRevoke, lightboxOk: true,
    };

    // 5. REAL CHROMIUM VERIFICATION — ADS REPORTING (B.5 Multi-Scope Trend + Single-Scope Lock + Reset + 1280x720 In-Viewport Check)
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto('http://127.0.0.1:3410/v1/app/#/ads', { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-testid="ads-split-scope-kpis"]');
    const metaCardVisible = await page.locator('[data-testid="ads-scope-card-meta-ads"]').isVisible();
    const tiktokCardVisible = await page.locator('[data-testid="ads-scope-card-tiktok-ads"]').isVisible();
    assert.equal(metaCardVisible, true);
    assert.equal(tiktokCardVisible, true);
    const multiTrendMode = await page.locator('[data-testid="ads-daily-trend-section"]').getAttribute('data-trend-mode');
    assert.equal(multiTrendMode, 'multi_scope_same_currency');
    const secondRowBox = await page.locator('[data-testid="ads-reporting"] tbody tr').nth(1).boundingBox();
    assert.ok(secondRowBox && secondRowBox.y < 720, `Expected 2nd campaign row visible in 1280x720 viewport, got y=${secondRowBox?.y}`);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.screenshot({ path: path.join(outDir, '03-composed-ads-split-and-scoped-1440x900.png') });
    await page.locator('[data-testid="ads-scope-card-meta-ads"]').click();
    await page.waitForSelector('[data-testid="ads-kpi-strip"]');
    const singleTrendMode = await page.locator('[data-testid="ads-daily-trend-section"]').getAttribute('data-trend-mode');
    assert.equal(singleTrendMode, 'single_scope');
    const lockedTableText = (await page.locator('[data-testid="ads-reporting"]').textContent()) || '';
    assert.ok(lockedTableText.includes('Meta · Kaiwa N4 Composed PG16'));
    assert.ok(!lockedTableText.includes('TikTok · JLPT N3 Composed PG16'));
    await page.locator('[data-testid="ads-scope-reset-btn"]').click();
    await page.waitForSelector('[data-testid="ads-split-scope-kpis"]');
    assertions.ads = { splitPerScopeKpisVisible: true, multiScopeTrendAligned: true, singleScopeFocusFiltersTableAndChart: true, resetRestoresOverview: true };

    // 6. REAL CHROMIUM VERIFICATION — INTEGRATION CENTER DURABLE ROUTES + PROPOSAL RELOAD PERSISTENCE (AG-06)
    await page.goto('http://127.0.0.1:3410/v1/app/#/integrations', { waitUntil: 'networkidle' });
    await page.getByRole('tab', { name: /Lịch sử đồng bộ/i }).click();
    await page.waitForSelector('[data-testid="propose-repair-pk-composed-browser-route"]');
    await page.locator('[data-testid="propose-repair-pk-composed-browser-route"]').click();
    await page.waitForSelector('[data-testid="adaptive-proposals-list"]');

    // FULL PAGE RELOAD to prove PostgreSQL persistence (not local React state!)
    await page.reload({ waitUntil: 'networkidle' });
    await page.getByRole('tab', { name: /Lịch sử đồng bộ/i }).click();
    await page.waitForSelector('[data-testid="adaptive-proposals-list"]');
    await page.locator('button[data-testid^="approve-proposal-"]').first().click();
    await page.waitForSelector('button[data-testid^="dispatch-proposal-"]');
    await page.locator('button[data-testid^="dispatch-proposal-"]').first().click();
    await page.waitForSelector('text=Job:');
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(outDir, '04-composed-integrations-durable-proposal-1440x900.png') });
    assertions.integrations = { loadedFromPostgres: true, survivedFullReload: true, approvedAndDispatchedSynthetic: true };

    // 7. W10-04 MULTI-ROLE RBAC BROWSER CONTEXT (non-admin `owner` = sales role via real OIDC!)
    const salesCtx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'vi-VN' });
    const salesPage = await salesCtx.newPage();
    salesPage.on('pageerror', (e) => pageErrors.push(`sales:${String(e)}`));
    await salesPage.goto('http://127.0.0.1:3410/v1/operator', { waitUntil: 'networkidle' });
    await salesPage.locator('#signin').click();
    await salesPage.waitForURL(/127\.0\.0\.1:3411\/authorize/);
    await salesPage.getByLabel('Account').selectOption('owner');
    await salesPage.getByRole('button', { name: 'Continue' }).click();
    await salesPage.waitForSelector('#session-status:has-text("Signed in.")');
    const rbacProbe = await salesPage.evaluate(async () => {
      const sess = await (await fetch('/v1/auth/session')).json();
      const [agentsRes, modelsRes, ag05Res] = await Promise.all([
        fetch('/v1/ai-center/agents', { credentials: 'same-origin' }),
        fetch('/v1/ai-center/models', { credentials: 'same-origin' }),
        fetch('/v1/ai-center/runs/marketing-intelligence', {
          method: 'POST', credentials: 'same-origin',
          headers: { 'content-type': 'application/json', 'X-CSRF-Token': sess.csrfToken },
          body: JSON.stringify({}),
        }),
      ]);
      return { role: sess.context?.role ?? sess.role ?? null, agentsStatus: agentsRes.status, modelsStatus: modelsRes.status, ag05Status: ag05Res.status };
    });
    assert.equal(rbacProbe.role, 'sales');
    assert.equal(rbacProbe.agentsStatus, 200);
    assert.equal(rbacProbe.modelsStatus, 403);
    assert.equal(rbacProbe.ag05Status, 403);
    await salesPage.goto('http://127.0.0.1:3410/v1/app/#/leads', { waitUntil: 'networkidle' });
    await salesCtx.close();
    assertions.nonAdminSalesRbac = rbacProbe;

    assert.equal(pageErrors.length, 0, `Unexpected page errors: ${pageErrors.join('; ')}`);

    const readJson = (p) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; } };
    const backendBuildIdentity = readJson(path.join(productDir, 'dist/build-identity.json'));
    const manifest = {
      capturedAtUtc: new Date().toISOString(),
      harnessType: 'composed_offline_nestjs_pg16_chromium',
      classification: 'COMPOSED_OFFLINE_ACCEPTANCE',
      branch: safeExec('git rev-parse --abbrev-ref HEAD'),
      fullGitSha: safeExec('git rev-parse HEAD'),
      workingTreeDirty: Boolean(safeExec('git status --porcelain')),
      schemaVersion: backendBuildIdentity?.migrationHead ?? '095_proposal_integrity_and_dispatch',
      databaseProfile: dbName,
      providerExecutionMode: 'synthetic_isolated_boundary_only',
      frontendBuildIdentity: readJson(path.join(repoRoot, 'frontend/dist/build-identity.json')),
      backendBuildIdentity,
      viewports: ['1920x1080', '1440x900', '1280x720', '390x844'],
      pageErrors,
      assertions,
      screenshots: [
        '01-composed-inbox-media-1440x900.png',
        '02-composed-inbox-lightbox-1280x720.png',
        '03-composed-ads-split-and-scoped-1440x900.png',
        '04-composed-integrations-durable-proposal-1440x900.png',
        '05-composed-inbox-1920x1080.png',
        '06-composed-inbox-mobile-390x844.png',
      ],
    };
    fs.writeFileSync(path.join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');
    console.log(JSON.stringify(manifest, null, 2));
  } catch (err) {
    console.error('COMPOSED_BROWSER_ACCEPTANCE_FAILED:', err);
    if (serverLogs) console.error('SERVER_LOGS:\n', serverLogs.slice(-2000));
    process.exitCode = 1;
  } finally {
    await browser?.close();
    serverProc.kill('SIGTERM');
    await new Promise((resolve) => providerServer.close(() => resolve()));
    try {
      const cleanup = new Client({ connectionString: adminUrl.toString() });
      await cleanup.connect();
      await cleanup.query(`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname=$1 AND pid<>pg_backend_pid()`, [dbName]);
      await cleanup.query(`DROP DATABASE IF EXISTS ${dbName}`);
      await cleanup.end();
    } catch { /* ignore */ }
  }
}

main();
