import { randomBytes, randomUUID } from 'node:crypto';
import type { AuthContext } from '../../ports/auth';
import type { ConnectorCapability, CredentialBrokerPort } from '../../ports/connector-credential-bundle';
import type { ExchangedOAuthGrantRecord, ExchangedOAuthGrantStore } from '../../ports/exchanged-oauth-grant';
import type { LiveAdsBindingRecorder } from './meta-system-user-connector.service';
import { buildActivatedOAuthBundle, type DiscoveredOAuthResource } from './oauth-grant-lifecycle';
import type { DeploymentOAuthClientConfig, StrategicOAuthConnectorId, StrategicOAuthProviderDefinition } from './oauth-provider-descriptors';
import { mapOAuthBrokerError, OAuthFlowError, resolveOAuthActivatedApiBaseUrl, type OAuthActivateGrantResult, type OAuthSourceConnectionPort } from './oauth-flow-types';
import type { ProviderExecutionMode } from '../../ports/runtime-policy';
import { UniversalMcpError, type DiscoveredMcpResource } from './universal-remote-mcp-helpers';
import type { McpAuthHeaderMode, OfficialMcpConnectorId } from './official-mcp-profiles';

const DEFAULT_GRANT_TTL_MS = 10 * 60_000;
const ACTIVATION_CLAIM_TTL_MS = 60_000;

export function mapDurableGrantErrorToOAuth(error: unknown): OAuthFlowError {
  if (error instanceof OAuthFlowError) return error;
  const msg = error instanceof Error ? error.message : '';
  if (msg === 'OAUTH_GRANT_ALREADY_COMMITTED') {
    return new OAuthFlowError('OAUTH_GRANT_ALREADY_COMMITTED', 409, 'Pending OAuth grant has already persisted a connection; retry activation to complete');
  }
  if (msg === 'OAUTH_GRANT_RESOURCE_MISMATCH') {
    return new OAuthFlowError('OAUTH_GRANT_RESOURCE_MISMATCH', 409, 'Pending OAuth grant already persisted a different resourceId');
  }
  if (msg === 'OAUTH_GRANT_CLAIM_CONFLICT') {
    return new OAuthFlowError('OAUTH_GRANT_ALREADY_ACTIVATING', 409, 'Pending OAuth grant activation is already in progress');
  }
  if (msg === 'OAUTH_GRANT_FINALIZE_CONFLICT' || msg === 'OAUTH_GRANT_NOT_CANCELLABLE' || msg === 'OAUTH_GRANT_NOT_MUTABLE') {
    return new OAuthFlowError('OAUTH_GRANT_EXPIRED', 410, 'Pending OAuth grant is no longer active');
  }
  if (msg === 'OAUTH_GRANT_NOT_FOUND' || msg === 'OAUTH_GRANT_PAYLOAD_UNAVAILABLE') {
    return new OAuthFlowError('OAUTH_GRANT_NOT_FOUND', 404, 'Pending OAuth grant was not found or expired');
  }
  return new OAuthFlowError('OAUTH_CUSTODY_UNAVAILABLE', 503, 'Durable OAuth grant storage error');
}

export function mapDurableGrantErrorToMcp(error: unknown): UniversalMcpError {
  if (error instanceof UniversalMcpError) return error;
  const msg = error instanceof Error ? error.message : '';
  if (msg === 'OAUTH_GRANT_ALREADY_COMMITTED') {
    return new UniversalMcpError('OAUTH_GRANT_ALREADY_COMMITTED', 409, 'Pending MCP OAuth grant has already persisted a connection; retry activation to complete');
  }
  if (msg === 'OAUTH_GRANT_RESOURCE_MISMATCH') {
    return new UniversalMcpError('OAUTH_GRANT_RESOURCE_MISMATCH', 409, 'Pending MCP OAuth grant already persisted a different resourceId');
  }
  if (msg === 'OAUTH_GRANT_CLAIM_CONFLICT') {
    return new UniversalMcpError('OAUTH_GRANT_MISMATCH', 409, 'Pending MCP OAuth grant activation is already in progress');
  }
  if (msg === 'OAUTH_GRANT_FINALIZE_CONFLICT' || msg === 'OAUTH_GRANT_NOT_CANCELLABLE' || msg === 'OAUTH_GRANT_NOT_MUTABLE') {
    return new UniversalMcpError('OAUTH_GRANT_EXPIRED', 410, 'Pending MCP OAuth grant is no longer active');
  }
  if (msg === 'OAUTH_GRANT_NOT_FOUND' || msg === 'OAUTH_GRANT_PAYLOAD_UNAVAILABLE') {
    return new UniversalMcpError('OAUTH_GRANT_NOT_FOUND', 404, 'Pending MCP OAuth grant was not found or expired');
  }
  return new UniversalMcpError('PROVIDER_UNAVAILABLE', 503, 'Durable MCP OAuth grant storage error');
}

