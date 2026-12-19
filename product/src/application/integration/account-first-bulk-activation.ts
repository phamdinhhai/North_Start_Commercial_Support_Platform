import { randomUUID } from 'node:crypto';
import type { AuthContext } from '../../ports/auth';
import type { DurableObjectType, DurableRouteProvider } from '../../ports/adaptive-acquisition';
import type { AdaptiveAcquisitionStorePort } from '../../ports/adaptive-runtime-ports';
import {
  bindDirectTokenResource,
  normalizeMcpResourcesForAccountFirst,
  normalizeNativeOAuthResourcesForAccountFirst,
  resolveDirectTokenConnectorMeta,
  type AccountCapableDirectTokenConnectorId,
  type AccountFirstDirectTokenDeps,
  type AccountFirstDiscoveredResource,
} from './account-first-direct-token';
import type { AccountFirstRepository, StoredParentAccount } from './account-first-store';
import { extractDurableMcpGrantView } from './exchanged-grant-bridge';
import { isEligibleMetaAccount } from './meta-ads-mcp-report';
import type { OAuthAuthorizationFlowService } from './oauth-authorization-flow';
import { OFFICIAL_MCP_PROFILES, type McpAuthHeaderMode, type OfficialMcpConnectorId } from './official-mcp-profiles';
import { UniversalMcpError } from './universal-remote-mcp-helpers';
import type { UniversalRemoteMcpService } from './universal-remote-mcp.service';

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
  readonly reused?: boolean;
}

export interface BulkActivationFailureItem {
  readonly resourceId: string;
  readonly code: string;
  readonly message: string;
}

export const ACTIVATION_BATCH_SIZE = 50;
export const MAX_ACCOUNT_ACTIVATION_RESOURCES = 500;

export interface BulkGrantActivationResult {
  readonly grantId: string;
  readonly connectorId: string;
  readonly parentAccountId: string;
  readonly activated: readonly BulkActivationResultItem[];
  readonly failed: readonly BulkActivationFailureItem[];
  readonly totalRequested: number;
  readonly batchCount?: number;
  readonly batchSize?: number;
}

type BindingInsert = {
  sourceConnectionId: string;
  resourceId: string;
  resourceType: string;
  displayName: string;
  selectedDatasets: readonly string[];
  syncWindowDays: number;
  pagePlatform?: string | null;
  pageAvatarUrl?: string | null;
  capabilities?: readonly string[];
};

export interface SourceConnectionMetadataUpdater {
  updateConnectionMetadata?(
    ctx: AuthContext,
    connectionId: string,
    meta: { readonly pageName?: string | null; readonly pagePlatform?: string | null; readonly pageAvatarUrl?: string | null },
  ): Promise<unknown>;
}

function resolveAdaptiveProviderAndObject(connectorId: string): { provider: DurableRouteProvider; objectType: DurableObjectType } | null {
  if (connectorId.startsWith('pancake-pos')) return { provider: 'pancake', objectType: 'pos_order' };
  if (connectorId.startsWith('pancake')) return { provider: 'pancake', objectType: 'conversation_message' };
  if (connectorId.startsWith('meta-lead')) return { provider: 'meta-ads', objectType: 'lead_form_submission' };
  if (connectorId.startsWith('meta')) return { provider: 'meta-ads', objectType: 'ads_reporting_observation' };
  if (connectorId.startsWith('tiktok')) return { provider: 'tiktok-ads', objectType: 'ads_reporting_observation' };
  if (connectorId.startsWith('google-ads')) return { provider: 'google-ads', objectType: 'ads_reporting_observation' };
  return null;
}

