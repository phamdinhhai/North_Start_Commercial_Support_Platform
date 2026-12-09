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
suite('Google Ads acquisition through Nest and PostgreSQL', () => {
  let app: NestFastifyApplication;
  let db: PostgresService;
  let provider: Server;
  let baseUrl = '';
  let impressions = '7';
  let timeZone = 'Asia/Ho_Chi_Minh';
  const queries: string[] = [];
  let revoked = false;
  let budgetTime = 0;
  let dispatchCount = 0;
  const workspaceId = `google-http-${randomUUID()}`;
  const connectionId = randomUUID();
  const accountId = '1234567890';
  const ctx = { workspaceId, userId: 'google-admin', role: 'admin' as const, isDemo: false };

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
    await db.query("INSERT INTO source_connection(id,workspace_id,provider,route,page_id,status) VALUES($1,$2,'google-ads','google-ads-reporting',$3,'active')", [connectionId, workspaceId, accountId]);
    await db.query("INSERT INTO ads_provider_binding(workspace_id,connection_id,provider,purpose,advertiser_scope,credential_version) VALUES($1,$2,'google-ads','acquisition-reporting',$3,4)", [workspaceId, connectionId, accountId]);
    await db.query("INSERT INTO synthetic_provider_credential(workspace_id,connection_id,credential_id,provider,account_id,scopes,version,expires_at,rotated_at,ciphertext) VALUES($1,$2,$3,'google-ads',$4,ARRAY['ads.reporting.read'],4,'2099-01-01T00:00:00Z',now(),repeat('x',32)::bytea)", [workspaceId, connectionId, randomUUID(), accountId]);
    provider = createServer(async (request, response) => {
      if (request.method !== 'POST' || request.url !== `/v25/customers/${accountId}/googleAds:search` || request.headers.authorization !== 'Bearer google-fixture-token') {
        response.writeHead(403).end(); return;
      }
      dispatchCount++;
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(Buffer.from(chunk));
      const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { query: string };
      queries.push(parsed.query);
      response.setHeader('content-type', 'application/json');
      response.end(JSON.stringify({ results: [{ customer: { id: accountId, currencyCode: 'USD', timeZone }, campaign: { id: '42' }, metrics: { impressions, clicks: null, costMicros: '1200' } }] }));
    });
    await new Promise<void>(resolve => provider.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(provider.address() as { port: number }).port}`;
    const managed = {
      endpoint: () => baseUrl,
      owns: (scope: { workspaceId: string; connectionId: string }) => scope.workspaceId === workspaceId && scope.connectionId === connectionId,
      supports: () => true,
      status: async () => ({ state: 'READY' as const, credentialId: 'credential-1', version: 4, expiresAt: '2099-01-01T00:00:00Z', scopes: ['ads.reporting.read'] }),
      resolve: async () => ({ workspaceId, connectionId, provider: 'google-ads' as const, accountId, scopes: ['ads.reporting.read'], credentialId: 'credential-1', version: 4, secret: 'google-fixture-token', expiresAt: '2099-01-01T00:00:00Z' }),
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

  it('acquires, replays and revisions durable campaign rows through the actual HTTP route', async () => {
    const payload = { connectionId, campaignIds: ['42'], periodStart: '2026-12-01', periodEnd: '2026-12-01', accountTimezone: 'Asia/Ho_Chi_Minh', queryShape: 'campaign.metrics.v1' };
    const acquire = async () => app.inject({ method: 'POST', url: '/v1/ads/reporting/acquire', payload });
    const first = await acquire();
    expect(first.statusCode, JSON.stringify(first.json())).toBe(201);
    budgetTime += 1_000;
    const second = await acquire();
    expect(second.statusCode, JSON.stringify(second.json())).toBe(201);
    impressions = '9';
    budgetTime += 1_000;
    const revised = await acquire();
    expect(revised.statusCode, JSON.stringify(revised.json())).toBe(201);
    const expectedQuery = "SELECT customer.id, customer.currency_code, campaign.id, campaign.name, customer.time_zone, metrics.impressions, metrics.clicks, metrics.cost_micros FROM campaign WHERE campaign.id = 42 AND segments.date BETWEEN '2026-12-01' AND '2026-12-01'";
    expect(queries).toEqual([expectedQuery, expectedQuery, expectedQuery]);
    const read = await app.inject({ method: 'GET', url: `/v1/ads/reporting?provider=google-ads&periodStart=2026-12-01&periodEnd=2026-12-01` });
    expect(read.statusCode).toBe(200);
    expect(read.json()).toMatchObject({ attribution: 'UNKNOWN', revenue: 'UNKNOWN', items: [{ nativeResourceId: `customers/${accountId}/campaigns/42`, currency: 'USD', units: 'micros', completeness: 'unknown', latestMetrics: { impressions: '9', clicks: null, costMicros: '1200' }, revision: expect.any(Number) }] });
    expect((await db.query('SELECT count(*)::int AS count FROM ads_reporting_observation WHERE workspace_id=$1', [workspaceId])).rows[0].count).toBe(1);
    expect((await db.query('SELECT count(*)::int AS count FROM ads_reporting_delivery WHERE workspace_id=$1', [workspaceId])).rows[0].count).toBe(2);
  });

  it('rejects provider timezone disagreement without writing observations or deliveries', async () => {
    timeZone = 'UTC';
    budgetTime += 1_000;
    try {
      const response = await app.inject({ method: 'POST', url: '/v1/ads/reporting/acquire', payload: {
        connectionId, campaignIds: ['42'], periodStart: '2026-12-02', periodEnd: '2026-12-03',
        accountTimezone: 'Asia/Ho_Chi_Minh', queryShape: 'campaign.metrics.v1',
      } });
      expect(response.statusCode).toBe(502);
      expect(response.json()).toEqual({ code: 'PROVIDER_RESPONSE_INVALID' });
      expect(queries.at(-1)).toContain("segments.date BETWEEN '2026-12-02' AND '2026-12-03'");
      expect((await db.query('SELECT count(*)::int AS count FROM ads_reporting_observation WHERE workspace_id=$1', [workspaceId])).rows[0].count).toBe(1);
      expect((await db.query('SELECT count(*)::int AS count FROM ads_reporting_delivery WHERE workspace_id=$1', [workspaceId])).rows[0].count).toBe(2);
    } finally {
      timeZone = 'Asia/Ho_Chi_Minh';
    }
  });

  it('denies a revoked managed credential before provider dispatch', async () => {
    const dispatchesBefore = dispatchCount;
    revoked = true;
    budgetTime += 1_000;
    const response = await app.inject({ method: 'POST', url: '/v1/ads/reporting/acquire', payload: { connectionId, campaignIds: ['42'], periodStart: '2026-12-02', periodEnd: '2026-12-02', accountTimezone: 'Asia/Ho_Chi_Minh', queryShape: 'campaign.metrics.v1' } });
    expect(response.statusCode).toBe(503);
    expect(dispatchCount).toBe(dispatchesBefore);
    revoked = false;
  });
});
