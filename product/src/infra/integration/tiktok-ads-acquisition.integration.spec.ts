import { createServer, type Server } from 'node:http';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { AppModule } from '../../app.module';
import { AUTH_CONTEXT_RESOLVER } from '../../ports/auth';
import { HYBRID_FIXTURE_READER } from '../../ports/hybrid-fixture-reader';
import { FixtureReadBudget } from '../../ports/fixture-read-budget';
import { SOURCE_SYNTHETIC_MODE } from '../../ports/source-fixture-decoder';
import { ConfiguredHybridFixtureReader } from '../../adapters/hybrid-sdk/fixture-reader';
import { Migrator, loadMigrations } from '../postgres/migrator';
import { PostgresService } from '../postgres/postgres.service';

const suite = process.env.TEST_DATABASE_URL ? describe : describe.skip;
suite('TikTok Ads acquisition through Nest and PostgreSQL', () => {
  let app: NestFastifyApplication;
  let db: PostgresService;
  let provider: Server;
  let baseUrl = '';
  let impressions = '42';
  let spend = '19.75';
  let revoked = false;
  let budgetTime = 0;
  let dispatchCount = 0;
  const workspaceId = `tiktok-http-${randomUUID()}`;
  const connectionId = randomUUID();
  const accountId = '1900000000000123456';
  const managedToken = 'oauth-fixture-tiktok-pg-0123456789abcdef0123456789ab';
  const ctx = { workspaceId, userId: 'tiktok-admin', role: 'admin' as const, isDemo: false };

  beforeAll(async () => {
    process.env.DEPLOYMENT_MODE = 'test';
    process.env.NODE_ENV = 'test';
    process.env.PILOT_STORE_MODE = 'postgres';
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    process.env.AUTH_MODE = 'oidc';
    process.env.OIDC_ISSUER = 'https://ads.test.invalid/issuer';
    process.env.OIDC_JWKS_URI = 'https://ads.test.invalid/jwks';
    process.env.OIDC_AUDIENCE = 'ads-test';
    process.env.SOURCE_INTEGRATION_SYNTHETIC_ENABLED = 'true';
    db = new PostgresService({ connectionString: process.env.TEST_DATABASE_URL });
    await new Migrator(db, loadMigrations()).up();
    await db.query('INSERT INTO workspace(id,name) VALUES($1,$1)', [workspaceId]);
    await db.query("INSERT INTO source_connection(id,workspace_id,provider,route,page_id,status) VALUES($1,$2,'tiktok-ads','tiktok-ads-reporting',$3,'active')", [connectionId, workspaceId, accountId]);
    await db.query("INSERT INTO ads_provider_binding(workspace_id,connection_id,provider,purpose,advertiser_scope,credential_version) VALUES($1,$2,'tiktok-ads','acquisition-reporting',$3,4)", [workspaceId, connectionId, accountId]);
    await db.query("INSERT INTO synthetic_provider_credential(workspace_id,connection_id,credential_id,provider,account_id,scopes,version,expires_at,rotated_at,ciphertext) VALUES($1,$2,$3,'tiktok-ads',$4,ARRAY['ads.reporting.read'],4,'2099-01-01T00:00:00Z',now(),repeat('x',32)::bytea)", [workspaceId, connectionId, randomUUID(), accountId]);

    provider = createServer((request, response) => {
      const url = new URL(request.url ?? '/', 'http://127.0.0.1');
      if (request.method !== 'GET' || request.headers['access-token'] !== managedToken) {
        response.writeHead(403).end();
        return;
      }
      dispatchCount++;
      response.setHeader('content-type', 'application/json');
      if (url.pathname === '/open_api/v1.3/advertiser/info/') {
        response.end(JSON.stringify({ code: 0, data: { list: [{ advertiser_id: accountId, currency: 'USD', timezone: 'Asia/Ho_Chi_Minh' }] } }));
        return;
      }
      if (url.pathname === '/open_api/v1.3/report/integrated/get/') {
        response.end(JSON.stringify({
          code: 0,
          data: {
            list: [{ dimensions: { campaign_id: '654321', stat_time_day: '2026-12-01 00:00:00' }, metrics: { impressions, clicks: '4', spend } }],
            page_info: { page: 1, page_size: 100, total_page: 1 },
          },
        }));
        return;
      }
      response.writeHead(404).end();
    });
    await new Promise<void>(resolve => provider.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(provider.address() as { port: number }).port}`;

    const managed = {
      endpoint: () => baseUrl,
      owns: (scope: { workspaceId: string; connectionId: string }) => scope.workspaceId === workspaceId && scope.connectionId === connectionId,
      supports: () => true,
      status: async () => ({ state: 'READY' as const, credentialId: 'credential-tt-1', version: 4, expiresAt: '2099-01-01T00:00:00Z', scopes: ['ads.reporting.read'] }),
      resolve: async () => ({ workspaceId, connectionId, provider: 'tiktok-ads' as const, accountId, scopes: ['ads.reporting.read'], credentialId: 'credential-tt-1', version: 4, secret: managedToken, expiresAt: '2099-01-01T00:00:00Z' }),
      verify: async () => { if (revoked) throw new Error('CREDENTIAL_REVOKED'); },
    };
    const reader = new ConfiguredHybridFixtureReader(undefined, managed, new FixtureReadBudget(() => budgetTime));
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(AUTH_CONTEXT_RESOLVER).useValue({ resolve: () => ctx })
      .overrideProvider(HYBRID_FIXTURE_READER).useValue(reader)
      .overrideProvider(SOURCE_SYNTHETIC_MODE).useValue(true)
      .compile();
    app = module.createNestApplication<NestFastifyApplication>(new FastifyAdapter(), { logger: false });
    app.setGlobalPrefix('v1');
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterAll(async () => { await app?.close(); await provider?.close(); await db?.onModuleDestroy(); });

  it('acquires, replays, and revises durable TikTok campaign rows through the HTTP route and shared reporting read API', async () => {
    const payload = {
      connectionId,
      campaignIds: ['654321'],
      reportDate: '2026-12-01',
      accountTimezone: 'Asia/Ho_Chi_Minh',
      queryShape: 'tiktok-basic-auction-campaign-local-day-v1',
    };
    const acquire = async () => app.inject({ method: 'POST', url: '/v1/ads/reporting/acquire-tiktok', payload });

    const first = await acquire();
    expect(first.statusCode, JSON.stringify(first.json())).toBe(201);
    budgetTime += 1_000;
    const replay = await acquire();
    expect(replay.statusCode, JSON.stringify(replay.json())).toBe(201);

    impressions = '50';
    spend = '24.50';
    budgetTime += 1_000;
    const revised = await acquire();
    expect(revised.statusCode, JSON.stringify(revised.json())).toBe(201);

    const read = await app.inject({ method: 'GET', url: '/v1/ads/reporting?provider=tiktok-ads&periodStart=2026-12-01&periodEnd=2026-12-01' });
    expect(read.statusCode).toBe(200);
    expect(read.json()).toMatchObject({
      attribution: 'UNKNOWN',
      revenue: 'UNKNOWN',
      items: [{
        provider: 'tiktok-ads',
        nativeResourceId: `advertisers/${accountId}/campaigns/654321`,
        currency: 'USD',
        units: 'currency-major-decimal',
        completeness: 'unknown',
        latestMetrics: { impressions: '50', clicks: '4', spend: '24.50' },
        revision: 1,
      }],
    });
    expect((await db.query('SELECT count(*)::int AS count FROM ads_reporting_observation WHERE workspace_id=$1', [workspaceId])).rows[0].count).toBe(1);
    expect((await db.query('SELECT count(*)::int AS count FROM ads_reporting_delivery WHERE workspace_id=$1', [workspaceId])).rows[0].count).toBe(2);
  });

  it('denies a revoked managed credential before provider dispatch', async () => {
    const dispatchesBefore = dispatchCount;
    revoked = true;
    budgetTime += 1_000;
    const response = await app.inject({
      method: 'POST',
      url: '/v1/ads/reporting/acquire-tiktok',
      payload: {
        connectionId,
        campaignIds: ['654321'],
        reportDate: '2026-12-02',
        accountTimezone: 'Asia/Ho_Chi_Minh',
        queryShape: 'tiktok-basic-auction-campaign-local-day-v1',
      },
    });
    expect(response.statusCode).toBe(503);
    expect(dispatchCount).toBe(dispatchesBefore);
    revoked = false;
  });
});