async function applyPostBindSideEffects(input: {
  readonly repo: AccountFirstRepository;
  readonly sourceConnections?: SourceConnectionMetadataUpdater | null;
  readonly adaptiveRegistry?: Pick<AdaptiveAcquisitionStorePort, 'upsertRoute'> | null;
  readonly actor: AuthContext;
  readonly connectorId: string;
  readonly executionMode: 'synthetic' | 'live';
  readonly grantId: string;
  readonly bindings: readonly BindingInsert[];
}): Promise<void> {
  const mapped = resolveAdaptiveProviderAndObject(input.connectorId);
  for (const b of input.bindings) {
    const meta = { pageName: b.displayName, pagePlatform: b.pagePlatform ?? null, pageAvatarUrl: b.pageAvatarUrl ?? null };
    if (input.sourceConnections?.updateConnectionMetadata) {
      await input.sourceConnections.updateConnectionMetadata(input.actor, b.sourceConnectionId, meta).catch(() => undefined);
    } else {
      await input.repo.updateSourceConnectionMetadata(input.actor.workspaceId, b.sourceConnectionId, meta).catch(() => undefined);
    }
    if (input.adaptiveRegistry && mapped) {
      await input.adaptiveRegistry.upsertRoute(input.actor, {
        routeId: `${input.connectorId}:${b.sourceConnectionId}`,
        connectionId: b.sourceConnectionId,
        provider: mapped.provider,
        accountOrResource: b.resourceId,
        objectType: mapped.objectType,
        routeFamily: 'official_rest_sdk_mcp',
        acquisitionModes: ['backfill', 'ongoing_events', 'reconciliation'],
        fieldCoverage: b.selectedDatasets,
        allowedScope: b.capabilities?.length ? b.capabilities : ['read', 'sync'],
        authorizationGrantRef: input.grantId || null,
        credentialId: b.sourceConnectionId,
        qualificationState: input.executionMode === 'live' ? 'QUALIFIED_LIVE' : 'QUALIFIED_OFFLINE',
        freshnessTargetMinutes: 15,
        retentionPolicy: '30d_raw_protected',
        costEstimate: 'zero_native',
        rateLimitBehavior: 'bounded_backoff',
        replaySupport: 'cursor_resumable',
        authorityPrecedence: 100,
        contentPrivacyBoundary: 'metadata_only_adr009',
        lastSuccessAt: null,
        lastFailureReason: null,
        unavailableReason: null,
      }).catch(() => undefined);
    }
  }
}

export function dedupBulkTargets(items: readonly BulkActivationResourceItem[]): BulkActivationResourceItem[] {
  if (!Array.isArray(items) || items.length === 0 || items.length > MAX_ACCOUNT_ACTIVATION_RESOURCES) {
    throw new UniversalMcpError('INPUT_INVALID', 400, `resources must contain 1 to ${MAX_ACCOUNT_ACTIVATION_RESOURCES} items`);
  }
  const map = new Map<string, BulkActivationResourceItem>();
  for (const item of items) {
    const id = typeof item?.resourceId === 'string' ? item.resourceId.trim() : '';
    if (id && !map.has(id)) map.set(id, { ...item, resourceId: id });
  }
  const targets = [...map.values()];
  if (targets.length === 0) throw new UniversalMcpError('INPUT_INVALID', 400, 'At least one valid resourceId is required');
  return targets;
}

export function partitionTargetsIntoBatches<T>(items: readonly T[], batchSize = ACTIVATION_BATCH_SIZE): readonly (readonly T[])[] {
  const safeSize = Math.max(1, Math.min(ACTIVATION_BATCH_SIZE, Math.trunc(batchSize)));
  const chunks: (readonly T[])[] = [];
  for (let i = 0; i < items.length; i += safeSize) {
    chunks.push(items.slice(i, i + safeSize));
  }
  return chunks;
}

