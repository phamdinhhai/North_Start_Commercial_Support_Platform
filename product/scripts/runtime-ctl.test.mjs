import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildLocalEnvTemplate,
  buildRuntimeStatus,
  generateBase64Key32,
  generateContentDigestKeysJson,
  isStrictBase64Key32,
  isValidContentDigestKeysJson,
  parseEnvFile,
  redactEnvForOutput,
  resolveRuntimePrerequisites,
  runFailFastRebuild,
  sanitizeText,
  validateDatabaseTarget,
} from './runtime-ctl.mjs';

test('validateDatabaseTarget rejects shared PostgreSQL ports 55432 and 55445 without leaking password', () => {
  const secretPass = 'SuperSecretPgPass99!';
  for (const forbiddenPort of [55432, 55445]) {
    const byUrl = validateDatabaseTarget(`postgres://north_start:${secretPass}@127.0.0.1:${forbiddenPort}/north_start_op`);
    assert.equal(byUrl.ok, false);
    assert.equal(byUrl.code, 'FORBIDDEN_SHARED_POSTGRES_PORT');
    assert.equal(JSON.stringify(byUrl).includes(secretPass), false);

    const byEnv = validateDatabaseTarget({
      POSTGRES_HOST: '127.0.0.1',
      POSTGRES_PORT: String(forbiddenPort),
      POSTGRES_DB: 'north_start_op',
      POSTGRES_USER: 'north_start',
      POSTGRES_PASSWORD: secretPass,
    });
    assert.equal(byEnv.ok, false);
    assert.equal(byEnv.code, 'FORBIDDEN_SHARED_POSTGRES_PORT');
    assert.equal(JSON.stringify(byEnv).includes(secretPass), false);
  }
});

test('validateDatabaseTarget rejects north_start_ci and enforces positive DB ownership or explicit RUNTIME_ALLOWED_DB_NAME', () => {
  const ciByUrl = validateDatabaseTarget('postgresql://ci_user:ci_pass@127.0.0.1:55460/north_start_ci');
  assert.equal(ciByUrl.ok, false);
  assert.equal(ciByUrl.code, 'FORBIDDEN_CI_DATABASE');
  assert.equal(JSON.stringify(ciByUrl).includes('ci_pass'), false);

  const unrecognized = validateDatabaseTarget('postgresql://u:p@127.0.0.1:55460/other_project_db');
  assert.equal(unrecognized.ok, false);
  assert.equal(unrecognized.code, 'UNRECOGNIZED_DATABASE_TARGET');

  const wrongPort = validateDatabaseTarget('postgresql://u:p@127.0.0.1:5432/north_start_op');
  assert.equal(wrongPort.ok, false);
  assert.equal(wrongPort.code, 'UNRECOGNIZED_DATABASE_TARGET');

  const allowlisted = validateDatabaseTarget({
    DATABASE_URL: 'postgresql://u:p@127.0.0.1:55461/north_start_stage',
    RUNTIME_ALLOWED_DB_NAME: 'north_start_stage',
  });
  assert.equal(allowlisted.ok, true);
  assert.equal(allowlisted.sanitizedTarget, 'postgres://127.0.0.1:55461/north_start_stage');

  const allowlistedCiStillDenied = validateDatabaseTarget({
    DATABASE_URL: 'postgresql://u:p@127.0.0.1:55460/north_start_ci',
    RUNTIME_ALLOWED_DB_NAME: 'north_start_ci',
  });
  assert.equal(allowlistedCiStillDenied.ok, false);
  assert.equal(allowlistedCiStillDenied.code, 'FORBIDDEN_CI_DATABASE');
});

