import { CredentialBrokerError, type ConnectorCapability, type CredentialBrokerPort, type McpTokenBundle } from '../../ports/connector-credential-bundle';
import type { AuthContext } from '../../ports/auth';
import type { ExchangedOAuthGrantStore } from '../../ports/exchanged-oauth-grant';
import type { ProviderExecutionMode } from '../../ports/runtime-policy';
import { SourceIntegrationError } from '../../ports/source-observation';
import { runDurableMcpActivation, runDurableMcpCallbackSave } from './exchanged-grant-bridge';
import { normalizeGoogleAdsCustomerId } from './google-ads-oauth-connector.service';
import { isEligibleMetaAccount } from './meta-ads-mcp-report';
import { OFFICIAL_MCP_PROFILES, type McpAuthHeaderMode, type OfficialMcpConnectorId, type OfficialMcpProfile } from './official-mcp-profiles';
import {
  APP_INTEGRATIONS_BASE, mapUniversalMcpSourceError, PendingMcpGrantStore, pickPinnedOAuthUrl,
  resolveMcpOAuthEndpoints, RESOURCE_ID_RE, UniversalMcpError,
  type DiscoveredMcpResource, type UniversalMcpErrorCode,
} from './universal-remote-mcp-helpers';
import {
  exchangeMcpOAuthCode, type McpOAuthStateManager, type UniversalHttpFetcher,
  type UniversalMcpConnectResult, type UniversalMcpDiscoverResult, type UniversalMcpOAuthCallbackResult,
  type UniversalMcpSourcePort,
} from './universal-remote-mcp-oauth';

export function mapMcpBrokerError(error: unknown): UniversalMcpError {
  if (error instanceof CredentialBrokerError) {
    if (error.code === 'CREDENTIAL_REVOKED' || error.code === 'CREDENTIAL_CONNECTION_INACTIVE') return new UniversalMcpError('REAUTHORIZATION_REQUIRED', 409);
    if (error.code === 'CREDENTIAL_NOT_FOUND') return new UniversalMcpError('CONNECTION_NOT_FOUND', 404);
    if (error.code === 'FORBIDDEN' || error.code === 'CREDENTIAL_SCOPE_MISMATCH') return new UniversalMcpError('FORBIDDEN', 403);
  }
  return new UniversalMcpError('PROVIDER_UNAVAILABLE', 503);
}

export async function callMcpSource<T>(fn: () => Promise<T>): Promise<T> {
  try { return await fn(); } catch (error) {
    if (error instanceof SourceIntegrationError) throw mapUniversalMcpSourceError(error);
    throw new UniversalMcpError('PROVIDER_UNAVAILABLE', 503);
  }
}

export function validateMcpToken(raw: unknown): string {
  if (typeof raw !== 'string' || raw.trim().length < 8 || raw.trim().length > 2048 || /[\s\x00-\x1f\x7f]/.test(raw.trim())) {
    throw new UniversalMcpError('INPUT_INVALID', 400, 'token format is invalid');
  }
  return raw.trim();
}

export function validateMcpGoogleCustomerId(raw: unknown, field: string): string {
  try { return normalizeGoogleAdsCustomerId(raw, field); } catch { throw new UniversalMcpError('INPUT_INVALID', 400, `${field} must contain 10 digits`); }
}

export function validateMcpResourceId(profile: OfficialMcpProfile, raw: unknown): string {
  if (profile.connectorId === 'google-ads-mcp') return validateMcpGoogleCustomerId(raw, 'resourceId');
  if (typeof raw !== 'string' || !RESOURCE_ID_RE.test(raw.trim())) throw new UniversalMcpError('INPUT_INVALID', 400, 'resourceId format is invalid');
  return raw.trim();
}

export function validateMcpOptionalLabel(raw: unknown): string | undefined {
  if (raw === undefined) return undefined;
  if (typeof raw !== 'string' || raw.trim().length > 128 || /[\x00-\x1f\x7f]/.test(raw)) throw new UniversalMcpError('INPUT_INVALID', 400, 'Invalid resourceName');
  return raw.trim() || undefined;
}

