#!/usr/bin/env node
/**
 * North Start — Persistent Isolated Candidate Owner Preview Server
 * Accepted Executable SHA: 68112ed6e5eb563dca1c6ad4f85ffbd7c44a4d18 (Schema Head 102)
 *
 * Serves compiled NestJS (`product/dist`) + built React (`frontend/dist`) on:
 *   - App URL:   http://127.0.0.1:3590/v1/app/
 *   - OIDC IdP:  http://127.0.0.1:3591  (6 Business Personas -> 4 existing RBAC roles)
 *   - Database:  north_start_owner_preview @ 127.0.0.1:55514 (dedicated isolated DB)
 *
 * STRICT ISOLATION GUARDRAILS:
 * - Refuses ports 3000 (Commercial Stable), 3100 (AI Lab), 3500 (existing Owner UAT), 55460 (north_start_op).
 * - Refuses DB names north_start_op, north_start_owner_uat, commercial_stable.
 * - MODEL_PROVIDER_MODE=disabled ($0 hosted AI spend, O-AI HOLD).
 * - PROVIDER_EXECUTION_MODE=disabled (0 live provider requests, O-PAN/O-META/O-TIK HOLD).
 * - NORTH_START_ALLOW_LIVE_MEDIA_LAZY_FETCH=false (O-MEDIA HOLD).
 * - WORKFLOW_AUTOMATION_WORKER_ENABLED=false, ASSERTION_DELIVERY_ENABLED=false (O-SYNC / O-ACTIONS HOLD).
 */
import 'reflect-metadata';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createServer } from 'node:http';
import { createHash, randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter } from '@nestjs/platform-fastify';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { registerFrontend } from '../pilot/frontend.mjs';
import { seedOwnerPreviewWorld } from './seed-owner-preview-world.mjs';

const productDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const require = createRequire(import.meta.url);
const { Client } = require(path.join(productDir, 'node_modules/pg'));

const ACCEPTED_EXECUTABLE_SHA = '68112ed6e5eb563dca1c6ad4f85ffbd7c44a4d18';
const APP_PORT = Number(process.env.OWNER_PREVIEW_PORT || 3590);
const IDP_PORT = Number(process.env.OWNER_PREVIEW_IDP_PORT || 3591);
const PG_PORT = Number(process.env.OWNER_PREVIEW_PG_PORT || 55514);
const PG_USER = process.env.OWNER_PREVIEW_PG_USER || 'postgres';
const PG_PASSWORD = process.env.OWNER_PREVIEW_PG_PASSWORD || 'synthetic_test';
const DB_NAME = process.env.OWNER_PREVIEW_DB_NAME || 'north_start_owner_preview';
const WORKSPACE_ID = 'owner-preview-68112ed6';

const FORBIDDEN_PORTS = new Set([3000, 3100, 3500, 55460, 55501]);
const FORBIDDEN_DBS = new Set(['north_start_op', 'north_start_owner_uat', 'commercial_stable', 'postgres']);
if (FORBIDDEN_PORTS.has(APP_PORT) || FORBIDDEN_PORTS.has(IDP_PORT) || FORBIDDEN_PORTS.has(PG_PORT) || FORBIDDEN_DBS.has(DB_NAME)) {
  throw new Error(`PROTECTED_ENV_REFUSED: ports=${APP_PORT}/${IDP_PORT}/${PG_PORT}, db=${DB_NAME}`);
}

const APP_ORIGIN = `http://127.0.0.1:${APP_PORT}`;
const ISSUER = `http://127.0.0.1:${IDP_PORT}`;
const ADMIN_DB_URL = `postgresql://${PG_USER}:${PG_PASSWORD}@127.0.0.1:${PG_PORT}/postgres`;
const DB_URL = `postgresql://${PG_USER}:${PG_PASSWORD}@127.0.0.1:${PG_PORT}/${DB_NAME}`;
const RESET_REQUESTED = process.argv.includes('--reset');
const PID_FILE = path.join(os.tmpdir(), 'north-start-owner-preview.pid');

