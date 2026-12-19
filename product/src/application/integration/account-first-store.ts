import { randomUUID } from 'node:crypto';
import type { AccountFirstDiscoveredResource } from './account-first-direct-token';

export interface AccountFirstSqlClient {
  query(sql: string, params?: unknown[]): Promise<{ readonly rows: readonly Record<string, unknown>[] }>;
}

export interface AccountFirstSqlExecutor extends AccountFirstSqlClient {
  withTransaction<T>(fn: (tx: AccountFirstSqlClient) => Promise<T>): Promise<T>;
}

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
  readonly boundCount: number;
  readonly selectedCount: number;
  readonly lastDiscoveredAt: string | null;
  readonly lastSyncedAt: string | null;
  readonly lastErrorCode: string | null;
  readonly grantId: string | null;
  readonly bindings: readonly ParentAccountBindingView[];
  readonly createdAt: string;
}

export interface StoredParentAccount {
  readonly id: string;
  readonly workspaceId: string;
  readonly providerFamily: string;
  readonly connectorId: string;
  readonly authStrategy: string;
  readonly principalLabel: string;
  readonly lifecycleState: ParentAccountLifecycleState;
  readonly executionMode: 'synthetic' | 'live';
  readonly endpointUrl: string | null;
  readonly lastDiscoveredAt: string | null;
  readonly lastSyncedAt: string | null;
  readonly lastErrorCode: string | null;
  readonly metadata: Readonly<Record<string, unknown>>;
  readonly createdBy: string;
  readonly createdAt: string;
}

function parseJsonObject(raw: unknown): Record<string, unknown> {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) return raw as Record<string, unknown>;
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
    } catch { /* ignore */ }
  }
  return {};
}

function parseJsonStringArray(raw: unknown): string[] {
  if (Array.isArray(raw)) return raw.filter((v): v is string => typeof v === 'string');
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed.filter((v): v is string => typeof v === 'string');
    } catch { /* ignore */ }
  }
  return [];
}

function rowToParentAccount(row: Record<string, unknown>): StoredParentAccount {
  return Object.freeze({
    id: String(row.id),
    workspaceId: String(row.workspace_id),
    providerFamily: String(row.provider_family),
    connectorId: String(row.connector_id),
    authStrategy: String(row.auth_strategy),
    principalLabel: String(row.principal_label),
    lifecycleState: row.lifecycle_state as ParentAccountLifecycleState,
    executionMode: row.execution_mode as 'synthetic' | 'live',
    endpointUrl: typeof row.endpoint_url === 'string' ? row.endpoint_url : null,
    lastDiscoveredAt: row.last_discovered_at ? new Date(String(row.last_discovered_at)).toISOString() : null,
    lastSyncedAt: row.last_synced_at ? new Date(String(row.last_synced_at)).toISOString() : null,
    lastErrorCode: typeof row.last_error_code === 'string' ? row.last_error_code : null,
    metadata: Object.freeze(parseJsonObject(row.metadata_json)),
    createdBy: String(row.created_by ?? ''),
    createdAt: new Date(String(row.created_at)).toISOString(),
  });
}

function rowToBinding(row: Record<string, unknown>): ParentAccountBindingView {
  return Object.freeze({
    id: String(row.id),
    sourceConnectionId: String(row.source_connection_id),
    connectorId: String(row.connector_id),
    resourceId: String(row.resource_id),
    resourceType: String(row.resource_type),
    displayName: String(row.display_name),
    selectedDatasets: Object.freeze(parseJsonStringArray(row.selected_datasets_json)),
    syncWindowDays: Number(row.sync_window_days ?? 30),
    status: row.status as ParentAccountBindingView['status'],
    createdAt: new Date(String(row.created_at)).toISOString(),
  });
}

/**
 * Persistence adapter for Account-First tables (migration 069).
 * Propagates real PostgreSQL errors honestly; falls back to process-local memory ONLY when `db === null`.
 */
