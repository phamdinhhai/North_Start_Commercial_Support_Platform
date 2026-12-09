#!/usr/bin/env node
/**
 * Live Provider Operational Readiness & Connector Parity Verifier (W7-F).
 * Checks UI <-> Registry <-> ConnectorsModule <-> Backend Controller DTO parity
 * across all 14 external connectors and validates live env prerequisites fail-closed.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_REPO_ROOT = resolve(SCRIPT_DIR, '..', '..');
export const EXPECTED_CONNECTOR_COUNT = 17;

const BASE64_32_RE = /^[A-Za-z0-9+/]{43}=$/u;
const CLIENT_ID_RE = /^[A-Za-z0-9._:-]{1,200}$/u;
const WEAK_SECRET_RE = /^(?:secret|changeme|password|test|dummy|example|placeholder|replace[-_]?me|dev[-_]?secret|123456)/i;
const FORBIDDEN_CI_PORTS = new Set([55432, 55445]);
const FORBIDDEN_CI_DBS = new Set(['north_start_ci']);

const readText = (p) => {
  if (!existsSync(p)) throw new Error(`Missing required repository file: ${p}`);
  return readFileSync(p, 'utf8');
};
const extractQuotedList = (raw) => [...raw.matchAll(/['"]([^'"]+)['"]/g)].map((m) => m[1]);

function extractBalancedBlock(src, openIdx, openCh = '{', closeCh = '}') {
  let depth = 0, quote = null;
  for (let i = openIdx; i < src.length; i += 1) {
    const ch = src[i];
    if (quote) { if (ch === '\\') { i += 1; continue; } if (ch === quote) quote = null; continue; }
    if (ch === "'" || ch === '"' || ch === '`') { quote = ch; continue; }
    if (ch === openCh) depth += 1;
    else if (ch === closeCh && --depth === 0) return src.slice(openIdx, i + 1);
  }
  return '';
}

function parseFieldBlocks(fieldsText) {
  const fields = [];
  for (let i = 0; i < fieldsText.length; i += 1) {
    if (fieldsText[i] !== '{') continue;
    const block = extractBalancedBlock(fieldsText, i, '{', '}');
    if (!block) break;
    const name = block.match(/\bname:\s*['"]([^'"]+)['"]/)?.[1];
    const type = block.match(/\btype:\s*['"]([^'"]+)['"]/)?.[1];
    const req = block.match(/\brequired:\s*(true|false)/)?.[1];
    if (name && type && req) fields.push({ name, type, required: req === 'true', label: block.match(/\blabel:\s*['"]([^'"]+)['"]/)?.[1] ?? '' });
    i += block.length - 1;
  }
  return fields;
}

export function parseConnectorManifests(repoRoot = DEFAULT_REPO_ROOT) {
  const regText = readText(resolve(repoRoot, 'product/src/application/integration/connector-registry.ts'));
  const adsText = readText(resolve(repoRoot, 'product/src/application/integration/connector-registry-ads.ts'));
  const defaultComposedIds = extractQuotedList(regText.match(/DEFAULT_COMPOSED_CONNECTOR_IDS[\s\S]*?new Set\(\[([\s\S]*?)\]\)/)?.[1] ?? '');
  const manifests = [];
  for (const [sourceFile, text] of [['connector-registry.ts', regText], ['connector-registry-ads.ts', adsText]]) {
    for (const m of text.matchAll(/\bconnectorId:\s*['"]([^'"]+)['"]/g)) {
      const start = text.lastIndexOf('{', m.index);
      const block = start >= 0 ? extractBalancedBlock(text, start, '{', '}') : '';
      if (!block || !block.includes('providerId:')) continue;
      const fk = block.indexOf('fields:');
      const fb = fk >= 0 ? block.indexOf('[', fk) : -1;
      manifests.push({
        connectorId: m[1],
        providerId: block.match(/\bproviderId:\s*['"]([^'"]+)['"]/)?.[1] ?? '',
        displayName: block.match(/\bdisplayName:\s*['"]([^'"]+)['"]/)?.[1] ?? '',
        official: block.match(/\bofficial:\s*(true|false)/)?.[1] === 'true',
        authStrategies: extractQuotedList(block.match(/\bauthStrategies:\s*\[([\s\S]*?)\]/)?.[1] ?? ''),
        executionMechanisms: extractQuotedList(block.match(/\bexecutionMechanisms:\s*\[([\s\S]*?)\]/)?.[1] ?? ''),
        runtimeLocation: block.match(/\bruntimeLocation:\s*['"]([^'"]+)['"]/)?.[1] ?? 'server',
        connectEndpoint: block.match(/\bconnectEndpoint:\s*['"]([^'"]+)['"]/)?.[1] ?? null,
        productDestination: block.match(/\bproductDestination:\s*['"]([^'"]+)['"]/)?.[1] ?? '',
        officialAdminUrl: block.match(/\bofficialAdminUrl:\s*['"]([^'"]+)['"]/)?.[1] ?? '',
        implemented: block.match(/\bimplemented:\s*(true|false)/)?.[1] === 'true',
        syntheticVerified: block.match(/\bsyntheticVerified:\s*(true|false)/)?.[1] === 'true',
        liveVerified: block.match(/\bliveVerified:\s*(true|false)/)?.[1] === 'true',
        syncExecutable: block.match(/\bsyncExecutable:\s*(true|false)/)?.[1] === 'true',
        blockerClass: block.match(/\bblockerClass:\s*['"]([^'"]+)['"]/)?.[1] ?? '',
        lifecycleStage: block.match(/\blifecycleStage:\s*['"]([^'"]+)['"]/)?.[1] ?? '',
        fields: parseFieldBlocks(fb >= 0 ? extractBalancedBlock(block, fb, '[', ']') : '[]'),
        sourceFile,
      });
    }
  }
  return { defaultComposedIds, manifests };
}

export function parseBackendControllers(repoRoot = DEFAULT_REPO_ROOT) {
  const apiDir = resolve(repoRoot, 'product/src/api');
  const modText = readText(resolve(repoRoot, 'product/src/scripts/connectors.module.ts'));
  const composedMap = new Map();
  const compIdx = modText.indexOf('validateConnectorRegistryComposition(');
  if (compIdx >= 0) {
    const arrIdx = modText.indexOf('[', compIdx);
    const compBlock = arrIdx >= 0 ? extractBalancedBlock(modText, arrIdx, '[', ']') : '';
    for (const m of compBlock.matchAll(/connectEndpoint:\s*['"]([^'"]+)['"]/g)) {
      const entry = extractBalancedBlock(compBlock, compBlock.lastIndexOf('{', m.index), '{', '}');
      composedMap.set(m[1], {
        idConst: entry.match(/\bconnectorId:\s*([A-Z0-9_]+)/)?.[1] ?? '',
        providerId: entry.match(/\bproviderId:\s*['"]([^'"]+)['"]/)?.[1] ?? '',
        connectEndpoint: m[1],
      });
    }
  }
  const controllers = [];
  for (const name of readdirSync(apiDir).sort()) {
    if (name === 'universal-mcp.controller.ts') {
      const text = readText(resolve(apiDir, name));
      const prefix = text.match(/@Controller\(\s*['"]([^'"]+)['"]\s*\)/)?.[1];
      if (!prefix || !/@Post\(\s*['"]:connectorId\/connect['"]\s*\)/.test(text)) continue;
      const allowedFields = extractQuotedList(text.match(/CONNECT_ALLOWED_KEYS\s*=\s*new Set\(\[([\s\S]*?)\]\)/)?.[1] ?? '');
      const epPrefix = `/v1/${prefix.replace(/^\/+/, '')}/`;
      for (const ep of composedMap.keys()) {
        if (!ep.startsWith(epPrefix) || !ep.endsWith('/connect')) continue;
        controllers.push({
          file: name, connectEndpoint: ep,
          dtoType: text.match(/private\s+parseConnectBody\([^)]*\):\s*(Connect[A-Za-z0-9_]+)/)?.[1] ?? 'ConnectUniversalMcpInput',
          allowedFields, requiredFields: ['token'],
          hasRotate: false, hasRevoke: false, hasSync: false, hasCompanionIntake: false,
        });
      }
      continue;
    }
    if (!name.endsWith('-connector.controller.ts')) continue;
    const text = readText(resolve(apiDir, name));
    const prefix = text.match(/@Controller\(\s*['"]([^'"]+)['"]\s*\)/)?.[1];
    if (!prefix || !/@Post\(\s*['"]connect['"]\s*\)/.test(text)) continue;
    const pMatch = text.match(/\bprivate\s+parseConnectBody\s*\(/);
    const pBrace = pMatch ? text.indexOf('{', pMatch.index) : -1;
    const parseBody = pBrace >= 0 ? extractBalancedBlock(text, pBrace, '{', '}') : '';
    const reqSet = new Set();
    for (const m of parseBody.matchAll(/typeof\s+record\.([A-Za-z0-9_]+)\s*!==\s*['"]string['"]\s*\|\|\s*!record\.\1\.trim\(\)/g)) reqSet.add(m[1]);
    for (const m of parseBody.matchAll(/record\.([A-Za-z0-9_]+)\s*!==\s*['"][^'"]+['"]\s*&&\s*record\.\1\s*!==\s*['"][^'"]+['"]/g)) reqSet.add(m[1]);
    controllers.push({
      file: name,
      connectEndpoint: `/v1/${prefix.replace(/^\/+/, '')}/connect`,
      dtoType: text.match(/private\s+parseConnectBody\([^)]*\):\s*(Connect[A-Za-z0-9_]+)/)?.[1] ?? 'unknown',
      allowedFields: extractQuotedList(text.match(/CONNECT_ALLOWED_KEYS\s*=\s*new Set\(\[([\s\S]*?)\]\)/)?.[1] ?? ''),
      requiredFields: [...reqSet],
      hasRotate: /@Post\(\s*['"]:connectionId\/rotate['"]\s*\)/.test(text),
      hasRevoke: /@Post\(\s*['"]:connectionId\/revoke['"]\s*\)/.test(text),
      hasSync: /@Post\(\s*['"]:connectionId\/sync['"]\s*\)/.test(text),
      hasCompanionIntake: /@Post\(\s*['"]:connectionId\/companion-intake['"]\s*\)/.test(text),
    });
  }
  return { composedMap, controllers };
}

export function parseFrontendConnectWizard(repoRoot = DEFAULT_REPO_ROOT) {
  const wizardText = readText(resolve(repoRoot, 'frontend/src/modules/integrations/ConnectWizard.tsx'));
  const helpersText = readText(resolve(repoRoot, 'frontend/src/modules/integrations/connect-wizard-helpers.ts'));
  const catalogText = readText(resolve(repoRoot, 'frontend/src/modules/integrations/ProviderCatalog.tsx'));
  const idConsts = new Map([...wizardText.matchAll(/const\s+([A-Z0-9_]+_CONNECTOR_ID)\s*=\s*['"]([^'"]+)['"]/g)].map((m) => [m[1], m[2]]));
  const directSpecs = new Map();
  const mapIdx = wizardText.indexOf('DIRECT_CREDENTIAL_CONNECTORS');
  const openBrace = mapIdx >= 0 ? wizardText.indexOf('{', wizardText.indexOf('=', mapIdx)) : -1;
  const mapBlock = openBrace >= 0 ? extractBalancedBlock(wizardText, openBrace, '{', '}') : '';
  for (const m of mapBlock.matchAll(/\[([A-Z0-9_]+_CONNECTOR_ID)\]\s*:\s*\{/g)) {
    const cid = idConsts.get(m[1]);
    const entry = extractBalancedBlock(mapBlock, mapBlock.indexOf('{', m.index), '{', '}');
    if (!cid || !entry) continue;
    directSpecs.set(cid, {
      defaultEndpoint: entry.match(/\bdefaultEndpoint:\s*['"]([^'"]+)['"]/)?.[1] ?? '',
      requiredFields: extractQuotedList(entry.match(/\brequiredFields:\s*\[([\s\S]*?)\]/)?.[1] ?? ''),
      optionalSyntheticBaseUrl: entry.match(/\boptionalSyntheticBaseUrl:\s*(true|false)/)?.[1] === 'true',
    });
  }
  const fnIdx = helpersText.indexOf('resolveValidatedResourceId(');
  const fnBody = fnIdx >= 0 ? extractBalancedBlock(helpersText, helpersText.indexOf('{', fnIdx), '{', '}') : '';
  return {
    directSpecs,
    usesCatalogEndpoint: catalogText.includes("'/v1/integrations/catalog'"),
    supportsDynamicManifestFields: wizardText.includes('selectedConnector.fields') && wizardText.includes('selectedConnector.connectEndpoint'),
    validatedResourceFields: new Set([...fnBody.matchAll(/connection\.([A-Za-z0-9_]+)/g)].map((m) => m[1])),
  };
}

export function classifyConnectorOnboarding(manifest) {
  if (manifest.runtimeLocation === 'local-companion' || manifest.authStrategies.includes('unofficial-session')) {
    return {
      onboardingMode: 'workstation-companion',
      disclosure: 'Workstation Local Companion pairing (policy-restricted unofficial session; never stores personal password on server)',
      oauthRedirectRoadmap: false,
      companionRequired: true,
    };
  }
  const primaryAuth = manifest.authStrategies[0] ?? '';
  if (primaryAuth === 'oauth2-auth-code' || primaryAuth === 'oauth2-pkce') {
    return {
      onboardingMode: 'direct-token-paste-oauth-roadmap',
      disclosure: 'Direct OAuth/Page token paste via UI ConnectWizard today; browser OAuth redirect popup & auto-refresh on roadmap',
      oauthRedirectRoadmap: true,
      companionRequired: false,
    };
  }
  return {
    onboardingMode: 'direct-credential-paste',
    disclosure: 'Direct API key / Page token / System User token / MCP token / Service Account PEM paste via UI ConnectWizard',
    oauthRedirectRoadmap: false,
    companionRequired: false,
  };
}

export function verifyConnectorParity(repoRoot = DEFAULT_REPO_ROOT) {
  const { defaultComposedIds, manifests } = parseConnectorManifests(repoRoot);
  const { composedMap, controllers } = parseBackendControllers(repoRoot);
  const frontend = parseFrontendConnectWizard(repoRoot);
  const issues = [];
  if (!frontend.usesCatalogEndpoint) issues.push('Frontend ProviderCatalog.tsx does not query /v1/integrations/catalog');
  if (!frontend.supportsDynamicManifestFields) issues.push('Frontend ConnectWizard.tsx missing dynamic selectedConnector.fields / connectEndpoint path');
  if (manifests.length !== EXPECTED_CONNECTOR_COUNT) issues.push(`Expected ${EXPECTED_CONNECTOR_COUNT} manifests, found ${manifests.length}`);
  if (defaultComposedIds.length !== EXPECTED_CONNECTOR_COUNT) issues.push(`Expected ${EXPECTED_CONNECTOR_COUNT} DEFAULT_COMPOSED_CONNECTOR_IDS, found ${defaultComposedIds.length}`);
  if (composedMap.size !== EXPECTED_CONNECTOR_COUNT) issues.push(`Expected ${EXPECTED_CONNECTOR_COUNT} ConnectorsModule entries, found ${composedMap.size}`);

  const ctrlByEp = new Map(controllers.map((c) => [c.connectEndpoint, c]));
  const matched = new Set(), defaultSet = new Set(defaultComposedIds), connectors = [];
  for (const manifest of manifests) {
    const cid = manifest.connectorId, cIssues = [];
    if (!defaultSet.has(cid)) cIssues.push('missing from DEFAULT_COMPOSED_CONNECTOR_IDS');
    if (!manifest.connectEndpoint) cIssues.push('missing connectEndpoint in manifest');
    if (manifest.connectEndpoint && !composedMap.has(manifest.connectEndpoint)) cIssues.push(`connectEndpoint ${manifest.connectEndpoint} missing from ConnectorsModule`);
    const ctrl = manifest.connectEndpoint ? ctrlByEp.get(manifest.connectEndpoint) : undefined;
    if (!ctrl) cIssues.push(`no backend controller for ${manifest.connectEndpoint ?? 'null'}`);
    else {
      matched.add(ctrl.connectEndpoint);
      const allowedSet = new Set(ctrl.allowedFields);
      const uiMap = new Map(manifest.fields.map((f) => [f.name, f]));
      if (!ctrl.requiredFields.length) cIssues.push(`no required fields parsed from ${ctrl.file} parseConnectBody`);
      for (const f of manifest.fields) if (!allowedSet.has(f.name)) cIssues.push(`UI field "${f.name}" missing from backend CONNECT_ALLOWED_KEYS (${ctrl.file})`);
      for (const reqKey of ctrl.requiredFields) {
        const ui = uiMap.get(reqKey);
        if (!ui) cIssues.push(`backend required field "${reqKey}" missing from UI manifest`);
        else if (!ui.required) cIssues.push(`backend required field "${reqKey}" marked optional in UI manifest`);
      }
      const spec = frontend.directSpecs.get(cid);
      if (spec) {
        if (spec.defaultEndpoint !== ctrl.connectEndpoint) cIssues.push(`ConnectWizard endpoint "${spec.defaultEndpoint}" !== backend "${ctrl.connectEndpoint}"`);
        for (const rk of spec.requiredFields) if (!allowedSet.has(rk) || !uiMap.get(rk)?.required) cIssues.push(`ConnectWizard required field "${rk}" drifted`);
      }
      const primaryId = manifest.fields.find((f) => f.type === 'text' && f.required)?.name;
      if (primaryId && !frontend.validatedResourceFields.has(primaryId)) cIssues.push(`primary field "${primaryId}" missing from resolveValidatedResourceId()`);
    }
    for (const msg of cIssues) issues.push(`[${cid}] ${msg}`);
    connectors.push({
      connectorId: cid, providerId: manifest.providerId, displayName: manifest.displayName,
      connectEndpoint: manifest.connectEndpoint, controllerFile: ctrl?.file ?? null, dtoType: ctrl?.dtoType ?? null,
      uiFields: manifest.fields.map((f) => `${f.name}${f.required ? '*' : ''}`),
      backendAllowedFields: ctrl?.allowedFields ?? [], backendRequiredFields: ctrl?.requiredFields ?? [],
      productDestination: manifest.productDestination, ...classifyConnectorOnboarding(manifest),
      parityOk: cIssues.length === 0, issues: cIssues,
    });
  }
  for (const ctrl of controllers) if (!matched.has(ctrl.connectEndpoint)) issues.push(`Orphan controller without manifest: ${ctrl.file}`);
  return { ok: issues.length === 0 && connectors.length === EXPECTED_CONNECTOR_COUNT, expectedCount: EXPECTED_CONNECTOR_COUNT, discoveredCount: connectors.length, passedCount: connectors.filter((c) => c.parityOk).length, issues, connectors };
}

function isStrictBase6432(raw) {
  const s = typeof raw === 'string' ? raw.trim() : '';
  if (!BASE64_32_RE.test(s)) return false;
  const buf = Buffer.from(s, 'base64');
  return buf.length === 32 && buf.toString('base64') === s && buf.some((b) => b !== 0);
}
const isWeakSecret = (raw, minLen) => {
  const s = typeof raw === 'string' ? raw.trim() : '';
  return s.length < minLen || WEAK_SECRET_RE.test(s) || new Set(s).size < 8;
};
function validateUrlNoSecrets(raw, { allowLoopbackHttp }) {
  const s = typeof raw === 'string' ? raw.trim() : '';
  if (!s) return { ok: false, reason: 'missing' };
  let u; try { u = new URL(s); } catch { return { ok: false, reason: 'invalid URL format' }; }
  if (u.username || u.password || u.hash) return { ok: false, reason: 'must not contain credentials or fragment' };
  if (u.protocol === 'https:') return { ok: true };
  if (allowLoopbackHttp && u.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname)) return { ok: true };
  return { ok: false, reason: 'must use https:// origin in pilot/production mode' };
}

/** Validates live runtime env prerequisites fail-closed WITHOUT ever echoing secret values. */
export function checkLiveRuntimeEnv(env = process.env, options = {}) {
  const mode = (env.DEPLOYMENT_MODE ?? options.deploymentMode ?? 'production').trim().toLowerCase();
  const allowLoopback = Boolean(options.allowLoopbackIssuer) || mode === 'local' || mode === 'development';
  const checks = [], warnings = [];
  const rec = (key, satisfiedBy, ok, reason) => checks.push({ key, satisfiedBy, status: ok ? 'pass' : 'fail', reason });

  const dbRaw = (env.DATABASE_URL ?? '').trim();
  if (!dbRaw) rec('DATABASE_URL', null, false, 'DATABASE_URL is required');
  else {
    let dbOk = false, dbReason = 'valid PostgreSQL URI (redacted)';
    try {
      const u = new URL(dbRaw), dbName = decodeURIComponent(u.pathname.replace(/^\/+/, '')), port = u.port ? Number(u.port) : 5432;
      if (!['postgres:', 'postgresql:'].includes(u.protocol) || !u.hostname || !dbName) dbReason = 'must be postgres:// or postgresql:// with host and database name';
      else if (FORBIDDEN_CI_PORTS.has(port) || FORBIDDEN_CI_DBS.has(dbName.toLowerCase())) dbReason = 'refused shared CI PostgreSQL port/database';
      else dbOk = true;
    } catch { dbReason = 'malformed DATABASE_URL'; }
    rec('DATABASE_URL', dbOk ? 'DATABASE_URL' : null, dbOk, dbReason);
  }
  const authMode = (env.AUTH_MODE ?? '').trim().toLowerCase();
  rec('AUTH_MODE', authMode === 'oidc' ? 'AUTH_MODE' : null, authMode === 'oidc', authMode === 'oidc' ? 'AUTH_MODE=oidc' : 'AUTH_MODE must be "oidc"');

  const issKey = env.OIDC_ISSUER_URL?.trim() ? 'OIDC_ISSUER_URL' : env.OIDC_ISSUER?.trim() ? 'OIDC_ISSUER' : null;
  const issCheck = validateUrlNoSecrets(issKey ? env[issKey] : '', { allowLoopbackHttp: allowLoopback });
  rec('OIDC_ISSUER_URL', issCheck.ok ? issKey : null, issCheck.ok, issCheck.ok ? 'valid OIDC issuer URL' : `OIDC_ISSUER_URL / OIDC_ISSUER ${issCheck.reason}`);

  const cid = (env.OIDC_CLIENT_ID ?? '').trim();
  rec('OIDC_CLIENT_ID', CLIENT_ID_RE.test(cid) ? 'OIDC_CLIENT_ID' : null, CLIENT_ID_RE.test(cid), CLIENT_ID_RE.test(cid) ? 'valid client identifier' : 'OIDC_CLIENT_ID missing or invalid');

  const pkcePublic = (env.OIDC_CLIENT_AUTH_METHOD ?? '').trim().toLowerCase() === 'pkce-public';
  const secOk = pkcePublic || !isWeakSecret(env.OIDC_CLIENT_SECRET ?? '', 16);
  rec('OIDC_CLIENT_SECRET', secOk ? (pkcePublic ? 'OIDC_CLIENT_AUTH_METHOD=pkce-public' : 'OIDC_CLIENT_SECRET') : null, secOk, pkcePublic ? 'public PKCE client explicitly declared' : secOk ? 'configured (redacted)' : 'OIDC_CLIENT_SECRET missing or weak (min 16 high-entropy chars)');

  const encKey = env.CREDENTIAL_ENCRYPTION_KEY_BASE64?.trim() ? 'CREDENTIAL_ENCRYPTION_KEY_BASE64' : env.CREDENTIAL_CUSTODY_KEY?.trim() ? 'CREDENTIAL_CUSTODY_KEY' : env.PANCAKE_TOKEN_CUSTODY_KEY?.trim() ? 'PANCAKE_TOKEN_CUSTODY_KEY' : null;
  const encOk = encKey ? isStrictBase6432(env[encKey]) : false;
  rec('CREDENTIAL_ENCRYPTION_KEY_BASE64', encOk ? encKey : null, encOk, encOk ? 'valid 32-byte base64 AES-256-GCM key (redacted)' : 'missing or invalid 32-byte canonical base64 key (CREDENTIAL_ENCRYPTION_KEY_BASE64 / CREDENTIAL_CUSTODY_KEY)');

  const sessKey = env.SESSION_SECRET?.trim() ? 'SESSION_SECRET' : env.BROWSER_SESSION_ENCRYPTION_KEY?.trim() ? 'BROWSER_SESSION_ENCRYPTION_KEY' : null;
  const sessVal = sessKey ? env[sessKey] : '';
  const sessOk = sessKey === 'BROWSER_SESSION_ENCRYPTION_KEY' ? isStrictBase6432(sessVal) : (isStrictBase6432(sessVal) || !isWeakSecret(sessVal, 32));
  rec('SESSION_SECRET', sessOk ? sessKey : null, sessOk, sessOk ? 'valid high-entropy session secret (redacted)' : 'missing or weak SESSION_SECRET / BROWSER_SESSION_ENCRYPTION_KEY (min 32 chars or 32-byte base64)');

  const execMode = (env.PROVIDER_EXECUTION_MODE ?? '').trim().toLowerCase();
  rec('PROVIDER_EXECUTION_MODE', execMode === 'live' ? 'PROVIDER_EXECUTION_MODE' : null, execMode === 'live', execMode === 'live' ? 'PROVIDER_EXECUTION_MODE=live' : 'PROVIDER_EXECUTION_MODE must be "live"');

  for (const [k, badVal, msg] of [
    ['OIDC_FIXTURE_IDP', 'true', 'OIDC_FIXTURE_IDP=true is forbidden in live mode'],
    ['SOURCE_INTEGRATION_SYNTHETIC_ENABLED', 'true', 'SOURCE_INTEGRATION_SYNTHETIC_ENABLED=true forbidden in live mode'],
    ['EXTERNAL_OAUTH_FIXTURE_ENABLED', 'true', 'EXTERNAL_OAUTH_FIXTURE_ENABLED=true forbidden in live mode'],
    ['DEMO_WORKSPACES', 'true', 'DEMO_WORKSPACES=true is forbidden in live/production mode'],
    ['AUTH_DEV_UNSIGNED_TOKENS', 'true', 'AUTH_DEV_UNSIGNED_TOKENS=true is forbidden in live/production mode'],
  ]) if ((env[k] ?? '').trim().toLowerCase() === badVal) rec(k, k, false, msg);

  if (mode === 'production') {
    if ((env.COOKIE_SECURE ?? '').trim().toLowerCase() === 'false') rec('COOKIE_SECURE', 'COOKIE_SECURE', false, 'COOKIE_SECURE=false is forbidden in production');
    const pubUrl = (env.PUBLIC_BASE_URL ?? env.OIDC_REDIRECT_URI ?? '').trim();
    if (pubUrl) {
      const pubCheck = validateUrlNoSecrets(pubUrl, { allowLoopbackHttp: false });
      if (!pubCheck.ok) rec('PUBLIC_BASE_URL', 'PUBLIC_BASE_URL', false, `production public URL ${pubCheck.reason}`);
    } else warnings.push('PUBLIC_BASE_URL / OIDC_REDIRECT_URI unset (required by production-http-hardening when DEPLOYMENT_MODE=production)');
  }
  const failed = checks.filter((c) => c.status === 'fail');
  return { ok: failed.length === 0, deploymentMode: mode, passedCount: checks.length - failed.length, failedCount: failed.length, checks, missingOrInvalid: failed.map((c) => `${c.key}: ${c.reason}`), warnings };
}