export function newGrantId(prefix: 'oauth-grant' | 'mcp-grant'): string {
  return `${prefix}-${randomBytes(18).toString('base64url')}`;
}

export async function createNativeDurableGrant(
  store: ExchangedOAuthGrantStore,
  input: {
    readonly actor: AuthContext;
    readonly connectorId: StrategicOAuthConnectorId;
    readonly executionMode: Exclude<ProviderExecutionMode, 'disabled'>;
    readonly nowMs: number;
    readonly ttlMs?: number;
    readonly grantedScopes: readonly string[];
    readonly tokenExpiresAt: string | null;
    readonly accessToken: string;
    readonly refreshToken: string | null;
    readonly tokenType: string;
    readonly oauthClientId: string;
    readonly oauthConfigSource: 'workspace' | 'deployment';
  },
): Promise<ExchangedOAuthGrantRecord> {
  const grantId = newGrantId('oauth-grant');
  const expiresAt = new Date(input.nowMs + (input.ttlMs ?? DEFAULT_GRANT_TTL_MS)).toISOString();
  return store.create({
    grantId,
    actor: input.actor,
    connectorId: input.connectorId,
    grantKind: 'native-oauth',
    executionMode: input.executionMode,
    expiresAt,
    tokenExpiresAt: input.tokenExpiresAt,
    payload: {
      accessToken: input.accessToken,
      refreshToken: input.refreshToken,
      tokenType: input.tokenType,
      grantedScopes: input.grantedScopes,
      discoveredResources: null,
      providerConfig: {
        oauthClientId: input.oauthClientId,
        oauthConfigSource: input.oauthConfigSource,
      },
    },
  });
}

export async function bindAdsReportingIfApplicable(
  recorder: LiveAdsBindingRecorder | null,
  actor: AuthContext,
  provider: StrategicOAuthProviderDefinition,
  connectionId: string,
  resourceId: string,
  credentialVersion: number,
  executionMode: Exclude<ProviderExecutionMode, 'disabled'>,
): Promise<void> {
  if (!recorder) return;
  if (provider.sourceProvider !== 'meta-ads' && provider.sourceProvider !== 'tiktok-ads' && provider.sourceProvider !== 'google-ads') {
    return;
  }
  if (provider.connectorId !== 'meta-ads-oauth' && provider.connectorId !== 'tiktok-ads-oauth' && provider.connectorId !== 'google-ads-oauth') {
    return;
  }
  await recorder.bindReportingAccount(actor, {
    connectionId,
    provider: provider.sourceProvider,
    connectorId: provider.connectorId,
    accountScope: resourceId,
    credentialVersion,
    executionMode,
  });
}

