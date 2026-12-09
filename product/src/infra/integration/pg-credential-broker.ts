import type { AuthContext } from '../../ports/auth';
import {
  CredentialBrokerError,
  type ConnectorAuthStrategy,
  type ConnectorCapability,
  type ConnectorCredentialBundle,
  type ConnectorCredentialMetadata,
  type ConnectorCredentialState,
  type CredentialAlgorithmVersion,
  type CredentialBrokerPort,
  type CredentialBrokerResolveRequest,
  type CredentialBrokerStoreInput,
  type ResolvedCredentialLease,
} from '../../ports/connector-credential-bundle';
import type { ProviderExecutionMode } from '../../ports/runtime-policy';
import {
  CREDENTIAL_ALGORITHM_VERSION,
  DEFAULT_CUSTODY_KEY_ID,
  openCredentialBundle,
  resolveCustodyKeyringInput,
  sealCredentialBundle,
  type CredentialKeyring,
} from '../../ports/connector-credential-crypto';
import type { PostgresService, SqlExecutor } from '../postgres/postgres.service';

const UUID_RE = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu;
const ENTITY_TYPE = 'connector-credential';

interface ConnectorCredentialRow {
  workspace_id: string;
  connection_id: string;
  connector_id: string;
  auth_strategy: ConnectorAuthStrategy;
  resource_id: string;
  credential_version: number;
  state: ConnectorCredentialState;
  allowed_capabilities: ConnectorCapability[];
  allowed_execution_modes: Exclude<ProviderExecutionMode, 'disabled'>[];
  created_at: Date | string;
  rotated_at: Date | string;
  revoked_at: Date | string | null;
  expires_at: Date | string | null;
  key_id?: string | null;
  algorithm_version?: CredentialAlgorithmVersion | null;
  ciphertext: Buffer | null;
}

function toIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function rowToMetadata(row: ConnectorCredentialRow): ConnectorCredentialMetadata {
  return Object.freeze({
    workspaceId: row.workspace_id,
    connectionId: row.connection_id,
    connectorId: row.connector_id,
    authStrategy: row.auth_strategy,
    resourceId: row.resource_id,
    credentialVersion: row.credential_version,
    state: row.state,
    allowedCapabilities: Object.freeze([...row.allowed_capabilities]),
    allowedExecutionModes: Object.freeze([...row.allowed_execution_modes]),
    createdAt: toIso(row.created_at),
    rotatedAt: toIso(row.rotated_at),
    revokedAt: row.revoked_at === null ? null : toIso(row.revoked_at),
    expiresAt: row.expires_at === null ? null : toIso(row.expires_at),
    keyId: row.key_id ?? DEFAULT_CUSTODY_KEY_ID,
    algorithmVersion: row.algorithm_version ?? CREDENTIAL_ALGORITHM_VERSION,
  });
}

/**
 * Durable PostgreSQL-backed CredentialBrokerPort (UIF-C01 / UIF-C02 / §5.3).
 *
 * - Seals credential bundles with AES-256-GCM using a 32-byte key or keyring supplied outside PostgreSQL.
 * - Persists `key_id` and `algorithm_version` so historical rows decrypt cleanly after key rotation.
 * - Verifies active admin membership and active source_connection inside the write transaction.
 * - Appends secret-free audit records to `audit_record` atomically with every mutation (I-05 / QA-35).
 */
export class PgCredentialBroker implements CredentialBrokerPort {
  readonly #keyring: CredentialKeyring;

  constructor(
    private readonly db: PostgresService,
    keyOrRingOrEnv: Buffer | CredentialKeyring | NodeJS.ProcessEnv = process.env,
    private readonly now: () => Date = () => new Date(),
  ) {
    this.#keyring = resolveCustodyKeyringInput(keyOrRingOrEnv, { allowEphemeralTestFallback: false });
  }

