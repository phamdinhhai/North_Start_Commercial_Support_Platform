import type { AuthContext } from '../../ports/auth';
import type { CredentialBrokerPort } from '../../ports/connector-credential-bundle';
import type { ExchangedGrantDurability, ExchangedOAuthGrantStore } from '../../ports/exchanged-oauth-grant';
import type { ProviderExecutionMode, RuntimeClassification } from '../../ports/runtime-policy';
import type { SourceConnection } from '../../ports/source-observation';
import type { LiveAdsBindingRecorder } from './meta-system-user-connector.service';
import type { DiscoveredOAuthResource, OAuthFetcher } from './oauth-grant-lifecycle';
import { OAuthFlowError, type OAuthFlowErrorCode, type WorkspaceOAuthConfigStore } from '../../ports/workspace-oauth-config';
export { OAuthFlowError, type OAuthFlowErrorCode } from '../../ports/workspace-oauth-config';
import {
  buildProviderTokenRefreshRequest,
  parsePublicBaseUrl,
  parseProviderTokenPayload,
  type DeploymentOAuthClientConfig,
  type NormalizedProviderTokenPayload,
  type StrategicOAuthConnectorId,
  type StrategicOAuthProviderDefinition,
} from './oauth-provider-descriptors';

export const OAUTH_AUTHORIZATION_FLOW_SERVICE = Symbol('OAUTH_AUTHORIZATION_FLOW_SERVICE');

export interface OAuthSourceConnectionPort {
  createConnection(ctx: AuthContext, input: Pick<SourceConnection, 'provider' | 'route' | 'pageId'>): Promise<SourceConnection>;
  connection(ctx: AuthContext, id: string): Promise<SourceConnection>;
  revokeConnection(ctx: AuthContext, id: string): Promise<SourceConnection>;
}

export interface OAuthConnectorStatus {
  readonly connectorId: StrategicOAuthConnectorId;
  readonly providerFamily: StrategicOAuthProviderDefinition['providerFamily'];
  readonly displayName: string;
  readonly configured: boolean;
  readonly mode: 'interactive_oauth' | 'token_paste_only';
  readonly fallbackConnectEndpoint: string;
  readonly redirectUri: string | null;
  readonly pkceRequired: boolean;
  readonly pkceMethod: 'S256' | 'none';
  readonly appPermissionsModel: StrategicOAuthProviderDefinition['appPermissionsModel'];
  readonly requestedScopes: readonly string[];
  readonly scopes: readonly string[];
  readonly clientIdParam: StrategicOAuthProviderDefinition['clientIdParam'];
  readonly callbackCodeParam: StrategicOAuthProviderDefinition['callbackCodeParam'];
  readonly providerScopeIsReadOnly: boolean;
  readonly readOnlyEnforcement: StrategicOAuthProviderDefinition['readOnlyEnforcement'];
  readonly additionalCredentialsRequired: readonly string[];
  readonly refreshStrategy: StrategicOAuthProviderDefinition['refreshStrategy'];
  readonly resourceDiscoveryKind: StrategicOAuthProviderDefinition['resourceDiscoveryKind'];
  readonly grantedScopesValidation: StrategicOAuthProviderDefinition['grantedScopesValidation'];
  readonly stateStoreDurability: ExchangedGrantDurability;
  readonly authorizationStateDurability: 'process_local_single_instance' | 'postgres_single_use';
  readonly missingEnvVars: readonly string[];
  readonly disclosure: string;
}

export interface StartOAuthResult {
  readonly authorizationStateDurability: 'process_local_single_instance' | 'postgres_single_use';
  readonly connectorId: StrategicOAuthConnectorId;
  readonly providerFamily: StrategicOAuthProviderDefinition['providerFamily'];
  readonly authorizeUrl: string;
  readonly stateExpiresAt: string;
  readonly pkceRequired: boolean;
  readonly pkceMethod: 'S256' | 'none';
  readonly callbackCodeParam: StrategicOAuthProviderDefinition['callbackCodeParam'];
  readonly requestedScopes: readonly string[];
  readonly scopes: readonly string[];
  readonly stateStoreDurability: ExchangedGrantDurability;
}