function runCli() {
  const args = new Set(process.argv.slice(2));
  const parity = verifyConnectorParity(DEFAULT_REPO_ROOT);
  const envResult = args.has('--check-env') ? checkLiveRuntimeEnv(process.env) : null;
  const ok = parity.ok && (!envResult || envResult.ok);
  if (args.has('--json')) {
    console.log(JSON.stringify({ ok, parity, ...(envResult ? { liveRuntimeEnv: envResult } : {}) }, null, 2));
  } else {
    console.log(`Connector Parity Verification: ${parity.ok ? 'PASS' : 'FAIL'} (${parity.passedCount}/${parity.expectedCount} connectors)`);
    for (const c of parity.connectors) console.log(`  [${c.parityOk ? 'PASS' : 'FAIL'}] ${c.connectorId.padEnd(28)} ${c.connectEndpoint ?? 'null'} (${c.onboardingMode})`);
    if (parity.issues.length) { console.error('\nParity issues:'); for (const i of parity.issues) console.error(`  - ${i}`); }
    if (envResult) {
      console.log(`\nLive Runtime Env Pre-Flight: ${envResult.ok ? 'PASS' : 'FAIL'} (${envResult.passedCount}/${envResult.checks.length} checks)`);
      for (const c of envResult.checks) console.log(`  [${c.status.toUpperCase()}] ${c.key}: ${c.reason}`);
      for (const w of envResult.warnings) console.warn(`  [WARN] ${w}`);
    }
  }
  if (!ok) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) runCli();
