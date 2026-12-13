#!/usr/bin/env node
/**
 * Reproducible local product runtime controller (Directive §3 / §8.3 / §9).
 * Manages start/stop/restart/status/verify/worker-start/worker-stop for North Start on :3000
 * with isolated PostgreSQL (:55460/north_start_op) and self-hosted Keycloak (:8081).
 */
import { createHash, randomBytes } from 'node:crypto';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

export const PRODUCT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const REPO_ROOT = resolve(PRODUCT_DIR, '..');
export const RUNTIME_LOCAL_DIR = resolve(PRODUCT_DIR, '.runtime-local');
export const RUNTIME_ENV_PATH = resolve(RUNTIME_LOCAL_DIR, 'runtime.env');
export const RUNTIME_STATE_PATH = resolve(RUNTIME_LOCAL_DIR, 'state.json');
export const RUNTIME_LOG_PATH = resolve(RUNTIME_LOCAL_DIR, 'server.log');
export const WORKER_STATE_PATH = resolve(RUNTIME_LOCAL_DIR, 'worker-state.json');
export const WORKER_LOG_PATH = resolve(RUNTIME_LOCAL_DIR, 'worker.log');
export const BACKEND_ENTRY_PATH = resolve(PRODUCT_DIR, 'dist', 'main.js');
export const WORKER_ENTRY_PATH = resolve(PRODUCT_DIR, 'dist', 'scripts', 'sync-worker.js');
export const BUILD_IDENTITY_PATH = resolve(PRODUCT_DIR, 'dist', 'build-identity.json');
export const MIGRATE_ENTRY_PATH = resolve(PRODUCT_DIR, 'dist', 'scripts', 'migrate.js');
export const FRONTEND_INDEX_PATH = resolve(REPO_ROOT, 'frontend', 'dist', 'index.html');
export const FRONTEND_BUILD_IDENTITY_PATH = resolve(REPO_ROOT, 'frontend', 'dist', 'build-identity.json');

export const FORBIDDEN_PG_PORTS = Object.freeze([55432, 55445]);
export const FORBIDDEN_PG_DATABASES = Object.freeze(['north_start_ci']);
export const DEFAULT_RUNTIME_PORT = 3000;
export const DEFAULT_PG_HOST = '127.0.0.1';
export const DEFAULT_PG_PORT = 55460;
export const DEFAULT_PG_DB = 'north_start_op';
export const DEFAULT_PG_USER = 'north_start';
export const DEFAULT_PG_CONTAINER = 'ns-op-pg-55460';
export const DEFAULT_KC_CONTAINER = 'ns-op-kc-keycloak-1';
export const DEFAULT_OIDC_ISSUER = 'http://127.0.0.1:8081/realms/north-start';
export const DEFAULT_DIGEST_WORKSPACE = 'ws-pilot-owner';
export const READINESS_PATHS = Object.freeze(['/v1/health/ready', '/v1/health/readiness', '/health/readiness']);

const BASE64_32_RE = /^[A-Za-z0-9+/]{43}=$/u;
const SENSITIVE_KEY_RE = /(?:PASS|PASSWORD|SECRET|TOKEN|KEY|CREDENTIAL|COOKIE|PRIVATE|AUTH_HEADER|DIGEST_KEYS)/i;
const URL_CREDS_RE = /(postgres(?:ql)?|https?):\/\/([^/\s:@]+):([^/\s@]+)@/gi;
const JWT_LIKE_RE = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g;
const JWT_TEST_RE = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/;
const WORKER_FLAG_KEYS = ['PANCAKE_SCHEDULE_FIXTURE_ENABLED', 'GOOGLE_ADS_SCHEDULE_FIXTURE_ENABLED', 'META_ADS_SCHEDULE_FIXTURE_ENABLED', 'META_LEAD_SCHEDULE_FIXTURE_ENABLED', 'TIKTOK_ADS_SCHEDULE_FIXTURE_ENABLED'];

export const generateBase64Key32 = () => randomBytes(32).toString('base64');

export function isStrictBase64Key32(raw) {
  const trimmed = typeof raw === 'string' ? raw.trim() : '';
  if (!BASE64_32_RE.test(trimmed)) return false;
  const decoded = Buffer.from(trimmed, 'base64');
  return decoded.length === 32 && decoded.toString('base64') === trimmed;
}

export const generateContentDigestKeysJson = (workspaceId = DEFAULT_DIGEST_WORKSPACE, kid = 'k1') =>
  JSON.stringify([{ workspaceId, activeKid: kid, keys: [{ kid, secretBase64: generateBase64Key32() }] }]);

export function isValidContentDigestKeysJson(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return false;
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.length > 0 && parsed.every((e) =>
      e && typeof e === 'object' && typeof e.workspaceId === 'string' && e.workspaceId.length > 0 &&
      typeof e.activeKid === 'string' && e.activeKid.length > 0 && Array.isArray(e.keys) && e.keys.length > 0 &&
      e.keys.some((k) => k?.kid === e.activeKid) && e.keys.every((k) => k && typeof k.kid === 'string' && isStrictBase64Key32(k.secretBase64)),
    );
  } catch { return false; }
}

export const sanitizeText = (input) => typeof input !== 'string' ? '' : input
  .replace(URL_CREDS_RE, '$1://[REDACTED]@')
  .replace(JWT_LIKE_RE, '[REDACTED_JWT]')
  .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi, '$1[REDACTED]');