export async function persistUniversalMcpConnection(input: {
  readonly source: UniversalMcpSourcePort;
  readonly broker: CredentialBrokerPort;
  readonly actor: AuthContext;
  readonly profile: OfficialMcpProfile;
  readonly mode: Exclude<ProviderExecutionMode, 'disabled'>;
  readonly data: {
    readonly endpointUrl: string; readonly authHeaderMode: McpAuthHeaderMode; readonly token: string;
    readonly resourceId: string; readonly resourceName?: string; readonly loginCustomerId?: string;
    readonly refreshToken?: string | null;
    readonly tokenExpiresAt?: string | null;
    readonly tokenEndpoint?: string | null;
    readonly oauthClientId?: string | null;
    readonly oauthClientSecret?: string | null;
    readonly grantedScopes?: readonly string[];
    readonly dcrUsed?: boolean;
    readonly parentAccountId?: string | null;
    readonly currency?: string | null;
    readonly timezoneName?: string | null;
  };
}): Promise<UniversalMcpConnectResult> {
  const { source, broker, actor, profile, mode, data } = input;
  const route = mode === 'live' ? profile.liveRoute : profile.syntheticRoute;
  const connection = await callMcpSource(() => source.createConnection(actor, { provider: profile.sourceProvider, route, pageId: data.resourceId }));
  const bundle: McpTokenBundle & Record<string, unknown> = {
    strategy: 'mcp-token', mcpServerUrl: data.endpointUrl, mcpToken: data.token, pageId: data.resourceId, authHeaderMode: data.authHeaderMode,
    ...(data.resourceName ? { resourceName: data.resourceName } : {}),
    ...(data.loginCustomerId ? { loginCustomerId: data.loginCustomerId } : {}),
    ...(data.refreshToken ? { refreshToken: data.refreshToken } : {}),
    ...(data.tokenExpiresAt ? { tokenExpiresAt: data.tokenExpiresAt } : {}),
    ...(data.tokenEndpoint ? { tokenEndpoint: data.tokenEndpoint } : {}),
    ...(data.oauthClientId ? { oauthClientId: data.oauthClientId } : {}),
    ...(data.oauthClientSecret ? { oauthClientSecret: data.oauthClientSecret } : {}),
    ...(data.grantedScopes?.length ? { grantedScopes: [...data.grantedScopes] } : {}),
    ...(data.dcrUsed !== undefined ? { dcrUsed: data.dcrUsed } : {}),
    ...(data.parentAccountId ? { parentAccountId: data.parentAccountId } : {}),
    ...(data.currency ? { currency: data.currency } : {}),
    ...(data.timezoneName ? { timezoneName: data.timezoneName } : {}),
  };
  const allowedCapabilities: readonly ConnectorCapability[] = ['read', 'validate', 'sync'];
  let metadata;
  try {
    metadata = await broker.store(actor, {
      workspaceId: actor.workspaceId, connectionId: connection.id, connectorId: profile.connectorId,
      resourceId: data.resourceId, bundle, allowedCapabilities, allowedExecutionModes: [mode],
      // Keep broker envelope non-expiring when a refreshToken is stored so ProviderTokenRefreshService
      // can always read and rotate an expired access token using tokenExpiresAt inside the bundle (§9–§10).
      ...(data.tokenExpiresAt && !data.refreshToken ? { expiresAt: data.tokenExpiresAt } : {}),
    });
  } catch (error) {
    await source.revokeConnection(actor, connection.id).catch(() => undefined);
    throw mapMcpBrokerError(error);
  }
  return Object.freeze({
    connectionId: connection.id, provider: profile.sourceProvider, connectorId: profile.connectorId,
    authStrategy: 'mcp-token', resourceId: data.resourceId, [profile.resourceFieldKey]: data.resourceId,
    ...(data.resourceName ? { resourceName: data.resourceName } : {}),
    endpointUrl: data.endpointUrl, credentialVersion: metadata.credentialVersion, status: 'active',
    executionMode: mode, validatedAt: metadata.rotatedAt,
  });
}

