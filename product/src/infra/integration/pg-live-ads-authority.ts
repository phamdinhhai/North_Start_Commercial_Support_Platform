import type { AuthContext } from '../../ports/auth';
import type { ConnectorAuthStrategy, ConnectorCapability } from '../../ports/connector-credential-bundle';
import type { ProviderExecutionMode } from '../../ports/runtime-policy';
import type { PostgresService, SqlExecutor } from '../postgres/postgres.service';

export const LIVE_ADS_AUTHORITY = Symbol('LIVE_ADS_AUTHORITY');

export type LiveAdsProvider = 'google-ads' | 'meta-ads' | 'tiktok-ads';
export type LiveAdsExecutionMode = Exclude<ProviderExecutionMode, 'disabled'>;
export type LiveAdsBindingStatus = 'active' | 'revoked';
export type LiveAdsAuthorityErrorCode =
  | 'UNAUTHORIZED' | 'FORBIDDEN' | 'INPUT_INVALID'
  | 'BINDING_SCOPE_MISMATCH' | 'CREDENTIAL_INVALID' | 'BINDING_NOT_FOUND';

const UUID_RE = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu;
const ALLOWED_PROVIDERS: ReadonlySet<string> = new Set<LiveAdsProvider>(['google-ads', 'meta-ads', 'tiktok-ads']);
const ALLOWED_AUTH_STRATEGIES: ReadonlySet<string> = new Set<ConnectorAuthStrategy>([
  'oauth2-bundle', 'service-account', 'system-user-token', 'mcp-token',
]);
const ALLOWED_EXECUTION_MODES: ReadonlySet<string> = new Set<LiveAdsExecutionMode>(['synthetic', 'live']);
const ENTITY_TYPE = 'live-ads-provider-binding';

export class LiveAdsAuthorityError extends Error {
  constructor(readonly code: LiveAdsAuthorityErrorCode, readonly status: number, message?: string) {
    super(message ?? code);
    this.name = 'LiveAdsAuthorityError';
  }
}

export interface BindReportingAccountInput {
  readonly connectionId: string;
  readonly provider: LiveAdsProvider;
  readonly connectorId: string;
  readonly accountScope: string;
  readonly credentialVersion: number;
  readonly executionMode: LiveAdsExecutionMode;
}

export interface LiveAdsReportingBinding {
  readonly workspaceId: string;
  readonly connectionId: string;
  readonly provider: LiveAdsProvider;
  readonly connectorId: string;
  readonly accountId: string;
  readonly credentialVersion: number;
  readonly executionMode: LiveAdsExecutionMode;
  readonly purpose: 'acquisition-reporting';
  readonly status: LiveAdsBindingStatus;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly revokedAt: string | null;
}

export interface ResolvedLiveAdsReportingBinding {
  readonly provider: LiveAdsProvider;
  readonly connectorId: string;
  readonly accountId: string;
  readonly credentialVersion: number;
  readonly executionMode: LiveAdsExecutionMode;
  readonly purpose: 'acquisition-reporting';
}

interface SourceConnectionRow { provider: string; route: string; page_id: string; status: string; }
interface CredentialRow {
  connector_id: string; auth_strategy: string; resource_id: string; credential_version: number;
  state: string; allowed_capabilities: ConnectorCapability[];
  allowed_execution_modes: LiveAdsExecutionMode[]; revoked_at: Date | string | null; expires_at: Date | string | null;
}
interface BindingRow {
  workspace_id: string; connection_id: string; provider: LiveAdsProvider; connector_id: string;
  purpose: 'acquisition-reporting'; account_scope: string; credential_version: number;
  execution_mode: LiveAdsExecutionMode; status: LiveAdsBindingStatus;
  created_at: Date | string; updated_at: Date | string; revoked_at: Date | string | null;
}
interface ResolvedRow {
  provider: LiveAdsProvider; connectorId: string; accountId: string;
  credentialVersion: number | string; executionMode: LiveAdsExecutionMode; purpose: 'acquisition-reporting';
}

