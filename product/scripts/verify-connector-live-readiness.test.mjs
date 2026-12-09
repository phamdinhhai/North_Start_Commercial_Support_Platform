import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import {
  DEFAULT_REPO_ROOT,
  EXPECTED_CONNECTOR_COUNT,
  checkLiveRuntimeEnv,
  verifyConnectorParity,
} from './verify-connector-live-readiness.mjs';

const SYNTHETIC_AES_KEY = Buffer.from('0123456789abcdef0123456789abcdef', 'utf8').toString('base64');
const SYNTHETIC_ZERO_KEY = Buffer.alloc(32, 0).toString('base64');
const SYNTHETIC_DB_PASS = 'Sup3rS3cretPgPass_987654321!';
const SYNTHETIC_OIDC_SECRET = 'oidc_client_secret_9a8b7c6d5e4f3a2b';
const SYNTHETIC_SESSION_SECRET = 'session_secret_entropy_AbCdEfGhIjKlMnOpQrStUvWxYz012345';

function buildValidProductionEnv(overrides = {}) {
  return {
    DEPLOYMENT_MODE: 'production',
    DATABASE_URL: `postgresql://north_start:${SYNTHETIC_DB_PASS}@db.pilot.internal:5432/north_start_prod`,
    AUTH_MODE: 'oidc',
    OIDC_ISSUER_URL: 'https://idp.example.com/realms/north-start',
    OIDC_CLIENT_ID: 'north-start-web',
    OIDC_CLIENT_SECRET: SYNTHETIC_OIDC_SECRET,
    CREDENTIAL_ENCRYPTION_KEY_BASE64: SYNTHETIC_AES_KEY,
    SESSION_SECRET: SYNTHETIC_SESSION_SECRET,
    PROVIDER_EXECUTION_MODE: 'live',
    PUBLIC_BASE_URL: 'https://app.example.com',
    ...overrides,
  };
}

function assertZeroSecretLeak(result) {
  const serialized = JSON.stringify(result);
  for (const secret of [SYNTHETIC_DB_PASS, SYNTHETIC_OIDC_SECRET, SYNTHETIC_AES_KEY, SYNTHETIC_SESSION_SECRET]) {
    assert.equal(serialized.includes(secret), false, `Output leaked a secret value!`);
  }
}

test('real repository passes 14/14 connector UI <-> Backend contract parity', () => {
  const result = verifyConnectorParity(DEFAULT_REPO_ROOT);
  assert.equal(result.ok, true, `Expected parity PASS, got issues: ${result.issues.join('; ')}`);
  assert.equal(result.expectedCount, EXPECTED_CONNECTOR_COUNT);
  assert.equal(result.discoveredCount, 14);
  assert.equal(result.passedCount, 14);
  assert.deepEqual(result.issues, []);

  const byId = new Map(result.connectors.map((c) => [c.connectorId, c]));
  const expectedIds = [
    'pancake-page-token-api', 'pancake-remote-mcp', 'pancake-pos-api',
    'zalo-oa-oauth', 'zalo-personal-companion',
    'hubspot-oauth', 'hubspot-private-app',
    'meta-ads-oauth', 'meta-system-user-token', 'meta-lead-ads-oauth',
    'google-ads-oauth', 'google-ads-mcp', 'google-ads-service-account',
    'tiktok-ads-oauth',
  ];
  for (const id of expectedIds) {
    const entry = byId.get(id);
    assert.ok(entry, `Missing connector ${id}`);
    assert.equal(entry.parityOk, true, `Connector ${id} failed parity`);
    assert.ok(entry.connectEndpoint?.startsWith('/v1/integrations/'), `Invalid endpoint for ${id}`);
    assert.ok(entry.dtoType?.startsWith('Connect'), `Expected Connect* DTO for ${id}, got ${entry.dtoType}`);
    assert.ok(entry.backendRequiredFields.length >= 2, `Expected >=2 required fields for ${id}`);
  }

  assert.equal(byId.get('zalo-personal-companion').onboardingMode, 'workstation-companion');
  assert.equal(byId.get('zalo-personal-companion').companionRequired, true);
  assert.equal(byId.get('meta-ads-oauth').onboardingMode, 'direct-token-paste-oauth-roadmap');
  assert.equal(byId.get('meta-ads-oauth').oauthRedirectRoadmap, true);
  assert.equal(byId.get('google-ads-mcp').onboardingMode, 'direct-credential-paste');
  assert.equal(byId.get('pancake-page-token-api').onboardingMode, 'direct-credential-paste');
});

