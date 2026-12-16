import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { OAuthAuthorizationFlowService, type OAuthFetcher } from '../../application/integration/oauth-authorization-flow';
import { UniversalRemoteMcpService } from '../../application/integration/universal-remote-mcp.service';
import type { AuthContext } from '../../ports/auth';
import { PgMembershipStore } from '../membership/pg-membership.store';
import { loadMigrations, Migrator } from '../postgres/migrator';
import { PostgresService } from '../postgres/postgres.service';
import { createExchangedOAuthGrantStore } from './in-memory-exchanged-oauth-grant.store';
import { PgCredentialBroker } from './pg-credential-broker';
import { PgExchangedOAuthGrantStore } from './pg-exchanged-oauth-grant.store';
import { PgWorkspaceIntegrationAppConfig } from './pg-workspace-integration-app-config';
import { PgSourceIntegrationStore } from '../source-integration/pg-source-integration.store';

const suite = process.env.TEST_DATABASE_URL ? describe : describe.skip;

suite('PgExchangedOAuthGrantStore & Durable Two-Instance OAuth/MCP Flows on PostgreSQL (GR02-D-01 / C2-1)', () => {
  const k1 = randomBytes(32).toString('base64');
  const k2 = randomBytes(32).toString('base64');
  const keyringEnv = { CREDENTIAL_CUSTODY_KEYRING: `k1:${k1}` };
  let db: PostgresService;
  let storeK1: PgExchangedOAuthGrantStore;
  let storeK2K1: PgExchangedOAuthGrantStore;
  let storeK2Only: PgExchangedOAuthGrantStore;
  let adminA: AuthContext;
  let adminB: AuthContext;
  let otherActorInA: AuthContext;

  beforeAll(async () => {
    db = new PostgresService({ connectionString: process.env.TEST_DATABASE_URL });
    await new Migrator(db, loadMigrations()).up();
    storeK1 = new PgExchangedOAuthGrantStore(db, keyringEnv);
    storeK2K1 = new PgExchangedOAuthGrantStore(db, { CREDENTIAL_CUSTODY_KEYRING: `k2:${k2},k1:${k1}` });
    storeK2Only = new PgExchangedOAuthGrantStore(db, { CREDENTIAL_CUSTODY_KEYRING: `k2:${k2}` });

    const wsA = `oauth-grant-a-${randomUUID()}`;
    const wsB = `oauth-grant-b-${randomUUID()}`;
    await db.query('INSERT INTO workspace (id, name) VALUES ($1, $1), ($2, $2)', [wsA, wsB]);
    const memberships = new PgMembershipStore(db);
    const mA = await memberships.grant({ workspaceId: wsA, issuer: 'https://idp.test', subject: 'sub-admin-a', baseRole: 'admin' });
    const mB = await memberships.grant({ workspaceId: wsB, issuer: 'https://idp.test', subject: 'sub-admin-b', baseRole: 'admin' });
    const mOther = await memberships.grant({ workspaceId: wsA, issuer: 'https://idp.test', subject: 'sub-other-a', baseRole: 'admin' });
    adminA = { workspaceId: wsA, userId: mA.userId, role: 'admin', isDemo: false };
    adminB = { workspaceId: wsB, userId: mB.userId, role: 'admin', isDemo: false };
    otherActorInA = { workspaceId: wsA, userId: mOther.userId, role: 'admin', isDemo: false };
  }, 60_000);

  afterAll(async () => {
    await db?.onModuleDestroy();
  });

  const futureIso = (ms = 300_000) => new Date(Date.now() + ms).toISOString();

  it('enforces isolation, key rotation, claim-bound openClaimedPayload, expiry scrub, finalize/cancel scrub & FK', async () => {
    const grantId = `grant-${randomUUID()}`;
    const created = await storeK1.create({
      grantId, actor: adminA, connectorId: 'tiktok-ads-mcp', grantKind: 'mcp-oauth',
      executionMode: 'synthetic', expiresAt: futureIso(), tokenExpiresAt: futureIso(3_600_000),
      payload: { accessToken: 'tok-access-secret', refreshToken: 'tok-refresh-secret', tokenType: 'Bearer', grantedScopes: ['mcp:tt4b'] },
    });
    expect(created.status).toBe('pending');
    expect(created.payloadAvailable).toBe(true);
    expect(created.claimToken).toBeNull();

    expect(await storeK1.lookup(adminB, grantId)).toBeNull();
    expect(await storeK1.lookup(otherActorInA, grantId)).toBeNull();
    await expect(storeK1.openPayload(adminB, grantId)).rejects.toThrow('OAUTH_GRANT_NOT_FOUND');

    const updated = await storeK2K1.updateDiscovery(adminA, grantId, [{ resourceId: '7100000123', displayName: 'Adv 1' }]);
    expect(updated.version).toBe(2);
    const dbRow = await db.query<{ key_id: string }>('SELECT key_id FROM oauth_exchanged_grant WHERE grant_id = $1', [grantId]);
    expect(dbRow.rows[0]?.key_id).toBe('k2');
    const opened = await storeK2Only.openPayload(adminA, grantId);
    expect(opened.accessToken).toBe('tok-access-secret');

    const claim1 = `claim-${randomUUID()}`;
    await storeK2Only.claim(adminA, grantId, claim1, 30_000);
    await expect(storeK2Only.openClaimedPayload(adminA, grantId, 'wrong-claim')).rejects.toThrow('OAUTH_GRANT_CLAIM_CONFLICT');
    expect((await storeK2Only.openClaimedPayload(adminA, grantId, claim1)).accessToken).toBe('tok-access-secret');
    await expect(storeK2Only.claim(adminA, grantId, `claim-${randomUUID()}`, 30_000)).rejects.toThrow('OAUTH_GRANT_CLAIM_CONFLICT');

    await storeK2Only.release(adminA, grantId, claim1);
    const claim2 = `claim-${randomUUID()}`;
    await storeK2Only.claim(adminA, grantId, claim2, 30_000);
    const finalized = await storeK2Only.finalize(adminA, grantId, claim2, 'conn-123');
    expect(finalized.status).toBe('completed');
    expect(finalized.payloadAvailable).toBe(false);
    const postFinalize = await db.query<{ ciphertext: Buffer | null }>('SELECT ciphertext FROM oauth_exchanged_grant WHERE grant_id = $1', [grantId]);
    expect(postFinalize.rows[0]?.ciphertext).toBeNull();

    // Cancel scrubs ciphertext cleanly
    const cancelId = `grant-cancel-${randomUUID()}`;
    await storeK1.create({
      grantId: cancelId, actor: adminA, connectorId: 'meta-ads-oauth', grantKind: 'native-oauth',
      executionMode: 'synthetic', expiresAt: futureIso(), tokenExpiresAt: null, payload: { accessToken: 'tok-c' },
    });
    const cancelled = await storeK1.cancel(adminA, cancelId);
    expect(cancelled.status).toBe('cancelled');
    expect(cancelled.payloadAvailable).toBe(false);

    // Expired grant cannot be finalized and scrubExpired wipes ciphertext
    const expId = `grant-exp-${randomUUID()}`;
    await storeK1.create({
      grantId: expId, actor: adminA, connectorId: 'meta-ads-oauth', grantKind: 'native-oauth',
      executionMode: 'synthetic', expiresAt: futureIso(5_000), tokenExpiresAt: null, payload: { accessToken: 'tok-exp' },
    });
    await db.query("UPDATE oauth_exchanged_grant SET expires_at = clock_timestamp() - interval '1 second' WHERE grant_id = $1", [expId]);
    expect(await storeK1.scrubExpired()).toBeGreaterThanOrEqual(1);
    const expRow = await db.query<{ status: string; ciphertext: Buffer | null }>('SELECT status, ciphertext FROM oauth_exchanged_grant WHERE grant_id = $1', [expId]);
    expect(expRow.rows[0]).toEqual({ status: 'expired', ciphertext: null });

    // Unknown workspace rejected by FK (23503) & factory fails closed in pilot without key
    await expect(storeK1.create({
      grantId: `grant-fk-${randomUUID()}`, actor: { workspaceId: `missing-${randomUUID()}`, userId: 'u', role: 'admin', isDemo: false },
      connectorId: 'meta-ads-oauth', grantKind: 'native-oauth', executionMode: 'synthetic', expiresAt: futureIso(), tokenExpiresAt: null,
      payload: { accessToken: 'tok' },
    })).rejects.toMatchObject({ code: '23503' });
    expect(() => createExchangedOAuthGrantStore(db, { DEPLOYMENT_MODE: 'pilot', PILOT_STORE_MODE: 'postgres', DATABASE_URL: 'postgres://local/pilot' })).toThrow('EXCHANGED_OAUTH_GRANT_STORAGE_UNAVAILABLE');
  });

  it('survives process restart across two OAuthAuthorizationFlowService instances, enforces single-winner activation race, and binds Ads reporting on activate & refresh (D2 / GR02-E-04)', async () => {
    const appStore = new PgWorkspaceIntegrationAppConfig(db, keyringEnv);
    const pgSource = new PgSourceIntegrationStore(db);
    const source = {
      createConnection: (ctx: AuthContext, input: Parameters<PgSourceIntegrationStore['createConnection']>[1]) => pgSource.createConnection(ctx, input),
      revokeConnection: (ctx: AuthContext, id: string) => pgSource.revokeConnection(ctx, id),
      connection: async (ctx: AuthContext, id: string) => {
        const found = await pgSource.getConnection(ctx.workspaceId, id);
        if (!found) throw new Error('CONNECTION_NOT_FOUND');
        return found;
      },
    };
    const broker = new PgCredentialBroker(db, keyringEnv);
    const bindReportingAccount = vi.fn(async () => undefined);
    await appStore.put(adminA, 'meta', {
      clientId: 'meta-app-id', clientSecret: 'meta-app-secret', redirectBaseUrl: 'http://127.0.0.1:3000',
    });

    const fetcher: OAuthFetcher = async (url) => {
      const body = url.includes('/oauth/access_token')
        ? { access_token: 'meta-tok-v1', token_type: 'Bearer', expires_in: 3600 }
        : { data: [{ id: 'act_9901', name: 'Pilot Meta Account', currency: 'VND', timezone_name: 'Asia/Ho_Chi_Minh', account_status: 1 }] };
      return { ok: true, status: 200, text: async () => JSON.stringify(body), json: async () => body };
    };

    const makeService = () => new OAuthAuthorizationFlowService({
      env: { DEPLOYMENT_MODE: 'test', ...keyringEnv },
      resolveRuntime: () => ({ deploymentMode: 'test', providerExecutionMode: 'synthetic', liveProvidersAuthorized: false }),
      workspaceConfig: appStore,
      exchangedGrantStore: new PgExchangedOAuthGrantStore(db, keyringEnv),
      sourceIntegration: source,
      credentialBroker: broker,
      adsBindingRecorder: { bindReportingAccount },
      fetcher,
    });

    const instanceA = makeService();
    const instanceB = makeService();

    // Instance A starts & finishes callback; persisted to PG
    const started = await instanceA.startScopedAuthorization('meta-ads-oauth', adminA);
    expect(started.stateStoreDurability).toBe('postgres_encrypted');
    const state = new URL(started.authorizeUrl).searchParams.get('state')!;
    const pending = await instanceA.handleCallback({ connectorId: 'meta-ads-oauth', code: 'auth-code-1', state, actor: adminA });
    expect(pending.stateStoreDurability).toBe('postgres_encrypted');

    // Instance B (post-restart) discovers & races Instance A on activation -> exactly 1 winner!
    const discovered = await instanceB.discoverGrantResources(adminA, pending.grantId);
    expect(discovered.resources.map((r) => r.resourceId)).toEqual(['act_9901']);

    const race = await Promise.allSettled([
      instanceA.activateGrant(adminA, pending.grantId, { resourceId: 'act_9901' }),
      instanceB.activateGrant(adminA, pending.grantId, { resourceId: 'act_9901' }),
    ]);
    const winners = race.filter((r): r is PromiseFulfilledResult<any> => r.status === 'fulfilled');
    const losers = race.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(winners).toHaveLength(1);
    expect(losers).toHaveLength(1);
    expect(bindReportingAccount).toHaveBeenCalledWith(adminA, expect.objectContaining({
      connectionId: winners[0]!.value.connectionId, provider: 'meta-ads', connectorId: 'meta-ads-oauth', accountScope: 'act_9901', credentialVersion: 1,
    }));

    // Refresh via Instance B rotates credential and updates Ads binding (GR02-E-04)
    const refreshed = await instanceB.refreshConnectionToken(adminA, winners[0]!.value.connectionId, 'meta-ads-oauth');
    expect(refreshed.credentialVersion).toBe(2);
    expect(bindReportingAccount).toHaveBeenCalledWith(adminA, expect.objectContaining({
      connectionId: winners[0]!.value.connectionId, connectorId: 'meta-ads-oauth', credentialVersion: 2,
    }));
  });

  it('enforces single-winner MCP activation across two UniversalRemoteMcpService instances on PostgreSQL (D3)', async () => {
    const pgSource = new PgSourceIntegrationStore(db);
    const source = {
      createConnection: (ctx: AuthContext, input: Parameters<PgSourceIntegrationStore['createConnection']>[1]) => pgSource.createConnection(ctx, input),
      revokeConnection: (ctx: AuthContext, id: string) => pgSource.revokeConnection(ctx, id),
      connection: async (ctx: AuthContext, id: string) => {
        const found = await pgSource.getConnection(ctx.workspaceId, id);
        if (!found) throw new Error('CONNECTION_NOT_FOUND');
        return found;
      },
    };
    const broker = new PgCredentialBroker(db, keyringEnv);
    const bindReportingAccount = vi.fn(async () => undefined);
    const makeMcp = () => new UniversalRemoteMcpService({
      source,
      broker,
      exchangedGrantStore: new PgExchangedOAuthGrantStore(db, keyringEnv),
      adsBindingRecorder: { bindReportingAccount },
      env: { DEPLOYMENT_MODE: 'test', ...keyringEnv },
      resolveRuntime: () => ({ deploymentMode: 'test', providerExecutionMode: 'synthetic', liveProvidersAuthorized: false }),
      mcpCaller: async () => ({
        tools: [{ name: 'auth_advertiser_get' }, { name: 'report_integrated_get' }],
        structuredContent: { data: { list: [{ advertiser_id: '7100000888', advertiser_name: 'TikTok Adv' }] } },
      }),
    });

    const mcpA = makeMcp();
    const mcpB = makeMcp();
    const grantId = `mcp-grant-${randomUUID()}`;
    await storeK1.create({
      grantId, actor: adminA, connectorId: 'tiktok-ads-mcp', grantKind: 'mcp-oauth',
      executionMode: 'synthetic', expiresAt: futureIso(), tokenExpiresAt: null,
      payload: {
        accessToken: 'tt-mcp-tok',
        discoveredResources: [{ resourceId: '7100000888', resourceName: 'TikTok Adv', displayName: 'TikTok Adv', resourceType: 'tiktok_advertiser', metadata: {} }],
        providerConfig: { endpointUrl: 'http://127.0.0.1:3419/mcp', authHeaderMode: 'authorization-bearer' },
      },
    });

    expect((await mcpB.getPendingGrant(adminA, grantId)).resources).toHaveLength(1);
    const race = await Promise.allSettled([
      mcpA.activatePendingGrant(adminA, grantId, { resourceId: '7100000888' }),
      mcpB.activatePendingGrant(adminA, grantId, { resourceId: '7100000888' }),
    ]);
    expect(race.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(race.filter((r) => r.status === 'rejected')).toHaveLength(1);
  });

  it('recovers deterministically after simulated crash between persist and finalize without duplicating connections, rejects changed resource, and lets mid-flight cancel win (D3/D4)', async () => {
    const appStore = new PgWorkspaceIntegrationAppConfig(db, keyringEnv);
    const pgSource = new PgSourceIntegrationStore(db);
    const source = {
      createConnection: (ctx: AuthContext, input: Parameters<PgSourceIntegrationStore['createConnection']>[1]) => pgSource.createConnection(ctx, input),
      revokeConnection: (ctx: AuthContext, id: string) => pgSource.revokeConnection(ctx, id),
      connection: async (ctx: AuthContext, id: string) => {
        const found = await pgSource.getConnection(ctx.workspaceId, id);
        if (!found) throw new Error('CONNECTION_NOT_FOUND');
        return found;
      },
    };
    const broker = new PgCredentialBroker(db, keyringEnv);
    const bindReportingAccount = vi.fn(async () => undefined);
    const fetcher = async (url: string) => {
      const body = url.includes('/oauth/access_token')
        ? { access_token: 'meta-crash-tok', token_type: 'Bearer', expires_in: 3600 }
        : { data: [{ id: 'act_crash_1', name: 'Crash Acct', currency: 'VND', timezone_name: 'Asia/Ho_Chi_Minh', account_status: 1 }] };
      return { ok: true, status: 200, text: async () => JSON.stringify(body), json: async () => body };
    };

    const grantId = `oauth-grant-${randomUUID()}`;
    await storeK1.create({
      grantId, actor: adminA, connectorId: 'meta-ads-oauth', grantKind: 'native-oauth',
      executionMode: 'synthetic', expiresAt: futureIso(), tokenExpiresAt: futureIso(),
      payload: {
        accessToken: 'meta-crash-tok', refreshToken: null, tokenType: 'Bearer',
        grantedScopes: ['ads_read'],
        discoveredResources: [{ resourceId: 'act_crash_1', displayName: 'Crash Acct', resourceType: 'ad_account', metadata: {} }],
        providerConfig: { oauthClientId: 'meta-app-1', oauthConfigSource: 'workspace' },
      },
    });
    const claimA = randomUUID();
    await storeK1.claim(adminA, grantId, claimA, 5_000);
    const createdConn = await source.createConnection(adminA, { provider: 'meta-ads', route: 'meta-ads-synthetic', pageId: 'act_crash_1' });
    await broker.store(adminA, {
      workspaceId: adminA.workspaceId, connectionId: createdConn.id, connectorId: 'meta-ads-oauth', resourceId: 'act_crash_1',
      bundle: { strategy: 'oauth2-bundle', accessToken: 'meta-crash-tok', tokenType: 'Bearer', scopes: ['ads_read'], oauthClientId: 'meta-app-1', oauthConfigSource: 'workspace' } as any,
      allowedCapabilities: ['read', 'validate', 'sync'], allowedExecutionModes: ['synthetic'],
    });
    await storeK1.recordPersistedSideEffect(adminA, grantId, claimA, {
      connectionId: createdConn.id, credentialVersion: 1, resourceId: 'act_crash_1',
    });
    await expect(storeK1.cancel(adminA, grantId)).rejects.toThrow('OAUTH_GRANT_ALREADY_COMMITTED');
    await db.query(`UPDATE oauth_exchanged_grant SET claim_expires_at = now() - interval '5 seconds' WHERE grant_id = $1`, [grantId]);

    const workerB = new OAuthAuthorizationFlowService({
      env: { DEPLOYMENT_MODE: 'test', ...keyringEnv },
      resolveRuntime: () => ({ deploymentMode: 'test', providerExecutionMode: 'synthetic', liveProvidersAuthorized: false }),
      workspaceConfig: appStore,
      exchangedGrantStore: new PgExchangedOAuthGrantStore(db, keyringEnv),
      sourceIntegration: source,
      credentialBroker: broker,
      adsBindingRecorder: { bindReportingAccount },
      fetcher,
    });

    await expect(workerB.activateGrant(adminA, grantId, { resourceId: 'act_other_999' }))
      .rejects.toMatchObject({ code: 'OAUTH_GRANT_RESOURCE_MISMATCH', status: 409 });

    const recovered = await workerB.activateGrant(adminA, grantId, { resourceId: 'act_crash_1' });
    expect(recovered.connectionId).toBe(createdConn.id);
    expect(recovered.resourceId).toBe('act_crash_1');
    expect(bindReportingAccount).toHaveBeenCalledWith(adminA, expect.objectContaining({
      connectionId: createdConn.id, accountScope: 'act_crash_1',
    }));
    const connRows = await db.query<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt FROM source_connection WHERE workspace_id = $1 AND page_id = 'act_crash_1'`,
      [adminA.workspaceId],
    );
    expect(connRows.rows[0]?.cnt).toBe(1);
    const finalRow = await db.query<{ status: string; activation_phase: string; ciphertext: Buffer | null }>(
      'SELECT status, activation_phase, ciphertext FROM oauth_exchanged_grant WHERE grant_id = $1',
      [grantId],
    );
    expect(finalRow.rows[0]).toEqual({ status: 'completed', activation_phase: 'completed', ciphertext: null });

    const cancelGrantId = `oauth-grant-${randomUUID()}`;
    await storeK1.create({
      grantId: cancelGrantId, actor: adminA, connectorId: 'meta-ads-oauth', grantKind: 'native-oauth',
      executionMode: 'synthetic', expiresAt: futureIso(), tokenExpiresAt: futureIso(),
      payload: { accessToken: 'cancel-me-tok', refreshToken: null },
    });
    const staleClaim = randomUUID();
    await storeK1.claim(adminA, cancelGrantId, staleClaim, 10_000);
    await storeK1.cancel(adminA, cancelGrantId);
    await expect(
      storeK1.recordPersistedSideEffect(adminA, cancelGrantId, staleClaim, {
        connectionId: randomUUID(), credentialVersion: 1, resourceId: 'act_crash_1',
      }),
    ).rejects.toThrow('OAUTH_GRANT_CLAIM_CONFLICT');
    const cancelledRow = await db.query<{ status: string; ciphertext: Buffer | null }>(
      'SELECT status, ciphertext FROM oauth_exchanged_grant WHERE grant_id = $1',
      [cancelGrantId],
    );
    expect(cancelledRow.rows[0]).toEqual({ status: 'cancelled', ciphertext: null });
  });
});
