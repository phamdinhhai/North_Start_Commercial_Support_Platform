import { randomUUID } from 'node:crypto';
import type { AuthContext } from '../../ports/auth';
import type { CredentialBrokerPort } from '../../ports/connector-credential-bundle';
import type { ExchangedOAuthGrantStore } from '../../ports/exchanged-oauth-grant';
import { OFFICIAL_MCP_PROFILES, type OfficialMcpConnectorId } from './official-mcp-profiles';

export interface AccountFirstSqlClient {
  query(sql: string, params?: unknown[]): Promise<{ readonly rows: readonly Record<string, unknown>[] }>;
}

export interface AccountFirstSqlExecutor extends AccountFirstSqlClient {
  withTransaction<T>(fn: (tx: AccountFirstSqlClient) => Promise<T>): Promise<T>;
}
import { extractDurableMcpGrantView } from './exchanged-grant-bridge';
import { isEligibleMetaAccount } from './meta-ads-mcp-report';
import { UniversalMcpError, type DiscoveredMcpResource } from './universal-remote-mcp-helpers';
import type { UniversalRemoteMcpService } from './universal-remote-mcp.service';
import type { OAuthAuthorizationFlowService } from './oauth-authorization-flow';

export const ACCOUNT_FIRST_INTEGRATION_SERVICE = Symbol('ACCOUNT_FIRST_INTEGRATION_SERVICE');

export type ParentAccountLifecycleState =
  | 'AUTHENTICATING'
  | 'AUTHENTICATED'
  | 'DISCOVERY_PENDING'
  | 'DISCOVERY_FAILED_RETRYABLE'
  | 'RESOURCE_SELECTION_REQUIRED'
  | 'ACTIVE'
  | 'DEGRADED'
  | 'REFRESH_REQUIRED'
  | 'REAUTHORIZATION_REQUIRED'
  | 'REVOKED';

export interface BulkActivationResourceItem {
  readonly resourceId: string;
  readonly resourceName?: string;
  readonly selectedDatasets?: readonly string[];
  readonly syncWindowDays?: number;
  readonly loginCustomerId?: string;
}

export interface BulkActivationResultItem {
  readonly resourceId: string;
  readonly displayName: string;
  readonly connectionId: string;
  readonly credentialVersion: number;
  readonly status: 'active';
}

export interface BulkActivationFailureItem {
  readonly resourceId: string;
  readonly code: string;
  readonly message: string;
}

export interface BulkGrantActivationResult {
  readonly grantId: string;
  readonly connectorId: string;
  readonly parentAccountId: string;
  readonly activated: readonly BulkActivationResultItem[];
  readonly failed: readonly BulkActivationFailureItem[];
  readonly totalRequested: number;
}

export interface ParentAccountBindingView {
  readonly id: string;
  readonly sourceConnectionId: string;
  readonly connectorId: string;
  readonly resourceId: string;
  readonly resourceType: string;
  readonly displayName: string;
  readonly selectedDatasets: readonly string[];
  readonly syncWindowDays: number;
  readonly status: 'active' | 'paused' | 'revoked' | 'error';
  readonly createdAt: string;
}

export interface ParentAccountSummaryView {
  readonly id: string;
  readonly workspaceId: string;
  readonly providerFamily: string;
  readonly connectorId: string;
  readonly authStrategy: string;
  readonly principalLabel: string;
  readonly lifecycleState: ParentAccountLifecycleState;
  readonly executionMode: 'synthetic' | 'live';
  readonly discoveredCount: number;
  readonly selectedCount: number;
  readonly lastDiscoveredAt: string | null;
  readonly lastSyncedAt: string | null;
  readonly lastErrorCode: string | null;
  readonly bindings: readonly ParentAccountBindingView[];
  readonly createdAt: string;
}

/**
 * §14–§15 Account-First Parent Account & Single-Auth Multi-Resource Activation Service.
 *
 * Enables one authenticated OAuth/MCP grant to activate 1..50 authorized child resource bindings
 * with per-resource validation, idempotency, partial-success reporting, and retryable discovery
 * without ever consuming/destroying the grant after the first resource.
 */
export class AccountFirstIntegrationService {
  constructor(
    private readonly db: AccountFirstSqlExecutor | null,
    private readonly grantStore: ExchangedOAuthGrantStore | null,
    private readonly universalMcp: UniversalRemoteMcpService,
    private readonly oauthFlow: OAuthAuthorizationFlowService,
    private readonly broker: CredentialBrokerPort,
    private readonly now: () => number = () => Date.now(),
  ) {}