export interface OAuthPendingGrantSummary {
  readonly grantId: string;
  readonly connectorId: StrategicOAuthConnectorId;
  readonly providerFamily: StrategicOAuthProviderDefinition['providerFamily'];
  readonly workspaceId: string;
  readonly actorUserId: string;
  readonly tokenType: string;
  readonly expiresAt: string | null;
  readonly grantExpiresAt: string;
  readonly hasRefreshToken: boolean;
  readonly grantedScopes: readonly string[];
  readonly scopes: readonly string[];
  readonly additionalCredentialsRequired: readonly string[];
  readonly resourceDiscoveryKind: StrategicOAuthProviderDefinition['resourceDiscoveryKind'];
  readonly stateStoreDurability: ExchangedGrantDurability;
}

export interface OAuthBrowserCallbackResult {
  readonly ok: boolean;
  readonly redirectUrl: string;
  readonly grantId?: string;
  readonly connectorId?: StrategicOAuthConnectorId;
  readonly errorCode?: OAuthFlowErrorCode;
}

export interface OAuthDiscoveredResourcesResult {
  readonly grantId: string;
  readonly connectorId: StrategicOAuthConnectorId;
  readonly providerFamily: StrategicOAuthProviderDefinition['providerFamily'];
  readonly resourceDiscoveryKind: StrategicOAuthProviderDefinition['resourceDiscoveryKind'];
  readonly resources: readonly DiscoveredOAuthResource[];
  readonly additionalCredentialsRequired: readonly string[];
  readonly providerScopeIsReadOnly: boolean;
  readonly readOnlyEnforcement: StrategicOAuthProviderDefinition['readOnlyEnforcement'];
  readonly grantExpiresAt: string;
}

export interface OAuthActivateGrantResult {
  readonly status: 'ACTIVE';
  readonly connectionId: string;
  readonly connectorId: StrategicOAuthConnectorId;
  readonly provider: SourceConnection['provider'];
  readonly resourceId: string;
  readonly credentialVersion: number;
  readonly executionMode: Exclude<ProviderExecutionMode, 'disabled'>;
  readonly grantedScopes: readonly string[];
  readonly expiresAt: string | null;
  readonly providerScopeIsReadOnly: boolean;
  readonly readOnlyEnforcement: StrategicOAuthProviderDefinition['readOnlyEnforcement'];
  readonly activatedAt: string;
}

export interface OAuthRefreshConnectionResult {
  readonly status: 'refreshed';
  readonly connectionId: string;
  readonly connectorId: StrategicOAuthConnectorId;
  readonly credentialVersion: number;
  readonly expiresAt: string | null;
  readonly refreshTokenRotated: boolean;
  readonly hasRefreshToken: boolean;
  readonly scopes: readonly string[];
  readonly refreshedAt: string;
}

export interface McpPendingGrantBridge {
  hasGrant(actor: AuthContext, grantId: string): Promise<boolean>;
  discoverGrantResources(actor: AuthContext, grantId: string): Promise<OAuthDiscoveredResourcesResult>;
  activateGrant(actor: AuthContext, grantId: string, input: { readonly resourceId: string }): Promise<OAuthActivateGrantResult>;
  cancelGrant(actor: AuthContext, grantId: string): Promise<{ readonly cancelled: true; readonly grantId: string; readonly connectorId: StrategicOAuthConnectorId }>;
}

export interface OAuthAuthorizationFlowOptions {
  readonly mcpGrantBridge?: McpPendingGrantBridge | null;
  readonly workspaceConfig?: WorkspaceOAuthConfigStore | null;
  readonly exchangedGrantStore?: ExchangedOAuthGrantStore | null;
  readonly adsBindingRecorder?: LiveAdsBindingRecorder | null;
  readonly env?: NodeJS.ProcessEnv;
  readonly fetcher?: OAuthFetcher;
  readonly now?: () => number;
  readonly stateTtlMs?: number;
  readonly grantTtlMs?: number;
  readonly maxPendingStates?: number;
  readonly maxPendingGrants?: number;
  readonly requestTimeoutMs?: number;
  readonly sourceIntegration?: OAuthSourceConnectionPort | null;
  readonly credentialBroker?: CredentialBrokerPort | null;
  readonly resolveRuntime?: () => Pick<RuntimeClassification, 'deploymentMode' | 'providerExecutionMode' | 'liveProvidersAuthorized'>;
  /** Optional loopback http://127.0.0.1|localhost API base URL honored ONLY in `synthetic` mode. */
  readonly syntheticApiBaseUrl?: string;
}

