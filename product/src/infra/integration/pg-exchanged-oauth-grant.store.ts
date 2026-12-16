import type { AuthContext } from '../../ports/auth';
import {
  openWorkspaceOAuthPayload,
  resolveCustodyKeyringInput,
  sealWorkspaceOAuthPayload,
  type CredentialKeyring,
} from '../../ports/connector-credential-crypto';
import type { PostgresService } from '../postgres/postgres.service';
import type {
  ExchangedOAuthGrantPayload,
  ExchangedOAuthGrantRecord,
  ExchangedOAuthGrantStore,
  PersistedGrantSideEffectInput,
} from '../../ports/exchanged-oauth-grant';

const MIN_CLAIM_TTL_MS = 1_000;
const MAX_CLAIM_TTL_MS = 120_000;
const MAX_GRANT_TTL_MS = 30 * 60_000;

type Row = {
  grant_id: string;
  workspace_id: string;
  actor_user_id: string;
  connector_id: string;
  grant_kind: ExchangedOAuthGrantRecord['grantKind'];
  execution_mode: ExchangedOAuthGrantRecord['executionMode'];
  key_id: string;
  ciphertext: Buffer | null;
  version: number;
  status: ExchangedOAuthGrantRecord['status'];
  claim_generation: number;
  activation_phase: ExchangedOAuthGrantRecord['activationPhase'];
  persisted_connection_id: string | null;
  persisted_credential_version: number | null;
  persisted_resource_id: string | null;
  expires_at: string;
  token_expires_at: string | null;
  claim_token: string | null;
  claim_expires_at: string | null;
  activation_result_ref: string | null;
};

export class PgExchangedOAuthGrantStore implements ExchangedOAuthGrantStore {
  readonly durability = 'postgres_encrypted' as const;
  private readonly keyring: CredentialKeyring;

  constructor(
    private readonly db: PostgresService,
    keyring: NodeJS.ProcessEnv | CredentialKeyring | Buffer = process.env,
  ) {
    this.keyring = resolveCustodyKeyringInput(keyring, { allowEphemeralTestFallback: false });
  }

  async create(input: Parameters<ExchangedOAuthGrantStore['create']>[0]): Promise<ExchangedOAuthGrantRecord> {
    const expiresMs = Date.parse(input.expiresAt);
    const nowMs = Date.now();
    if (!Number.isFinite(expiresMs) || expiresMs <= nowMs || expiresMs - nowMs > MAX_GRANT_TTL_MS) {
      throw new Error('OAUTH_GRANT_TTL_INVALID');
    }
    const sealed = sealWorkspaceOAuthPayload(
      this.keyring,
      this.aad(input.grantId, input.actor.workspaceId, input.actor.userId, input.connectorId),
      input.payload,
    );
    const result = await this.db.query<Row>(
      `INSERT INTO oauth_exchanged_grant
         (grant_id, workspace_id, actor_user_id, connector_id, grant_kind, execution_mode, key_id, ciphertext, status, expires_at, token_expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'pending', $9::timestamptz, $10::timestamptz)
       RETURNING *`,
      [
        input.grantId,
        input.actor.workspaceId,
        input.actor.userId,
        input.connectorId,
        input.grantKind,
        input.executionMode,
        sealed.keyId,
        sealed.ciphertext,
        input.expiresAt,
        input.tokenExpiresAt,
      ],
    );
    return this.toPublicRecord(result.rows[0]);
  }

  async lookup(actor: AuthContext, grantId: string): Promise<ExchangedOAuthGrantRecord | null> {
    const result = await this.db.query<Row>(
      `SELECT * FROM oauth_exchanged_grant
       WHERE grant_id = $1 AND workspace_id = $2 AND actor_user_id = $3
         AND status IN ('pending', 'claimed') AND expires_at > clock_timestamp()`,
      [grantId, actor.workspaceId, actor.userId],
    );
    return result.rows[0] ? this.toPublicRecord(result.rows[0]) : null;
  }

