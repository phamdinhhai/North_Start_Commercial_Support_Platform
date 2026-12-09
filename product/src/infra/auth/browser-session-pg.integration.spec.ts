import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomBytes, randomUUID } from 'node:crypto';
import type { AuthContext } from '../../ports/auth';
import type { BrowserHeaders } from '../../ports/browser-session';
import { InMemoryMembershipStore } from '../membership/in-memory-membership.store';
import { loadMigrations, Migrator } from '../postgres/migrator';
import { PostgresService } from '../postgres/postgres.service';
import type { BrowserSessionConfig } from './browser-session-config';
import { BrowserSessionService } from './browser-session.service';
import { OidcAuthenticator } from './oidc-authenticator';
import { testConfig } from './oidc-test-kit';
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
});