export async function runFencedDurableActivation<T>(input: {
  readonly store: ExchangedOAuthGrantStore;
  readonly actor: AuthContext;
  readonly grantId: string;
  readonly expectedResourceId: string;
  readonly mapError: (err: unknown) => Error;
  readonly onRecoverPersisted: (claimed: ExchangedOAuthGrantRecord, claimToken: string) => Promise<T>;
  readonly onClaimed: (claimToken: string) => Promise<{
    readonly connectionId: string;
    readonly credentialVersion: number;
    readonly resourceId: string;
    readonly result: T;
    readonly rollback: () => Promise<void>;
  }>;
}): Promise<T> {
  const claimToken = randomUUID();
  let claimed: ExchangedOAuthGrantRecord;
  try {
    claimed = await input.store.claim(input.actor, input.grantId, claimToken, ACTIVATION_CLAIM_TTL_MS);
  } catch (err) {
    throw input.mapError(err);
  }

  // Crash-recovery path: a prior worker durably recorded connection/credential persistence before dying.
  if (claimed.activationPhase === 'persisted' && claimed.persistedConnectionId) {
    if (claimed.persistedResourceId && claimed.persistedResourceId !== input.expectedResourceId) {
      await input.store.release(input.actor, input.grantId, claimToken).catch(() => undefined);
      throw input.mapError(new Error('OAUTH_GRANT_RESOURCE_MISMATCH'));
    }
    try {
      const recovered = await input.onRecoverPersisted(claimed, claimToken);
      await input.store.finalize(input.actor, input.grantId, claimToken, claimed.persistedConnectionId);
      return recovered;
    } catch (err) {
      await input.store.release(input.actor, input.grantId, claimToken).catch(() => undefined);
      throw input.mapError(err);
    }
  }

  let persistedSideEffect: {
    readonly connectionId: string;
    readonly credentialVersion: number;
    readonly resourceId: string;
    readonly result: T;
    readonly rollback: () => Promise<void>;
  } | null = null;
  let durablyCheckpointed = false;
  try {
    persistedSideEffect = await input.onClaimed(claimToken);
    try {
      await input.store.recordPersistedSideEffect(input.actor, input.grantId, claimToken, {
        connectionId: persistedSideEffect.connectionId,
        credentialVersion: persistedSideEffect.credentialVersion,
        resourceId: persistedSideEffect.resourceId,
      });
      durablyCheckpointed = true;
    } catch (checkpointErr) {
      // Safe compensation: cancel/reclaim won BEFORE durable checkpoint — revoke ONLY our own uncommitted connection.
      await persistedSideEffect.rollback().catch(() => undefined);
      throw input.mapError(checkpointErr);
    }
    try {
      await input.store.finalize(input.actor, input.grantId, claimToken, persistedSideEffect.connectionId);
    } catch (finalizeErr) {
      // Do NOT revoke after durable checkpoint; a subsequent retry/reclaim will deterministically recover and finalize.
      throw input.mapError(finalizeErr);
    }
    return persistedSideEffect.result;
  } catch (err) {
    if (!persistedSideEffect || durablyCheckpointed) {
      await input.store.release(input.actor, input.grantId, claimToken).catch(() => undefined);
    }
    throw err;
  }
}

export function extractDurableMcpGrantView(
  record: ExchangedOAuthGrantRecord,
  payload: { readonly discoveredResources?: readonly Record<string, unknown>[] | null; readonly providerConfig?: Record<string, unknown> },
): {
  readonly grantId: string;
  readonly connectorId: OfficialMcpConnectorId;
  readonly endpointUrl: string;
  readonly authHeaderMode: McpAuthHeaderMode;
  readonly resources: readonly DiscoveredMcpResource[];
  readonly grantExpiresAt: string;
  readonly discoveryState: string;
  readonly lastDiscoveryError: string | null;
  readonly tokenEndpoint: string | null;
  readonly oauthClientId: string | null;
  readonly oauthClientSecret: string | null;
  readonly dcrUsed: boolean;
} {
  const cfg = payload.providerConfig ?? {};
  const endpointUrl = typeof cfg.endpointUrl === 'string' ? cfg.endpointUrl : '';
  const authHeaderMode = (typeof cfg.authHeaderMode === 'string' ? cfg.authHeaderMode : 'authorization-bearer') as McpAuthHeaderMode;
  const resources = Array.isArray(payload.discoveredResources)
    ? (payload.discoveredResources as unknown as readonly DiscoveredMcpResource[])
    : [];
  const discoveryState = typeof cfg.discoveryState === 'string'
    ? cfg.discoveryState
    : (resources.length > 0 ? 'RESOURCE_SELECTION_REQUIRED' : 'DISCOVERY_PENDING');
  return Object.freeze({
    grantId: record.grantId,
    connectorId: record.connectorId as OfficialMcpConnectorId,
    endpointUrl,
    authHeaderMode,
    resources,
    grantExpiresAt: record.expiresAt,
    discoveryState,
    lastDiscoveryError: typeof cfg.lastDiscoveryError === 'string' ? cfg.lastDiscoveryError : null,
    tokenEndpoint: typeof cfg.tokenEndpoint === 'string' ? cfg.tokenEndpoint : null,
    oauthClientId: typeof cfg.oauthClientId === 'string' ? cfg.oauthClientId : null,
    oauthClientSecret: typeof cfg.oauthClientSecret === 'string' ? cfg.oauthClientSecret : null,
    dcrUsed: cfg.dcrUsed === true,
  });
}