  async retryGrantDiscovery(actor: AuthContext, grantId: string): Promise<{
    readonly grantId: string;
    readonly connectorId: string;
    readonly discoveryState: string;
    readonly resources: readonly unknown[];
    readonly lastDiscoveryError: string | null;
  }> {
    const trimmed = grantId.trim();
    if (!trimmed) throw new UniversalMcpError('INPUT_INVALID', 400, 'grantId is required');
    if (this.grantStore) {
      const record = await this.grantStore.lookup(actor, trimmed);
      if (record && record.grantKind === 'mcp-oauth') {
        const payload = await this.grantStore.openPayload(actor, trimmed);
        const view = extractDurableMcpGrantView(record, payload);
        try {
          const discovered = await this.universalMcp.discover(actor, view.connectorId, {
            endpointUrl: view.endpointUrl || undefined,
            authHeaderMode: view.authHeaderMode,
            token: payload.accessToken,
          });
          await this.grantStore.updateDiscovery(
            actor,
            trimmed,
            discovered.resources as unknown as readonly Record<string, unknown>[],
            { discoveryState: 'RESOURCE_SELECTION_REQUIRED', lastDiscoveryError: null },
          );
          return Object.freeze({
            grantId: trimmed,
            connectorId: view.connectorId,
            discoveryState: 'RESOURCE_SELECTION_REQUIRED',
            resources: discovered.resources,
            lastDiscoveryError: null,
          });
        } catch (err) {
          const code = err instanceof UniversalMcpError ? err.code : 'PROVIDER_UNAVAILABLE';
          await this.grantStore.updateDiscovery(
            actor,
            trimmed,
            [],
            { discoveryState: 'DISCOVERY_FAILED_RETRYABLE', lastDiscoveryError: code },
          ).catch(() => undefined);
          throw err;
        }
      }
    }
    if (!this.oauthFlow) {
      throw new UniversalMcpError('OAUTH_GRANT_NOT_FOUND', 404, 'OAuth grant not found');
    }
    const nativeRes = await this.oauthFlow.discoverGrantResources(actor, trimmed);
    return Object.freeze({
      grantId: trimmed,
      connectorId: nativeRes.connectorId,
      discoveryState: 'RESOURCE_SELECTION_REQUIRED',
      resources: nativeRes.resources,
      lastDiscoveryError: null,
    });
  }

  async activateGrantBulk(
    actor: AuthContext,
    grantId: string,
    items: readonly BulkActivationResourceItem[],
    additionalCredentials?: Readonly<Record<string, string>>,
  ): Promise<BulkGrantActivationResult> {
    const trimmed = grantId.trim();
    if (!trimmed) throw new UniversalMcpError('INPUT_INVALID', 400, 'grantId is required');
    if (!Array.isArray(items) || items.length === 0 || items.length > 50) {
      throw new UniversalMcpError('INPUT_INVALID', 400, 'resources must contain 1 to 50 items');
    }

    // Deduplicate requested resourceIds preserving order
    const dedup = new Map<string, BulkActivationResourceItem>();
    for (const item of items) {
      const id = typeof item?.resourceId === 'string' ? item.resourceId.trim() : '';
      if (id && !dedup.has(id)) dedup.set(id, { ...item, resourceId: id });
    }
    const targets = [...dedup.values()];
    if (targets.length === 0) throw new UniversalMcpError('INPUT_INVALID', 400, 'At least one valid resourceId is required');

    if (this.grantStore) {
      const record = await this.grantStore.lookup(actor, trimmed);
      if (record && record.grantKind === 'mcp-oauth') {
        return this.activateMcpGrantBulk(actor, trimmed, record.connectorId as OfficialMcpConnectorId, record.executionMode, targets);
      }
    }

    // Native OAuth grant bulk activation fallback (supports multi-select cleanly!)
    return this.activateNativeGrantBulk(actor, trimmed, targets, additionalCredentials);
  }