const toIso = (value: Date | string): string => (value instanceof Date ? value.toISOString() : new Date(value).toISOString());
const isPostgresService = (exec: SqlExecutor | PostgresService): exec is PostgresService =>
  typeof (exec as PostgresService).withTransaction === 'function';
const routeMatchesMode = (provider: LiveAdsProvider, route: string, mode: LiveAdsExecutionMode): boolean =>
  mode === 'live' ? route === `${provider}-live` : route === `${provider}-reporting` || route === `${provider}-synthetic`;

function rowToBinding(row: BindingRow): LiveAdsReportingBinding {
  return Object.freeze({
    workspaceId: row.workspace_id, connectionId: row.connection_id, provider: row.provider,
    connectorId: row.connector_id, accountId: row.account_scope, credentialVersion: Number(row.credential_version),
    executionMode: row.execution_mode, purpose: 'acquisition-reporting', status: row.status,
    createdAt: toIso(row.created_at), updatedAt: toIso(row.updated_at),
    revokedAt: row.revoked_at === null ? null : toIso(row.revoked_at),
  });
}

/**
 * Canonical live Ads reporting authority (migration 043, §5.2–5.3).
 * Binds Ads reporting accounts strictly against durable `connector_credential`
 * custody without ever storing live credentials inside `synthetic_provider_credential`.
 */
export class PgLiveAdsAuthority {
  constructor(private readonly db: PostgresService, private readonly now: () => Date = () => new Date()) {}

  async bindReportingAccount(
    txOrDb: SqlExecutor | PostgresService | null,
    ctx: AuthContext,
    input: BindReportingAccountInput,
  ): Promise<LiveAdsReportingBinding> {
    this.assertAdminContext(ctx);
    const v = this.validateBindInput(input);
    const target = txOrDb ?? this.db;
    const run = async (tx: SqlExecutor): Promise<LiveAdsReportingBinding> => {
      const src = (await tx.query<SourceConnectionRow>(
        'SELECT provider, route, page_id, status FROM source_connection WHERE workspace_id = $1 AND id = $2::uuid FOR SHARE',
        [ctx.workspaceId, v.connectionId],
      )).rows[0];
      if (!src || src.status !== 'active' || src.provider !== v.provider || src.page_id !== v.accountScope || !routeMatchesMode(v.provider, src.route, v.executionMode)) {
        throw new LiveAdsAuthorityError('BINDING_SCOPE_MISMATCH', 403, 'Active Ads source connection scope mismatch');
      }

      const cred = (await tx.query<CredentialRow>(
        `SELECT connector_id, auth_strategy, resource_id, credential_version, state,
                allowed_capabilities, allowed_execution_modes, revoked_at, expires_at
           FROM connector_credential WHERE workspace_id = $1 AND connection_id = $2::uuid FOR SHARE`,
        [ctx.workspaceId, v.connectionId],
      )).rows[0];
      const nowDate = this.now();
      const expired = cred?.expires_at != null && Date.parse(toIso(cred.expires_at)) <= nowDate.getTime();
      if (
        !cred || cred.state !== 'active' || cred.revoked_at !== null || expired ||
        cred.connector_id !== v.connectorId || cred.resource_id !== v.accountScope ||
        Number(cred.credential_version) !== v.credentialVersion || !ALLOWED_AUTH_STRATEGIES.has(cred.auth_strategy) ||
        !Array.isArray(cred.allowed_capabilities) || !cred.allowed_capabilities.includes('read') ||
        !Array.isArray(cred.allowed_execution_modes) || !cred.allowed_execution_modes.includes(v.executionMode)
      ) {
        throw new LiveAdsAuthorityError('CREDENTIAL_INVALID', 403, 'Active read-capable Ads connector credential required');
      }

      const ts = nowDate.toISOString();
      const upserted = await tx.query<BindingRow>(
        `INSERT INTO live_ads_provider_binding (
            workspace_id, connection_id, provider, connector_id, purpose,
            account_scope, credential_version, execution_mode, status, created_at, updated_at, revoked_at
          ) VALUES ($1, $2::uuid, $3, $4, 'acquisition-reporting', $5, $6, $7, 'active', $8::timestamptz, $8::timestamptz, NULL)
          ON CONFLICT (workspace_id, connection_id) DO UPDATE
            SET provider = EXCLUDED.provider, connector_id = EXCLUDED.connector_id,
                account_scope = EXCLUDED.account_scope, credential_version = EXCLUDED.credential_version,
                execution_mode = EXCLUDED.execution_mode, status = 'active',
                updated_at = EXCLUDED.updated_at, revoked_at = NULL
          RETURNING *`,
        [ctx.workspaceId, v.connectionId, v.provider, v.connectorId, v.accountScope, v.credentialVersion, v.executionMode, ts],
      );
      const binding = rowToBinding(upserted.rows[0]!);
      await this.appendAudit(tx, ctx, binding, 'ads.live_binding.active');
      return binding;
    };
    return isPostgresService(target) ? target.withTransaction(run) : run(target);
  }