export function extractNativeDiscoveredResources(
  raw: readonly Record<string, unknown>[] | null | undefined,
): readonly DiscoveredOAuthResource[] | null {
  return Array.isArray(raw) ? (raw as unknown as readonly DiscoveredOAuthResource[]) : null;
}

export async function runDurableNativeDiscovery<TConfig>(input: {
  readonly store: ExchangedOAuthGrantStore;
  readonly admin: AuthContext;
  readonly grantId: string;
  readonly resolveProvider: (connectorId: string) => StrategicOAuthProviderDefinition;
  readonly boundConfig: (actor: AuthContext, provider: StrategicOAuthProviderDefinition, cfg: Record<string, unknown>) => Promise<TConfig>;
  readonly discover: (provider: StrategicOAuthProviderDefinition, config: TConfig, accessToken: string) => Promise<
    { readonly ok: true; readonly data: { readonly resources: readonly DiscoveredOAuthResource[]; readonly pageAccessTokens?: Readonly<Record<string, string>> } }
    | { readonly ok: false; readonly status: number; readonly reason: string }
  >;
}) {
  const trimmed = typeof input.grantId === 'string' ? input.grantId.trim() : '';
  if (!trimmed || trimmed.length > 256) throw new OAuthFlowError('INPUT_INVALID', 400, 'grantId is required');
  const record = await input.store.lookup(input.admin, trimmed);
  if (!record || record.grantKind !== 'native-oauth') throw new OAuthFlowError('OAUTH_GRANT_NOT_FOUND', 404, 'Pending OAuth grant was not found or expired');
  const provider = input.resolveProvider(record.connectorId);
  const payload = await input.store.openPayload(input.admin, trimmed).catch((e) => { throw mapDurableGrantErrorToOAuth(e); });
  const config = await input.boundConfig(input.admin, provider, payload.providerConfig ?? {});
  const discovered = await input.discover(provider, config, payload.accessToken);
  if (!discovered.ok) throw new OAuthFlowError('OAUTH_RESOURCE_DISCOVERY_FAILED', discovered.status, discovered.reason);
  await input.store.updateDiscovery(
    input.admin, trimmed, discovered.data.resources as unknown as readonly Record<string, unknown>[],
    discovered.data.pageAccessTokens ? { pageAccessTokens: discovered.data.pageAccessTokens } : undefined,
  ).catch((e) => { throw mapDurableGrantErrorToOAuth(e); });
  return Object.freeze({
    grantId: record.grantId, connectorId: provider.connectorId, providerFamily: provider.providerFamily,
    resourceDiscoveryKind: provider.resourceDiscoveryKind, resources: discovered.data.resources,
    additionalCredentialsRequired: provider.additionalCredentialsRequired,
    providerScopeIsReadOnly: provider.providerScopeIsReadOnly, readOnlyEnforcement: provider.readOnlyEnforcement,
    grantExpiresAt: record.expiresAt,
  });
}

