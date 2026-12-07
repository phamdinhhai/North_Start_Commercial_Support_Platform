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
suite('Meta Ads acquisition through Nest and PostgreSQL', () => {
  let app: NestFastifyApplication;
  let db: PostgresService;
  let provider: Server;
  let baseUrl = '';
  let impressions = '42';
  let spend = '19.75';
  let revoked = false;
  let budgetTime = 0;
  let dispatchCount = 0;
  const workspaceId = `meta-http-${randomUUID()}`;
  const connectionId = randomUUID();
  const accountId = 'act_1234567890';
  const accessToken = 'oauth-fixture-' + 'm'.repeat(43);
  const ctx = { workspaceId, userId: 'meta-admin', role: 'admin' as const, isDemo: false };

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
    await db.query("INSERT INTO source_connection(id,workspace_id,provider,route,page_id,status) VALUES($1,$2,'meta-ads','meta-ads-reporting',$3,'active')", [connectionId, workspaceId, accountId]);
    await db.query("INSERT INTO ads_provider_binding(workspace_id,connection_id,provider,purpose,advertiser_scope,credential_version) VALUES($1,$2,'meta-ads','acquisition-reporting',$3,2)", [workspaceId, connectionId, accountId]);
    await db.query("INSERT INTO synthetic_provider_credential(workspace_id,connection_id,credential_id,provider,account_id,scopes,version,expires_at,rotated_at,ciphertext) VALUES($1,$2,$3,'meta-ads',$4,ARRAY['ads_read'],2,'2099-01-01T00:00:00Z',now(),repeat('x',32)::bytea)", [workspaceId, connectionId, randomUUID(), accountId]);
    provider = createServer(async (request, response) => {
      const parsed = new URL(request.url ?? '/', 'http://127.0.0.1');
      if (request.method !== 'GET' || parsed.pathname !== `/v27.0/${accountId}/insights` || request.headers.authorization !== `Bearer ${accessToken}` || parsed.searchParams.has('access_token')) {
        response.writeHead(403).end();
        return;
      }
      const range = JSON.parse(parsed.searchParams.get('time_range') ?? '{}') as { since?: string; until?: string };
      dispatchCount++;
      response.setHeader('content-type', 'application/json');
      response.end(JSON.stringify({
        data: [{
          account_id: accountId.slice(4),
          account_currency: 'USD',
          campaign_id: 'fixture-42',
          campaign_name: 'Meta Durable Campaign',
          date_start: range.since ?? '2026-12-01',
          date_stop: range.until ?? '2026-12-01',
          impressions,
          spend,
        }],
      }));
    });
    await new Promise<void>(resolve => provider.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(provider.address() as { port: number }).port}`;
    const managed = {
      endpoint: () => baseUrl,
      owns: (scope: { workspaceId: string; connectionId: string }) => scope.workspaceId === workspaceId && scope.connectionId === connectionId,
      supports: () => true,
      status: async () => ({ state: 'READY' as const, credentialId: 'meta-cred-1', version: 2, expiresAt: '2099-01-01T00:00:00Z', scopes: ['ads_read'] }),
      resolve: async () => ({ workspaceId, connectionId, provider: 'meta-ads' as const, accountId, scopes: ['ads_read'], credentialId: 'meta-cred-1', version: 2, secret: accessToken, expiresAt: '2099-01-01T00:00:00Z' }),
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

  afterAll(async () => { await app?.close(); provider?.close(); await db?.onModuleDestroy(); });

  it('acquires, replays, and revises durable Meta campaign rows through the actual HTTP route and shared Ads API', async () => {
    const payload = {
      connectionId,
      campaignId: 'fixture-42',
      periodStart: '2026-12-01',
      periodEnd: '2026-12-01',
      accountTimezone: 'Asia/Ho_Chi_Minh',
      currency: 'USD',
    };
    const acquire = () => app.inject({ method: 'POST', url: '/v1/ads/reporting/acquire-meta', payload });
    const first = await acquire();
    expect(first.statusCode, JSON.stringify(first.json())).toBe(201);
    budgetTime += 1_000;
    const replay = await acquire();
    expect(replay.statusCode, JSON.stringify(replay.json())).toBe(201);
    impressions = '55';
    spend = '24.25';
    budgetTime += 1_000;
    const revised = await acquire();
    expect(revised.statusCode, JSON.stringify(revised.json())).toBe(201);

    const read = await app.inject({ method: 'GET', url: '/v1/ads/reporting?provider=meta-ads&periodStart=2026-12-01&periodEnd=2026-12-01' });
    expect(read.statusCode).toBe(200);
    expect(read.json()).toMatchObject({
      attribution: 'UNKNOWN',
      revenue: 'UNKNOWN',
      items: [{
        provider: 'meta-ads',
        nativeResourceId: `${accountId}/campaigns/42`,
        currency: 'USD',
        units: 'currency-major-decimal',
        completeness: 'unknown',
        dimensions: { accountId, campaignId: '42', campaignName: 'Meta Durable Campaign' },
        latestMetrics: { impressions: '55', spend: '24.25' },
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
      url: '/v1/ads/reporting/acquire-meta',
      payload: {
        connectionId, campaignId: 'fixture-42', periodStart: '2026-12-02', periodEnd: '2026-12-02',
        accountTimezone: 'Asia/Ho_Chi_Minh', currency: 'USD',
      },
    });
    expect(response.statusCode).toBe(503);
    expect(dispatchCount).toBe(dispatchesBefore);
    revoked = false;
  });
});