  private async activateMcpGrantBulk(
    actor: AuthContext,
    grantId: string,
    connectorId: OfficialMcpConnectorId,
    executionMode: 'synthetic' | 'live',
    targets: readonly BulkActivationResourceItem[],
  ): Promise<BulkGrantActivationResult> {
    const record = await this.grantStore!.lookup(actor, grantId);
    if (!record) throw new UniversalMcpError('OAUTH_GRANT_NOT_FOUND', 404);
    const payload = await this.grantStore!.openPayload(actor, grantId);
    const view = extractDurableMcpGrantView(record, payload);
    const profile = OFFICIAL_MCP_PROFILES[connectorId];
    const parentAccountId = randomUUID();

    const activated: BulkActivationResultItem[] = [];
    const failed: BulkActivationFailureItem[] = [];

    for (const item of targets) {
      try {
        const matched = view.resources.find((r) =>
          connectorId === 'meta-ads-mcp' ? isEligibleMetaAccount(r, item.resourceId) : r.resourceId === item.resourceId,
        );
        if (!matched) {
          failed.push({ resourceId: item.resourceId, code: 'OAUTH_RESOURCE_NOT_AUTHORIZED', message: 'Resource is not in the authorized discovery list for this grant' });
          continue;
        }
        const connected = await this.universalMcp.connectFromGrantPayload(actor, profile, executionMode, {
          endpointUrl: view.endpointUrl,
          authHeaderMode: view.authHeaderMode,
          token: payload.accessToken,
          resourceId: matched.resourceId,
          resourceName: item.resourceName ?? matched.displayName,
          loginCustomerId: item.loginCustomerId,
          refreshToken: payload.refreshToken ?? null,
          tokenExpiresAt: record.tokenExpiresAt,
          tokenEndpoint: view.tokenEndpoint,
          oauthClientId: view.oauthClientId,
          oauthClientSecret: view.oauthClientSecret,
          grantedScopes: payload.grantedScopes,
          dcrUsed: view.dcrUsed,
          parentAccountId,
          currency: typeof matched.metadata?.currency === 'string' ? matched.metadata.currency : null,
          timezoneName: typeof matched.metadata?.timezoneName === 'string' ? matched.metadata.timezoneName : null,
        });
        activated.push({
          resourceId: connected.resourceId,
          displayName: item.resourceName ?? matched.displayName,
          connectionId: connected.connectionId,
          credentialVersion: connected.credentialVersion,
          status: 'active',
        });
      } catch (err) {
        failed.push({
          resourceId: item.resourceId,
          code: err instanceof UniversalMcpError ? err.code : 'PROVIDER_UNAVAILABLE',
          message: err instanceof Error ? err.message : 'Activation failed',
        });
      }
    }

    if (activated.length > 0) {
      await this.recordParentAccountAndBindings(actor, {
        parentAccountId,
        providerFamily: profile.providerId,
        connectorId,
        authStrategy: 'mcp-oauth2',
        principalLabel: `${profile.displayName} (${activated.length} nguồn)`,
        executionMode,
        endpointUrl: view.endpointUrl,
        discovered: view.resources,
        activated,
        requestedMap: new Map(targets.map((t) => [t.resourceId, t])),
      });
    }

    return Object.freeze({
      grantId,
      connectorId,
      parentAccountId,
      activated: Object.freeze(activated),
      failed: Object.freeze(failed),
      totalRequested: targets.length,
    });
  }

  private async activateNativeGrantBulk(
    actor: AuthContext,
    grantId: string,
    targets: readonly BulkActivationResourceItem[],
    additionalCredentials?: Readonly<Record<string, string>>,
  ): Promise<BulkGrantActivationResult> {
    const parentAccountId = randomUUID();
    const activated: BulkActivationResultItem[] = [];
    const failed: BulkActivationFailureItem[] = [];
    let connectorId = 'unknown';

    if (targets.length === 1) {
      const single = targets[0];
      const res = await this.oauthFlow.activateGrant(actor, grantId, {
        resourceId: single.resourceId,
        ...(additionalCredentials ? { additionalCredentials } : {}),
      });
      connectorId = res.connectorId;
      activated.push({
        resourceId: res.resourceId,
        displayName: single.resourceName ?? res.resourceId,
        connectionId: res.connectionId,
        credentialVersion: res.credentialVersion,
        status: 'active',
      });
    } else if (this.grantStore) {
      const disc = await this.oauthFlow.discoverGrantResources(actor, grantId);
      connectorId = disc.connectorId;
      for (const item of targets) {
        try {
          const res = await this.oauthFlow.activateSingleResourceNonDestructive(actor, grantId, {
            resourceId: item.resourceId,
            ...(additionalCredentials ? { additionalCredentials } : {}),
          });
          activated.push({
            resourceId: res.resourceId,
            displayName: item.resourceName ?? res.resourceId,
            connectionId: res.connectionId,
            credentialVersion: res.credentialVersion,
            status: 'active',
          });
        } catch (err) {
          failed.push({
            resourceId: item.resourceId,
            code: err && typeof err === 'object' && 'code' in err ? String((err as { code: unknown }).code) : 'ACTIVATION_FAILED',
            message: err instanceof Error ? err.message : 'Activation failed',
          });
        }
      }
    }

    return Object.freeze({
      grantId,
      connectorId,
      parentAccountId,
      activated: Object.freeze(activated),
      failed: Object.freeze(failed),
      totalRequested: targets.length,
    });
  }