  async openPayload(actor: AuthContext, grantId: string): Promise<ExchangedOAuthGrantPayload> {
    const result = await this.db.query<Row>(
      `SELECT * FROM oauth_exchanged_grant
       WHERE grant_id = $1 AND workspace_id = $2 AND actor_user_id = $3
         AND expires_at > clock_timestamp() AND status = 'pending' AND activation_phase = 'none'`,
      [grantId, actor.workspaceId, actor.userId],
    );
    const row = result.rows[0];
    if (!row) throw new Error('OAUTH_GRANT_NOT_FOUND');
    if (!row.ciphertext) throw new Error('OAUTH_GRANT_PAYLOAD_UNAVAILABLE');
    return openWorkspaceOAuthPayload<ExchangedOAuthGrantPayload>(
      this.keyring,
      this.aad(grantId, actor.workspaceId, actor.userId, row.connector_id),
      row.key_id,
      row.ciphertext,
    );
  }

  async openClaimedPayload(
    actor: AuthContext,
    grantId: string,
    claimToken: string,
  ): Promise<ExchangedOAuthGrantPayload> {
    const result = await this.db.query<Row>(
      `SELECT * FROM oauth_exchanged_grant
       WHERE grant_id = $1 AND workspace_id = $2 AND actor_user_id = $3
         AND status = 'claimed' AND claim_token = $4
         AND claim_expires_at > clock_timestamp() AND expires_at > clock_timestamp()`,
      [grantId, actor.workspaceId, actor.userId, claimToken],
    );
    const row = result.rows[0];
    if (!row) throw new Error('OAUTH_GRANT_CLAIM_CONFLICT');
    if (!row.ciphertext) throw new Error('OAUTH_GRANT_PAYLOAD_UNAVAILABLE');
    return openWorkspaceOAuthPayload<ExchangedOAuthGrantPayload>(
      this.keyring,
      this.aad(grantId, actor.workspaceId, actor.userId, row.connector_id),
      row.key_id,
      row.ciphertext,
    );
  }

  async updateDiscovery(
    actor: AuthContext,
    grantId: string,
    resources: readonly Record<string, unknown>[],
    providerConfigPatch?: Record<string, unknown>,
  ): Promise<ExchangedOAuthGrantRecord> {
    return this.db.withTransaction(async (tx) => {
      const current = await tx.query<Row>(
        `SELECT * FROM oauth_exchanged_grant
         WHERE grant_id = $1 AND workspace_id = $2 AND actor_user_id = $3
           AND status IN ('pending', 'claimed') AND activation_phase IN ('none', 'claimed')
           AND expires_at > clock_timestamp()
         FOR UPDATE`,
        [grantId, actor.workspaceId, actor.userId],
      );
      const row = current.rows[0];
      if (!row) throw new Error('OAUTH_GRANT_NOT_MUTABLE');
      if (!row.ciphertext) throw new Error('OAUTH_GRANT_PAYLOAD_UNAVAILABLE');
      const aad = this.aad(grantId, actor.workspaceId, actor.userId, row.connector_id);
      const payload = openWorkspaceOAuthPayload<ExchangedOAuthGrantPayload>(
        this.keyring,
        aad,
        row.key_id,
        row.ciphertext,
      );
      const nextPayload: ExchangedOAuthGrantPayload = {
        ...payload,
        discoveredResources: resources,
        ...(providerConfigPatch ? { providerConfig: { ...(payload.providerConfig ?? {}), ...providerConfigPatch } } : {}),
      };
      const sealed = sealWorkspaceOAuthPayload(this.keyring, aad, nextPayload);
      const updated = await tx.query<Row>(
        `UPDATE oauth_exchanged_grant
         SET key_id = $4, ciphertext = $5, version = version + 1, updated_at = clock_timestamp()
         WHERE grant_id = $1 AND workspace_id = $2 AND actor_user_id = $3
           AND status IN ('pending', 'claimed') AND activation_phase IN ('none', 'claimed')
           AND expires_at > clock_timestamp()
         RETURNING *`,
        [grantId, actor.workspaceId, actor.userId, sealed.keyId, sealed.ciphertext],
      );
      if (!updated.rows[0]) throw new Error('OAUTH_GRANT_NOT_MUTABLE');
      return this.toPublicRecord(updated.rows[0]);
    });
  }