export async function activateDirectTokenGrantBulk(input: {
  readonly repo: AccountFirstRepository;
  readonly directDeps: AccountFirstDirectTokenDeps;
  readonly adaptiveRegistry?: Pick<AdaptiveAcquisitionStorePort, 'upsertRoute'> | null;
  readonly sourceConnections?: SourceConnectionMetadataUpdater | null;
  readonly now: () => number;
  readonly actor: AuthContext;
  readonly grantId: string;
  readonly connectorId: AccountCapableDirectTokenConnectorId;
  readonly executionMode: 'synthetic' | 'live';
  readonly payload: { readonly accessToken: string; readonly discoveredResources?: readonly Record<string, unknown>[] | null; readonly providerConfig?: Record<string, unknown> };
  readonly targets: readonly BulkActivationResourceItem[];
  readonly existingAccount: StoredParentAccount | null;
}): Promise<BulkGrantActivationResult> {
  const { repo, directDeps, adaptiveRegistry, sourceConnections, now, actor, grantId, connectorId, executionMode, payload, targets, existingAccount } = input;
  const cfg = payload.providerConfig ?? {};
  const parentAccountId = existingAccount?.id ?? (typeof cfg.parentAccountId === 'string' ? cfg.parentAccountId : randomUUID());
  const resources = (Array.isArray(payload.discoveredResources) ? payload.discoveredResources : []) as unknown as readonly AccountFirstDiscoveredResource[];
  const existingActive = new Map(
    (await repo.listBindingsForAccount(actor.workspaceId, parentAccountId)).filter((b) => b.status === 'active').map((b) => [b.resourceId, b]),
  );
  const activated: BulkActivationResultItem[] = [];
  const failed: BulkActivationFailureItem[] = [];
  const batches = partitionTargetsIntoBatches(targets, ACTIVATION_BATCH_SIZE);
  let accountEnsured = Boolean(existingAccount);

  for (const batch of batches) {
    const newlyBound: BindingInsert[] = [];
    if (connectorId === 'pancake-page-token-api' && directDeps.pancakeToken) {
      const toBind: { readonly item: BulkActivationResourceItem; readonly matched: AccountFirstDiscoveredResource }[] = [];
      for (const item of batch) {
        const prev = existingActive.get(item.resourceId);
        if (prev) {
          activated.push({ resourceId: prev.resourceId, displayName: prev.displayName, connectionId: prev.sourceConnectionId, credentialVersion: 1, status: 'active', reused: true });
          continue;
        }
        const matched = resources.find((r) => r.resourceId === item.resourceId);
        if (!matched) {
          failed.push({ resourceId: item.resourceId, code: 'OAUTH_RESOURCE_NOT_AUTHORIZED', message: 'Resource is not in the authorized discovery list for this account' });
          continue;
        }
        if (matched.isQueryable === false) {
          failed.push({ resourceId: item.resourceId, code: 'OAUTH_RESOURCE_NOT_AUTHORIZED', message: matched.unavailableReason ?? 'Selected resource is not queryable' });
          continue;
        }
        toBind.push({ item, matched });
      }
      if (toBind.length > 0) {
        const byPageId = new Map(toBind.map((entry) => [entry.item.resourceId, entry]));
        const pageBatch = await directDeps.pancakeToken.connectAccountPages(actor, {
          accessToken: payload.accessToken,
          pageIds: toBind.map((e) => e.item.resourceId),
          baseUrl: typeof cfg.baseUrl === 'string' ? cfg.baseUrl : undefined,
        });
        for (const conn of pageBatch.activated) {
          const entry = byPageId.get(conn.pageId);
          const displayName = entry?.item.resourceName ?? entry?.matched.displayName ?? conn.pageId;
          activated.push({ resourceId: conn.pageId, displayName, connectionId: conn.connectionId, credentialVersion: conn.credentialVersion, status: 'active' });
          newlyBound.push({
            sourceConnectionId: conn.connectionId, resourceId: conn.pageId, resourceType: entry?.matched.resourceType ?? 'pancake_page',
            displayName, selectedDatasets: entry?.item.selectedDatasets?.length ? entry.item.selectedDatasets : ['default_readonly'],
            syncWindowDays: Math.min(365, Math.max(1, entry?.item.syncWindowDays ?? 30)),
            pagePlatform: typeof entry?.matched.metadata?.platform === 'string' ? entry.matched.metadata.platform : null,
            pageAvatarUrl: typeof entry?.matched.metadata?.avatarUrl === 'string' ? entry.matched.metadata.avatarUrl : null,
            capabilities: entry?.matched.capabilities,
          });
        }
        for (const fail of pageBatch.failed) {
          const unauthorized = fail.code === 'PAGE_NOT_AUTHORIZED' || fail.code === 'PAGE_NOT_QUERYABLE';
          failed.push({ resourceId: fail.pageId, code: unauthorized ? 'OAUTH_RESOURCE_NOT_AUTHORIZED' : fail.code, message: fail.message });
        }
      }
    } else {
      for (const item of batch) {
        const prev = existingActive.get(item.resourceId);
        if (prev) {
          activated.push({ resourceId: prev.resourceId, displayName: prev.displayName, connectionId: prev.sourceConnectionId, credentialVersion: 1, status: 'active', reused: true });
          continue;
        }
        const matched = resources.find((r) => r.resourceId === item.resourceId);
        if (!matched) {
          failed.push({ resourceId: item.resourceId, code: 'OAUTH_RESOURCE_NOT_AUTHORIZED', message: 'Resource is not in the authorized discovery list for this account' });
          continue;
        }
        try {
          const bound = await bindDirectTokenResource(directDeps, actor, {
            connectorId, executionMode, parentAccountId, accessToken: payload.accessToken,
            endpointUrl: typeof cfg.endpointUrl === 'string' ? cfg.endpointUrl : null,
            baseUrl: typeof cfg.baseUrl === 'string' ? cfg.baseUrl : null,
            authHeaderMode: typeof cfg.authHeaderMode === 'string' ? (cfg.authHeaderMode as McpAuthHeaderMode) : null,
            resource: matched, resourceName: item.resourceName, loginCustomerId: item.loginCustomerId,
          });
          activated.push({ resourceId: bound.resourceId, displayName: bound.displayName, connectionId: bound.connectionId, credentialVersion: bound.credentialVersion, status: 'active' });
          newlyBound.push({
            sourceConnectionId: bound.connectionId, resourceId: bound.resourceId, resourceType: matched.resourceType,
            displayName: bound.displayName, selectedDatasets: item.selectedDatasets?.length ? item.selectedDatasets : ['default_readonly'],
            syncWindowDays: Math.min(365, Math.max(1, item.syncWindowDays ?? 30)),
            pagePlatform: typeof matched.metadata?.platform === 'string' ? matched.metadata.platform : null,
            pageAvatarUrl: typeof matched.metadata?.avatarUrl === 'string' ? matched.metadata.avatarUrl : null,
            capabilities: matched.capabilities,
          });
        } catch (err) {
          failed.push({ resourceId: item.resourceId, code: err instanceof UniversalMcpError ? err.code : 'PROVIDER_UNAVAILABLE', message: err instanceof Error ? err.message : 'Activation failed' });
        }
      }
    }

    if (newlyBound.length > 0) {
      if (!accountEnsured && !(await repo.getAccount(actor.workspaceId, parentAccountId))) {
        const meta = resolveDirectTokenConnectorMeta(connectorId);
        await repo.saveAccountWithResources({
          account: {
            id: parentAccountId, workspaceId: actor.workspaceId, providerFamily: meta.providerFamily,
            connectorId, authStrategy: meta.authStrategy,
            principalLabel: typeof cfg.principalLabel === 'string' ? cfg.principalLabel : meta.displayName,
            lifecycleState: 'ACTIVE', executionMode,
            endpointUrl: typeof cfg.endpointUrl === 'string' ? cfg.endpointUrl : null,
            lastDiscoveredAt: new Date(now()).toISOString(), lastSyncedAt: null, lastErrorCode: null,
            metadata: { grantId, authMode: 'direct-token' }, createdBy: actor.userId,
          },
          resources,
        });
      }
      accountEnsured = true;
      await repo.saveBindings({ workspaceId: actor.workspaceId, parentAccountId, connectorId, createdBy: actor.userId, bindings: newlyBound });
      await applyPostBindSideEffects({ repo, sourceConnections, adaptiveRegistry, actor, connectorId, executionMode, grantId, bindings: newlyBound });
    }
  }
  return Object.freeze({
    grantId, connectorId, parentAccountId, activated: Object.freeze(activated), failed: Object.freeze(failed),
    totalRequested: targets.length, batchCount: batches.length, batchSize: ACTIVATION_BATCH_SIZE,
  });
}

