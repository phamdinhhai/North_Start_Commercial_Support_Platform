import { randomUUID } from 'node:crypto';
import type { AuthContext } from '../../ports/auth';
import type { AdaptiveAcquisitionStorePort } from '../../ports/adaptive-runtime-ports';
import type { CredentialBrokerPort } from '../../ports/connector-credential-bundle';
import type { ExchangedOAuthGrantStore } from '../../ports/exchanged-oauth-grant';
import type { RuntimeClassification } from '../../ports/runtime-policy';
import type { IntegrationHistoryMode, IntegrationSyncDateCoverage } from '../../ports/integration-sync';
import {
  ACTIVATION_BATCH_SIZE,
  MAX_ACCOUNT_ACTIVATION_RESOURCES,
  activateDirectTokenGrantBulk,
  activateMcpOAuthGrantBulk,
  activateNativeGrantBulk,
  dedupBulkTargets,
  type BulkActivationFailureItem,
  type BulkActivationResourceItem,
  type BulkActivationResultItem,
  type BulkGrantActivationResult,
} from './account-first-bulk-activation';
import {
  discoverDirectTokenResources,
  newDirectTokenGrantId,
  type AccountCapableDirectTokenConnectorId,
  type AccountFirstDirectTokenDeps,
  type AccountFirstDiscoveredResource,
  type AuthenticateDirectTokenInput,
} from './account-first-direct-token';
import {
  AccountFirstRepository,
  type AccountFirstSqlClient,
  type AccountFirstSqlExecutor,
  type ParentAccountBindingView,
  type ParentAccountLifecycleState,
  type ParentAccountSummaryView,
  type StoredParentAccount,
} from './account-first-store';
import { extractDurableMcpGrantView } from './exchanged-grant-bridge';
import type { IntegrationSyncService } from './integration-sync.service';
import type { MetaSystemUserConnectorService } from './meta-system-user-connector.service';
import type { OAuthAuthorizationFlowService } from './oauth-authorization-flow';
import type { McpAuthHeaderMode, OfficialMcpConnectorId } from './official-mcp-profiles';
import type { PancakePosConnectorService } from './pancake-pos-connector.service';
import type { PancakeTokenConnectorService } from './pancake-token-connector.service';
import { UniversalMcpError, type UniversalHttpFetcher } from './universal-remote-mcp-helpers';
import type { UniversalRemoteMcpService } from './universal-remote-mcp.service';
import type { PortfolioInventoryResponse } from './portfolio-inventory.service';
import { queryWorkspacePortfolioInventory } from './portfolio-inventory.query';

export {
  ACTIVATION_BATCH_SIZE,
  MAX_ACCOUNT_ACTIVATION_RESOURCES,
  type BulkActivationFailureItem,
  type BulkActivationResourceItem,
  type BulkActivationResultItem,
  type BulkGrantActivationResult,
} from './account-first-bulk-activation';
export {
  type AccountFirstDiscoveredResource,
  type AuthenticateDirectTokenInput,
} from './account-first-direct-token';
export {
  type AccountFirstSqlClient,
  type AccountFirstSqlExecutor,
  type ParentAccountBindingView,
  type ParentAccountLifecycleState,
  type ParentAccountSummaryView,
} from './account-first-store';

export const ACCOUNT_FIRST_INTEGRATION_SERVICE = Symbol('ACCOUNT_FIRST_INTEGRATION_SERVICE');
const DIRECT_TOKEN_GRANT_TTL_MS = 25 * 60_000;

export interface AuthenticateDirectTokenResult {
  readonly parentAccountId: string;
  readonly grantId: string;
  readonly connectorId: AccountCapableDirectTokenConnectorId;
  readonly providerFamily: string;
  readonly principalLabel: string;
  readonly lifecycleState: ParentAccountLifecycleState;
  readonly resources: readonly AccountFirstDiscoveredResource[];
  readonly completeness: 'UNKNOWN' | 'PARTIAL' | 'COMPLETE';
  readonly discoveryErrorCode?: string;
}

