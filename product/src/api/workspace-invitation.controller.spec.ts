import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { AppModule } from '../app.module';
import { MEMBERSHIP_STORE } from '../ports/auth';
import { VERIFIED_IDENTITY_RESOLVER, WORKSPACE_INVITATION_STORE } from '../ports/workspace-invitation';
import { InMemoryMembershipStore } from '../infra/membership/in-memory-membership.store';
import { InMemoryWorkspaceInvitationStore } from '../infra/membership/in-memory-workspace-invitation.store';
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