export async function activateMcpOAuthGrantBulk(input: {
  readonly repo: AccountFirstRepository;
  readonly universalMcp: UniversalRemoteMcpService;
  readonly adaptiveRegistry?: Pick<AdaptiveAcquisitionStorePort, 'upsertRoute'> | null;
  readonly sourceConnections?: SourceConnectionMetadataUpdater | null;
  readonly now: () => number;
  readonly actor: AuthContext;
  readonly grantId: string;
  readonly connectorId: OfficialMcpConnectorId;
  readonly executionMode: 'synthetic' | 'live';
  readonly record: { readonly grantId: string; readonly connectorId: string; readonly expiresAt: string; readonly tokenExpiresAt: string | null };
  readonly payload: { readonly accessToken: string; readonly refreshToken?: string | null; readonly grantedScopes?: readonly string[]; readonly discoveredResources?: readonly Record<string, unknown>[] | null; readonly providerConfig?: Record<string, unknown> };
  readonly targets: readonly BulkActivationResourceItem[];
  readonly existingAccount: StoredParentAccount | null;
}): Promise<BulkGrantActivationResult> {
  const { repo, universalMcp, adaptiveRegistry, sourceConnections, now, actor, grantId, connectorId, executionMode, record, payload, targets, existingAccount } = input;
  const view = extractDurableMcpGrantView(record as never, payload);
  const profile = OFFICIAL_MCP_PROFILES[connectorId];
  const parentAccountId = existingAccount?.id ?? (typeof payload.providerConfig?.parentAccountId === 'string' ? payload.providerConfig.parentAccountId : randomUUID());
  const existingActive = new Map(
    (await repo.listBindingsForAccount(actor.workspaceId, parentAccountId)).filter((b) => b.status === 'active').map((b) => [b.resourceId, b]),
  );
  const activated: BulkActivationResultItem[] = [];
  const failed: BulkActivationFailureItem[] = [];
  const batches = partitionTargetsIntoBatches(targets, ACTIVATION_BATCH_SIZE);
  for (const batch of batches) {
    const newlyBound: BindingInsert[] = [];
    for (const item of batch) {
      const prev = existingActive.get(item.resourceId);
      if (prev) {
        activated.push({ resourceId: prev.resourceId, displayName: prev.displayName, connectionId: prev.sourceConnectionId, credentialVersion: 1, status: 'active', reused: true });
        continue;
      }
      const matched = view.resources.find((r) => connectorId === 'meta-ads-mcp' ? isEligibleMetaAccount(r, item.resourceId) : r.resourceId === item.resourceId);
      if (!matched) {
        failed.push({ resourceId: item.resourceId, code: 'OAUTH_RESOURCE_NOT_AUTHORIZED', message: 'Resource is not in the authorized discovery list for this grant' });
        continue;
      }
      try {
        const connected = await universalMcp.connectFromGrantPayload(actor, profile, executionMode, {
          endpointUrl: view.endpointUrl, authHeaderMode: view.authHeaderMode, token: payload.accessToken,
          resourceId: matched.resourceId, resourceName: item.resourceName ?? matched.displayName, loginCustomerId: item.loginCustomerId,
          refreshToken: payload.refreshToken ?? null, tokenExpiresAt: record.tokenExpiresAt, tokenEndpoint: view.tokenEndpoint,
          oauthClientId: view.oauthClientId, oauthClientSecret: view.oauthClientSecret, grantedScopes: payload.grantedScopes,
          dcrUsed: view.dcrUsed, parentAccountId,
          currency: typeof matched.metadata?.currency === 'string' ? matched.metadata.currency : (matched.currency ?? null),
          timezoneName: typeof matched.metadata?.timezoneName === 'string' ? matched.metadata.timezoneName : (matched.timezone ?? null),
        });
        activated.push({ resourceId: connected.resourceId, displayName: item.resourceName ?? matched.displayName, connectionId: connected.connectionId, credentialVersion: connected.credentialVersion, status: 'active' });
        newlyBound.push({
          sourceConnectionId: connected.connectionId, resourceId: connected.resourceId, resourceType: matched.resourceType,
          displayName: item.resourceName ?? matched.displayName, selectedDatasets: item.selectedDatasets?.length ? item.selectedDatasets : ['default_readonly'],
          syncWindowDays: Math.min(365, Math.max(1, item.syncWindowDays ?? 30)),
          pagePlatform: typeof matched.metadata?.platform === 'string' ? matched.metadata.platform : null,
          pageAvatarUrl: typeof matched.metadata?.avatarUrl === 'string' ? matched.metadata.avatarUrl : null,
          capabilities: matched.capabilities,
        });
      } catch (err) {
        failed.push({ resourceId: item.resourceId, code: err instanceof UniversalMcpError ? err.code : 'PROVIDER_UNAVAILABLE', message: err instanceof Error ? err.message : 'Activation failed' });
      }
    }

    if (newlyBound.length > 0) {
      await repo.saveAccountWithResources({
        account: {
          id: parentAccountId, workspaceId: actor.workspaceId, providerFamily: profile.providerId,
          connectorId, authStrategy: 'mcp-oauth2', principalLabel: `${profile.displayName} (${activated.length} nguồn)`,
          lifecycleState: 'ACTIVE', executionMode, endpointUrl: view.endpointUrl,
          lastDiscoveredAt: new Date(now()).toISOString(), lastSyncedAt: null, lastErrorCode: null,
          metadata: { grantId }, createdBy: actor.userId,
        },
        resources: normalizeMcpResourcesForAccountFirst(view.resources),
      });
      await repo.saveBindings({ workspaceId: actor.workspaceId, parentAccountId, connectorId, createdBy: actor.userId, bindings: newlyBound });
      await applyPostBindSideEffects({ repo, sourceConnections, adaptiveRegistry, actor, connectorId, executionMode, grantId, bindings: newlyBound });
    }
  }
  return Object.freeze({
    grantId, connectorId, parentAccountId, activated: Object.freeze(activated), failed: Object.freeze(failed),
    totalRequested: targets.length, batchCount: batches.length, batchSize: ACTIVATION_BATCH_SIZE,
  });
}

