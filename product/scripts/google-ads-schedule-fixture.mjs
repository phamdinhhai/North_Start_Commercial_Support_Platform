import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const invalid = () => { throw Error('GOOGLE_ADS_SCHEDULE_FIXTURE_CONFIGURATION_INVALID'); };
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu;

async function main(env) {
  const provider = env.ADS_SCHEDULE_PROVIDER ?? 'google-ads';
  if (!['google-ads', 'meta-ads', 'tiktok-ads'].includes(provider)) invalid();
  const meta = provider === 'meta-ads';
  const tiktok = provider === 'tiktok-ads';
  const setting = field => env[(tiktok ? 'TIKTOK_ADS_SCHEDULE_' : meta ? 'META_ADS_SCHEDULE_' : 'GOOGLE_ADS_SCHEDULE_') + field];
  if (env.NODE_ENV !== 'test' || env.DEPLOYMENT_MODE !== 'test' || env.APP_MODE ||
      setting('FIXTURE_ENABLED') !== 'true' || env.EXTERNAL_OAUTH_FIXTURE_ENABLED !== 'true' ||
      env.DATABASE_URL || !env.CONTENT_DIGEST_KEYS_JSON) invalid();
  const database = new URL(env.TEST_DATABASE_URL ?? 'invalid:');
  if (!['postgresql:', 'postgres:'].includes(database.protocol) || database.hostname !== '127.0.0.1' ||
      !database.port || ['55432', '55445'].includes(database.port) ||
      !/^\/qa_external_[a-f0-9]{18}$/u.test(database.pathname) || database.search || database.hash) invalid();
  const actorId = setting('ACTOR_ID');
  const connectionId = setting('CONNECTION_ID');
  const runMs = Number(setting('RUN_MS') ?? 15_000);
  const raw = env.EXTERNAL_OAUTH_FIXTURE_JSON;
  const workspaceId = setting('WORKSPACE_ID');
  if (!uuid.test(connectionId ?? '') || !uuid.test(actorId ?? '') ||
      !workspaceId || workspaceId.length > 256 ||
      !Number.isSafeInteger(runMs) || runMs < 100 || runMs > 60_000 || !raw || Buffer.byteLength(raw) > 32_768) invalid();

  const oauth = JSON.parse(raw);
  const { PostgresService } = require('../dist/infra/postgres/postgres.service.js');
  const { PgMembershipStore } = require('../dist/infra/membership/pg-membership.store.js');
  const { installContentDigester } = require('../dist/ports/content-digester-runtime.js');
  const { configuredContentDigester } = require('../dist/infra/crypto/configured-content-digester.js');
  const { PgFixtureCredentialPersistence } = require('../dist/infra/auth/pg-fixture-credential-persistence.js');
  const { TestOnlyProviderCredentialStore } = require('../dist/application/provider-credentials/test-only-credential-store.js');
  const { SyntheticProviderOAuthService } = require('../dist/application/provider-credentials/synthetic-provider-oauth.service.js');
  const { LoopbackSyntheticOAuthExchange } = require('../dist/infra/auth/loopback-synthetic-oauth-exchange.js');
  const { GoogleAdsReadConnector } = require('../dist/adapters/hybrid-sdk/google-ads-reader.js');
  const { MetaAdsReadConnector } = require('../dist/adapters/hybrid-sdk/sdk-connectors.js');
  const { TikTokMarketingConnector } = require('../dist/adapters/tiktok-marketing/tiktok-marketing-connector.js');
  const { configurePgGoogleAdsSchedule, configurePgMetaAdsSchedule, configurePgTikTokAdsSchedule } = require('../dist/infra/sync/pg-google-ads-scheduled-fixture.js');
  const { createPancakeScheduledAcquisition } = require('../dist/application/durable-sync/pancake-scheduled-acquisition.js');
  installContentDigester(configuredContentDigester(env));
  const db = new PostgresService({ connectionString: database.href, max: 2, connectionTimeoutMillis: 1000,
    statement_timeout: 2500, query_timeout: 3000 });
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), runMs);
  try {
    const custody = new PgFixtureCredentialPersistence(db, { ...env, PILOT_STORE_MODE: 'postgres', DATABASE_URL: database.href });
    const managed = new SyntheticProviderOAuthService(oauth, new TestOnlyProviderCredentialStore('test', true, custody),
      new LoopbackSyntheticOAuthExchange(oauth), env).managedReader;
    if (!managed) invalid();
    const members = new PgMembershipStore(db);
    const config = {
      workspaceId, connectionId, actorId, advertiserScope: setting('CUSTOMER_ID') ?? '',
      campaignId: setting('CAMPAIGN_ID') ?? '', periodStart: setting('PERIOD_START') ?? '',
      periodEnd: setting('PERIOD_END') ?? '', accountTimezone: setting('TIMEZONE') ?? '',
      cadenceMs: Number(setting('CADENCE_MS')),
    };
    const target = tiktok
      ? await configurePgTikTokAdsSchedule(db, members, managed, { ...config, currency: setting('CURRENCY') ?? '' },
        env, input => new TikTokMarketingConnector(input.baseUrl, input.accessToken, input.advertiserId).readScopedDailyReportPage(input))
      : meta
      ? await configurePgMetaAdsSchedule(db, members, managed, { ...config, currency: setting('CURRENCY') ?? '' },
        env, input => new MetaAdsReadConnector(input.baseUrl, input.accessToken, input.accountId, input.currency, input.timezone, true)
          .readPage(input.periodStart, input.periodEnd, input.pageToken, input))
      : await configurePgGoogleAdsSchedule(db, members, managed, config, env,
        input => new GoogleAdsReadConnector(input).readCampaignPeriodPage(input));
    const scheduler = createPancakeScheduledAcquisition([target], undefined, env);
    let last;
    await scheduler.run(abort.signal, 100, result => {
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
  console.error('GOOGLE_ADS_SCHEDULE_FIXTURE_RUN_FAILED');
  process.exitCode = 1;
}
