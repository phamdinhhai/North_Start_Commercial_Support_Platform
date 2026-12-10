import type { AuthContext } from '../../ports/auth';
import type { ConnectorCapability, CredentialBrokerPort, OAuth2CredentialBundle } from '../../ports/connector-credential-bundle';
import type { ProviderExecutionMode, RuntimeClassification } from '../../ports/runtime-policy';
import type { SourceConnection } from '../../ports/source-observation';
import { resolveRuntimeClassification } from '../runtime/runtime-policy';
import {
  mapOAuthBrokerError, mapOAuthGrantLookupError, mapOAuthSourceError,
  OAUTH_AUTHORIZATION_FLOW_SERVICE, OAuthFlowError, performOAuthTokenHttpCall,
  requireDeploymentOAuthConfig, resolveOAuthActivatedApiBaseUrl, tryUpgradeMetaLongLivedToken,
  type OAuthActivateGrantResult, type OAuthAuthorizationFlowOptions, type OAuthBrowserCallbackResult,
  type OAuthConnectorStatus, type OAuthDiscoveredResourcesResult, type OAuthFlowErrorCode,
  type OAuthPendingGrantSummary, type OAuthRefreshConnectionResult, type OAuthSourceConnectionPort,
  type StartOAuthResult,
} from './oauth-flow-types';
import {
  buildActivatedOAuthBundle,
  discoverProviderResources,
  PendingOAuthGrantStore,
  type DiscoveredOAuthResource,
  type OAuthFetcher,
  type OAuthHttpResponse,
} from './oauth-grant-lifecycle';
import {
  buildProviderTokenExchangeRequest, buildProviderTokenRefreshRequest,
  parseProviderTokenPayload, resolveProviderTokenUrl, STRATEGIC_OAUTH_CONNECTOR_IDS,
  STRATEGIC_OAUTH_PROVIDERS, validateGrantedScopes, type DeploymentOAuthClientConfig,
  type StrategicOAuthConnectorId, type StrategicOAuthProviderDefinition,
} from './oauth-provider-descriptors';

import { OAuthAuthorizationState } from './oauth-authorization-state';
import { resolveScopedConnectorExecutionMode, type ScopedPilotReadOperation } from './provider-scoped-activation';

export {
  OAUTH_AUTHORIZATION_FLOW_SERVICE, OAuthFlowError, STRATEGIC_OAUTH_CONNECTOR_IDS, STRATEGIC_OAUTH_PROVIDERS,
  type DiscoveredOAuthResource, type OAuthActivateGrantResult, type OAuthAuthorizationFlowOptions,
  type OAuthBrowserCallbackResult, type OAuthConnectorStatus, type OAuthDiscoveredResourcesResult,
  type OAuthFetcher, type OAuthFlowErrorCode, type OAuthHttpResponse, type OAuthPendingGrantSummary,
  type OAuthRefreshConnectionResult, type OAuthSourceConnectionPort, type StartOAuthResult,
  type StrategicOAuthConnectorId, type StrategicOAuthProviderDefinition,
};

const DEFAULT_REQUEST_TIMEOUT_MS = 10_000;
const APP_INTEGRATIONS_REDIRECT_BASE = '/v1/app/#/integrations';

const buildAppRedirectUrl = (params: Record<string, string>): string =>
  `${APP_INTEGRATIONS_REDIRECT_BASE}?${new URLSearchParams(params).toString()}`;

export class OAuthAuthorizationFlowService {
  private readonly env: NodeJS.ProcessEnv;
  private readonly fetcher: OAuthFetcher;
  private readonly now: () => number;
  private readonly requestTimeoutMs: number;
  private readonly sourceIntegration: OAuthSourceConnectionPort | null;
  private readonly credentialBroker: CredentialBrokerPort | null;
  private readonly resolveRuntime: () => Pick<RuntimeClassification, 'deploymentMode' | 'providerExecutionMode' | 'liveProvidersAuthorized'>;
  private readonly syntheticApiBaseUrl: string | undefined;
  private readonly authorizationState: OAuthAuthorizationState;
  private readonly pendingGrants: PendingOAuthGrantStore;
  private mcpGrantBridge: NonNullable<OAuthAuthorizationFlowOptions['mcpGrantBridge']> | null;
  private readonly inflightRefreshes = new Map<string, Promise<OAuthRefreshConnectionResult>>();

