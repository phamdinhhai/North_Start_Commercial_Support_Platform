import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { AppModule } from '../app.module';
import { MEMBERSHIP_STORE } from '../ports/auth';
import { BROWSER_SESSION } from '../ports/browser-session';
import { VERIFIED_IDENTITY_RESOLVER, WORKSPACE_INVITATION_STORE } from '../ports/workspace-invitation';
import { InMemoryMembershipStore } from '../infra/membership/in-memory-membership.store';
import { InMemoryWorkspaceInvitationStore } from '../infra/membership/in-memory-workspace-invitation.store';
import { BrowserSessionService } from '../infra/auth/browser-session.service';
import type { BrowserSessionConfig } from '../infra/auth/browser-session-config';
import { JwksKeyStore } from '../infra/auth/jwks-key-store';
import { OIDC_AUTHENTICATOR } from '../infra/auth/oidc-auth.module';
import { OidcAuthenticator } from '../infra/auth/oidc-authenticator';
import { OidcTokenVerifier } from '../infra/auth/oidc-token-verifier';
import { createTestKey, mintToken, testConfig, TEST_AUDIENCE, TEST_ISSUER, type TestSigningKey } from '../infra/auth/oidc-test-kit';

const ENV_KEYS = ['AUTH_MODE', 'OIDC_ISSUER', 'OIDC_AUDIENCE', 'OIDC_JWKS_URI', 'DEPLOYMENT_MODE', 'PILOT_STORE_MODE',
  'AUTH_DEV_UNSIGNED_TOKENS', 'DEMO_WORKSPACES', 'BOOTSTRAP_TOKEN', 'DATABASE_URL', 'NODE_ENV'] as const;
const saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
const restore = () => { for (const k of ENV_KEYS) if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; };
const URL = '/workspace/invitations';

async function boot(overrides?: (b: ReturnType<typeof Test.createTestingModule>) => void): Promise<NestFastifyApplication> {
  const builder = Test.createTestingModule({ imports: [AppModule] });
  overrides?.(builder);
  const app = (await builder.compile()).createNestApplication<NestFastifyApplication>(new FastifyAdapter(), { logger: false });
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  return app;
}

