import { describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import type { AuthContext } from '../../ports/auth';
import type { BrowserHeaders } from '../../ports/browser-session';
import { BrowserSessionService } from './browser-session.service';
import type { BrowserSessionConfig } from './browser-session-config';
import { loadBrowserSessionConfig } from './browser-session-config';
import { OidcAuthenticator } from './oidc-authenticator';
import { InMemoryMembershipStore } from '../membership/in-memory-membership.store';
import { testConfig } from './oidc-test-kit';

const config: BrowserSessionConfig = { oidc: testConfig(), origin: 'http://127.0.0.1:3100',
  authorizationEndpoint: 'http://127.0.0.1:3200/authorize', tokenEndpoint: 'http://127.0.0.1:3200/token',
  clientId: 'north-browser', redirectUri: 'http://127.0.0.1:3100/v1/auth/callback', secure: false };
const pair = (cookie: string) => cookie.split(';')[0];
async function fixture() {
  const members = new InMemoryMembershipStore();
  const membership = await members.grant({ workspaceId: 'ws-a', issuer: config.oidc.issuer, subject: 'alice', baseRole: 'sales' });
  const auth = new OidcAuthenticator({ verify: async token => token === 'verified-test-access'
    ? { ok: true, principal: { issuer: config.oidc.issuer, subject: 'alice' } } : { ok: false, reason: 'signature' } }, members);
  let now = Date.now();
  const exchange = vi.fn(async (_code: string, _verifier: string, _nonce: string) =>
    ({ accessToken: 'verified-test-access', subject: 'alice', expiresAt: now + 300_000 }));
  const service = new BrowserSessionService(config, auth, exchange, () => now);
  const begin = service.begin();
  const url = new URL(begin.location);
  const result = await service.complete({ state: url.searchParams.get('state')!, code: 'authorized-code' }, { cookie: pair(begin.cookies[0]) });
  const cookie = pair(result.cookies[1]);
  const ctx: AuthContext = { workspaceId: 'ws-a', userId: membership.userId, role: 'sales', isDemo: false };
  return { service, auth, members, exchange, begin, result, cookie, ctx, advance: () => { now += 301_000; } };
}
describe('R4 browser sessions', () => {
  it('offers only active workspace choices and rechecks selected membership before issuing a session', async () => {
    const f = await fixture();
    await f.members.grant({ workspaceId: 'ws-b', issuer: config.oidc.issuer, subject: 'alice', baseRole: 'viewer' });
    await f.members.grant({ workspaceId: 'ws-foreign', issuer: config.oidc.issuer, subject: 'other', baseRole: 'admin' });
    const complete = (start: ReturnType<typeof f.service.begin>) => f.service.complete(
      { state: new URL(start.location).searchParams.get('state')!, code: 'workspace-login' },
      { cookie: `${pair(start.cookies[0])}; ${f.cookie}` },
    );
    const choice = await complete(f.service.begin(undefined, '/v1/app/#/leads'));
    expect(choice.workspaceChoices?.map(item => item.label).sort()).toEqual(['ws-a', 'ws-b']);
    expect(choice.cookies).toHaveLength(1);
    expect(choice.cookies[0]).toContain('north_login=;');
    expect(f.service.prepare({ cookie: f.cookie }, 'GET')).toEqual({ kind: 'session' });
    expect(JSON.stringify(choice)).not.toContain('verified-test-access');
    expect(JSON.stringify(choice)).not.toContain(f.ctx.userId);

    const link = new URL(choice.workspaceChoices!.find(item => item.label === 'ws-b')!.loginPath, config.origin);
    const workspace = link.searchParams.get('workspace')!;
    const returnTo = link.searchParams.get('returnTo')!;
    expect(returnTo).toBe('/v1/app/#/leads');
    const selected = await complete(f.service.begin(workspace, returnTo));
    expect(selected.location).toBe(config.origin + '/v1/app/#/leads');
    expect(f.service.prepare({ cookie: f.cookie }, 'GET')).toMatchObject({ code: 'SESSION_EXPIRED' });
    const headers: BrowserHeaders = { cookie: pair(selected.cookies[1]) };
    expect(f.service.prepare(headers, 'GET')).toEqual({ kind: 'session' });
    expect(await f.auth.authenticate(headers)).toMatchObject({ context: { workspaceId: 'ws-b', role: 'viewer' } });

    await f.members.revoke({ workspaceId: 'ws-b', issuer: config.oidc.issuer, subject: 'alice' });
    await expect(complete(f.service.begin(workspace, returnTo))).rejects.toMatchObject({ code: 'LOGIN_MEMBERSHIP_REQUIRED' });
  });

  it('rotates session and CSRF credentials on reauthentication and refuses the previous session', async () => {
    const f = await fixture();
    const oldCsrf = f.service.view({ cookie: f.cookie }, f.ctx).csrfToken;
    const begin = f.service.begin();
    const replacement = await f.service.complete({ state: new URL(begin.location).searchParams.get('state')!, code: 'fresh-code' },
      { cookie: `${pair(begin.cookies[0])}; ${f.cookie}` });
    const newCookie = pair(replacement.cookies[1]);
    expect(newCookie).not.toBe(f.cookie);
    expect(f.service.prepare({ cookie: f.cookie }, 'GET')).toMatchObject({ code: 'SESSION_EXPIRED' });
    expect(f.service.view({ cookie: newCookie }, f.ctx).csrfToken).not.toBe(oldCsrf);
    expect(f.service.prepare({ cookie: newCookie, origin: config.origin, 'x-csrf-token': oldCsrf }, 'POST'))
      .toMatchObject({ code: 'CSRF_REQUIRED' });
  });
  it('preserves the old session after failed reauthentication and consumes the failed transaction', async () => {
    const f = await fixture(); const begin = f.service.begin();
    const query = { state: new URL(begin.location).searchParams.get('state')!, code: 'fresh-code' };
    f.exchange.mockRejectedValueOnce(new Error('fixture exchange failure'));
    const headers = { cookie: `${pair(begin.cookies[0])}; ${f.cookie}` };
    await expect(f.service.complete(query, headers)).rejects.toMatchObject({ code: 'LOGIN_EXCHANGE_FAILED' });
    expect(f.service.prepare({ cookie: f.cookie }, 'GET')).toEqual({ kind: 'session' });
    await expect(f.service.complete(query, headers)).rejects.toMatchObject({ code: 'LOGIN_STATE_INVALID' });
  });
  it('bounds pending login transactions and releases capacity after expiry', async () => {
    const f = await fixture();
    for (let i = 0; i < 200; i++) f.service.begin();
    expect(() => f.service.begin()).toThrow('LOGIN_BUSY');
    f.advance();
    expect(() => f.service.begin()).not.toThrow();
  });
  it('rejects expired and duplicate-cookie login bindings before exchange', async () => {
    const f = await fixture(); const begin = f.service.begin();
    const query = { state: new URL(begin.location).searchParams.get('state')!, code: 'fresh-code' };
    await expect(f.service.complete(query, { cookie: `${pair(begin.cookies[0])}; ${pair(begin.cookies[0])}` }))
      .rejects.toMatchObject({ code: 'LOGIN_STATE_INVALID' });
    const another = f.service.begin(); f.advance();
    await expect(f.service.complete({ ...query, state: new URL(another.location).searchParams.get('state')! },
      { cookie: pair(another.cookies[0]) })).rejects.toMatchObject({ code: 'LOGIN_STATE_INVALID' });
    expect(f.exchange).toHaveBeenCalledOnce();
  });
  it('binds OIDC state/nonce and PKCE, stores tokens only on the server, uses HttpOnly cookies', async () => {
    const f = await fixture(); const url = new URL(f.begin.location);
    expect(url.searchParams.get('response_type')).toBe('code');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    const [, verifier, nonce] = f.exchange.mock.calls[0];
    expect(url.searchParams.get('code_challenge')).toBe(createHash('sha256').update(verifier).digest('base64url'));
    expect(url.searchParams.get('nonce')).toBe(nonce);
    expect(f.result.cookies[1]).toContain('HttpOnly; SameSite=Lax');
    const view = f.service.view({ cookie: f.cookie }, f.ctx);
    expect(view.authenticated).toBe(true); expect(view.context?.role).toBe('sales');
    expect(JSON.stringify(view)).not.toContain('verified-test-access');
    expect(JSON.stringify(f.result)).not.toContain('verified-test-access');
  });
  it('requires matching Origin and session CSRF for mutations; never trusts role claims or a mixed credential', async () => {
    const f = await fixture(); const csrf = f.service.view({ cookie: f.cookie }, f.ctx).csrfToken!;
    for (const headers of [{ cookie: f.cookie }, { cookie: f.cookie, origin: 'https://evil.invalid', 'x-csrf-token': csrf },
      { cookie: f.cookie, origin: config.origin, 'x-csrf-token': 'wrong' }]) {
      expect(f.service.prepare(headers, 'POST')).toMatchObject({ kind: 'rejected', status: 403 });
    }
    const headers: BrowserHeaders = { cookie: f.cookie, origin: config.origin, 'x-csrf-token': csrf };
    expect(f.service.prepare(headers, 'POST')).toEqual({ kind: 'session' });
    expect((await f.auth.authenticate(headers)).kind).toBe('authenticated');
    expect(f.service.prepare({ cookie: f.cookie, authorization: 'Bearer arbitrary' }, 'GET')).toMatchObject({ status: 400 });
    expect(f.service.prepare({ cookie: f.cookie, 'x-workspace-id': 'foreign' }, 'GET')).toMatchObject({ status: 400 });
  });
  it('retains per-request membership revocation and expires/logout sessions', async () => {
    const f = await fixture(); const headers: BrowserHeaders = { cookie: f.cookie };
    f.service.prepare(headers, 'GET');
    await f.members.revoke({ workspaceId: 'ws-a', issuer: config.oidc.issuer, subject: 'alice' });
    expect((await f.auth.authenticate(headers)).kind).toBe('forbidden');
    expect(f.service.logout({ cookie: f.cookie })).toContain('Max-Age=0');
    expect(f.service.prepare({ cookie: f.cookie }, 'GET')).toMatchObject({ code: 'SESSION_EXPIRED' });
    const another = await fixture(); another.advance();
    expect(another.service.prepare({ cookie: another.cookie }, 'GET')).toMatchObject({ status: 401 });
  });
  it('refuses replay, missing binding, errors and foreign workspace login without provisioning', async () => {
    const f = await fixture(); const url = new URL(f.begin.location);
    await expect(f.service.complete({ state: url.searchParams.get('state')!, code: 'again' },
      { cookie: pair(f.begin.cookies[0]) })).rejects.toMatchObject({ code: 'LOGIN_STATE_INVALID' });
    const start = f.service.begin(); const state = new URL(start.location).searchParams.get('state')!;
    await expect(f.service.complete({ state, code: 'code' }, {})).rejects.toMatchObject({ status: 401 });
    const foreign = f.service.begin('ws-foreign');
    await expect(f.service.complete({ state: new URL(foreign.location).searchParams.get('state')!, code: 'code' },
      { cookie: pair(foreign.cookies[0]) })).rejects.toMatchObject({ code: 'LOGIN_MEMBERSHIP_REQUIRED' });
  });
  it('fails closed when disabled and validates production HTTPS/config without changing existing roles', () => {
    const disabled = new BrowserSessionService(null, null);
    expect(disabled.view({}, null)).toMatchObject({ authenticated: false, loginAvailable: false });
    expect(() => disabled.begin()).toThrow('LOGIN_NOT_CONFIGURED');
    const env = { OIDC_BROWSER_ENABLED: 'true', AUTH_MODE: 'oidc', DEPLOYMENT_MODE: 'test',
      OIDC_BROWSER_ORIGIN: config.origin, OIDC_AUTHORIZATION_ENDPOINT: config.authorizationEndpoint,
      OIDC_TOKEN_ENDPOINT: config.tokenEndpoint, OIDC_CLIENT_ID: config.clientId, OIDC_ISSUER: config.oidc.issuer,
      OIDC_JWKS_URI: config.oidc.jwksUri, OIDC_AUDIENCE: 'north-star-api' };
    expect(loadBrowserSessionConfig(env)?.secure).toBe(false);
    expect(() => loadBrowserSessionConfig({ ...env, DEPLOYMENT_MODE: 'pilot' })).toThrow();
    expect(() => loadBrowserSessionConfig({ ...env, AUTH_MODE: 'legacy' })).toThrow();
    expect(() => loadBrowserSessionConfig({ ...env, OIDC_BROWSER_ORIGIN: `${config.origin}/evil` })).toThrow();
  });
  it('supports safe same-origin returnTo paths for React app deep links and rejects open redirects', async () => {
    const f = await fixture();
    for (const valid of ['/v1/app/', '/v1/app/#/integrations', '/v1/app/#/leads/lead-123%3Aabc/show?tab=history']) {
      const start = f.service.begin(undefined, valid);
      const url = new URL(start.location);
      const completed = await f.service.complete(
        { state: url.searchParams.get('state')!, code: 'authorized-code' },
        { cookie: pair(start.cookies[0]) },
      );
      expect(completed.location).toBe(`${config.origin}${valid}`);
    }

    for (const malicious of [
      'https://evil.example/phish',
      '//evil.example/phish',
      '/v1/app/../pilot/leads',
      '/v1/app/#/../secret',
      '/v1/app/#/%2e%2e/secret',
      '/v1/app/?token=1',
      '/v1/pilot/leads',
      '/v1/app/#a#b',
    ]) {
      expect(() => f.service.begin(undefined, malicious)).toThrow('RETURN_TO_INVALID');
    }
  });

  it('derives or validates OIDC endSessionEndpoint against issuer origin (§11)', () => {
    const baseEnv = {
      OIDC_BROWSER_ENABLED: 'true',
      AUTH_MODE: 'oidc',
      DEPLOYMENT_MODE: 'local',
      OIDC_BROWSER_ORIGIN: 'http://127.0.0.1:3000',
      OIDC_ISSUER: 'http://127.0.0.1:8081/realms/north-start',
      OIDC_JWKS_URI: 'http://127.0.0.1:8081/realms/north-start/protocol/openid-connect/certs',
      OIDC_AUTHORIZATION_ENDPOINT: 'http://127.0.0.1:8081/realms/north-start/protocol/openid-connect/auth',
      OIDC_TOKEN_ENDPOINT: 'http://127.0.0.1:8081/realms/north-start/protocol/openid-connect/token',
      OIDC_CLIENT_ID: 'north-start-web',
      OIDC_AUDIENCE: 'north-start-api',
    };
    const derived = loadBrowserSessionConfig(baseEnv);
    expect(derived?.endSessionEndpoint).toBe('http://127.0.0.1:8081/realms/north-start/protocol/openid-connect/logout');

    const explicit = loadBrowserSessionConfig({
      ...baseEnv,
      OIDC_END_SESSION_ENDPOINT: 'http://127.0.0.1:8081/realms/north-start/custom-logout',
    });
    expect(explicit?.endSessionEndpoint).toBe('http://127.0.0.1:8081/realms/north-start/custom-logout');

    const nonRealm = loadBrowserSessionConfig({
      ...baseEnv,
      OIDC_ISSUER: 'http://127.0.0.1:8081/oauth',
    });
    expect(nonRealm?.endSessionEndpoint).toBeUndefined();

    expect(() => loadBrowserSessionConfig({
      ...baseEnv,
      OIDC_END_SESSION_ENDPOINT: 'https://evil.example/logout',
    })).toThrow('OIDC_END_SESSION_ENDPOINT must match OIDC_ISSUER origin');

    expect(() => loadBrowserSessionConfig({
      ...baseEnv,
      OIDC_END_SESSION_ENDPOINT: 'http://127.0.0.1:8081/logout?next=https://evil.example',
    })).toThrow('OIDC browser endpoints must not contain query parameters');
  });

  it('enforces CSRF on logoutSso, revokes only local session, and redirects cleanly without leaking tokens (§11)', async () => {
    const ssoConfig: BrowserSessionConfig = {
      ...config,
      endSessionEndpoint: 'http://127.0.0.1:8081/realms/north-start/protocol/openid-connect/logout',
    };
    const members = new InMemoryMembershipStore();
    const membership = await members.grant({ workspaceId: 'ws-a', issuer: ssoConfig.oidc.issuer, subject: 'alice', baseRole: 'sales' });
    const auth = new OidcAuthenticator({
      verify: async (token) => (token === 'verified-test-access'
        ? { ok: true, principal: { issuer: ssoConfig.oidc.issuer, subject: 'alice' } }
        : { ok: false, reason: 'signature' }),
    }, members);
    const now = Date.now();
    const exchange = vi.fn(async () => ({ accessToken: 'verified-test-access', subject: 'alice', expiresAt: now + 300_000 }));
    const service = new BrowserSessionService(ssoConfig, auth, exchange, () => now);
    expect(service.ssoLogoutAvailable).toBe(true);

    const begin = service.begin();
    const completed = await service.complete(
      { state: new URL(begin.location).searchParams.get('state')!, code: 'auth-code' },
      { cookie: pair(begin.cookies[0]) },
    );
    const sessionCookie = pair(completed.cookies[1]);
    const ctx: AuthContext = { workspaceId: 'ws-a', userId: membership.userId, role: 'sales', isDemo: false };
    const csrf = service.view({ cookie: sessionCookie }, ctx).csrfToken!;

    // Cross-origin or missing/wrong CSRF fails closed and does NOT revoke the session
    await expect(service.logoutSso({ cookie: sessionCookie })).rejects.toMatchObject({ code: 'CSRF_REQUIRED', status: 403 });
    await expect(service.logoutSso({ cookie: sessionCookie, origin: 'https://evil.invalid', 'x-csrf-token': csrf }))
      .rejects.toMatchObject({ code: 'CSRF_REQUIRED', status: 403 });
    await expect(service.logoutSso({ cookie: sessionCookie, origin: ssoConfig.origin, 'x-csrf-token': 'wrong-csrf' }))
      .rejects.toMatchObject({ code: 'CSRF_REQUIRED', status: 403 });
    expect(service.prepare({ cookie: sessionCookie }, 'GET')).toEqual({ kind: 'session' });

    // Valid CSRF revokes local session and builds safe RP-initiated logout redirect
    const ssoResult = await service.logoutSso({ cookie: sessionCookie, origin: ssoConfig.origin, 'x-csrf-token': csrf });
    expect(ssoResult.ssoEndSessionSupported).toBe(true);
    expect(ssoResult.cookies.some(c => c.startsWith('north_session=;') && c.includes('Max-Age=0'))).toBe(true);
    expect(ssoResult.cookies.some(c => c.startsWith('north_login=;') && c.includes('Max-Age=0'))).toBe(true);
    const redirect = new URL(ssoResult.location);
    expect(`${redirect.origin}${redirect.pathname}`).toBe(ssoConfig.endSessionEndpoint);
    expect(redirect.searchParams.get('client_id')).toBe(ssoConfig.clientId);
    expect(redirect.searchParams.get('post_logout_redirect_uri')).toBe(`${ssoConfig.origin}/v1/app/`);
    expect(ssoResult.location).not.toContain('verified-test-access');
    expect(service.prepare({ cookie: sessionCookie }, 'GET')).toMatchObject({ code: 'SESSION_EXPIRED' });

    // Without endSessionEndpoint, logoutSso falls back cleanly to ${origin}/v1/app/
    const f = await fixture();
    expect(f.service.ssoLogoutAvailable).toBe(false);
    const localCsrf = f.service.view({ cookie: f.cookie }, f.ctx).csrfToken!;
    const fallback = await f.service.logoutSso({ cookie: f.cookie, origin: config.origin, 'x-csrf-token': localCsrf });
    expect(fallback.ssoEndSessionSupported).toBe(false);
    expect(fallback.location).toBe(`${config.origin}/v1/app/`);
    expect(f.service.prepare({ cookie: f.cookie }, 'GET')).toMatchObject({ code: 'SESSION_EXPIRED' });
  });

  it('establishes pre-membership OIDC session for unprovisioned user, isolates workspace access, and upgrades after membership grant (§12)', async () => {
    const members = new InMemoryMembershipStore();
    const auth = new OidcAuthenticator(
      {
        verify: async (token) => (token === 'new-emp-access'
          ? { ok: true, principal: { issuer: config.oidc.issuer, subject: 'new-emp-sub' } }
          : { ok: false, reason: 'signature' }),
        verifyIdentityClaims: async (token) => (token === 'new-emp-access'
          ? { ok: true, identity: { issuer: config.oidc.issuer, subject: 'new-emp-sub', email: 'new@northstart.vn', emailVerified: true } }
          : { ok: false, reason: 'signature' }),
      },
      members,
    );
    let now = Date.now();
    const exchange = vi.fn(async () => ({
      accessToken: 'new-emp-access',
      subject: 'new-emp-sub',
      expiresAt: now + 300_000,
    }));
    const service = new BrowserSessionService(config, auth, exchange, () => now);

    const start = service.begin(undefined, '/v1/app/#/invite/accept');
    const state = new URL(start.location).searchParams.get('state')!;
    const completed = await service.complete(
      { state, code: 'emp-code' },
      { cookie: pair(start.cookies[0]) },
    );
    expect(completed.location).toBe(`${config.origin}/v1/app/#/invite/accept`);
    const preCookie = pair(completed.cookies[1]);

    const preView = service.view({ cookie: preCookie }, null);
    expect(preView).toMatchObject({
      authenticated: true,
      hasMembership: false,
      pendingInvitationEligible: true,
      preMembershipIdentity: { issuer: config.oidc.issuer, subject: 'new-emp-sub', email: 'new@northstart.vn', emailVerified: true },
    });
    expect(JSON.stringify(preView)).not.toContain('new-emp-access');

    // Prepare returns pre_membership without injecting authorization or workspace headers, and still enforces CSRF on POST
    const getHeaders: BrowserHeaders = { cookie: preCookie };
    expect(service.prepare(getHeaders, 'GET')).toEqual({ kind: 'pre_membership' });
    expect(getHeaders.authorization).toBeUndefined();
    expect(getHeaders['x-workspace-id']).toBeUndefined();
    expect(service.prepare({ cookie: preCookie }, 'POST')).toMatchObject({ kind: 'rejected', status: 403, code: 'CSRF_REQUIRED' });
    expect(service.prepare({ cookie: preCookie, origin: config.origin, 'x-csrf-token': preView.csrfToken }, 'POST')).toEqual({ kind: 'pre_membership' });

    // Server-side identity resolution strictly from cookie
    expect(await service.resolvePreMembershipIdentity({ cookie: preCookie })).toEqual({
      issuer: config.oidc.issuer,
      subject: 'new-emp-sub',
      email: 'new@northstart.vn',
      emailVerified: true,
    });

    // Upgrade fails until membership actually exists
    expect(await service.upgradePreMembershipSession({ cookie: preCookie }, 'ws-a')).toBeNull();

    // Once membership is provisioned, upgrade rotates cookie & invalidates old pre-membership cookie
    const membership = await members.grant({ workspaceId: 'ws-a', issuer: config.oidc.issuer, subject: 'new-emp-sub', baseRole: 'sales' });
    const upgraded = await service.upgradePreMembershipSession({ cookie: preCookie }, 'ws-a');
    expect(upgraded?.cookies[0]).toContain('north_session=');
    const fullCookie = pair(upgraded!.cookies[0]);
    expect(fullCookie).not.toBe(preCookie);
    expect(service.prepare({ cookie: preCookie }, 'GET')).toMatchObject({ kind: 'rejected', status: 401, code: 'SESSION_EXPIRED' });

    const fullCtx: AuthContext = { workspaceId: 'ws-a', userId: membership.userId, role: 'sales', isDemo: false };
    expect(service.view({ cookie: fullCookie }, fullCtx)).toMatchObject({
      authenticated: true,
      hasMembership: true,
      pendingInvitationEligible: false,
      context: fullCtx,
    });

    // Expiry invalidates pre-membership session cleanly
    now += 301_000;
    expect(service.prepare({ cookie: fullCookie }, 'GET')).toMatchObject({ kind: 'rejected', status: 401 });
  });

  it('§44: enriches authenticated viewAsync context with sanitized displayName and workspaceName', async () => {
    const f = await fixture();
    const service = new BrowserSessionService(
      config,
      f.auth,
      f.exchange,
      () => Date.now(),
      null,
      {
        resolve: async (ctx) => {
          expect(ctx).toEqual(f.ctx);
          return { displayName: 'Alice Tran', workspaceName: 'Pilot Education' };
        },
      },
    );
    const begin = service.begin();
    const state = new URL(begin.location).searchParams.get('state')!;
    const done = await service.complete({ state, code: 'ok' }, { cookie: pair(begin.cookies[0]) });
    const sessionCookie = pair(done.cookies[1]);

    const view = await service.viewAsync({ cookie: sessionCookie }, f.ctx);
    expect(view.context).toEqual({
      ...f.ctx,
      displayName: 'Alice Tran',
      workspaceName: 'Pilot Education',
    });
    expect(JSON.stringify(view)).not.toContain('verified-test-access');
  });
});
