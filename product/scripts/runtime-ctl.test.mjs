import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildLocalEnvTemplate,
  buildRuntimeStatus,
  generateBase64Key32,
  isStrictBase64Key32,
  parseEnvFile,
  redactEnvForOutput,
  resolveRuntimePrerequisites,
  sanitizeText,
  validateDatabaseTarget,
} from './runtime-ctl.mjs';

test('validateDatabaseTarget rejects shared PostgreSQL port 55432 via URL and env vars without leaking password', () => {
  const secretPass = 'SuperSecretPgPass99!';
  const byUrl = validateDatabaseTarget(`postgres://north_start:${secretPass}@127.0.0.1:55432/north_start_op`);
  assert.equal(byUrl.ok, false);
  assert.equal(byUrl.code, 'FORBIDDEN_SHARED_POSTGRES_PORT');
  assert.equal(JSON.stringify(byUrl).includes(secretPass), false);

  const byEnv = validateDatabaseTarget({
    POSTGRES_HOST: '127.0.0.1',
    POSTGRES_PORT: '55432',
    POSTGRES_DB: 'north_start_op',
    POSTGRES_USER: 'north_start',
    POSTGRES_PASSWORD: secretPass,
  });
  assert.equal(byEnv.ok, false);
  assert.equal(byEnv.code, 'FORBIDDEN_SHARED_POSTGRES_PORT');
  assert.equal(JSON.stringify(byEnv).includes(secretPass), false);
});

test('validateDatabaseTarget rejects north_start_ci database (case-insensitive)', () => {
  const byUrl = validateDatabaseTarget('postgresql://ci_user:ci_pass@127.0.0.1:55460/north_start_ci');
  assert.equal(byUrl.ok, false);
  assert.equal(byUrl.code, 'FORBIDDEN_CI_DATABASE');
  assert.equal(JSON.stringify(byUrl).includes('ci_pass'), false);

  const byEnv = validateDatabaseTarget({
    POSTGRES_HOST: '127.0.0.1',
    POSTGRES_PORT: '55460',
    POSTGRES_DB: 'NORTH_START_CI',
  });
  assert.equal(byEnv.ok, false);
  assert.equal(byEnv.code, 'FORBIDDEN_CI_DATABASE');
});

test('validateDatabaseTarget rejects missing or malformed database configuration', () => {
  assert.equal(validateDatabaseTarget({}).code, 'MISSING_DATABASE_CONFIG');
  assert.equal(validateDatabaseTarget('http://127.0.0.1:55460/north_start_op').code, 'INVALID_DATABASE_URL');
  assert.equal(validateDatabaseTarget('not-a-url').code, 'INVALID_DATABASE_URL');
});

test('validateDatabaseTarget accepts isolated 127.0.0.1:55460/north_start_op and sanitizes credentials', () => {
  const byUrl = validateDatabaseTarget('postgres://north_start:LocalOnlySecret!@127.0.0.1:55460/north_start_op');
  assert.equal(byUrl.ok, true);
  assert.equal(byUrl.host, '127.0.0.1');
  assert.equal(byUrl.port, 55460);
  assert.equal(byUrl.database, 'north_start_op');
  assert.equal(byUrl.sanitizedTarget, 'postgres://127.0.0.1:55460/north_start_op');
  assert.equal(JSON.stringify(byUrl).includes('LocalOnlySecret!'), false);

  const byEnv = validateDatabaseTarget({
    POSTGRES_HOST: '127.0.0.1',
    POSTGRES_PORT: '55460',
    POSTGRES_DB: 'north_start_op',
    POSTGRES_USER: 'north_start',
  });
  assert.equal(byEnv.ok, true);
  assert.equal(byEnv.sanitizedTarget, 'postgres://127.0.0.1:55460/north_start_op');
});