export function resolveOAuthActivatedApiBaseUrl(
  executionMode: Exclude<ProviderExecutionMode, 'disabled'>,
  syntheticApiBaseUrl: string | undefined,
  defaultApiBaseUrl: string,
): string {
  if (executionMode !== 'synthetic' || !syntheticApiBaseUrl?.trim()) return defaultApiBaseUrl;
  let parsed: URL;
  try {
    parsed = new URL(syntheticApiBaseUrl.trim());
  } catch {
    throw new OAuthFlowError('INPUT_INVALID', 400, 'Invalid syntheticApiBaseUrl format');
  }
  if (
    parsed.protocol !== 'http:' ||
    (parsed.hostname !== '127.0.0.1' && parsed.hostname !== 'localhost') ||
    parsed.username ||
    parsed.password ||
    parsed.search ||
    parsed.hash ||
    (parsed.pathname !== '/' && parsed.pathname !== '')
  ) {
    throw new OAuthFlowError('INPUT_INVALID', 400, 'syntheticApiBaseUrl must be loopback http://127.0.0.1 or http://localhost');
  }
  return parsed.origin;
}

export function mapOAuthGrantLookupError(reason: 'not_found' | 'expired' | 'mismatch'): OAuthFlowError {
  if (reason === 'expired') return new OAuthFlowError('OAUTH_GRANT_EXPIRED', 410, 'Pending OAuth grant has expired; restart authorization');
  if (reason === 'mismatch') return new OAuthFlowError('OAUTH_GRANT_MISMATCH', 403, 'Pending OAuth grant does not belong to this workspace or actor');
  return new OAuthFlowError('OAUTH_GRANT_NOT_FOUND', 404, 'Pending OAuth grant was not found or has already been consumed');
}

export function mapOAuthSourceError(error: unknown): OAuthFlowError {
  const code = error && typeof error === 'object' && 'code' in error ? String((error as { code: unknown }).code) : '';
  const message = error instanceof Error ? error.message : 'Source integration service failed';
  if (code === 'CONNECTION_NOT_FOUND') return new OAuthFlowError('CONNECTION_NOT_FOUND', 404, message);
  if (code === 'SOURCE_SCOPE_MISMATCH') return new OAuthFlowError('PROVIDER_EXECUTION_DISABLED', 403, message);
  if (code === 'UNAUTHORIZED') return new OAuthFlowError('UNAUTHORIZED', 401, message);
  if (code === 'FORBIDDEN') return new OAuthFlowError('FORBIDDEN', 403, message);
  if (code === 'INPUT_INVALID') return new OAuthFlowError('INPUT_INVALID', 400, message);
  return new OAuthFlowError('OAUTH_CUSTODY_UNAVAILABLE', 503, 'Source integration service failed');
}

export function mapOAuthBrokerError(error: unknown): OAuthFlowError {
  const code = error && typeof error === 'object' && 'code' in error ? String((error as { code: unknown }).code) : '';
  const message = error instanceof Error ? error.message : 'Credential custody operation failed';
  if (code === 'CREDENTIAL_REVOKED' || code === 'CREDENTIAL_EXPIRED' || code === 'CREDENTIAL_CONNECTION_INACTIVE') {
    return new OAuthFlowError('REAUTHORIZATION_REQUIRED', 409, 'OAuth credential is expired or revoked; reauthorization required');
  }
  if (code === 'CREDENTIAL_NOT_FOUND') return new OAuthFlowError('CONNECTION_NOT_FOUND', 404, message);
  if (code === 'FORBIDDEN' || code === 'CREDENTIAL_SCOPE_MISMATCH' || code === 'CREDENTIAL_CAPABILITY_DENIED') {
    return new OAuthFlowError('FORBIDDEN', 403, message);
  }
  return new OAuthFlowError('OAUTH_CUSTODY_UNAVAILABLE', 503, 'Credential custody operation failed');
}

export function inspectDeploymentOAuthConfig(
  env: NodeJS.ProcessEnv,
  provider: StrategicOAuthProviderDefinition,
): { readonly config: DeploymentOAuthClientConfig | null; readonly missingEnvVars: string[] } {
  const clientIdKey = `OAUTH_${provider.envPrefix}_CLIENT_ID`;
  const clientSecretKey = `OAUTH_${provider.envPrefix}_CLIENT_SECRET`;
  const clientId = (env[clientIdKey] ?? '').trim();
  const clientSecret = (env[clientSecretKey] ?? '').trim();
  const publicBaseUrl = parsePublicBaseUrl(env);
  const missingEnvVars: string[] = [];
  if (!clientId) missingEnvVars.push(clientIdKey);
  if (!clientSecret) missingEnvVars.push(clientSecretKey);
  if (!publicBaseUrl) missingEnvVars.push('PUBLIC_BASE_URL');
  if (missingEnvVars.length > 0) return { config: null, missingEnvVars };
  return {
    config: { clientId, clientSecret, redirectUri: `${publicBaseUrl}/v1/integrations/oauth/${provider.connectorId}/callback` },
    missingEnvVars: [],
  };
}