test('verifyConnectorParity detects silent UI <-> Backend DTO field drift', () => {
  const tmpRoot = mkdtempSync(join(tmpdir(), 'ns-connector-parity-'));
  try {
    const relPaths = [
      'product/src/application/integration/connector-registry.ts',
      'product/src/application/integration/connector-registry-ads.ts',
      'product/src/scripts/connectors.module.ts',
      'frontend/src/modules/integrations/ConnectWizard.tsx',
      'frontend/src/modules/integrations/connect-wizard-helpers.ts',
      'frontend/src/modules/integrations/ProviderCatalog.tsx',
    ];
    for (const rel of relPaths) {
      const dst = resolve(tmpRoot, rel);
      mkdirSync(resolve(dst, '..'), { recursive: true });
      cpSync(resolve(DEFAULT_REPO_ROOT, rel), dst);
    }
    cpSync(resolve(DEFAULT_REPO_ROOT, 'product/src/api'), resolve(tmpRoot, 'product/src/api'), { recursive: true });

    const posCtrl = resolve(tmpRoot, 'product/src/api/pancake-pos-connector.controller.ts');
    writeFileSync(posCtrl, readFileSync(posCtrl, 'utf8').replace("'posApiKey'", "'shopApiKey'"), 'utf8');

    const drifted = verifyConnectorParity(tmpRoot);
    assert.equal(drifted.ok, false);
    assert.ok(drifted.issues.some((msg) => msg.includes('[pancake-pos-api]') && msg.includes('posApiKey')));
  } finally {
    rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('checkLiveRuntimeEnv passes on valid synthetic production env with zero secret echo', () => {
  const result = checkLiveRuntimeEnv(buildValidProductionEnv());
  assert.equal(result.ok, true, `Unexpected failures: ${result.missingOrInvalid.join('; ')}`);
  assert.equal(result.failedCount, 0);
  assert.equal(result.warnings.length, 0);
  assertZeroSecretLeak(result);
});

test('checkLiveRuntimeEnv supports canonical codebase env aliases and local PKCE mode', () => {
  const result = checkLiveRuntimeEnv({
    DEPLOYMENT_MODE: 'local',
    DATABASE_URL: `postgresql://north_start:${SYNTHETIC_DB_PASS}@127.0.0.1:55460/north_start_op`,
    AUTH_MODE: 'oidc',
    OIDC_ISSUER: 'http://127.0.0.1:8081/realms/north-start',
    OIDC_CLIENT_ID: 'north-start-web',
    OIDC_CLIENT_AUTH_METHOD: 'pkce-public',
    CREDENTIAL_CUSTODY_KEY: SYNTHETIC_AES_KEY,
    BROWSER_SESSION_ENCRYPTION_KEY: SYNTHETIC_AES_KEY,
    PROVIDER_EXECUTION_MODE: 'live',
  });
  assert.equal(result.ok, true, `Unexpected failures: ${result.missingOrInvalid.join('; ')}`);
  assertZeroSecretLeak(result);
});

test('checkLiveRuntimeEnv fails closed on empty env and weak/malformed secrets', () => {
  const empty = checkLiveRuntimeEnv({});
  assert.equal(empty.ok, false);
  for (const key of [
    'DATABASE_URL', 'AUTH_MODE', 'OIDC_ISSUER_URL', 'OIDC_CLIENT_ID',
    'OIDC_CLIENT_SECRET', 'CREDENTIAL_ENCRYPTION_KEY_BASE64', 'SESSION_SECRET', 'PROVIDER_EXECUTION_MODE',
  ]) {
    assert.ok(empty.checks.some((c) => c.key === key && c.status === 'fail'), `Expected ${key} to fail`);
  }

  const weak = checkLiveRuntimeEnv(buildValidProductionEnv({
    DATABASE_URL: 'postgresql://user:pass@127.0.0.1:55432/north_start_ci',
    OIDC_ISSUER_URL: 'http://idp.example.com/realms/north-start',
    OIDC_CLIENT_SECRET: 'changeme1234567890',
    CREDENTIAL_ENCRYPTION_KEY_BASE64: SYNTHETIC_ZERO_KEY,
    SESSION_SECRET: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    PROVIDER_EXECUTION_MODE: 'synthetic',
  }));
  assert.equal(weak.ok, false);
  assert.ok(weak.failedCount >= 6);
  assertZeroSecretLeak(weak);
});

test('checkLiveRuntimeEnv rejects forbidden mixed fixture/insecure production flags without leaking secrets', () => {
  const mixed = checkLiveRuntimeEnv(buildValidProductionEnv({
    OIDC_FIXTURE_IDP: 'true',
    SOURCE_INTEGRATION_SYNTHETIC_ENABLED: 'true',
    DEMO_WORKSPACES: 'true',
    AUTH_DEV_UNSIGNED_TOKENS: 'true',
    COOKIE_SECURE: 'false',
    PUBLIC_BASE_URL: 'http://app.example.com',
  }));
  assert.equal(mixed.ok, false);
  for (const key of ['OIDC_FIXTURE_IDP', 'SOURCE_INTEGRATION_SYNTHETIC_ENABLED', 'DEMO_WORKSPACES', 'AUTH_DEV_UNSIGNED_TOKENS', 'COOKIE_SECURE', 'PUBLIC_BASE_URL']) {
    assert.ok(mixed.checks.some((c) => c.key === key && c.status === 'fail'), `Expected ${key} to fail closed`);
  }
  assertZeroSecretLeak(mixed);
});
