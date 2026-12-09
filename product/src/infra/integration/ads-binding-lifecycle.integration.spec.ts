import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { describe, expect, it, vi } from 'vitest';
import { AppModule } from '../../app.module';
import { FixtureReadBudget } from '../../ports/fixture-read-budget';
import { PgAdsReportingStore } from '../postgres/pg-ads-reporting.store';
import { PgMembershipStore } from '../membership/pg-membership.store';
import { loadMigrations, Migrator } from '../postgres/migrator';
import { PostgresService } from '../postgres/postgres.service';
import { PgSourceIntegrationStore } from '../source-integration/pg-source-integration.store';

async function form(request: IncomingMessage) {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(Buffer.from(chunk));
  return new URLSearchParams(Buffer.concat(chunks).toString());
}

const suite = process.env.TEST_DATABASE_URL ? describe : describe.skip;
suite('Ads provider binding lifecycle through OAuth, custody rotation, and PostgreSQL reporting fence', () => {
  it('creates and advances ads_provider_binding atomically through OAuth configure, refresh, revoke, and reconnect without manual SQL seeding', async () => {
    const db = new PostgresService({ connectionString: process.env.TEST_DATABASE_URL });
    const workspace = `ads-binding-${randomUUID()}`;
    const accountId = '1234567890';
    const permission = 'ads.reporting.read';
    const makeToken = () => randomBytes(32).toString('base64url');
    const firstToken = 'oauth-fixture-' + makeToken();
    const secondToken = 'oauth-fixture-' + makeToken();
    const thirdToken = 'oauth-fixture-' + makeToken();
    const refreshToken = 'oauth-fixture-refresh-' + makeToken();
    const custodyKey = randomBytes(32).toString('base64');
    const { publicKey, privateKey } = await generateKeyPair('RS256');
    const jwk = { ...await exportJWK(publicKey), kid: 'ads-binding-oidc', alg: 'RS256', use: 'sig' };
    const codes = new Map<string, string>();
    let authCodeCount = 0;
    let activeBearer = firstToken;
    let impressions = '11';
    let reportingDispatches = 0;

    const provider = createServer(async (request, response) => {
      try {
        const url = new URL(request.url ?? '/', 'http://fixture.invalid');
        const send = (value: unknown) => response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(value));
        if (url.pathname === '/jwks') return send({ keys: [jwk] });
        if (url.pathname === '/authorize' && request.method === 'GET') {
          const params = url.searchParams;
          if (params.get('code_challenge_method') !== 'S256' || params.get('scope') !== permission) {
            return response.writeHead(400).end();
          }
          const code = 'oauth-fixture-' + makeToken();
          codes.set(code, params.get('code_challenge') ?? '');
          const target = new URL(params.get('redirect_uri') ?? '');
          target.searchParams.set('state', params.get('state') ?? '');
          target.searchParams.set('code', code);
          return response.writeHead(302, { location: target.toString() }).end();
        }
        if (url.pathname === '/token' && request.method === 'POST') {
          const params = await form(request);
          const isRefresh = params.get('grant_type') === 'refresh_token';
          if (isRefresh) {
            if (params.get('refresh_token') !== refreshToken) return response.writeHead(400).end();
            activeBearer = secondToken;
            return send({
              token_type: 'Bearer', expires_in: 60, account_id: accountId, scope: permission,
              access_token: secondToken, refresh_token: refreshToken,
            });
          }
          const code = params.get('code') ?? '';
          const challenge = codes.get(code);
          codes.delete(code);
          if (!challenge || challenge !== createHash('sha256').update(params.get('code_verifier') ?? '').digest('base64url')) {
            return response.writeHead(400).end();
          }
          authCodeCount++;
          const issued = authCodeCount === 1 ? firstToken : thirdToken;
          activeBearer = issued;
          return send({
            token_type: 'Bearer', expires_in: 60, account_id: accountId, scope: permission,
            access_token: issued, refresh_token: refreshToken,
          });
        }
        if (request.method === 'POST' && url.pathname === `/v25/customers/${accountId}/googleAds:search`
            && request.headers.authorization === `Bearer ${activeBearer}`) {
          reportingDispatches++;
          return send({
            results: [{
              customer: { id: accountId, currencyCode: 'USD', timeZone: 'Asia/Ho_Chi_Minh' },
              campaign: { id: '42' },
              metrics: { impressions, clicks: '2', costMicros: '1500' },
            }],
          });
        }
        return response.writeHead(403).end();
      } catch {
        response.writeHead(400).end();
      }
    });

    let app: NestFastifyApplication | undefined;
    let budgetTime = 0;
    const consume = FixtureReadBudget.prototype.consume;
    const budget = vi.spyOn(FixtureReadBudget.prototype, 'consume').mockImplementation(function (this: FixtureReadBudget, scope) {
      consume.call(this, scope, budgetTime);
    });
    try {
      await new Promise<void>(resolve => provider.listen(0, '127.0.0.1', resolve));
      const issuer = 'http://127.0.0.1:' + (provider.address() as AddressInfo).port;
      await new Migrator(db, loadMigrations()).up();
      await db.query('INSERT INTO workspace(id,name) VALUES ($1,$1)', [workspace]);
      const membership = new PgMembershipStore(db);
      const admin = await membership.grant({ workspaceId: workspace, issuer, subject: 'ads-binding-admin', baseRole: 'admin' });
      const connection = await new PgSourceIntegrationStore(db).createConnection(
        { workspaceId: workspace, role: 'admin', userId: admin.userId, isDemo: false },
        { provider: 'google-ads', route: 'google-ads-reporting', pageId: accountId },
      );

      // No manual ads_provider_binding row exists before credential configuration.
      expect((await db.query('SELECT * FROM ads_provider_binding WHERE workspace_id=$1 AND connection_id=$2', [workspace, connection.id])).rows).toEqual([]);

      const envConfig = {
        DEPLOYMENT_MODE: 'test',
        NODE_ENV: 'test',
        AUTH_MODE: 'oidc',
        PILOT_STORE_MODE: 'postgres',
        DATABASE_URL: process.env.TEST_DATABASE_URL!,
        OIDC_ISSUER: issuer,
        OIDC_JWKS_URI: issuer + '/jwks',
        OIDC_AUDIENCE: 'ads-binding-test',
        OIDC_BROWSER_ENABLED: 'false',
        SOURCE_INTEGRATION_SYNTHETIC_ENABLED: 'true',
        HYBRID_FIXTURE_ENABLED: 'true',
        HYBRID_API_FIXTURES_JSON: '',
        EXTERNAL_OAUTH_FIXTURE_ENABLED: 'true',
        EXTERNAL_OAUTH_FIXTURE_CUSTODY_KEY: custodyKey,
        EXTERNAL_OAUTH_FIXTURE_JSON: JSON.stringify({
          tokenUrl: issuer + '/token',
          authorizeUrl: issuer + '/authorize',
          redirectUri: issuer + '/callback',
          clientId: 'oauth-fixture-ads-binding',
          googleAdsReadBaseUrl: issuer + '/',
          connections: [{
            workspaceId: workspace,
            connectionId: connection.id,
            accountId,
            provider: 'google-ads',
            scopes: [permission],
          }],
        }),
      };
      for (const [key, value] of Object.entries(envConfig)) vi.stubEnv(key, value);

      const actorToken = await new SignJWT({})
        .setProtectedHeader({ alg: 'RS256', kid: jwk.kid })
        .setSubject('ads-binding-admin')
        .setIssuer(issuer)
        .setAudience('ads-binding-test')
        .setIssuedAt()
        .setExpirationTime('5m')
        .sign(privateKey);

      const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
        .overrideProvider(PostgresService).useValue(new PostgresService({ connectionString: process.env.TEST_DATABASE_URL }))
        .compile();
      app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter(), { logger: false });
      app.setGlobalPrefix('v1');
      await app.listen(0, '127.0.0.1');
      const origin = await app.getUrl();

      const post = async (route: string, payload: object) => {
        const response = await fetch(origin + '/v1/' + route, {
          method: 'POST',
          headers: { authorization: 'Bearer ' + actorToken, 'content-type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const raw = await response.text();
        for (const secret of [firstToken, secondToken, thirdToken, refreshToken, custodyKey]) {
          expect(raw.includes(secret)).toBe(false);
        }
        return { status: response.status, payload: JSON.parse(raw) };
      };

      const authorize = async () => {
        const start = await post('integration/oauth-fixture/start', { connectionId: connection.id });
        expect(start.status, JSON.stringify(start.payload)).toBe(201);
        const approval = await fetch(start.payload.authorizationUrl, { redirect: 'manual' });
        expect(approval.status).toBe(302);
        const redirect = new URL(approval.headers.get('location')!);
        return post('integration/oauth-fixture/callback', {
          state: redirect.searchParams.get('state'),
          code: redirect.searchParams.get('code'),
        });
      };

      const acquirePayload = (period: string) => ({
        connectionId: connection.id,
        campaignIds: ['42'],
        periodStart: period,
        periodEnd: period,
        accountTimezone: 'Asia/Ho_Chi_Minh',
        queryShape: 'campaign.metrics.v1',
      });

      // 1. OAuth configure creates credential v1 and ads_provider_binding v1 atomically.
      const configured = await authorize();
      expect(configured.status, JSON.stringify(configured.payload)).toBe(201);
      expect(configured.payload).toMatchObject({ state: 'CONFIGURED', version: 1, provider: 'google-ads', accountId });
      const credentialId = configured.payload.credentialId as string;

      expect((await db.query(
        'SELECT workspace_id, connection_id, provider, purpose, advertiser_scope, credential_version FROM ads_provider_binding WHERE workspace_id=$1 AND connection_id=$2',
        [workspace, connection.id],
      )).rows).toEqual([{
        workspace_id: workspace,
        connection_id: connection.id,
        provider: 'google-ads',
        purpose: 'acquisition-reporting',
        advertiser_scope: accountId,
        credential_version: 1,
      }]);

      // Acquisition under v1 passes the PostgreSQL ads_provider_binding fence without manual seeding.
      const firstAcquire = await post('ads/reporting/acquire', acquirePayload('2026-12-01'));
      expect(firstAcquire.status, JSON.stringify(firstAcquire.payload)).toBe(201);
      expect(firstAcquire.payload.observations[0]).toMatchObject({ credentialVersion: 1, metrics: { impressions: '11', clicks: '2', costMicros: '1500' } });

      // 2. OAuth refresh rotates credential to v2 and advances ads_provider_binding to v2 atomically.
      const refreshed = await post('integration/oauth-fixture/refresh', { credentialId, expectedVersion: 1 });
      expect(refreshed.status, JSON.stringify(refreshed.payload)).toBe(201);
      expect(refreshed.payload).toMatchObject({ state: 'CONFIGURED', version: 2 });

      expect((await db.query<{ credential_version: number }>(
        'SELECT credential_version FROM ads_provider_binding WHERE workspace_id=$1 AND connection_id=$2',
        [workspace, connection.id],
      )).rows).toEqual([{ credential_version: 2 }]);

      impressions = '19';
      budgetTime += 1_000;
      const secondAcquire = await post('ads/reporting/acquire', acquirePayload('2026-12-02'));
      expect(secondAcquire.status, JSON.stringify(secondAcquire.payload)).toBe(201);
      expect(secondAcquire.payload.observations[0]).toMatchObject({ credentialVersion: 2, metrics: { impressions: '19', clicks: '2', costMicros: '1500' } });

      // Stale credentialVersion=1 is rejected by the PostgreSQL authority fence after rotation to v2.
      const reportingStore = new PgAdsReportingStore(db);
      await expect(reportingStore.recordWithDelivery({
        workspaceId: workspace,
        connectionId: connection.id,
        provider: 'google-ads',
        credentialVersion: 1,
        nativeResourceId: `customers/${accountId}/campaigns/42`,
        advertiserScope: accountId,
        periodStart: '2026-12-02',
        periodEnd: '2026-12-02',
        accountTimezone: 'Asia/Ho_Chi_Minh',
        currency: 'USD',
        units: 'micros',
        queryShape: 'campaign.metrics.v1',
        dimensions: { customerId: accountId, campaignId: '42' },
        metrics: { impressions: '19', clicks: '2', costMicros: '1500' },
        contextDigest: { provider: 'google-ads', credentialVersion: 1 },
        completeness: 'unknown',
      }, `stale-v1-${randomUUID()}`, {})).rejects.toThrow('CREDENTIAL_FENCE_CONFLICT');

      // 3. Revocation fails closed on subsequent Ads reporting acquisition.
      const revoked = await post('integration/oauth-fixture/revoke', { credentialId });
      expect(revoked.status, JSON.stringify(revoked.payload)).toBe(201);
      expect(revoked.payload).toMatchObject({ state: 'REVOKED', version: 2 });

      budgetTime += 1_000;
      const deniedAcquire = await post('ads/reporting/acquire', acquirePayload('2026-12-03'));
      expect(deniedAcquire).toMatchObject({ status: 403, payload: { code: 'CREDENTIAL_UNAVAILABLE' } });
      expect(reportingDispatches).toBe(2);

      // 4. Re-authorizing after revocation advances both credential and ads_provider_binding to v3.
      const reconnected = await authorize();
      expect(reconnected.status, JSON.stringify(reconnected.payload)).toBe(201);
      expect(reconnected.payload).toMatchObject({ credentialId, state: 'CONFIGURED', version: 3 });
      expect((await db.query<{ credential_version: number }>(
        'SELECT credential_version FROM ads_provider_binding WHERE workspace_id=$1 AND connection_id=$2',
        [workspace, connection.id],
      )).rows).toEqual([{ credential_version: 3 }]);

      impressions = '27';
      budgetTime += 1_000;
      const thirdAcquire = await post('ads/reporting/acquire', acquirePayload('2026-12-03'));
      expect(thirdAcquire.status, JSON.stringify(thirdAcquire.payload)).toBe(201);
      expect(thirdAcquire.payload.observations[0]).toMatchObject({ credentialVersion: 3, metrics: { impressions: '27', clicks: '2', costMicros: '1500' } });
      expect(reportingDispatches).toBe(3);
    } finally {
      await app?.close();
      await db.onModuleDestroy();
      provider.closeAllConnections();
      await new Promise<void>(resolve => provider.close(() => resolve()));
      budget.mockRestore();
      vi.unstubAllEnvs();
    }
  }, 25_000);
});
