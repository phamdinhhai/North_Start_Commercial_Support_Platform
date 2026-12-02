import { createHash } from 'node:crypto';
import { inspect } from 'node:util';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { LoopbackSyntheticOAuthExchange } from './loopback-synthetic-oauth-exchange';
import { SyntheticProviderOAuthService } from '../../application/provider-credentials/synthetic-provider-oauth.service';
import { TestOnlyProviderCredentialStore } from '../../application/provider-credentials/test-only-credential-store';
import type { AuthContext } from '../../ports/auth';

const admin: AuthContext = { workspaceId: 'ws-fixture', userId: 'admin-fixture', role: 'admin', isDemo: false };
const connection = {
  workspaceId: admin.workspaceId, connectionId: 'fixture-meta-page', provider: 'meta-page' as const,
  accountId: 'fixture-meta-account', scopes: ['pages_read_engagement'],
};
const accessToken = 'oauth-fixture-' + 'A'.repeat(43);
const code = 'oauth-fixture-code';
const refreshToken = 'oauth-fixture-refresh-' + 'R'.repeat(43);
const nextAccessToken = 'oauth-fixture-' + 'B'.repeat(43);
const nextRefreshToken = 'oauth-fixture-refresh-' + 'S'.repeat(43);
const enabled = { DEPLOYMENT_MODE: 'test', EXTERNAL_OAUTH_FIXTURE_ENABLED: 'true' };

