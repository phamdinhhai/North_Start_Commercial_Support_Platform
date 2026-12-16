import { TikTokMarketingConnector } from '../../adapters/tiktok-marketing/tiktok-marketing-connector';
import { MetaAdsReadConnector } from '../../adapters/hybrid-sdk/sdk-connectors';
import { GoogleAdsReadConnector, preloadGoogleAdsSdk } from '../../adapters/hybrid-sdk/google-ads-reader';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createPancakeScheduledAcquisition } from '../../application/durable-sync/pancake-scheduled-acquisition';
import { SyntheticProviderOAuthService } from '../../application/provider-credentials/synthetic-provider-oauth.service';
import { TestOnlyProviderCredentialStore } from '../../application/provider-credentials/test-only-credential-store';
import { LoopbackSyntheticOAuthExchange } from '../auth/loopback-synthetic-oauth-exchange';
import { PgFixtureCredentialPersistence } from '../auth/pg-fixture-credential-persistence';
import { configurePgGoogleAdsSchedule, configurePgMetaAdsSchedule, configurePgTikTokAdsSchedule } from './pg-google-ads-scheduled-fixture';
import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { runGoogleAdsRecurringSync } from '../../application/ads/google-ads-recurring-sync';
import { PgMembershipStore } from '../membership/pg-membership.store';
import { Migrator, loadMigrations } from '../postgres/migrator';
import { PostgresService } from '../postgres/postgres.service';
import { PgSourceIntegrationStore } from '../source-integration/pg-source-integration.store';
import { createPgGoogleAdsCheckpointStore } from './pg-google-ads-checkpoint';