  async store(ctx: AuthContext, input: CredentialBrokerStoreInput): Promise<ConnectorCredentialMetadata> {
    this.assertAdminContext(ctx, input.workspaceId);
    if (!UUID_RE.test(input.connectionId)) throw new CredentialBrokerError('CREDENTIAL_SCOPE_MISMATCH', 403);

    return this.db.withTransaction(async (tx) => {
      await this.requireActiveAdmin(tx, ctx);
      await this.requireActiveSource(tx, input.workspaceId, input.connectionId, input.resourceId);

      const existingRes = await tx.query<ConnectorCredentialRow>(
        `SELECT * FROM connector_credential
          WHERE workspace_id = $1 AND connection_id = $2::uuid
          FOR UPDATE`,
        [input.workspaceId, input.connectionId],
      );
      const existing = existingRes.rows[0];
      const timestamp = this.now().toISOString();
      const nextVersion = existing ? existing.credential_version + 1 : 1;
      const createdAt = existing ? toIso(existing.created_at) : timestamp;

      const metadata: ConnectorCredentialMetadata = Object.freeze({
        workspaceId: input.workspaceId,
        connectionId: input.connectionId,
        connectorId: input.connectorId,
        authStrategy: input.bundle.strategy,
        resourceId: input.resourceId,
        credentialVersion: nextVersion,
        state: 'active',
        allowedCapabilities: Object.freeze([...input.allowedCapabilities]),
        allowedExecutionModes: Object.freeze([...input.allowedExecutionModes]),
        createdAt,
        rotatedAt: timestamp,
        revokedAt: null,
        expiresAt: input.expiresAt ?? null,
        keyId: this.#keyring.activeKeyId,
        algorithmVersion: CREDENTIAL_ALGORITHM_VERSION,
      });

      const sealed = sealCredentialBundle(this.#keyring, metadata, input.bundle);

      if (existing) {
        const updated = await tx.query<ConnectorCredentialRow>(
          `UPDATE connector_credential
              SET connector_id = $3,
                  auth_strategy = $4,
                  resource_id = $5,
                  credential_version = $6,
                  state = 'active',
                  allowed_capabilities = $7::text[],
                  allowed_execution_modes = $8::text[],
                  rotated_at = $9::timestamptz,
                  revoked_at = NULL,
                  expires_at = $10::timestamptz,
                  key_id = $11,
                  algorithm_version = $12,
                  ciphertext = $13
            WHERE workspace_id = $1 AND connection_id = $2::uuid AND credential_version = $14
            RETURNING *`,
          [
            metadata.workspaceId,
            metadata.connectionId,
            metadata.connectorId,
            metadata.authStrategy,
            metadata.resourceId,
            metadata.credentialVersion,
            [...metadata.allowedCapabilities],
            [...metadata.allowedExecutionModes],
            metadata.rotatedAt,
            metadata.expiresAt,
            metadata.keyId,
            metadata.algorithmVersion,
            sealed,
            existing.credential_version,
          ],
        );
        if (!updated.rowCount) throw new CredentialBrokerError('CREDENTIAL_VERSION_CONFLICT', 409);
        const saved = rowToMetadata(updated.rows[0]);
        await this.audit(tx, ctx, saved, 'stored');
        return saved;
      }

      const inserted = await tx.query<ConnectorCredentialRow>(
        `INSERT INTO connector_credential (
            workspace_id, connection_id, connector_id, auth_strategy, resource_id,
            credential_version, state, allowed_capabilities, allowed_execution_modes,
            created_at, rotated_at, revoked_at, expires_at, key_id, algorithm_version, ciphertext
          )
          VALUES ($1, $2::uuid, $3, $4, $5, $6, 'active', $7::text[], $8::text[], $9::timestamptz, $10::timestamptz, NULL, $11::timestamptz, $12, $13, $14)
          ON CONFLICT (workspace_id, connection_id) DO NOTHING
          RETURNING *`,
        [
          metadata.workspaceId,
          metadata.connectionId,
          metadata.connectorId,
          metadata.authStrategy,
          metadata.resourceId,
          metadata.credentialVersion,
          [...metadata.allowedCapabilities],
          [...metadata.allowedExecutionModes],
          metadata.createdAt,
          metadata.rotatedAt,
          metadata.expiresAt,
          metadata.keyId,
          metadata.algorithmVersion,
          sealed,
        ],
      );
      if (!inserted.rowCount) throw new CredentialBrokerError('CREDENTIAL_VERSION_CONFLICT', 409);
      const saved = rowToMetadata(inserted.rows[0]);
      await this.audit(tx, ctx, saved, 'stored');
      return saved;
    });
  }

  async rotate(
    ctx: AuthContext,
    connectionId: string,
    bundle: ConnectorCredentialBundle,
    expectedVersion?: number,
  ): Promise<ConnectorCredentialMetadata> {
    this.assertAdminContext(ctx, ctx.workspaceId);
    if (!UUID_RE.test(connectionId)) throw new CredentialBrokerError('CREDENTIAL_NOT_FOUND', 404);

    return this.db.withTransaction(async (tx) => {
      await this.requireActiveAdmin(tx, ctx);

      const existingRes = await tx.query<ConnectorCredentialRow>(
        `SELECT * FROM connector_credential
          WHERE workspace_id = $1 AND connection_id = $2::uuid
          FOR UPDATE`,
        [ctx.workspaceId, connectionId],
      );
      const existing = existingRes.rows[0];
      if (!existing) throw new CredentialBrokerError('CREDENTIAL_NOT_FOUND', 404);
      if (existing.state === 'revoked' || existing.revoked_at !== null) {
        throw new CredentialBrokerError('CREDENTIAL_REVOKED', 403);
      }
      if (expectedVersion !== undefined && existing.credential_version !== expectedVersion) {
        throw new CredentialBrokerError('CREDENTIAL_VERSION_CONFLICT', 409);
      }
      if (existing.auth_strategy !== bundle.strategy) {
        throw new CredentialBrokerError('CREDENTIAL_SCOPE_MISMATCH', 403);
      }

      await this.requireActiveSource(tx, ctx.workspaceId, connectionId, existing.resource_id);

      const timestamp = this.now().toISOString();
      const priorMeta = rowToMetadata(existing);
      const nextMeta: ConnectorCredentialMetadata = Object.freeze({
        ...priorMeta,
        credentialVersion: existing.credential_version + 1,
        state: 'active',
        rotatedAt: timestamp,
        keyId: this.#keyring.activeKeyId,
        algorithmVersion: CREDENTIAL_ALGORITHM_VERSION,
      });

      const sealed = sealCredentialBundle(this.#keyring, nextMeta, bundle);

      const updated = await tx.query<ConnectorCredentialRow>(
        `UPDATE connector_credential
            SET credential_version = $3,
                state = 'active',
                rotated_at = $4::timestamptz,
                key_id = $5,
                algorithm_version = $6,
                ciphertext = $7
          WHERE workspace_id = $1 AND connection_id = $2::uuid
            AND credential_version = $8 AND revoked_at IS NULL
          RETURNING *`,
        [
          ctx.workspaceId,
          connectionId,
          nextMeta.credentialVersion,
          nextMeta.rotatedAt,
          nextMeta.keyId,
          nextMeta.algorithmVersion,
          sealed,
          existing.credential_version,
        ],
      );
      if (!updated.rowCount) throw new CredentialBrokerError('CREDENTIAL_VERSION_CONFLICT', 409);
      const saved = rowToMetadata(updated.rows[0]);
      await this.audit(tx, ctx, saved, 'rotated');
      return saved;
    });
  }

  async revoke(ctx: AuthContext, connectionId: string): Promise<ConnectorCredentialMetadata> {
    this.assertAdminContext(ctx, ctx.workspaceId);
    if (!UUID_RE.test(connectionId)) throw new CredentialBrokerError('CREDENTIAL_NOT_FOUND', 404);

    return this.db.withTransaction(async (tx) => {
      await this.requireActiveAdmin(tx, ctx);

      const existingRes = await tx.query<ConnectorCredentialRow>(
        `SELECT * FROM connector_credential
          WHERE workspace_id = $1 AND connection_id = $2::uuid
          FOR UPDATE`,
        [ctx.workspaceId, connectionId],
      );
      const existing = existingRes.rows[0];
      if (!existing) throw new CredentialBrokerError('CREDENTIAL_NOT_FOUND', 404);
      if (existing.state === 'revoked' || existing.revoked_at !== null) {
        return rowToMetadata(existing);
      }

      const timestamp = this.now().toISOString();
      const updated = await tx.query<ConnectorCredentialRow>(
        `UPDATE connector_credential
            SET state = 'revoked',
                revoked_at = $3::timestamptz,
                ciphertext = NULL
          WHERE workspace_id = $1 AND connection_id = $2::uuid AND revoked_at IS NULL
          RETURNING *`,
        [ctx.workspaceId, connectionId, timestamp],
      );
      const saved = rowToMetadata(updated.rows[0]);
      await this.audit(tx, ctx, saved, 'revoked');
      return saved;
    });
  }

  async inspect(ctx: AuthContext, connectionId: string): Promise<ConnectorCredentialMetadata | null> {
    this.assertAdminContext(ctx, ctx.workspaceId);
    if (!UUID_RE.test(connectionId)) return null;

    return this.db.withTransaction(async (tx) => {
      await this.requireActiveAdmin(tx, ctx);
      const result = await tx.query<ConnectorCredentialRow>(
        `SELECT workspace_id, connection_id, connector_id, auth_strategy, resource_id,
                credential_version, state, allowed_capabilities, allowed_execution_modes,
                created_at, rotated_at, revoked_at, expires_at, key_id, algorithm_version,
                NULL::bytea AS ciphertext
           FROM connector_credential
          WHERE workspace_id = $1 AND connection_id = $2::uuid`,
        [ctx.workspaceId, connectionId],
      );
      const row = result.rows[0];
      return row ? rowToMetadata(row) : null;
    });
  }

  async resolve<T extends ConnectorCredentialBundle = ConnectorCredentialBundle>(
    request: CredentialBrokerResolveRequest,
  ): Promise<ResolvedCredentialLease<T>> {
    if (request.connectionStatus !== 'active') throw new CredentialBrokerError('CREDENTIAL_CONNECTION_INACTIVE', 403);
    if (request.executionMode === 'disabled') throw new CredentialBrokerError('CREDENTIAL_EXECUTION_MODE_DENIED', 403);
    if (!UUID_RE.test(request.connectionId)) throw new CredentialBrokerError('CREDENTIAL_NOT_FOUND', 404);

    const row = await this.db.withTransaction(async (tx) => {
      const source = await tx.query<{ status: string; page_id: string }>(
        `SELECT status, page_id FROM source_connection
          WHERE workspace_id = $1 AND id = $2::uuid
          FOR SHARE`,
        [request.workspaceId, request.connectionId],
      );
      const src = source.rows[0];
      if (!src) throw new CredentialBrokerError('CREDENTIAL_NOT_FOUND', 404);
      if (src.status !== 'active') throw new CredentialBrokerError('CREDENTIAL_CONNECTION_INACTIVE', 403);
      if (src.page_id !== request.resourceId) throw new CredentialBrokerError('CREDENTIAL_SCOPE_MISMATCH', 403);

      const credRes = await tx.query<ConnectorCredentialRow>(
        `SELECT * FROM connector_credential
          WHERE workspace_id = $1 AND connection_id = $2::uuid`,
        [request.workspaceId, request.connectionId],
      );
      return credRes.rows[0] ?? null;
    });

    if (!row) throw new CredentialBrokerError('CREDENTIAL_NOT_FOUND', 404);

    const metadata = rowToMetadata(row);
    if (metadata.state === 'revoked' || metadata.revokedAt !== null || row.ciphertext === null) {
      throw new CredentialBrokerError('CREDENTIAL_REVOKED', 403);
    }
    if (metadata.expiresAt !== null && Date.parse(metadata.expiresAt) <= this.now().getTime()) {
      throw new CredentialBrokerError('CREDENTIAL_EXPIRED', 403);
    }
    if (
      metadata.workspaceId !== request.workspaceId ||
      metadata.connectorId !== request.connectorId ||
      metadata.resourceId !== request.resourceId
    ) {
      throw new CredentialBrokerError('CREDENTIAL_SCOPE_MISMATCH', 403);
    }
    if (!metadata.allowedCapabilities.includes(request.capability)) {
      throw new CredentialBrokerError('CREDENTIAL_CAPABILITY_DENIED', 403);
    }
    if (!metadata.allowedExecutionModes.includes(request.executionMode)) {
      throw new CredentialBrokerError('CREDENTIAL_EXECUTION_MODE_DENIED', 403);
    }

    const bundle = openCredentialBundle(this.#keyring, metadata, row.ciphertext) as T;
    return { metadata, bundle };
  }

  private assertAdminContext(ctx: AuthContext, workspaceId: string): void {
    if (!ctx || !ctx.userId || !ctx.workspaceId) throw new CredentialBrokerError('UNAUTHORIZED', 401);
    if (ctx.isDemo || ctx.role !== 'admin' || ctx.workspaceId !== workspaceId) {
      throw new CredentialBrokerError('FORBIDDEN', 403);
    }
  }

  private async requireActiveAdmin(tx: SqlExecutor, actor: AuthContext): Promise<void> {
    const member = await tx.query(
      `SELECT m.id FROM memberships m
         JOIN platform_user u ON u.id = m.user_id
        WHERE m.workspace_id = $1
          AND m.user_id::text = $2
          AND m.base_role = 'admin'
          AND m.status = 'active'
          AND m.revoked_at IS NULL
          AND u.status = 'active'
        FOR SHARE OF m, u`,
      [actor.workspaceId, actor.userId],
    );
    if (!member.rowCount) throw new CredentialBrokerError('FORBIDDEN', 403);
  }

  private async requireActiveSource(
    tx: SqlExecutor,
    workspaceId: string,
    connectionId: string,
    resourceId: string,
  ): Promise<void> {
    const source = await tx.query<{ status: string; page_id: string }>(
      `SELECT status, page_id FROM source_connection
        WHERE workspace_id = $1 AND id = $2::uuid
        FOR SHARE`,
      [workspaceId, connectionId],
    );
    const row = source.rows[0];
    if (!row || row.status !== 'active' || row.page_id !== resourceId) {
      throw new CredentialBrokerError('CREDENTIAL_SCOPE_MISMATCH', 403);
    }
  }

  private async audit(
    tx: SqlExecutor,
    actor: AuthContext,
    metadata: ConnectorCredentialMetadata,
    action: 'stored' | 'rotated' | 'revoked',
  ): Promise<void> {
    const detail = {
      connectionId: metadata.connectionId,
      connectorId: metadata.connectorId,
      authStrategy: metadata.authStrategy,
      resourceId: metadata.resourceId,
      credentialVersion: metadata.credentialVersion,
      state: metadata.state,
      keyId: metadata.keyId,
      algorithmVersion: metadata.algorithmVersion,
    };
    await tx.query(
      `INSERT INTO audit_record (entity_type, entity_id, workspace_id, actor, new_value, event_type)
        VALUES ($1, $2, $3, $4, $5::jsonb, $6)`,
      [
        ENTITY_TYPE,
        metadata.connectionId,
        metadata.workspaceId,
        actor.userId,
        JSON.stringify(detail),
        `connector.credential.${action}`,
      ],
    );
  }
}