export interface AccountSyncTriggeredItem {
  readonly connectionId: string;
  readonly resourceId: string;
  readonly syncJobId: string;
  readonly state: string;
  readonly recordsAcquired?: number | null;
  readonly recordsPersisted?: number | null;
  readonly newlyAdmitted?: number | null;
  readonly duplicates?: number | null;
  readonly completeness?: 'UNKNOWN' | 'PARTIAL' | 'COMPLETE';
  readonly nextAction?: string;
  readonly dateCoverage?: IntegrationSyncDateCoverage;
}

export interface AccountSyncResult {
  readonly parentAccountId: string;
  readonly triggered: readonly AccountSyncTriggeredItem[];
  readonly failed: readonly { readonly connectionId: string; readonly resourceId: string; readonly code: string; readonly message: string }[];
}

export interface AccountFirstExtraDeps {
  readonly metaSystemUser?: Pick<MetaSystemUserConnectorService, 'discoverAdAccounts' | 'validateAndConnect'> | null;
  readonly pancakeToken?: Pick<PancakeTokenConnectorService, 'discoverPages' | 'connectAccountPages'> | null;
  readonly pancakePos?: Pick<PancakePosConnectorService, 'validateAndConnect'> | null;
  readonly syncService?: Pick<IntegrationSyncService, 'triggerSync'> | null;
  readonly sourceConnections?: {
    revokeConnection(ctx: AuthContext, id: string): Promise<unknown>;
    updateConnectionMetadata?(
      ctx: AuthContext,
      id: string,
      meta: { readonly pageName?: string | null; readonly pagePlatform?: string | null; readonly pageAvatarUrl?: string | null },
    ): Promise<unknown>;
  } | null;
  readonly adaptiveRegistry?: Pick<AdaptiveAcquisitionStorePort, 'upsertRoute'> | null;
  readonly fetcher?: UniversalHttpFetcher;
  readonly resolveRuntime?: () => Pick<RuntimeClassification, 'deploymentMode' | 'providerExecutionMode' | 'liveProvidersAuthorized'>;
  readonly env?: NodeJS.ProcessEnv;
}

/**
 * Unified Account-First Integration Service (§14–§15).
 * Manages direct-token and OAuth parent accounts, sealed credential custody,
 * paginated discovery, idempotent bulk bindings (1..50 incl. N=1), bulk sync, and revocation.
 */
export class AccountFirstIntegrationService {
  private readonly repo: AccountFirstRepository;
  private readonly directDeps: AccountFirstDirectTokenDeps;

  constructor(
    private readonly db: AccountFirstSqlExecutor | null,
    private readonly grantStore: ExchangedOAuthGrantStore | null,
    private readonly universalMcp: UniversalRemoteMcpService,
    private readonly oauthFlow: OAuthAuthorizationFlowService,
    private readonly broker: CredentialBrokerPort,
    private readonly now: () => number = () => Date.now(),
    private readonly extra: AccountFirstExtraDeps = {},
  ) {
    this.repo = new AccountFirstRepository(db, this.now);
    this.directDeps = {
      universalMcp: this.universalMcp,
      metaSystemUser: extra.metaSystemUser,
      pancakeToken: extra.pancakeToken,
      pancakePos: extra.pancakePos,
      fetcher: extra.fetcher,
      resolveRuntime: extra.resolveRuntime,
      env: extra.env,
      now: this.now,
    };
  }

