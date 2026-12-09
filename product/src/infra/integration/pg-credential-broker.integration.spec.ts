import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AuthContext } from '../../ports/auth';
import type { PageAccessTokenBundle } from '../../ports/connector-credential-bundle';
import { PgMembershipStore } from '../membership/pg-membership.store';
import { Migrator, loadMigrations } from '../postgres/migrator';
import { PostgresService } from '../postgres/postgres.service';
import { PgSourceIntegrationStore } from '../source-integration/pg-source-integration.store';
import { PgCredentialBroker } from './pg-credential-broker';

const suite = process.env.TEST_DATABASE_URL ? describe : describe.skip;

suite('PgCredentialBroker PostgreSQL integration (migration 040)', () => {
  const workspaceId = `cred-int-${randomUUID()}`;
  const key = randomBytes(32);
  let db: PostgresService;
  let broker: PgCredentialBroker;
  let source: PgSourceIntegrationStore;
  let adminCtx: AuthContext;

  beforeAll(async () => {
    db = new PostgresService({ connectionString: process.env.TEST_DATABASE_URL });
    await new Migrator(db, loadMigrations()).up();
    await db.query('INSERT INTO workspace (id, name) VALUES ($1, $1)', [workspaceId]);
    const members = new PgMembershipStore(db);
    const admin = await members.grant({
      workspaceId,
      issuer: 'https://fixture.invalid',
      subject: 'cred-admin',
      baseRole: 'admin',
    });
    adminCtx = { workspaceId, userId: admin.userId, role: 'admin', isDemo: false };
    source = new PgSourceIntegrationStore(db);
    broker = new PgCredentialBroker(db, key);
  });

  afterAll(async () => {
    await db?.onModuleDestroy();
  });

  it('persists encrypted credentials across broker instances, audits mutations, and revokes cleanly', async () => {
    const conn = await source.createConnection(adminCtx, {
      provider: 'pancake',
      route: 'pancake-synthetic',
      pageId: 'pg_page_001',
    });
    const secret = 'pk_pg_integration_secret_0123456789';
    const rotatedSecret = 'pk_pg_integration_rotated_9876543210';
    const bundle: PageAccessTokenBundle = {
      strategy: 'page-access-token',
      pageId: 'pg_page_001',
      pageAccessToken: secret,
      baseUrl: 'http://127.0.0.1:49152',
    };

    const stored = await broker.store(adminCtx, {
      workspaceId,
      connectionId: conn.id,
      connectorId: 'pancake-token',
      resourceId: 'pg_page_001',
      bundle,
      allowedCapabilities: ['read', 'validate', 'sync'],
      allowedExecutionModes: ['synthetic'],
    });
    expect(stored.credentialVersion).toBe(1);
    expect(stored.keyId).toBe('k1');
    expect(stored.algorithmVersion).toBe('aes-256-gcm-v1');

    // Fresh broker instance with rotated keyring (k2 active, k1 historical) decrypts k1 row and re-seals under k2 on rotate
    const key2 = randomBytes(32);
    const secondBroker = new PgCredentialBroker(db, {
      CREDENTIAL_CUSTODY_KEYRING: `k2:${key2.toString('base64')},k1:${key.toString('base64')}`,
    });
    const lease = await secondBroker.resolve<PageAccessTokenBundle>({
      workspaceId,
      connectionId: conn.id,
      connectorId: 'pancake-token',
      resourceId: 'pg_page_001',
      capability: 'sync',
      executionMode: 'synthetic',
      connectionStatus: 'active',
    });
    expect(lease.bundle.pageAccessToken).toBe(secret);

    const rotated = await secondBroker.rotate(
      adminCtx,
      conn.id,
      { ...bundle, pageAccessToken: rotatedSecret },
      1,
    );
    expect(rotated.credentialVersion).toBe(2);
    expect(rotated.keyId).toBe('k2');

    const revoked = await secondBroker.revoke(adminCtx, conn.id);
    expect(revoked.state).toBe('revoked');

    const auditRows = await db.query<{ event_type: string; new_value: unknown }>(
      `SELECT event_type, new_value FROM audit_record
        WHERE entity_type = 'connector-credential' AND entity_id = $1 AND workspace_id = $2
        ORDER BY timestamp ASC`,
      [conn.id, workspaceId],
    );
    expect(auditRows.rows.map((r) => r.event_type)).toEqual([
      'connector.credential.stored',
      'connector.credential.rotated',
      'connector.credential.revoked',
    ]);
    expect(JSON.stringify(auditRows.rows)).not.toContain(secret);
    expect(JSON.stringify(auditRows.rows)).not.toContain(rotatedSecret);
  });
});