export async function runDurableNativeActivation<TConfig, TResult>(input: {
  readonly store: ExchangedOAuthGrantStore;
  readonly admin: AuthContext;
  readonly grantId: string;
  readonly resourceId: string;
  readonly resolveProvider: (connectorId: string) => StrategicOAuthProviderDefinition;
  readonly requireExecutionMode: (actor: AuthContext, connectorId: string) => Exclude<ProviderExecutionMode, 'disabled'>;
  readonly boundConfig: (actor: AuthContext, provider: StrategicOAuthProviderDefinition, cfg: Record<string, unknown>) => Promise<TConfig>;
  readonly discover: (provider: StrategicOAuthProviderDefinition, config: TConfig, accessToken: string) => Promise<
    { readonly ok: true; readonly data: { readonly resources: readonly DiscoveredOAuthResource[]; readonly pageAccessTokens?: Readonly<Record<string, string>> } }
    | { readonly ok: false; readonly status: number; readonly reason: string }
  >;
  readonly persist: (params: {
    readonly provider: StrategicOAuthProviderDefinition;
    readonly executionMode: Exclude<ProviderExecutionMode, 'disabled'>;
    readonly selectedResource: DiscoveredOAuthResource;
    readonly payload: { readonly accessToken: string; readonly refreshToken: string | null; readonly tokenType: string; readonly oauthClientId?: string; readonly oauthConfigSource?: 'workspace' | 'deployment'; readonly pageAccessTokens?: Readonly<Record<string, string>> };
    readonly grantedScopes: readonly string[];
    readonly tokenExpiresAt: string | null;
  }) => Promise<{ readonly connectionId: string; readonly credentialVersion: number; readonly output: TResult; readonly rollback: () => Promise<void> }>;
  readonly recoverPersisted: (params: {
    readonly provider: StrategicOAuthProviderDefinition;
    readonly executionMode: Exclude<ProviderExecutionMode, 'disabled'>;
    readonly connectionId: string;
    readonly credentialVersion: number;
    readonly resourceId: string;
    readonly grantedScopes: readonly string[];
    readonly tokenExpiresAt: string | null;
  }) => Promise<TResult>;
}): Promise<TResult> {
  const record = await input.store.lookup(input.admin, input.grantId);
  if (!record || record.grantKind !== 'native-oauth') {
    throw new OAuthFlowError('OAUTH_GRANT_NOT_FOUND', 404, 'Pending OAuth grant was not found or expired');
  }
  const provider = input.resolveProvider(record.connectorId);
  const executionMode = input.requireExecutionMode(input.admin, provider.connectorId);
  return runFencedDurableActivation({
    store: input.store, actor: input.admin, grantId: input.grantId,
    expectedResourceId: input.resourceId, mapError: mapDurableGrantErrorToOAuth,
    onRecoverPersisted: async (claimed, claimToken) => {
      const payload = await input.store.openClaimedPayload(input.admin, input.grantId, claimToken).catch(() => null);
      return input.recoverPersisted({
        provider, executionMode,
        connectionId: claimed.persistedConnectionId!,
        credentialVersion: claimed.persistedCredentialVersion ?? 1,
        resourceId: claimed.persistedResourceId ?? input.resourceId,
        grantedScopes: payload?.grantedScopes ?? provider.requestedScopes,
        tokenExpiresAt: claimed.tokenExpiresAt,
      });
    },
    onClaimed: async (claimToken) => {
      let payload = await input.store.openClaimedPayload(input.admin, input.grantId, claimToken).catch((e) => { throw mapDurableGrantErrorToOAuth(e); });
      let resources = extractNativeDiscoveredResources(payload.discoveredResources);
      if (resources === null) {
        const cfg = await input.boundConfig(input.admin, provider, payload.providerConfig ?? {});
        const discovered = await input.discover(provider, cfg, payload.accessToken);
        if (!discovered.ok) throw new OAuthFlowError('OAUTH_RESOURCE_DISCOVERY_FAILED', discovered.status, discovered.reason);
        await input.store.updateDiscovery(
          input.admin, input.grantId, discovered.data.resources as unknown as readonly Record<string, unknown>[],
          discovered.data.pageAccessTokens ? { pageAccessTokens: discovered.data.pageAccessTokens } : undefined,
        ).catch((e) => { throw mapDurableGrantErrorToOAuth(e); });
        payload = await input.store.openClaimedPayload(input.admin, input.grantId, claimToken).catch((e) => { throw mapDurableGrantErrorToOAuth(e); });
        resources = discovered.data.resources;
      }
      const selectedResource = (resources ?? []).find((item) => item.resourceId === input.resourceId);
      if (!selectedResource) {
        throw new OAuthFlowError('OAUTH_RESOURCE_NOT_AUTHORIZED', 403, 'Selected resourceId is not in the provider-authorized resource list for this grant');
      }
      const cfg = (payload.providerConfig ?? {}) as Record<string, unknown>;
      const persisted = await input.persist({
        provider, executionMode, selectedResource,
        payload: {
          accessToken: payload.accessToken, refreshToken: payload.refreshToken ?? null,
          tokenType: payload.tokenType ?? 'Bearer',
          oauthClientId: typeof cfg.oauthClientId === 'string' ? cfg.oauthClientId : undefined,
          oauthConfigSource: cfg.oauthConfigSource === 'workspace' ? 'workspace' : 'deployment',
          pageAccessTokens: cfg.pageAccessTokens as Record<string, string> | undefined,
        },
        grantedScopes: payload.grantedScopes ?? provider.requestedScopes,
        tokenExpiresAt: record.tokenExpiresAt,
      });
      return {
        connectionId: persisted.connectionId,
        credentialVersion: persisted.credentialVersion,
        resourceId: input.resourceId,
        result: persisted.output,
        rollback: persisted.rollback,
      };
    },
  });
}