const suite = process.env.TEST_DATABASE_URL ? describe : describe.skip;
suite('Google Ads recurring PostgreSQL checkpoint', () => {
  let db: PostgresService;

  beforeAll(async () => {
    db = new PostgresService({ connectionString: process.env.TEST_DATABASE_URL, max: 4, connectionTimeoutMillis: 5_000 });
    await Promise.all([new Migrator(db, loadMigrations()).up(), preloadGoogleAdsSdk()]);
  }, 30_000);
  afterAll(async () => db?.onModuleDestroy());

  async function fixture(configure?: (f: { workspaceId: string; connectionId: string; advertiserScope: string; actorId: string; credentialId: string }) => Promise<void>, provider: 'google-ads' | 'meta-ads' | 'tiktok-ads' = 'google-ads') {
    const workspaceId = 'ads-sync-' + randomUUID();
    const advertiserScope = provider === 'meta-ads' ? 'act_1234567890' : '1234567890';
    const credentialId = randomUUID();
    await db.query('INSERT INTO workspace(id,name) VALUES($1,$1)', [workspaceId]);
    const admin = await new PgMembershipStore(db).grant({
      workspaceId, issuer: 'https://issuer.example', subject: workspaceId, baseRole: 'admin',
    });
    const { id: connectionId } = await new PgSourceIntegrationStore(db).createConnection({
      workspaceId, userId: admin.userId, role: 'admin', isDemo: false,
    }, { provider, route: `${provider}-reporting`, pageId: advertiserScope });

    // Synthetic initial authority for a persistence-boundary test; provider dispatch
    // is covered by the existing managed Google HTTP and browser acceptance.
    if (configure) await configure({ workspaceId, connectionId, advertiserScope, actorId: admin.userId, credentialId });
    else await db.withTransaction(async tx => {
      await tx.query(`INSERT INTO synthetic_provider_credential
        (workspace_id,connection_id,credential_id,provider,account_id,scopes,version,expires_at,rotated_at,ciphertext)
        VALUES($1,$2,$3,'google-ads',$4,ARRAY['ads.reporting.read'],1,now()+interval '1 hour',now(),$5)`,
      [workspaceId, connectionId, credentialId, advertiserScope, Buffer.alloc(32)]);
      await tx.query(`INSERT INTO ads_provider_binding
        (workspace_id,connection_id,provider,purpose,advertiser_scope,credential_version)
        VALUES($1,$2,'google-ads','acquisition-reporting',$3,1)`, [workspaceId, connectionId, advertiserScope]);
    });
    const scope = {
      workspaceId, connectionId, advertiserScope, periodStart: '2026-12-01', periodEnd: '2026-12-01',
      accountTimezone: 'UTC', queryShape: 'campaign.metrics.v25',
    };
    const makeStore = () => createPgGoogleAdsCheckpointStore(db, admin.userId, scope);
    const stream = configure ? undefined : await makeStore().createStream(workspaceId, connectionId);
    const target = { ...scope, streamId: stream?.id ?? '', credentialVersion: 1, credentialId };
    const options = { maxPages: 1, maxItems: 100, requestTimeoutMs: 5000, leaseMs: 10000 };
    const fence = { credentialId, version: 1 };
    const row = (campaignId: string) => ({
      customerId: advertiserScope, campaignId, currencyCode: 'USD', impressions: '9007199254740993',
      clicks: null, costMicros: '0',
    });
    const verifyCounts = async (reports: number, ledger: number) => {
      const result = await db.query(`SELECT
        (SELECT count(*)::int FROM ads_reporting_observation WHERE workspace_id=$1) AS reports,
        (SELECT count(*)::int FROM ads_reporting_delivery WHERE workspace_id=$1) AS deliveries,
        (SELECT count(*)::int FROM sync_page_commit WHERE workspace_id=$1) AS ledger`, [workspaceId]);
      expect(result.rows[0]).toEqual({ reports, deliveries: reports, ledger });
    };
    return { workspaceId, connectionId, stream: stream!, makeStore, target, options, fence, row, verifyCounts };
  }

  it('dispatches the existing scheduler through managed Google custody and persists its provider response', async () => {
    const secret = 'oauth-fixture-' + randomBytes(32).toString('base64url');
    const requests: string[] = [];
    const emulator = createServer(async (request, response) => {
      try {
        const chunks: Buffer[] = [];
        for await (const chunk of request) chunks.push(Buffer.from(chunk));
        const { query } = JSON.parse(Buffer.concat(chunks).toString()) as { query: string };
        requests.push(query);
        if (request.headers.authorization !== 'Bearer ' + secret ||
            request.url !== '/v25/customers/1234567890/googleAds:search' ||
            !query.includes("campaign.id = 42 AND segments.date BETWEEN '2026-12-01' AND '2026-12-01'")) {
          response.writeHead(403).end();
          return;
        }
        response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({
          results: [{ customer: { id: '1234567890', currencyCode: 'USD', timeZone: 'UTC' },
            campaign: { id: '42', name: 'Scheduled fixture campaign' }, metrics: { impressions: '19', costMicros: '0' } }],
        }));
      } catch {
        if (!response.headersSent) response.writeHead(400).end();
      }
    });
    await new Promise<void>(resolve => emulator.listen(0, '127.0.0.1', resolve));
    const origin = 'http://127.0.0.1:' + (emulator.address() as AddressInfo).port;
    const env: NodeJS.ProcessEnv = {
      DEPLOYMENT_MODE: 'test', NODE_ENV: 'test', GOOGLE_ADS_SCHEDULE_FIXTURE_ENABLED: 'true',
      EXTERNAL_OAUTH_FIXTURE_ENABLED: 'true', PILOT_STORE_MODE: 'postgres',
      DATABASE_URL: process.env.TEST_DATABASE_URL, EXTERNAL_OAUTH_FIXTURE_CUSTODY_KEY: randomBytes(32).toString('base64'),
    };
    const lifecycle = new AbortController();
    const deadline = setTimeout(() => lifecycle.abort(), 15_000);
    try {
      await fixture(async ({ workspaceId, connectionId, advertiserScope, actorId, credentialId }) => {
        const binding = { workspaceId, connectionId, provider: 'google-ads' as const,
          accountId: advertiserScope, scopes: ['ads.reporting.read'] };
        const custody = new PgFixtureCredentialPersistence(db, env);
        const created = new Date();
        await custody.save({ workspaceId, userId: actorId, role: 'admin', isDemo: false }, {
          ...binding, mode: 'TEST_ONLY', state: 'CONFIGURED', credentialId, version: 1, secret,
          expiresAt: new Date(created.getTime() + 60_000).toISOString(), rotatedAt: created.toISOString(), revokedAt: null,
        }, undefined, 'configured');
        const oauthConfig = { clientId: 'oauth-fixture-scheduler', tokenUrl: origin + '/token',
          authorizeUrl: origin + '/authorize', redirectUri: origin + '/callback',
          googleAdsReadBaseUrl: origin + '/', connections: [binding] };
        const managed = new SyntheticProviderOAuthService(oauthConfig, new TestOnlyProviderCredentialStore('test', true, custody),
          new LoopbackSyntheticOAuthExchange(oauthConfig), env).managedReader!;
        const job = await configurePgGoogleAdsSchedule(db, new PgMembershipStore(db), managed, {
          workspaceId, connectionId, advertiserScope, actorId, campaignId: '42', cadenceMs: 100,
          periodStart: '2026-12-01', periodEnd: '2026-12-01', accountTimezone: 'UTC',
        }, env, input => new GoogleAdsReadConnector(input).readCampaignPeriodPage(input));
        const statuses: string[] = [];
        await createPancakeScheduledAcquisition([job], undefined, env).run(lifecycle.signal, 50, status => {
          statuses.push(status.status);
          lifecycle.abort();
        });
        expect(statuses).toEqual(['complete']);
        expect(requests).toHaveLength(1);
        const reports = await db.query('SELECT native_resource_id,metrics FROM ads_reporting_observation WHERE workspace_id=$1', [workspaceId]);
        expect(reports.rows).toEqual([{ native_resource_id: 'customers/1234567890/campaigns/42',
          metrics: { impressions: '19', clicks: null, costMicros: '0' } }]);
      });
    } finally {
      clearTimeout(deadline);
      emulator.closeAllConnections();
      await new Promise<void>(resolve => emulator.close(() => resolve()));
    }
  }, 25_000);

  it('resumes a managed Meta campaign cursor from the shared PostgreSQL checkpoint', async () => {
    const secret = 'oauth-fixture-' + randomBytes(32).toString('base64url');
    const calls: (string | null)[] = [];
    const emulator = createServer((request, response) => {
      const url = new URL(request.url ?? '/', 'http://127.0.0.1');
      const after = url.searchParams.get('after');
      calls.push(after);
      if (request.method !== 'GET' || request.headers.authorization !== 'Bearer ' + secret ||
          !url.pathname.endsWith('/act_1234567890/insights') ||
          url.searchParams.has('access_token') ||
          url.searchParams.get('filtering') !== '[{"field":"campaign.id","operator":"IN","value":["42"]}]') {
        response.writeHead(403).end();
        return;
      }
      const page = after === null ? { data: [], paging: { cursors: { after: 'fixture-next' } } } : { data: [{
        account_id: '1234567890', account_currency: 'USD', campaign_id: '42', campaign_name: 'Meta scheduled fixture',
        date_start: '2026-12-01', date_stop: '2026-12-01', impressions: '0', spend: '1234567890123.123456789012',
      }] };
      response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(page));
    });
    await new Promise<void>(resolve => emulator.listen(0, '127.0.0.1', resolve));
    const origin = 'http://127.0.0.1:' + (emulator.address() as AddressInfo).port;
    const env: NodeJS.ProcessEnv = {
      DEPLOYMENT_MODE: 'test', NODE_ENV: 'test', META_ADS_SCHEDULE_FIXTURE_ENABLED: 'true',
      EXTERNAL_OAUTH_FIXTURE_ENABLED: 'true', PILOT_STORE_MODE: 'postgres',
      DATABASE_URL: process.env.TEST_DATABASE_URL, EXTERNAL_OAUTH_FIXTURE_CUSTODY_KEY: randomBytes(32).toString('base64'),
    };
    try {
      await fixture(async ({ workspaceId, connectionId, advertiserScope, actorId, credentialId }) => {
        const binding = { workspaceId, connectionId, provider: 'meta-ads' as const,
          accountId: advertiserScope, scopes: ['ads_read'] };
        const custody = new PgFixtureCredentialPersistence(db, env);
        const created = new Date();
        await custody.save({ workspaceId, userId: actorId, role: 'admin', isDemo: false }, {
          ...binding, mode: 'TEST_ONLY', state: 'CONFIGURED', credentialId, version: 1, secret,
          expiresAt: new Date(created.getTime() + 60_000).toISOString(), rotatedAt: created.toISOString(), revokedAt: null,
        }, undefined, 'configured');
        const oauthConfig = { clientId: 'oauth-fixture-meta-scheduler', tokenUrl: origin + '/token',
          authorizeUrl: origin + '/authorize', redirectUri: origin + '/callback',
          metaAdsReadBaseUrl: origin + '/', connections: [binding] };
        const configure = () => configurePgMetaAdsSchedule(db, new PgMembershipStore(db),
          new SyntheticProviderOAuthService(oauthConfig, new TestOnlyProviderCredentialStore('test', true, custody),
            new LoopbackSyntheticOAuthExchange(oauthConfig), env).managedReader!, {
            workspaceId, connectionId, advertiserScope, actorId, campaignId: '42', cadenceMs: 100,
            periodStart: '2026-12-01', periodEnd: '2026-12-01', accountTimezone: 'UTC', currency: 'USD',
          }, env, input => new MetaAdsReadConnector(input.baseUrl, input.accessToken, input.accountId, input.currency, input.timezone, true)
            .readPage(input.periodStart, input.periodEnd, input.pageToken, input));
        const run = async (status: string) => {
          const job = await configure();
          const stop = new AbortController();
          const timeout = setTimeout(() => stop.abort(), 10_000);
          try {
            const outcomes: string[] = [];
            await createPancakeScheduledAcquisition([job], undefined, env).run(stop.signal, 50, outcome => {
              if (outcome.status === 'lease-unavailable') return;
              outcomes.push(outcome.status);
              stop.abort();
            });
            expect(outcomes).toEqual([status]);
            return job.metaAds.store.getStream(workspaceId, job.streamId);
          } finally { clearTimeout(timeout); }
        };
        await expect(run('bounded')).resolves.toMatchObject({ cursor: 'fixture-next', cursorVersion: 1 });
        await expect(run('complete')).resolves.toMatchObject({ cursor: null, cursorVersion: 2, gapStatus: 'UNKNOWN' });
        expect(calls).toEqual([null, 'fixture-next']);
        const reports = await db.query('SELECT native_resource_id,metrics FROM ads_reporting_observation WHERE workspace_id=$1', [workspaceId]);
        expect(reports.rows).toEqual([{ native_resource_id: 'act_1234567890/campaigns/42',
          metrics: { impressions: '0', spend: '1234567890123.123456789012' } }]);
      }, 'meta-ads');
    } finally {
      emulator.closeAllConnections();
      await new Promise<void>(resolve => emulator.close(() => resolve()));
    }
  }, 12000);

  it('persists a campaign-filtered TikTok report through shared scheduler and checkpoint', async () => {
    const secret = 'oauth-fixture-' + randomBytes(32).toString('base64url');
    const calls: string[] = [];
    const emulator = createServer((request, response) => {
      const url = new URL(request.url ?? '/', 'http://127.0.0.1');
      calls.push(url.pathname);
      if (request.method !== 'GET' || request.headers['access-token'] !== secret) {
        response.writeHead(403).end();
        return;
      }
      response.setHeader('content-type', 'application/json');
      if (url.pathname.endsWith('/advertiser/info/')) {
        response.end(JSON.stringify({ code: 0, data: { list: [{ advertiser_id: '1234567890', currency: 'USD', timezone: 'UTC' }] } }));
        return;
      }
      const boundFilter = JSON.stringify([{ field_name: 'campaign_ids', filter_type: 'IN', filter_value: '["42"]' }]);
      if (!url.pathname.endsWith('/report/integrated/get/') || url.searchParams.get('filtering') !== boundFilter ||
          url.searchParams.get('advertiser_id') !== '1234567890' || url.searchParams.get('start_date') !== '2026-12-01' ||
          url.searchParams.get('end_date') !== '2026-12-01') {
        response.writeHead(403).end();
        return;
      }
      response.end(JSON.stringify({ code: 0, data: { page_info: { page: 1, page_size: 100, total_page: 1 }, list: [{
        dimensions: { campaign_id: '42', stat_time_day: '2026-12-01 00:00:00' },
        metrics: { impressions: '9007199254740993', clicks: '0', spend: '23.121234567890' },
      }] } }));
    });
    await new Promise<void>(resolve => emulator.listen(0, '127.0.0.1', resolve));
    const origin = 'http://127.0.0.1:' + (emulator.address() as AddressInfo).port;
    const env: NodeJS.ProcessEnv = {
      DEPLOYMENT_MODE: 'test', NODE_ENV: 'test', TIKTOK_ADS_SCHEDULE_FIXTURE_ENABLED: 'true',
      EXTERNAL_OAUTH_FIXTURE_ENABLED: 'true', PILOT_STORE_MODE: 'postgres',
      DATABASE_URL: process.env.TEST_DATABASE_URL, EXTERNAL_OAUTH_FIXTURE_CUSTODY_KEY: randomBytes(32).toString('base64'),
    };
    const stop = new AbortController();
    const timeout = setTimeout(() => stop.abort(), 7000);
    try {
      await fixture(async ({ workspaceId, connectionId, advertiserScope, actorId, credentialId }) => {
        const binding = { workspaceId, connectionId, provider: 'tiktok-ads' as const,
          accountId: advertiserScope, scopes: ['ads.reporting.read'] };
        const custody = new PgFixtureCredentialPersistence(db, env);
        const created = new Date();
        await custody.save({ workspaceId, userId: actorId, role: 'admin', isDemo: false }, {
          ...binding, mode: 'TEST_ONLY', state: 'CONFIGURED', credentialId, version: 1, secret,
          expiresAt: new Date(created.getTime() + 60_000).toISOString(), rotatedAt: created.toISOString(), revokedAt: null,
        }, undefined, 'configured');
        const oauth = { clientId: 'oauth-fixture-tiktok-scheduler', tokenUrl: origin + '/token',
          authorizeUrl: origin + '/authorize', redirectUri: origin + '/callback', tiktokAdsReadBaseUrl: origin + '/', connections: [binding] };
        const job = await configurePgTikTokAdsSchedule(db, new PgMembershipStore(db),
          new SyntheticProviderOAuthService(oauth, new TestOnlyProviderCredentialStore('test', true, custody),
            new LoopbackSyntheticOAuthExchange(oauth), env).managedReader!, {
            workspaceId, connectionId, advertiserScope, actorId, campaignId: '42', cadenceMs: 100,
            periodStart: '2026-12-01', periodEnd: '2026-12-01', accountTimezone: 'UTC', currency: 'USD',
          }, env, input => new TikTokMarketingConnector(input.baseUrl, input.accessToken, input.advertiserId).readScopedDailyReportPage(input));
        const statuses: string[] = [];
        await createPancakeScheduledAcquisition([job], undefined, env).run(stop.signal, 50, ({ status }) => {
          statuses.push(status);
          stop.abort();
        });
        expect(statuses).toEqual(['complete']);
        expect(calls).toEqual(['/open_api/v1.3/advertiser/info/', '/open_api/v1.3/report/integrated/get/']);
        expect(await job.tiktokAds.store.getStream(workspaceId, job.streamId)).toMatchObject({
          cursorVersion: 1, completed: true, gapStatus: 'UNKNOWN',
        });
        expect((await db.query('SELECT native_resource_id,metrics FROM ads_reporting_observation WHERE workspace_id=$1', [workspaceId])).rows)
          .toEqual([{ native_resource_id: 'advertisers/1234567890/campaigns/42',
            metrics: { impressions: '9007199254740993', clicks: '0', spend: '23.121234567890' } }]);
      }, 'tiktok-ads');
    } finally {
      clearTimeout(timeout);
      emulator.closeAllConnections();
      await new Promise<void>(resolve => emulator.close(() => resolve()));
    }
  }, 12000);

  it('fences simultaneous workers and resumes a persisted cursor from a new store', async () => {
    const f = await fixture();
    const firstStore = f.makeStore();
    expect(f.stream).toMatchObject({ provider: 'google-ads', capability: 'ads-reporting' });
    const claims = await Promise.all(['worker-a', 'worker-b'].map(name =>
      firstStore.claimLease(f.workspaceId, f.stream.id, name, 10000)));
    expect(claims.filter(Boolean)).toHaveLength(1);
    const lease = claims.find(value => value !== null)!;
    await firstStore.releaseLease(f.workspaceId, f.stream.id, lease.token);

    const readPage = vi.fn(async ({ pageToken }: { pageToken?: string }) => ({
      records: [f.row(pageToken ? '2' : '1')], nextCursor: pageToken ? null : 'second',
      completeness: 'UNKNOWN' as const, credentialFence: f.fence,
    }));
    const go = (store = f.makeStore()) => runGoogleAdsRecurringSync(f.target, 'worker', f.options, {
      store, reader: { readPage }, authorizeFetch: async () => {},
    });
    await expect(go(firstStore)).resolves.toMatchObject({ status: 'bounded', cursor: 'second' });
    await f.verifyCounts(1, 1);
    await expect(go()).resolves.toMatchObject({ status: 'complete', cursor: null });
    expect(readPage.mock.calls.map(([request]) => request.pageToken)).toEqual([undefined, 'second']);
    await f.verifyCounts(2, 2);
    expect(await f.makeStore().getStream(f.workspaceId, f.stream.id)).toMatchObject({
      cursorVersion: 2, completed: true, gapStatus: 'UNKNOWN',
    });
  });

  it.each(['revoked', 'superseded'] as const)('rejects a credential %s after acquisition started', async (change) => {
    const f = await fixture();
    const store = f.makeStore();
    const status = await runGoogleAdsRecurringSync(f.target, 'worker', f.options, {
      store, authorizeFetch: async () => {},
      reader: { async readPage() {
        if (change === 'revoked') {
          await db.query(`UPDATE synthetic_provider_credential SET revoked_at=now(),ciphertext=NULL
            WHERE workspace_id=$1 AND connection_id=$2`, [f.workspaceId, f.connectionId]);
        } else {
          await db.withTransaction(async tx => {
            await tx.query('UPDATE synthetic_provider_credential SET version=2 WHERE workspace_id=$1', [f.workspaceId]);
            await tx.query('UPDATE ads_provider_binding SET credential_version=2 WHERE workspace_id=$1', [f.workspaceId]);
          });
        }
        return { records: [f.row('1')], nextCursor: null, completeness: 'UNKNOWN', credentialFence: f.fence };
      } },
    });
    expect(status).toMatchObject({ status: change === 'revoked' ? 'auth-revoked' : 'credential-changed' });
    await f.verifyCounts(0, 0);
    expect(await store.getStream(f.workspaceId, f.stream.id)).toMatchObject({ cursorVersion: 0 });
  });

  it('rolls back earlier reporting writes and the cursor when a later delivery conflicts', async () => {
    const f = await fixture();
    const store = f.makeStore();
    const lease = (await store.claimLease(f.workspaceId, f.stream.id, 'worker', 10000))!;
    const makeRow = (campaignId: string, nativeDeliveryId: string) => ({
      nativeDeliveryId,
      observation: {
        workspaceId: f.workspaceId, connectionId: f.connectionId, provider: 'google-ads' as const,
        credentialVersion: 1, nativeResourceId: `customers/${f.target.advertiserScope}/campaigns/${campaignId}`,
        advertiserScope: f.target.advertiserScope, periodStart: f.target.periodStart, periodEnd: f.target.periodEnd,
        accountTimezone: 'UTC', currency: 'USD', units: 'micros', queryShape: f.target.queryShape,
        dimensions: { campaignId }, metrics: { impressions: '1' }, completeness: 'unknown' as const,
        contextDigest: { credentialId: f.fence.credentialId, credentialVersion: 1 },
      },
    });
    await expect(store.commitPage(f.workspaceId, f.stream.id, lease.token, {
      expectedVersion: 0, expectedCursor: null, nextCursor: 'next', completed: false, pageKey: 'first',
      observations: [makeRow('1', 'same-delivery'), makeRow('2', 'same-delivery')],
    }, false, f.fence)).rejects.toMatchObject({ code: 'SYNC_PAGE_COLLISION' });
    await f.verifyCounts(0, 0);
    expect(await store.getStream(f.workspaceId, f.stream.id)).toMatchObject({ cursorVersion: 0, cursor: null });
  });
});