export function requireDeploymentOAuthConfig(
  env: NodeJS.ProcessEnv,
  provider: StrategicOAuthProviderDefinition,
): DeploymentOAuthClientConfig {
  const inspection = inspectDeploymentOAuthConfig(env, provider);
  if (!inspection.config) {
    throw new OAuthFlowError(
      'OAUTH_APP_NOT_CONFIGURED',
      503,
      `Interactive OAuth app is not configured for ${provider.connectorId}; use token-paste fallback at ${provider.fallbackConnectEndpoint}`,
      {
        connectorId: provider.connectorId,
        mode: 'token_paste_only',
        fallbackConnectEndpoint: provider.fallbackConnectEndpoint,
        missingEnvVars: inspection.missingEnvVars,
      },
    );
  }
  return inspection.config;
}

export async function performOAuthTokenHttpCall(input: {
  readonly fetcher: OAuthFetcher;
  readonly url: string;
  readonly init: RequestInit;
  readonly timeoutMs: number;
  readonly errorCode: 'OAUTH_TOKEN_EXCHANGE_FAILED' | 'OAUTH_TOKEN_REFRESH_FAILED';
  readonly allowAuthErrorJson: boolean;
}): Promise<{ readonly status: number; readonly raw: unknown }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), input.timeoutMs);
  try {
    const response = await input.fetcher(input.url, { ...input.init, signal: controller.signal });
    if (!response.ok) {
      if (input.allowAuthErrorJson && (response.status === 400 || response.status === 401 || response.status === 403 || response.status === 429)) {
        return { status: response.status, raw: await response.json().catch(() => ({})) };
      }
      if (response.status === 429) {
        throw new OAuthFlowError(input.errorCode, 429, 'Provider OAuth token endpoint rate limited request');
      }
      throw new OAuthFlowError(input.errorCode, 502, `Provider OAuth token endpoint returned HTTP ${response.status}`);
    }
    return { status: response.status, raw: await response.json() };
  } catch (error) {
    if (error instanceof OAuthFlowError) throw error;
    throw new OAuthFlowError(input.errorCode, 502, 'Provider OAuth token request failed');
  } finally {
    clearTimeout(timer);
  }
}

export function formatOAuthConnectorStatus(
  provider: StrategicOAuthProviderDefinition,
  inspection: { readonly config: DeploymentOAuthClientConfig | null; readonly missingEnvVars: readonly string[] },
  stateStoreDurability: ExchangedGrantDurability,
  authorizationStateDurability: 'process_local_single_instance' | 'postgres_single_use',
): OAuthConnectorStatus {
  const required = provider.additionalCredentialsRequired;
  const configured = inspection.config !== null;
  const readOnlyNote = provider.providerScopeIsReadOnly
    ? ''
    : ' Provider OAuth scope is not inherently read-only; read-only execution is enforced by North Start capability boundaries.';
  const extraCredNote = required.length
    ? ` Additional credentials required at activation: ${required.join(', ')}.`
    : '';
  return Object.freeze({
    connectorId: provider.connectorId,
    providerFamily: provider.providerFamily,
    displayName: provider.displayName,
    configured,
    mode: configured ? 'interactive_oauth' : 'token_paste_only',
    fallbackConnectEndpoint: provider.fallbackConnectEndpoint,
    redirectUri: inspection.config?.redirectUri ?? null,
    pkceRequired: provider.pkceRequired,
    pkceMethod: provider.pkceSupported ? 'S256' : 'none',
    appPermissionsModel: provider.appPermissionsModel,
    requestedScopes: provider.requestedScopes,
    scopes: provider.requestedScopes,
    clientIdParam: provider.clientIdParam,
    callbackCodeParam: provider.callbackCodeParam,
    providerScopeIsReadOnly: provider.providerScopeIsReadOnly,
    readOnlyEnforcement: provider.readOnlyEnforcement,
    additionalCredentialsRequired: required,
    refreshStrategy: provider.refreshStrategy,
    resourceDiscoveryKind: provider.resourceDiscoveryKind,
    grantedScopesValidation: provider.grantedScopesValidation,
    stateStoreDurability,
    authorizationStateDurability,
    missingEnvVars: Object.freeze([...inspection.missingEnvVars]),
    disclosure: configured
      ? `Deployment OAuth app is configured for ${provider.displayName}.${readOnlyNote}${extraCredNote}`
      : `Interactive OAuth for ${provider.displayName} requires deployment-level app registration (${inspection.missingEnvVars.join(', ')}). Direct token-paste setup remains available at ${provider.fallbackConnectEndpoint}.${readOnlyNote}`,
  });
}