export async function persistActivatedNativeOAuthConnection(input: {
  readonly admin: AuthContext;
  readonly provider: StrategicOAuthProviderDefinition;
  readonly executionMode: Exclude<ProviderExecutionMode, 'disabled'>;
  readonly resourceId: string;
  readonly selectedResource: DiscoveredOAuthResource;
  readonly payload: { readonly accessToken: string; readonly refreshToken: string | null; readonly tokenType: string; readonly oauthClientId?: string; readonly oauthConfigSource?: 'workspace' | 'deployment'; readonly pageAccessTokens?: Readonly<Record<string, string>> };
  readonly grantedScopes: readonly string[];
  readonly tokenExpiresAt: string | null;
  readonly additionalCredentials?: Readonly<Record<string, string>>;
  readonly syntheticApiBaseUrl: string | undefined;
  readonly app: DeploymentOAuthClientConfig;
  readonly source: OAuthSourceConnectionPort;
  readonly broker: CredentialBrokerPort;
  readonly adsBindingRecorder: LiveAdsBindingRecorder | null;
  readonly callSource: <T>(fn: () => Promise<T>) => Promise<T>;
}): Promise<{ readonly connectionId: string; readonly credentialVersion: number; readonly rollback: () => Promise<void>; readonly output: OAuthActivateGrantResult }> {
  const { admin, provider, executionMode, resourceId, selectedResource, payload, grantedScopes, tokenExpiresAt, additionalCredentials, syntheticApiBaseUrl, app, source, broker, adsBindingRecorder, callSource } = input;
  const apiBaseUrl = resolveOAuthActivatedApiBaseUrl(executionMode, syntheticApiBaseUrl, provider.defaultApiBaseUrl);
  const discoveredLoginCustomerId = typeof selectedResource.metadata.loginCustomerId === 'string' ? selectedResource.metadata.loginCustomerId : null;
  const built = buildActivatedOAuthBundle({
    provider, resourceId, payload, grantedScopes, tokenExpiresAt, additionalCredentials, discoveredLoginCustomerId, apiBaseUrl,
  });
  if (!built.ok) throw new OAuthFlowError('INPUT_INVALID', 400, built.reason);
  const route = executionMode === 'live' ? provider.liveRoute : provider.syntheticRoute;
  const connection = await callSource(() => source.createConnection(admin, { provider: provider.sourceProvider, route, pageId: resourceId }));
  const allowedCapabilities: readonly ConnectorCapability[] = ['read', 'validate', 'sync'];
  let metadata;
  try {
    metadata = await broker.store(admin, {
      workspaceId: admin.workspaceId, connectionId: connection.id, connectorId: provider.connectorId,
      resourceId, bundle: { ...built.bundle, oauthClientId: app.clientId, oauthConfigSource: app.source ?? 'deployment' },
      allowedCapabilities, allowedExecutionModes: [executionMode],
      expiresAt: built.bundle.refreshToken ? null : tokenExpiresAt,
    });
    await bindAdsReportingIfApplicable(adsBindingRecorder, admin, provider, connection.id, resourceId, metadata.credentialVersion, executionMode);
  } catch (error) {
    await broker.revoke(admin, connection.id).catch(() => undefined);
    await source.revokeConnection(admin, connection.id).catch(() => undefined);
    throw mapOAuthBrokerError(error);
  }
  return {
    connectionId: connection.id,
    credentialVersion: metadata.credentialVersion,
    rollback: async () => {
      await broker.revoke(admin, connection.id).catch(() => undefined);
      await source.revokeConnection(admin, connection.id).catch(() => undefined);
    },
    output: Object.freeze({
      status: 'ACTIVE' as const, connectionId: connection.id, connectorId: provider.connectorId,
      provider: provider.sourceProvider, resourceId, credentialVersion: metadata.credentialVersion,
      executionMode, grantedScopes, expiresAt: tokenExpiresAt,
      providerScopeIsReadOnly: provider.providerScopeIsReadOnly, readOnlyEnforcement: provider.readOnlyEnforcement,
      activatedAt: metadata.rotatedAt,
    }),
  };
}