  async authenticateDirectToken(
    actor: AuthContext,
    input: AuthenticateDirectTokenInput,
  ): Promise<AuthenticateDirectTokenResult> {
    if (!this.grantStore) {
      throw new UniversalMcpError('PROVIDER_UNAVAILABLE', 503, 'Sealed grant store is required for account-first authentication');
    }
    const discovered = await discoverDirectTokenResources(this.directDeps, actor, input);
    const parentAccountId = randomUUID();
    const grantId = newDirectTokenGrantId();
    const nowMs = this.now();
    const nowIso = new Date(nowMs).toISOString();
    const lifecycleState: ParentAccountLifecycleState = 'RESOURCE_SELECTION_REQUIRED';

    await this.grantStore.create({
      grantId, actor, connectorId: discovered.meta.connectorId, grantKind: 'mcp-oauth',
      executionMode: discovered.executionMode,
      expiresAt: new Date(nowMs + DIRECT_TOKEN_GRANT_TTL_MS).toISOString(),
      tokenExpiresAt: null,
      payload: {
        accessToken: input.token.trim(), refreshToken: null, grantedScopes: [],
        discoveredResources: discovered.resources as unknown as readonly Record<string, unknown>[],
        providerConfig: {
          authMode: 'direct-token', parentAccountId, connectorId: discovered.meta.connectorId,
          endpointUrl: discovered.endpointUrl, baseUrl: discovered.baseUrl,
          authHeaderMode: discovered.authHeaderMode, principalLabel: discovered.principalLabel,
          discoveryState: lifecycleState,
        },
      },
    });

    await this.repo.saveAccountWithResources({
      account: {
        id: parentAccountId, workspaceId: actor.workspaceId, providerFamily: discovered.meta.providerFamily,
        connectorId: discovered.meta.connectorId, authStrategy: discovered.meta.authStrategy,
        principalLabel: discovered.principalLabel, lifecycleState, executionMode: discovered.executionMode,
        endpointUrl: discovered.endpointUrl, lastDiscoveredAt: nowIso, lastSyncedAt: null, lastErrorCode: null,
        metadata: {
          grantId, authMode: 'direct-token',
          ...(discovered.baseUrl ? { baseUrl: discovered.baseUrl } : {}),
          ...(discovered.authHeaderMode ? { authHeaderMode: discovered.authHeaderMode } : {}),
        },
        createdBy: actor.userId,
      },
      resources: discovered.resources,
    });

    return Object.freeze({
      parentAccountId, grantId, connectorId: discovered.meta.connectorId,
      providerFamily: discovered.meta.providerFamily, principalLabel: discovered.principalLabel,
      lifecycleState, resources: discovered.resources, completeness: discovered.completeness,
    });
  }

  async listAccounts(actor: AuthContext): Promise<{
    readonly items: readonly ParentAccountSummaryView[];
    readonly accounts: readonly ParentAccountSummaryView[];
  }> {
    const items = await this.repo.listAccounts(actor.workspaceId);
    return Object.freeze({ items, accounts: items });
  }

  async getPortfolioInventory(actor: AuthContext): Promise<PortfolioInventoryResponse> {
    if (!this.db) {
      return Object.freeze({
        workspaceId: actor.workspaceId,
        generatedAt: new Date(this.now()).toISOString(),
        completeness: 'UNKNOWN' as const,
        providers: [],
      });
    }
    return queryWorkspacePortfolioInventory(this.db, actor.workspaceId);
  }

  async getAccountResources(actor: AuthContext, accountId: string) {
    const account = await this.requireAccount(actor, accountId);
    const resources = await this.repo.getAccountResources(actor.workspaceId, account.id);
    return Object.freeze({
      parentAccountId: account.id, connectorId: account.connectorId, providerFamily: account.providerFamily,
      principalLabel: account.principalLabel, lifecycleState: account.lifecycleState,
      grantId: typeof account.metadata.grantId === 'string' ? account.metadata.grantId : null,
      resources,
    });
  }

