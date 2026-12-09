import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { expect, it } from 'vitest';
import { SyntheticProviderOAuthService } from '../application/provider-credentials/synthetic-provider-oauth.service';
import { TestOnlyProviderCredentialStore } from '../application/provider-credentials/test-only-credential-store';
import { SourceIntegrationService } from '../application/source-integration/source-integration.service';
import { LoopbackSyntheticOAuthExchange } from '../infra/auth/loopback-synthetic-oauth-exchange';
import { AUTH_CONTEXT_RESOLVER, MEMBERSHIP_STORE } from '../ports/auth';
import { SYNTHETIC_PROVIDER_OAUTH } from '../ports/synthetic-provider-oauth';
import { SyntheticProviderOAuthController } from './synthetic-provider-oauth.controller';

it('binds OAuth start, exchange, status and revocation to the active workspace, user and source', async () => {
  let exchanges = 0;
  let active = true;
  let revokedDuringExchange = false;
  const accessToken = 'oauth-fixture-' + 'x'.repeat(40);
  const refreshToken = 'oauth-fixture-refresh-' + 'y'.repeat(40);
  const provider = createServer(async (request, response) => {
    exchanges++;
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(Buffer.from(chunk));
    const params = new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
    const exchangeMode = params.get('grant_type');
    const valid = exchangeMode === 'authorization_code' ? params.get('code_verifier')?.length === 43
      : exchangeMode === 'refresh_token' && params.get('refresh_token') === refreshToken;
    if (request.url !== '/token' || !valid) {
      response.writeHead(400).end();
      return;
    }
    if (revokedDuringExchange) active = false;
    response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({
      token_type: 'Bearer', expires_in: 60, access_token: accessToken, refresh_token: refreshToken,
      scope: 'messages.read', account_id: 'fixture-account',
    }));
  });
  await new Promise<void>(resolve => provider.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + (provider.address() as AddressInfo).port;
  const connection = {
    workspaceId: 'fixture-workspace', connectionId: 'fixture-connection',
    provider: 'pancake' as const, accountId: 'fixture-account', scopes: ['messages.read'],
  };
  const config = {
    authorizeUrl: base + '/authorize', tokenUrl: base + '/token', redirectUri: base + '/callback',
    clientId: 'oauth-fixture-client', connections: [connection],
  };
  const service = new SyntheticProviderOAuthService(config, new TestOnlyProviderCredentialStore('test', true),
    new LoopbackSyntheticOAuthExchange(config), { EXTERNAL_OAUTH_FIXTURE_ENABLED: 'true', DEPLOYMENT_MODE: 'test' });
  let app: NestFastifyApplication | undefined;
  try {
    const moduleRef = await Test.createTestingModule({
      controllers: [SyntheticProviderOAuthController],
      providers: [
        { provide: SYNTHETIC_PROVIDER_OAUTH, useValue: service },
        { provide: AUTH_CONTEXT_RESOLVER, useValue: { resolve: () => ({
          userId: 'fixture-user', workspaceId: connection.workspaceId, role: 'admin', isDemo: false,
        }) } },
        { provide: MEMBERSHIP_STORE, useValue: { listActive: async () => active
          ? [{ workspaceId: connection.workspaceId, baseRole: 'admin', status: 'active', revokedAt: null }] : [] } },
        { provide: SourceIntegrationService, useValue: { connection: async () => ({
          provider: connection.provider, status: 'active', pageId: connection.accountId,
        }) } },
      ],
    }).compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    await app.init();
    const http = app.getHttpAdapter().getInstance();
    const post = (operation: string, payload: object) => http.inject({
      method: 'POST', url: '/integration/oauth-fixture/' + operation, payload,
    });
    const begin = async () => {
      const response = await post('start', { connectionId: connection.connectionId });
      expect(response.statusCode, response.body).toBe(201);
      const url = new URL(response.json().authorizationUrl);
      expect(url.searchParams.get('code_challenge_method')).toBe('S256');
      return { state: url.searchParams.get('state'), code: 'oauth-fixture-code' };
    };
    const redirect = await begin();
    const completed = await post('callback', redirect);
    expect(completed.statusCode, completed.body).toBe(201);
    expect(completed.body).not.toContain(accessToken);
    expect(completed.json()).toMatchObject({ state: 'CONFIGURED', version: 1, mode: 'TEST_ONLY' });
    expect((await post('callback', redirect)).statusCode).toBe(401);
    const credentialId = completed.json().credentialId;
    expect((await post('status', { credentialId })).json()).toMatchObject({ state: 'CONFIGURED', credentialId });
    const refreshed = await post('refresh', { credentialId, expectedVersion: 1 });
    expect(refreshed.statusCode, refreshed.body).toBe(201);
    expect(refreshed.body).not.toContain(refreshToken);
    expect(refreshed.json()).toMatchObject({ state: 'CONFIGURED', version: 2 });
    expect((await post('refresh', { credentialId, expectedVersion: 1 })).statusCode).toBe(409);

    const reconnect = await begin();
    revokedDuringExchange = true;
    expect((await post('callback', reconnect)).statusCode).toBe(403);
    active = true;
    expect((await post('status', { credentialId })).json()).toMatchObject({ version: 2 });
    expect((await post('revoke', { credentialId })).json()).toMatchObject({ state: 'REVOKED' });
    expect((await post('refresh', { credentialId, expectedVersion: 2 })).statusCode).toBe(403);
    expect(exchanges).toBe(3);
  } finally {
    await app?.close();
    provider.closeAllConnections();
    await new Promise<void>(resolve => provider.close(() => resolve()));
  }
});