  async claim(
    actor: AuthContext,
    grantId: string,
    claimToken: string,
    ttlMs: number,
  ): Promise<ExchangedOAuthGrantRecord> {
    if (!Number.isInteger(ttlMs) || ttlMs < MIN_CLAIM_TTL_MS || ttlMs > MAX_CLAIM_TTL_MS) {
      throw new Error('OAUTH_GRANT_CLAIM_TTL_INVALID');
    }
    const result = await this.db.query<Row>(
      `UPDATE oauth_exchanged_grant
       SET status = 'claimed',
           claim_token = $4,
           claim_expires_at = clock_timestamp() + $5::int * interval '1 millisecond',
           claim_generation = claim_generation + 1,
           activation_phase = CASE WHEN activation_phase = 'persisted' THEN 'persisted' ELSE 'claimed' END,
           version = version + 1,
           updated_at = clock_timestamp()
       WHERE grant_id = $1 AND workspace_id = $2 AND actor_user_id = $3
         AND expires_at > clock_timestamp()
         AND (status = 'pending' OR (status = 'claimed' AND claim_expires_at <= clock_timestamp()))
       RETURNING *`,
      [grantId, actor.workspaceId, actor.userId, claimToken, ttlMs],
    );
    if (!result.rows[0]) throw new Error('OAUTH_GRANT_CLAIM_CONFLICT');
    return this.toPublicRecord(result.rows[0]);
  }

  async recordPersistedSideEffect(
    actor: AuthContext,
    grantId: string,
    claimToken: string,
    input: PersistedGrantSideEffectInput,
  ): Promise<ExchangedOAuthGrantRecord> {
    const connectionId = input.connectionId.trim();
    const resourceId = input.resourceId.trim();
    if (!connectionId || !resourceId || !Number.isSafeInteger(input.credentialVersion) || input.credentialVersion < 1) {
      throw new Error('OAUTH_GRANT_CHECKPOINT_INVALID');
    }
    const result = await this.db.query<Row>(
      `UPDATE oauth_exchanged_grant
       SET activation_phase = 'persisted',
           persisted_connection_id = $5,
           persisted_credential_version = $6,
           persisted_resource_id = $7,
           version = version + 1,
           updated_at = clock_timestamp()
       WHERE grant_id = $1 AND workspace_id = $2 AND actor_user_id = $3
         AND status = 'claimed' AND claim_token = $4
         AND activation_phase = 'claimed'
         AND claim_expires_at > clock_timestamp() AND expires_at > clock_timestamp()
       RETURNING *`,
      [grantId, actor.workspaceId, actor.userId, claimToken, connectionId, input.credentialVersion, resourceId],
    );
    if (!result.rows[0]) throw new Error('OAUTH_GRANT_CLAIM_CONFLICT');
    return this.toPublicRecord(result.rows[0]);
  }

  async finalize(
    actor: AuthContext,
    grantId: string,
    claimToken: string,
    activationResultRef: string,
  ): Promise<ExchangedOAuthGrantRecord> {
    const result = await this.db.query<Row>(
      `UPDATE oauth_exchanged_grant
       SET status = 'completed',
           activation_phase = 'completed',
           ciphertext = NULL,
           claim_token = NULL,
           claim_expires_at = NULL,
           activation_result_ref = $4,
           version = version + 1,
           updated_at = clock_timestamp()
       WHERE grant_id = $1 AND workspace_id = $2 AND actor_user_id = $3
         AND status = 'claimed' AND claim_token = $5
         AND (persisted_connection_id IS NULL OR persisted_connection_id = $4)
         AND claim_expires_at > clock_timestamp() AND expires_at > clock_timestamp()
       RETURNING *`,
      [grantId, actor.workspaceId, actor.userId, activationResultRef, claimToken],
    );
    if (!result.rows[0]) throw new Error('OAUTH_GRANT_FINALIZE_CONFLICT');
    return this.toPublicRecord(result.rows[0]);
  }