  async discoverAccountResources(actor: AuthContext, accountId: string): Promise<AuthenticateDirectTokenResult> {
    const account = await this.requireAccount(actor, accountId);
    if (account.lifecycleState === 'REVOKED') throw new UniversalMcpError('CONNECTION_REVOKED', 409, 'Parent account is revoked');
    const grantId = typeof account.metadata.grantId === 'string' ? account.metadata.grantId : '';
    if (!grantId || !this.grantStore) {
      throw new UniversalMcpError('REAUTHORIZATION_REQUIRED', 409, 'Sealed credential grant expired; re-authenticate account');
    }
    const payload = await this.grantStore.openPayload(actor, grantId).catch(() => {
      throw new UniversalMcpError('REAUTHORIZATION_REQUIRED', 409, 'Sealed credential grant expired; re-authenticate account');
    });
    const cfg = payload.providerConfig ?? {};
    const existingBindings = await this.repo.listBindingsForAccount(actor.workspaceId, account.id);
    const hasActiveBindings = existingBindings.some((b) => b.status === 'active');

    try {
      const discovered = await discoverDirectTokenResources(this.directDeps, actor, {
        connectorId: account.connectorId, token: payload.accessToken,
        baseUrl: typeof cfg.baseUrl === 'string' ? cfg.baseUrl : undefined,
        endpointUrl: account.endpointUrl ?? (typeof cfg.endpointUrl === 'string' ? cfg.endpointUrl : undefined),
        authHeaderMode: typeof cfg.authHeaderMode === 'string' ? (cfg.authHeaderMode as McpAuthHeaderMode) : undefined,
      });
      const nextState: ParentAccountLifecycleState = hasActiveBindings ? 'ACTIVE' : 'RESOURCE_SELECTION_REQUIRED';
      await this.grantStore.updateDiscovery(
        actor, grantId, discovered.resources as unknown as readonly Record<string, unknown>[],
        { discoveryState: nextState, lastDiscoveryError: null },
      );
      await this.repo.saveAccountWithResources({
        account: { ...account, principalLabel: discovered.principalLabel, lifecycleState: nextState, lastDiscoveredAt: new Date(this.now()).toISOString(), lastErrorCode: null },
        resources: discovered.resources,
      });
      const annotated = await this.repo.getAccountResources(actor.workspaceId, account.id);
      return Object.freeze({
        parentAccountId: account.id, grantId, connectorId: discovered.meta.connectorId,
        providerFamily: discovered.meta.providerFamily, principalLabel: discovered.principalLabel,
        lifecycleState: nextState, resources: annotated, completeness: discovered.completeness,
      });
    } catch (err) {
      if (err instanceof UniversalMcpError && (err.code === 'TOKEN_VALIDATION_FAILED' || err.code === 'PROVIDER_EXECUTION_DISABLED')) throw err;
      const errCode = err instanceof UniversalMcpError ? err.code : 'PROVIDER_UNAVAILABLE';
      await this.repo.saveAccountWithResources({
        account: { ...account, lifecycleState: 'DISCOVERY_FAILED_RETRYABLE', lastErrorCode: errCode },
        resources: [],
      });
      return Object.freeze({
        parentAccountId: account.id, grantId, connectorId: account.connectorId as AccountCapableDirectTokenConnectorId,
        providerFamily: account.providerFamily, principalLabel: account.principalLabel,
        lifecycleState: 'DISCOVERY_FAILED_RETRYABLE', resources: [], completeness: 'UNKNOWN', discoveryErrorCode: errCode,
      });
    }
  }

  async bindAccountResources(
    actor: AuthContext, accountId: string,
    items: readonly BulkActivationResourceItem[], additionalCredentials?: Readonly<Record<string, string>>,
  ): Promise<BulkGrantActivationResult> {
    const account = await this.requireAccount(actor, accountId);
    if (account.lifecycleState === 'REVOKED') throw new UniversalMcpError('CONNECTION_REVOKED', 409, 'Parent account is revoked');
    const grantId = typeof account.metadata.grantId === 'string' ? account.metadata.grantId : '';
    if (!grantId) throw new UniversalMcpError('REAUTHORIZATION_REQUIRED', 409, 'No sealed grant linked to parent account');
    return this.activateGrantBulkInternal(actor, grantId, dedupBulkTargets(items), additionalCredentials, account);
  }