export function parseEnvFile(content) {
  const out = {};
  if (typeof content !== 'string') return out;
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const body = line.startsWith('export ') ? line.slice(7).trim() : line;
    const eq = body.indexOf('=');
    if (eq <= 0) continue;
    const key = body.slice(0, eq).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    let val = body.slice(eq + 1).trim();
    val = ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) ? val.slice(1, -1) : val.replace(/\s+#.*$/, '').trim();
    out[key] = val;
  }
  return out;
}

export function validateDatabaseTarget(envOrUrl, options = {}) {
  const isObj = Boolean(envOrUrl && typeof envOrUrl === 'object');
  const urlRaw = typeof envOrUrl === 'string' ? envOrUrl.trim() : (envOrUrl?.DATABASE_URL ?? '').trim();
  const allowedDb = (options.allowedDbName ?? (isObj ? envOrUrl.RUNTIME_ALLOWED_DB_NAME : '') ?? '').trim();
  let host = '', port = 5432, database = '';
  if (urlRaw) {
    let parsed;
    try { parsed = new URL(urlRaw); } catch { return { ok: false, code: 'INVALID_DATABASE_URL', reason: 'DATABASE_URL must be a valid postgres:// or postgresql:// URL' }; }
    if (parsed.protocol !== 'postgres:' && parsed.protocol !== 'postgresql:') return { ok: false, code: 'INVALID_DATABASE_URL', reason: 'DATABASE_URL must use postgres:// or postgresql:// scheme' };
    host = parsed.hostname;
    port = parsed.port ? Number(parsed.port) : 5432;
    database = decodeURIComponent(parsed.pathname.replace(/^\/+/, ''));
  } else if (isObj) {
    const hasPg = Boolean(envOrUrl.POSTGRES_HOST || envOrUrl.POSTGRES_PORT || envOrUrl.POSTGRES_DB || envOrUrl.POSTGRES_USER || envOrUrl.POSTGRES_PASSWORD);
    if (!hasPg) return { ok: false, code: 'MISSING_DATABASE_CONFIG', reason: 'Database target is not configured; set DATABASE_URL or POSTGRES_* for 127.0.0.1:55460/north_start_op' };
    host = (envOrUrl.POSTGRES_HOST ?? DEFAULT_PG_HOST).trim();
    port = Number((envOrUrl.POSTGRES_PORT ?? '5432').trim());
    database = (envOrUrl.POSTGRES_DB ?? '').trim();
  } else return { ok: false, code: 'MISSING_DATABASE_CONFIG', reason: 'Database target is not configured' };

  if (!host || !Number.isInteger(port) || port <= 0 || port > 65535 || !database) return { ok: false, code: 'INVALID_DATABASE_TARGET', reason: 'Database host, port, and database name are required' };
  if (FORBIDDEN_PG_PORTS.includes(port)) return { ok: false, code: 'FORBIDDEN_SHARED_POSTGRES_PORT', reason: `Refused shared PostgreSQL port ${port}; use isolated runtime PostgreSQL on 127.0.0.1:${DEFAULT_PG_PORT}/${DEFAULT_PG_DB}`, host, port, database };
  if (FORBIDDEN_PG_DATABASES.includes(database.toLowerCase())) return { ok: false, code: 'FORBIDDEN_CI_DATABASE', reason: `Refused shared CI database ${database}; use isolated runtime database ${DEFAULT_PG_DB}`, host, port, database };
  const localHost = host === '127.0.0.1' || host === 'localhost';
  const defaultOwned = localHost && port === DEFAULT_PG_PORT && database === DEFAULT_PG_DB;
  const explicitlyAllowed = Boolean(allowedDb && localHost && database === allowedDb && !FORBIDDEN_PG_DATABASES.includes(allowedDb.toLowerCase()));
  if (!defaultOwned && !explicitlyAllowed) return { ok: false, code: 'UNRECOGNIZED_DATABASE_TARGET', reason: `Refused unverified database target postgres://${host}:${port}/${database}; expected 127.0.0.1:${DEFAULT_PG_PORT}/${DEFAULT_PG_DB} or explicit RUNTIME_ALLOWED_DB_NAME`, host, port, database };
  return { ok: true, host, port, database, sanitizedTarget: `postgres://${host}:${port}/${database}` };
}

export function redactEnvForOutput(env = {}) {
  const safe = {};
  for (const [key, rawVal] of Object.entries(env)) {
    if (rawVal === undefined || rawVal === null || rawVal === '') continue;
    const val = String(rawVal);
    if (key === 'DATABASE_URL' || key === 'TEST_DATABASE_URL') { const t = validateDatabaseTarget(val); safe[key] = t.ok ? t.sanitizedTarget : '[REDACTED_URL]'; }
    else if (SENSITIVE_KEY_RE.test(key) || isStrictBase64Key32(val) || JWT_TEST_RE.test(val)) safe[key] = '[REDACTED]';
    else safe[key] = sanitizeText(val);
  }
  return safe;
}

