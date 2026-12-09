import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { WorkspaceIntegrationAppConfigController } from '../../api/workspace-integration-app-config.controller';
import { OAuthAuthorizationFlowService, type OAuthFetcher } from '../../application/integration/oauth-authorization-flow';
import type { AuthContext } from '../../ports/auth';
import { PgMembershipStore } from '../membership/pg-membership.store';
import { loadMigrations, Migrator } from '../postgres/migrator';
import { PostgresService } from '../postgres/postgres.service';
import { PgWorkspaceIntegrationAppConfig } from './pg-workspace-integration-app-config';

const suite = process.env.TEST_DATABASE_URL ? describe : describe.skip;
const clientId = 'synthetic-workspace-client-id';
const clientSecret = 'synthetic-client-secret-value';
const developerToken = 'synthetic-developer-token';
const redirectBaseUrl = 'http://127.0.0.1:3000';
const connectorId = 'google-ads-oauth';
const providerFamily = 'google-ads';

suite('Workspace OAuth app config and replay protection on PostgreSQL', () => {
  const custodyKey = randomBytes(32);
  let db: PostgresService;
  let restartedDb: PostgresService;
  let store: PgWorkspaceIntegrationAppConfig;
  let restartedStore: PgWorkspaceIntegrationAppConfig;
  let admin: AuthContext;
  let otherAdmin: AuthContext;

  beforeAll(async () => {
    db = new PostgresService({ connectionString: process.env.TEST_DATABASE_URL });
    restartedDb = new PostgresService({ connectionString: process.env.TEST_DATABASE_URL });
    await new Migrator(db, loadMigrations()).up();
    store = new PgWorkspaceIntegrationAppConfig(db, custodyKey);
    const next = randomBytes(32);
    restartedStore = new PgWorkspaceIntegrationAppConfig(restartedDb, {
      CREDENTIAL_CUSTODY_KEYRING: `k2:${next.toString('base64')},k1:${custodyKey.toString('base64')}`,
    });
    async function createAdmin(subject: string): Promise<AuthContext> {
      const workspaceId = `oauth-app-${randomUUID()}`;
      await db.query('INSERT INTO workspace (id, name) VALUES ($1, $1)', [workspaceId]);
      const member = await new PgMembershipStore(db).grant({
        workspaceId, issuer: 'https://identity-fixture.invalid', subject, baseRole: 'admin',
      });
      return { workspaceId, userId: member.userId, role: 'admin', isDemo: false };
    }
    admin = await createAdmin('admin');
    otherAdmin = await createAdmin('other-admin');
  }, 60_000);

  afterAll(async () => {
    await Promise.all([db?.onModuleDestroy(), restartedDb?.onModuleDestroy()]);
  });

  function controller(actor: AuthContext | null) {
    return new WorkspaceIntegrationAppConfigController({ resolve: () => actor }, store);
  }

  function flow(workspaceConfig: PgWorkspaceIntegrationAppConfig, fetcher: OAuthFetcher, enabled = true) {
    return new OAuthAuthorizationFlowService({
      env: { DEPLOYMENT_MODE: 'test' },
      resolveRuntime: () => ({
        deploymentMode: 'test', providerExecutionMode: enabled ? 'synthetic' : 'disabled', liveProvidersAuthorized: false,
      }),
      workspaceConfig, fetcher,
    });
  }

  it('allows active workspace admins to keep app secrets write-only and persists ciphertext across instances', async () => {
    const api = controller(admin);
    const config = await api.put({}, providerFamily, { clientId, clientSecret, developerToken, redirectBaseUrl });
    expect(config).toMatchObject({
      providerFamily, configured: true, hasClientSecret: true, hasDeveloperToken: true,
      callbackUrls: { [connectorId]: `${redirectBaseUrl}/v1/integrations/oauth/${connectorId}/callback` },
    });
    for (const secret of [clientId, clientSecret, developerToken]) expect(JSON.stringify(config)).not.toContain(secret);

    const raw = await db.query<{ key_id: string; ciphertext: Buffer }>(
      'SELECT key_id, ciphertext FROM workspace_integration_app_config WHERE workspace_id = $1', [admin.workspaceId],
    );
    expect(raw.rows[0]?.key_id).toBe('k1');
    for (const secret of [clientId, clientSecret, developerToken]) {
      expect(raw.rows[0]?.ciphertext.includes(Buffer.from(secret))).toBe(false);
    }
    expect(await restartedStore.get(admin, providerFamily)).toMatchObject({ clientId, clientSecret, developerToken });
    expect(await restartedStore.get(otherAdmin, providerFamily)).toBeNull();
    expect(await api.put({}, providerFamily, { clientId })).toMatchObject({ hasClientSecret: true, hasDeveloperToken: true });
    await expect(api.put({}, providerFamily, { clientId: 'different-client' })).rejects.toMatchObject({ status: 400 });
    await expect(api.put({}, providerFamily, { clientId, redirectBaseUrl: 'https://attacker.invalid' })).rejects.toMatchObject({ status: 400 });
    await expect(controller(null).get({}, providerFamily)).rejects.toMatchObject({ status: 401 });
    await expect(controller({ ...admin, role: 'sales' }).get({}, providerFamily)).rejects.toMatchObject({ status: 403 });
    await expect(controller({ ...admin, workspaceId: otherAdmin.workspaceId }).get({}, providerFamily)).rejects.toMatchObject({ status: 403 });
    const records = await db.query('SELECT new_value FROM audit_record WHERE entity_type = $1 AND workspace_id = $2',
      ['workspace_oauth_app_config', admin.workspaceId]);
    expect(records.rows).toHaveLength(2);
    for (const secret of [clientId, clientSecret, developerToken]) expect(JSON.stringify(records.rows)).not.toContain(secret);
  });

  it('rejects external OAuth while disabled, then uses DB-only app config and restores single-use PKCE state in a fresh service', async () => {
    const api = controller(admin);
    await api.put({}, providerFamily, { clientId, clientSecret, developerToken, redirectBaseUrl });
    const fetcher = vi.fn<OAuthFetcher>(async (url, init) => {
      if (url === 'https://oauth2.googleapis.com/token') {
        const body = new URLSearchParams(String(init?.body));
        expect(body.get('client_id')).toBe(clientId);
        expect(body.get('client_secret')).toBe(clientSecret);
        expect(createHash('sha256').update(body.get('code_verifier') ?? '').digest('base64url')).toBe(challenge);
        return { ok: true, status: 200, json: async () => ({ access_token: 'fixture-oauth-token', scope: 'https://www.googleapis.com/auth/adwords' }) };
      }
      if (url.includes('customers:listAccessibleCustomers')) {
        expect(new Headers(init?.headers).get('developer-token')).toBe(developerToken);
        return { ok: true, status: 200, json: async () => ({ resourceNames: ['customers/1234567890'] }) };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    });

    await expect(flow(store, fetcher, false).startScopedAuthorization(connectorId, admin))
      .rejects.toMatchObject({ code: 'PROVIDER_EXECUTION_DISABLED' });
    expect(fetcher).not.toHaveBeenCalled();
    const first = flow(store, fetcher);
    expect(await first.getScopedStatus(connectorId, admin)).toMatchObject({ configured: true, additionalCredentialsRequired: [] });
    const started = await first.startScopedAuthorization(connectorId, admin);
    const params = new URL(started.authorizeUrl).searchParams;
    const state = params.get('state')!;
    const challenge = params.get('code_challenge');
    const stateHash = createHash('sha256').update(state).digest('base64url');
    const raw = await db.query<{ state_hash: string; ciphertext: Buffer }>(
      'SELECT state_hash, ciphertext FROM oauth_mcp_pending_state WHERE state_hash = $1', [stateHash],
    );
    expect(raw.rows[0]?.state_hash).not.toBe(state);
    expect(raw.rows[0]?.ciphertext.includes(Buffer.from(clientSecret))).toBe(false);
    expect(started.authorizationStateDurability).toBe('postgres_single_use');
    const callback = { connectorId, code: 'fixture-code', state, actor: admin };
    const second = flow(restartedStore, fetcher);
    await expect(second.handleCallback({ ...callback, actor: otherAdmin })).rejects.toMatchObject({ code: 'OAUTH_STATE_INVALID' });
    const attempts = await Promise.allSettled([first.handleCallback(callback), second.handleCallback(callback)]);
    const grant = attempts.find((attempt) => attempt.status === 'fulfilled');
    expect(attempts).toEqual(expect.arrayContaining([
      expect.objectContaining({ status: 'fulfilled' }),
      expect.objectContaining({ status: 'rejected', reason: expect.objectContaining({ code: 'OAUTH_STATE_REPLAYED' }) }),
    ]));
    expect(fetcher).toHaveBeenCalledTimes(1);
    if (!grant || grant.status !== 'fulfilled') throw new Error('Expected a single OAuth grant');
    const issuer = attempts[0] === grant ? first : second;
    const discovered = await issuer.discoverGrantResources(admin, grant.value.grantId);
    expect(discovered.additionalCredentialsRequired).toEqual([]);
    expect(discovered.resources).toMatchObject([{ resourceId: '1234567890' }]);

    const stale = await first.startScopedAuthorization(connectorId, admin);
    await api.delete({}, providerFamily);
    await expect(second.handleCallback({ ...callback, state: new URL(stale.authorizeUrl).searchParams.get('state')! }))
      .rejects.toMatchObject({ code: 'OAUTH_APP_NOT_CONFIGURED' });
    expect(await api.get({}, providerFamily)).toMatchObject({ configured: false, clientIdPreview: null });
  });
});