  private async recordParentAccountAndBindings(
    actor: AuthContext,
    input: {
      readonly parentAccountId: string;
      readonly providerFamily: string;
      readonly connectorId: string;
      readonly authStrategy: string;
      readonly principalLabel: string;
      readonly executionMode: 'synthetic' | 'live';
      readonly endpointUrl: string;
      readonly discovered: readonly DiscoveredMcpResource[];
      readonly activated: readonly BulkActivationResultItem[];
      readonly requestedMap: Map<string, BulkActivationResourceItem>;
    },
  ): Promise<void> {
    if (!this.db) return;
    const nowIso = new Date(this.now()).toISOString();
    await this.db.withTransaction(async (tx) => {
      await tx.query(
        `INSERT INTO integration_parent_account
          (id, workspace_id, provider_family, connector_id, auth_strategy, principal_label,
           lifecycle_state, execution_mode, endpoint_url, last_discovered_at, created_by, created_at, updated_at)
         VALUES ($1::uuid, $2, $3, $4, $5, $6, 'ACTIVE', $7, $8, $9::timestamptz, $10, $9::timestamptz, $9::timestamptz)
         ON CONFLICT (id) DO NOTHING`,
        [
          input.parentAccountId, actor.workspaceId, input.providerFamily, input.connectorId,
          input.authStrategy, input.principalLabel, input.executionMode, input.endpointUrl, nowIso, actor.userId,
        ],
      );
      for (const res of input.discovered) {
        await tx.query(
          `INSERT INTO integration_discovered_resource
            (id, workspace_id, parent_account_id, resource_id, resource_type, display_name,
             parent_org_name, queryable, capabilities_json, metadata_json, discovered_at)
           VALUES ($1::uuid, $2, $3::uuid, $4, $5, $6, $7, $8, $9::jsonb, $10::jsonb, $11::timestamptz)
           ON CONFLICT (workspace_id, parent_account_id, resource_id) DO UPDATE SET
             display_name = EXCLUDED.display_name, queryable = EXCLUDED.queryable, discovered_at = EXCLUDED.discovered_at`,
          [
            randomUUID(), actor.workspaceId, input.parentAccountId, res.resourceId, res.resourceType,
            res.displayName, typeof res.metadata?.businessName === 'string' ? res.metadata.businessName : null,
            res.metadata?.isQueryable !== false, JSON.stringify(['read', 'sync']), JSON.stringify(res.metadata ?? {}), nowIso,
          ],
        );
      }
      for (const act of input.activated) {
        const req = input.requestedMap.get(act.resourceId);
        const datasets = req?.selectedDatasets?.length ? req.selectedDatasets : ['default_readonly'];
        const windowDays = Math.min(365, Math.max(1, req?.syncWindowDays ?? 30));
        await tx.query(
          `INSERT INTO integration_resource_binding
            (id, workspace_id, parent_account_id, source_connection_id, connector_id, resource_id,
             resource_type, display_name, selected_datasets_json, sync_window_days, status, created_by, created_at, updated_at)
           VALUES ($1::uuid, $2, $3::uuid, $4::uuid, $5, $6, $7, $8, $9::jsonb, $10, 'active', $11, $12::timestamptz, $12::timestamptz)
           ON CONFLICT (workspace_id, parent_account_id, resource_id) DO UPDATE SET
             source_connection_id = EXCLUDED.source_connection_id, status = 'active', updated_at = EXCLUDED.updated_at`,
          [
            randomUUID(), actor.workspaceId, input.parentAccountId, act.connectionId, input.connectorId,
            act.resourceId, input.discovered.find((d) => d.resourceId === act.resourceId)?.resourceType ?? 'resource',
            act.displayName, JSON.stringify(datasets), windowDays, actor.userId, nowIso,
          ],
        );
      }
    }).catch((err) => {
      console.warn(JSON.stringify({ event: 'account_first.persist_warning', error: err instanceof Error ? err.message : 'unknown' }));
    });
  }