export function resolveRuntimePrerequisites(c) {
  const missing = [], warnings = [];
  if (!c.backendEntryExists) missing.push('Missing backend artifact product/dist/main.js (run npm run build in product/)');
  if (!c.buildIdentityExists) missing.push('Missing build identity product/dist/build-identity.json (run npm run build in product/)');
  if (c.migrateEntryExists === false) missing.push('Missing migration runner product/dist/scripts/migrate.js (run npm run build in product/)');
  if (!c.frontendIndexExists) missing.push('Missing frontend bundle frontend/dist/index.html (run npm run build in frontend/)');
  if (c.frontendBuildIdentityExists === false) missing.push('Missing frontend build identity frontend/dist/build-identity.json (run npm run build in frontend/)');
  if (!c.databaseTarget?.ok) missing.push(c.databaseTarget?.reason ?? 'Database target validation failed');
  if (c.databaseTarget?.ok && c.postgresReachable === false) missing.push(`Isolated PostgreSQL (${c.databaseTarget.sanitizedTarget}) is not reachable`);
  if (c.keycloakDiscoveryOk === false) missing.push('Keycloak OIDC discovery (/.well-known/openid-configuration) on :8081 is not reachable');
  if (c.hasCustodyKey === false) missing.push('Missing 32-byte base64 CREDENTIAL_CUSTODY_KEY (or PANCAKE_TOKEN_CUSTODY_KEY)');
  if (c.postgresContainerRunning === false) warnings.push(`Docker container ${DEFAULT_PG_CONTAINER} is not reported as running`);
  if (c.keycloakContainerRunning === false) warnings.push(`Docker container ${DEFAULT_KC_CONTAINER} is not reported as running`);
  if (c.hasSessionKey === false) warnings.push('BROWSER_SESSION_ENCRYPTION_KEY unset; browser sessions will fall back to non-durable memory');
  if (c.hasContentDigestKeys === false) warnings.push('CONTENT_DIGEST_KEYS_JSON unset; configure durable workspace digest keys in runtime.env');
  return { ready: missing.length === 0, missing, warnings };
}

const shaMatches = (a, b) => Boolean(a && b && (a === b || a.startsWith(b) || b.startsWith(a)));

function evaluateWorkerReadiness(worker, checkedAtIso, env) {
  const enabledFlags = WORKER_FLAG_KEYS.filter((k) => env[k] === 'true');
  const state = worker?.state ?? null;
  const workerRunning = Boolean(worker?.running && state?.status !== 'stopped');
  const lastTickAt = state?.lastTickAt ?? null;
  const freshnessWindowMs = Math.max(Number(state?.pollMs ?? 30_000) * 2 + 15_000, 90_000);
  const checkedMs = Date.parse(checkedAtIso), refIso = lastTickAt ?? state?.startedAt ?? null;
  const heartbeatFresh = Boolean(workerRunning && refIso && Number.isFinite(checkedMs) && (checkedMs - Date.parse(refIso)) <= freshnessWindowMs);
  return {
    mode: workerRunning ? 'managed-sync-worker' : enabledFlags.length ? 'scheduled-fixtures-enabled' : 'on-demand-only',
    configured: workerRunning || enabledFlags.length > 0, enabledFlags, workerRunning,
    workerPid: state?.pid ?? null, workerId: state?.workerId ?? null, lastTickAt, heartbeatFresh, status: state?.status ?? 'not-started',
  };
}