export class AccountFirstRepository {
  private readonly memAccounts = new Map<string, StoredParentAccount>();
  private readonly memResources = new Map<string, AccountFirstDiscoveredResource[]>();
  private readonly memBindings = new Map<string, ParentAccountBindingView[]>();

  constructor(
    private readonly db: AccountFirstSqlExecutor | null,
    private readonly now: () => number,
  ) {}

  async saveAccountWithResources(input: {
    readonly account: Omit<StoredParentAccount, 'createdAt'>;
    readonly resources: readonly AccountFirstDiscoveredResource[];
  }): Promise<StoredParentAccount> {
    const nowIso = new Date(this.now()).toISOString();
    const full: StoredParentAccount = Object.freeze({ ...input.account, createdAt: nowIso });
    if (!this.db) {
      this.memAccounts.set(full.id, full);
      this.memResources.set(full.id, [...input.resources]);
      if (!this.memBindings.has(full.id)) this.memBindings.set(full.id, []);
      return full;
    }
    await this.db.withTransaction(async (tx) => {
      await tx.query(
        `INSERT INTO integration_parent_account
          (id, workspace_id, provider_family, connector_id, auth_strategy, principal_label,
           lifecycle_state, execution_mode, endpoint_url, last_discovered_at, last_error_code,
           metadata_json, created_by, created_at, updated_at)
         VALUES ($1::uuid, $2, $3, $4, $5, $6, $7, $8, $9, $10::timestamptz, $11, $12::jsonb, $13, $14::timestamptz, $14::timestamptz)
         ON CONFLICT (id) DO UPDATE SET
           principal_label = EXCLUDED.principal_label,
           lifecycle_state = EXCLUDED.lifecycle_state,
           last_discovered_at = EXCLUDED.last_discovered_at,
           last_error_code = EXCLUDED.last_error_code,
           metadata_json = EXCLUDED.metadata_json,
           updated_at = EXCLUDED.updated_at`,
        [
          full.id, full.workspaceId, full.providerFamily, full.connectorId, full.authStrategy,
          full.principalLabel, full.lifecycleState, full.executionMode, full.endpointUrl,
          full.lastDiscoveredAt, full.lastErrorCode, JSON.stringify(full.metadata), full.createdBy, nowIso,
        ],
      );
      for (const res of input.resources) {
        await tx.query(
          `INSERT INTO integration_discovered_resource
            (id, workspace_id, parent_account_id, resource_id, resource_type, display_name,
             parent_org_name, queryable, unavailable_reason, capabilities_json, metadata_json, discovered_at)
           VALUES ($1::uuid, $2, $3::uuid, $4, $5, $6, $7, $8, $9, $10::jsonb, $11::jsonb, $12::timestamptz)
           ON CONFLICT (workspace_id, parent_account_id, resource_id) DO UPDATE SET
             display_name = EXCLUDED.display_name,
             parent_org_name = EXCLUDED.parent_org_name,
             queryable = EXCLUDED.queryable,
             unavailable_reason = EXCLUDED.unavailable_reason,
             capabilities_json = EXCLUDED.capabilities_json,
             metadata_json = EXCLUDED.metadata_json,
             discovered_at = EXCLUDED.discovered_at`,
          [
            randomUUID(), full.workspaceId, full.id, res.resourceId, res.resourceType, res.displayName,
            res.parentOrgName, res.isQueryable !== false, res.unavailableReason,
            JSON.stringify(res.capabilities), JSON.stringify({
              ...res.metadata,
              ...(res.currency ? { currency: res.currency } : {}),
              ...(res.timezone ? { timezone: res.timezone } : {}),
              ...(res.status ? { status: res.status } : {}),
            }), nowIso,
          ],
        );
      }
    });
    return full;
  }