describe('WorkspaceInvitationController HTTP lifecycle (AUTH_MODE=oidc / GR02-F05)', () => {
  let app: NestFastifyApplication;
  let key: TestSigningKey;
  let membershipStore: InMemoryMembershipStore;
  let invitationStore: InMemoryWorkspaceInvitationStore;

  const call = async (
    method: 'GET' | 'POST',
    url: string,
    tokenOpts?: { sub: string; email?: string; email_verified?: boolean },
    payload?: unknown,
  ) => {
    const token = tokenOpts
      ? await mintToken(key, {
          sub: tokenOpts.sub,
          extraClaims: {
            ...(tokenOpts.email !== undefined ? { email: tokenOpts.email } : {}),
            ...(tokenOpts.email_verified !== undefined ? { email_verified: tokenOpts.email_verified } : {}),
          },
        })
      : undefined;
    const res = await app.getHttpAdapter().getInstance().inject({
      method,
      url,
      payload: payload as object,
      headers: {
        ...(payload !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
    });
    return { status: res.statusCode, body: res.body ? res.json() : undefined };
  };

  beforeAll(async () => {
    for (const k of ENV_KEYS) delete process.env[k];
    Object.assign(process.env, {
      AUTH_MODE: 'oidc', DEPLOYMENT_MODE: 'test', PILOT_STORE_MODE: 'memory',
      OIDC_ISSUER: TEST_ISSUER, OIDC_AUDIENCE: TEST_AUDIENCE, OIDC_JWKS_URI: 'https://idp.test.invalid/jwks',
    });
    key = await createTestKey('kid-invite');
    membershipStore = new InMemoryMembershipStore();
    invitationStore = new InMemoryWorkspaceInvitationStore();
    await membershipStore.grant({ workspaceId: 'ws-a', issuer: TEST_ISSUER, subject: 'admin-sub', baseRole: 'admin' });
    await membershipStore.grant({ workspaceId: 'ws-a', issuer: TEST_ISSUER, subject: 'mgr-sub', baseRole: 'manager' });
    await membershipStore.grant({ workspaceId: 'ws-a', issuer: TEST_ISSUER, subject: 'sales-sub', baseRole: 'sales' });
    const keys = new JwksKeyStore(async () => ({ keys: [key.publicJwk] }), { cacheMaxAgeMs: 600_000, refetchCooldownMs: 30_000 });
    const authenticator = new OidcAuthenticator(new OidcTokenVerifier(testConfig(), keys), membershipStore);
    app = await boot((b) => {
      b.overrideProvider(MEMBERSHIP_STORE).useValue(membershipStore);
      b.overrideProvider(WORKSPACE_INVITATION_STORE).useValue(invitationStore);
      b.overrideProvider(OIDC_AUTHENTICATOR).useValue(authenticator);
      b.overrideProvider(VERIFIED_IDENTITY_RESOLVER).useValue(authenticator);
    });
  });

  afterAll(async () => {
    await app?.close();
    restore();
  });

  it('end-to-end: admin creates invite -> unprovisioned OIDC user accepts -> user immediately accesses workspace API', async () => {
    // Before acceptance, new OIDC user has no membership -> 401
    expect((await call('GET', '/pilot/queue', { sub: 'oidc-opaque-777' })).status).toBe(401);

    const created = await call('POST', URL, { sub: 'admin-sub' }, {
      inviteeEmail: 'employee@northstart.vn',
      displayName: 'Trần Văn Bình',
      targetRole: 'sales',
    });
    expect(created.status).toBe(201);
    expect(created.body.inviteToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(created.body.invitation).toMatchObject({
      workspaceId: 'ws-a',
      inviteeEmail: 'employee@northstart.vn',
      targetRole: 'sales',
      status: 'pending',
    });

    // Wrong email on verified OIDC token -> 403 INVITATION_IDENTITY_MISMATCH
    const mismatch = await call(
      'POST',
      `${URL}/accept`,
      { sub: 'oidc-opaque-777', email: 'intruder@northstart.vn', email_verified: true },
      { inviteToken: created.body.inviteToken },
    );
    expect(mismatch).toMatchObject({ status: 403, body: { code: 'INVITATION_IDENTITY_MISMATCH' } });

    // Unverified email on verified OIDC token -> 403 EMAIL_NOT_VERIFIED
    const unverified = await call(
      'POST',
      `${URL}/accept`,
      { sub: 'oidc-opaque-777', email: 'employee@northstart.vn', email_verified: false },
      { inviteToken: created.body.inviteToken },
    );
    expect(unverified).toMatchObject({ status: 403, body: { code: 'EMAIL_NOT_VERIFIED' } });

    // Verified OIDC identity accepts invitation -> provisions real membership
    const accepted = await call(
      'POST',
      `${URL}/accept`,
      { sub: 'oidc-opaque-777', email: 'employee@northstart.vn', email_verified: true },
      { inviteToken: created.body.inviteToken },
    );
    expect(accepted.status).toBe(200);
    expect(accepted.body.invitation).toMatchObject({
      status: 'accepted',
      acceptedByIssuer: TEST_ISSUER,
      acceptedBySubject: 'oidc-opaque-777',
    });
    expect(accepted.body.membership).toMatchObject({
      workspaceId: 'ws-a',
      baseRole: 'sales',
      status: 'active',
    });

    // Newly provisioned employee immediately accesses workspace endpoints via verified OIDC sub
    expect((await call('GET', '/pilot/queue', { sub: 'oidc-opaque-777' })).status).toBe(200);

    // Replay is rejected with 409 INVITATION_ALREADY_ACCEPTED
    const replay = await call(
      'POST',
      `${URL}/accept`,
      { sub: 'oidc-opaque-888', email: 'employee@northstart.vn', email_verified: true },
      { inviteToken: created.body.inviteToken },
    );
    expect(replay).toMatchObject({ status: 409, body: { code: 'INVITATION_ALREADY_ACCEPTED' } });
  });

  it('enforces manager cannot invite admin, sales cannot list/invite, and revoke blocks acceptance', async () => {
    expect((await call('POST', URL, { sub: 'mgr-sub' }, { inviteeEmail: 'a@b.vn', targetRole: 'admin' })).status).toBe(403);
    expect((await call('GET', URL, { sub: 'sales-sub' })).status).toBe(403);

    const inv = await call('POST', URL, { sub: 'mgr-sub' }, { inviteeEmail: 'revoked@northstart.vn', targetRole: 'viewer' });
    expect(inv.status).toBe(201);

    const listed = await call('GET', URL, { sub: 'mgr-sub' });
    expect(listed.status).toBe(200);
    expect(listed.body.some((i: { id: string }) => i.id === inv.body.invitation.id)).toBe(true);

    const revoked = await call('POST', `${URL}/${inv.body.invitation.id}/revoke`, { sub: 'mgr-sub' }, {});
    expect(revoked).toMatchObject({ status: 200, body: { status: 'revoked' } });

    const acceptRevoked = await call(
      'POST',
      `${URL}/accept`,
      { sub: 'oidc-revoked-1', email: 'revoked@northstart.vn', email_verified: true },
      { inviteToken: inv.body.inviteToken },
    );
    expect(acceptRevoked).toMatchObject({ status: 409, body: { code: 'INVITATION_REVOKED' } });
  });
});

describe('WorkspaceInvitationController Browser Pre-Membership OIDC Flow (§12)', () => {
  let app: NestFastifyApplication;
  let key: TestSigningKey;
  let membershipStore: InMemoryMembershipStore;
  let invitationStore: InMemoryWorkspaceInvitationStore;
  let nextExchangeIdentity: { sub: string; email?: string; email_verified?: boolean } = {
    sub: 'new-emp-sub-1',
    email: 'newemp@northstart.vn',
    email_verified: true,
  };
  const browserConfig: BrowserSessionConfig = {
    oidc: testConfig(),
    origin: 'http://127.0.0.1:3100',
    authorizationEndpoint: 'http://127.0.0.1:3200/authorize',
    tokenEndpoint: 'http://127.0.0.1:3200/token',
    clientId: 'north-browser-invite',
    redirectUri: 'http://127.0.0.1:3100/v1/auth/callback',
    secure: false,
  };

  beforeAll(async () => {
    for (const k of ENV_KEYS) delete process.env[k];
    Object.assign(process.env, {
      AUTH_MODE: 'oidc',
      DEPLOYMENT_MODE: 'test',
      PILOT_STORE_MODE: 'memory',
      OIDC_ISSUER: TEST_ISSUER,
      OIDC_AUDIENCE: TEST_AUDIENCE,
      OIDC_JWKS_URI: 'https://idp.test.invalid/jwks',
    });
    key = await createTestKey('kid-browser-invite');
    membershipStore = new InMemoryMembershipStore();
    invitationStore = new InMemoryWorkspaceInvitationStore();
    await membershipStore.grant({ workspaceId: 'ws-a', issuer: TEST_ISSUER, subject: 'admin-sub', baseRole: 'admin' });
    const keys = new JwksKeyStore(async () => ({ keys: [key.publicJwk] }), { cacheMaxAgeMs: 600_000, refetchCooldownMs: 30_000 });
    const authenticator = new OidcAuthenticator(new OidcTokenVerifier(testConfig(), keys), membershipStore);
    const sessions = new BrowserSessionService(
      browserConfig,
      authenticator,
      async () => {
        const accessToken = await mintToken(key, {
          sub: nextExchangeIdentity.sub,
          extraClaims: {
            ...(nextExchangeIdentity.email !== undefined ? { email: nextExchangeIdentity.email } : {}),
            ...(nextExchangeIdentity.email_verified !== undefined ? { email_verified: nextExchangeIdentity.email_verified } : {}),
          },
        });
        return {
          accessToken,
          subject: nextExchangeIdentity.sub,
          expiresAt: Date.now() + 300_000,
          ...(nextExchangeIdentity.email !== undefined ? { email: nextExchangeIdentity.email } : {}),
          ...(nextExchangeIdentity.email_verified !== undefined ? { emailVerified: nextExchangeIdentity.email_verified } : {}),
        };
      },
    );
    app = await boot((b) => {
      b.overrideProvider(MEMBERSHIP_STORE).useValue(membershipStore);
      b.overrideProvider(WORKSPACE_INVITATION_STORE).useValue(invitationStore);
      b.overrideProvider(OIDC_AUTHENTICATOR).useValue(authenticator);
      b.overrideProvider(VERIFIED_IDENTITY_RESOLVER).useValue(authenticator);
      b.overrideProvider(BROWSER_SESSION).useValue(sessions);
    });
  });

  afterAll(async () => {
    await app?.close();
    restore();
  });

  async function browserLogin(inviteToken: string) {
    const start = await app.inject({
      method: 'POST', url: '/auth/invitation-login',
      headers: { origin: browserConfig.origin }, payload: { inviteToken },
    });
    expect(start.statusCode).toBe(200);
    expect(start.headers['cache-control']).toBe('no-store');
    const authorizationUrl = start.json().authorizationUrl as string;
    expect(authorizationUrl).not.toContain(inviteToken);
    const target = new globalThis.URL(authorizationUrl);
    expect(target.searchParams.get('scope')).toBe('openid email');
    const state = target.searchParams.get('state')!;
    const loginCookie = start.cookies.find((c) => c.name === 'north_login')!;
    const cb = await app.inject({
      method: 'GET',
      url: `/auth/callback?state=${state}&code=invite-code`,
      headers: { cookie: `north_login=${loginCookie.value}` },
    });
    expect(cb.statusCode).toBe(302);
    expect(cb.headers.location).not.toContain(inviteToken);
    const sessionCookie = cb.cookies.find((c) => c.name === 'north_session')!;
    return { location: String(cb.headers.location), cookie: `north_session=${sessionCookie.value}` };
  }

  it('completes pre-membership OIDC browser session -> fail-closed workspace 403 -> CSRF-guarded invite accept -> upgraded workspace session', async () => {
    const adminToken = await mintToken(key, { sub: 'admin-sub' });
    const created = await app.inject({
      method: 'POST',
      url: URL,
      headers: { authorization: `Bearer ${adminToken}`, 'content-type': 'application/json' },
      payload: { inviteeEmail: 'newemp@northstart.vn', displayName: 'Lê Thị Hoa', targetRole: 'sales' },
    });
    expect(created.statusCode).toBe(201);
    const inviteToken = created.json().inviteToken as string;

    // 1. Unprovisioned employee logs in via IdP returning to /v1/app/#/invite/accept
    nextExchangeIdentity = { sub: 'new-emp-sub-1', email: 'newemp@northstart.vn', email_verified: true };
    const badOrigin = await app.inject({ method: 'POST', url: '/auth/invitation-login',
      headers: { origin: TEST_ISSUER }, payload: { inviteToken } });
    expect(badOrigin.statusCode).toBe(403);
    const login = await browserLogin(inviteToken);
    expect(login.location).toBe(`${browserConfig.origin}/v1/app/#/invite/accept`);

    // 2. /auth/session clearly reports pre-membership state without exposing tokens
    const preView = await app.inject({ method: 'GET', url: '/auth/session', headers: { cookie: login.cookie } });
    expect(preView.statusCode).toBe(200);
    expect(preView.json()).toMatchObject({
      authenticated: true,
      hasMembership: false,
      pendingInvitationEligible: true,
      invitationReady: true,
      preMembershipIdentity: {
        issuer: TEST_ISSUER,
        subject: 'new-emp-sub-1',
        email: 'newemp@northstart.vn',
        emailVerified: true,
      },
    });
    expect(preView.json()).not.toHaveProperty('accessToken');
    expect(preView.body).not.toContain(inviteToken);
    expect(preView.json()).not.toHaveProperty('inviteTokenHash');
    const preCsrf = preView.json().csrfToken as string;
    expect(preCsrf).toBeTruthy();

    // 3. ALL workspace routes fail closed 403 WORKSPACE_MEMBERSHIP_REQUIRED
    for (const req of [
      { method: 'GET' as const, url: '/pilot/queue' },
      { method: 'GET' as const, url: URL },
      { method: 'POST' as const, url: URL, headers: { origin: browserConfig.origin, 'x-csrf-token': preCsrf }, payload: { inviteeEmail: 'x@y.vn', targetRole: 'sales' } },
    ]) {
      const denied = await app.inject({
        method: req.method,
        url: req.url,
        headers: { cookie: login.cookie, ...(req.headers ?? {}) },
        ...(req.payload ? { payload: req.payload } : {}),
      });
      expect(denied.statusCode).toBe(403);
      expect(denied.json().code).toBe('WORKSPACE_MEMBERSHIP_REQUIRED');
    }

    // 4. CSRF required on POST /workspace/invitations/accept; body cannot spoof identity fields
    const noCsrf = await app.inject({
      method: 'POST',
      url: `${URL}/accept`,
      headers: { cookie: login.cookie, 'content-type': 'application/json' },
      payload: {},
    });
    expect(noCsrf.statusCode).toBe(403);
    expect(noCsrf.json().code).toBe('CSRF_REQUIRED');

    const spoofedBody = await app.inject({
      method: 'POST',
      url: `${URL}/accept`,
      headers: { cookie: login.cookie, origin: browserConfig.origin, 'x-csrf-token': preCsrf, 'content-type': 'application/json' },
      payload: { inviteToken, email: 'admin@northstart.vn', subject: 'admin-sub' },
    });
    expect(spoofedBody.statusCode).toBe(400);
    expect(spoofedBody.json().code).toBe('INPUT_INVALID');

    // 5. Wrong-identity pre-membership browser session fails closed 403 INVITATION_IDENTITY_MISMATCH
    nextExchangeIdentity = { sub: 'wrong-emp-sub', email: 'other@northstart.vn', email_verified: true };
    const wrongLogin = await browserLogin(inviteToken);
    const wrongCsrf = (await app.inject({ method: 'GET', url: '/auth/session', headers: { cookie: wrongLogin.cookie } })).json().csrfToken as string;
    const wrongAccept = await app.inject({
      method: 'POST',
      url: `${URL}/accept`,
      headers: { cookie: wrongLogin.cookie, origin: browserConfig.origin, 'x-csrf-token': wrongCsrf, 'content-type': 'application/json' },
      payload: {},
    });
    expect(wrongAccept.statusCode).toBe(403);
    expect(wrongAccept.json().code).toBe('INVITATION_IDENTITY_MISMATCH');

    const switchWithoutCsrf = await app.inject({ method: 'POST', url: '/auth/invitation-login',
      headers: { cookie: wrongLogin.cookie, origin: browserConfig.origin }, payload: { switchAccount: true } });
    expect(switchWithoutCsrf.statusCode).toBe(403);
    const switchWithCsrf = await app.inject({ method: 'POST', url: '/auth/invitation-login',
      headers: { cookie: wrongLogin.cookie, origin: browserConfig.origin, 'x-csrf-token': wrongCsrf },
      payload: { switchAccount: true } });
    expect(switchWithCsrf.statusCode).toBe(200);
    expect(new globalThis.URL(switchWithCsrf.json().authorizationUrl).searchParams.get('prompt')).toBe('login');

    // 6. Matching pre-membership browser session accepts -> provisions membership + upgrades & rotates session cookie
    const accepted = await app.inject({
      method: 'POST',
      url: `${URL}/accept`,
      headers: { cookie: login.cookie, origin: browserConfig.origin, 'x-csrf-token': preCsrf, 'content-type': 'application/json' },
      payload: {},
    });
    expect(accepted.statusCode).toBe(200);
    expect(accepted.json().membership).toMatchObject({ workspaceId: 'ws-a', baseRole: 'sales', status: 'active' });
    const upgradedCookieObj = accepted.cookies.find((c) => c.name === 'north_session');
    expect(upgradedCookieObj).toBeDefined();
    const upgradedCookie = `north_session=${upgradedCookieObj!.value}`;
    expect(upgradedCookie).not.toBe(login.cookie);

    // 7. Old pre-membership cookie is immediately invalid (401 SESSION_EXPIRED)
    expect((await app.inject({ method: 'GET', url: '/pilot/queue', headers: { cookie: login.cookie } })).statusCode).toBe(401);

    // 8. Upgraded cookie has full workspace session with rotated CSRF and immediate workspace API access
    const fullView = await app.inject({ method: 'GET', url: '/auth/session', headers: { cookie: upgradedCookie } });
    expect(fullView.statusCode).toBe(200);
    expect(fullView.json()).toMatchObject({
      authenticated: true,
      hasMembership: true,
      pendingInvitationEligible: false,
      context: { workspaceId: 'ws-a', role: 'sales' },
    });
    expect(fullView.json().csrfToken).not.toBe(preCsrf);
    expect((await app.inject({ method: 'GET', url: '/pilot/queue', headers: { cookie: upgradedCookie } })).statusCode).toBe(200);

    // 9. Replay with the same token fails closed 409 INVITATION_ALREADY_ACCEPTED
    const replay = await app.inject({
      method: 'POST',
      url: `${URL}/accept`,
      headers: { cookie: wrongLogin.cookie, origin: browserConfig.origin, 'x-csrf-token': wrongCsrf, 'content-type': 'application/json' },
      payload: {},
    });
    expect(replay.statusCode).toBe(409);
    expect(replay.json().code).toBe('INVITATION_ALREADY_ACCEPTED');
  });
});