export function buildRuntimeStatus(s) {
  const checkedAt = s.checkedAt ?? new Date().toISOString();
  const env = s.env ?? {}, sourceSha = s.sourceSha ?? null, buildId = s.buildIdentity ?? null, buildSha = buildId?.buildSha ?? null;
  const feId = s.frontendBuildIdentity ?? null, feBuildSha = feId?.buildSha ?? null;
  const backendMatchesHead = shaMatches(sourceSha, buildSha), frontendMatchesHead = shaMatches(sourceSha, feBuildSha);
  const servedHtmlSha256 = s.endpoints?.appShell?.bodySha256 ?? null, expectedHtmlSha256 = feId?.indexHtmlSha256 ?? null;
  const servedMatchesArtifact = Boolean(servedHtmlSha256 && expectedHtmlSha256 && servedHtmlSha256 === expectedHtmlSha256);
  const custodyOk = isStrictBase64Key32(env.PANCAKE_TOKEN_CUSTODY_KEY ?? env.CREDENTIAL_CUSTODY_KEY);
  const sessionOk = isStrictBase64Key32(env.BROWSER_SESSION_ENCRYPTION_KEY);
  const digestOk = isValidContentDigestKeysJson(env.CONTENT_DIGEST_KEYS_JSON);
  const dbTarget = s.databaseTarget ?? validateDatabaseTarget(env);
  const storeMode = (env.PILOT_STORE_MODE ?? (dbTarget.ok ? 'postgres' : 'unknown')).toLowerCase();
  const rt = s.session?.runtime, providerExecutionMode = rt?.providerExecutionMode ?? (env.PROVIDER_EXECUTION_MODE || 'disabled');
  const prereq = resolveRuntimePrerequisites({
    backendEntryExists: Boolean(s.artifacts?.backendEntryExists), buildIdentityExists: Boolean(s.artifacts?.buildIdentityExists),
    migrateEntryExists: s.artifacts?.migrateEntryExists ?? true, frontendIndexExists: Boolean(s.artifacts?.frontendIndexExists),
    frontendBuildIdentityExists: s.artifacts?.frontendBuildIdentityExists ?? Boolean(feId), databaseTarget: dbTarget,
    postgresReachable: s.database?.reachable, postgresContainerRunning: s.containers?.postgres, keycloakDiscoveryOk: s.keycloak?.discoveryOk,
    keycloakContainerRunning: s.containers?.keycloak, hasCustodyKey: custodyOk, hasSessionKey: sessionOk, hasContentDigestKeys: digestOk,
  });
  const feVerified = feId ? (frontendMatchesHead && (!s.endpoints?.appShell?.ok || servedMatchesArtifact)) : true;
  const overallReady = prereq.ready && Boolean(s.endpoints?.healthReady?.ok) && Boolean(s.endpoints?.appShell?.ok) && Boolean(s.keycloak?.discoveryOk) && backendMatchesHead && feVerified;
  return {
    checkedAt, sourceSha,
    backendArtifact: { exists: Boolean(s.artifacts?.backendEntryExists), buildIdentityExists: Boolean(s.artifacts?.buildIdentityExists), version: buildId?.version ?? null, buildSha, builtAt: buildId?.builtAt ?? null, source: buildId?.source ?? null, matchesHead: backendMatchesHead },
    frontendArtifact: { exists: Boolean(s.artifacts?.frontendIndexExists), buildIdentityExists: Boolean(s.artifacts?.frontendBuildIdentityExists ?? feId), indexPath: 'frontend/dist/index.html', version: feId?.version ?? null, buildSha: feBuildSha, builtAt: feId?.builtAt ?? null, indexHtmlSha256: expectedHtmlSha256, assetCount: feId?.assetCount ?? null, matchesHead: frontendMatchesHead, servedHtmlSha256, servedMatchesArtifact, mtimeIso: s.artifacts?.frontendMtimeIso ?? null, sizeBytes: s.artifacts?.frontendSizeBytes ?? null },
    dbSchema: { target: dbTarget.ok ? dbTarget.sanitizedTarget : null, valid: Boolean(dbTarget.ok), reachable: Boolean(s.database?.reachable), migrationCount: s.database?.migrationCount ?? null, latestMigration: s.database?.latestMigration ?? null },
    runtimeMode: { deploymentMode: rt?.deploymentMode ?? (env.DEPLOYMENT_MODE || 'local'), storeMode, dataClassification: rt?.dataClassification ?? (providerExecutionMode === 'synthetic' ? 'synthetic' : 'real'), liveBuildSha: rt?.buildSha ?? null },
    idp: { authMode: rt?.authMode ?? (env.AUTH_MODE || 'legacy'), issuer: env.OIDC_ISSUER ?? DEFAULT_OIDC_ISSUER, discoveryOk: Boolean(s.keycloak?.discoveryOk), discoveryStatus: s.keycloak?.status ?? null, containerRunning: s.containers?.keycloak ?? null },
    providerExecutionMode,
    credentialCustodyMode: custodyOk ? (storeMode === 'postgres' ? 'postgres-aes-256-gcm' : 'memory-aes-256-gcm') : 'unconfigured',
    browserSessionCustodyMode: sessionOk && storeMode === 'postgres' ? 'postgres-aes-256-gcm' : 'in-memory',
    contentDigestMode: digestOk ? 'durable-workspace-keyring' : 'ephemeral-or-unconfigured',
    workerReadiness: evaluateWorkerReadiness(s.worker, checkedAt, env),
    process: { pid: s.process?.pid ?? null, running: Boolean(s.process?.running), port: s.process?.port ?? DEFAULT_RUNTIME_PORT, listening: Boolean(s.process?.listening), startedAt: s.process?.startedAt ?? null },
    endpoints: { healthReady: s.endpoints?.healthReady ?? { ok: false, status: null, path: null }, appShell: s.endpoints?.appShell ?? { ok: false, status: null, path: '/v1/app/', bodySha256: null }, session: s.endpoints?.session ?? { ok: false, status: null, path: '/v1/auth/session' } },
    missingPrerequisites: prereq.missing, warnings: prereq.warnings, overallReady, sanitizedEnv: redactEnvForOutput(env),
  };
}

/** Never overwrites/regenerates already-valid keys persisted in existing runtime.env (§3.2–3.3). */
export function buildLocalEnvTemplate(existing = {}, processEnv = {}) {
  const m = { ...existing, ...processEnv };
  const custodyKey = isStrictBase64Key32(existing.PANCAKE_TOKEN_CUSTODY_KEY) ? existing.PANCAKE_TOKEN_CUSTODY_KEY
    : isStrictBase64Key32(existing.CREDENTIAL_CUSTODY_KEY) ? existing.CREDENTIAL_CUSTODY_KEY
      : isStrictBase64Key32(processEnv.PANCAKE_TOKEN_CUSTODY_KEY) ? processEnv.PANCAKE_TOKEN_CUSTODY_KEY
        : isStrictBase64Key32(processEnv.CREDENTIAL_CUSTODY_KEY) ? processEnv.CREDENTIAL_CUSTODY_KEY : generateBase64Key32();
  const sessionKey = isStrictBase64Key32(existing.BROWSER_SESSION_ENCRYPTION_KEY) ? existing.BROWSER_SESSION_ENCRYPTION_KEY
    : isStrictBase64Key32(processEnv.BROWSER_SESSION_ENCRYPTION_KEY) ? processEnv.BROWSER_SESSION_ENCRYPTION_KEY : generateBase64Key32();
  const digestKeysJson = isValidContentDigestKeysJson(existing.CONTENT_DIGEST_KEYS_JSON) ? existing.CONTENT_DIGEST_KEYS_JSON
    : isValidContentDigestKeysJson(processEnv.CONTENT_DIGEST_KEYS_JSON) ? processEnv.CONTENT_DIGEST_KEYS_JSON : generateContentDigestKeysJson();
  const issuer = (m.OIDC_ISSUER ?? DEFAULT_OIDC_ISSUER).trim(), port = String(m.PORT ?? DEFAULT_RUNTIME_PORT), origin = (m.OIDC_BROWSER_ORIGIN ?? `http://127.0.0.1:${port}`).trim();
  const lines = [
    '# Local-only North Start runtime environment (NEVER COMMIT — restrict to owner 0600)',
    `PORT=${port}`, `NODE_ENV=${m.NODE_ENV ?? 'development'}`, `DEPLOYMENT_MODE=${m.DEPLOYMENT_MODE ?? 'local'}`,
    `PILOT_STORE_MODE=${m.PILOT_STORE_MODE ?? 'postgres'}`, `PROVIDER_EXECUTION_MODE=${m.PROVIDER_EXECUTION_MODE ?? 'disabled'}`,
    `AUTH_MODE=${m.AUTH_MODE ?? 'oidc'}`, 'AUTH_DEV_UNSIGNED_TOKENS=false', 'DEMO_WORKSPACES=false',
    `OIDC_BROWSER_ENABLED=${m.OIDC_BROWSER_ENABLED ?? 'true'}`, `OIDC_BROWSER_ORIGIN=${origin}`,
    `OIDC_ISSUER=${issuer}`, `OIDC_AUDIENCE=${m.OIDC_AUDIENCE ?? 'north-start-api'}`,
    `OIDC_JWKS_URI=${m.OIDC_JWKS_URI ?? `${issuer}/protocol/openid-connect/certs`}`,
    `OIDC_AUTHORIZATION_ENDPOINT=${m.OIDC_AUTHORIZATION_ENDPOINT ?? `${issuer}/protocol/openid-connect/auth`}`,
    `OIDC_TOKEN_ENDPOINT=${m.OIDC_TOKEN_ENDPOINT ?? `${issuer}/protocol/openid-connect/token`}`,
    `OIDC_CLIENT_ID=${m.OIDC_CLIENT_ID ?? 'north-start-web'}`, `CONTENT_DIGEST_KEYS_JSON=${digestKeysJson}`,
    `CREDENTIAL_CUSTODY_KEY=${custodyKey}`, `BROWSER_SESSION_ENCRYPTION_KEY=${sessionKey}`,
    `POSTGRES_HOST=${m.POSTGRES_HOST ?? DEFAULT_PG_HOST}`, `POSTGRES_PORT=${m.POSTGRES_PORT ?? DEFAULT_PG_PORT}`,
    `POSTGRES_DB=${m.POSTGRES_DB ?? DEFAULT_PG_DB}`, `POSTGRES_USER=${m.POSTGRES_USER ?? DEFAULT_PG_USER}`,
  ];
  if (m.DATABASE_URL) lines.push(`DATABASE_URL=${m.DATABASE_URL}`);
  else if (m.POSTGRES_PASSWORD) lines.push(`POSTGRES_PASSWORD=${m.POSTGRES_PASSWORD}`);
  else lines.push('# Supply POSTGRES_PASSWORD or DATABASE_URL for 127.0.0.1:55460/north_start_op (never :55432, :55445, or north_start_ci)');
  return lines.join('\n') + '\n';
}