  async retryGrantDiscovery(actor: AuthContext, grantId: string) {
    const trimmed = grantId.trim();
    if (!trimmed) throw new UniversalMcpError('INPUT_INVALID', 400, 'grantId is required');
    if (this.grantStore) {
      const record = await this.grantStore.lookup(actor, trimmed);
      if (record && record.grantKind === 'mcp-oauth') {
        const payload = await this.grantStore.openPayload(actor, trimmed);
        const cfg = payload.providerConfig ?? {};
        if (cfg.authMode === 'direct-token' && typeof cfg.parentAccountId === 'string') {
          const refreshed = await this.discoverAccountResources(actor, cfg.parentAccountId);
          return Object.freeze({
            grantId: trimmed, connectorId: refreshed.connectorId, discoveryState: refreshed.lifecycleState,
            resources: refreshed.resources, lastDiscoveryError: refreshed.discoveryErrorCode ?? null,
          });
        }
        const view = extractDurableMcpGrantView(record, payload);
        try {
          const discovered = await this.universalMcp.discover(actor, view.connectorId, {
            endpointUrl: view.endpointUrl || undefined, authHeaderMode: view.authHeaderMode, token: payload.accessToken,
          });
          await this.grantStore.updateDiscovery(
            actor, trimmed, discovered.resources as unknown as readonly Record<string, unknown>[],
            { discoveryState: 'RESOURCE_SELECTION_REQUIRED', lastDiscoveryError: null },
          );
          return Object.freeze({
            grantId: trimmed, connectorId: view.connectorId, discoveryState: 'RESOURCE_SELECTION_REQUIRED',
            resources: discovered.resources, lastDiscoveryError: null,
          });
        } catch (err) {
          const code = err instanceof UniversalMcpError ? err.code : 'PROVIDER_UNAVAILABLE';
          await this.grantStore.updateDiscovery(actor, trimmed, [], { discoveryState: 'DISCOVERY_FAILED_RETRYABLE', lastDiscoveryError: code }).catch(() => undefined);
          throw err;
        }
      }
    }
    if (!this.oauthFlow) throw new UniversalMcpError('OAUTH_GRANT_NOT_FOUND', 404, 'OAuth grant not found');
    const nativeRes = await this.oauthFlow.discoverGrantResources(actor, trimmed);
    return Object.freeze({
      grantId: trimmed, connectorId: nativeRes.connectorId, discoveryState: 'RESOURCE_SELECTION_REQUIRED',
      resources: nativeRes.resources, lastDiscoveryError: null,
    });
  }

  async activateGrantBulk(
    actor: AuthContext, grantId: string,
    items: readonly BulkActivationResourceItem[], additionalCredentials?: Readonly<Record<string, string>>,
  ): Promise<BulkGrantActivationResult> {
    const trimmed = grantId.trim();
    if (!trimmed) throw new UniversalMcpError('INPUT_INVALID', 400, 'grantId is required');
    return this.activateGrantBulkInternal(actor, trimmed, dedupBulkTargets(items), additionalCredentials, null);
  }

  async syncAccount(
    actor: AuthContext, accountId: string,
    options: {
      readonly connectionIds?: readonly string[];
      readonly syncWindowDays?: number;
      readonly mode?: 'initial' | 'manual';
      readonly historyMode?: IntegrationHistoryMode;
      readonly sinceDate?: string;
      readonly untilDate?: string;
      readonly selectedDatasets?: readonly string[];
      readonly continuationCursor?: string | null;
    } = {},
  ): Promise<AccountSyncResult> {
    const account = await this.requireAccount(actor, accountId);
    if (account.lifecycleState === 'REVOKED') throw new UniversalMcpError('CONNECTION_REVOKED', 409, 'Parent account is revoked');
    if (!this.extra.syncService) throw new UniversalMcpError('PROVIDER_UNAVAILABLE', 503, 'IntegrationSyncService is not wired');
    const active = (await this.repo.listBindingsForAccount(actor.workspaceId, account.id)).filter((b) => b.status === 'active');
    const filterSet = options.connectionIds?.length ? new Set(options.connectionIds) : null;
    const targets = filterSet ? active.filter((b) => filterSet.has(b.sourceConnectionId)) : active;
    if (targets.length === 0) throw new UniversalMcpError('INPUT_INVALID', 400, 'No active bound resources found to sync');

    const triggered: AccountSyncTriggeredItem[] = [];
    const failed: { readonly connectionId: string; readonly resourceId: string; readonly code: string; readonly message: string }[] = [];
    for (const binding of targets) {
      try {
        const effectiveDatasets = options.selectedDatasets?.length ? options.selectedDatasets : binding.selectedDatasets;
        const res = await this.extra.syncService.triggerSync(actor, binding.sourceConnectionId, {
          mode: options.mode ?? 'manual',
          ...(options.historyMode ? { historyMode: options.historyMode } : {}),
          ...(options.sinceDate ? { sinceDate: options.sinceDate } : {}),
          ...(options.untilDate ? { untilDate: options.untilDate } : {}),
          ...(effectiveDatasets?.length ? { selectedDatasets: effectiveDatasets } : {}),
          ...(options.continuationCursor ? { continuationCursor: options.continuationCursor } : {}),
          ...(options.historyMode !== 'custom_range' && options.historyMode !== 'all_available' && !options.sinceDate && !options.untilDate
            ? { syncWindowDays: options.syncWindowDays ?? binding.syncWindowDays }
            : {}),
        });
        triggered.push({
          connectionId: binding.sourceConnectionId,
          resourceId: binding.resourceId,
          syncJobId: res.syncJobId,
          state: res.state,
          recordsAcquired: res.counts?.recordsAcquired ?? res.recordsAcquired ?? null,
          recordsPersisted: res.counts?.recordsPersisted ?? null,
          newlyAdmitted: res.counts?.newlyAdmitted ?? null,
          duplicates: res.counts?.duplicates ?? null,
          completeness: res.completeness,
          nextAction: res.nextAction,
          ...(res.dateCoverage ? { dateCoverage: res.dateCoverage } : {}),
        });
      } catch (err) {
        const code = err && typeof err === 'object' && 'code' in err ? String((err as { code: unknown }).code) : 'SYNC_UNAVAILABLE';
        failed.push({ connectionId: binding.sourceConnectionId, resourceId: binding.resourceId, code, message: err instanceof Error ? err.message : 'Sync trigger failed' });
      }
    }
    if (triggered.length > 0) await this.repo.markSynced(actor.workspaceId, account.id, new Date(this.now()).toISOString());
    return Object.freeze({ parentAccountId: account.id, triggered: Object.freeze(triggered), failed: Object.freeze(failed) });
  }