test('redactEnvForOutput and sanitizeText strip passwords, custody keys, session keys, and tokens', () => {
  const custodyKey = generateBase64Key32();
  const sessionKey = generateBase64Key32();
  const jwt1 = 'eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJ1c2VyLTEyMyJ9.c2lnbmF0dXJlMTIzNDU';
  const jwt2 = 'eyJhbGciOiJFUzI1NiJ9.eyJzdWIiOiJ1c2VyLTQ1NiJ9.c2lnbmF0dXJlNjc4OTA';
  const dbPass = 'UltraSecretDbPass_2026!';

  const redacted = redactEnvForOutput({
    PORT: '3000',
    DEPLOYMENT_MODE: 'local',
    DATABASE_URL: `postgres://north_start:${dbPass}@127.0.0.1:55460/north_start_op`,
    TEST_DATABASE_URL: `postgres://ci:${dbPass}@127.0.0.1:55432/north_start_ci`,
    POSTGRES_PASSWORD: dbPass,
    CREDENTIAL_CUSTODY_KEY: custodyKey,
    BROWSER_SESSION_ENCRYPTION_KEY: sessionKey,
    BOOTSTRAP_TOKEN: 'boot-tok-999',
    OIDC_CLIENT_SECRET: 'client-sec-888',
    CONTENT_DIGEST_KEYS_JSON: '[{"workspaceId":"ws","activeKid":"k1","keys":[{"kid":"k1","secretBase64":"abc"}]}]',
    UNEXPECTED_KEY_VALUE: generateBase64Key32(),
    FIRST_JWT: jwt1,
    SECOND_JWT: jwt2,
    EMBEDDED_CONN: `postgres://admin:${dbPass}@127.0.0.1:55460/north_start_op`,
  });

  const serialized = JSON.stringify(redacted);
  for (const leak of [dbPass, custodyKey, sessionKey, 'boot-tok-999', 'client-sec-888', jwt1, jwt2]) {
    assert.equal(serialized.includes(leak), false, `Output leaked secret: ${leak}`);
  }
  assert.equal(redacted.PORT, '3000');
  assert.equal(redacted.DATABASE_URL, 'postgres://127.0.0.1:55460/north_start_op');
  assert.equal(redacted.TEST_DATABASE_URL, '[REDACTED_URL]');
  assert.equal(redacted.CREDENTIAL_CUSTODY_KEY, '[REDACTED]');
  assert.equal(redacted.BROWSER_SESSION_ENCRYPTION_KEY, '[REDACTED]');
  assert.equal(redacted.FIRST_JWT, '[REDACTED]');
  assert.equal(redacted.SECOND_JWT, '[REDACTED]');
  assert.equal(redacted.EMBEDDED_CONN, 'postgres://[REDACTED]@127.0.0.1:55460/north_start_op');

  const sanitizedErr = sanitizeText(`connect failed for postgres://u:${dbPass}@127.0.0.1:55460/db with Bearer tok_abc123`);
  assert.equal(sanitizedErr.includes(dbPass), false);
  assert.equal(sanitizedErr.includes('tok_abc123'), false);
});

test('parseEnvFile parses comments, exports, quotes, and base64 values with trailing equals', () => {
  const key = generateBase64Key32();
  const parsed = parseEnvFile([
    '# Header comment',
    '',
    'PORT=3000 # runtime port',
    'export DEPLOYMENT_MODE="local"',
    "OIDC_ISSUER='http://127.0.0.1:8081/realms/north-start'",
    `CREDENTIAL_CUSTODY_KEY=${key}`,
    'INVALID LINE WITHOUT EQUALS',
    '123_BAD_KEY=ignored',
  ].join('\r\n'));

  assert.equal(parsed.PORT, '3000');
  assert.equal(parsed.DEPLOYMENT_MODE, 'local');
  assert.equal(parsed.OIDC_ISSUER, 'http://127.0.0.1:8081/realms/north-start');
  assert.equal(parsed.CREDENTIAL_CUSTODY_KEY, key);
  assert.equal(parsed['123_BAD_KEY'], undefined);
});

test('strict 32-byte base64 key generator and validator match backend custody rules', () => {
  for (let i = 0; i < 5; i++) {
    const key = generateBase64Key32();
    assert.match(key, /^[A-Za-z0-9+/]{43}=$/u);
    assert.equal(Buffer.from(key, 'base64').length, 32);
    assert.equal(isStrictBase64Key32(key), true);
  }
  assert.equal(isStrictBase64Key32(''), false);
  assert.equal(isStrictBase64Key32('short-key'), false);
  assert.equal(isStrictBase64Key32(Buffer.alloc(31, 1).toString('base64')), false);
  assert.equal(isStrictBase64Key32(Buffer.alloc(33, 1).toString('base64')), false);
  assert.equal(isStrictBase64Key32('a'.repeat(64)), false);
});

test('buildLocalEnvTemplate generates valid 32-byte keys and preserves caller-supplied valid keys', () => {
  const generatedText = buildLocalEnvTemplate({}, {});
  const generated = parseEnvFile(generatedText);
  assert.equal(generated.PORT, '3000');
  assert.equal(generated.DEPLOYMENT_MODE, 'local');
  assert.equal(generated.AUTH_MODE, 'oidc');
  assert.equal(generated.POSTGRES_PORT, '55460');
  assert.equal(generated.POSTGRES_DB, 'north_start_op');
  assert.equal(isStrictBase64Key32(generated.CREDENTIAL_CUSTODY_KEY), true);
  assert.equal(isStrictBase64Key32(generated.BROWSER_SESSION_ENCRYPTION_KEY), true);

  const customCustody = generateBase64Key32();
  const preserved = parseEnvFile(buildLocalEnvTemplate({}, { CREDENTIAL_CUSTODY_KEY: customCustody }));
  assert.equal(preserved.CREDENTIAL_CUSTODY_KEY, customCustody);
});

