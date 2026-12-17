import 'reflect-metadata';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { writeFileSync, existsSync, unlinkSync, readFileSync } from 'node:fs';
import { validateManifest, connection, cleanEnvironment, assertOwnedServer, appOrigin } from './safety.mjs';
import pg from 'pg';
import { startIdp } from '../../e2e/oidc/fixture-idp.mjs';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter } from '@nestjs/platform-fastify';
import { registerFrontend } from './frontend.mjs';
import { previewConfiguration } from '../hybrid-browser/preview-runtime.mjs';
import { previewProof } from '../hybrid-browser/preview-policy.mjs';
const m = validateManifest(process.argv[2]);
const ownerCheck = new pg.Client({ connectionString: connection(m, true, 'postgres'), connectionTimeoutMillis: 5000 });
await ownerCheck.connect();
try { await assertOwnedServer(ownerCheck, m); } finally { await ownerCheck.end(); }
const origin = appOrigin(m), issuer = `http://127.0.0.1:${m.idpPort}`;
const preview = m.aiLab ? undefined : previewConfiguration(m);
const inherited = cleanEnvironment();
for (const key of Object.keys(process.env)) delete process.env[key];
Object.assign(process.env, inherited, { DATABASE_URL: connection(m), NODE_ENV: 'test', DEPLOYMENT_MODE: 'local',
  SYNTHETIC_PILOT_ONLY: 'true', PILOT_STORE_MODE: 'postgres', AUTH_MODE: 'oidc', AUTH_DEV_UNSIGNED_TOKENS: 'false',
  DEMO_WORKSPACES: 'false', SOURCE_INTEGRATION_SYNTHETIC_ENABLED: 'true',
  ...(m.aiLab ? {
    NORTH_START_LAB_RUNTIME: 'true', MODEL_PROVIDER_MODE: 'disabled', PROVIDER_EXECUTION_MODE: 'synthetic',
    OIDC_FIXTURE_IDP: 'true', KNOWLEDGE_ENABLED: 'true', KNOWLEDGE_SYNTHETIC_ONLY: 'true',
    CONVERSATION_DRAFT_FIXTURE_ENABLED: 'true', WORKFLOW_AUTOMATION_WORKER_ENABLED: 'false',
    ASSERTION_DELIVERY_ENABLED: 'false',
  } : {}),
  ...(preview?.env??{}), OIDC_BROWSER_ENABLED: 'true', OIDC_BROWSER_ORIGIN: origin,
  OIDC_AUTHORIZATION_ENDPOINT: `${issuer}/authorize`, OIDC_TOKEN_ENDPOINT: `${issuer}/token`, OIDC_CLIENT_ID: 'qa-browser',
  OIDC_ISSUER: issuer, OIDC_JWKS_URI: `${issuer}/jwks`, OIDC_AUDIENCE: 'qa-api', CONTENT_DIGEST_KEYS_JSON: JSON.stringify(m.digestKeys) });
const require = createRequire(import.meta.url);
const { installContentDigester } = require('../../dist/ports/content-digester-runtime.js');
const { configuredContentDigester } = require('../../dist/infra/crypto/configured-content-digester.js');
installContentDigester(configuredContentDigester(process.env));
const { PostgresService } = require('../../dist/infra/postgres/postgres.service.js');
const { Migrator, loadMigrations } = require('../../dist/infra/postgres/migrator.js');
const { AppModule } = require('../../dist/app.module.js');
const { MEMBERSHIP_STORE } = require('../../dist/ports/auth.js');
const db = new PostgresService();
const buildIdentity = (() => {
  try { return JSON.parse(readFileSync(new URL('../../dist/build-identity.json', import.meta.url), 'utf8')); }
  catch { return null; }
})();
let app, idp, control, closing = false;
async function close(code = 0) {
  if (closing) return; closing = true;
  if (existsSync(`${m.home}/ready.json`)) unlinkSync(`${m.home}/ready.json`);
  const deadline = setTimeout(() => process.exit(code || 1), 3000); deadline.unref();
  try {
    control?.closeAllConnections(); control?.close(); idp?.closeAllConnections(); idp?.close();
    await app?.close(); lock.release(true); await db.onModuleDestroy();
  } finally { process.exit(code); }
}
// One application instance for this database. Session lock survives app restarts.
const lock = await db.getPool().connect();
lock.on('error', () => { console.error('PILOT_DATABASE_LOCK_LOST_MANUAL_RESTART_REQUIRED'); void close(1); });
if (!(await lock.query("SELECT pg_try_advisory_lock(hashtext('local-synthetic-pilot')) AS ok")).rows[0].ok) throw new Error('Pilot already running');
await new Migrator(db, loadMigrations()).up();
const unsafe = await db.query(`SELECT
  (SELECT count(*) FROM commercial_envelope WHERE is_synthetic IS DISTINCT FROM true) +
  (SELECT count(*) FROM lead l LEFT JOIN commercial_envelope e ON e.id=l.source_envelope_id
    WHERE e.id IS NULL OR e.workspace_id IS DISTINCT FROM l.workspace_id OR e.is_synthetic IS DISTINCT FROM true) AS n`);