  async revokeAccount(actor: AuthContext, accountId: string) {
    const account = await this.requireAccount(actor, accountId);
    const active = (await this.repo.listBindingsForAccount(actor.workspaceId, account.id)).filter((b) => b.status !== 'revoked');
    for (const b of active) {
      await this.broker.revoke(actor, b.sourceConnectionId).catch(() => undefined);
      await this.extra.sourceConnections?.revokeConnection(actor, b.sourceConnectionId).catch(() => undefined);
    }
    const grantId = typeof account.metadata.grantId === 'string' ? account.metadata.grantId : null;
    if (grantId && this.grantStore) await this.grantStore.cancel(actor, grantId).catch(() => undefined);
    await this.repo.markRevoked(actor.workspaceId, account.id);
    return Object.freeze({ accountId: account.id, parentAccountId: account.id, revokedBindings: active.length, status: 'REVOKED' as const });
  }

  private async activateGrantBulkInternal(
    actor: AuthContext, grantId: string, targets: readonly BulkActivationResourceItem[],
    additionalCredentials: Readonly<Record<string, string>> | undefined, existingAccount: StoredParentAccount | null,
  ): Promise<BulkGrantActivationResult> {
    if (this.grantStore) {
      const record = await this.grantStore.lookup(actor, grantId);
      if (record && record.grantKind === 'mcp-oauth') {
        const payload = await this.grantStore.openPayload(actor, grantId);
        if (payload.providerConfig?.authMode === 'direct-token') {
          return activateDirectTokenGrantBulk({
            repo: this.repo, directDeps: this.directDeps, adaptiveRegistry: this.extra.adaptiveRegistry,
            sourceConnections: this.extra.sourceConnections, now: this.now, actor, grantId,
            connectorId: record.connectorId as AccountCapableDirectTokenConnectorId,
            executionMode: record.executionMode, payload, targets, existingAccount,
          });
        }
        return activateMcpOAuthGrantBulk({
          repo: this.repo, universalMcp: this.universalMcp, adaptiveRegistry: this.extra.adaptiveRegistry,
          sourceConnections: this.extra.sourceConnections, now: this.now, actor, grantId,
          connectorId: record.connectorId as OfficialMcpConnectorId,
          executionMode: record.executionMode, record, payload, targets, existingAccount,
        });
      }
    }
    return activateNativeGrantBulk({
      repo: this.repo, oauthFlow: this.oauthFlow, adaptiveRegistry: this.extra.adaptiveRegistry,
      sourceConnections: this.extra.sourceConnections, hasDurableGrantStore: Boolean(this.grantStore),
      now: this.now, actor, grantId, targets, additionalCredentials, existingAccount,
    });
  }

  private async requireAccount(actor: AuthContext, accountId: string): Promise<StoredParentAccount> {
    const account = await this.repo.getAccount(actor.workspaceId, accountId);
    if (!account) throw new UniversalMcpError('CONNECTION_NOT_FOUND', 404, 'Parent account not found');
    return account;
  }
}