test('resolveRuntimePrerequisites reports all missing artifacts, DB errors, and unreachable services', () => {
  const result = resolveRuntimePrerequisites({
    backendEntryExists: false,
    buildIdentityExists: false,
    migrateEntryExists: false,
    frontendIndexExists: false,
    databaseTarget: validateDatabaseTarget('postgres://u:p@127.0.0.1:55432/north_start_op'),
    postgresReachable: false,
    keycloakDiscoveryOk: false,
    postgresContainerRunning: false,
    keycloakContainerRunning: false,
    hasCustodyKey: false,
    hasSessionKey: false,
  });
  assert.equal(result.ready, false);
  assert.ok(result.missing.some((m) => m.includes('dist/main.js')));
  assert.ok(result.missing.some((m) => m.includes('build-identity.json')));
  assert.ok(result.missing.some((m) => m.includes('migrate.js')));
  assert.ok(result.missing.some((m) => m.includes('frontend/dist/index.html')));
  assert.ok(result.missing.some((m) => m.includes('55432')));
  assert.ok(result.missing.some((m) => m.includes('Keycloak OIDC discovery')));
  assert.ok(result.missing.some((m) => m.includes('CREDENTIAL_CUSTODY_KEY')));
  assert.ok(result.warnings.some((w) => w.includes('ns-op-pg-55460')));
  assert.ok(result.warnings.some((w) => w.includes('ns-op-kc-keycloak-1')));
});

test('buildRuntimeStatus produces secret-free summary and detects SHA mismatch or endpoint failure', () => {
  const custodyKey = generateBase64Key32();
  const sessionKey = generateBase64Key32();
  const secretPass = 'NeverPrintMe_42!';
  const headSha = '4695b37000000000000000000000000000000000';
  const baseSnapshot = {
    checkedAt: '2026-12-07T12:00:00.000Z',
    sourceSha: headSha,
    buildIdentity: { version: '0.1.0', buildSha: headSha, builtAt: '2026-12-07T11:59:00.000Z', source: 'build-artifact' },
    env: {
      PORT: '3000',
      DEPLOYMENT_MODE: 'local',
      PILOT_STORE_MODE: 'postgres',
      PROVIDER_EXECUTION_MODE: 'live',
      AUTH_MODE: 'oidc',
      OIDC_ISSUER: 'http://127.0.0.1:8081/realms/north-start',
      DATABASE_URL: `postgres://north_start:${secretPass}@127.0.0.1:55460/north_start_op`,
      CREDENTIAL_CUSTODY_KEY: custodyKey,
      BROWSER_SESSION_ENCRYPTION_KEY: sessionKey,
    },
    artifacts: {
      backendEntryExists: true,
      buildIdentityExists: true,
      migrateEntryExists: true,
      frontendIndexExists: true,
      frontendMtimeIso: '2026-12-07T11:58:00.000Z',
      frontendSizeBytes: 512,
    },
    database: { reachable: true, migrationCount: 40, latestMigration: '040_connector_credentials' },
    containers: { postgres: true, keycloak: true },
    keycloak: { discoveryOk: true, status: 200 },
    process: { pid: 12345, running: true, port: 3000, listening: true, startedAt: '2026-12-07T11:59:30.000Z' },
    endpoints: {
      healthReady: { ok: true, status: 200, path: '/health/readiness' },
      appShell: { ok: true, status: 200, path: '/v1/app/' },
      session: { ok: true, status: 200, path: '/v1/auth/session' },
    },
    session: {
      runtime: { deploymentMode: 'development', authMode: 'oidc-fixture', providerExecutionMode: 'live', dataClassification: 'real', buildSha: '4695b3700000' },
    },
  };

  const healthy = buildRuntimeStatus(baseSnapshot);
  assert.equal(healthy.overallReady, true);
  assert.equal(healthy.backendArtifact.matchesHead, true);
  assert.equal(healthy.credentialCustodyMode, 'postgres-aes-256-gcm');
  assert.equal(healthy.browserSessionCustodyMode, 'postgres-aes-256-gcm');
  assert.equal(healthy.dbSchema.latestMigration, '040_connector_credentials');
  assert.equal(healthy.missingPrerequisites.length, 0);
  const json = JSON.stringify(healthy);
  assert.equal(json.includes(secretPass), false);
  assert.equal(json.includes(custodyKey), false);
  assert.equal(json.includes(sessionKey), false);

  const staleSha = buildRuntimeStatus({
    ...baseSnapshot,
    buildIdentity: { ...baseSnapshot.buildIdentity, buildSha: 'deadbeef00000000000000000000000000000000' },
  });
  assert.equal(staleSha.backendArtifact.matchesHead, false);
  assert.equal(staleSha.overallReady, false);

  const missingApp = buildRuntimeStatus({
    ...baseSnapshot,
    endpoints: { ...baseSnapshot.endpoints, appShell: { ok: false, status: 404, path: '/v1/app/' } },
  });
  assert.equal(missingApp.overallReady, false);
});
