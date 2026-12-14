import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AuthContext } from '../../ports/auth';
import { loadMigrations, Migrator } from '../postgres/migrator';
import { PostgresService } from '../postgres/postgres.service';
import { PgExchangedOAuthGrantStore } from './pg-exchanged-oauth-grant.store';

const suite = process.env.TEST_DATABASE_URL ? describe : describe.skip;

suite('PgExchangedOAuthGrantStore on PostgreSQL (GR02-D-01 / 060+061)', () => {
  const k1 = randomBytes(32).toString('base64');
  const k2 = randomBytes(32).toString('base64');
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
    storeK1 = new PgExchangedOAuthGrantStore(db, { CREDENTIAL_CUSTODY_KEYRING: `k1:${k1}` });
    storeK2K1 = new PgExchangedOAuthGrantStore(db, { CREDENTIAL_CUSTODY_KEYRING: `k2:${k2},k1:${k1}` });
    storeK2Only = new PgExchangedOAuthGrantStore(db, { CREDENTIAL_CUSTODY_KEYRING: `k2:${k2}` });

    const wsA = `oauth-grant-a-${randomUUID()}`;
    const wsB = `oauth-grant-b-${randomUUID()}`;
    await db.query('INSERT INTO workspace (id, name) VALUES ($1, $1), ($2, $2)', [wsA, wsB]);
    adminA = { workspaceId: wsA, userId: 'user-admin-a', role: 'admin', isDemo: false };
    adminB = { workspaceId: wsB, userId: 'user-admin-b', role: 'admin', isDemo: false };
    otherActorInA = { workspaceId: wsA, userId: 'user-other-a', role: 'admin', isDemo: false };
  }, 60_000);

  afterAll(async () => {
    await db?.onModuleDestroy();
  });

  const futureIso = (ms = 300_000) => new Date(Date.now() + ms).toISOString();

  it('creates pending grant, enforces actor/workspace isolation, rotates key_id on updateDiscovery, and scrubs ciphertext on finalize', async () => {
    const grantId = `grant-${randomUUID()}`;
    const created = await storeK1.create({
      grantId,
      actor: adminA,
      connectorId: 'tiktok-ads-mcp',
      grantKind: 'mcp-oauth',
      executionMode: 'synthetic',
      expiresAt: futureIso(),
      tokenExpiresAt: futureIso(3_600_000),
      payload: {
        accessToken: 'tok-access-secret',
        refreshToken: 'tok-refresh-secret',
        tokenType: 'Bearer',
        grantedScopes: ['mcp:tt4b'],
      },
    });
    expect(created.status).toBe('pending');
    expect(created.payloadAvailable).toBe(true);
    expect(created.claimToken).toBeNull();

    // Cross-workspace and cross-actor access denied
    expect(await storeK1.lookup(adminB, grantId)).toBeNull();
    expect(await storeK1.lookup(otherActorInA, grantId)).toBeNull();
    await expect(storeK1.openPayload(adminB, grantId)).rejects.toThrow('OAUTH_GRANT_NOT_FOUND');

    // Update discovery under rotated keyring updates BOTH ciphertext and key_id atomically
    const updated = await storeK2K1.updateDiscovery(adminA, grantId, [
      { resourceId: '7100000123', displayName: 'Adv 1' },
    ]);
    expect(updated.version).toBe(2);
    const dbRow = await db.query<{ key_id: string }>('SELECT key_id FROM oauth_exchanged_grant WHERE grant_id = $1', [grantId]);
    expect(dbRow.rows[0]?.key_id).toBe('k2');

    // Decryption succeeds even after k1 is retired
    const opened = await storeK2Only.openPayload(adminA, grantId);
    expect(opened.accessToken).toBe('tok-access-secret');
    expect(opened.discoveredResources).toEqual([{ resourceId: '7100000123', displayName: 'Adv 1' }]);

    // Claim exclusivity, release, re-claim, and finalize (scrubbing ciphertext)
    const claim1 = `claim-${randomUUID()}`;
    const claimed = await storeK2Only.claim(adminA, grantId, claim1, 30_000);
    expect(claimed.status).toBe('claimed');
    expect(claimed.claimToken).toBeNull();
    await expect(storeK2Only.claim(adminA, grantId, `claim-${randomUUID()}`, 30_000)).rejects.toThrow('OAUTH_GRANT_CLAIM_CONFLICT');

    await storeK2Only.release(adminA, grantId, claim1);
    const claim2 = `claim-${randomUUID()}`;
    await storeK2Only.claim(adminA, grantId, claim2, 30_000);
    const finalized = await storeK2Only.finalize(adminA, grantId, claim2, 'conn-123');
    expect(finalized.status).toBe('completed');
    expect(finalized.activationResultRef).toBe('conn-123');
    expect(finalized.payloadAvailable).toBe(false);
    await expect(storeK2Only.openPayload(adminA, grantId)).rejects.toThrow('OAUTH_GRANT_NOT_FOUND');

    const postFinalize = await db.query<{ ciphertext: Buffer | null }>('SELECT ciphertext FROM oauth_exchanged_grant WHERE grant_id = $1', [grantId]);
    expect(postFinalize.rows[0]?.ciphertext).toBeNull();
  });

  it('cancels pending grant by scrubbing ciphertext to NULL without NOT NULL violation', async () => {
    const grantId = `grant-cancel-${randomUUID()}`;
    await storeK1.create({
      grantId,
      actor: adminA,
      connectorId: 'meta-ads-oauth',
      grantKind: 'native-oauth',
      executionMode: 'synthetic',
      expiresAt: futureIso(),
      tokenExpiresAt: null,
      payload: { accessToken: 'tok-cancel-secret' },
    });
    const cancelled = await storeK1.cancel(adminA, grantId);
    expect(cancelled.status).toBe('cancelled');
    expect(cancelled.payloadAvailable).toBe(false);
    expect(cancelled.claimToken).toBeNull();
    await expect(storeK1.openPayload(adminA, grantId)).rejects.toThrow('OAUTH_GRANT_NOT_FOUND');
  });

  it('rejects grants referencing a nonexistent workspace_id via FK constraint', async () => {
    const unknownActor: AuthContext = {
      workspaceId: `missing-ws-${randomUUID()}`,
      userId: 'user-missing',
      role: 'admin',
      isDemo: false,
    };
    await expect(
      storeK1.create({
        grantId: `grant-fk-${randomUUID()}`,
        actor: unknownActor,
        connectorId: 'meta-ads-oauth',
        grantKind: 'native-oauth',
        executionMode: 'synthetic',
        expiresAt: futureIso(),
        tokenExpiresAt: null,
        payload: { accessToken: 'tok-fk' },
      }),
    ).rejects.toMatchObject({ code: '23503' });
  });
});