export async function activateDurableMcpGrant(input: {
  readonly store: ExchangedOAuthGrantStore;
  readonly source: UniversalMcpSourcePort;
  readonly broker: CredentialBrokerPort;
  readonly actor: AuthContext;
  readonly grantId: string;
  readonly resourceId: string;
  readonly resourceName?: string;
  readonly loginCustomerId?: string;
  readonly now: () => number;
  readonly requireExecutionMode: (connectorId: OfficialMcpConnectorId) => Exclude<ProviderExecutionMode, 'disabled'>;
}): Promise<UniversalMcpConnectResult> {
  const { store, source, broker, actor, grantId, loginCustomerId, now, requireExecutionMode } = input;
  return runDurableMcpActivation({
    store, actor, grantId, resourceId: input.resourceId,
    normalizeResourceId: (connectorId, rawId) => validateMcpResourceId(OFFICIAL_MCP_PROFILES[connectorId], rawId),
    validateResource: (connectorId, resources, rawId) => {
      const profile = OFFICIAL_MCP_PROFILES[connectorId];
      const mode = requireExecutionMode(profile.connectorId);
      const normalizedId = validateMcpResourceId(profile, rawId);
      if (!resources.some((r) => profile.connectorId === 'meta-ads-mcp' ? isEligibleMetaAccount(r, normalizedId) : r.resourceId === normalizedId)) {
        throw new UniversalMcpError('OAUTH_RESOURCE_NOT_AUTHORIZED', 403, 'Selected resourceId is not in the provider-authorized resource list for this grant');
      }
      return { mode, normalizedId };
    },
    persist: async ({
      connectorId, mode, endpointUrl, authHeaderMode, token, resourceId,
      refreshToken, tokenExpiresAt, tokenEndpoint, oauthClientId, oauthClientSecret, grantedScopes, dcrUsed, resource,
    }) => {
      const result = await persistUniversalMcpConnection({
        source, broker, actor, profile: OFFICIAL_MCP_PROFILES[connectorId], mode,
        data: {
          endpointUrl, authHeaderMode, token, resourceId,
          resourceName: validateMcpOptionalLabel(input.resourceName) ?? resource?.displayName, loginCustomerId,
          refreshToken, tokenExpiresAt, tokenEndpoint, oauthClientId, oauthClientSecret, grantedScopes, dcrUsed,
          currency: typeof resource?.metadata?.currency === 'string' ? resource.metadata.currency : null,
          timezoneName: typeof resource?.metadata?.timezoneName === 'string' ? resource.metadata.timezoneName : null,
        },
      });
      return {
        result,
        rollback: async () => {
          await broker.revoke(actor, result.connectionId).catch(() => undefined);
          await source.revokeConnection(actor, result.connectionId).catch(() => undefined);
        },
      };
    },
    recoverPersisted: async ({ connectorId, mode, connectionId, credentialVersion, resourceId, endpointUrl }) => {
      const profile = OFFICIAL_MCP_PROFILES[connectorId];
      const meta = await broker.inspect(actor, connectionId);
      return Object.freeze({
        connectionId, provider: profile.sourceProvider, connectorId, authStrategy: 'mcp-token' as const,
        resourceId, [profile.resourceFieldKey]: resourceId,
        endpointUrl, credentialVersion: meta?.credentialVersion ?? credentialVersion,
        status: 'active' as const, executionMode: mode,
        validatedAt: meta?.rotatedAt ?? new Date(now()).toISOString(),
      });
    },
  });
}

const appRedirect = (params: Record<string, string>) => `${APP_INTEGRATIONS_BASE}?${new URLSearchParams(params).toString()}`;

