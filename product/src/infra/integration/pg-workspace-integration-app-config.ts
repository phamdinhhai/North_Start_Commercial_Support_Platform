import {
  OAuthFlowError, type OAuthAppFamily, type OAuthAuthorizationStateScope, type OAuthAuthorizationStateSecret,
  type WorkspaceOAuthApp, type WorkspaceOAuthConfigStore,
} from '../../ports/workspace-oauth-config';
import type { AuthContext } from '../../ports/auth';
import {
  openWorkspaceOAuthPayload, resolveCustodyKeyringInput, sealWorkspaceOAuthPayload, type CredentialKeyring,
} from '../../ports/connector-credential-crypto';
import type { PostgresService, SqlExecutor } from '../postgres/postgres.service';

interface EncryptedRow {
  readonly key_id: string;
  readonly ciphertext: Buffer;
}

export class PgWorkspaceIntegrationAppConfig implements WorkspaceOAuthConfigStore {
  private readonly keyring: CredentialKeyring;

  constructor(private readonly db: PostgresService, keyring: NodeJS.ProcessEnv | CredentialKeyring | Buffer = process.env) {
    this.keyring = resolveCustodyKeyringInput(keyring, { allowEphemeralTestFallback: false });
  }

  async get(actor: AuthContext, family: OAuthAppFamily): Promise<WorkspaceOAuthApp | null> {
    return this.db.withTransaction(async (tx) => {
      await this.requireAdmin(tx, actor);
      return this.read(tx, [actor.workspaceId, family]);
    });
  }

  /** Non-secret metadata presence lookup for workspace eligibility projection (Admin/Manager safe). */
  async listConfiguredFamilies(workspaceId: string): Promise<ReadonlySet<OAuthAppFamily>> {
    const result = await this.db.query<{ provider_family: OAuthAppFamily }>(
      'SELECT provider_family FROM workspace_integration_app_config WHERE workspace_id = $1',
      [workspaceId],
    );
    return new Set(result.rows.map((row) => row.provider_family));
  }

  /** Non-secret callback base lookup per configured family (never exposes client secrets or developer tokens). */
  async listConfiguredRedirectBases(workspaceId: string): Promise<ReadonlyMap<OAuthAppFamily, string | undefined>> {
    const result = await this.db.query<EncryptedRow & { provider_family: OAuthAppFamily }>(
      'SELECT provider_family, key_id, ciphertext FROM workspace_integration_app_config WHERE workspace_id = $1',
      [workspaceId],
    );
    const bases = new Map<OAuthAppFamily, string | undefined>();
    for (const row of result.rows) {
      try {
        const opened = openWorkspaceOAuthPayload<WorkspaceOAuthApp>(
          this.keyring,
          ['app', workspaceId, row.provider_family],
          row.key_id,
          row.ciphertext,
        );
        bases.set(row.provider_family, opened.redirectBaseUrl);
      } catch {
        // Skip unreadable row; caller fails closed.
      }
    }
    return bases;
  }

  async put(
    actor: AuthContext, family: OAuthAppFamily, input: Parameters<WorkspaceOAuthConfigStore['put']>[2],
  ): Promise<WorkspaceOAuthApp> {
    const scope = [actor.workspaceId, family] as const;
    return this.db.withTransaction(async (tx) => {
      await this.lockWorkspace(tx, actor);
      const existing = await this.read(tx, scope);
      const clientSecret = input.clientSecret ?? (existing?.clientId === input.clientId ? existing.clientSecret : undefined);
      if (!clientSecret) throw new OAuthFlowError('INPUT_INVALID', 400, 'Client secret is required for this client ID');
      const config: WorkspaceOAuthApp = {
        clientId: input.clientId,
        clientSecret,
        developerToken: input.developerToken ?? existing?.developerToken,
        redirectBaseUrl: input.redirectBaseUrl ?? existing?.redirectBaseUrl,
      };
      const sealed = sealWorkspaceOAuthPayload(this.keyring, ['app', ...scope], config);
      await tx.query(
        `INSERT INTO workspace_integration_app_config (workspace_id, provider_family, key_id, ciphertext)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (workspace_id, provider_family) DO UPDATE
           SET key_id = EXCLUDED.key_id, ciphertext = EXCLUDED.ciphertext, updated_at = now()`,
        [...scope, sealed.keyId, sealed.ciphertext],
      );
      await this.audit(tx, actor, family, existing ? 'updated' : 'created');
      return config;
    });
  }

  async delete(actor: AuthContext, family: OAuthAppFamily): Promise<void> {
    await this.db.withTransaction(async (tx) => {
      await this.lockWorkspace(tx, actor);
      const result = await tx.query(
        'DELETE FROM workspace_integration_app_config WHERE workspace_id = $1 AND provider_family = $2',
        [actor.workspaceId, family],
      );
      if (result.rowCount) await this.audit(tx, actor, family, 'deleted');
    });
  }