  async listAccounts(actor: AuthContext): Promise<{ readonly items: readonly ParentAccountSummaryView[] }> {
    if (!this.db) return Object.freeze({ items: Object.freeze([]) });
    const accountsRes = await this.db.query(
      `SELECT a.*,
         (SELECT count(*)::int FROM integration_discovered_resource d WHERE d.workspace_id = a.workspace_id AND d.parent_account_id = a.id) AS discovered_count
       FROM integration_parent_account a
       WHERE a.workspace_id = $1
       ORDER BY a.created_at DESC
       LIMIT 100`,
      [actor.workspaceId],
    ).catch(() => ({ rows: [] as readonly Record<string, unknown>[] }));

    const bindingsRes = await this.db.query(
      `SELECT * FROM integration_resource_binding WHERE workspace_id = $1 ORDER BY created_at DESC LIMIT 500`,
      [actor.workspaceId],
    ).catch(() => ({ rows: [] as readonly Record<string, unknown>[] }));

    const bindingsByAccount = new Map<string, ParentAccountBindingView[]>();
    for (const row of bindingsRes.rows) {
      const parentId = String(row.parent_account_id);
      const list = bindingsByAccount.get(parentId) ?? [];
      list.push({
        id: String(row.id),
        sourceConnectionId: String(row.source_connection_id),
        connectorId: String(row.connector_id),
        resourceId: String(row.resource_id),
        resourceType: String(row.resource_type),
        displayName: String(row.display_name),
        selectedDatasets: Array.isArray(row.selected_datasets_json) ? (row.selected_datasets_json as string[]) : [],
        syncWindowDays: Number(row.sync_window_days ?? 30),
        status: row.status as ParentAccountBindingView['status'],
        createdAt: new Date(String(row.created_at)).toISOString(),
      });
      bindingsByAccount.set(parentId, list);
    }

    const items: ParentAccountSummaryView[] = accountsRes.rows.map((row) => {
      const id = String(row.id);
      const bindings = bindingsByAccount.get(id) ?? [];
      return Object.freeze({
        id,
        workspaceId: String(row.workspace_id),
        providerFamily: String(row.provider_family),
        connectorId: String(row.connector_id),
        authStrategy: String(row.auth_strategy),
        principalLabel: String(row.principal_label),
        lifecycleState: row.lifecycle_state as ParentAccountLifecycleState,
        executionMode: row.execution_mode as 'synthetic' | 'live',
        discoveredCount: Number(row.discovered_count ?? 0),
        selectedCount: bindings.filter((b) => b.status === 'active').length,
        lastDiscoveredAt: row.last_discovered_at ? new Date(String(row.last_discovered_at)).toISOString() : null,
        lastSyncedAt: row.last_synced_at ? new Date(String(row.last_synced_at)).toISOString() : null,
        lastErrorCode: typeof row.last_error_code === 'string' ? row.last_error_code : null,
        bindings: Object.freeze(bindings),
        createdAt: new Date(String(row.created_at)).toISOString(),
      });
    });
    return Object.freeze({ items: Object.freeze(items) });
  }

  async revokeAccount(actor: AuthContext, accountId: string): Promise<{ readonly accountId: string; readonly revokedBindings: number }> {
    if (!this.db) throw new UniversalMcpError('CONNECTION_NOT_FOUND', 404);
    const bindings = await this.db.query(
      `SELECT source_connection_id FROM integration_resource_binding WHERE workspace_id = $1 AND parent_account_id = $2::uuid AND status != 'revoked'`,
      [actor.workspaceId, accountId],
    );
    for (const b of bindings.rows) {
      await this.broker.revoke(actor, String(b.source_connection_id)).catch(() => undefined);
    }
    await this.db.withTransaction(async (tx) => {
      await tx.query(
        `UPDATE integration_resource_binding SET status = 'revoked', revoked_at = NOW(), updated_at = NOW()
          WHERE workspace_id = $1 AND parent_account_id = $2::uuid`,
        [actor.workspaceId, accountId],
      );
      await tx.query(
        `UPDATE integration_parent_account SET lifecycle_state = 'REVOKED', revoked_at = NOW(), updated_at = NOW()
          WHERE workspace_id = $1 AND id = $2::uuid`,
        [actor.workspaceId, accountId],
      );
    });
    return Object.freeze({ accountId, revokedBindings: bindings.rows.length });
  }
}
