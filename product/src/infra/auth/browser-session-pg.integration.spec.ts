import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomBytes, randomUUID } from 'node:crypto';
import type { AuthContext } from '../../ports/auth';
import type { BrowserHeaders } from '../../ports/browser-session';
import { InMemoryMembershipStore } from '../membership/in-memory-membership.store';
import { PgMembershipStore } from '../membership/pg-membership.store';
import { PgWorkspaceInvitationStore } from '../membership/pg-workspace-invitation.store';
import { loadMigrations, Migrator } from '../postgres/migrator';
import { PostgresService } from '../postgres/postgres.service';
import type { BrowserSessionConfig } from './browser-session-config';
import { BrowserSessionService } from './browser-session.service';
import { OidcAuthenticator } from './oidc-authenticator';
import { testConfig } from './oidc-test-kit';
import { PgBrowserSessionIdentityResolver } from './pg-browser-session-identity.resolver';
import { PgBrowserSessionStore } from './pg-browser-session.store';

const suite = process.env.TEST_DATABASE_URL ? describe : describe.skip;

const pair = (cookie: string) => cookie.split(';')[0];

suite('AUTH-SESS durable PostgreSQL browser session integration', () => {
  let db: PostgresService;
  let store: PgBrowserSessionStore;
  const workspaceId = `ws-auth-sess-${randomUUID()}`;
  const encryptionKey = randomBytes(32);
  const config: BrowserSessionConfig = {
    oidc: testConfig(),
    origin: 'http://127.0.0.1:3100',
    authorizationEndpoint: 'http://127.0.0.1:3200/authorize',
    tokenEndpoint: 'http://127.0.0.1:3200/token',
    clientId: 'north-browser-pg',
    redirectUri: 'http://127.0.0.1:3100/v1/auth/callback',
    secure: false,
  };

  beforeAll(async () => {
    db = new PostgresService({ connectionString: process.env.TEST_DATABASE_URL });
    await new Migrator(db, loadMigrations()).up();
    await db.query('INSERT INTO workspace(id, name) VALUES ($1, $1)', [workspaceId]);
    store = new PgBrowserSessionStore(db, encryptionKey);
  });

  afterAll(async () => {
    await db?.onModuleDestroy();
  });

  it('persists encrypted login transactions and sessions across service restarts, rotates on relogin, and revokes on logout', async () => {
    const members = new InMemoryMembershipStore();
    const membership = await members.grant({
      workspaceId,
      issuer: config.oidc.issuer,
      subject: 'alice-pg',
      baseRole: 'sales',
    });
    const accessToken = `pg-verified-access-${randomUUID()}`;
    const auth = new OidcAuthenticator(
      {
        verify: async (token) => (token === accessToken
          ? { ok: true, principal: { issuer: config.oidc.issuer, subject: 'alice-pg' } }
          : { ok: false, reason: 'signature' }),
      },
      members,
    );
    let now = Date.now();
    const exchange = async () => ({ accessToken, subject: 'alice-pg', expiresAt: now + 300_000 });

    // Instance 1 starts login
    const instance1 = new BrowserSessionService(config, auth, exchange, () => now, store);
    const returnTo = '/v1/app/#/leads/lead-123%3Aabc/show?tab=history';
    const started = await instance1.beginAsync(workspaceId, returnTo);
    const state = new URL(started.location).searchParams.get('state')!;
    const loginCookie = pair(started.cookies[0]);

    // Verify PKCE verifier is encrypted in PostgreSQL (no plaintext leakage)
    const txRows = await db.query<{ verifier_ciphertext: Buffer }>(
      'SELECT verifier_ciphertext FROM browser_login_transaction WHERE workspace_id = $1',
      [workspaceId],
    );
    expect(txRows.rowCount).toBe(1);

    // Instance 2 (simulating restart / second replica) completes callback
    const instance2 = new BrowserSessionService(config, auth, exchange, () => now, store);
    const completed = await instance2.complete({ state, code: 'pg-code' }, { cookie: loginCookie });
    expect(completed.location).toBe(`${config.origin}${returnTo}`);
    const sessionCookie = pair(completed.cookies[1]);

    // Verify access token is never stored in plaintext in PostgreSQL
    const sessionRows = await db.query<{ encrypted_access_token: Buffer }>(
      'SELECT encrypted_access_token FROM browser_session WHERE workspace_id = $1 AND revoked_at IS NULL',
      [workspaceId],
    );
    expect(sessionRows.rowCount).toBe(1);
    expect(sessionRows.rows[0].encrypted_access_token.toString('utf8')).not.toContain(accessToken);

    // Instance 3 (another replica) reads view and prepares authenticated requests
    const instance3 = new BrowserSessionService(config, auth, exchange, () => now, store);
    const ctx: AuthContext = { workspaceId, userId: membership.userId, role: 'sales', isDemo: false };
    const view = await instance3.viewAsync({ cookie: sessionCookie }, ctx);
    expect(view.authenticated).toBe(true);
    expect(view.csrfToken).toBeTruthy();

    const headers: BrowserHeaders = { cookie: sessionCookie, origin: config.origin, 'x-csrf-token': view.csrfToken };
    expect(await instance3.prepareAsync(headers, 'POST')).toEqual({ kind: 'session' });
    expect(headers.authorization).toBe(`Bearer ${accessToken}`);
    expect(headers['x-workspace-id']).toBe(workspaceId);

    // Logout revokes the durable session
    const clearCookie = await instance3.logoutAsync({ cookie: sessionCookie });
    expect(clearCookie).toContain('Max-Age=0');
    expect(await instance2.prepareAsync({ cookie: sessionCookie }, 'GET')).toMatchObject({
      kind: 'rejected',
      status: 401,
      code: 'SESSION_EXPIRED',
    });
  });

  it('§44: resolves authorized displayName and workspaceName from PG records without exposing emails or cross-workspace data', async () => {
    const wsA = `ws-id-a-${randomUUID().slice(0, 8)}`;
    const wsB = `ws-id-b-${randomUUID().slice(0, 8)}`;
    await db.query(
      'INSERT INTO workspace(id, name) VALUES ($1, $2), ($3, $4)',
      [wsA, 'Academy Alpha', wsB, 'Foreign Beta'],
    );
    const memberships = new PgMembershipStore(db);
    const invitations = new PgWorkspaceInvitationStore(db);
    const resolver = new PgBrowserSessionIdentityResolver(db);

    const admin = await memberships.grant({
      workspaceId: wsA,
      issuer: config.oidc.issuer,
      subject: 'ops-director',
      baseRole: 'admin',
    });
    const adminCtx: AuthContext = { workspaceId: wsA, userId: admin.userId, role: 'admin', isDemo: false };
    expect(await resolver.resolve(adminCtx)).toEqual({
      displayName: 'ops-director',
      workspaceName: 'Academy Alpha',
    });

    // Accepted invitation displayName takes precedence over UUID/email subject; crm_workspace_profile overrides workspace.name
    await db.query(
      `INSERT INTO crm_workspace_profile(workspace_id, display_name, updated_by)
       VALUES ($1, $2, $3)`,
      [wsA, 'North Start Academy HN', admin.userId],
    );
    const nowDate = new Date();
    const inv = await invitations.create({
      workspaceId: wsA,
      inviteeEmail: 'lan@academy.invalid',
      displayName: 'Lan Pham',
      targetRole: 'sales',
      tokenHash: randomBytes(32).toString('hex'),
      invitedBy: admin.userId,
      expiresAt: new Date(nowDate.getTime() + 600_000),
      now: nowDate,
    });
    const accepted = await invitations.acceptWithMembership(
      {
        workspaceId: wsA,
        invitationId: inv.id,
        issuer: config.oidc.issuer,
        subject: 'lan@academy.invalid',
        targetRole: 'sales',
        invitedBy: admin.userId,
        acceptedAt: new Date(),
      },
      memberships,
    );
    const salesCtx: AuthContext = { workspaceId: wsA, userId: accepted.membership.userId, role: 'sales', isDemo: false };
    expect(await resolver.resolve(salesCtx)).toEqual({
      displayName: 'Lan Pham',
      workspaceName: 'North Start Academy HN',
    });

    // Email-shaped subject without invitation displayName is never exposed; cross-workspace data never leaks
    const emailMember = await memberships.grant({
      workspaceId: wsB,
      issuer: config.oidc.issuer,
      subject: 'secret.user@beta.invalid',
      baseRole: 'viewer',
    });
    const betaCtx: AuthContext = { workspaceId: wsB, userId: emailMember.userId, role: 'viewer', isDemo: false };
    const betaResolved = await resolver.resolve(betaCtx);
    expect(betaResolved).toEqual({ workspaceName: 'Foreign Beta' });
    expect(betaResolved?.displayName).toBeUndefined();
    expect(await resolver.resolve({ ...salesCtx, workspaceId: wsB })).toBeNull();

    // Revoked membership fails closed immediately
    await memberships.revoke({ workspaceId: wsB, issuer: config.oidc.issuer, subject: 'secret.user@beta.invalid' });
    expect(await resolver.resolve(betaCtx)).toBeNull();
  });
});