export function runFailFastRebuild(runner = runNpmBuild) {
  runner(resolve(REPO_ROOT, 'frontend'), 'frontend');
  runner(PRODUCT_DIR, 'product');
}

const readJsonSafe = (p) => { if (!existsSync(p)) return null; try { return JSON.parse(readFileSync(p, 'utf8')); } catch { return null; } };
const isPidAlive = (pid) => { if (!Number.isInteger(pid) || pid <= 0) return false; try { process.kill(pid, 0); return true; } catch { return false; } };
const readGitHead = () => { try { return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: REPO_ROOT, stdio: ['ignore', 'pipe', 'ignore'] }).toString('utf8').trim(); } catch { return null; } };

function isDockerRunning(name) {
  const r = spawnSync('docker', ['inspect', '-f', '{{.State.Running}}', name], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true, timeout: 4000 });
  return r.error || r.status !== 0 ? null : r.stdout.toString('utf8').trim() === 'true';
}

const isPortOpen = (port, host = '127.0.0.1') => new Promise((done) => {
  const s = connect({ port, host });
  const fin = (ok) => { s.destroy(); done(ok); };
  s.setTimeout(1000); s.once('connect', () => fin(true)); s.once('timeout', () => fin(false)); s.once('error', () => fin(false));
});

async function httpProbe(url, { timeoutMs = 3000, hashBody = false } = {}) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs), redirect: 'manual' });
    if (hashBody) {
      const buf = Buffer.from(await res.arrayBuffer());
      return { ok: res.status === 200, status: res.status, body: null, bodySha256: res.status === 200 ? createHash('sha256').update(buf).digest('hex') : null };
    }
    const body = (res.headers.get('content-type') ?? '').includes('application/json') ? await res.json().catch(() => null) : null;
    return { ok: res.status === 200, status: res.status, body, bodySha256: null };
  } catch { return { ok: false, status: null, body: null, bodySha256: null }; }
}

async function probeReadiness(origin) {
  let last = { ok: false, status: null, path: READINESS_PATHS[0], checks: null };
  for (const path of READINESS_PATHS) {
    const res = await httpProbe(`${origin}${path}`);
    if (res.status === 200) return { ok: true, status: 200, path, checks: res.body?.checks ?? null };
    if (res.status === 503) return { ok: false, status: 503, path, checks: res.body?.checks ?? null };
    last = { ok: false, status: res.status, path, checks: null };
  }
  return last;
}

async function inspectDatabase(env, dbTarget) {
  if (!dbTarget.ok) return { reachable: false, migrationCount: null, latestMigration: null };
  const conn = (env.DATABASE_URL ?? '').trim() || `postgres://${encodeURIComponent((env.POSTGRES_USER ?? DEFAULT_PG_USER).trim())}:${encodeURIComponent(env.POSTGRES_PASSWORD ?? '')}@${(env.POSTGRES_HOST ?? DEFAULT_PG_HOST).trim()}:${(env.POSTGRES_PORT ?? String(DEFAULT_PG_PORT)).trim()}/${encodeURIComponent((env.POSTGRES_DB ?? DEFAULT_PG_DB).trim())}`;
  const client = new pg.Client({ connectionString: conn, connectionTimeoutMillis: 3000 });
  try {
    await client.connect();
    await client.query('SELECT 1');
    const mig = await client.query('SELECT version FROM schema_migrations ORDER BY version ASC').catch(() => ({ rows: [] }));
    const versions = mig.rows.map((r) => String(r.version));
    return { reachable: true, migrationCount: versions.length, latestMigration: versions.at(-1) ?? null };
  } catch { return { reachable: false, migrationCount: null, latestMigration: null }; }
  finally { await client.end().catch(() => undefined); }
}