  async release(actor: AuthContext, grantId: string, claimToken: string): Promise<void> {
    await this.db.query(
      `UPDATE oauth_exchanged_grant
       SET status = 'pending',
           claim_token = NULL,
           claim_expires_at = NULL,
           activation_phase = CASE WHEN activation_phase = 'claimed' THEN 'none' ELSE activation_phase END,
           version = version + 1,
           updated_at = clock_timestamp()
       WHERE grant_id = $1 AND workspace_id = $2 AND actor_user_id = $3
         AND status = 'claimed' AND claim_token = $4`,
      [grantId, actor.workspaceId, actor.userId, claimToken],
    );
  }

  async cancel(actor: AuthContext, grantId: string): Promise<ExchangedOAuthGrantRecord> {
    const result = await this.db.query<Row>(
      `UPDATE oauth_exchanged_grant
       SET status = 'cancelled',
           activation_phase = 'cancelled',
           ciphertext = NULL,
           claim_token = NULL,
           claim_expires_at = NULL,
           version = version + 1,
           updated_at = clock_timestamp()
       WHERE grant_id = $1 AND workspace_id = $2 AND actor_user_id = $3
         AND status IN ('pending', 'claimed')
         AND activation_phase IN ('none', 'claimed')
       RETURNING *`,
      [grantId, actor.workspaceId, actor.userId],
    );
    if (!result.rows[0]) {
      const existing = await this.db.query<{ activation_phase: string }>(
        `SELECT activation_phase FROM oauth_exchanged_grant
         WHERE grant_id = $1 AND workspace_id = $2 AND actor_user_id = $3`,
        [grantId, actor.workspaceId, actor.userId],
      );
      if (existing.rows[0]?.activation_phase === 'persisted') {
        throw new Error('OAUTH_GRANT_ALREADY_COMMITTED');
      }
      throw new Error('OAUTH_GRANT_NOT_CANCELLABLE');
    }
    return this.toPublicRecord(result.rows[0]);
  }

  async scrubExpired(): Promise<number> {
    const result = await this.db.query(
      `UPDATE oauth_exchanged_grant
       SET status = 'expired',
           activation_phase = 'expired',
           ciphertext = NULL,
           claim_token = NULL,
           claim_expires_at = NULL,
           version = version + 1,
           updated_at = clock_timestamp()
       WHERE expires_at <= clock_timestamp() AND status IN ('pending', 'claimed')`,
    );
    return result.rowCount ?? 0;
  }

  private aad(grantId: string, workspaceId: string, actorId: string, connectorId: string): string[] {
    return ['oauth-exchanged-grant/v1', grantId, workspaceId, actorId, connectorId];
  }

  private toPublicRecord(row: Row): ExchangedOAuthGrantRecord {
    return {
      grantId: row.grant_id,
      workspaceId: row.workspace_id,
      actorUserId: row.actor_user_id,
      connectorId: row.connector_id,
      grantKind: row.grant_kind,
      executionMode: row.execution_mode,
      version: Number(row.version),
      status: row.status,
      claimGeneration: Number(row.claim_generation ?? 0),
      activationPhase: row.activation_phase ?? 'none',
      persistedConnectionId: row.persisted_connection_id ?? null,
      persistedCredentialVersion:
        row.persisted_credential_version === null || row.persisted_credential_version === undefined
          ? null
          : Number(row.persisted_credential_version),
      persistedResourceId: row.persisted_resource_id ?? null,
      expiresAt: new Date(row.expires_at).toISOString(),
      tokenExpiresAt: row.token_expires_at ? new Date(row.token_expires_at).toISOString() : null,
      claimToken: null,
      claimExpiresAt: row.claim_expires_at ? new Date(row.claim_expires_at).toISOString() : null,
      activationResultRef: row.activation_result_ref,
      payloadAvailable: Boolean(row.ciphertext),
    };
  }
}