  async revokeBinding(ctx: AuthContext, connectionId: string, txOrDb?: SqlExecutor | PostgresService): Promise<LiveAdsReportingBinding> {
    this.assertAdminContext(ctx);
    if (typeof connectionId !== 'string' || !UUID_RE.test(connectionId)) {
      throw new LiveAdsAuthorityError('INPUT_INVALID', 400, 'connectionId must be a valid UUID');
    }
    const target = txOrDb ?? this.db;
    const run = async (tx: SqlExecutor): Promise<LiveAdsReportingBinding> => {
      const ts = this.now().toISOString();
      const updated = await tx.query<BindingRow>(
        `UPDATE live_ads_provider_binding
            SET status = 'revoked', revoked_at = COALESCE(revoked_at, $3::timestamptz), updated_at = $3::timestamptz
          WHERE workspace_id = $1 AND connection_id = $2::uuid RETURNING *`,
        [ctx.workspaceId, connectionId, ts],
      );
      const row = updated.rows[0];
      if (!row) throw new LiveAdsAuthorityError('BINDING_NOT_FOUND', 404, 'Live Ads binding not found');
      const binding = rowToBinding(row);
      await this.appendAudit(tx, ctx, binding, 'ads.live_binding.revoked');
      return binding;
    };
    return isPostgresService(target) ? target.withTransaction(run) : run(target);
  }

  async resolveReportingBinding(workspaceId: string, connectionId: string): Promise<ResolvedLiveAdsReportingBinding | null> {
    if (!workspaceId || typeof connectionId !== 'string' || !UUID_RE.test(connectionId)) return null;
    const result = await this.db.query<ResolvedRow>(
      `SELECT b.provider, b.connector_id AS "connectorId", b.account_scope AS "accountId",
              b.credential_version AS "credentialVersion", b.execution_mode AS "executionMode", b.purpose
         FROM live_ads_provider_binding b
         JOIN source_connection c
           ON c.workspace_id = b.workspace_id AND c.id = b.connection_id
          AND c.provider = b.provider AND c.page_id = b.account_scope AND c.status = 'active'
          AND ((b.execution_mode = 'live' AND c.route = b.provider || '-live')
            OR (b.execution_mode = 'synthetic' AND c.route IN (b.provider || '-reporting', b.provider || '-synthetic')))
         JOIN connector_credential v
           ON v.workspace_id = b.workspace_id AND v.connection_id = b.connection_id
          AND v.connector_id = b.connector_id AND v.resource_id = b.account_scope
          AND v.credential_version = b.credential_version AND v.state = 'active'
          AND v.revoked_at IS NULL AND (v.expires_at IS NULL OR v.expires_at > clock_timestamp())
          AND v.auth_strategy IN ('oauth2-bundle', 'service-account', 'system-user-token', 'mcp-token')
          AND 'read' = ANY(v.allowed_capabilities) AND b.execution_mode = ANY(v.allowed_execution_modes)
        WHERE b.workspace_id = $1 AND b.connection_id = $2::uuid
          AND b.purpose = 'acquisition-reporting' AND b.status = 'active' AND b.revoked_at IS NULL`,
      [workspaceId, connectionId],
    );
    if (result.rows.length !== 1) return null;
    const row = result.rows[0]!;
    return Object.freeze({
      provider: row.provider, connectorId: row.connectorId, accountId: row.accountId,
      credentialVersion: Number(row.credentialVersion), executionMode: row.executionMode, purpose: 'acquisition-reporting',
    });
  }

