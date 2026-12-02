import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const invalid = () => { throw Error('META_LEAD_SCHEDULE_FIXTURE_CONFIGURATION_INVALID'); };
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu;

async function main(env) {
  if (env.NODE_ENV !== 'test' || env.DEPLOYMENT_MODE !== 'test' || env.APP_MODE ||
      env.META_LEAD_SCHEDULE_FIXTURE_ENABLED !== 'true' || env.EXTERNAL_OAUTH_FIXTURE_ENABLED !== 'true' ||
      env.DATABASE_URL || !env.CONTENT_DIGEST_KEYS_JSON) invalid();
  const database = new URL(env.TEST_DATABASE_URL ?? 'invalid:');
  if (!['postgresql:', 'postgres:'].includes(database.protocol) || database.hostname !== '127.0.0.1' ||
      !database.port || !/^\/qa_external_[a-f0-9]{18}$/u.test(database.pathname) || database.search || database.hash) invalid();
  const streamId = env.META_LEAD_SCHEDULE_STREAM_ID;
  const actorId = env.META_LEAD_SCHEDULE_ACTOR_ID;
  const cadenceMs = Number(env.META_LEAD_SCHEDULE_CADENCE_MS);
  const runMs = Number(env.META_LEAD_SCHEDULE_RUN_MS ?? 15_000);
  const raw = env.EXTERNAL_OAUTH_FIXTURE_JSON;
  if (!uuid.test(streamId ?? '') || !uuid.test(actorId ?? '') || !Number.isSafeInteger(cadenceMs) ||
      cadenceMs < 100 || cadenceMs > 86_400_000 || !Number.isSafeInteger(runMs) || runMs < 100 || runMs > 60_000 ||
      !raw || Buffer.byteLength(raw) > 32_768) invalid();

  const { verify } = require('../dist/application/integration/token.js');
  const { loadConfig } = require('../dist/application/integration/config.js');
  const enrollment = verify('Bearer ' + env.META_LEAD_SCHEDULE_ENROLLMENT_TOKEN, loadConfig(env));
  const oauth = JSON.parse(raw);
  const { PostgresService } = require('../dist/infra/postgres/postgres.service.js');
  const { installContentDigester } = require('../dist/ports/content-digester-runtime.js');
  const { configuredContentDigester } = require('../dist/infra/crypto/configured-content-digester.js');
  const { PgFixtureCredentialPersistence } = require('../dist/infra/auth/pg-fixture-credential-persistence.js');
  const { TestOnlyProviderCredentialStore } = require('../dist/application/provider-credentials/test-only-credential-store.js');
  const { SyntheticProviderOAuthService } = require('../dist/application/provider-credentials/synthetic-provider-oauth.service.js');
  const { LoopbackSyntheticOAuthExchange } = require('../dist/infra/auth/loopback-synthetic-oauth-exchange.js');
  const { configureMetaLeadScheduledFixture } = require('../dist/infra/sync/pg-meta-lead-scheduled-fixture.js');
  const { MetaLeadAdsConnector } = require('../dist/adapters/meta-lead-ads/meta-lead-ads-connector.js');
  const { admitSyncObservation } = require('../dist/application/durable-sync/admission.js');
  const { receiptEnvelope } = require('../dist/application/integration/hybrid-envelope.js');
  const { createPancakeScheduledAcquisition } = require('../dist/application/durable-sync/pancake-scheduled-acquisition.js');
  installContentDigester(configuredContentDigester(env));
  const db = new PostgresService({ connectionString:database.href,max:1,connectionTimeoutMillis:1000,
    statement_timeout:2500,query_timeout:3000 });
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(),runMs);
  try {
    const custody = new PgFixtureCredentialPersistence(db,{ ...env,PILOT_STORE_MODE:'postgres',DATABASE_URL:database.href });
    const managed = new SyntheticProviderOAuthService(oauth,new TestOnlyProviderCredentialStore('test',true,custody),
      new LoopbackSyntheticOAuthExchange(oauth),env).managedReader;
    if (!managed) invalid();
    const metaLead = configureMetaLeadScheduledFixture(db,enrollment,actorId,managed,{
      admit:admitSyncObservation,envelope:(e,u) => receiptEnvelope(e,u,'official_api'),
      readPage:(scope,since,until,after,signal) => new MetaLeadAdsConnector(scope).readFormPage(since,until,after,signal),
    },env);
    const stream = await metaLead.store.getStream(metaLead.workspaceId,streamId);
    if (stream?.connectionId !== metaLead.connectionId || stream.provider !== 'meta-page' || stream.accountId !== metaLead.pageId) invalid();
    const scheduler = createPancakeScheduledAcquisition([{streamId,cadenceMs,rescanCompleted:true,metaLead}],undefined,env);
    let last;
    await scheduler.run(abort.signal,100,result => {
      if (last !== result.status) console.log(JSON.stringify(result));
      last = result.status;
    });
  } finally {
    clearTimeout(timer);
    await db.onModuleDestroy();
  }
}

try { await main(process.env); }
catch {
  console.error('META_LEAD_SCHEDULE_FIXTURE_RUN_FAILED');
  process.exitCode = 1;
}