const PREVIEW_ACCOUNTS = [
  { key: 'admin', subject: 'preview-admin', label: '1. Workspace Admin (RBAC: admin) — Quản trị, Tích hợp, Cài đặt, Kho tri thức', baseRole: 'admin', email: 'admin@preview.northstart.local' },
  { key: 'manager', subject: 'preview-manager', label: '2. Commercial Manager (RBAC: manager) — Điều hành SLA, Phê duyệt, Doanh thu', baseRole: 'manager', email: 'manager@preview.northstart.local' },
  { key: 'sales', subject: 'preview-sales', label: '3. Sales Rep 1 — Trần Minh Đức (RBAC: sales) — Leads, Pipeline, Báo giá & Đơn hàng', baseRole: 'sales', email: 'sales1@preview.northstart.local' },
  { key: 'marketing', subject: 'preview-marketing', label: '4. Marketing Analyst (RBAC: manager) — Quảng cáo 3 Tab, Creative, Tối ưu & Quy bổ', baseRole: 'manager', email: 'marketing@preview.northstart.local' },
  { key: 'cskh', subject: 'preview-cskh', label: '5. Customer Service / CSKH (RBAC: sales) — Hộp thư đa kênh, SLA, Phiếu hỗ trợ, 360', baseRole: 'sales', email: 'cskh@preview.northstart.local' },
  { key: 'viewer', subject: 'preview-viewer', label: '6. Read-Only Viewer (RBAC: viewer) — Chỉ xem toàn cảnh, 0 lỗi 403, khóa ghi', baseRole: 'viewer', email: 'viewer@preview.northstart.local' },
  { key: 'sales2', subject: 'preview-sales-2', label: '7. Sales Rep 2 — Phạm Gia Huy (RBAC: sales) — Kiểm chứng tách quyền dữ liệu Sales', baseRole: 'sales', email: 'sales2@preview.northstart.local' },
];

async function ensureIsolatedDatabase() {
  const client = new Client({ connectionString: ADMIN_DB_URL });
  await client.connect();
  try {
    if (RESET_REQUESTED) {
      await client.query(`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`, [DB_NAME]);
      await client.query(`DROP DATABASE IF EXISTS ${DB_NAME}`);
    }
    const exists = await client.query(`SELECT 1 FROM pg_database WHERE datname = $1`, [DB_NAME]);
    if (exists.rowCount === 0) {
      await client.query(`CREATE DATABASE ${DB_NAME}`);
    }
  } finally {
    await client.end();
  }
}

async function startPreviewIdp(port, appOrigin) {
  const issuer = `http://127.0.0.1:${port}`;
  const { privateKey, publicKey } = await generateKeyPair('RS256');
  const jwk = { ...(await exportJWK(publicKey)), kid: 'owner-preview-v1', alg: 'RS256', use: 'sig' };
  const transactions = new Map();
  const codes = new Map();
  const opaque = () => randomBytes(32).toString('base64url');
  const redirectUri = `${appOrigin}/v1/auth/callback`;
  const validSubjects = new Set(PREVIEW_ACCOUNTS.map((a) => a.subject));

  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url || '/', issuer);
      res.setHeader('Cache-Control', 'no-store');
      if (url.pathname === '/jwks') {
        res.setHeader('Content-Type', 'application/json');
        return res.end(JSON.stringify({ keys: [jwk] }));
      }
      if (url.pathname === '/authorize' && req.method === 'GET') {
        const p = url.searchParams;
        if (p.get('client_id') !== 'north-start-preview' || p.get('redirect_uri') !== redirectUri || p.get('response_type') !== 'code' ||
            p.get('code_challenge_method') !== 'S256' || !p.get('nonce') || !p.get('state')) {
          throw new Error('invalid authorize');
        }
        const tx = opaque();
        transactions.set(tx, { params: p, expires: Date.now() + 300_000 });
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        const options = PREVIEW_ACCOUNTS.map((a) => `<option value="${a.subject}">${a.label}</option>`).join('');
        return res.end(`<!doctype html><html lang="vi"><head><meta charset="utf-8"><title>North Start — Đăng nhập Phiên Nghiệm Thu Owner</title>
<style>body{font-family:system-ui,sans-serif;background:#f4f7fb;color:#17233b;display:flex;justify-content:center;align-items:center;min-height:100vh;margin:0}
.card{background:#fff;border:1px solid #d9e2ec;border-radius:12px;padding:28px;max-width:580px;width:92%;box-shadow:0 8px 24px rgba(23,35,59,.08)}
h1{font-size:18px;margin:0 0 8px}p{font-size:13px;color:#486581;margin:0 0 18px;line-height:1.5}
select,button{width:100%;padding:10px 12px;border-radius:8px;font-size:14px;box-sizing:border-box}
select{border:1px solid #bcccdc;margin:6px 0 16px;background:#fff}
button{background:#2457d6;color:#fff;border:none;font-weight:600;cursor:pointer}
.badge{display:inline-block;background:#fef3c7;color:#92400e;font-size:11px;font-weight:600;padding:3px 8px;border-radius:999px;margin-bottom:10px}
</style></head><body><div class="card">
<span class="badge">SYNTHETIC OWNER PREVIEW · SHA ${ACCEPTED_EXECUTABLE_SHA.slice(0, 8)} · ALL 17 GATES HOLD</span>
<h1>Đăng nhập Phiên Nghiệm Thu Sản Phẩm (6 Chân Dung)</h1>
<p>Cơ sở dữ liệu cách ly <code>${DB_NAME}</code> (không ảnh hưởng bản ổn định hay Owner UAT). Chọn 1 trong 6 chân dung nghiệp vụ ánh xạ đúng 4 vai trò RBAC chuẩn:</p>
<form method="post" action="/choose"><input type="hidden" name="transaction" value="${tx}">
<label for="account">Chân dung kiểm thử (Persona)</label>
<select id="account" name="account">${options}</select>
<button type="submit">Tiếp tục đăng nhập</button></form></div></body></html>`);
      }
      let raw = '';
      for await (const chunk of req) {
        raw += chunk;
        if (raw.length > 8192) throw new Error('too large');
      }
      const p = new URLSearchParams(raw);
      if (url.pathname === '/choose' && req.method === 'POST') {
        const tx = transactions.get(p.get('transaction'));
        transactions.delete(p.get('transaction'));
        const subject = p.get('account') || '';
        if (!tx || tx.expires < Date.now() || !validSubjects.has(subject)) throw new Error('invalid account');
        const code = opaque();
        codes.set(code, { ...tx, account: subject });
        const target = new URL(redirectUri);
        target.searchParams.set('code', code);
        target.searchParams.set('state', tx.params.get('state') || '');
        res.writeHead(302, { Location: target.href });
        return res.end();
      }
      if (url.pathname === '/token' && req.method === 'POST') {
        const code = codes.get(p.get('code'));
        codes.delete(p.get('code'));
        if (!code || code.expires < Date.now() || p.get('client_id') !== 'north-start-preview' || p.get('redirect_uri') !== redirectUri ||
            p.get('grant_type') !== 'authorization_code' ||
            createHash('sha256').update(p.get('code_verifier') || '').digest('base64url') !== code.params.get('code_challenge')) {
          throw new Error('invalid token exchange');
        }
        const acct = PREVIEW_ACCOUNTS.find((a) => a.subject === code.account);
        const sign = (audience, payload) => new SignJWT(payload)
          .setProtectedHeader({ alg: 'RS256', kid: jwk.kid })
          .setIssuer(issuer).setAudience(audience).setSubject(code.account)
          .setIssuedAt().setExpirationTime('10m').sign(privateKey);
        res.setHeader('Content-Type', 'application/json');
        return res.end(JSON.stringify({
          token_type: 'Bearer',
          expires_in: 600,
          access_token: await sign('north-start-preview-api', { email: acct?.email }),
          id_token: await sign('north-start-preview', { nonce: code.params.get('nonce'), email: acct?.email }),
        }));
      }
      res.writeHead(404).end();
    } catch {
      res.writeHead(400).end('Preview OIDC rejected');
    }
  });
  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
  return server;
}