function loadEffectiveEnv({ ensureFile = false } = {}) {
  let fileEnv = existsSync(RUNTIME_ENV_PATH) ? parseEnvFile(readFileSync(RUNTIME_ENV_PATH, 'utf8')) : {};
  const needGen = ensureFile && (!existsSync(RUNTIME_ENV_PATH)
    || !isStrictBase64Key32(fileEnv.PANCAKE_TOKEN_CUSTODY_KEY ?? fileEnv.CREDENTIAL_CUSTODY_KEY ?? process.env.PANCAKE_TOKEN_CUSTODY_KEY ?? process.env.CREDENTIAL_CUSTODY_KEY)
    || !isStrictBase64Key32(fileEnv.BROWSER_SESSION_ENCRYPTION_KEY ?? process.env.BROWSER_SESSION_ENCRYPTION_KEY)
    || !isValidContentDigestKeysJson(fileEnv.CONTENT_DIGEST_KEYS_JSON ?? process.env.CONTENT_DIGEST_KEYS_JSON));
  if (needGen) {
    mkdirSync(RUNTIME_LOCAL_DIR, { recursive: true, mode: 0o700 });
    const content = buildLocalEnvTemplate(fileEnv, process.env);
    writeFileSync(RUNTIME_ENV_PATH, content, { mode: 0o600, encoding: 'utf8' });
    console.warn('[runtime-ctl] Generated/updated local-only env at product/.runtime-local/runtime.env (mode 0600 on POSIX; restrict NTFS ACLs on Windows; never commit).');
    fileEnv = parseEnvFile(content);
  }
  return { ...fileEnv, ...process.env };
}

async function collectStatus(env) {
  const port = Number(env.PORT ?? DEFAULT_RUNTIME_PORT), origin = `http://127.0.0.1:${port}`;
  const issuer = (env.OIDC_ISSUER ?? DEFAULT_OIDC_ISSUER).replace(/\/+$/, '');
  const dbTarget = validateDatabaseTarget(env), state = readJsonSafe(RUNTIME_STATE_PATH), workerState = readJsonSafe(WORKER_STATE_PATH);
  const feStat = existsSync(FRONTEND_INDEX_PATH) ? statSync(FRONTEND_INDEX_PATH) : null;
  const [listening, healthReady, appShell, sessionProbe, kc, dbInfo] = await Promise.all([
    isPortOpen(port), probeReadiness(origin), httpProbe(`${origin}/v1/app/`, { hashBody: true }),
    httpProbe(`${origin}/v1/auth/session`), httpProbe(`${issuer}/.well-known/openid-configuration`), inspectDatabase(env, dbTarget),
  ]);
  return buildRuntimeStatus({
    env, sourceSha: readGitHead(), buildIdentity: readJsonSafe(BUILD_IDENTITY_PATH), frontendBuildIdentity: readJsonSafe(FRONTEND_BUILD_IDENTITY_PATH),
    databaseTarget: dbTarget, database: dbInfo, containers: { postgres: isDockerRunning(DEFAULT_PG_CONTAINER), keycloak: isDockerRunning(DEFAULT_KC_CONTAINER) },
    keycloak: { discoveryOk: kc.ok, status: kc.status },
    artifacts: { backendEntryExists: existsSync(BACKEND_ENTRY_PATH), buildIdentityExists: existsSync(BUILD_IDENTITY_PATH), migrateEntryExists: existsSync(MIGRATE_ENTRY_PATH), frontendIndexExists: Boolean(feStat), frontendBuildIdentityExists: existsSync(FRONTEND_BUILD_IDENTITY_PATH), frontendMtimeIso: feStat ? feStat.mtime.toISOString() : null, frontendSizeBytes: feStat ? feStat.size : null },
    worker: { state: workerState, running: workerState?.pid ? isPidAlive(Number(workerState.pid)) : false },
    process: { pid: state?.pid ?? null, running: state?.pid ? isPidAlive(state.pid) : false, port, listening, startedAt: state?.startedAt ?? null },
    endpoints: { healthReady, appShell: { ok: appShell.ok, status: appShell.status, path: '/v1/app/', bodySha256: appShell.bodySha256 }, session: { ok: sessionProbe.ok, status: sessionProbe.status, path: '/v1/auth/session' } },
    session: sessionProbe.body,
  });
}

function runNpmBuild(cwd, label) {
  console.log(`[runtime-ctl] Building ${label}...`);
  const res = process.platform === 'win32'
    ? spawnSync('cmd.exe', ['/d', '/s', '/c', 'npm', 'run', 'build'], { cwd, stdio: 'inherit', windowsHide: true })
    : spawnSync('npm', ['run', 'build'], { cwd, stdio: 'inherit' });
  if (res.status !== 0) throw new Error(`Build failed for ${label} (exit ${res.status ?? 1})`);
}

