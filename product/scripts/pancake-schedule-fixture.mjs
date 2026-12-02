import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const invalid = () => { throw new Error('FIXTURE_CONFIGURATION_INVALID'); };

function configuration(env) {
  if (env.DEPLOYMENT_MODE !== 'test' || env.NODE_ENV === 'production' ||
      env.PANCAKE_SCHEDULE_FIXTURE_ENABLED !== 'true' || env.PANCAKE_HTTP_SYNC_FIXTURE_ENABLED !== 'true' ||
      !env.CONTENT_DIGEST_KEYS_JSON) invalid();
  const database = new URL(env.TEST_DATABASE_URL ?? 'invalid:');
  if (!['postgresql:', 'postgres:'].includes(database.protocol) || database.hostname !== '127.0.0.1' ||
      !database.port || !/^\/qa_pancake_schedule_[a-z0-9_]{1,32}$/.test(database.pathname) ||
      database.search || database.hash) invalid();
  const raw = env.PANCAKE_SCHEDULE_TARGETS_JSON;
  if (!raw || Buffer.byteLength(raw) > 16_384) invalid();
  const targets = JSON.parse(raw);
  if (!Array.isArray(targets) || targets.length < 1 || targets.length > 8) invalid();
  const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
  for (const target of targets) {
    const keys = target && Object.keys(target).sort().join();
    const managed = target && Object.hasOwn(target, 'actorId');
    const shapes = managed ? ['actorId,cadenceMs,connectionId,conversationId,pageId,streamId,workspaceId',
      'actorId,cadenceMs,connectionId,conversationId,pageId,rescanCompleted,streamId,workspaceId']
      : ['baseUrl,cadenceMs,connectionId,conversationId,pageId,secret,streamId,workspaceId',
        'baseUrl,cadenceMs,connectionId,conversationId,pageId,rescanCompleted,secret,streamId,workspaceId'];
    if (!target || !shapes.includes(keys) ||
        (target.rescanCompleted !== undefined && typeof target.rescanCompleted !== 'boolean') ||
        typeof target.workspaceId !== 'string' || !/^fixture-[\w-]{1,128}$/.test(target.workspaceId) ||
        !uuid.test(target.connectionId) || !uuid.test(target.streamId) ||
        (managed ? typeof target.actorId !== 'string' || !uuid.test(target.actorId) ||
          env.EXTERNAL_OAUTH_FIXTURE_ENABLED !== 'true' || !env.EXTERNAL_OAUTH_FIXTURE_JSON ||
          Buffer.byteLength(env.EXTERNAL_OAUTH_FIXTURE_JSON) > 32_768
          : typeof target.secret !== 'string' || !/^pancake-fixture-[\w-]{16,256}$/.test(target.secret))) invalid();
  }
  const runMs = Number(env.PANCAKE_SCHEDULE_RUN_MS ?? 15_000);
  if (!Number.isSafeInteger(runMs) || runMs < 100 || runMs > 60_000) invalid();
  return {database, targets, runMs};
}