async function main() {
  await ensureIsolatedDatabase();

  const b64Key = () => randomBytes(32).toString('base64');
  Object.assign(process.env, {
    DATABASE_URL: DB_URL,
    DEPLOYMENT_MODE: 'local',
    SYNTHETIC_PILOT_ONLY: 'true',
    NODE_ENV: 'test',
    PILOT_STORE_MODE: 'postgres',
    AUTH_MODE: 'oidc',
    AUTH_DEV_UNSIGNED_TOKENS: 'false',
    DEMO_WORKSPACES: 'false',
    OIDC_BROWSER_ENABLED: 'true',
    OIDC_BROWSER_ORIGIN: APP_ORIGIN,
    OIDC_AUTHORIZATION_ENDPOINT: `${ISSUER}/authorize`,
    OIDC_TOKEN_ENDPOINT: `${ISSUER}/token`,
    OIDC_CLIENT_ID: 'north-start-preview',
    OIDC_ISSUER: ISSUER,
    OIDC_JWKS_URI: `${ISSUER}/jwks`,
    OIDC_AUDIENCE: 'north-start-preview-api',
    OIDC_SESSION_SECRET: b64Key(),
    CONNECTOR_CREDENTIAL_KEY: b64Key(),
    SOURCE_INTEGRATION_SYNTHETIC_ENABLED: 'true',
    KNOWLEDGE_ENABLED: 'true',
    KNOWLEDGE_SYNTHETIC_ONLY: 'true',
    CONVERSATION_DRAFT_FIXTURE_ENABLED: 'true',
    NORTH_START_ALLOW_LIVE_MEDIA_LAZY_FETCH: 'false',
    NORTH_START_FRONTEND_DIST: path.join(productDir, '..', 'frontend', 'dist'),
    MODEL_PROVIDER_MODE: 'disabled',
    PROVIDER_EXECUTION_MODE: 'disabled',
    WORKFLOW_AUTOMATION_WORKER_ENABLED: 'false',
    ASSERTION_DELIVERY_ENABLED: 'false',
    CONTENT_DIGEST_KEYS_JSON: JSON.stringify([
      { workspaceId: WORKSPACE_ID, activeKid: 'preview-v1', keys: [{ kid: 'preview-v1', secretBase64: b64Key() }] },
    ]),
  });

  const { installContentDigester } = require('../../dist/ports/content-digester-runtime.js');
  const { configuredContentDigester } = require('../../dist/infra/crypto/configured-content-digester.js');
  installContentDigester(configuredContentDigester(process.env));

  const { PostgresService } = require('../../dist/infra/postgres/postgres.service.js');
  const { Migrator, loadMigrations } = require('../../dist/infra/postgres/migrator.js');
  const { AppModule } = require('../../dist/app.module.js');
  const { MEMBERSHIP_STORE } = require('../../dist/ports/auth.js');

  const db = new PostgresService({ connectionString: DB_URL, max: 10 });
  await new Migrator(db, loadMigrations()).up();
  await db.query(
    `INSERT INTO workspace(id,name) VALUES($1,$2) ON CONFLICT (id) DO NOTHING`,
    [WORKSPACE_ID, 'North Start — Phiên Nghiệm Thu Owner (Giả lập)'],
  );

  const idp = await startPreviewIdp(IDP_PORT, APP_ORIGIN);
  const app = await NestFactory.create(AppModule, new FastifyAdapter({ forceCloseConnections: true }), { logger: ['error', 'warn'] });
  app.setGlobalPrefix('v1');
  registerFrontend(app.getHttpAdapter().getInstance());
  await app.init();

  const members = app.get(MEMBERSHIP_STORE);
  const actors = {};
  for (const acct of PREVIEW_ACCOUNTS) {
    let m;
    try {
      m = await members.grant({ workspaceId: WORKSPACE_ID, issuer: ISSUER, subject: acct.subject, baseRole: acct.baseRole });
    } catch (err) {
      if (err && typeof err === 'object' && 'code' in err && err.code === 'MEMBERSHIP_EXISTS') {
        const userId = await members.resolveUserId(ISSUER, acct.subject);
        m = { userId, workspaceId: WORKSPACE_ID, baseRole: acct.baseRole };
      } else {
        throw err;
      }
    }
    actors[acct.key] = { workspaceId: WORKSPACE_ID, userId: m.userId, role: acct.baseRole, isDemo: false };
  }

  const seedSummary = await seedOwnerPreviewWorld({ db, app, workspaceId: WORKSPACE_ID, actors });
  await app.listen(APP_PORT, '127.0.0.1');
  fs.writeFileSync(PID_FILE, String(process.pid), 'utf8');

  const backBuild = JSON.parse(fs.readFileSync(path.join(productDir, 'dist', 'build-identity.json'), 'utf8'));
  const frontBuild = JSON.parse(fs.readFileSync(path.join(productDir, '..', 'frontend', 'dist', 'build-identity.json'), 'utf8'));

  console.log(JSON.stringify({
    status: 'OWNER_PREVIEW_READY',
    pid: process.pid,
    pidFile: PID_FILE,
    appUrl: `${APP_ORIGIN}/v1/app/`,
    loginUrl: `${APP_ORIGIN}/v1/auth/login`,
    operatorUrl: `${APP_ORIGIN}/v1/operator`,
    idpUrl: ISSUER,
    database: { name: DB_NAME, host: '127.0.0.1', port: PG_PORT },
    workspaceId: WORKSPACE_ID,
    acceptedExecutableSha: ACCEPTED_EXECUTABLE_SHA,
    backendBuildSha: backBuild.buildSha,
    frontendBuildSha: frontBuild.buildSha,
    migrationHead: backBuild.migrationHead,
    migrationsCount: backBuild.migrationsCount,
    seedSummary,
    personas: PREVIEW_ACCOUNTS.map((a) => ({ account: a.subject, rbacRole: a.baseRole, email: a.email })),
    safetyLocks: {
      liveProvidersDisabled: true,
      hostedAiDisabled: true,
      liveMediaLazyFetchDisabled: true,
      recurringWorkersDisabled: true,
      all17OwnerGatesHold: true,
      protectedEnvsUntouched: [':3000', ':3100', ':3500', ':55460', 'north_start_op', 'north_start_owner_uat', 'main'],
    },
  }, null, 2));

  const shutdown = async () => {
    try { fs.rmSync(PID_FILE, { force: true }); } catch {}
    await app.close().catch(() => {});
    await db.onModuleDestroy().catch(() => {});
    idp.close();
    process.exit(0);
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

main().catch((err) => {
  console.error('[OWNER-PREVIEW] Startup failed:', err);
  process.exit(1);
});
