// Isolated child for the PostgreSQL process-restart test. No dist build is needed.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const ts = require('typescript');

const database = new URL(process.env.TEST_DATABASE_URL ?? 'invalid:');
const phase = process.argv[2];
const target = JSON.parse(process.env.PANCAKE_RESTART_FIXTURE_TARGET ?? 'null');
assert.equal(process.env.NODE_ENV, 'test');
assert.ok(['postgres:', 'postgresql:'].includes(database.protocol));
assert.ok(['127.0.0.1', 'localhost'].includes(database.hostname));
assert.match(database.pathname, /^\/(?:north_start_ci(?:_[a-f0-9]{12}_\d+)?|qa_pancake_restart_[a-f0-9]+)$/u);
assert.ok(!process.env.DATABASE_URL);
// Plaintext provider secret MUST NEVER be passed via worker env; resolve from PG AES-256-GCM custody.
assert.ok(!process.env.PANCAKE_RESTART_FIXTURE_TOKEN);
assert.ok(typeof process.env.CREDENTIAL_CUSTODY_KEYRING === 'string' && process.env.CREDENTIAL_CUSTODY_KEYRING.length > 0);
assert.ok(phase === 'commit-and-exit' || phase === 'resume' || phase === 'replay');
assert.match(target?.workspaceId ?? '', /^pancake-process-[a-f0-9-]{36}$/u);
assert.ok(typeof target?.actorUserId === 'string' && target.actorUserId.length > 0);

require('reflect-metadata');
require.extensions['.ts'] = (loaded, filename) => {
  const result = ts.transpileModule(readFileSync(filename, 'utf8'), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
      esModuleInterop: true, experimentalDecorators: true, emitDecoratorMetadata: true,
    },
    fileName: filename,
  });
  loaded._compile(result.outputText, filename);
};

const { decodePancakeSynthetic } = require('../src/adapters/pancake-synthetic/pancake-synthetic.ts');
const { admitSyncObservation } = require('../src/application/durable-sync/admission.ts');
const { runPancakeSyntheticSync } = require('../src/application/durable-sync/pancake-fixture-sync.ts');
const { TestOnlyProviderCredentialStore } = require('../src/application/provider-credentials/test-only-credential-store.ts');
const { configuredContentDigester } = require('../src/infra/crypto/configured-content-digester.ts');
const { PgCredentialBroker } = require('../src/infra/integration/pg-credential-broker.ts');
const { PostgresService } = require('../src/infra/postgres/postgres.service.ts');
const { PgSourceIntegrationStore } = require('../src/infra/source-integration/pg-source-integration.store.ts');
const { createPancakeHttpSyncRequest } = require('../src/infra/sync/pancake-http-sync.ts');
const { PgSyncCheckpointStore } = require('../src/infra/sync/pg-sync-checkpoint.store.ts');
const { installContentDigester } = require('../src/ports/content-digester-runtime.ts');

async function run() {
  installContentDigester(configuredContentDigester({
    CONTENT_DIGEST_KEYS_JSON: process.env.CONTENT_DIGEST_KEYS_JSON,
  }));
  const db = new PostgresService({ connectionString: database.href, max: 2, connectionTimeoutMillis: 2_000 });
  try {
    const ctx = { workspaceId: target.workspaceId, userId: target.actorUserId, role: 'admin', isDemo: false };
    // Decrypt the AES-256-GCM credential bundle directly from PostgreSQL connector_credential custody.
    const broker = new PgCredentialBroker(db, { CREDENTIAL_CUSTODY_KEYRING: process.env.CREDENTIAL_CUSTODY_KEYRING });
    const leased = await broker.resolve({
      workspaceId: target.workspaceId,
      connectionId: target.connectionId,
      connectorId: 'pancake-page-token-api',
      resourceId: target.pageId,
      capability: 'sync',
      executionMode: 'synthetic',
      connectionStatus: 'active',
    });
    assert.equal(leased.metadata.algorithmVersion, 'aes-256-gcm-v1');
    assert.equal(leased.bundle.strategy, 'page-access-token');
    assert.equal(leased.bundle.pageId, target.pageId);
    assert.ok(typeof leased.bundle.baseUrl === 'string' && leased.bundle.baseUrl.startsWith('http://127.0.0.1:'));

    const credentials = new TestOnlyProviderCredentialStore('test', true);
    const { credentialId } = await credentials.configure(ctx, {
      workspaceId: target.workspaceId, connectionId: target.connectionId,
      provider: 'pancake', accountId: target.pageId, scopes: ['messages.read'],
    }, leased.bundle.pageAccessToken);
    const principal = await credentials.issuePrincipal(ctx, credentialId);
    const source = new PgSourceIntegrationStore(db);
    const request = createPancakeHttpSyncRequest(principal, { ...target, baseUrl: leased.bundle.baseUrl }, credentials, decodePancakeSynthetic, {
      NODE_ENV: 'test', DEPLOYMENT_MODE: 'test', PANCAKE_HTTP_SYNC_FIXTURE_ENABLED: 'true',
    });
    const result = await runPancakeSyntheticSync(principal, `fixture-process-${process.pid}`, {
      maxPages: 1, maxItems: 10, requestTimeoutMs: 2_000, leaseMs: 10_000,
    }, {
      checkpointStore: (authorize) => new PgSyncCheckpointStore(db, admitSyncObservation, authorize),
      getConnection: (workspaceId, connectionId) => source.getConnection(workspaceId, connectionId),
      credentials,
    }, request, target.streamId);
    if (phase === 'commit-and-exit') {
      assert.equal(result.status, 'bounded');
      assert.equal(result.pages, 1);
      process.exit(73);
    }
    assert.equal(result.status, 'complete');
    assert.equal(result.pages, phase === 'resume' ? 1 : 0);
  } finally {
    await db.onModuleDestroy();
  }
}

run().catch((error) => {
  // Report source locations and a bounded error name without printing transport data.
  const locations = error instanceof Error ? error.stack?.split('\n').slice(1, 4).join('\n') : '';
  console.error(`Pancake restart fixture failed (${error instanceof Error ? error.name : 'unknown'})\n${locations ?? ''}`);
  process.exitCode = 1;
});