  private assertAdminContext(ctx: AuthContext): void {
    if (!ctx?.workspaceId || !ctx.userId) throw new LiveAdsAuthorityError('UNAUTHORIZED', 401);
    if (ctx.isDemo || ctx.role !== 'admin') throw new LiveAdsAuthorityError('FORBIDDEN', 403);
  }

  private validateBindInput(input: BindReportingAccountInput): BindReportingAccountInput {
    if (!input || typeof input !== 'object') throw new LiveAdsAuthorityError('INPUT_INVALID', 400, 'Binding input required');
    if (typeof input.connectionId !== 'string' || !UUID_RE.test(input.connectionId)) throw new LiveAdsAuthorityError('INPUT_INVALID', 400, 'connectionId must be a valid UUID');
    if (!ALLOWED_PROVIDERS.has(input.provider)) throw new LiveAdsAuthorityError('INPUT_INVALID', 400, 'Invalid Ads provider');
    const connectorId = typeof input.connectorId === 'string' ? input.connectorId.trim() : '';
    if (!connectorId || connectorId.length > 128 || /[\x00-\x1f\x7f]/.test(connectorId)) throw new LiveAdsAuthorityError('INPUT_INVALID', 400, 'Invalid connectorId');
    const accountScope = typeof input.accountScope === 'string' ? input.accountScope.trim() : '';
    if (!accountScope || accountScope.length > 256 || /[\x00-\x1f\x7f]/.test(accountScope)) throw new LiveAdsAuthorityError('INPUT_INVALID', 400, 'Invalid accountScope');
    if (!Number.isSafeInteger(input.credentialVersion) || input.credentialVersion < 1) throw new LiveAdsAuthorityError('INPUT_INVALID', 400, 'credentialVersion must be a positive integer');
    if (!ALLOWED_EXECUTION_MODES.has(input.executionMode)) throw new LiveAdsAuthorityError('INPUT_INVALID', 400, 'Invalid executionMode');
    return { connectionId: input.connectionId, provider: input.provider, connectorId, accountScope, credentialVersion: input.credentialVersion, executionMode: input.executionMode };
  }

  private async appendAudit(
    tx: SqlExecutor, actor: AuthContext, binding: LiveAdsReportingBinding,
    eventType: 'ads.live_binding.active' | 'ads.live_binding.revoked',
  ): Promise<void> {
    const detail = {
      connectionId: binding.connectionId, provider: binding.provider, connectorId: binding.connectorId,
      accountScope: binding.accountId, credentialVersion: binding.credentialVersion,
      executionMode: binding.executionMode, purpose: binding.purpose, status: binding.status,
    };
    await tx.query(
      'INSERT INTO audit_record (entity_type, entity_id, workspace_id, actor, new_value, event_type) VALUES ($1, $2, $3, $4, $5::jsonb, $6)',
      [ENTITY_TYPE, binding.connectionId, binding.workspaceId, actor.userId, JSON.stringify(detail), eventType],
    );
  }
}