export async function runDurableMcpCallbackSave(input: {
  readonly store: ExchangedOAuthGrantStore;
  readonly actor: AuthContext;
  readonly connectorId: OfficialMcpConnectorId;
  readonly mode: Exclude<ProviderExecutionMode, 'disabled'>;
  readonly expiresAt: string;
  readonly tokenExpiresAt: string | null;
  readonly accessToken: string;
  readonly refreshToken: string | null;
  readonly grantedScopes: readonly string[];
  readonly endpointUrl: string;
  readonly resources: readonly DiscoveredMcpResource[];
  readonly discoveryState?: string;
  readonly lastDiscoveryError?: string | null;
  readonly tokenEndpoint?: string | null;
  readonly oauthClientId?: string | null;
  readonly oauthClientSecret?: string | null;
  readonly dcrUsed?: boolean;
}): Promise<string> {
  const grantId = newGrantId('mcp-grant');
  await input.store.create({
    grantId, actor: input.actor, connectorId: input.connectorId, grantKind: 'mcp-oauth', executionMode: input.mode,
    expiresAt: input.expiresAt, tokenExpiresAt: input.tokenExpiresAt,
    payload: {
      accessToken: input.accessToken, refreshToken: input.refreshToken, grantedScopes: input.grantedScopes,
      discoveredResources: input.resources as unknown as readonly Record<string, unknown>[],
      providerConfig: {
        endpointUrl: input.endpointUrl,
        authHeaderMode: 'authorization-bearer',
        discoveryState: input.discoveryState ?? 'DISCOVERY_PENDING',
        ...(input.lastDiscoveryError ? { lastDiscoveryError: input.lastDiscoveryError } : {}),
        ...(input.tokenEndpoint ? { tokenEndpoint: input.tokenEndpoint } : {}),
        ...(input.oauthClientId ? { oauthClientId: input.oauthClientId } : {}),
        ...(input.oauthClientSecret ? { oauthClientSecret: input.oauthClientSecret } : {}),
        ...(input.dcrUsed !== undefined ? { dcrUsed: input.dcrUsed } : {}),
      },
    },
  });
  return grantId;
}

export async function readDurableMcpGrant(
  store: ExchangedOAuthGrantStore,
  actor: AuthContext,
  grantId: string,
) {
  const record = await store.lookup(actor, grantId);
  if (!record || record.grantKind !== 'mcp-oauth') throw new UniversalMcpError('OAUTH_GRANT_NOT_FOUND', 404);
  const payload = await store.openPayload(actor, grantId).catch((e) => { throw mapDurableGrantErrorToMcp(e); });
  const view = extractDurableMcpGrantView(record, payload);
  return Object.freeze({
    grantId: view.grantId, connectorId: view.connectorId, endpointUrl: view.endpointUrl,
    resources: view.resources, grantExpiresAt: view.grantExpiresAt,
    discoveryState: view.discoveryState, lastDiscoveryError: view.lastDiscoveryError,
  });
}