export async function activateNativeGrantBulk(input: {
  readonly repo: AccountFirstRepository;
  readonly oauthFlow: OAuthAuthorizationFlowService;
  readonly adaptiveRegistry?: Pick<AdaptiveAcquisitionStorePort, 'upsertRoute'> | null;
  readonly sourceConnections?: SourceConnectionMetadataUpdater | null;
  readonly hasDurableGrantStore: boolean;
  readonly now: () => number;
  readonly actor: AuthContext;
  readonly grantId: string;
  readonly targets: readonly BulkActivationResourceItem[];
  readonly additionalCredentials?: Readonly<Record<string, string>>;
  readonly existingAccount: StoredParentAccount | null;
}): Promise<BulkGrantActivationResult> {
  const { repo, oauthFlow, adaptiveRegistry, sourceConnections, hasDurableGrantStore, now, actor, grantId, targets, additionalCredentials, existingAccount } = input;
  if (!oauthFlow) throw new UniversalMcpError('OAUTH_GRANT_NOT_FOUND', 404, 'OAuth flow service not wired');
  const disc = await oauthFlow.discoverGrantResources(actor, grantId);
  const parentAccountId = existingAccount?.id ?? randomUUID();
  const normalized = normalizeNativeOAuthResourcesForAccountFirst(disc.resources);
  const activated: BulkActivationResultItem[] = [];
  const failed: BulkActivationFailureItem[] = [];
  let executionMode: 'synthetic' | 'live' = 'live';
  const batches = partitionTargetsIntoBatches(targets, ACTIVATION_BATCH_SIZE);
  for (const batch of batches) {
    const newlyBound: BindingInsert[] = [];
    for (const item of batch) {
      try {
        const res = hasDurableGrantStore
          ? await oauthFlow.activateSingleResourceNonDestructive(actor, grantId, {
              resourceId: item.resourceId, ...(additionalCredentials ? { additionalCredentials } : {}),
            })
          : await oauthFlow.activateGrant(actor, grantId, {
              resourceId: item.resourceId, ...(additionalCredentials ? { additionalCredentials } : {}),
            });
        executionMode = res.executionMode;
        const matched = normalized.find((r) => r.resourceId === res.resourceId);
        const displayName = item.resourceName ?? matched?.displayName ?? res.resourceId;
        activated.push({ resourceId: res.resourceId, displayName, connectionId: res.connectionId, credentialVersion: res.credentialVersion, status: 'active' });
        newlyBound.push({
          sourceConnectionId: res.connectionId, resourceId: res.resourceId, resourceType: matched?.resourceType ?? 'resource',
          displayName, selectedDatasets: item.selectedDatasets?.length ? item.selectedDatasets : ['default_readonly'],
          syncWindowDays: Math.min(365, Math.max(1, item.syncWindowDays ?? 30)),
          pagePlatform: typeof matched?.metadata?.platform === 'string' ? matched.metadata.platform : null,
          pageAvatarUrl: typeof matched?.metadata?.avatarUrl === 'string' ? matched.metadata.avatarUrl : null,
          capabilities: matched?.capabilities,
        });
      } catch (err) {
        failed.push({
          resourceId: item.resourceId,
          code: err && typeof err === 'object' && 'code' in err ? String((err as { code: unknown }).code) : 'ACTIVATION_FAILED',
          message: err instanceof Error ? err.message : 'Activation failed',
        });
      }
    }

    if (newlyBound.length > 0) {
      await repo.saveAccountWithResources({
        account: {
          id: parentAccountId, workspaceId: actor.workspaceId, providerFamily: disc.providerFamily,
          connectorId: disc.connectorId, authStrategy: 'oauth2-auth-code',
          principalLabel: `${disc.providerFamily} OAuth (${activated.length} nguồn)`,
          lifecycleState: 'ACTIVE', executionMode, endpointUrl: null,
          lastDiscoveredAt: new Date(now()).toISOString(), lastSyncedAt: null, lastErrorCode: null,
          metadata: { grantId }, createdBy: actor.userId,
        },
        resources: normalized,
      });
      await repo.saveBindings({ workspaceId: actor.workspaceId, parentAccountId, connectorId: disc.connectorId, createdBy: actor.userId, bindings: newlyBound });
      await applyPostBindSideEffects({ repo, sourceConnections, adaptiveRegistry, actor, connectorId: disc.connectorId, executionMode, grantId, bindings: newlyBound });
    }
  }
  return Object.freeze({
    grantId, connectorId: disc.connectorId, parentAccountId, activated: Object.freeze(activated), failed: Object.freeze(failed),
    totalRequested: targets.length, batchCount: batches.length, batchSize: ACTIVATION_BATCH_SIZE,
  });
}