describe('synthetic provider OAuth on loopback', () => {
  let server: Server | undefined;
  let requests: URLSearchParams[];

  async function fixture(replies: (body: URLSearchParams) => Promise<object> | object, env = enabled, now = Date.now) {
    requests = [];
    server = createServer(async (request, response) => {
      if (request.url !== '/token' || request.method !== 'POST') { response.writeHead(404).end(); return; }
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(Buffer.from(chunk));
      const form = new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
      requests.push(form);
      const payload = await replies(form);
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify(payload));
    });
    await new Promise<void>(resolve => server!.listen(0, '127.0.0.1', resolve));
    const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
    const config = {
      authorizeUrl: base + '/authorize', tokenUrl: base + '/token', redirectUri: base + '/callback',
      clientId: 'oauth-fixture-client', connections: [connection],
    };
    const custody = new TestOnlyProviderCredentialStore('test', true);
    const exchange = new LoopbackSyntheticOAuthExchange(config);
    const service = new SyntheticProviderOAuthService(config, custody, exchange, env, now);
    const start = async () => {
      const flow = await service.start(admin, connection.connectionId);
      const url = new URL(flow.authorizationUrl);
      return { state: url.searchParams.get('state')!, url };
    };
    return { custody, service, base, start };
  }

  const valid = () => ({
    token_type: 'Bearer', account_id: connection.accountId, scope: connection.scopes[0],
    expires_in: 60, access_token: accessToken,
  });

  afterEach(async () => {
    if (!server) return;
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server!.close(error => error ? reject(error) : resolve()));
    server = undefined;
  });

  it('executes S256 PKCE on the wire and stores the token in the existing credential authority', async () => {
    const { custody, service, start, base } = await fixture(valid);
    const { state, url } = await start();
    expect(url.origin).toBe(base);
    expect(url.searchParams.get('response_type')).toBe('code');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    const metadata = await service.complete(admin, { state, code });
    expect(requests).toHaveLength(1);
    expect(requests[0].get('grant_type')).toBe('authorization_code');
    expect(requests[0].get('redirect_uri')).toBe(base + '/callback');
    expect(requests[0].get('state')).toBeNull();
    expect(createHash('sha256').update(requests[0].get('code_verifier')!).digest('base64url')).toBe(url.searchParams.get('code_challenge'));
    expect(metadata).toMatchObject({ accountId: connection.accountId, mode: 'TEST_ONLY', version: 1 });
    expect(JSON.stringify(metadata)).not.toContain(accessToken);
    expect(JSON.stringify(custody.audit(admin, metadata.credentialId))).not.toContain(accessToken);
    const principal = await custody.issuePrincipal(admin, metadata.credentialId);
    const resolved = await custody.resolve(principal);
    expect(resolved.secret).toBe(accessToken);
    expect(JSON.stringify(resolved)).not.toContain(accessToken);
    await expect(service.complete(admin, { state, code })).rejects.toMatchObject({ code: 'OAUTH_STATE_INVALID' });
    await expect(service.revoke(admin, metadata.credentialId)).resolves.toMatchObject({ state: 'REVOKED' });
    await expect(custody.resolve(principal)).rejects.toMatchObject({ code: 'CREDENTIAL_REVOKED' });
    expect(requests).toHaveLength(1);
  });

  it('refuses absent authorization, attempts from other actors and workspaces, and expired state before exchange', async () => {
    let now = Date.now();
    const { service, start } = await fixture(valid, enabled, () => now);
    await expect(service.start({ ...admin, role: 'manager' }, connection.connectionId)).rejects.toThrow('FORBIDDEN');
    await expect(service.start({ ...admin, isDemo: true }, connection.connectionId)).rejects.toThrow('FORBIDDEN');
    await expect(service.start({ ...admin, workspaceId: 'foreign' }, connection.connectionId)).rejects.toThrow('OAUTH_CONNECTION_UNAVAILABLE');
    const { state } = await start();
    await expect(start()).rejects.toThrow('OAUTH_FLOW_BUSY');
    await expect(service.complete({ ...admin, userId: 'different' }, { state, code })).rejects.toThrow('OAUTH_STATE_INVALID');
    await expect(service.complete({ ...admin, workspaceId: 'foreign' }, { state, code })).rejects.toThrow('OAUTH_STATE_INVALID');
    now += 300_001;
    await expect(service.complete(admin, { state, code })).rejects.toThrow('OAUTH_STATE_INVALID');
    expect(requests).toHaveLength(0);
  });

  it('consumes the state on a provider account mismatch', async () => {
    const { service, start } = await fixture(() => ({ ...valid(), account_id: 'wrong' }));
    const { state } = await start();
    await expect(service.complete(admin, { state, code })).rejects.toThrow('OAUTH_SCOPE_MISMATCH');
    await expect(service.complete(admin, { state, code })).rejects.toThrow('OAUTH_STATE_INVALID');
    expect(requests).toHaveLength(1);
  });

  it('deduplicates concurrent callbacks and invalidates an in-flight reauthorization during revoke', async () => {
    let entered!: () => void;
    let release!: () => void;
    const inFlight = new Promise<void>(r => { entered = r; });
    const hold = new Promise<void>(r => { release = r; });
    const { service, custody, start } = await fixture(async () => {
      if (requests.length === 2) { entered(); await hold; }
      return valid();
    });
    const metadata = await service.complete(admin, { state: (await start()).state, code });
    const { state } = await start();
    const pending = service.complete(admin, { state, code });
    try {
      await inFlight;
      await expect(service.complete(admin, { state, code })).rejects.toThrow('OAUTH_STATE_INVALID');
      await service.revoke(admin, metadata.credentialId);
    } finally { release(); }
    await expect(pending).rejects.toThrow('OAUTH_STATE_INVALID');
    expect(requests).toHaveLength(2);
    await expect(custody.inspect(admin, metadata.credentialId)).resolves.toMatchObject({ version: 1, state: 'REVOKED' });
  });

  it('refreshes an expired access credential once, atomically replacing secrets and expiry for concurrent callers', async () => {
    let entered!: () => void;
    let release!: () => void;
    const inFlight = new Promise<void>(resolve => { entered = resolve; });
    const hold = new Promise<void>(resolve => { release = resolve; });
    let now = Date.now() - 120_000;
    const { custody, service, start } = await fixture(async form => {
      if (form.get('grant_type') === 'authorization_code') return { ...valid(), refresh_token: refreshToken };
      if (form.get('refresh_token') === refreshToken) {
        entered();
        await hold;
        return { ...valid(), expires_in: 120, refresh_token: nextRefreshToken, access_token: nextAccessToken };
      }
      return { ...valid(), expires_in: 90, access_token: accessToken };
    }, enabled, () => now);
    const first = await service.complete(admin, { state: (await start()).state, code });
    const oldPrincipal = await custody.issuePrincipal(admin, first.credentialId);
    await expect(custody.resolve(oldPrincipal)).rejects.toThrow('CREDENTIAL_EXPIRED');
    now = Date.now();
    const leader = service.refresh(admin, first.credentialId, first.version);
    await inFlight;
    const follower = service.refresh(admin, first.credentialId, first.version);
    await new Promise<void>(resolve => setImmediate(resolve));
    release();
    const [second, joined] = await Promise.all([leader, follower]);
    expect(joined).toEqual(second);
    expect(second).toMatchObject({ version: 2, expiresAt: new Date(now + 120_000).toISOString() });
    expect(requests).toHaveLength(2);
    expect(Object.fromEntries(requests[1])).toEqual({
      grant_type: 'refresh_token', client_id: 'oauth-fixture-client', refresh_token: refreshToken,
    });
    await expect(custody.resolve(oldPrincipal)).rejects.toThrow('CREDENTIAL_VERSION_CONFLICT');
    const active = await custody.issuePrincipal(admin, first.credentialId);
    expect((await custody.resolve(active)).secret).toBe(nextAccessToken);
    const serialized = JSON.stringify({ second, audit: custody.audit(admin, second.credentialId), active: await custody.resolve(active) });
    for (const secret of [accessToken, refreshToken, nextAccessToken, nextRefreshToken]) {
      expect(serialized).not.toContain(secret);
      expect(inspect(custody)).not.toContain(secret);
    }
    await expect(service.refresh(admin, first.credentialId, 1)).rejects.toThrow('CREDENTIAL_VERSION_CONFLICT');
    const third = await service.refresh(admin, first.credentialId, 2);
    expect(third.version).toBe(3);
    expect(requests[2].get('refresh_token')).toBe(nextRefreshToken);
    await service.refresh(admin, first.credentialId, 3);
    expect(requests[3].get('refresh_token')).toBe(nextRefreshToken);
  });

  it('rejects an account mismatch or failed membership guard without rotating credentials', async () => {
    const { custody, service, start } = await fixture(form => ({
      ...valid(), refresh_token: refreshToken,
      account_id: form.get('grant_type') === 'refresh_token' ? 'unexpected-account' : connection.accountId,
    }));
    const metadata = await service.complete(admin, { state: (await start()).state, code });
    await expect(service.refresh(admin, metadata.credentialId, 1, () => { throw new Error('DENIED'); })).rejects.toThrow('DENIED');
    expect(requests).toHaveLength(1);
    await expect(service.refresh(admin, metadata.credentialId, 1)).rejects.toThrow('OAUTH_SCOPE_MISMATCH');
    expect(requests).toHaveLength(2);
    await expect(custody.inspect(admin, metadata.credentialId)).resolves.toEqual(metadata);
  });

  it('fences a provider refresh response arriving after revocation', async () => {
    let entered!: () => void;
    let release!: () => void;
    const inFlight = new Promise<void>(resolve => { entered = resolve; });
    const hold = new Promise<void>(resolve => { release = resolve; });
    const { custody, service, start } = await fixture(async form => {
      if (form.get('grant_type') === 'refresh_token') { entered(); await hold; }
      return { ...valid(), refresh_token: refreshToken };
    });
    const first = await service.complete(admin, { state: (await start()).state, code });
    const pending = service.refresh(admin, first.credentialId, 1);
    const failure = expect(pending).rejects.toThrow('CREDENTIAL_REVOKED');
    try {
      await inFlight;
      await service.revoke(admin, first.credentialId);
    } finally { release(); }
    await failure;
    await expect(custody.inspect(admin, first.credentialId)).resolves.toMatchObject({ state: 'REVOKED', version: 1 });
    await expect(service.refresh(admin, first.credentialId, 1)).rejects.toThrow('CREDENTIAL_REVOKED');
    expect(requests).toHaveLength(2);
  });

  it('requires the separate fixture gate and rejects external token or relay endpoints', async () => {
    await expect(fixture(valid, { ...enabled, EXTERNAL_OAUTH_FIXTURE_ENABLED: 'false' })).rejects.toThrow('OAUTH_DISABLED');
    expect(() => new LoopbackSyntheticOAuthExchange({
      tokenUrl: 'https://127.0.0.1:1234/token', redirectUri: 'http://127.0.0.1:1234/callback', clientId: 'oauth-fixture-client',
    })).toThrow('OAUTH_CONFIGURATION_INVALID');
    expect(requests).toHaveLength(0);
  });
});
