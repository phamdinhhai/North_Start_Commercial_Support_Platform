import { randomBytes, randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { QueryResult, QueryResultRow } from 'pg';
import type { AuthContext } from '../../ports/auth';
import {
  CredentialBrokerError,
  type ApiKeyBundle,
  type CredentialBrokerResolveRequest,
  type CredentialBrokerStoreInput,
  type McpTokenBundle,
  type PageAccessTokenBundle,
} from '../../ports/connector-credential-bundle';
import {
  AesGcmCredentialBroker,
  deriveCustodyKeyFromEnv,
  parseCustodyKeyringFromEnv,
  parseStrictCustodyKey,
  sealCredentialBundle,
} from '../../application/integration/aes-gcm-credential-broker';
import type { PostgresService, SqlExecutor } from '../postgres/postgres.service';
import { PgCredentialBroker } from './pg-credential-broker';

interface SourceConnectionRow { id: string; workspace_id: string; page_id: string; status: 'active' | 'revoked'; }
interface CredentialRow {
  workspace_id: string; connection_id: string; connector_id: string; auth_strategy: string;
  resource_id: string; credential_version: number; state: string;
  allowed_capabilities: string[]; allowed_execution_modes: string[];
  created_at: Date; rotated_at: Date; revoked_at: Date | null; expires_at: Date | null;
  key_id: string; algorithm_version: string; ciphertext: Buffer | null;
}
interface AuditRow {
  entity_type: string; entity_id: string; workspace_id: string;
  actor: string; new_value: Record<string, unknown>; event_type: string;
}

const makeResult = <T extends QueryResultRow>(rows: unknown[], rowCount = rows.length): QueryResult<T> =>
  ({ rows: rows as T[], rowCount, command: 'SELECT', oid: 0, fields: [] });

function createFakeCredentialDb() {
  const admins = new Set<string>();
  const sources: SourceConnectionRow[] = [];
  const credentials: CredentialRow[] = [];
  const audits: AuditRow[] = [];
  let failAuditOnce = false;

  const execute = async <T extends QueryResultRow>(sql: string, params: unknown[] = []): Promise<QueryResult<T>> => {
    if (sql.includes('FROM memberships m')) {
      return makeResult<T>(admins.has(`${String(params[0])}:${String(params[1])}`) ? [{ id: 'member-1' }] : []);
    }
    if (sql.includes('FROM source_connection')) {
      const found = sources.find((s) => s.workspace_id === params[0] && s.id === params[1]);
      return makeResult<T>(found ? [{ status: found.status, page_id: found.page_id }] : []);
    }
    if (sql.includes('SELECT * FROM connector_credential') || sql.includes('NULL::bytea AS ciphertext')) {
      const found = credentials.find((c) => c.workspace_id === params[0] && c.connection_id === params[1]);
      if (!found) return makeResult<T>([]);
      return makeResult<T>([{
        ...found,
        allowed_capabilities: [...found.allowed_capabilities],
        allowed_execution_modes: [...found.allowed_execution_modes],
        ciphertext: sql.includes('NULL::bytea AS ciphertext') ? null : found.ciphertext ? Buffer.from(found.ciphertext) : null,
      }]);
    }
    if (sql.includes('INSERT INTO connector_credential')) {
      const [ws, connId, connectorId, authStrategy, resourceId, version, caps, modes, createdAt, rotatedAt, expiresAt, keyId, alg, ct] = params;
      if (credentials.some((c) => c.workspace_id === ws && c.connection_id === connId)) return makeResult<T>([], 0);
      const row: CredentialRow = {
        workspace_id: String(ws), connection_id: String(connId), connector_id: String(connectorId),
        auth_strategy: String(authStrategy), resource_id: String(resourceId), credential_version: Number(version),
        state: 'active', allowed_capabilities: [...(caps as string[])], allowed_execution_modes: [...(modes as string[])],
        created_at: new Date(String(createdAt)), rotated_at: new Date(String(rotatedAt)), revoked_at: null,
        expires_at: expiresAt ? new Date(String(expiresAt)) : null, key_id: String(keyId),
        algorithm_version: String(alg), ciphertext: ct ? Buffer.from(ct as Buffer) : null,
      };
      credentials.push(row);
      return makeResult<T>([{ ...row }], 1);
    }
    if (sql.includes('UPDATE connector_credential') && sql.includes("state = 'revoked'")) {
      const found = credentials.find((c) => c.workspace_id === params[0] && c.connection_id === params[1] && c.revoked_at === null);
      if (!found) return makeResult<T>([], 0);
      found.state = 'revoked'; found.revoked_at = new Date(String(params[2])); found.ciphertext = null;
      return makeResult<T>([{ ...found }], 1);
    }
    if (sql.includes('UPDATE connector_credential') && sql.includes('SET connector_id = $3')) {
      const [ws, connId, connectorId, authStrategy, resourceId, version, caps, modes, rotatedAt, expiresAt, keyId, alg, ct, expVer] = params;
      const found = credentials.find((c) => c.workspace_id === ws && c.connection_id === connId && c.credential_version === Number(expVer));
      if (!found) return makeResult<T>([], 0);
      Object.assign(found, {
        connector_id: String(connectorId), auth_strategy: String(authStrategy), resource_id: String(resourceId),
        credential_version: Number(version), state: 'active', allowed_capabilities: [...(caps as string[])],
        allowed_execution_modes: [...(modes as string[])], rotated_at: new Date(String(rotatedAt)), revoked_at: null,
        expires_at: expiresAt ? new Date(String(expiresAt)) : null, key_id: String(keyId),
        algorithm_version: String(alg), ciphertext: ct ? Buffer.from(ct as Buffer) : null,
      });
      return makeResult<T>([{ ...found }], 1);
    }
    if (sql.includes('UPDATE connector_credential') && sql.includes('SET credential_version = $3')) {
      const [ws, connId, nextVer, rotatedAt, keyId, alg, ct, expVer] = params;
      const found = credentials.find((c) => c.workspace_id === ws && c.connection_id === connId && c.credential_version === Number(expVer) && c.revoked_at === null);
      if (!found) return makeResult<T>([], 0);
      Object.assign(found, {
        credential_version: Number(nextVer), state: 'active', rotated_at: new Date(String(rotatedAt)),
        key_id: String(keyId), algorithm_version: String(alg), ciphertext: ct ? Buffer.from(ct as Buffer) : null,
      });
      return makeResult<T>([{ ...found }], 1);
    }
    if (sql.includes('INSERT INTO audit_record')) {
      if (failAuditOnce) { failAuditOnce = false; throw new Error('simulated audit write failure'); }
      const [entityType, entityId, workspaceId, actor, newValue, eventType] = params;
      audits.push({
        entity_type: String(entityType), entity_id: String(entityId), workspace_id: String(workspaceId),
        actor: String(actor), new_value: JSON.parse(String(newValue)) as Record<string, unknown>, event_type: String(eventType),
      });
      return makeResult<T>([], 1);
    }
    throw new Error(`Unexpected SQL in fake credential DB: ${sql}`);
  };

  const db = {
    query: execute,
    async withTransaction<T>(fn: (tx: SqlExecutor) => Promise<T>): Promise<T> {
      const snapCreds = credentials.map((c) => ({
        ...c, allowed_capabilities: [...c.allowed_capabilities], allowed_execution_modes: [...c.allowed_execution_modes],
        ciphertext: c.ciphertext ? Buffer.from(c.ciphertext) : null,
      }));
      const snapAudits = [...audits];
      try { return await fn({ query: execute }); } catch (err) {
        credentials.splice(0, credentials.length, ...snapCreds);
        audits.splice(0, audits.length, ...snapAudits);
        throw err;
      }
    },
  } as unknown as PostgresService;

  return { db, admins, sources, credentials, audits, triggerAuditFailureOnce: () => { failAuditOnce = true; } };
}

const VALID_KEY = randomBytes(32);
const VALID_KEY_B64 = VALID_KEY.toString('base64');
const adminCtx: AuthContext = { workspaceId: 'ws-alpha', userId: '11111111-1111-4111-8111-111111111111', role: 'admin', isDemo: false };
const pageBundle: PageAccessTokenBundle = {
  strategy: 'page-access-token', pageId: 'page_123',
  pageAccessToken: 'pk_live_secret_token_0123456789abcdef', baseUrl: 'http://127.0.0.1:49152',
};

const storeInput = (connectionId: string, over: Partial<CredentialBrokerStoreInput> = {}): CredentialBrokerStoreInput => ({
  workspaceId: adminCtx.workspaceId, connectionId, connectorId: 'pancake-token', resourceId: 'page_123',
  bundle: pageBundle, allowedCapabilities: ['read', 'validate', 'sync'], allowedExecutionModes: ['synthetic'], ...over,
});
const resolveReq = (connectionId: string, over: Partial<CredentialBrokerResolveRequest> = {}): CredentialBrokerResolveRequest => ({
  workspaceId: adminCtx.workspaceId, connectionId, connectorId: 'pancake-token', resourceId: 'page_123',
  capability: 'sync', executionMode: 'synthetic', connectionStatus: 'active', ...over,
});

describe('deriveCustodyKeyFromEnv & parseStrictCustodyKey (UIF-C01)', () => {
  it('accepts canonical 32-byte base64 key from PANCAKE_TOKEN_CUSTODY_KEY or CREDENTIAL_CUSTODY_KEY', () => {
    expect(deriveCustodyKeyFromEnv({ PANCAKE_TOKEN_CUSTODY_KEY: VALID_KEY_B64 })).toEqual(VALID_KEY);
    expect(deriveCustodyKeyFromEnv({ CREDENTIAL_CUSTODY_KEY: VALID_KEY_B64 })).toEqual(VALID_KEY);
    expect(parseStrictCustodyKey(VALID_KEY_B64)).toEqual(VALID_KEY);
  });

  it('rejects arbitrary passphrases, short keys, and non-canonical base64 (no silent SHA-256)', () => {
    expect(() => deriveCustodyKeyFromEnv({ PANCAKE_TOKEN_CUSTODY_KEY: 'my-weak-passphrase' })).toThrow(CredentialBrokerError);
    expect(() => deriveCustodyKeyFromEnv({ CREDENTIAL_CUSTODY_KEY: randomBytes(16).toString('base64') })).toThrow(CredentialBrokerError);
    const nonCanonical = VALID_KEY_B64.slice(0, 42) + (VALID_KEY_B64[42] === 'A' ? 'B' : 'A') + '=';
    if (Buffer.from(nonCanonical, 'base64').toString('base64') !== nonCanonical) {
      expect(() => parseStrictCustodyKey(nonCanonical)).toThrow(CredentialBrokerError);
    }
  });

  it('fails closed when unset unless allowEphemeralTestFallback=true AND deployment mode is test', () => {
    expect(() => deriveCustodyKeyFromEnv({ DEPLOYMENT_MODE: 'test' })).toThrow(CredentialBrokerError);
    for (const mode of ['production', 'pilot', 'local']) {
      expect(() => deriveCustodyKeyFromEnv({ DEPLOYMENT_MODE: mode }, { allowEphemeralTestFallback: true })).toThrow(CredentialBrokerError);
    }
    expect(deriveCustodyKeyFromEnv({ DEPLOYMENT_MODE: 'test' }, { allowEphemeralTestFallback: true }).length).toBe(32);
  });
});

describe('PgCredentialBroker (UIF-C01 / UIF-C02 / §5.3)', () => {
  it('stores, inspects (secret-free), resolves, rotates with version guard, and revokes with atomic audit', async () => {
    const fake = createFakeCredentialDb();
    const connId = randomUUID();
    fake.admins.add(`${adminCtx.workspaceId}:${adminCtx.userId}`);
    fake.sources.push({ id: connId, workspace_id: adminCtx.workspaceId, page_id: 'page_123', status: 'active' });

    let clock = Date.parse('2026-12-07T10:00:00.000Z');
    const broker = new PgCredentialBroker(fake.db, VALID_KEY, () => new Date(clock));

    const stored = await broker.store(adminCtx, storeInput(connId));
    expect(stored.credentialVersion).toBe(1);
    expect(stored.state).toBe('active');
    expect(JSON.stringify(stored)).not.toContain(pageBundle.pageAccessToken);

    expect(fake.credentials).toHaveLength(1);
    expect(fake.credentials[0].ciphertext).toBeInstanceOf(Buffer);
    expect(fake.credentials[0].ciphertext!.toString('utf8')).not.toContain(pageBundle.pageAccessToken);

    expect(fake.audits).toHaveLength(1);
    expect(fake.audits[0].event_type).toBe('connector.credential.stored');
    expect(JSON.stringify(fake.audits[0])).not.toContain(pageBundle.pageAccessToken);
    expect(await broker.inspect(adminCtx, connId)).toEqual(stored);

    const lease = await broker.resolve<PageAccessTokenBundle>(resolveReq(connId));
    expect(lease.bundle).toEqual(pageBundle);
    expect(lease.metadata.credentialVersion).toBe(1);

    await expect(broker.resolve(resolveReq(connId, { capability: 'write' }))).rejects.toMatchObject({ code: 'CREDENTIAL_CAPABILITY_DENIED', status: 403 });
    await expect(broker.resolve(resolveReq(connId, { executionMode: 'live' }))).rejects.toMatchObject({ code: 'CREDENTIAL_EXECUTION_MODE_DENIED', status: 403 });

    clock += 60_000;
    const rotatedBundle: PageAccessTokenBundle = { ...pageBundle, pageAccessToken: 'pk_live_rotated_token_fedcba9876543210' };
    await expect(broker.rotate(adminCtx, connId, rotatedBundle, 99)).rejects.toMatchObject({ code: 'CREDENTIAL_VERSION_CONFLICT', status: 409 });

    const wrongStrategy: ApiKeyBundle = { strategy: 'api-key', apiKey: 'key_1234567890' };
    await expect(broker.rotate(adminCtx, connId, wrongStrategy, 1)).rejects.toMatchObject({ code: 'CREDENTIAL_SCOPE_MISMATCH', status: 403 });

    const rotated = await broker.rotate(adminCtx, connId, rotatedBundle, 1);
    expect(rotated.credentialVersion).toBe(2);
    expect(fake.audits[1].event_type).toBe('connector.credential.rotated');
    expect(JSON.stringify(fake.audits[1])).not.toContain(rotatedBundle.pageAccessToken);

    const lease2 = await broker.resolve<PageAccessTokenBundle>(resolveReq(connId, { capability: 'read' }));
    expect(lease2.bundle.pageAccessToken).toBe(rotatedBundle.pageAccessToken);
    expect(lease2.metadata.credentialVersion).toBe(2);

    clock += 60_000;
    const revoked = await broker.revoke(adminCtx, connId);
    expect(revoked.state).toBe('revoked');
    expect(revoked.revokedAt).not.toBeNull();
    expect(fake.credentials[0].ciphertext).toBeNull();
    expect(fake.audits).toHaveLength(3);
    expect(fake.audits[2].event_type).toBe('connector.credential.revoked');

    expect((await broker.revoke(adminCtx, connId)).state).toBe('revoked');
    expect(fake.audits).toHaveLength(3);
    await expect(broker.rotate(adminCtx, connId, rotatedBundle)).rejects.toMatchObject({ code: 'CREDENTIAL_REVOKED', status: 403 });
    await expect(broker.resolve(resolveReq(connId, { capability: 'read' }))).rejects.toMatchObject({ code: 'CREDENTIAL_REVOKED', status: 403 });
  });

  it('enforces in-transaction actor membership, active source connection, tamper detection, and audit rollback', async () => {
    const fake = createFakeCredentialDb();
    const connId = randomUUID();
    fake.sources.push({ id: connId, workspace_id: adminCtx.workspaceId, page_id: 'page_123', status: 'active' });
    const broker = new PgCredentialBroker(fake.db, VALID_KEY);

    await expect(broker.store(adminCtx, storeInput(connId, { allowedCapabilities: ['read'] }))).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });

    fake.admins.add(`${adminCtx.workspaceId}:${adminCtx.userId}`);
    await expect(broker.store(adminCtx, storeInput(connId, { resourceId: 'wrong_page', allowedCapabilities: ['read'] }))).rejects.toMatchObject({ code: 'CREDENTIAL_SCOPE_MISMATCH', status: 403 });

    fake.triggerAuditFailureOnce();
    await expect(broker.store(adminCtx, storeInput(connId, { allowedCapabilities: ['read'] }))).rejects.toThrow('simulated audit write failure');
    expect(fake.credentials).toHaveLength(0);

    await broker.store(adminCtx, storeInput(connId, { allowedCapabilities: ['read'] }));

    const originalCiphertext = Buffer.from(fake.credentials[0].ciphertext!);
    fake.credentials[0].ciphertext![originalCiphertext.length - 1] ^= 0xff;
    await expect(broker.resolve(resolveReq(connId, { capability: 'read' }))).rejects.toMatchObject({ code: 'CREDENTIAL_UNAVAILABLE', status: 503 });
    fake.credentials[0].ciphertext = originalCiphertext;

    fake.sources[0].status = 'revoked';
    await expect(broker.resolve(resolveReq(connId, { capability: 'read' }))).rejects.toMatchObject({ code: 'CREDENTIAL_CONNECTION_INACTIVE', status: 403 });
  });

  it('preserves AesGcmCredentialBroker in-memory behavior for unit tests', async () => {
    const broker = new AesGcmCredentialBroker(VALID_KEY);
    const connId = randomUUID();
    const meta = await broker.store(adminCtx, storeInput(connId, { allowedCapabilities: ['read'] }));
    expect(meta.credentialVersion).toBe(1);
    const lease = await broker.resolve<PageAccessTokenBundle>(resolveReq(connId, { capability: 'read' }));
    expect(lease.bundle).toEqual(pageBundle);
  });

  it('supports CREDENTIAL_CUSTODY_KEYRING rotation, historical decryption, pre-041 v1 AAD compat, and mcp-token bundles', async () => {
    const k1 = randomBytes(32), k2 = randomBytes(32);
    const k1B64 = k1.toString('base64'), k2B64 = k2.toString('base64');

    const ring = parseCustodyKeyringFromEnv({ CREDENTIAL_CUSTODY_KEYRING: `k2:${k2B64},k1:${k1B64}` });
    expect(ring.activeKeyId).toBe('k2');
    expect(ring.keys.size).toBe(2);
    expect(parseCustodyKeyringFromEnv({ CREDENTIAL_CUSTODY_KEY: k1B64, CREDENTIAL_CUSTODY_KEY_ID: 'k-custom' }).activeKeyId).toBe('k-custom');
    for (const bad of [`k1:${k1B64},k1:${k2B64}`, 'bad_entry_no_colon', 'k1:not-32-bytes']) {
      expect(() => parseCustodyKeyringFromEnv({ CREDENTIAL_CUSTODY_KEYRING: bad })).toThrow(CredentialBrokerError);
    }

    const fake = createFakeCredentialDb();
    const connId = randomUUID();
    fake.admins.add(`${adminCtx.workspaceId}:${adminCtx.userId}`);
    fake.sources.push({ id: connId, workspace_id: adminCtx.workspaceId, page_id: 'page_123', status: 'active' });

    const mcpBundle: McpTokenBundle = {
      strategy: 'mcp-token', mcpServerUrl: 'https://mcp.pancake.vn/sse',
      mcpToken: 'mcp_secret_token_0123456789abcdef', pageId: 'page_123',
    };
    const mcpReq = resolveReq(connId, { connectorId: 'pancake-remote-mcp', capability: 'sync', executionMode: 'live' });

    const v1Broker = new PgCredentialBroker(fake.db, { CREDENTIAL_CUSTODY_KEY: k1B64 });
    const stored = await v1Broker.store(adminCtx, storeInput(connId, {
      connectorId: 'pancake-remote-mcp', bundle: mcpBundle, allowedCapabilities: ['read', 'sync'], allowedExecutionModes: ['live'],
    }));
    expect(stored).toMatchObject({ keyId: 'k1', algorithmVersion: 'aes-256-gcm-v1', authStrategy: 'mcp-token' });

    // Rotated keyring (k2 active, k1 historical) still decrypts k1 rows cleanly
    const rotatedBroker = new PgCredentialBroker(fake.db, { CREDENTIAL_CUSTODY_KEYRING: `k2:${k2B64},k1:${k1B64}` });
    expect((await rotatedBroker.resolve<McpTokenBundle>(mcpReq)).bundle).toEqual(mcpBundle);

    // Tampering key_id fails AAD/key verification with 503 CREDENTIAL_UNAVAILABLE
    fake.credentials[0].key_id = 'k2';
    await expect(rotatedBroker.resolve(mcpReq)).rejects.toMatchObject({ code: 'CREDENTIAL_UNAVAILABLE', status: 503 });
    fake.credentials[0].key_id = 'k1';

    // Dropping k1 from keyring fails closed with 503 for k1 rows
    const k2OnlyBroker = new PgCredentialBroker(fake.db, { CREDENTIAL_CUSTODY_KEYRING: `k2:${k2B64}` });
    await expect(k2OnlyBroker.resolve(mcpReq)).rejects.toMatchObject({ code: 'CREDENTIAL_UNAVAILABLE', status: 503 });

    // Rotating credential under rotatedBroker re-seals with active key k2
    const rotatedMeta = await rotatedBroker.rotate(adminCtx, connId, { ...mcpBundle, mcpToken: 'mcp_secret_token_rotated_9876543210' }, 1);
    expect(rotatedMeta.keyId).toBe('k2');
    expect((await k2OnlyBroker.resolve<McpTokenBundle>({ ...mcpReq, capability: 'read' })).bundle.mcpToken).toBe('mcp_secret_token_rotated_9876543210');

    // Legacy pre-041 ciphertext (v1 AAD without keyId/algorithmVersion) migrated to k1 still opens
    const { keyId: _k, algorithmVersion: _a, ...v1Meta } = stored;
    fake.credentials[0].credential_version = stored.credentialVersion;
    fake.credentials[0].key_id = 'k1';
    fake.credentials[0].ciphertext = sealCredentialBundle(k1, v1Meta, mcpBundle);
    expect((await rotatedBroker.resolve<McpTokenBundle>({ ...mcpReq, capability: 'read' })).bundle).toEqual(mcpBundle);
  });
});