if (Number(unsafe.rows[0].n) !== 0) { console.error('PILOT_NON_SYNTHETIC_HISTORY_REFUSED'); await close(1); }
idp = await startIdp(m.idpPort, origin);
async function start() {
  app = await NestFactory.create(AppModule, new FastifyAdapter({ forceCloseConnections: true }), { logger: false });
  const http = app.getHttpAdapter().getInstance();
  if (m.aiLab) {
    http.addHook('onRequest', (req, reply, done) => {
      if (req.headers.host !== `localhost:${m.appPort}`) return reply.code(421).send({ code: 'LAB_HOST_REQUIRED' });
      done();
    });
    http.get('/v1/lab/runtime', async (_req, reply) => {
      const database = await db.query('SELECT current_database() AS database, current_setting(\'server_version\') AS server_version');
      const worker = process.env.WORKFLOW_AUTOMATION_WORKER_ENABLED === 'true';
      const providerMode = process.env.MODEL_PROVIDER_MODE ?? 'disabled';
      return reply.header('cache-control', 'no-store').send({
        environment: 'ai_lab', data: 'synthetic', modelProvider: providerMode,
        hostedInference: providerMode !== 'disabled' && process.env.PROVIDER_EXECUTION_MODE !== 'synthetic',
        externalWrites: process.env.ASSERTION_DELIVERY_ENABLED === 'true', worker,
        database: { identity: database.rows[0]?.database ?? 'unknown', serverVersion: database.rows[0]?.server_version ?? 'unknown' },
        build: buildIdentity ? { buildSha: buildIdentity.buildSha, migrationHead: buildIdentity.migrationHead, migrationsCount: buildIdentity.migrationsCount } : null,
        restrictions: { syntheticOnly: process.env.SYNTHETIC_PILOT_ONLY === 'true', host: `localhost:${m.appPort}` },
      });
    });
  }
  const mounted = registerFrontend(http, { aiLab: m.aiLab });
  if (m.aiLab && !mounted) throw new Error('AI Lab requires a built React frontend');
  if(preview){const http=app.getHttpAdapter().getInstance();
    http.get('/v1/hybrid-preview',async(_req,res)=>res.header('cache-control','no-store').type('text/html; charset=utf-8').send(preview.html));
    http.get('/v1/hybrid-preview/status',async(req,res)=>{const challenge=req.query?.challenge;if(!/^[a-f0-9]{64}$/.test(challenge??''))return res.code(400).send({code:'CHALLENGE_REQUIRED'});return {id:m.id,syntheticOnly:true,proof:previewProof(m.hybridPreview.signingSecret,'app',m.id,challenge)};});
  }
  app.setGlobalPrefix('v1'); await app.listen(m.appPort, '127.0.0.1');
}
await start();
const existing = await db.query('SELECT id FROM workspace WHERE id=$1', [m.workspace]);
if (!existing.rowCount) {
  for (const workspace of [m.workspace, `${m.workspace}-foreign`]) await db.query('INSERT INTO workspace(id,name) VALUES ($1,$2)', [workspace, m.aiLab ? 'AI Intelligence Lab (synthetic)' : 'LOCAL SYNTHETIC ONLY - no real data']);
  const members = app.get(MEMBERSHIP_STORE);
  for (const [subject, baseRole] of Object.entries({ owner: 'sales', recipient: 'sales', viewer: 'viewer', bystander: 'manager', foreign: 'sales', admin: 'admin' }))
    await members.grant({ workspaceId: subject === 'foreign' ? `${m.workspace}-foreign` : m.workspace, issuer, subject, baseRole });
}
control = createServer(async (req, res) => {
  if (req.method !== 'POST' || req.headers['x-pilot-control'] !== m.control) { res.writeHead(403); return res.end(); }
  if (req.url === '/restart') { await app.close(); await start(); return res.end('restarted'); }
  if (req.url === '/stop') { res.end('stopping'); setTimeout(() => close(0), 50); return; }
  res.writeHead(404); res.end();
});
await new Promise((resolve, reject) => { control.once('error', reject); control.listen(m.controlPort, '127.0.0.1', resolve); });
writeFileSync(`${m.home}/ready.json`, JSON.stringify({ pid: process.pid, origin, syntheticOnly: true }));
process.on('SIGTERM', () => close(0)); process.on('SIGINT', () => close(0));