async function stopManagedProcess(statePath, label) {
  const state = readJsonSafe(statePath);
  if (!state?.pid) return console.log(`[runtime-ctl] No managed ${label} PID recorded.`);
  const pid = Number(state.pid);
  if (!isPidAlive(pid)) { if (existsSync(statePath)) unlinkSync(statePath); return console.log(`[runtime-ctl] Removed stale ${label} PID state (pid=${pid}).`); }
  try { process.kill(pid, 'SIGTERM'); } catch { /* ignore */ }
  for (let i = 0; i < 20 && isPidAlive(pid); i++) await new Promise((r) => setTimeout(r, 250));
  if (isPidAlive(pid)) {
    if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    else { try { process.kill(pid, 'SIGKILL'); } catch { /* ignore */ } }
  }
  if (existsSync(statePath)) unlinkSync(statePath);
  console.log(`[runtime-ctl] Stopped managed ${label} (pid=${pid}).`);
}

async function cmdStart() {
  const env = loadEffectiveEnv({ ensureFile: true }), dbTarget = validateDatabaseTarget(env);
  if (!dbTarget.ok) throw new Error(`${dbTarget.code}: ${dbTarget.reason}`);
  const existing = readJsonSafe(RUNTIME_STATE_PATH);
  if (existing?.pid && isPidAlive(existing.pid)) throw new Error(`Managed runtime already running (pid=${existing.pid}); run runtime:stop or runtime:restart first`);
  const pre = await collectStatus(env);
  if (pre.missingPrerequisites.length > 0) throw new Error(`Missing runtime prerequisites:\n- ${pre.missingPrerequisites.join('\n- ')}`);

  console.log(`[runtime-ctl] Running migrations against ${dbTarget.sanitizedTarget}...`);
  const mig = spawnSync(process.execPath, [MIGRATE_ENTRY_PATH, 'up'], { cwd: PRODUCT_DIR, env, stdio: 'inherit', windowsHide: true });
  if (mig.status !== 0) throw new Error(`Migration failed (exit ${mig.status ?? 1})`);

  mkdirSync(RUNTIME_LOCAL_DIR, { recursive: true, mode: 0o700 });
  const port = Number(env.PORT ?? DEFAULT_RUNTIME_PORT), origin = `http://127.0.0.1:${port}`, logFd = openSync(RUNTIME_LOG_PATH, 'a');
  const child = spawn(process.execPath, [BACKEND_ENTRY_PATH], { cwd: PRODUCT_DIR, env, detached: true, stdio: ['ignore', logFd, logFd], windowsHide: true });
  closeSync(logFd); child.unref();
  writeFileSync(RUNTIME_STATE_PATH, JSON.stringify({ pid: child.pid, startedAt: new Date().toISOString(), port, origin, databaseTarget: dbTarget.sanitizedTarget, buildIdentity: readJsonSafe(BUILD_IDENTITY_PATH), logPath: 'product/.runtime-local/server.log' }, null, 2) + '\n', { mode: 0o600, encoding: 'utf8' });

  for (let i = 0; i < 60; i++) {
    if (!isPidAlive(child.pid)) throw new Error('Backend process exited prematurely; inspect product/.runtime-local/server.log');
    const [ready, appShell] = await Promise.all([probeReadiness(origin), httpProbe(`${origin}/v1/app/`)]);
    if (ready.ok && appShell.ok) return console.log(`[runtime-ctl] Runtime ready (pid=${child.pid}, readiness=${ready.path}:200, app=/v1/app/:200).`);
    await new Promise((r) => setTimeout(r, 500));
  }
  const [ready, appShell] = await Promise.all([probeReadiness(origin), httpProbe(`${origin}/v1/app/`)]);
  await stopManagedProcess(RUNTIME_STATE_PATH, 'runtime');
  throw new Error(`Startup timed out (readiness ${ready.path}=${ready.status}, /v1/app/=${appShell.status}); inspect product/.runtime-local/server.log`);
}

async function cmdWorkerStart() {
  const env = loadEffectiveEnv({ ensureFile: true }), dbTarget = validateDatabaseTarget(env);
  if (!dbTarget.ok) throw new Error(`${dbTarget.code}: ${dbTarget.reason}`);
  if (!existsSync(WORKER_ENTRY_PATH)) throw new Error('Missing worker artifact product/dist/scripts/sync-worker.js (run npm run build in product/)');
  const existing = readJsonSafe(WORKER_STATE_PATH);
  if (existing?.pid && isPidAlive(Number(existing.pid))) throw new Error(`Managed sync worker already running (pid=${existing.pid}); run worker-stop first`);
  mkdirSync(RUNTIME_LOCAL_DIR, { recursive: true, mode: 0o700 });
  const logFd = openSync(WORKER_LOG_PATH, 'a');
  const child = spawn(process.execPath, [WORKER_ENTRY_PATH], { cwd: PRODUCT_DIR, env, detached: true, stdio: ['ignore', logFd, logFd], windowsHide: true });
  closeSync(logFd); child.unref();
  for (let i = 0; i < 20; i++) {
    if (!isPidAlive(child.pid)) throw new Error('Sync worker exited prematurely; inspect product/.runtime-local/worker.log');
    const ws = readJsonSafe(WORKER_STATE_PATH);
    if (ws && Number(ws.pid) === child.pid && ws.status === 'running') return console.log(`[runtime-ctl] Sync worker ready (pid=${child.pid}, workerId=${ws.workerId}).`);
    await new Promise((r) => setTimeout(r, 250));
  }
  console.log(`[runtime-ctl] Sync worker started (pid=${child.pid}); waiting for first heartbeat.`);
}