export function formatOAuthStartResult(
  provider: StrategicOAuthProviderDefinition,
  state: { readonly authorizeUrl: string; readonly expiresAtMs: number },
  stateStoreDurability: ExchangedGrantDurability,
  authorizationStateDurability: 'process_local_single_instance' | 'postgres_single_use',
): StartOAuthResult {
  return Object.freeze({
    connectorId: provider.connectorId,
    providerFamily: provider.providerFamily,
    authorizeUrl: state.authorizeUrl,
    stateExpiresAt: new Date(state.expiresAtMs).toISOString(),
    authorizationStateDurability,
    pkceRequired: provider.pkceRequired,
    pkceMethod: provider.pkceSupported ? 'S256' : 'none',
    callbackCodeParam: provider.callbackCodeParam,
    requestedScopes: provider.requestedScopes,
    scopes: provider.requestedScopes,
    stateStoreDurability,
  });
}

export function formatOAuthPendingGrantSummary(input: {
  readonly grantId: string;
  readonly provider: StrategicOAuthProviderDefinition;
  readonly actor: AuthContext;
  readonly tokenType: string;
  readonly expiresAt: string | null;
  readonly grantExpiresAt: string;
  readonly hasRefreshToken: boolean;
  readonly grantedScopes: readonly string[];
  readonly stateStoreDurability: ExchangedGrantDurability;
}): OAuthPendingGrantSummary {
  return Object.freeze({
    grantId: input.grantId,
    connectorId: input.provider.connectorId,
    providerFamily: input.provider.providerFamily,
    workspaceId: input.actor.workspaceId,
    actorUserId: input.actor.userId,
    tokenType: input.tokenType,
    expiresAt: input.expiresAt,
    grantExpiresAt: input.grantExpiresAt,
    hasRefreshToken: input.hasRefreshToken,
    grantedScopes: input.grantedScopes,
    scopes: input.grantedScopes,
    additionalCredentialsRequired: input.provider.additionalCredentialsRequired,
    resourceDiscoveryKind: input.provider.resourceDiscoveryKind,
    stateStoreDurability: input.stateStoreDurability,
  });
}

/**
 * Attempts the standard Meta 2-step `grant_type=fb_exchange_token` upgrade to obtain a
 * 60-day long-lived user access token over the same allowlisted Meta token endpoint.
 * Gracefully retains the initial token if the endpoint/mock does not support upgrade
 * or fails secret-echo validation.
 */
export async function tryUpgradeMetaLongLivedToken(input: {
  readonly provider: StrategicOAuthProviderDefinition;
  readonly config: DeploymentOAuthClientConfig;
  readonly tokenUrl: string;
  readonly initial: NormalizedProviderTokenPayload;
  readonly fetcher: OAuthFetcher;
  readonly timeoutMs: number;
  readonly nowMs: number;
}): Promise<NormalizedProviderTokenPayload> {
  if (input.provider.providerFamily !== 'meta') return input.initial;
  try {
    const init = buildProviderTokenRefreshRequest(input.provider, input.config, input.initial.accessToken);
    const { status, raw } = await performOAuthTokenHttpCall({
      fetcher: input.fetcher,
      url: input.tokenUrl,
      init,
      timeoutMs: input.timeoutMs,
      errorCode: 'OAUTH_TOKEN_EXCHANGE_FAILED',
      allowAuthErrorJson: true,
    });
    if (status < 200 || status >= 300) return input.initial;
    if (JSON.stringify(raw).includes(input.config.clientSecret)) return input.initial;
    const upgraded = parseProviderTokenPayload(input.provider, raw, input.nowMs);
    if (!upgraded.ok) return input.initial;
    return {
      accessToken: upgraded.data.accessToken,
      refreshToken: upgraded.data.refreshToken ?? input.initial.refreshToken,
      tokenType: upgraded.data.tokenType || input.initial.tokenType,
      expiresAt: upgraded.data.expiresAt ?? input.initial.expiresAt,
      scopes: upgraded.data.scopes.length > 0 ? upgraded.data.scopes : input.initial.scopes,
    };
  } catch {
    return input.initial;
  }
}