async function main() {
  const {database, targets, runMs} = configuration(process.env);
  const {PostgresService} = require('../dist/infra/postgres/postgres.service.js');
  const {PgSyncCheckpointStore} = require('../dist/infra/sync/pg-sync-checkpoint.store.js');
  const {PgSourceIntegrationStore} = require('../dist/infra/source-integration/pg-source-integration.store.js');
  const {createPancakeHttpSyncRequest,createManagedPancakeHttpSyncRequest} = require('../dist/infra/sync/pancake-http-sync.js');
  const {createPancakeScheduledAcquisition} = require('../dist/application/durable-sync/pancake-scheduled-acquisition.js');
  const {admitSyncObservation} = require('../dist/application/durable-sync/admission.js');
  const {TestOnlyProviderCredentialStore} = require('../dist/application/provider-credentials/test-only-credential-store.js');
  const {decodePancakeSynthetic} = require('../dist/adapters/pancake-synthetic/pancake-synthetic.js');
  const {installContentDigester} = require('../dist/ports/content-digester-runtime.js');
  const {configuredContentDigester} = require('../dist/infra/crypto/configured-content-digester.js');
  installContentDigester(configuredContentDigester(process.env));
  const db = new PostgresService({connectionString: database.href, max: 2,
    connectionTimeoutMillis: 1_000, query_timeout: 3_000, statement_timeout: 2_000});
  const credentials = new TestOnlyProviderCredentialStore('test', true);
  const checkpoints = authorize => new PgSyncCheckpointStore(db, admitSyncObservation, authorize);
  const source = new PgSourceIntegrationStore(db);
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), runMs);
  const hardLimit = setTimeout(() => {
    console.error('SCHEDULED_FIXTURE_DRAIN_TIMEOUT');
    process.exit(2);
  }, runMs + 5_000);
  try {
    let managedReader, members;
    if (targets.some(target => target.actorId)) {
      const {PgFixtureCredentialPersistence} = require('../dist/infra/auth/pg-fixture-credential-persistence.js');
      const {PgMembershipStore} = require('../dist/infra/membership/pg-membership.store.js');
      const {SyntheticProviderOAuthService} = require('../dist/application/provider-credentials/synthetic-provider-oauth.service.js');
      const {LoopbackSyntheticOAuthExchange} = require('../dist/infra/auth/loopback-synthetic-oauth-exchange.js');
      const oauthConfig = JSON.parse(process.env.EXTERNAL_OAUTH_FIXTURE_JSON);
      const persistence = new PgFixtureCredentialPersistence(db, {
        ...process.env, PILOT_STORE_MODE: 'postgres', DATABASE_URL: database.href,
      });
      managedReader = new SyntheticProviderOAuthService(oauthConfig, new TestOnlyProviderCredentialStore('test', true, persistence),
        new LoopbackSyntheticOAuthExchange(oauthConfig)).managedReader;
      if (!managedReader) invalid();
      members = new PgMembershipStore(db);
    }
    const jobs = [];
    for (const target of targets) {
      const {workspaceId, connectionId, pageId, streamId, cadenceMs, secret, actorId} = target;
      const stream = await checkpoints(async () => { throw new Error('FIXTURE_READ_ONLY'); }).getStream(workspaceId, streamId);
      if (!stream || stream.connectionId !== connectionId || stream.provider !== 'pancake' || stream.accountId !== pageId) invalid();
      if (actorId) {
        const check = async () => {
          const active = await members.listActive(actorId);
          if (active.some(member => member.workspaceId === workspaceId && member.baseRole === 'admin')) {
            return { workspaceId, userId: actorId, role: 'admin', isDemo: false };
          }
        };
        const request = createManagedPancakeHttpSyncRequest(target, managedReader, check, decodePancakeSynthetic);
        jobs.push({ streamId, cadenceMs, managed: { workspaceId, connectionId, pageId, actorId }, request, rescanCompleted: target.rescanCompleted });
        continue;
      }
      if ((await db.query('SELECT 1 FROM synthetic_provider_credential WHERE workspace_id=$1 AND connection_id=$2',
        [workspaceId, connectionId])).rowCount) invalid();
      const context = {workspaceId, userId: 'fixture-schedule-operator', role: 'admin', isDemo: false};
      const grant = await credentials.configure(context, {workspaceId, connectionId, provider: 'pancake',
        accountId: pageId, scopes: ['messages.read']}, secret);
      const principal = await credentials.issuePrincipal(context, grant.credentialId);
      const request = createPancakeHttpSyncRequest(principal, target, credentials, decodePancakeSynthetic);
      jobs.push({streamId, cadenceMs, principal, request, rescanCompleted: target.rescanCompleted});
    }
    const worker = createPancakeScheduledAcquisition(jobs, {
      checkpointStore: checkpoints,
      managedCheckpointStore: actorId => new PgSyncCheckpointStore(db, admitSyncObservation, { managedActorId: actorId }),
      getConnection: (workspace, connection) => source.getConnection(workspace, connection),
      credentials,
    });
    const statuses = new Map();
    await worker.run(abort.signal, 100, result => {
      if (statuses.get(result.streamId) !== result.status) console.log(JSON.stringify(result));
      statuses.set(result.streamId, result.status);
      if (jobs.every(job => !job.rescanCompleted && statuses.get(job.streamId) === 'complete')) abort.abort();
    });
    const complete = jobs.filter(job => statuses.get(job.streamId) === 'complete').length;
    console.log(JSON.stringify({scheduled: jobs.length, complete, result: complete === jobs.length ? 'COMPLETE' : 'BOUNDED'}));
  } finally {
    clearTimeout(timer);
    await db.onModuleDestroy();
    clearTimeout(hardLimit);
  }
}

try {
  await main();
} catch {
  console.error('SCHEDULED_FIXTURE_RUN_FAILED');
  process.exitCode = 1;
}
