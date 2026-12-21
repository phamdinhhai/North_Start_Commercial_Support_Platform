import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const scriptsDir = dirname(fileURLToPath(import.meta.url));
const productRoot = resolve(scriptsDir, '..');
const repoRoot = resolve(productRoot, '..');
const prodDir = resolve(productRoot, 'infra', 'production');

const composePath = resolve(prodDir, 'docker-compose.production.yml');
const envExamplePath = resolve(prodDir, '.env.production.example');
const caddyfilePath = resolve(prodDir, 'Caddyfile');
const alertsPath = resolve(prodDir, 'prometheus-alerts.yml');
const dockerfilePath = resolve(prodDir, 'Dockerfile');
const initKcDbPath = resolve(prodDir, 'init-keycloak-db.sh');
const gitignorePath = resolve(repoRoot, '.gitignore');

function parseEnvFile(text) {
  const vars = new Map();
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    assert.ok(eq > 0, `Invalid env line: ${line}`);
    vars.set(line.slice(0, eq).trim(), line.slice(eq + 1).trim());
  }
  return vars;
}

describe('W5-3 production-infra validation baseline', () => {
  it('protects .env.production files in .gitignore while keeping .env.production.example tracked', () => {
    const gitignore = readFileSync(gitignorePath, 'utf8');
    assert.match(gitignore, /^\.env\.production$/m);
    assert.match(gitignore, /^!\.env\.production\.example$/m);
    assert.match(gitignore, /^product\/infra\/production\/\.env\.production$/m);
    assert.match(gitignore, /^!product\/infra\/production\/\.env\.production\.example$/m);

    const ignoredCheck = execFileSync(
      'git',
      ['check-ignore', 'product/infra/production/.env.production'],
      { cwd: repoRoot, encoding: 'utf8' },
    ).trim();
    assert.equal(ignoredCheck, 'product/infra/production/.env.production');
  });

  it('provides required production-infra baseline files and Dockerfile build stages', () => {
    for (const file of [composePath, envExamplePath, caddyfilePath, alertsPath, dockerfilePath, initKcDbPath]) {
      assert.ok(existsSync(file), `Missing expected baseline file: ${file}`);
    }

    const dockerfile = readFileSync(dockerfilePath, 'utf8');
    assert.match(dockerfile, /AS frontend-builder/);
    assert.match(dockerfile, /AS backend-builder/);
    assert.match(dockerfile, /AS prod-deps/);
    assert.match(dockerfile, /AS runtime/);
    assert.match(dockerfile, /COPY (?:--chown=1000:1000 )?product\/migrations \.\/migrations/);
    assert.match(dockerfile, /COPY (?:--chown=1000:1000 )?--from=frontend-builder \/build\/frontend\/dist \/workspace\/frontend\/dist/);
    assert.match(dockerfile, /USER 1000:1000/);
    assert.match(dockerfile, /WORKDIR \/workspace\/product/);
  });

  it('fails closed on NORTH_START_IMAGE and avoids stock node:22-alpine fallback', () => {
    const compose = readFileSync(composePath, 'utf8');
    assert.doesNotMatch(compose, /\$\{NORTH_START_IMAGE:-node:22-alpine\}/);
    assert.match(compose, /\$\{NORTH_START_IMAGE:\?/);
  });

  it('configures network segmentation with egress for api and sync-worker while keeping postgres and keycloak internal-only', () => {
    const compose = readFileSync(composePath, 'utf8');
    assert.match(compose, /networks:\r?\n  edge:\r?\n    driver: bridge\r?\n  egress:\r?\n    driver: bridge\r?\n  internal:\r?\n    driver: bridge\r?\n    internal: true/);

    const apiBlock = compose.split(/^  api:/m)[1].split(/^  sync-worker:/m)[0];
    const workerBlock = compose.split(/^  sync-worker:/m)[1].split(/^  postgres:/m)[0];
    const pgBlock = compose.split(/^  postgres:/m)[1].split(/^  keycloak:/m)[0];
    const kcBlock = compose.split(/^  keycloak:/m)[1].split(/^volumes:/m)[0];

    assert.match(apiBlock, /networks:\r?\n      - internal\r?\n      - egress/);
    assert.match(workerBlock, /networks:\r?\n      - internal\r?\n      - egress/);
    assert.match(pgBlock, /networks:\r?\n      - internal/);
    assert.doesNotMatch(pgBlock, /- egress|- edge/);
    assert.match(kcBlock, /networks:\r?\n      - internal/);
    assert.doesNotMatch(kcBlock, /- egress|- edge/);
  });

  it('uses Keycloak --import-realm (not --optimized on stock image) and initializes Keycloak DB via postgres initdb script', () => {
    const compose = readFileSync(composePath, 'utf8');
    const kcBlock = compose.split(/^  keycloak:/m)[1].split(/^volumes:/m)[0];
    assert.match(kcBlock, /- --import-realm/);
    assert.doesNotMatch(kcBlock, /- --optimized/);

    const pgBlock = compose.split(/^  postgres:/m)[1].split(/^  keycloak:/m)[0];
    assert.match(pgBlock, /\.\/init-keycloak-db\.sh:\/docker-entrypoint-initdb\.d\/01-init-keycloak-db\.sh:ro/);
    assert.match(pgBlock, /KC_DB_NAME:/);

    const initScript = readFileSync(initKcDbPath, 'utf8');
    assert.match(initScript, /CREATE ROLE/);
    assert.match(initScript, /CREATE DATABASE/);
    assert.match(initScript, /ON_ERROR_STOP=1/);
  });

  it('aligns .env.production.example with actual runtime env vars and contains no real secrets', () => {
    const envVars = parseEnvFile(readFileSync(envExamplePath, 'utf8'));

    for (const required of [
      'APP_DOMAIN',
      'IDP_DOMAIN',
      'ACME_EMAIL',
      'NORTH_START_IMAGE',
      'DEPLOYMENT_MODE',
      'PILOT_STORE_MODE',
      'PROVIDER_EXECUTION_MODE',
      'POSTGRES_DB',
      'POSTGRES_USER',
      'POSTGRES_PASSWORD',
      'DATABASE_URL',
      'KC_DB_NAME',
      'KC_DB_URL',
      'KC_DB_USERNAME',
      'KC_DB_PASSWORD',
      'KC_BOOTSTRAP_ADMIN_USERNAME',
      'KC_BOOTSTRAP_ADMIN_PASSWORD',
      'AUTH_MODE',
      'PUBLIC_BASE_URL',
      'OIDC_BROWSER_ENABLED',
      'OIDC_BROWSER_ORIGIN',
      'OIDC_ISSUER',
      'OIDC_AUDIENCE',
      'OIDC_JWKS_URI',
      'OIDC_AUTHORIZATION_ENDPOINT',
      'OIDC_TOKEN_ENDPOINT',
      'OIDC_CLIENT_ID',
      'CREDENTIAL_CUSTODY_KEYRING',
      'CONTENT_DIGEST_KEYS_JSON',
      'BROWSER_SESSION_ENCRYPTION_KEY',
    ]) {
      assert.ok(envVars.has(required), `Missing ${required} in .env.production.example`);
    }

    // No unconsumed / dead secret env vars
    for (const obsolete of [
      'CREDENTIAL_CUSTODY_MASTER_KEY',
      'CONTENT_DIGEST_KEY',
      'SESSION_SECRET',
      'OIDC_CLIENT_SECRET',
      'TRUST_PROXY',
    ]) {
      assert.ok(!envVars.has(obsolete), `Unexpected unused env var ${obsolete} in .env.production.example`);
    }

    // Secret placeholders must never contain real 32-byte base64 or hex secrets
    for (const secretKey of [
      'POSTGRES_PASSWORD',
      'KC_DB_PASSWORD',
      'KC_BOOTSTRAP_ADMIN_PASSWORD',
      'CREDENTIAL_CUSTODY_KEYRING',
      'CONTENT_DIGEST_KEYS_JSON',
      'BROWSER_SESSION_ENCRYPTION_KEY',
    ]) {
      assert.match(envVars.get(secretKey), /REPLACE_WITH_/, `${secretKey} must remain a REPLACE_WITH_* placeholder`);
    }

    // Production transport contract: API compose block and .env.production.example must expose HTTPS public origin
    const compose = readFileSync(composePath, 'utf8');
    const apiBlock = compose.split(/^  api:/m)[1].split(/^  sync-worker:/m)[0];
    assert.match(apiBlock, /PUBLIC_BASE_URL:\s*https:\/\/\$\{APP_DOMAIN:\?/);
    assert.match(apiBlock, /OIDC_BROWSER_ORIGIN:\s*https:\/\/\$\{APP_DOMAIN:\?/);
    assert.match(envVars.get('PUBLIC_BASE_URL'), /^https:\/\//);
    assert.equal(envVars.get('PUBLIC_BASE_URL'), envVars.get('OIDC_BROWSER_ORIGIN'));
  });

  it('keeps prometheus-alerts.yml runbook paths valid and does not reference non-existent /v1/ops/metrics', () => {
    const alerts = readFileSync(alertsPath, 'utf8');
    assert.doesNotMatch(alerts, /\/v1\/ops\/metrics/);
    assert.match(alerts, /http\.request/);
    assert.match(alerts, /metrics\.snapshot/);

    const runbookMatches = [...alerts.matchAll(/runbook:\s*"([^"]+)"/g)].map((m) => m[1]);
    assert.ok(runbookMatches.length >= 6, 'Expected runbook annotations on all alert rules');
    for (const ref of runbookMatches) {
      const [relPath] = ref.split('#');
      const absPath = resolve(repoRoot, relPath);
      assert.ok(existsSync(absPath), `Broken runbook reference in prometheus-alerts.yml: ${ref}`);
    }
  });

  it('passes docker compose config interpolation with .env.production.example when docker is available', (t) => {
    try {
      execFileSync('docker', ['compose', 'version'], { stdio: 'ignore' });
    } catch {
      t.skip('docker compose CLI not available in environment');
      return;
    }

    const rendered = execFileSync(
      'docker',
      ['compose', '--env-file', envExamplePath, '-f', composePath, '--profile', 'ops', 'config'],
      { cwd: prodDir, encoding: 'utf8' },
    );
    assert.match(rendered, /north-star-api/);
    assert.match(rendered, /north-star-migrate/);
    assert.match(rendered, /north-star-sync-worker/);
    assert.match(rendered, /north-star-keycloak-prod/);
  });
});