test('validateDatabaseTarget rejects missing or malformed database configuration and accepts 127.0.0.1:55460/north_start_op', () => {
  assert.equal(validateDatabaseTarget({}).code, 'MISSING_DATABASE_CONFIG');
  assert.equal(validateDatabaseTarget('http://127.0.0.1:55460/north_start_op').code, 'INVALID_DATABASE_URL');
  assert.equal(validateDatabaseTarget('not-a-url').code, 'INVALID_DATABASE_URL');

  const byUrl = validateDatabaseTarget('postgres://north_start:LocalOnlySecret!@127.0.0.1:55460/north_start_op');
  assert.equal(byUrl.ok, true);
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

test('redactEnvForOutput and sanitizeText strip passwords, custody keys, session keys, digest keys, and tokens', () => {
  const custodyKey = generateBase64Key32();
  const sessionKey = generateBase64Key32();
  const digestKeys = generateContentDigestKeysJson();
  const jwt1 = 'eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJ1c2VyLTEyMyJ9.c2lnbmF0dXJlMTIzNDU';
  const dbPass = 'UltraSecretDbPass_2026!';

  const redacted = redactEnvForOutput({
    PORT: '3000',
    DEPLOYMENT_MODE: 'local',
    DATABASE_URL: `postgres://north_start:${dbPass}@127.0.0.1:55460/north_start_op`,
    TEST_DATABASE_URL: `postgres://ci:${dbPass}@127.0.0.1:55432/north_start_ci`,
    POSTGRES_PASSWORD: dbPass,
    CREDENTIAL_CUSTODY_KEY: custodyKey,
    BROWSER_SESSION_ENCRYPTION_KEY: sessionKey,
    CONTENT_DIGEST_KEYS_JSON: digestKeys,
    FIRST_JWT: jwt1,
    EMBEDDED_CONN: `postgres://admin:${dbPass}@127.0.0.1:55460/north_start_op`,
  });

  const serialized = JSON.stringify(redacted);
  for (const leak of [dbPass, custodyKey, sessionKey, digestKeys, jwt1]) {
    assert.equal(serialized.includes(leak), false, `Output leaked secret: ${leak}`);
  }
  assert.equal(redacted.DATABASE_URL, 'postgres://127.0.0.1:55460/north_start_op');
  assert.equal(redacted.TEST_DATABASE_URL, '[REDACTED_URL]');
  assert.equal(redacted.CONTENT_DIGEST_KEYS_JSON, '[REDACTED]');

  const sanitizedErr = sanitizeText(`connect failed for postgres://u:${dbPass}@127.0.0.1:55460/db with Bearer tok_abc123`);
  assert.equal(sanitizedErr.includes(dbPass), false);
  assert.equal(sanitizedErr.includes('tok_abc123'), false);
});

test('parseEnvFile parses comments, exports, quotes, JSON values, and base64 values', () => {
  const key = generateBase64Key32();
  const digest = generateContentDigestKeysJson();
  const parsed = parseEnvFile([
    '# Header comment',
    'PORT=3000 # runtime port',
    'export DEPLOYMENT_MODE="local"',
    `CREDENTIAL_CUSTODY_KEY=${key}`,
    `CONTENT_DIGEST_KEYS_JSON=${digest}`,
  ].join('\r\n'));

  assert.equal(parsed.PORT, '3000');
  assert.equal(parsed.DEPLOYMENT_MODE, 'local');
  assert.equal(parsed.CREDENTIAL_CUSTODY_KEY, key);
  assert.equal(parsed.CONTENT_DIGEST_KEYS_JSON, digest);
});

test('buildLocalEnvTemplate generates durable CONTENT_DIGEST_KEYS_JSON (not ephemeral) and NEVER overwrites existing valid keys (§3.2–3.3)', () => {
  const generatedText = buildLocalEnvTemplate({}, {});
  assert.equal(parseEnvFile(generatedText).PROVIDER_EXECUTION_MODE, 'disabled');
  assert.equal(generatedText.includes('CONTENT_DIGEST_EPHEMERAL'), false);
  const generated = parseEnvFile(generatedText);
  assert.equal(isStrictBase64Key32(generated.CREDENTIAL_CUSTODY_KEY), true);
  assert.equal(isStrictBase64Key32(generated.BROWSER_SESSION_ENCRYPTION_KEY), true);
  assert.equal(isValidContentDigestKeysJson(generated.CONTENT_DIGEST_KEYS_JSON), true);
  const parsedDigest = JSON.parse(generated.CONTENT_DIGEST_KEYS_JSON);
  assert.equal(parsedDigest[0].workspaceId, 'ws-pilot-owner');
  assert.equal(parsedDigest[0].activeKid, 'k1');

  // Existing valid keys in runtime.env MUST never be overwritten even if processEnv differs
  const existingCustody = generateBase64Key32();
  const existingSession = generateBase64Key32();
  const existingDigest = generateContentDigestKeysJson();
  const preserved = parseEnvFile(buildLocalEnvTemplate(
    {
      CREDENTIAL_CUSTODY_KEY: existingCustody,
      BROWSER_SESSION_ENCRYPTION_KEY: existingSession,
      CONTENT_DIGEST_KEYS_JSON: existingDigest,
    },
    {
      CREDENTIAL_CUSTODY_KEY: generateBase64Key32(),
      BROWSER_SESSION_ENCRYPTION_KEY: generateBase64Key32(),
      CONTENT_DIGEST_KEYS_JSON: generateContentDigestKeysJson(),
    },
  ));
  assert.equal(preserved.CREDENTIAL_CUSTODY_KEY, existingCustody);
  assert.equal(preserved.BROWSER_SESSION_ENCRYPTION_KEY, existingSession);
  assert.equal(preserved.CONTENT_DIGEST_KEYS_JSON, existingDigest);
});

test('runFailFastRebuild aborts immediately on frontend build failure without running backend build (§9.3)', () => {
  const calls = [];
  assert.throws(() => {
    runFailFastRebuild((_cwd, label) => {
      calls.push(label);
      if (label === 'frontend') throw new Error('Build failed for frontend (exit 1)');
    });
  }, /frontend/);
  assert.deepEqual(calls, ['frontend']);
});

test('resolveRuntimePrerequisites reports missing backend, frontend build-identity, DB, and custody prerequisites', () => {
  const result = resolveRuntimePrerequisites({
    backendEntryExists: false,
    buildIdentityExists: false,
    migrateEntryExists: false,
    frontendIndexExists: false,
    frontendBuildIdentityExists: false,
    databaseTarget: validateDatabaseTarget('postgres://u:p@127.0.0.1:55445/north_start_op'),
    postgresReachable: false,
    keycloakDiscoveryOk: false,
    hasCustodyKey: false,
    hasSessionKey: false,
    hasContentDigestKeys: false,
  });
  assert.equal(result.ready, false);
  assert.ok(result.missing.some((m) => m.includes('frontend/dist/build-identity.json')));
  assert.ok(result.missing.some((m) => m.includes('55445')));
  assert.ok(result.warnings.some((w) => w.includes('CONTENT_DIGEST_KEYS_JSON')));
});

test('buildRuntimeStatus verifies cryptographic frontend identity, served HTML SHA-256, and worker heartbeat readiness (§8.3 / §9.2)', () => {
  const custodyKey = generateBase64Key32();
  const sessionKey = generateBase64Key32();
  const digestKeys = generateContentDigestKeysJson();
  const headSha = '798178f000000000000000000000000000000000';
  const htmlHash = 'a'.repeat(64);
  const baseSnapshot = {
    checkedAt: '2026-12-07T12:00:00.000Z',
    sourceSha: headSha,
    buildIdentity: { version: '0.1.0', buildSha: headSha, builtAt: '2026-12-07T11:59:00.000Z', source: 'build-artifact' },
    frontendBuildIdentity: { version: '0.1.0', buildSha: headSha, indexHtmlSha256: htmlHash, assetCount: 6, builtAt: '2026-12-07T11:58:00.000Z', source: 'build-artifact' },
    env: {
      PORT: '3000',
      DEPLOYMENT_MODE: 'local',
      PILOT_STORE_MODE: 'postgres',
      PROVIDER_EXECUTION_MODE: 'live',
      AUTH_MODE: 'oidc',
      OIDC_ISSUER: 'http://127.0.0.1:8081/realms/north-start',
      DATABASE_URL: 'postgres://north_start:SecretPass!@127.0.0.1:55460/north_start_op',
      CREDENTIAL_CUSTODY_KEY: custodyKey,
      BROWSER_SESSION_ENCRYPTION_KEY: sessionKey,
      CONTENT_DIGEST_KEYS_JSON: digestKeys,
    },
    artifacts: {
      backendEntryExists: true,
      buildIdentityExists: true,
      migrateEntryExists: true,
      frontendIndexExists: true,
      frontendBuildIdentityExists: true,
    },
    database: { reachable: true, migrationCount: 44, latestMigration: '044_integration_sync_schedules' },
    containers: { postgres: true, keycloak: true },
    keycloak: { discoveryOk: true, status: 200 },
    worker: {
      running: true,
      state: {
        pid: 45678,
        workerId: 'sync-worker-45678',
        startedAt: '2026-12-07T11:50:00.000Z',
        lastTickAt: '2026-12-07T11:59:40.000Z',
        pollMs: 30_000,
        status: 'running',
      },
    },
    process: { pid: 12345, running: true, port: 3000, listening: true, startedAt: '2026-12-07T11:59:30.000Z' },
    endpoints: {
      healthReady: { ok: true, status: 200, path: '/health/readiness' },
      appShell: { ok: true, status: 200, path: '/v1/app/', bodySha256: htmlHash },
      session: { ok: true, status: 200, path: '/v1/auth/session' },
    },
    session: { runtime: { deploymentMode: 'local', authMode: 'oidc', providerExecutionMode: 'live', dataClassification: 'real', buildSha: '798178f00000' } },
  };

  const healthy = buildRuntimeStatus(baseSnapshot);
  assert.equal(healthy.overallReady, true);
  assert.equal(healthy.frontendArtifact.matchesHead, true);
  assert.equal(healthy.frontendArtifact.servedMatchesArtifact, true);
  assert.equal(healthy.contentDigestMode, 'durable-workspace-keyring');
  assert.equal(healthy.workerReadiness.workerRunning, true);
  assert.equal(healthy.workerReadiness.workerPid, 45678);
  assert.equal(healthy.workerReadiness.heartbeatFresh, true);
  assert.equal(JSON.stringify(healthy).includes(digestKeys), false);

  const mismatchedHtml = buildRuntimeStatus({
    ...baseSnapshot,
    endpoints: { ...baseSnapshot.endpoints, appShell: { ok: true, status: 200, path: '/v1/app/', bodySha256: 'b'.repeat(64) } },
  });
  assert.equal(mismatchedHtml.frontendArtifact.servedMatchesArtifact, false);
  assert.equal(mismatchedHtml.overallReady, false);

  const staleWorker = buildRuntimeStatus({
    ...baseSnapshot,
    worker: {
      running: true,
      state: { ...baseSnapshot.worker.state, lastTickAt: '2026-12-07T11:00:00.000Z' },
    },
  });
  assert.equal(staleWorker.workerReadiness.heartbeatFresh, false);
});