  async saveBindings(input: {
    readonly workspaceId: string;
    readonly parentAccountId: string;
    readonly connectorId: string;
    readonly createdBy: string;
    readonly bindings: readonly {
      readonly sourceConnectionId: string;
      readonly resourceId: string;
      readonly resourceType: string;
      readonly displayName: string;
      readonly selectedDatasets: readonly string[];
      readonly syncWindowDays: number;
    }[];
  }): Promise<void> {
    const nowIso = new Date(this.now()).toISOString();
    if (!this.db) {
      const existing = this.memBindings.get(input.parentAccountId) ?? [];
      const byRes = new Map(existing.map((b) => [b.resourceId, b]));
      for (const b of input.bindings) {
        byRes.set(b.resourceId, Object.freeze({
          id: byRes.get(b.resourceId)?.id ?? randomUUID(),
          sourceConnectionId: b.sourceConnectionId,
          connectorId: input.connectorId,
          resourceId: b.resourceId,
          resourceType: b.resourceType,
          displayName: b.displayName,
          selectedDatasets: Object.freeze([...b.selectedDatasets]),
          syncWindowDays: b.syncWindowDays,
          status: 'active',
          createdAt: byRes.get(b.resourceId)?.createdAt ?? nowIso,
        }));
      }
      this.memBindings.set(input.parentAccountId, [...byRes.values()]);
      const acc = this.memAccounts.get(input.parentAccountId);
      if (acc) this.memAccounts.set(input.parentAccountId, Object.freeze({ ...acc, lifecycleState: 'ACTIVE', lastErrorCode: null }));
      return;
    }
    await this.db.withTransaction(async (tx) => {
      for (const b of input.bindings) {
        await tx.query(
          `INSERT INTO integration_resource_binding
            (id, workspace_id, parent_account_id, source_connection_id, connector_id, resource_id,
             resource_type, display_name, selected_datasets_json, sync_window_days, status, created_by, created_at, updated_at)
           VALUES ($1::uuid, $2, $3::uuid, $4::uuid, $5, $6, $7, $8, $9::jsonb, $10, 'active', $11, $12::timestamptz, $12::timestamptz)
           ON CONFLICT (workspace_id, parent_account_id, resource_id) DO UPDATE SET
             source_connection_id = EXCLUDED.source_connection_id,
             display_name = EXCLUDED.display_name,
             selected_datasets_json = EXCLUDED.selected_datasets_json,
             sync_window_days = EXCLUDED.sync_window_days,
             status = 'active',
             revoked_at = NULL,
             updated_at = EXCLUDED.updated_at`,
          [
            randomUUID(), input.workspaceId, input.parentAccountId, b.sourceConnectionId, input.connectorId,
            b.resourceId, b.resourceType, b.displayName, JSON.stringify(b.selectedDatasets),
            Math.min(365, Math.max(1, b.syncWindowDays)), input.createdBy, nowIso,
          ],
        );
      }
      await tx.query(
        `UPDATE integration_parent_account
           SET lifecycle_state = 'ACTIVE', last_error_code = NULL, updated_at = $3::timestamptz
         WHERE workspace_id = $1 AND id = $2::uuid AND lifecycle_state != 'REVOKED'`,
        [input.workspaceId, input.parentAccountId, nowIso],
      );
    });
  }

  async getAccount(workspaceId: string, accountId: string): Promise<StoredParentAccount | null> {
    if (!this.db) {
      const acc = this.memAccounts.get(accountId);
      return acc && acc.workspaceId === workspaceId ? acc : null;
    }
    const res = await this.db.query(
      `SELECT * FROM integration_parent_account WHERE workspace_id = $1 AND id = $2::uuid LIMIT 1`,
      [workspaceId, accountId],
    );
    return res.rows[0] ? rowToParentAccount(res.rows[0]) : null;
  }