export async function runUniversalMcpOAuthCallback(input: {
  readonly profile: OfficialMcpProfile;
  readonly actor: AuthContext;
  readonly mode: Exclude<ProviderExecutionMode, 'disabled'>;
  readonly query: Readonly<Record<string, string | undefined>>;
  readonly states: McpOAuthStateManager;
  readonly durableGrants: ExchangedOAuthGrantStore | null;
  readonly pendingGrants: PendingMcpGrantStore;
  readonly fetcher: UniversalHttpFetcher;
  readonly env: NodeJS.ProcessEnv;
  readonly stateTtlMs: number;
  readonly timeoutMs: number;
  readonly now: () => number;
  readonly resolveEndpoint: (profile: OfficialMcpProfile, mode: Exclude<ProviderExecutionMode, 'disabled'>, raw?: string) => string;
  readonly executeDiscovery: (profile: OfficialMcpProfile, mode: Exclude<ProviderExecutionMode, 'disabled'>, endpointUrl: string, authHeaderMode: McpAuthHeaderMode, token: string) => Promise<UniversalMcpDiscoverResult>;
}): Promise<UniversalMcpOAuthCallbackResult> {
  const { profile, actor, mode, query, states, durableGrants, pendingGrants, fetcher, env, stateTtlMs, timeoutMs, now } = input;
  const rawError = typeof query.error === 'string' ? query.error.trim() : '';
  const rawState = typeof query.state === 'string' ? query.state.trim() : '';
  if (rawError) {
    if (rawState && rawState.length <= 512) await states.consume(actor, profile.connectorId, rawState).catch(() => undefined);
    const errorCode: UniversalMcpErrorCode = rawError.toLowerCase() === 'access_denied' ? 'OAUTH_CONSENT_DENIED' : 'OAUTH_PROVIDER_ERROR';
    return Object.freeze({ ok: false, connectorId: profile.connectorId, errorCode, redirectUrl: appRedirect({ oauthError: errorCode, connectorId: profile.connectorId }) });
  }
  const code = typeof query.code === 'string' ? query.code.trim() : '';
  if (!code || code.length > 2048 || !rawState || rawState.length > 512) throw new UniversalMcpError('INPUT_INVALID', 400, 'code and state are required');
  const stateSecret = await states.consume(actor, profile.connectorId, rawState);
  const endpointUrl = input.resolveEndpoint(profile, mode, stateSecret.endpointUrl);
  const fallback = resolveMcpOAuthEndpoints(profile, mode, endpointUrl, env);
  const allowedTokenOrigin = profile.connectorId === 'meta-ads-mcp' ? 'https://graph.facebook.com' : new URL(endpointUrl).origin;
  const tokenUrl = pickPinnedOAuthUrl(stateSecret.tokenUrl, fallback.tokenUrl, mode, allowedTokenOrigin);
  const exchanged = await exchangeMcpOAuthCode({
    fetcher, tokenUrl, config: stateSecret.config, code,
    codeVerifier: stateSecret.codeVerifier, resourceUrl: endpointUrl, timeoutMs, now,
  });
  const grantExpiresAt = new Date(now() + stateTtlMs).toISOString();
  const grantId = durableGrants
    ? await runDurableMcpCallbackSave({
        store: durableGrants, actor, connectorId: profile.connectorId, mode,
        expiresAt: grantExpiresAt, tokenExpiresAt: exchanged.expiresAt,
        accessToken: exchanged.accessToken, refreshToken: exchanged.refreshToken,
        grantedScopes: profile.oauthScopes, endpointUrl, resources: [],
        discoveryState: 'DISCOVERY_PENDING', tokenEndpoint: tokenUrl,
        oauthClientId: stateSecret.config.clientId, oauthClientSecret: stateSecret.config.clientSecret || null,
        dcrUsed: stateSecret.dcrUsed === true,
      })
    : pendingGrants.create({
        workspaceId: actor.workspaceId, userId: actor.userId, connectorId: profile.connectorId, endpointUrl, resources: [],
        secret: { accessToken: exchanged.accessToken, refreshToken: exchanged.refreshToken, endpointUrl, authHeaderMode: 'authorization-bearer', expiresAt: exchanged.expiresAt, scopes: profile.oauthScopes },
      }).grantId;
  try {
    const discovered = await input.executeDiscovery(profile, mode, endpointUrl, 'authorization-bearer', exchanged.accessToken);
    if (durableGrants) {
      await durableGrants.updateDiscovery(
        actor, grantId, discovered.resources as unknown as readonly Record<string, unknown>[],
        { discoveryState: 'RESOURCE_SELECTION_REQUIRED', lastDiscoveryError: null },
      );
    } else {
      pendingGrants.updateResources(grantId, discovered.resources);
    }
    return Object.freeze({
      ok: true, connectorId: profile.connectorId, grantId, resources: discovered.resources as readonly DiscoveredMcpResource[],
      redirectUrl: appRedirect({ oauthGrant: grantId, connectorId: profile.connectorId }),
    });
  } catch (discoveryErr) {
    const discoveryCode: UniversalMcpErrorCode = discoveryErr instanceof UniversalMcpError ? discoveryErr.code : 'PROVIDER_UNAVAILABLE';
    if (durableGrants) {
      await durableGrants.updateDiscovery(actor, grantId, [], { discoveryState: 'DISCOVERY_FAILED_RETRYABLE', lastDiscoveryError: discoveryCode }).catch(() => undefined);
    }
    return Object.freeze({
      ok: true, connectorId: profile.connectorId, grantId, resources: [],
      redirectUrl: appRedirect({ oauthGrant: grantId, connectorId: profile.connectorId, discoveryStatus: 'failed_retryable', discoveryError: discoveryCode }),
    });
  }
}