  async storeState(
    actor: AuthContext, scope: OAuthAuthorizationStateScope, secret: OAuthAuthorizationStateSecret, ttlMs: number,
  ): Promise<void> {
    await this.db.withTransaction(async (tx) => {
      this.assertStateScope(actor, scope);
      await this.lockWorkspace(tx, actor);
      const sealed = sealWorkspaceOAuthPayload(this.keyring, this.stateAad(scope), secret);
      await tx.query('DELETE FROM oauth_mcp_pending_state WHERE workspace_id = $1 AND expires_at <= now()', [scope.workspaceId]);
      const result = await tx.query(
        `INSERT INTO oauth_mcp_pending_state
           (state_hash, workspace_id, actor_user_id, connector_id, key_id, ciphertext, expires_at)
         SELECT $1, $2, $3, $4, $5, $6, now() + $7::int * interval '1 millisecond'
         WHERE (SELECT count(*) FROM oauth_mcp_pending_state
                 WHERE workspace_id = $2 AND consumed_at IS NULL AND expires_at > now()) < 500`,
        [scope.stateHash, scope.workspaceId, scope.userId, scope.connectorId, sealed.keyId, sealed.ciphertext, ttlMs],
      );
      if (!result.rowCount) throw new OAuthFlowError('OAUTH_CUSTODY_UNAVAILABLE', 503, 'Too many pending OAuth authorizations');
    });
  }

  async consumeState(actor: AuthContext, scope: OAuthAuthorizationStateScope): Promise<OAuthAuthorizationStateSecret> {
    return this.db.withTransaction(async (tx) => {
      this.assertStateScope(actor, scope);
      await this.requireAdmin(tx, actor);
      const values = [scope.stateHash, scope.workspaceId, scope.userId, scope.connectorId];
      const result = await tx.query<EncryptedRow>(
        `WITH pending AS (
           SELECT state_hash, key_id, ciphertext FROM oauth_mcp_pending_state
            WHERE state_hash = $1 AND workspace_id = $2 AND actor_user_id = $3 AND connector_id = $4
              AND consumed_at IS NULL AND expires_at > clock_timestamp()
            FOR UPDATE
         )
         UPDATE oauth_mcp_pending_state state SET consumed_at = clock_timestamp(), ciphertext = NULL
           FROM pending WHERE state.state_hash = pending.state_hash
         RETURNING pending.key_id, pending.ciphertext`,
        values,
      );
      const row = result.rows[0];
      if (!row) {
        const pending = await tx.query<{ consumed: boolean; expired: boolean }>(
          `SELECT consumed_at IS NOT NULL AS consumed, expires_at <= now() AS expired
             FROM oauth_mcp_pending_state
            WHERE state_hash = $1 AND workspace_id = $2 AND actor_user_id = $3 AND connector_id = $4`,
          values,
        );
        if (pending.rows[0]?.consumed) throw new OAuthFlowError('OAUTH_STATE_REPLAYED', 400, 'OAuth state already used');
        if (pending.rows[0]?.expired) throw new OAuthFlowError('OAUTH_STATE_EXPIRED', 400, 'OAuth state expired');
        throw new OAuthFlowError('OAUTH_STATE_INVALID', 400, 'OAuth state is unknown or invalid');
      }
      return openWorkspaceOAuthPayload(this.keyring, this.stateAad(scope), row.key_id, row.ciphertext);
    });
  }

  private assertStateScope(actor: AuthContext, scope: OAuthAuthorizationStateScope): void {
    if (actor.workspaceId !== scope.workspaceId || actor.userId !== scope.userId) {
      throw new OAuthFlowError('OAUTH_STATE_MISMATCH', 403, 'OAuth state scope mismatch');
    }
  }

  private stateAad(scope: OAuthAuthorizationStateScope): string[] {
    return ['state', scope.stateHash, scope.workspaceId, scope.userId, scope.connectorId];
  }

  private async read(tx: SqlExecutor, scope: readonly [string, OAuthAppFamily]): Promise<WorkspaceOAuthApp | null> {
    const result = await tx.query<EncryptedRow>(
      'SELECT key_id, ciphertext FROM workspace_integration_app_config WHERE workspace_id = $1 AND provider_family = $2',
      [...scope],
    );
    const row = result.rows[0];
    return row ? openWorkspaceOAuthPayload(this.keyring, ['app', ...scope], row.key_id, row.ciphertext) : null;
  }

  private async lockWorkspace(tx: SqlExecutor, actor: AuthContext): Promise<void> {
    await this.requireAdmin(tx, actor);
    // Serialize insert and read-modify-write even while a config row is absent.
    await tx.query('SELECT id FROM workspace WHERE id = $1 FOR NO KEY UPDATE', [actor.workspaceId]);
  }

  private async requireAdmin(tx: SqlExecutor, actor: AuthContext): Promise<void> {
    if (actor.isDemo || actor.role !== 'admin') throw new OAuthFlowError('FORBIDDEN', 403, 'Workspace admin role required');
    const result = await tx.query(
      `SELECT m.id FROM memberships m JOIN platform_user u ON u.id = m.user_id
        WHERE m.workspace_id = $1 AND m.user_id::text = $2 AND m.base_role = 'admin'
          AND m.status = 'active' AND m.revoked_at IS NULL AND u.status = 'active'
        FOR SHARE OF m, u`,
      [actor.workspaceId, actor.userId],
    );
    if (!result.rowCount) throw new OAuthFlowError('FORBIDDEN', 403, 'Active workspace admin membership required');
  }

  private async audit(tx: SqlExecutor, actor: AuthContext, family: OAuthAppFamily, event: 'created' | 'updated' | 'deleted'): Promise<void> {
    await tx.query(
      `INSERT INTO audit_record (entity_type, entity_id, workspace_id, actor, new_value, event_type)
       VALUES ('workspace_oauth_app_config', $1, $2, $3, $4::jsonb, $5)`,
      [family, actor.workspaceId, actor.userId, JSON.stringify({ providerFamily: family }), `integration.app_config.${event}`],
    );
  }
}