export async function runDurableMcpActivation<T extends { readonly connectionId: string; readonly credentialVersion: number }>(input: {
  readonly store: ExchangedOAuthGrantStore;
  readonly actor: AuthContext;
  readonly grantId: string;
  readonly resourceId: string;
  readonly normalizeResourceId?: (connectorId: OfficialMcpConnectorId, rawId: string) => string;
  readonly validateResource: (connectorId: OfficialMcpConnectorId, resources: readonly DiscoveredMcpResource[], resourceId: string) => { readonly mode: Exclude<ProviderExecutionMode, 'disabled'>; readonly normalizedId: string };
  readonly persist: (params: {
    readonly connectorId: OfficialMcpConnectorId; readonly mode: Exclude<ProviderExecutionMode, 'disabled'>;
    readonly endpointUrl: string; readonly authHeaderMode: McpAuthHeaderMode; readonly token: string; readonly resourceId: string;
    readonly refreshToken?: string | null; readonly tokenExpiresAt?: string | null;
    readonly tokenEndpoint?: string | null; readonly oauthClientId?: string | null;
    readonly oauthClientSecret?: string | null; readonly grantedScopes?: readonly string[];
    readonly dcrUsed?: boolean; readonly resource?: DiscoveredMcpResource;
  }) => Promise<{ readonly result: T; readonly rollback: () => Promise<void> }>;
  readonly recoverPersisted: (params: {
    readonly connectorId: OfficialMcpConnectorId; readonly mode: Exclude<ProviderExecutionMode, 'disabled'>;
    readonly connectionId: string; readonly credentialVersion: number; readonly resourceId: string;
    readonly endpointUrl: string; readonly authHeaderMode: McpAuthHeaderMode;
  }) => Promise<T>;
}): Promise<T> {
  const record = await input.store.lookup(input.actor, input.grantId);
  if (!record || record.grantKind !== 'mcp-oauth') throw new UniversalMcpError('OAUTH_GRANT_NOT_FOUND', 404);
  const connectorId = record.connectorId as OfficialMcpConnectorId;
  const expectedResourceId = input.normalizeResourceId
    ? input.normalizeResourceId(connectorId, input.resourceId)
    : input.resourceId.trim();
  return runFencedDurableActivation({
    store: input.store, actor: input.actor, grantId: input.grantId,
    expectedResourceId, mapError: mapDurableGrantErrorToMcp,
    onRecoverPersisted: async (claimed, claimToken) => {
      const payload = await input.store.openClaimedPayload(input.actor, input.grantId, claimToken).catch(() => null);
      const view = extractDurableMcpGrantView(claimed, payload ?? {});
      return input.recoverPersisted({
        connectorId, mode: claimed.executionMode,
        connectionId: claimed.persistedConnectionId!,
        credentialVersion: claimed.persistedCredentialVersion ?? 1,
        resourceId: claimed.persistedResourceId ?? expectedResourceId,
        endpointUrl: view.endpointUrl, authHeaderMode: view.authHeaderMode,
      });
    },
    onClaimed: async (claimToken) => {
      const payload = await input.store.openClaimedPayload(input.actor, input.grantId, claimToken).catch((e) => { throw mapDurableGrantErrorToMcp(e); });
      const view = extractDurableMcpGrantView(record, payload);
      const { mode, normalizedId } = input.validateResource(connectorId, view.resources, input.resourceId);
      const matchedResource = view.resources.find((r) => r.resourceId === normalizedId);
      const persisted = await input.persist({
        connectorId, mode, endpointUrl: view.endpointUrl, authHeaderMode: view.authHeaderMode,
        token: payload.accessToken, resourceId: normalizedId,
        refreshToken: payload.refreshToken ?? null,
        tokenExpiresAt: record.tokenExpiresAt,
        tokenEndpoint: view.tokenEndpoint,
        oauthClientId: view.oauthClientId,
        oauthClientSecret: view.oauthClientSecret,
        grantedScopes: payload.grantedScopes,
        dcrUsed: view.dcrUsed,
        resource: matchedResource,
      });
      return {
        connectionId: persisted.result.connectionId,
        credentialVersion: persisted.result.credentialVersion,
        resourceId: normalizedId,
        result: persisted.result,
        rollback: persisted.rollback,
      };
    },
  });
}
