import type { AuthContext } from '../../ports/auth';
import type { CredentialBrokerPort, OAuth2CredentialBundle } from '../../ports/connector-credential-bundle';
import type { ExchangedOAuthGrantStore } from '../../ports/exchanged-oauth-grant';
import type { ProviderExecutionMode, RuntimeClassification } from '../../ports/runtime-policy';
import type { SourceConnection } from '../../ports/source-observation';
import { resolveRuntimeClassification } from '../runtime/runtime-policy';
import {
  bindAdsReportingIfApplicable, createNativeDurableGrant, mapDurableGrantErrorToOAuth,
  persistActivatedNativeOAuthConnection, runDurableNativeActivation, runDurableNativeDiscovery,
} from './exchanged-grant-bridge';
import type { LiveAdsBindingRecorder } from './meta-system-user-connector.service';
import {
  formatOAuthConnectorStatus, formatOAuthPendingGrantSummary, formatOAuthStartResult,
  mapOAuthBrokerError, mapOAuthGrantLookupError, mapOAuthSourceError,
  OAUTH_AUTHORIZATION_FLOW_SERVICE, OAuthFlowError, performOAuthTokenHttpCall,
  requireDeploymentOAuthConfig, tryUpgradeMetaLongLivedToken,
  type OAuthActivateGrantResult, type OAuthAuthorizationFlowOptions, type OAuthBrowserCallbackResult,
  type OAuthConnectorStatus, type OAuthDiscoveredResourcesResult, type OAuthFlowErrorCode,
  type OAuthPendingGrantSummary, type OAuthRefreshConnectionResult, type OAuthSourceConnectionPort,
  type StartOAuthResult,
} from './oauth-flow-types';
import {
  discoverProviderResources, PendingOAuthGrantStore,
  type DiscoveredOAuthResource, type OAuthFetcher, type OAuthHttpResponse,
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
  private readonly durableGrants: ExchangedOAuthGrantStore | null;
  private readonly adsBindingRecorder: LiveAdsBindingRecorder | null;
  private readonly grantTtlMs: number | undefined;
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
    this.grantTtlMs = options.grantTtlMs;
    this.pendingGrants = new PendingOAuthGrantStore({ now: this.now, ttlMs: options.grantTtlMs, maxGrants: options.maxPendingGrants });
    this.durableGrants = options.exchangedGrantStore ?? null;
    this.adsBindingRecorder = options.adsBindingRecorder ?? null;
    this.mcpGrantBridge = options.mcpGrantBridge ?? null;
  }

  private get grantDurability() {
    return this.durableGrants ? this.durableGrants.durability : this.pendingGrants.durability;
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
    return formatOAuthConnectorStatus(provider, inspection, this.grantDurability, this.authorizationState.durability);
  }

  startAuthorization(connectorId: string, actor: AuthContext | null): StartOAuthResult {
    const admin = this.requireAdmin(actor);
    const provider = this.resolveProvider(connectorId);
    return formatOAuthStartResult(provider, this.authorizationState.startLocal(provider, admin), this.grantDurability, this.authorizationState.durability);
  }

  async startScopedAuthorization(connectorId: string, actor: AuthContext): Promise<StartOAuthResult> {
    const admin = this.requireAdmin(actor);
    const provider = this.resolveProvider(connectorId);
    if (this.authorizationState.durability === 'postgres_single_use') this.requireExecutionMode(admin, provider.connectorId, ['validate', 'read']);
    return formatOAuthStartResult(provider, await this.authorizationState.start(provider, admin), this.grantDurability, this.authorizationState.durability);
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
  ): Promise<OAuthDiscoveredResourcesResult> {
    const admin = this.requireAdmin(actor);
    if (this.mcpGrantBridge && await this.mcpGrantBridge.hasGrant(admin, grantId)) {
      return this.mcpGrantBridge.discoverGrantResources(admin, grantId);
    }
    if (this.durableGrants) {
      return runDurableNativeDiscovery({
        store: this.durableGrants, admin, grantId,
        resolveProvider: (id) => this.resolveProvider(id),
        boundConfig: (a, p, cfg) => this.boundConfig(a, p, cfg),
        discover: (provider, config, accessToken) => discoverProviderResources({
          provider, config, accessToken, env: this.env, fetcher: this.fetcher, timeoutMs: this.requestTimeoutMs,
        }),
      });
    }
    const grant = this.requirePendingGrant(grantId, admin);
    const provider = STRATEGIC_OAUTH_PROVIDERS[grant.connectorId];
    const payload = this.pendingGrants.openPayload(grant);
    const config = await this.boundConfig(admin, provider, payload);
    const discovered = await discoverProviderResources({
      provider, config, accessToken: payload.accessToken, env: this.env,
      fetcher: this.fetcher, timeoutMs: this.requestTimeoutMs,
    });
    if (!discovered.ok) throw new OAuthFlowError('OAUTH_RESOURCE_DISCOVERY_FAILED', discovered.status, discovered.reason);
    this.pendingGrants.updateDiscovery(grant, discovered.data.resources, discovered.data.pageAccessTokens);
    return Object.freeze({
      grantId: grant.grantId, connectorId: provider.connectorId, providerFamily: provider.providerFamily,
      resourceDiscoveryKind: provider.resourceDiscoveryKind, resources: discovered.data.resources,
      additionalCredentialsRequired: provider.additionalCredentialsRequired,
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
    if (this.mcpGrantBridge && await this.mcpGrantBridge.hasGrant(admin, grantId)) {
      return this.mcpGrantBridge.activateGrant(admin, grantId, input);
    }
    const { source, broker } = this.requireCustodyServices();
    const resourceId = typeof input?.resourceId === 'string' ? input.resourceId.trim() : '';
    if (!resourceId || resourceId.length > 128 || /[\x00-\x1f\x7f]/.test(resourceId)) {
      throw new OAuthFlowError('INPUT_INVALID', 400, 'resourceId must be a valid non-empty identifier');
    }
    if (this.durableGrants) {
      return runDurableNativeActivation({
        store: this.durableGrants, admin, grantId: grantId.trim(), resourceId,
        resolveProvider: (id) => this.resolveProvider(id),
        requireExecutionMode: (a, id) => this.requireExecutionMode(a, id, ['validate', 'read']),
        boundConfig: (a, p, cfg) => this.boundConfig(a, p, cfg),
        discover: (provider, config, accessToken) => discoverProviderResources({
          provider, config, accessToken, env: this.env, fetcher: this.fetcher, timeoutMs: this.requestTimeoutMs,
        }),
        persist: ({ provider, executionMode, selectedResource, payload, grantedScopes, tokenExpiresAt }) =>
          this.persistActivatedNativeConnection({
            admin, provider, executionMode, resourceId, selectedResource, payload,
            grantedScopes, tokenExpiresAt, additionalCredentials: input.additionalCredentials, source, broker,
          }),
        recoverPersisted: async ({ provider, executionMode, connectionId, credentialVersion, resourceId: recoveredResId, grantedScopes, tokenExpiresAt }) => {
          await bindAdsReportingIfApplicable(this.adsBindingRecorder, admin, provider, connectionId, recoveredResId, credentialVersion, executionMode);
          const meta = await broker.inspect(admin, connectionId);
          return Object.freeze({
            status: 'ACTIVE' as const, connectionId, connectorId: provider.connectorId,
            provider: provider.sourceProvider, resourceId: recoveredResId,
            credentialVersion: meta?.credentialVersion ?? credentialVersion,
            executionMode, grantedScopes, expiresAt: tokenExpiresAt,
            providerScopeIsReadOnly: provider.providerScopeIsReadOnly, readOnlyEnforcement: provider.readOnlyEnforcement,
            activatedAt: meta?.rotatedAt ?? new Date(this.now()).toISOString(),
          });
        },
      });
    }
    const grant = this.requirePendingGrant(grantId, admin);
    const provider = STRATEGIC_OAUTH_PROVIDERS[grant.connectorId];
    const executionMode = this.requireExecutionMode(admin, provider.connectorId, ['validate', 'read']);
    if (!this.pendingGrants.tryAcquireActivationLock(grant.grantId)) {
      throw new OAuthFlowError('OAUTH_GRANT_ALREADY_ACTIVATING', 409, 'Pending OAuth grant activation is already in progress');
    }
    try {
      if (grant.discoveredResources === null) await this.discoverGrantResources(admin, grant.grantId);
      const refreshedGrant = this.requirePendingGrant(grant.grantId, admin);
      const selectedResource = (refreshedGrant.discoveredResources ?? []).find((item) => item.resourceId === resourceId);
      if (!selectedResource) {
        throw new OAuthFlowError('OAUTH_RESOURCE_NOT_AUTHORIZED', 403, 'Selected resourceId is not in the provider-authorized resource list for this grant');
      }
      const payload = this.pendingGrants.openPayload(refreshedGrant);
      const result = await this.persistActivatedNativeConnection({
        admin, provider, executionMode, resourceId, selectedResource, payload,
        grantedScopes: refreshedGrant.grantedScopes, tokenExpiresAt: refreshedGrant.tokenExpiresAt,
        additionalCredentials: input.additionalCredentials, source, broker,
      });
      this.pendingGrants.consume(refreshedGrant.grantId);
      return result.output;
    } finally {
      this.pendingGrants.releaseActivationLock(grant.grantId);
    }
  }

  /**
   * §15 Non-destructive single-resource activation used by multi-resource bulk activation so
   * multiple authorized resources can be activated from one OAuth grant without forcing re-login.
   */
  async activateSingleResourceNonDestructive(
    actor: AuthContext,
    grantId: string,
    input: { readonly resourceId: string; readonly additionalCredentials?: Readonly<Record<string, string>> },
  ): Promise<OAuthActivateGrantResult> {
    const admin = this.requireAdmin(actor);
    const { source, broker } = this.requireCustodyServices();
    const resourceId = typeof input?.resourceId === 'string' ? input.resourceId.trim() : '';
    if (!resourceId || resourceId.length > 128 || /[\x00-\x1f\x7f]/.test(resourceId)) {
      throw new OAuthFlowError('INPUT_INVALID', 400, 'resourceId must be a valid non-empty identifier');
    }
    if (!this.durableGrants) {
      throw new OAuthFlowError('OAUTH_CUSTODY_UNAVAILABLE', 503, 'Durable grant store required for multi-resource activation');
    }
    const record = await this.durableGrants.lookup(admin, grantId.trim());
    if (!record || record.grantKind !== 'native-oauth') {
      throw new OAuthFlowError('OAUTH_GRANT_NOT_FOUND', 404, 'Pending OAuth grant was not found');
    }
    const provider = this.resolveProvider(record.connectorId);
    const executionMode = this.requireExecutionMode(admin, provider.connectorId, ['validate', 'read']);
    const payload = await this.durableGrants.openPayload(admin, grantId.trim());
    const cfg = payload.providerConfig ?? {};
    const resources = Array.isArray(payload.discoveredResources) ? payload.discoveredResources : [];
    const selectedResource = resources.find((r) => (r as { resourceId?: string }).resourceId === resourceId) as
      | import('./oauth-grant-lifecycle').DiscoveredOAuthResource
      | undefined;
    if (!selectedResource) {
      throw new OAuthFlowError('OAUTH_RESOURCE_NOT_AUTHORIZED', 403, 'Selected resourceId is not in the authorized resource list');
    }
    const persisted = await this.persistActivatedNativeConnection({
      admin, provider, executionMode, resourceId, selectedResource,
      payload: {
        accessToken: payload.accessToken,
        refreshToken: payload.refreshToken ?? null,
        tokenType: payload.tokenType ?? 'Bearer',
        oauthClientId: typeof cfg.oauthClientId === 'string' ? cfg.oauthClientId : undefined,
        oauthConfigSource: cfg.oauthConfigSource === 'workspace' ? 'workspace' : 'deployment',
        pageAccessTokens: cfg.pageAccessTokens as Record<string, string> | undefined,
      },
      grantedScopes: payload.grantedScopes ?? provider.requestedScopes,
      tokenExpiresAt: record.tokenExpiresAt,
      additionalCredentials: input.additionalCredentials,
      source, broker,
    });
    return persisted.output;
  }

  private async persistActivatedNativeConnection(input: {
    readonly admin: AuthContext; readonly provider: StrategicOAuthProviderDefinition;
    readonly executionMode: Exclude<ProviderExecutionMode, 'disabled'>; readonly resourceId: string;
    readonly selectedResource: DiscoveredOAuthResource;
    readonly payload: { readonly accessToken: string; readonly refreshToken: string | null; readonly tokenType: string; readonly oauthClientId?: string; readonly oauthConfigSource?: 'workspace' | 'deployment'; readonly pageAccessTokens?: Readonly<Record<string, string>> };
    readonly grantedScopes: readonly string[]; readonly tokenExpiresAt: string | null;
    readonly additionalCredentials?: Readonly<Record<string, string>>;
    readonly source: OAuthSourceConnectionPort; readonly broker: CredentialBrokerPort;
  }) {
    const app = await this.boundConfig(input.admin, input.provider, input.payload);
    return persistActivatedNativeOAuthConnection({
      ...input,
      app,
      syntheticApiBaseUrl: this.syntheticApiBaseUrl,
      adsBindingRecorder: this.adsBindingRecorder,
      callSource: (fn) => this.callSource(fn),
    });
  }

  async cancelGrant(actor: AuthContext | null, grantId: string): Promise<{ readonly cancelled: true; readonly grantId: string; readonly connectorId: StrategicOAuthConnectorId }> {
    const admin = this.requireAdmin(actor);
    if (this.mcpGrantBridge && await this.mcpGrantBridge.hasGrant(admin, grantId)) {
      return this.mcpGrantBridge.cancelGrant(admin, grantId);
    }
    const trimmed = typeof grantId === 'string' ? grantId.trim() : '';
    if (!trimmed) throw new OAuthFlowError('INPUT_INVALID', 400, 'grantId is required');
    if (this.durableGrants) {
      const cancelled = await this.durableGrants.cancel(admin, trimmed).catch((e) => { throw mapDurableGrantErrorToOAuth(e); });
      return Object.freeze({ cancelled: true, grantId: cancelled.grantId, connectorId: cancelled.connectorId as StrategicOAuthConnectorId });
    }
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
    await bindAdsReportingIfApplicable(this.adsBindingRecorder, admin, provider, connection.id, connection.pageId, updated.credentialVersion, executionMode);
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
    if (this.durableGrants) {
      const mode = this.requireExecutionMode(admin, input.provider.connectorId, ['validate', 'read']);
      const durable = await createNativeDurableGrant(this.durableGrants, {
        actor: admin, connectorId: input.provider.connectorId, executionMode: mode,
        nowMs: this.now(), ttlMs: this.grantTtlMs, grantedScopes, tokenExpiresAt: tokenData.expiresAt,
        accessToken: tokenData.accessToken, refreshToken: tokenData.refreshToken, tokenType: tokenData.tokenType,
        oauthClientId: config.clientId, oauthConfigSource: config.source ?? 'deployment',
      });
      return formatOAuthPendingGrantSummary({
        grantId: durable.grantId, provider: input.provider, actor: admin, tokenType: tokenData.tokenType,
        expiresAt: tokenData.expiresAt, grantExpiresAt: durable.expiresAt,
        hasRefreshToken: Boolean(tokenData.refreshToken), grantedScopes, stateStoreDurability: this.grantDurability,
      });
    }
    const grant = this.pendingGrants.create({
      workspaceId: admin.workspaceId, userId: admin.userId, connectorId: input.provider.connectorId,
      grantedScopes, tokenExpiresAt: tokenData.expiresAt,
      payload: {
        accessToken: tokenData.accessToken, refreshToken: tokenData.refreshToken, tokenType: tokenData.tokenType,
        oauthClientId: config.clientId, oauthConfigSource: config.source ?? 'deployment',
      },
    });
    return formatOAuthPendingGrantSummary({
      grantId: grant.grantId, provider: input.provider, actor: admin, tokenType: tokenData.tokenType,
      expiresAt: tokenData.expiresAt, grantExpiresAt: new Date(grant.expiresAtMs).toISOString(),
      hasRefreshToken: grant.hasRefreshToken, grantedScopes, stateStoreDurability: this.grantDurability,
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
}