  constructor(options: OAuthAuthorizationFlowOptions = {}) {
    this.env = options.env ?? process.env;
    this.fetcher = options.fetcher ?? ((url, init) => fetch(url, init));
    this.now = options.now ?? (() => Date.now());
    this.authorizationState = new OAuthAuthorizationState(options, this.env, this.now);
    this.requestTimeoutMs = options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
    this.sourceIntegration = options.sourceIntegration ?? null;
    this.credentialBroker = options.credentialBroker ?? null;
    this.resolveRuntime = options.resolveRuntime ?? (() => resolveRuntimeClassification(this.env));
    this.syntheticApiBaseUrl = options.syntheticApiBaseUrl;
    this.pendingGrants = new PendingOAuthGrantStore({ now: this.now, ttlMs: options.grantTtlMs, maxGrants: options.maxPendingGrants });
    this.mcpGrantBridge = options.mcpGrantBridge ?? null;
  }

  setMcpGrantBridge(bridge: NonNullable<OAuthAuthorizationFlowOptions['mcpGrantBridge']> | null): void {
    this.mcpGrantBridge = bridge;
  }

  getStatus(connectorId: string): OAuthConnectorStatus {
    const provider = this.resolveProvider(connectorId);
    return this.formatStatus(provider, this.authorizationState.inspectDeployment(provider));
  }

  async getScopedStatus(connectorId: string, actor: AuthContext): Promise<OAuthConnectorStatus> {
    const provider = this.resolveProvider(connectorId);
    return this.formatStatus(provider, await this.authorizationState.inspect(provider, actor));
  }