  async getAccountResources(workspaceId: string, accountId: string): Promise<readonly AccountFirstDiscoveredResource[]> {
    const bindings = await this.listBindingsForAccount(workspaceId, accountId);
    const activeByResId = new Map(bindings.filter((b) => b.status === 'active').map((b) => [b.resourceId, b]));
    if (!this.db) {
      const list = this.memResources.get(accountId) ?? [];
      return Object.freeze(list.map((r) => {
        const bound = activeByResId.get(r.resourceId);
        return Object.freeze({ ...r, alreadyBound: Boolean(bound), connectionId: bound?.sourceConnectionId ?? null });
      }));
    }
    const res = await this.db.query(
      `SELECT * FROM integration_discovered_resource
       WHERE workspace_id = $1 AND parent_account_id = $2::uuid
       ORDER BY display_name ASC, resource_id ASC LIMIT 500`,
      [workspaceId, accountId],
    );
    return Object.freeze(res.rows.map((row) => {
      const meta = parseJsonObject(row.metadata_json);
      const resourceId = String(row.resource_id);
      const bound = activeByResId.get(resourceId);
      return Object.freeze({
        resourceId,
        resourceType: String(row.resource_type),
        displayName: String(row.display_name),
        parentOrgName: typeof row.parent_org_name === 'string' ? row.parent_org_name : null,
        currency: typeof meta.currency === 'string' ? meta.currency : null,
        timezone: typeof meta.timezone === 'string' ? meta.timezone : (typeof meta.timezoneName === 'string' ? meta.timezoneName : null),
        status: typeof meta.status === 'string' ? meta.status : null,
        isQueryable: row.queryable !== false,
        unavailableReason: typeof row.unavailable_reason === 'string' ? row.unavailable_reason : null,
        capabilities: Object.freeze(parseJsonStringArray(row.capabilities_json)),
        metadata: Object.freeze(meta),
        alreadyBound: Boolean(bound),
        connectionId: bound?.sourceConnectionId ?? null,
      });
    }));
  }

  async listBindingsForAccount(workspaceId: string, accountId: string): Promise<readonly ParentAccountBindingView[]> {
    if (!this.db) return Object.freeze([...(this.memBindings.get(accountId) ?? [])]);
    const res = await this.db.query(
      `SELECT * FROM integration_resource_binding
       WHERE workspace_id = $1 AND parent_account_id = $2::uuid
       ORDER BY created_at DESC LIMIT 500`,
      [workspaceId, accountId],
    );
    return Object.freeze(res.rows.map(rowToBinding));
  }