function printHumanStatus(s) {
  console.log([
    `Source SHA:            ${s.sourceSha ?? 'UNKNOWN'}`,
    `Backend artifact:      sha=${s.backendArtifact.buildSha ?? 'MISSING'} (matchesHead=${s.backendArtifact.matchesHead}, builtAt=${s.backendArtifact.builtAt ?? 'n/a'})`,
    `Frontend artifact:     sha=${s.frontendArtifact.buildSha ?? 'MISSING'} (matchesHead=${s.frontendArtifact.matchesHead}, servedMatchesArtifact=${s.frontendArtifact.servedMatchesArtifact}, assets=${s.frontendArtifact.assetCount ?? 'n/a'})`,
    `DB schema:             target=${s.dbSchema.target ?? 'UNCONFIGURED'} reachable=${s.dbSchema.reachable} migrations=${s.dbSchema.migrationCount ?? 'n/a'} latest=${s.dbSchema.latestMigration ?? 'n/a'}`,
    `Runtime mode:          deployment=${s.runtimeMode.deploymentMode} store=${s.runtimeMode.storeMode} data=${s.runtimeMode.dataClassification}`,
    `IdP:                   auth=${s.idp.authMode} issuer=${s.idp.issuer} discoveryOk=${s.idp.discoveryOk}`,
    `Provider exec mode:    ${s.providerExecutionMode}`,
    `Credential custody:    ${s.credentialCustodyMode} (sessions=${s.browserSessionCustodyMode}, digest=${s.contentDigestMode})`,
    `Worker readiness:      mode=${s.workerReadiness.mode} running=${s.workerReadiness.workerRunning} pid=${s.workerReadiness.workerPid ?? 'none'} heartbeatFresh=${s.workerReadiness.heartbeatFresh} lastTickAt=${s.workerReadiness.lastTickAt ?? 'n/a'}`,
    `Process & endpoints:   pid=${s.process.pid ?? 'none'} running=${s.process.running} port=${s.process.port} listening=${s.process.listening} ready=${s.endpoints.healthReady.path ?? 'n/a'}:${s.endpoints.healthReady.status ?? 'n/a'} app=${s.endpoints.appShell.status ?? 'n/a'}`,
    `Missing prerequisites: ${s.missingPrerequisites.length ? s.missingPrerequisites.join('; ') : 'none'}`,
  ].join('\n'));
}

async function cmdVerify(jsonMode) {
  const status = await collectStatus(loadEffectiveEnv({ ensureFile: false })), failures = [...status.missingPrerequisites];
  if (!status.backendArtifact.matchesHead) failures.push(`Backend artifact SHA (${status.backendArtifact.buildSha ?? 'none'}) does not match HEAD (${status.sourceSha ?? 'unknown'})`);
  if (!status.frontendArtifact.buildIdentityExists) failures.push('Frontend build identity frontend/dist/build-identity.json is missing');
  else if (!status.frontendArtifact.matchesHead) failures.push(`Frontend artifact SHA (${status.frontendArtifact.buildSha ?? 'none'}) does not match HEAD (${status.sourceSha ?? 'unknown'})`);
  if (!status.endpoints.healthReady.ok) failures.push(`Health readiness check failed (${status.endpoints.healthReady.path ?? 'none'}=${status.endpoints.healthReady.status ?? 'unreachable'})`);
  if (!status.endpoints.appShell.ok) failures.push(`Frontend /v1/app/ check failed (status=${status.endpoints.appShell.status ?? 'unreachable'})`);
  else if (status.frontendArtifact.buildIdentityExists && !status.frontendArtifact.servedMatchesArtifact) failures.push('Served /v1/app/ HTML SHA-256 does not match frontend/dist/build-identity.json indexHtmlSha256');
  if (!status.idp.discoveryOk) failures.push(`Keycloak OIDC discovery failed (status=${status.idp.discoveryStatus ?? 'unreachable'})`);
  if (status.runtimeMode.liveBuildSha && status.sourceSha && !status.sourceSha.startsWith(status.runtimeMode.liveBuildSha)) failures.push(`Running server buildSha (${status.runtimeMode.liveBuildSha}) does not match HEAD (${status.sourceSha.slice(0, 12)})`);
  const unique = [...new Set(failures)];
  if (jsonMode) console.log(JSON.stringify({ ok: unique.length === 0, failures: unique, status }, null, 2));
  else { printHumanStatus(status); if (unique.length) console.error(`\n[runtime-ctl] VERIFY FAILED:\n- ${unique.join('\n- ')}`); else console.log('\n[runtime-ctl] VERIFY PASSED'); }
  if (unique.length) process.exitCode = 1;
}

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  const jsonMode = rest.includes('--json'), rebuild = rest.includes('--rebuild');
  if (cmd === 'start') return cmdStart();
  if (cmd === 'stop') return stopManagedProcess(RUNTIME_STATE_PATH, 'runtime');
  if (cmd === 'worker-start') return cmdWorkerStart();
  if (cmd === 'worker-stop') return stopManagedProcess(WORKER_STATE_PATH, 'sync worker');
  if (cmd === 'restart') { if (rebuild) runFailFastRebuild(); await stopManagedProcess(RUNTIME_STATE_PATH, 'runtime'); return cmdStart(); }
  if (cmd === 'status') { const status = await collectStatus(loadEffectiveEnv({ ensureFile: false })); return jsonMode ? console.log(JSON.stringify(status, null, 2)) : printHumanStatus(status); }
  if (cmd === 'verify') return cmdVerify(jsonMode);
  throw new Error('Usage: node scripts/runtime-ctl.mjs <start|stop|restart [--rebuild]|status [--json]|verify [--json]|worker-start|worker-stop>');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => { console.error(`[runtime-ctl] ${sanitizeText(err instanceof Error ? err.message : String(err))}`); process.exitCode = 1; });
}