  private formatStatus(
    provider: StrategicOAuthProviderDefinition,
    inspection: ReturnType<OAuthAuthorizationState['inspectDeployment']>,
  ): OAuthConnectorStatus {
    const required = this.additionalCredentials(provider, inspection.config);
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
      stateStoreDurability: this.pendingGrants.durability,
      authorizationStateDurability: this.authorizationState.durability,
      missingEnvVars: Object.freeze(inspection.missingEnvVars),
      disclosure: configured
        ? `Deployment OAuth app is configured for ${provider.displayName}.${readOnlyNote}${extraCredNote}`
        : `Interactive OAuth for ${provider.displayName} requires deployment-level app registration (${inspection.missingEnvVars.join(', ')}). Direct token-paste setup remains available at ${provider.fallbackConnectEndpoint}.${readOnlyNote}`,
    });
  }

  startAuthorization(connectorId: string, actor: AuthContext | null): StartOAuthResult {
    const admin = this.requireAdmin(actor);
    const provider = this.resolveProvider(connectorId);
    return this.formatStart(provider, this.authorizationState.startLocal(provider, admin));
  }

  async startScopedAuthorization(connectorId: string, actor: AuthContext): Promise<StartOAuthResult> {
    const admin = this.requireAdmin(actor);
    const provider = this.resolveProvider(connectorId);
    if (this.authorizationState.durability === 'postgres_single_use') this.requireExecutionMode(admin, provider.connectorId, ['validate', 'read']);
    return this.formatStart(provider, await this.authorizationState.start(provider, admin));
  }

  private formatStart(
    provider: StrategicOAuthProviderDefinition, state: Pick<ReturnType<OAuthAuthorizationState['startLocal']>, 'authorizeUrl' | 'expiresAtMs'>,
  ): StartOAuthResult {
    return Object.freeze({
      connectorId: provider.connectorId,
      providerFamily: provider.providerFamily,
      authorizeUrl: state.authorizeUrl,
      stateExpiresAt: new Date(state.expiresAtMs).toISOString(),
      authorizationStateDurability: this.authorizationState.durability,
      pkceRequired: provider.pkceRequired,
      pkceMethod: provider.pkceSupported ? 'S256' : 'none',
      callbackCodeParam: provider.callbackCodeParam,
      requestedScopes: provider.requestedScopes,
      scopes: provider.requestedScopes,
      stateStoreDurability: this.pendingGrants.durability,
    });
  }

  async handleBrowserCallback(input: {
    readonly connectorId: string;
    readonly query: Readonly<Record<string, string | undefined>>;
    readonly actor: AuthContext | null;
  }): Promise<OAuthBrowserCallbackResult> {
    let validConnectorId: StrategicOAuthConnectorId | undefined;
    try {
      const provider = this.resolveProvider(input.connectorId);
      validConnectorId = provider.connectorId;
      const rawError = typeof input.query.error === 'string' ? input.query.error.trim() : '';
      const rawState = typeof input.query.state === 'string' ? input.query.state.trim() : '';
      if (rawError) {
        if (rawState && rawState.length <= 512 && input.actor?.role === 'admin' && !input.actor.isDemo) {
          await this.authorizationState.consume(provider, input.actor, rawState).catch(() => undefined);
        }
        const errorCode: OAuthFlowErrorCode = rawError.toLowerCase() === 'access_denied' ? 'OAUTH_CONSENT_DENIED' : 'OAUTH_PROVIDER_ERROR';
        return Object.freeze({ ok: false, connectorId: provider.connectorId, errorCode, redirectUrl: buildAppRedirectUrl({ oauthError: errorCode, connectorId: provider.connectorId }) });
      }
      const code = typeof input.query[provider.callbackCodeParam] === 'string' ? input.query[provider.callbackCodeParam]!.trim() : '';
      const grant = await this.exchangeAndCreatePendingGrant({ provider, code, state: rawState, actor: input.actor });
      return Object.freeze({
        ok: true, grantId: grant.grantId, connectorId: provider.connectorId,
        redirectUrl: buildAppRedirectUrl({ oauthGrant: grant.grantId, connectorId: provider.connectorId }),
      });
    } catch (error) {
      const errorCode: OAuthFlowErrorCode = error instanceof OAuthFlowError ? error.code : 'OAUTH_TOKEN_EXCHANGE_FAILED';
      const params: Record<string, string> = { oauthError: errorCode };
      if (validConnectorId) params.connectorId = validConnectorId;
      return Object.freeze({ ok: false, connectorId: validConnectorId, errorCode, redirectUrl: buildAppRedirectUrl(params) });
    }
  }

  async handleCallback(input: {
    readonly connectorId: string; readonly code?: string; readonly authCode?: string;
    readonly state: string; readonly actor: AuthContext | null;
  }): Promise<OAuthPendingGrantSummary> {
    const provider = this.resolveProvider(input.connectorId);
    const rawCode = provider.callbackCodeParam === 'auth_code' ? (input.authCode ?? input.code ?? '') : (input.code ?? '');
    return this.exchangeAndCreatePendingGrant({
      provider, code: typeof rawCode === 'string' ? rawCode.trim() : '',
      state: typeof input.state === 'string' ? input.state.trim() : '', actor: input.actor,
    });
  }

  async discoverGrantResources(
    actor: AuthContext | null,
    grantId: string,
    options: { readonly developerToken?: string } = {},
  ): Promise<OAuthDiscoveredResourcesResult> {
    const admin = this.requireAdmin(actor);
    if (this.mcpGrantBridge?.hasGrant(grantId)) return this.mcpGrantBridge.discoverGrantResources(admin, grantId);
    const grant = this.requirePendingGrant(grantId, admin);
    const provider = STRATEGIC_OAUTH_PROVIDERS[grant.connectorId];
    const payload = this.pendingGrants.openPayload(grant);
    const config = await this.boundConfig(admin, provider, payload);
    const devToken = options.developerToken?.trim() || config.developerToken
      || (config.source === 'workspace' ? undefined : (this.env.OAUTH_GOOGLE_ADS_DEVELOPER_TOKEN ?? this.env.GOOGLE_ADS_DEVELOPER_TOKEN ?? '').trim() || undefined);
    const discovered = await discoverProviderResources({
      provider, config, accessToken: payload.accessToken, developerToken: devToken, env: this.env,
      fetcher: this.fetcher, timeoutMs: this.requestTimeoutMs,
    });
    if (!discovered.ok) throw new OAuthFlowError('OAUTH_RESOURCE_DISCOVERY_FAILED', discovered.status, discovered.reason);
    this.pendingGrants.updateDiscovery(grant, discovered.data.resources, discovered.data.pageAccessTokens);
    return Object.freeze({
      grantId: grant.grantId, connectorId: provider.connectorId, providerFamily: provider.providerFamily,
      resourceDiscoveryKind: provider.resourceDiscoveryKind, resources: discovered.data.resources,
      additionalCredentialsRequired: this.additionalCredentials(provider, config),
      providerScopeIsReadOnly: provider.providerScopeIsReadOnly, readOnlyEnforcement: provider.readOnlyEnforcement,
      grantExpiresAt: new Date(grant.expiresAtMs).toISOString(),
    });
  }

  async activateGrant(
    actor: AuthContext | null,
    grantId: string,
    input: { readonly resourceId: string; readonly additionalCredentials?: Readonly<Record<string, string>> },
  ): Promise<OAuthActivateGrantResult> {
    const admin = this.requireAdmin(actor);
    if (this.mcpGrantBridge?.hasGrant(grantId)) return this.mcpGrantBridge.activateGrant(admin, grantId, input);
    const { source, broker } = this.requireCustodyServices();
    const resourceId = typeof input?.resourceId === 'string' ? input.resourceId.trim() : '';
    if (!resourceId || resourceId.length > 128 || /[\x00-\x1f\x7f]/.test(resourceId)) {
      throw new OAuthFlowError('INPUT_INVALID', 400, 'resourceId must be a valid non-empty identifier');
    }
    const grant = this.requirePendingGrant(grantId, admin);
    const provider = STRATEGIC_OAUTH_PROVIDERS[grant.connectorId];
    const executionMode = this.requireExecutionMode(admin, provider.connectorId, ['validate', 'read']);
    if (!this.pendingGrants.tryAcquireActivationLock(grant.grantId)) {
      throw new OAuthFlowError('OAUTH_GRANT_ALREADY_ACTIVATING', 409, 'Pending OAuth grant activation is already in progress');
    }
    try {
      if (grant.discoveredResources === null) {
        await this.discoverGrantResources(admin, grant.grantId, { developerToken: input.additionalCredentials?.developerToken });
      }
      const refreshedGrant = this.requirePendingGrant(grant.grantId, admin);
      const selectedResource = (refreshedGrant.discoveredResources ?? []).find((item) => item.resourceId === resourceId);
      if (!selectedResource) {
        throw new OAuthFlowError('OAUTH_RESOURCE_NOT_AUTHORIZED', 403, 'Selected resourceId is not in the provider-authorized resource list for this grant');
      }
      const apiBaseUrl = resolveOAuthActivatedApiBaseUrl(executionMode, this.syntheticApiBaseUrl, provider.defaultApiBaseUrl);
      const discoveredLoginCustomerId = typeof selectedResource.metadata.loginCustomerId === 'string' ? selectedResource.metadata.loginCustomerId : null;
      const payload = this.pendingGrants.openPayload(refreshedGrant);
      const app = await this.boundConfig(admin, provider, payload);
      const built = buildActivatedOAuthBundle({
        provider, resourceId, payload,
        grantedScopes: refreshedGrant.grantedScopes, tokenExpiresAt: refreshedGrant.tokenExpiresAt,
        additionalCredentials: app.developerToken
          ? { developerToken: app.developerToken, ...input.additionalCredentials } : input.additionalCredentials,
        discoveredLoginCustomerId, apiBaseUrl,
      });
      if (!built.ok) throw new OAuthFlowError('INPUT_INVALID', 400, built.reason);

      const route = executionMode === 'live' ? provider.liveRoute : provider.syntheticRoute;
      const connection = await this.callSource(() => source.createConnection(admin, { provider: provider.sourceProvider, route, pageId: resourceId }));
      const allowedCapabilities: readonly ConnectorCapability[] = ['read', 'validate', 'sync'];
      let metadata;
      try {
        metadata = await broker.store(admin, {
          workspaceId: admin.workspaceId, connectionId: connection.id, connectorId: provider.connectorId,
          resourceId, bundle: { ...built.bundle, oauthClientId: app.clientId, oauthConfigSource: app.source ?? 'deployment' },
          allowedCapabilities, allowedExecutionModes: [executionMode],
          expiresAt: built.bundle.refreshToken ? null : refreshedGrant.tokenExpiresAt,
        });
      } catch (error) {
        await source.revokeConnection(admin, connection.id).catch(() => undefined);
        throw mapOAuthBrokerError(error);
      }
      this.pendingGrants.consume(refreshedGrant.grantId);
      return Object.freeze({
        status: 'ACTIVE', connectionId: connection.id, connectorId: provider.connectorId,
        provider: provider.sourceProvider, resourceId, credentialVersion: metadata.credentialVersion,
        executionMode, grantedScopes: refreshedGrant.grantedScopes, expiresAt: refreshedGrant.tokenExpiresAt,
        providerScopeIsReadOnly: provider.providerScopeIsReadOnly, readOnlyEnforcement: provider.readOnlyEnforcement,
        activatedAt: metadata.rotatedAt,
      });
    } finally {
      this.pendingGrants.releaseActivationLock(grant.grantId);
    }
  }

  cancelGrant(actor: AuthContext | null, grantId: string): { readonly cancelled: true; readonly grantId: string; readonly connectorId: StrategicOAuthConnectorId } {
    const admin = this.requireAdmin(actor);
    if (this.mcpGrantBridge?.hasGrant(grantId)) return this.mcpGrantBridge.cancelGrant(admin, grantId);
    const trimmed = typeof grantId === 'string' ? grantId.trim() : '';
    if (!trimmed) throw new OAuthFlowError('INPUT_INVALID', 400, 'grantId is required');
    const result = this.pendingGrants.cancel(trimmed, admin);
    if (!result.ok) throw mapOAuthGrantLookupError(result.reason);
    return Object.freeze({ cancelled: true, grantId: result.grant.grantId, connectorId: result.grant.connectorId });
  }

  async refreshConnectionToken(actor: AuthContext | null, connectionId: string, connectorId: string): Promise<OAuthRefreshConnectionResult> {
    const admin = this.requireAdmin(actor);
    const provider = this.resolveProvider(connectorId);
    const { source, broker } = this.requireCustodyServices();
    const executionMode = this.requireExecutionMode(admin, provider.connectorId, ['validate', 'read']);
    const trimmedId = typeof connectionId === 'string' ? connectionId.trim() : '';
    if (!trimmedId || trimmedId.length > 128) throw new OAuthFlowError('INPUT_INVALID', 400, 'connectionId is required');
    const connection = await this.callSource(() => source.connection(admin, trimmedId));
    if (connection.workspaceId !== admin.workspaceId || connection.provider !== provider.sourceProvider) {
      throw new OAuthFlowError('CONNECTION_NOT_FOUND', 404, 'Connection not found for workspace and connector');
    }
    if (connection.status !== 'active') {
      throw new OAuthFlowError('REAUTHORIZATION_REQUIRED', 409, 'Connection is revoked and requires reauthorization');
    }
    const flightKey = `${admin.workspaceId}:${connection.id}`;
    const existing = this.inflightRefreshes.get(flightKey);
    if (existing) return existing;
    const task = this.executeConnectionRefresh(admin, provider, connection, broker, executionMode).finally(() => {
      this.inflightRefreshes.delete(flightKey);
    });
    this.inflightRefreshes.set(flightKey, task);
    return task;
  }

  private async executeConnectionRefresh(
    admin: AuthContext, provider: StrategicOAuthProviderDefinition,
    connection: SourceConnection, broker: CredentialBrokerPort, executionMode: Exclude<ProviderExecutionMode, 'disabled'>,
  ): Promise<OAuthRefreshConnectionResult> {
    const meta = await broker.inspect(admin, connection.id);
    if (!meta || meta.connectorId !== provider.connectorId) throw new OAuthFlowError('CONNECTION_NOT_FOUND', 404, 'Stored OAuth credential not found for connection');
    if (meta.state === 'revoked') throw new OAuthFlowError('REAUTHORIZATION_REQUIRED', 409, 'Credential is revoked and requires reauthorization');
    const lease = await broker.resolve<OAuth2CredentialBundle & Record<string, unknown>>({
      workspaceId: admin.workspaceId, connectionId: connection.id, connectorId: provider.connectorId,
      resourceId: connection.pageId, capability: 'validate', executionMode, connectionStatus: connection.status,
    }).catch((error) => { throw mapOAuthBrokerError(error); });

    const current = lease.bundle;
    const config = await this.boundConfig(admin, provider, { oauthClientId: current.oauthClientId, oauthConfigSource: current.oauthConfigSource });
    let tokenToRefresh: string | undefined;
    if (provider.refreshStrategy === 'meta_long_lived_exchange_or_reauth') {
      if (current.expiresAt && Date.parse(current.expiresAt) <= this.now()) {
        throw new OAuthFlowError('REAUTHORIZATION_REQUIRED', 409, 'Meta OAuth token has expired and requires interactive reauthorization');
      }
      tokenToRefresh = current.refreshToken ?? current.accessToken;
    } else {
      tokenToRefresh = current.refreshToken;
    }
    if (!tokenToRefresh) throw new OAuthFlowError('REAUTHORIZATION_REQUIRED', 409, 'Connection has no refresh token and requires interactive reauthorization');

    const init = buildProviderTokenRefreshRequest(provider, config, tokenToRefresh);
    const { status, raw } = await performOAuthTokenHttpCall({
      fetcher: this.fetcher, url: resolveProviderTokenUrl(provider, this.env), init, timeoutMs: this.requestTimeoutMs,
      errorCode: 'OAUTH_TOKEN_REFRESH_FAILED', allowAuthErrorJson: true,
    });
    if (status === 429) throw new OAuthFlowError('OAUTH_TOKEN_REFRESH_FAILED', 429, 'Provider OAuth token endpoint rate limited refresh request');
    if (status === 400 || status === 401 || status === 403) {
      throw new OAuthFlowError('REAUTHORIZATION_REQUIRED', 409, 'Provider rejected refresh token; interactive reauthorization is required');
    }
    const parsed = parseProviderTokenPayload(provider, raw, this.now());
    if (!parsed.ok) {
      if (parsed.rateLimited) throw new OAuthFlowError('OAUTH_TOKEN_REFRESH_FAILED', 429, parsed.reason);
      if (parsed.reauthRequired) throw new OAuthFlowError('REAUTHORIZATION_REQUIRED', 409, 'Provider refresh token is expired or revoked; reauthorization is required');
      throw new OAuthFlowError('OAUTH_TOKEN_REFRESH_FAILED', 502, parsed.reason);
    }
    const refreshTokenRotated = Boolean(parsed.data.refreshToken && parsed.data.refreshToken !== current.refreshToken);
    const nextRefreshToken = parsed.data.refreshToken ?? current.refreshToken;
    const nextScopes = parsed.data.scopes.length > 0 ? Object.freeze(parsed.data.scopes) : current.scopes;
    const nextBundle: OAuth2CredentialBundle & Record<string, unknown> = {
      ...current, strategy: 'oauth2-bundle', accessToken: parsed.data.accessToken,
      ...(nextRefreshToken ? { refreshToken: nextRefreshToken } : {}), tokenType: 'Bearer',
      scopes: nextScopes, expiresAt: parsed.data.expiresAt,
    };
    const updated = await broker.rotate(admin, connection.id, nextBundle, lease.metadata.credentialVersion).catch((error) => { throw mapOAuthBrokerError(error); });
    return Object.freeze({
      status: 'refreshed', connectionId: connection.id, connectorId: provider.connectorId,
      credentialVersion: updated.credentialVersion, expiresAt: parsed.data.expiresAt,
      refreshTokenRotated, hasRefreshToken: Boolean(nextRefreshToken), scopes: nextScopes, refreshedAt: updated.rotatedAt,
    });
  }

  private async exchangeAndCreatePendingGrant(input: {
    readonly provider: StrategicOAuthProviderDefinition; readonly code: string; readonly state: string; readonly actor: AuthContext | null;
  }): Promise<OAuthPendingGrantSummary> {
    const admin = this.requireAdmin(input.actor);
    if (!input.code || input.code.length > 2048 || !input.state || input.state.length > 512) {
      throw new OAuthFlowError('INPUT_INVALID', 400, `Authorization ${input.provider.callbackCodeParam} and state are required`);
    }
    if (this.authorizationState.durability === 'postgres_single_use') this.requireExecutionMode(admin, input.provider.connectorId, ['validate', 'read']);
    const pending = await this.authorizationState.consume(input.provider, admin, input.state);
    const config = await this.boundConfig(admin, input.provider, {
      oauthClientId: pending.config.clientId, oauthConfigSource: pending.config.source ?? 'deployment',
    });
    if (config.redirectUri !== pending.config.redirectUri || config.clientSecret !== pending.config.clientSecret) {
      throw new OAuthFlowError('OAUTH_STATE_INVALID', 400, 'OAuth app configuration changed; restart authorization');
    }
    const tokenUrl = resolveProviderTokenUrl(input.provider, this.env);
    const init = buildProviderTokenExchangeRequest(input.provider, config, input.code, pending.codeVerifier);
    const { raw } = await performOAuthTokenHttpCall({
      fetcher: this.fetcher, url: tokenUrl, init, timeoutMs: this.requestTimeoutMs,
      errorCode: 'OAUTH_TOKEN_EXCHANGE_FAILED', allowAuthErrorJson: false,
    });
    const parsed = parseProviderTokenPayload(input.provider, raw, this.now());
    if (!parsed.ok) throw new OAuthFlowError('OAUTH_TOKEN_EXCHANGE_FAILED', parsed.rateLimited ? 429 : 502, parsed.reason);
    const tokenData = input.provider.providerFamily === 'meta'
      ? await tryUpgradeMetaLongLivedToken({
          provider: input.provider, config, tokenUrl, initial: parsed.data,
          fetcher: this.fetcher, timeoutMs: this.requestTimeoutMs, nowMs: this.now(),
        })
      : parsed.data;
    const scopeCheck = validateGrantedScopes(input.provider, tokenData.scopes);
    if (!scopeCheck.ok) throw new OAuthFlowError('OAUTH_SCOPES_INSUFFICIENT', 403, `Provider grant missing required scopes: ${scopeCheck.missingScopes.join(', ')}`);
    const grantedScopes = tokenData.scopes.length > 0 ? Object.freeze(tokenData.scopes) : input.provider.requestedScopes;
    const grant = this.pendingGrants.create({
      workspaceId: admin.workspaceId, userId: admin.userId, connectorId: input.provider.connectorId,
      grantedScopes, tokenExpiresAt: tokenData.expiresAt,
      payload: {
        accessToken: tokenData.accessToken, refreshToken: tokenData.refreshToken, tokenType: tokenData.tokenType,
        oauthClientId: config.clientId, oauthConfigSource: config.source ?? 'deployment',
      },
    });
    return Object.freeze({
      grantId: grant.grantId, connectorId: input.provider.connectorId, providerFamily: input.provider.providerFamily,
      workspaceId: admin.workspaceId, actorUserId: admin.userId, tokenType: tokenData.tokenType,
      expiresAt: tokenData.expiresAt, grantExpiresAt: new Date(grant.expiresAtMs).toISOString(),
      hasRefreshToken: grant.hasRefreshToken, grantedScopes, scopes: grantedScopes,
      additionalCredentialsRequired: this.additionalCredentials(input.provider, config),
      resourceDiscoveryKind: input.provider.resourceDiscoveryKind, stateStoreDurability: this.pendingGrants.durability,
    });
  }

  private requireAdmin(actor: AuthContext | null): AuthContext {
    if (!actor) throw new OAuthFlowError('UNAUTHORIZED', 401, 'Authentication required');
    if (actor.isDemo || actor.role !== 'admin') throw new OAuthFlowError('FORBIDDEN', 403, 'Workspace admin role required for OAuth authorization');
    return actor;
  }
  private resolveProvider(connectorId: string): StrategicOAuthProviderDefinition {
    if (!Object.prototype.hasOwnProperty.call(STRATEGIC_OAUTH_PROVIDERS, connectorId)) {
      throw new OAuthFlowError('UNSUPPORTED_OAUTH_CONNECTOR', 404, `Connector "${connectorId}" is not an enabled strategic OAuth connector`);
    }
    return STRATEGIC_OAUTH_PROVIDERS[connectorId as StrategicOAuthConnectorId];
  }
  private requirePendingGrant(grantId: string, actor: AuthContext) {
    const trimmed = typeof grantId === 'string' ? grantId.trim() : '';
    if (!trimmed || trimmed.length > 256) throw new OAuthFlowError('INPUT_INVALID', 400, 'grantId is required');
    const lookup = this.pendingGrants.lookup(trimmed, actor);
    if (!lookup.ok) throw mapOAuthGrantLookupError(lookup.reason);
    return lookup.grant;
  }
  private requireCustodyServices(): { readonly source: OAuthSourceConnectionPort; readonly broker: CredentialBrokerPort } {
    if (!this.sourceIntegration || !this.credentialBroker) throw new OAuthFlowError('OAUTH_CUSTODY_UNAVAILABLE', 503, 'OAuth connection custody services are not wired');
    return { source: this.sourceIntegration, broker: this.credentialBroker };
  }
  private requireExecutionMode(
    actor: AuthContext, connectorId: string, operations: readonly ScopedPilotReadOperation[],
  ): Exclude<ProviderExecutionMode, 'disabled'> {
    try {
      const resolved = resolveScopedConnectorExecutionMode(this.resolveRuntime(), {
        workspaceId: actor.workspaceId, connectorId, operations, env: this.env, now: new Date(this.now()),
      });
      if (!resolved) throw new OAuthFlowError('PROVIDER_EXECUTION_DISABLED', 403, 'Provider execution is disabled');
      return resolved;
    } catch (error) {
      if (error instanceof OAuthFlowError) throw error;
      throw new OAuthFlowError('PROVIDER_EXECUTION_DISABLED', 403, 'Runtime classification failed closed');
    }
  }
  private async callSource<T>(fn: () => Promise<T>): Promise<T> {
    try { return await fn(); } catch (error) { throw mapOAuthSourceError(error); }
  }
  private async boundConfig(
    actor: AuthContext, provider: StrategicOAuthProviderDefinition, binding: { readonly oauthClientId?: unknown; readonly oauthConfigSource?: unknown },
  ): Promise<DeploymentOAuthClientConfig> {
    const config = binding.oauthConfigSource === 'workspace'
      ? await this.authorizationState.requireConfig(provider, actor) : requireDeploymentOAuthConfig(this.env, provider);
    if ((binding.oauthConfigSource === 'workspace' && config.source !== 'workspace')
      || (binding.oauthClientId && binding.oauthClientId !== config.clientId)) {
      throw new OAuthFlowError('REAUTHORIZATION_REQUIRED', 409, 'OAuth client changed; interactive reauthorization is required');
    }
    return config;
  }
  private additionalCredentials(provider: StrategicOAuthProviderDefinition, config: DeploymentOAuthClientConfig | null): readonly string[] {
    return config?.developerToken
      ? provider.additionalCredentialsRequired.filter((field) => field !== 'developerToken') : provider.additionalCredentialsRequired;
  }
}