  async listAccounts(workspaceId: string): Promise<readonly ParentAccountSummaryView[]> {
    if (!this.db) {
      const items = [...this.memAccounts.values()]
        .filter((a) => a.workspaceId === workspaceId)
        .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
        .map((acc) => {
          const bindings = this.memBindings.get(acc.id) ?? [];
          const boundCount = bindings.filter((b) => b.status === 'active').length;
          return Object.freeze({
            id: acc.id, workspaceId: acc.workspaceId, providerFamily: acc.providerFamily,
            connectorId: acc.connectorId, authStrategy: acc.authStrategy, principalLabel: acc.principalLabel,
            lifecycleState: acc.lifecycleState, executionMode: acc.executionMode,
            discoveredCount: (this.memResources.get(acc.id) ?? []).length,
            boundCount, selectedCount: boundCount,
            lastDiscoveredAt: acc.lastDiscoveredAt, lastSyncedAt: acc.lastSyncedAt, lastErrorCode: acc.lastErrorCode,
            grantId: typeof acc.metadata.grantId === 'string' ? acc.metadata.grantId : null,
            bindings: Object.freeze([...bindings]), createdAt: acc.createdAt,
          });
        });
      return Object.freeze(items);
    }
    const accountsRes = await this.db.query(
      `SELECT a.*,
         (SELECT count(*)::int FROM integration_discovered_resource d WHERE d.workspace_id = a.workspace_id AND d.parent_account_id = a.id) AS discovered_count
       FROM integration_parent_account a
       WHERE a.workspace_id = $1
       ORDER BY a.created_at DESC
       LIMIT 100`,
      [workspaceId],
    );
    const bindingsRes = await this.db.query(
      `SELECT * FROM integration_resource_binding WHERE workspace_id = $1 ORDER BY created_at DESC LIMIT 500`,
      [workspaceId],
    );
    const bindingsByAccount = new Map<string, ParentAccountBindingView[]>();
    for (const row of bindingsRes.rows) {
      const parentId = String(row.parent_account_id);
      const list = bindingsByAccount.get(parentId) ?? [];
      list.push(rowToBinding(row));
      bindingsByAccount.set(parentId, list);
    }
    return Object.freeze(accountsRes.rows.map((row) => {
      const id = String(row.id);
      const bindings = bindingsByAccount.get(id) ?? [];
      const boundCount = bindings.filter((b) => b.status === 'active').length;
      const meta = parseJsonObject(row.metadata_json);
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
        boundCount,
        selectedCount: boundCount,
        lastDiscoveredAt: row.last_discovered_at ? new Date(String(row.last_discovered_at)).toISOString() : null,
        lastSyncedAt: row.last_synced_at ? new Date(String(row.last_synced_at)).toISOString() : null,
        lastErrorCode: typeof row.last_error_code === 'string' ? row.last_error_code : null,
        grantId: typeof meta.grantId === 'string' ? meta.grantId : null,
        bindings: Object.freeze(bindings),
        createdAt: new Date(String(row.created_at)).toISOString(),
      });
    }));
  }

  async markSynced(workspaceId: string, accountId: string, syncedAtIso: string): Promise<void> {
    if (!this.db) {
      const acc = this.memAccounts.get(accountId);
      if (acc && acc.workspaceId === workspaceId) {
        this.memAccounts.set(accountId, Object.freeze({ ...acc, lastSyncedAt: syncedAtIso }));
      }
      return;
    }
    await this.db.query(
      `UPDATE integration_parent_account SET last_synced_at = $3::timestamptz, updated_at = $3::timestamptz
       WHERE workspace_id = $1 AND id = $2::uuid`,
      [workspaceId, accountId, syncedAtIso],
    );
  }

  async markRevoked(workspaceId: string, accountId: string): Promise<void> {
    const nowIso = new Date(this.now()).toISOString();
    if (!this.db) {
      const acc = this.memAccounts.get(accountId);
      if (acc && acc.workspaceId === workspaceId) {
        this.memAccounts.set(accountId, Object.freeze({ ...acc, lifecycleState: 'REVOKED' }));
      }
      const bindings = this.memBindings.get(accountId) ?? [];
      this.memBindings.set(accountId, bindings.map((b) => Object.freeze({ ...b, status: 'revoked' as const })));
      return;
    }
    await this.db.withTransaction(async (tx) => {
      await tx.query(
        `UPDATE integration_resource_binding SET status = 'revoked', revoked_at = $3::timestamptz, updated_at = $3::timestamptz
         WHERE workspace_id = $1 AND parent_account_id = $2::uuid`,
        [workspaceId, accountId, nowIso],
      );
      await tx.query(
        `UPDATE integration_parent_account SET lifecycle_state = 'REVOKED', revoked_at = $3::timestamptz, updated_at = $3::timestamptz
         WHERE workspace_id = $1 AND id = $2::uuid`,
        [workspaceId, accountId, nowIso],
      );
    });
  }

  async updateSourceConnectionMetadata(
    workspaceId: string,
    connectionId: string,
    meta: { readonly pageName?: string | null; readonly pagePlatform?: string | null; readonly pageAvatarUrl?: string | null },
  ): Promise<void> {
    if (!this.db) return;
    const pageName = typeof meta.pageName === 'string' && meta.pageName.trim() ? meta.pageName.trim().slice(0, 256) : null;
    const pagePlatform = typeof meta.pagePlatform === 'string' && meta.pagePlatform.trim() ? meta.pagePlatform.trim().slice(0, 64) : null;
    const pageAvatarUrl = typeof meta.pageAvatarUrl === 'string' && meta.pageAvatarUrl.trim() ? meta.pageAvatarUrl.trim().slice(0, 1024) : null;
    if (!pageName && !pagePlatform && !pageAvatarUrl) return;
    await this.db.query(
      `UPDATE source_connection
          SET page_name = COALESCE($3, page_name),
              page_platform = COALESCE($4, page_platform),
              page_avatar_url = COALESCE($5, page_avatar_url)
        WHERE workspace_id = $1 AND id = $2::uuid`,
      [workspaceId, connectionId, pageName, pagePlatform, pageAvatarUrl],
    );
  }
}
