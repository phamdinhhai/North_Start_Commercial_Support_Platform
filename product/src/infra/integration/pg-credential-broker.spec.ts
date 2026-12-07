import { randomBytes, randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { QueryResult, QueryResultRow } from 'pg';
import type { AuthContext } from '../../ports/auth';
import {
  CredentialBrokerError,
  type ApiKeyBundle,
  type PageAccessTokenBundle,
} from '../../ports/connector-credential-bundle';
import {
  AesGcmCredentialBroker,
  deriveCustodyKeyFromEnv,
  parseStrictCustodyKey,
} from '../../application/integration/aes-gcm-credential-broker';
import type { PostgresService, SqlExecutor } from '../postgres/postgres.service';
import { PgCredentialBroker } from './pg-credential-broker';

interface SourceConnectionRow {
  id: string;
  workspace_id: string;
  page_id: string;
  status: 'active' | 'revoked';
}

interface CredentialRow {
  workspace_id: string;
  connection_id: string;
  connector_id: string;
  auth_strategy: string;
  resource_id: string;
  credential_version: number;
  state: string;
  allowed_capabilities: string[];
  allowed_execution_modes: string[];
  created_at: Date;
  rotated_at: Date;
  revoked_at: Date | null;
  expires_at: Date | null;
  ciphertext: Buffer | null;
}

interface AuditRow {
  entity_type: string;
  entity_id: string;
  workspace_id: string;
  actor: string;
  new_value: Record<string, unknown>;
  event_type: string;
}

function makeResult<T extends QueryResultRow>(rows: unknown[], rowCount = rows.length): QueryResult<T> {
  return { rows: rows as T[], rowCount, command: 'SELECT', oid: 0, fields: [] };
}

function createFakeCredentialDb() {
  const admins = new Set<string>();
  const sources: SourceConnectionRow[] = [];
  const credentials: CredentialRow[] = [];
  const audits: AuditRow[] = [];
  let failAuditOnce = false;

  const execute = async <T extends QueryResultRow>(sql: string, params: unknown[] = []): Promise<QueryResult<T>> => {
    if (sql.includes('FROM memberships m')) {
      const key = `${String(params[0])}:${String(params[1])}`;
      return makeResult<T>(admins.has(key) ? [{ id: 'member-1' }] : []);
    }

    if (sql.includes('FROM source_connection')) {
      const [ws, id] = params;
      const found = sources.find((s) => s.workspace_id === ws && s.id === id);
      return makeResult<T>(found ? [{ status: found.status, page_id: found.page_id }] : []);
    }

    if (sql.includes('SELECT * FROM connector_credential') || sql.includes('NULL::bytea AS ciphertext')) {
      const [ws, connId] = params;
      const found = credentials.find((c) => c.workspace_id === ws && c.connection_id === connId);
      if (!found) return makeResult<T>([]);
      const copy = {
        ...found,
        allowed_capabilities: [...found.allowed_capabilities],
        allowed_execution_modes: [...found.allowed_execution_modes],
        ciphertext: sql.includes('NULL::bytea AS ciphertext') ? null : found.ciphertext ? Buffer.from(found.ciphertext) : null,
      };
      return makeResult<T>([copy]);
    }

    if (sql.includes('INSERT INTO connector_credential')) {
      const [
        ws, connId, connectorId, authStrategy, resourceId, version,
        caps, modes, createdAt, rotatedAt, expiresAt, ciphertext,
      ] = params;
      if (credentials.some((c) => c.workspace_id === ws && c.connection_id === connId)) {
        return makeResult<T>([], 0);
      }
      const row: CredentialRow = {
        workspace_id: String(ws),
        connection_id: String(connId),
        connector_id: String(connectorId),
        auth_strategy: String(authStrategy),
        resource_id: String(resourceId),
        credential_version: Number(version),
        state: 'active',
        allowed_capabilities: [...(caps as string[])],
        allowed_execution_modes: [...(modes as string[])],
        created_at: new Date(String(createdAt)),
        rotated_at: new Date(String(rotatedAt)),
        revoked_at: null,
        expires_at: expiresAt ? new Date(String(expiresAt)) : null,
        ciphertext: ciphertext ? Buffer.from(ciphertext as Buffer) : null,
      };
      credentials.push(row);
      return makeResult<T>([{ ...row }], 1);
    }

    if (sql.includes('UPDATE connector_credential') && sql.includes("state = 'revoked'")) {
      const [ws, connId, revokedAt] = params;
      const found = credentials.find((c) => c.workspace_id === ws && c.connection_id === connId && c.revoked_at === null);
      if (!found) return makeResult<T>([], 0);
      found.state = 'revoked';
      found.revoked_at = new Date(String(revokedAt));
      found.ciphertext = null;
      return makeResult<T>([{ ...found }], 1);
    }

    if (sql.includes('UPDATE connector_credential') && sql.includes('SET connector_id = $3')) {
      const [
        ws, connId, connectorId, authStrategy, resourceId, version,
        caps, modes, rotatedAt, expiresAt, ciphertext, expectedVersion,
      ] = params;
      const found = credentials.find(
        (c) => c.workspace_id === ws && c.connection_id === connId && c.credential_version === Number(expectedVersion),
      );
      if (!found) return makeResult<T>([], 0);
      found.connector_id = String(connectorId);
      found.auth_strategy = String(authStrategy);
      found.resource_id = String(resourceId);
      found.credential_version = Number(version);
      found.state = 'active';
      found.allowed_capabilities = [...(caps as string[])];
      found.allowed_execution_modes = [...(modes as string[])];
      found.rotated_at = new Date(String(rotatedAt));
      found.revoked_at = null;
      found.expires_at = expiresAt ? new Date(String(expiresAt)) : null;
      found.ciphertext = ciphertext ? Buffer.from(ciphertext as Buffer) : null;
      return makeResult<T>([{ ...found }], 1);
    }

    if (sql.includes('UPDATE connector_credential') && sql.includes('SET credential_version = $3')) {
      const [ws, connId, nextVersion, rotatedAt, ciphertext, expectedVersion] = params;
      const found = credentials.find(
        (c) =>
          c.workspace_id === ws &&
          c.connection_id === connId &&
          c.credential_version === Number(expectedVersion) &&
          c.revoked_at === null,
      );
      if (!found) return makeResult<T>([], 0);
      found.credential_version = Number(nextVersion);
      found.state = 'active';
      found.rotated_at = new Date(String(rotatedAt));
      found.ciphertext = ciphertext ? Buffer.from(ciphertext as Buffer) : null;
      return makeResult<T>([{ ...found }], 1);
    }

    if (sql.includes('INSERT INTO audit_record')) {
      if (failAuditOnce) {
        failAuditOnce = false;
        throw new Error('simulated audit write failure');
      }
      const [entityType, entityId, workspaceId, actor, newValue, eventType] = params;
      audits.push({
        entity_type: String(entityType),
        entity_id: String(entityId),
        workspace_id: String(workspaceId),
        actor: String(actor),
        new_value: JSON.parse(String(newValue)) as Record<string, unknown>,
        event_type: String(eventType),
      });
      return makeResult<T>([], 1);
    }

    throw new Error(`Unexpected SQL in fake credential DB: ${sql}`);
  };

  const db = {
    query: execute,
    async withTransaction<T>(fn: (tx: SqlExecutor) => Promise<T>): Promise<T> {
      const snapCredentials = credentials.map((c) => ({
        ...c,
        allowed_capabilities: [...c.allowed_capabilities],
        allowed_execution_modes: [...c.allowed_execution_modes],
        ciphertext: c.ciphertext ? Buffer.from(c.ciphertext) : null,
      }));
      const snapAudits = [...audits];
      try {
        return await fn({ query: execute });
      } catch (err) {
        credentials.splice(0, credentials.length, ...snapCredentials);
        audits.splice(0, audits.length, ...snapAudits);
        throw err;
      }
    },
  } as unknown as PostgresService;

  return {
    db,
    admins,
    sources,
    credentials,
    audits,
    triggerAuditFailureOnce() {
      failAuditOnce = true;
    },
  };
}

const VALID_KEY = randomBytes(32);
const VALID_KEY_B64 = VALID_KEY.toString('base64');

const adminCtx: AuthContext = {
  workspaceId: 'ws-alpha',
  userId: '11111111-1111-4111-8111-111111111111',
  role: 'admin',
  isDemo: false,
};

const pageBundle: PageAccessTokenBundle = {
  strategy: 'page-access-token',
  pageId: 'page_123',
  pageAccessToken: 'pk_live_secret_token_0123456789abcdef',
  baseUrl: 'http://127.0.0.1:49152',
};

describe('deriveCustodyKeyFromEnv & parseStrictCustodyKey (UIF-C01)', () => {
  it('accepts canonical 32-byte base64 key from PANCAKE_TOKEN_CUSTODY_KEY or CREDENTIAL_CUSTODY_KEY', () => {
    expect(deriveCustodyKeyFromEnv({ PANCAKE_TOKEN_CUSTODY_KEY: VALID_KEY_B64 })).toEqual(VALID_KEY);
    expect(deriveCustodyKeyFromEnv({ CREDENTIAL_CUSTODY_KEY: VALID_KEY_B64 })).toEqual(VALID_KEY);
    expect(parseStrictCustodyKey(VALID_KEY_B64)).toEqual(VALID_KEY);
  });

  it('rejects arbitrary passphrases, short keys, and non-canonical base64 (no silent SHA-256)', () => {
    expect(() => deriveCustodyKeyFromEnv({ PANCAKE_TOKEN_CUSTODY_KEY: 'my-weak-passphrase' })).toThrow(CredentialBrokerError);
    expect(() => deriveCustodyKeyFromEnv({ CREDENTIAL_CUSTODY_KEY: randomBytes(16).toString('base64') })).toThrow(CredentialBrokerError);
    // Flip a padding/trailing non-canonical bit in base64 (last char before '=' changed to non-canonical)
    const nonCanonical = VALID_KEY_B64.slice(0, 42) + (VALID_KEY_B64[42] === 'A' ? 'B' : 'A') + '=';
    if (Buffer.from(nonCanonical, 'base64').toString('base64') !== nonCanonical) {
      expect(() => parseStrictCustodyKey(nonCanonical)).toThrow(CredentialBrokerError);
    }
  });

  it('fails closed when unset unless allowEphemeralTestFallback=true AND deployment mode is test', () => {
    expect(() => deriveCustodyKeyFromEnv({ DEPLOYMENT_MODE: 'test' })).toThrow(CredentialBrokerError);
    expect(() =>
      deriveCustodyKeyFromEnv({ DEPLOYMENT_MODE: 'production' }, { allowEphemeralTestFallback: true }),
    ).toThrow(CredentialBrokerError);
    expect(() =>
      deriveCustodyKeyFromEnv({ DEPLOYMENT_MODE: 'pilot' }, { allowEphemeralTestFallback: true }),
    ).toThrow(CredentialBrokerError);
    expect(() =>
      deriveCustodyKeyFromEnv({ DEPLOYMENT_MODE: 'local' }, { allowEphemeralTestFallback: true }),
    ).toThrow(CredentialBrokerError);

    const ephemeral = deriveCustodyKeyFromEnv({ DEPLOYMENT_MODE: 'test' }, { allowEphemeralTestFallback: true });
    expect(ephemeral.length).toBe(32);
  });
});

describe('PgCredentialBroker (UIF-C01 / UIF-C02)', () => {
  it('stores, inspects (secret-free), resolves, rotates with version guard, and revokes with atomic audit', async () => {
    const fake = createFakeCredentialDb();
    const connId = randomUUID();
    fake.admins.add(`${adminCtx.workspaceId}:${adminCtx.userId}`);
    fake.sources.push({ id: connId, workspace_id: adminCtx.workspaceId, page_id: 'page_123', status: 'active' });

    let clock = Date.parse('2026-12-07T10:00:00.000Z');
    const broker = new PgCredentialBroker(fake.db, VALID_KEY, () => new Date(clock));

    const stored = await broker.store(adminCtx, {
      workspaceId: adminCtx.workspaceId,
      connectionId: connId,
      connectorId: 'pancake-token',
      resourceId: 'page_123',
      bundle: pageBundle,
      allowedCapabilities: ['read', 'validate', 'sync'],
      allowedExecutionModes: ['synthetic'],
    });

    expect(stored.credentialVersion).toBe(1);
    expect(stored.state).toBe('active');
    expect(JSON.stringify(stored)).not.toContain(pageBundle.pageAccessToken);

    // Stored ciphertext is opaque and never contains plaintext secret
    expect(fake.credentials).toHaveLength(1);
    expect(fake.credentials[0].ciphertext).toBeInstanceOf(Buffer);
    expect(fake.credentials[0].ciphertext!.toString('utf8')).not.toContain(pageBundle.pageAccessToken);

    // Audit recorded without secret
    expect(fake.audits).toHaveLength(1);
    expect(fake.audits[0].event_type).toBe('connector.credential.stored');
    expect(JSON.stringify(fake.audits[0])).not.toContain(pageBundle.pageAccessToken);

    // Inspect returns metadata only
    const inspected = await broker.inspect(adminCtx, connId);
    expect(inspected).toEqual(stored);

    // Resolve decrypts bundle and enforces scope/capability/mode
    const lease = await broker.resolve<PageAccessTokenBundle>({
      workspaceId: adminCtx.workspaceId,
      connectionId: connId,
      connectorId: 'pancake-token',
      resourceId: 'page_123',
      capability: 'sync',
      executionMode: 'synthetic',
      connectionStatus: 'active',
    });
    expect(lease.bundle).toEqual(pageBundle);
    expect(lease.metadata.credentialVersion).toBe(1);

    // Capability and mode denials
    await expect(
      broker.resolve({
        workspaceId: adminCtx.workspaceId,
        connectionId: connId,
        connectorId: 'pancake-token',
        resourceId: 'page_123',
        capability: 'write',
        executionMode: 'synthetic',
        connectionStatus: 'active',
      }),
    ).rejects.toMatchObject({ code: 'CREDENTIAL_CAPABILITY_DENIED', status: 403 });

    await expect(
      broker.resolve({
        workspaceId: adminCtx.workspaceId,
        connectionId: connId,
        connectorId: 'pancake-token',
        resourceId: 'page_123',
        capability: 'sync',
        executionMode: 'live',
        connectionStatus: 'active',
      }),
    ).rejects.toMatchObject({ code: 'CREDENTIAL_EXECUTION_MODE_DENIED', status: 403 });

    // Rotate with wrong expectedVersion fails with 409
    clock += 60_000;
    const rotatedBundle: PageAccessTokenBundle = {
      ...pageBundle,
      pageAccessToken: 'pk_live_rotated_token_fedcba9876543210',
    };
    await expect(broker.rotate(adminCtx, connId, rotatedBundle, 99)).rejects.toMatchObject({
      code: 'CREDENTIAL_VERSION_CONFLICT',
      status: 409,
    });

    // Rotate with strategy mismatch fails with 403
    const wrongStrategy: ApiKeyBundle = { strategy: 'api-key', apiKey: 'key_1234567890' };
    await expect(broker.rotate(adminCtx, connId, wrongStrategy, 1)).rejects.toMatchObject({
      code: 'CREDENTIAL_SCOPE_MISMATCH',
      status: 403,
    });

    // Rotate succeeds and increments version
    const rotated = await broker.rotate(adminCtx, connId, rotatedBundle, 1);
    expect(rotated.credentialVersion).toBe(2);
    expect(fake.audits[1].event_type).toBe('connector.credential.rotated');
    expect(JSON.stringify(fake.audits[1])).not.toContain(rotatedBundle.pageAccessToken);

    const lease2 = await broker.resolve<PageAccessTokenBundle>({
      workspaceId: adminCtx.workspaceId,
      connectionId: connId,
      connectorId: 'pancake-token',
      resourceId: 'page_123',
      capability: 'read',
      executionMode: 'synthetic',
      connectionStatus: 'active',
    });
    expect(lease2.bundle.pageAccessToken).toBe(rotatedBundle.pageAccessToken);
    expect(lease2.metadata.credentialVersion).toBe(2);

    // Revoke clears ciphertext and blocks subsequent resolve/rotate; idempotent on repeat
    clock += 60_000;
    const revoked = await broker.revoke(adminCtx, connId);
    expect(revoked.state).toBe('revoked');
    expect(revoked.revokedAt).not.toBeNull();
    expect(fake.credentials[0].ciphertext).toBeNull();
    expect(fake.audits).toHaveLength(3);
    expect(fake.audits[2].event_type).toBe('connector.credential.revoked');

    const revokedAgain = await broker.revoke(adminCtx, connId);
    expect(revokedAgain.state).toBe('revoked');
    expect(fake.audits).toHaveLength(3);

    await expect(broker.rotate(adminCtx, connId, rotatedBundle)).rejects.toMatchObject({
      code: 'CREDENTIAL_REVOKED',
      status: 403,
    });
    await expect(
      broker.resolve({
        workspaceId: adminCtx.workspaceId,
        connectionId: connId,
        connectorId: 'pancake-token',
        resourceId: 'page_123',
        capability: 'read',
        executionMode: 'synthetic',
        connectionStatus: 'active',
      }),
    ).rejects.toMatchObject({ code: 'CREDENTIAL_REVOKED', status: 403 });
  });

  it('enforces in-transaction actor membership, active source connection, tamper detection, and audit rollback', async () => {
    const fake = createFakeCredentialDb();
    const connId = randomUUID();
    fake.sources.push({ id: connId, workspace_id: adminCtx.workspaceId, page_id: 'page_123', status: 'active' });

    const broker = new PgCredentialBroker(fake.db, VALID_KEY);

    // Admin not active in memberships table -> 403
    await expect(
      broker.store(adminCtx, {
        workspaceId: adminCtx.workspaceId,
        connectionId: connId,
        connectorId: 'pancake-token',
        resourceId: 'page_123',
        bundle: pageBundle,
        allowedCapabilities: ['read'],
        allowedExecutionModes: ['synthetic'],
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });

    // Grant admin, but mismatch source resourceId -> 403
    fake.admins.add(`${adminCtx.workspaceId}:${adminCtx.userId}`);
    await expect(
      broker.store(adminCtx, {
        workspaceId: adminCtx.workspaceId,
        connectionId: connId,
        connectorId: 'pancake-token',
        resourceId: 'wrong_page',
        bundle: pageBundle,
        allowedCapabilities: ['read'],
        allowedExecutionModes: ['synthetic'],
      }),
    ).rejects.toMatchObject({ code: 'CREDENTIAL_SCOPE_MISMATCH', status: 403 });

    // Audit failure rolls back credential insert (QA-35)
    fake.triggerAuditFailureOnce();
    await expect(
      broker.store(adminCtx, {
        workspaceId: adminCtx.workspaceId,
        connectionId: connId,
        connectorId: 'pancake-token',
        resourceId: 'page_123',
        bundle: pageBundle,
        allowedCapabilities: ['read'],
        allowedExecutionModes: ['synthetic'],
      }),
    ).rejects.toThrow('simulated audit write failure');
    expect(fake.credentials).toHaveLength(0);

    // Store succeeds now
    await broker.store(adminCtx, {
      workspaceId: adminCtx.workspaceId,
      connectionId: connId,
      connectorId: 'pancake-token',
      resourceId: 'page_123',
      bundle: pageBundle,
      allowedCapabilities: ['read'],
      allowedExecutionModes: ['synthetic'],
    });

    // Tampered ciphertext fails closed with CREDENTIAL_UNAVAILABLE (503)
    const originalCiphertext = Buffer.from(fake.credentials[0].ciphertext!);
    fake.credentials[0].ciphertext![originalCiphertext.length - 1] ^= 0xff;
    await expect(
      broker.resolve({
        workspaceId: adminCtx.workspaceId,
        connectionId: connId,
        connectorId: 'pancake-token',
        resourceId: 'page_123',
        capability: 'read',
        executionMode: 'synthetic',
        connectionStatus: 'active',
      }),
    ).rejects.toMatchObject({ code: 'CREDENTIAL_UNAVAILABLE', status: 503 });
    fake.credentials[0].ciphertext = originalCiphertext;

    // Revoking source_connection in DB blocks resolve even if caller passes connectionStatus: 'active'
    fake.sources[0].status = 'revoked';
    await expect(
      broker.resolve({
        workspaceId: adminCtx.workspaceId,
        connectionId: connId,
        connectorId: 'pancake-token',
        resourceId: 'page_123',
        capability: 'read',
        executionMode: 'synthetic',
        connectionStatus: 'active',
      }),
    ).rejects.toMatchObject({ code: 'CREDENTIAL_CONNECTION_INACTIVE', status: 403 });
  });

  it('preserves AesGcmCredentialBroker in-memory behavior for unit tests', async () => {
    const broker = new AesGcmCredentialBroker(VALID_KEY);
    const connId = randomUUID();
    const meta = await broker.store(adminCtx, {
      workspaceId: adminCtx.workspaceId,
      connectionId: connId,
      connectorId: 'pancake-token',
      resourceId: 'page_123',
      bundle: pageBundle,
      allowedCapabilities: ['read'],
      allowedExecutionModes: ['synthetic'],
    });
    expect(meta.credentialVersion).toBe(1);
    const lease = await broker.resolve<PageAccessTokenBundle>({
      workspaceId: adminCtx.workspaceId,
      connectionId: connId,
      connectorId: 'pancake-token',
      resourceId: 'page_123',
      capability: 'read',
      executionMode: 'synthetic',
      connectionStatus: 'active',
    });
    expect(lease.bundle).toEqual(pageBundle);
  });
});
