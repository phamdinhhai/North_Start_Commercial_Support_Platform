import { randomBytes } from 'node:crypto';
import type { AuthContext } from '../../ports/auth';
import { type CredentialBrokerPort, type McpTokenBundle } from '../../ports/connector-credential-bundle';
import type { ProviderExecutionMode, RuntimeClassification } from '../../ports/runtime-policy';
import type {
  DeploymentOAuthClientConfig, OAuthAuthorizationStateScope, WorkspaceOAuthConfigStore,
} from '../../ports/workspace-oauth-config';
import { resolveRuntimeClassification } from '../runtime/runtime-policy';
import { AesGcmCredentialBroker, deriveCustodyKeyFromEnv } from './aes-gcm-credential-broker';
import type { AdsConnectorDestinationBridge } from './ads-connector-destination.bridge';
import {
  callMcpSource, mapMcpBrokerError, persistUniversalMcpConnection, validateMcpGoogleCustomerId,
  validateMcpOptionalLabel, validateMcpResourceId, validateMcpToken,
} from './universal-remote-mcp-persist';
import type { LiveAdsBindingRecorder } from './meta-system-user-connector.service';
import { isEligibleMetaAccount, syncMetaMcpCampaignReport, type MetaMcpReportSyncResult } from './meta-ads-mcp-report';
import { syncTikTokMcpCampaignReport } from './tiktok-ads-mcp-report';
import {
  filterAllowedReadOnlyMcpTools, getOfficialMcpProfile, OFFICIAL_MCP_CONNECTOR_IDS, OFFICIAL_MCP_PROFILES,
  PANCAKE_CHAT_MCP_HEADERS,
  resolveOperatorGoogleAdsMcpSidecarUrl, validateOfficialMcpEndpointUrl,
  type McpAuthHeaderMode, type OfficialMcpConnectorId, type OfficialMcpProfile,
} from './official-mcp-profiles';
import {
  APP_INTEGRATIONS_BASE, buildMetaAdsMcpToolArgs, normalizeDiscoveredMcpResources,
  PendingMcpGrantStore, pickPinnedOAuthUrl, resolveMcpOAuthEndpoints,
  UniversalMcpError, type DiscoveredMcpResource, type UniversalMcpErrorCode,
} from './universal-remote-mcp-helpers';
import {
  buildMcpOAuthGrantBridge, defaultStreamableHttpMcpCall, exchangeMcpOAuthCode, McpOAuthStateManager,
  registerDynamicMcpClient, sha256Base64Url, type ExtendedMcpOAuthStateSecret, type StreamableHttpMcpCaller,
  type UniversalHttpFetcher, type UniversalMcpConnectResult, type UniversalMcpDiscoverResult,
  type UniversalMcpOAuthCallbackResult, type UniversalMcpOAuthStartResult,
  type UniversalMcpProfileSummary, type UniversalMcpSourcePort,
} from './universal-remote-mcp-oauth';
import {
  mapDurableGrantErrorToMcp, readDurableMcpGrant, runDurableMcpActivation, runDurableMcpCallbackSave,
} from './exchanged-grant-bridge';
import type { ExchangedOAuthGrantStore } from '../../ports/exchanged-oauth-grant';
import type { McpPendingGrantBridge } from './oauth-flow-types';
import { resolveWorkspaceCallbackBase } from './workspace-integration-app-config';
import { resolveScopedConnectorExecutionMode, type ScopedPilotReadOperation } from './provider-scoped-activation';

export { UniversalMcpError, type DiscoveredMcpResource, type UniversalMcpErrorCode } from './universal-remote-mcp-helpers';
export {
  UniversalMcpSyncHandler, type StreamableHttpMcpCaller, type StreamableHttpMcpCallerInput, type UniversalHttpFetcher,
  type UniversalMcpConnectResult, type UniversalMcpDiscoverResult, type UniversalMcpOAuthCallbackResult,
  type UniversalMcpOAuthStartResult, type UniversalMcpProfileSummary, type UniversalMcpSourcePort,
} from './universal-remote-mcp-oauth';
export const UNIVERSAL_REMOTE_MCP_SERVICE = Symbol('UNIVERSAL_REMOTE_MCP_SERVICE');

export interface UniversalRemoteMcpServiceOptions {
  readonly source: UniversalMcpSourcePort;
  readonly broker?: CredentialBrokerPort;
  readonly workspaceConfig?: WorkspaceOAuthConfigStore | null;
  readonly exchangedGrantStore?: ExchangedOAuthGrantStore | null;
  readonly mcpCaller?: StreamableHttpMcpCaller;
  readonly adsDestination?: AdsConnectorDestinationBridge;
  readonly adsBindingRecorder?: LiveAdsBindingRecorder | null;
  readonly fetcher?: UniversalHttpFetcher;
  readonly env?: NodeJS.ProcessEnv;
  readonly resolveRuntime?: () => Pick<RuntimeClassification, 'deploymentMode' | 'providerExecutionMode' | 'liveProvidersAuthorized'>;
  readonly now?: () => number;
  readonly stateTtlMs?: number;
  readonly requestTimeoutMs?: number;
}

const appRedirect = (params: Record<string, string>) => `${APP_INTEGRATIONS_BASE}?${new URLSearchParams(params).toString()}`;

export class UniversalRemoteMcpService {
  private readonly broker: CredentialBrokerPort;
  private readonly workspaceConfig: WorkspaceOAuthConfigStore | null;
  private readonly fetcher: UniversalHttpFetcher;
  private readonly env: NodeJS.ProcessEnv;
  private readonly resolveRuntime: () => Pick<RuntimeClassification, 'deploymentMode' | 'providerExecutionMode' | 'liveProvidersAuthorized'>;
  private readonly now: () => number;
  private readonly stateTtlMs: number;
  private readonly timeoutMs: number;
  private readonly mcpCaller: StreamableHttpMcpCaller;
  private readonly states: McpOAuthStateManager;
  private readonly pendingGrants: PendingMcpGrantStore;
  private readonly durableGrants: ExchangedOAuthGrantStore | null;

  constructor(private readonly opts: UniversalRemoteMcpServiceOptions) {
    this.env = opts.env ?? process.env;
    this.broker = opts.broker ?? new AesGcmCredentialBroker(deriveCustodyKeyFromEnv(this.env, { allowEphemeralTestFallback: true }));
    this.workspaceConfig = opts.workspaceConfig ?? null;
    this.fetcher = opts.fetcher ?? ((url, init) => fetch(url, init));
    this.resolveRuntime = opts.resolveRuntime ?? (() => resolveRuntimeClassification(this.env));
    this.now = opts.now ?? (() => Date.now());
    this.stateTtlMs = opts.stateTtlMs ?? 600_000;
    this.timeoutMs = opts.requestTimeoutMs ?? 10_000;
    this.states = new McpOAuthStateManager(this.workspaceConfig, this.now, this.stateTtlMs);
    this.pendingGrants = new PendingMcpGrantStore(this.now);
    this.durableGrants = opts.exchangedGrantStore ?? null;
    this.mcpCaller = opts.mcpCaller ?? ((input) => defaultStreamableHttpMcpCall(this.fetcher, this.timeoutMs, input));
  }
  async listProfiles(ctx: AuthContext | null): Promise<{ readonly profiles: readonly UniversalMcpProfileSummary[] }> {
    const actor = this.requireAdmin(ctx);
    const profiles: UniversalMcpProfileSummary[] = [];
    for (const id of OFFICIAL_MCP_CONNECTOR_IDS) {
      const profile = OFFICIAL_MCP_PROFILES[id];
      let configured = profile.supportsDirectToken;
      let source: UniversalMcpProfileSummary['source'] = 'direct_token';
      let redirectUri: string | null = null;
      if (profile.supportsOAuth) {
        const wsApp = !profile.supportsDcr && profile.oauthAppFamily
          ? await this.workspaceConfig?.get(actor, profile.oauthAppFamily).catch(() => null)
          : null;
        const base = resolveWorkspaceCallbackBase(wsApp?.redirectBaseUrl, this.env);
        redirectUri = base ? `${base}/v1/integrations/mcp/${profile.connectorId}/oauth/callback` : null;
        if (wsApp && redirectUri) { configured = true; source = 'workspace'; }
        else if (this.readDeploymentOAuth(profile, redirectUri)) { configured = true; source = 'deployment'; }
        else if (profile.supportsDcr && redirectUri) { configured = true; source = 'dcr_automatic'; }
        else { configured = profile.supportsDirectToken; source = 'direct_token_only'; }
      }
      const operatorSidecarConfigured = profile.connectorId === 'google-ads-mcp'
        ? Boolean(resolveOperatorGoogleAdsMcpSidecarUrl(this.env, this.safeRuntime())) : undefined;
      profiles.push(Object.freeze({
        connectorId: profile.connectorId, providerId: profile.providerId, displayName: profile.displayName,
        configured, supportsOAuth: profile.supportsOAuth, supportsDcr: profile.supportsDcr,
        supportsDirectToken: profile.supportsDirectToken, canonicalEndpoints: profile.canonicalEndpoints,
        allowSelfHostedHttps: profile.allowSelfHostedHttps, authHeaderModes: profile.authHeaderModes,
        defaultAuthHeaderMode: profile.defaultAuthHeaderMode, readOnlyToolCount: profile.allowedReadOnlyTools.size,
        source, redirectUri,
        ...(operatorSidecarConfigured !== undefined ? { operatorSidecarConfigured } : {}),
      }));
    }
    return Object.freeze({ profiles: Object.freeze(profiles) });
  }
  async discover(
    ctx: AuthContext | null, connectorId: string,
    input: { readonly endpointUrl?: string; readonly authHeaderMode?: McpAuthHeaderMode; readonly token: string },
  ): Promise<UniversalMcpDiscoverResult> {
    const actor = this.requireAdmin(ctx);
    const profile = this.requireProfile(connectorId);
    const mode = this.requireExecutionMode(actor, profile.connectorId, ['discover']);
    return this.executeDiscovery(
      profile, mode, this.resolveEndpoint(profile, mode, input?.endpointUrl),
      this.resolveHeaderMode(profile, input?.authHeaderMode), this.validateToken(input?.token),
    );
  }
  async connect(
    ctx: AuthContext | null, connectorId: string,
    input: {
      readonly endpointUrl?: string; readonly authHeaderMode?: McpAuthHeaderMode; readonly token: string;
      readonly resourceId: string; readonly resourceName?: string; readonly loginCustomerId?: string;
    },
  ): Promise<UniversalMcpConnectResult> {
    const actor = this.requireAdmin(ctx);
    const profile = this.requireProfile(connectorId);
    const mode = this.requireExecutionMode(actor, profile.connectorId, ['validate', 'read']);
    const endpointUrl = this.resolveEndpoint(profile, mode, input?.endpointUrl);
    const authHeaderMode = this.resolveHeaderMode(profile, input?.authHeaderMode);
    const token = this.validateToken(input?.token);
    const resourceId = this.validateResourceId(profile, input?.resourceId);
    const resourceName = this.validateOptionalLabel(input?.resourceName);
    const loginCustomerId = input?.loginCustomerId ? this.validateGoogleCustomerId(input.loginCustomerId, 'loginCustomerId') : undefined;
    if (profile.connectorId === 'meta-ads-mcp' || profile.connectorId === 'pancake-remote-mcp') {
      this.requireExecutionMode(actor, profile.connectorId, ['discover']);
      const discovered = await this.executeDiscovery(profile, mode, endpointUrl, authHeaderMode, token);
      if (!discovered.resources.some((resource) => profile.connectorId === 'meta-ads-mcp'
        ? isEligibleMetaAccount(resource, resourceId)
        : resource.resourceId === resourceId)) {
        throw new UniversalMcpError('OAUTH_RESOURCE_NOT_AUTHORIZED', 403);
      }
    } else {
      await this.probeReadOnlyContract(profile, mode, endpointUrl, authHeaderMode, token);
    }
    return this.persistConnection(actor, profile, mode, { endpointUrl, authHeaderMode, token, resourceId, resourceName, loginCustomerId });
  }
  async startOAuth(
    ctx: AuthContext | null, connectorId: string, input: { readonly endpointUrl?: string } = {},
  ): Promise<UniversalMcpOAuthStartResult> {
    const actor = this.requireAdmin(ctx);
    const profile = this.requireProfile(connectorId);
    const mode = this.requireExecutionMode(actor, profile.connectorId, ['validate', 'read']);
    if (!profile.supportsOAuth) throw new UniversalMcpError('OAUTH_NOT_SUPPORTED', 400);
    const endpointUrl = this.resolveEndpoint(profile, mode, input?.endpointUrl);
    // §7 OAuth Client Separation: DCR-enabled MCP connectors (TikTok MCP, Pancake MCP) MUST NOT
    // silently inherit Marketing API OAuth App credentials from workspace_integration_app_config.
    const wsApp = !profile.supportsDcr && profile.oauthAppFamily
      ? await this.workspaceConfig?.get(actor, profile.oauthAppFamily).catch(() => null)
      : null;
    const base = resolveWorkspaceCallbackBase(wsApp?.redirectBaseUrl, this.env);
    if (!base) throw new UniversalMcpError('OAUTH_APP_NOT_CONFIGURED', 503, 'Callback base URL must be configured');
    const redirectUri = `${base}/v1/integrations/mcp/${profile.connectorId}/oauth/callback`;
    const endpoints = resolveMcpOAuthEndpoints(profile, mode, endpointUrl, this.env);

    let config: DeploymentOAuthClientConfig | null = wsApp
      ? { clientId: wsApp.clientId, clientSecret: wsApp.clientSecret, redirectUri, source: 'workspace' }
      : this.readDeploymentOAuth(profile, redirectUri);
    let authorizeBase = endpoints.authorizeUrl;
    let tokenUrl = endpoints.tokenUrl;
    let dcrUsed = false;

    if (!config) {
      if (!profile.supportsDcr || !endpoints.dcrRegisterUrl) throw new UniversalMcpError('OAUTH_APP_NOT_CONFIGURED', 503);
      const dcr = await registerDynamicMcpClient({
        fetcher: this.fetcher, dcrUrl: endpoints.dcrRegisterUrl, redirectUri, profile, mode, fallback: endpoints, timeoutMs: this.timeoutMs,
      });
      config = { clientId: dcr.clientId, clientSecret: dcr.clientSecret, redirectUri, source: 'deployment' };
      authorizeBase = dcr.authorizeUrl; tokenUrl = dcr.tokenUrl; dcrUsed = true;
    }

    const rawState = randomBytes(32).toString('base64url');
    const codeVerifier = randomBytes(32).toString('base64url');
    const scope: OAuthAuthorizationStateScope = {
      stateHash: sha256Base64Url(rawState), workspaceId: actor.workspaceId, userId: actor.userId, connectorId: profile.connectorId,
    };
    const secret: ExtendedMcpOAuthStateSecret = { codeVerifier, config, endpointUrl, tokenUrl, dcrUsed };
    await this.states.store(actor, scope, secret);

    const authUrl = new URL(authorizeBase);
    for (const [k, v] of [
      ['response_type', 'code'], ['client_id', config.clientId], ['redirect_uri', redirectUri],
      ['state', rawState], ['code_challenge', sha256Base64Url(codeVerifier)], ['code_challenge_method', 'S256'],
      ['scope', profile.oauthScopes.join(profile.oauthScopeDelimiter)], ['resource', endpointUrl],
    ]) authUrl.searchParams.set(k, v);
    return Object.freeze({ connectorId: profile.connectorId, endpointUrl, authorizeUrl: authUrl.toString(), redirectUri, stateExpiresAt: new Date(this.now() + this.stateTtlMs).toISOString(), dcrUsed });
  }
  async handleOAuthCallback(input: {
    readonly connectorId: string; readonly query: Readonly<Record<string, string | undefined>>; readonly actor: AuthContext | null;
  }): Promise<UniversalMcpOAuthCallbackResult> {
    const profile = getOfficialMcpProfile(input.connectorId);
    if (!profile || !profile.supportsOAuth) {
      return Object.freeze({ ok: false, errorCode: 'UNKNOWN_MCP_CONNECTOR', redirectUrl: appRedirect({ oauthError: 'UNKNOWN_MCP_CONNECTOR' }) });
    }
    try {
      const actor = this.requireAdmin(input.actor);
      const mode = this.requireExecutionMode(actor, profile.connectorId, ['validate', 'read']);
      const rawError = typeof input.query.error === 'string' ? input.query.error.trim() : '';
      const rawState = typeof input.query.state === 'string' ? input.query.state.trim() : '';
      if (rawError) {
        if (rawState && rawState.length <= 512) await this.states.consume(actor, profile.connectorId, rawState).catch(() => undefined);
        const errorCode: UniversalMcpErrorCode = rawError.toLowerCase() === 'access_denied' ? 'OAUTH_CONSENT_DENIED' : 'OAUTH_PROVIDER_ERROR';
        return Object.freeze({ ok: false, connectorId: profile.connectorId, errorCode, redirectUrl: appRedirect({ oauthError: errorCode, connectorId: profile.connectorId }) });
      }
      const code = typeof input.query.code === 'string' ? input.query.code.trim() : '';
      if (!code || code.length > 2048 || !rawState || rawState.length > 512) throw new UniversalMcpError('INPUT_INVALID', 400, 'code and state are required');
      const stateSecret = await this.states.consume(actor, profile.connectorId, rawState);
      const endpointUrl = this.resolveEndpoint(profile, mode, stateSecret.endpointUrl);
      const fallback = resolveMcpOAuthEndpoints(profile, mode, endpointUrl, this.env);
      const allowedTokenOrigin = profile.connectorId === 'meta-ads-mcp' ? 'https://graph.facebook.com' : new URL(endpointUrl).origin;
      const tokenUrl = pickPinnedOAuthUrl(stateSecret.tokenUrl, fallback.tokenUrl, mode, allowedTokenOrigin);
      const exchanged = await exchangeMcpOAuthCode({
        fetcher: this.fetcher, tokenUrl, config: stateSecret.config, code,
        codeVerifier: stateSecret.codeVerifier, resourceUrl: endpointUrl, timeoutMs: this.timeoutMs, now: this.now,
      });
      // §8 Durable Authentication BEFORE Discovery: ALWAYS persist the exchanged credential grant first
      // so a temporary MCP discovery error never destroys a valid OAuth token or forces re-login.
      const grantExpiresAt = new Date(this.now() + this.stateTtlMs).toISOString();
      const grantId = this.durableGrants
        ? await runDurableMcpCallbackSave({
            store: this.durableGrants, actor, connectorId: profile.connectorId, mode,
            expiresAt: grantExpiresAt, tokenExpiresAt: exchanged.expiresAt,
            accessToken: exchanged.accessToken, refreshToken: exchanged.refreshToken,
            grantedScopes: profile.oauthScopes, endpointUrl, resources: [],
            discoveryState: 'DISCOVERY_PENDING',
            tokenEndpoint: tokenUrl,
            oauthClientId: stateSecret.config.clientId,
            oauthClientSecret: stateSecret.config.clientSecret || null,
            dcrUsed: stateSecret.dcrUsed === true,
          })
        : this.pendingGrants.create({
            workspaceId: actor.workspaceId, userId: actor.userId, connectorId: profile.connectorId, endpointUrl, resources: [],
            secret: { accessToken: exchanged.accessToken, refreshToken: exchanged.refreshToken, endpointUrl, authHeaderMode: 'authorization-bearer', expiresAt: exchanged.expiresAt, scopes: profile.oauthScopes },
          }).grantId;
      try {
        const discovered = await this.executeDiscovery(profile, mode, endpointUrl, 'authorization-bearer', exchanged.accessToken);
        if (this.durableGrants) {
          await this.durableGrants.updateDiscovery(
            actor, grantId,
            discovered.resources as unknown as readonly Record<string, unknown>[],
            { discoveryState: 'RESOURCE_SELECTION_REQUIRED', lastDiscoveryError: null },
          );
        } else {
          this.pendingGrants.updateResources?.(grantId, discovered.resources);
        }
        return Object.freeze({
          ok: true, connectorId: profile.connectorId, grantId, resources: discovered.resources,
          redirectUrl: appRedirect({ oauthGrant: grantId, connectorId: profile.connectorId }),
        });
      } catch (discoveryErr) {
        const discoveryCode: UniversalMcpErrorCode = discoveryErr instanceof UniversalMcpError
          ? discoveryErr.code
          : 'PROVIDER_UNAVAILABLE';
        console.warn(JSON.stringify({
          event: 'mcp.oauth.post_auth_discovery_failed_retryable',
          connectorId: profile.connectorId,
          grantId,
          errorCode: discoveryCode,
        }));
        if (this.durableGrants) {
          await this.durableGrants.updateDiscovery(
            actor, grantId, [],
            { discoveryState: 'DISCOVERY_FAILED_RETRYABLE', lastDiscoveryError: discoveryCode },
          ).catch(() => undefined);
        }
        return Object.freeze({
          ok: true, connectorId: profile.connectorId, grantId, resources: [],
          redirectUrl: appRedirect({
            oauthGrant: grantId,
            connectorId: profile.connectorId,
            discoveryStatus: 'failed_retryable',
            discoveryError: discoveryCode,
          }),
        });
      }
    } catch (error) {
      const errorCode: UniversalMcpErrorCode = error instanceof UniversalMcpError ? error.code : 'OAUTH_TOKEN_EXCHANGE_FAILED';
      return Object.freeze({ ok: false, connectorId: profile.connectorId, errorCode, redirectUrl: appRedirect({ oauthError: errorCode, connectorId: profile.connectorId }) });
    }
  }
  async getPendingGrant(ctx: AuthContext | null, grantId: string) {
    const actor = this.requireAdmin(ctx);
    if (this.durableGrants) return readDurableMcpGrant(this.durableGrants, actor, grantId);
    const lookup = this.pendingGrants.lookup(grantId, actor);
    if (!lookup.ok) throw this.mapGrantError(lookup.reason);
    return Object.freeze({ grantId: lookup.grant.grantId, connectorId: lookup.grant.connectorId, endpointUrl: lookup.grant.endpointUrl, resources: lookup.grant.resources, grantExpiresAt: new Date(lookup.grant.expiresAtMs).toISOString() });
  }
  async activatePendingGrant(ctx: AuthContext | null, grantId: string, input: { readonly resourceId: string; readonly resourceName?: string; readonly loginCustomerId?: string }): Promise<UniversalMcpConnectResult> {
    const actor = this.requireAdmin(ctx);
    const loginCustomerId = input?.loginCustomerId ? this.validateGoogleCustomerId(input.loginCustomerId, 'loginCustomerId') : undefined;
    if (this.durableGrants) {
      return runDurableMcpActivation({
        store: this.durableGrants, actor, grantId, resourceId: input?.resourceId,
        normalizeResourceId: (connectorId, rawId) => this.validateResourceId(OFFICIAL_MCP_PROFILES[connectorId], rawId),
        validateResource: (connectorId, resources, rawId) => {
          const profile = OFFICIAL_MCP_PROFILES[connectorId];
          const mode = this.requireExecutionMode(actor, profile.connectorId, ['validate', 'read']);
          const normalizedId = this.validateResourceId(profile, rawId);
          if (!resources.some((r) => profile.connectorId === 'meta-ads-mcp' ? isEligibleMetaAccount(r, normalizedId) : r.resourceId === normalizedId)) {
            throw new UniversalMcpError('OAUTH_RESOURCE_NOT_AUTHORIZED', 403, 'Selected resourceId is not in the provider-authorized resource list for this grant');
          }
          return { mode, normalizedId };
        },
        persist: async ({
          connectorId, mode, endpointUrl, authHeaderMode, token, resourceId,
          refreshToken, tokenExpiresAt, tokenEndpoint, oauthClientId, oauthClientSecret, grantedScopes, dcrUsed, resource,
        }) => {
          const result = await this.persistConnection(actor, OFFICIAL_MCP_PROFILES[connectorId], mode, {
            endpointUrl, authHeaderMode, token, resourceId, resourceName: this.validateOptionalLabel(input?.resourceName) ?? resource?.displayName, loginCustomerId,
            refreshToken, tokenExpiresAt, tokenEndpoint, oauthClientId, oauthClientSecret, grantedScopes, dcrUsed,
            currency: typeof resource?.metadata?.currency === 'string' ? resource.metadata.currency : null,
            timezoneName: typeof resource?.metadata?.timezoneName === 'string' ? resource.metadata.timezoneName : null,
          });
          return {
            result,
            rollback: async () => {
              await this.broker.revoke(actor, result.connectionId).catch(() => undefined);
              await this.opts.source.revokeConnection(actor, result.connectionId).catch(() => undefined);
            },
          };
        },
        recoverPersisted: async ({ connectorId, mode, connectionId, credentialVersion, resourceId, endpointUrl }) => {
          const profile = OFFICIAL_MCP_PROFILES[connectorId];
          const meta = await this.broker.inspect(actor, connectionId);
          return Object.freeze({
            connectionId, provider: profile.sourceProvider, connectorId, authStrategy: 'mcp-token' as const,
            resourceId, [profile.resourceFieldKey]: resourceId,
            endpointUrl, credentialVersion: meta?.credentialVersion ?? credentialVersion,
            status: 'active' as const, executionMode: mode,
            validatedAt: meta?.rotatedAt ?? new Date(this.now()).toISOString(),
          });
        },
      });
    }
    const lookup = this.pendingGrants.lookup(grantId, actor);
    if (!lookup.ok) throw this.mapGrantError(lookup.reason);
    const { grant } = lookup;
    const profile = OFFICIAL_MCP_PROFILES[grant.connectorId];
    const mode = this.requireExecutionMode(actor, profile.connectorId, ['validate', 'read']);
    const resourceId = this.validateResourceId(profile, input?.resourceId);
    if (!grant.resources.some((resource) => profile.connectorId === 'meta-ads-mcp'
      ? isEligibleMetaAccount(resource, resourceId) : resource.resourceId === resourceId)) {
      throw new UniversalMcpError('OAUTH_RESOURCE_NOT_AUTHORIZED', 403, 'Selected resourceId is not in the provider-authorized resource list for this grant');
    }
    const secret = this.pendingGrants.open(grant);
    const result = await this.persistConnection(actor, profile, mode, {
      endpointUrl: secret.endpointUrl, authHeaderMode: secret.authHeaderMode, token: secret.accessToken,
      resourceId, resourceName: this.validateOptionalLabel(input?.resourceName), loginCustomerId,
    });
    this.pendingGrants.consume(grant.grantId);
    return result;
  }
  async cancelPendingGrant(ctx: AuthContext | null, grantId: string) {
    const actor = this.requireAdmin(ctx);
    if (this.durableGrants) {
      const cancelled = await this.durableGrants.cancel(actor, grantId).catch((e) => { throw mapDurableGrantErrorToMcp(e); });
      return Object.freeze({ cancelled: true as const, grantId: cancelled.grantId, connectorId: cancelled.connectorId as OfficialMcpConnectorId });
    }
    const lookup = this.pendingGrants.lookup(grantId, actor);
    if (!lookup.ok) throw this.mapGrantError(lookup.reason);
    this.pendingGrants.consume(grantId);
    return Object.freeze({ cancelled: true as const, grantId, connectorId: lookup.grant.connectorId });
  }
  createOAuthGrantBridge(): McpPendingGrantBridge {
    return buildMcpOAuthGrantBridge({
      hasGrant: async (actor, grantId) => {
        if (this.durableGrants) {
          const rec = await this.durableGrants.lookup(actor, grantId);
          return Boolean(rec && rec.grantKind === 'mcp-oauth');
        }
        return this.pendingGrants.has(grantId);
      },
      getPendingGrant: (actor, grantId) => this.getPendingGrant(actor, grantId),
      activatePendingGrant: (actor, grantId, input) => this.activatePendingGrant(actor, grantId, input),
      cancelPendingGrant: (actor, grantId) => this.cancelPendingGrant(actor, grantId),
    });
  }
  async syncConnection(
    ctx: AuthContext | null, connectorId: OfficialMcpConnectorId, connectionId: string,
  ): Promise<{ readonly recordsAcquired: number; readonly toolName: string; readonly report?: MetaMcpReportSyncResult }> {
    const actor = this.requireAdmin(ctx);
    const profile = this.requireProfile(connectorId);
    const mode = this.requireExecutionMode(actor, connectorId, ['sync']);
    const conn = await this.callSource(() => this.opts.source.connection(actor, connectionId));
    if (conn.workspaceId !== actor.workspaceId || conn.provider !== profile.sourceProvider) throw new UniversalMcpError('CONNECTION_NOT_FOUND', 404);
    if (conn.status !== 'active') throw new UniversalMcpError('CONNECTION_REVOKED', 409);
    const lease = await this.broker.resolve<McpTokenBundle & { readonly authHeaderMode?: McpAuthHeaderMode }>({
      workspaceId: actor.workspaceId, connectionId: conn.id, connectorId: profile.connectorId,
      resourceId: conn.pageId, capability: 'sync', executionMode: mode, connectionStatus: conn.status,
    }).catch((err) => { throw this.mapBrokerError(err); });
    const endpoint = this.resolveEndpoint(profile, mode, lease.bundle.mcpServerUrl);
    const headerMode = this.resolveHeaderMode(profile, lease.bundle.authHeaderMode);
    if (connectorId === 'tiktok-ads-mcp') {
      const { adsDestination, adsBindingRecorder } = this.opts;
      if (!adsDestination || !adsBindingRecorder) throw new UniversalMcpError('REPORTING_NOT_SUPPORTED', 501);
      return syncTikTokMcpCampaignReport({
        actor, connectionId, advertiserId: conn.pageId, mode, destination: adsDestination, binding: adsBindingRecorder,
        credentialVersion: lease.metadata.credentialVersion, now: () => new Date(this.now()),
        // §13 Worker Authority Parity: sync uses already-authorized connection binding under 'sync' grant
        // without requiring a separate 'discover' permission grant on recurring workers.
        discover: () => {
          this.requireExecutionMode(actor, connectorId, ['sync']);
          return this.executeDiscovery(profile, mode, endpoint, headerMode, lease.bundle.mcpToken);
        },
        requireSyncGrant: () => { this.requireExecutionMode(actor, connectorId, ['sync']); },
        call: (name, args) => this.invokeMcp(profile, mode, endpoint, headerMode, lease.bundle.mcpToken, 'tools/call', { name, arguments: args }),
      });
    }
    if (connectorId === 'meta-ads-mcp') {
      const { adsDestination, adsBindingRecorder } = this.opts;
      if (!adsDestination || !adsBindingRecorder) throw new UniversalMcpError('REPORTING_NOT_SUPPORTED', 501);
      return syncMetaMcpCampaignReport({
        actor, connectionId, accountId: conn.pageId, mode, destination: adsDestination, binding: adsBindingRecorder,
        credentialVersion: lease.metadata.credentialVersion, now: () => new Date(this.now()),
        discover: () => {
          this.requireExecutionMode(actor, connectorId, ['sync']);
          return this.executeDiscovery(profile, mode, endpoint, headerMode, lease.bundle.mcpToken);
        },
        requireSyncGrant: () => { this.requireExecutionMode(actor, connectorId, ['sync']); },
        call: (name, args) => this.invokeMcp(profile, mode, endpoint, headerMode, lease.bundle.mcpToken, 'tools/call', { name, arguments: args }),
      });
    }
    const discovered = await this.executeDiscovery(profile, mode, endpoint, headerMode, lease.bundle.mcpToken);
    return { recordsAcquired: discovered.resources.length, toolName: discovered.allowedReadOnlyTools[0]?.name ?? profile.discoveryTools[0] };
  }
  private async executeDiscovery(
    profile: OfficialMcpProfile, mode: Exclude<ProviderExecutionMode, 'disabled'>,
    endpointUrl: string, authHeaderMode: McpAuthHeaderMode, token: string,
  ): Promise<UniversalMcpDiscoverResult> {
    const listRes = await this.invokeMcp(profile, mode, endpointUrl, authHeaderMode, token, 'tools/list', {});
    const rawTools = Array.isArray(listRes.tools) ? listRes.tools : null;
    if (!rawTools) throw new UniversalMcpError('PROVIDER_RESPONSE_INVALID', 502, 'MCP tools/list missing tools array');
    const filtered = filterAllowedReadOnlyMcpTools(profile, rawTools);
    const allowedSet = new Set(filtered.allowedTools.map((t) => t.name));
    const rawToolNames = new Set(
      rawTools
        .filter((t): t is Record<string, unknown> => Boolean(t && typeof t === 'object'))
        .map((t) => (typeof t.name === 'string' ? t.name.trim() : ''))
        .filter(Boolean),
    );
    const discoveryTool = profile.discoveryTools.find((name) => allowedSet.has(name));
    const layeredDispatchTool = !discoveryTool && profile.supportsLayeredMetaTools
      ? (['call_tool', 'execute_tool'].find((n) => rawToolNames.has(n)) ?? null)
      : null;

    const mergedResources = new Map<string, DiscoveredMcpResource>();
    if (discoveryTool === 'ads_get_ad_accounts' && profile.connectorId === 'meta-ads-mcp') {
      // §18/§24 Paginated Meta discovery (>12 accounts) with explicit limit=50 per MarCom-OS live runner
      let cursor: string | undefined;
      const seenCursors = new Set<string>();
      for (let page = 0; page < 8; page += 1) {
        const args = buildMetaAdsMcpToolArgs(discoveryTool, { limit: 50, ...(cursor ? { cursor } : {}) });
        const callRes = await this.invokeMcp(profile, mode, endpointUrl, authHeaderMode, token, 'tools/call', { name: discoveryTool, arguments: args });
        if (callRes.isError === true) throw new UniversalMcpError('PROVIDER_UNAVAILABLE', 502, 'MCP discovery tool returned error');
        for (const r of normalizeDiscoveredMcpResources(profile.connectorId, callRes)) {
          mergedResources.set(r.resourceId, r);
        }
        const rawPayload = callRes.structuredContent && typeof callRes.structuredContent === 'object'
          ? (callRes.structuredContent as Record<string, unknown>) : callRes;
        const pag = rawPayload.pagination && typeof rawPayload.pagination === 'object'
          ? (rawPayload.pagination as Record<string, unknown>) : null;
        const nextCursor = typeof rawPayload.next_cursor === 'string'
          ? rawPayload.next_cursor : (typeof pag?.next_cursor === 'string' ? pag.next_cursor : undefined);
        if (!nextCursor || seenCursors.has(nextCursor)) break;
        seenCursors.add(nextCursor);
        cursor = nextCursor;
      }
    } else if (discoveryTool) {
      const args: Record<string, unknown> = profile.requiresConversationContext
        ? buildMetaAdsMcpToolArgs(discoveryTool) : {};
      const callRes = await this.invokeMcp(profile, mode, endpointUrl, authHeaderMode, token, 'tools/call', { name: discoveryTool, arguments: args });
      if (callRes.isError === true) throw new UniversalMcpError('PROVIDER_UNAVAILABLE', 502, 'MCP discovery tool returned error');
      for (const r of normalizeDiscoveredMcpResources(profile.connectorId, callRes)) {
        mergedResources.set(r.resourceId, r);
      }
    } else if (layeredDispatchTool && profile.discoveryTools[0]) {
      // §6 TikTok Layered MCP governed read-only meta-tool dispatch
      const targetTool = profile.discoveryTools[0];
      const callRes = await this.invokeMcp(profile, mode, endpointUrl, authHeaderMode, token, 'tools/call', {
        name: layeredDispatchTool,
        arguments: { tool_name: targetTool, arguments: {} },
      });
      if (callRes.isError === true) throw new UniversalMcpError('PROVIDER_UNAVAILABLE', 502, 'Layered MCP discovery tool returned error');
      for (const r of normalizeDiscoveredMcpResources(profile.connectorId, callRes)) {
        mergedResources.set(r.resourceId, r);
      }
    }
    return Object.freeze({
      connectorId: profile.connectorId, endpointUrl, authHeaderMode,
      allowedReadOnlyTools: filtered.allowedTools, blockedToolNames: filtered.blockedToolNames,
      resources: Object.freeze([...mergedResources.values()]),
    });
  }
  private async probeReadOnlyContract(
    profile: OfficialMcpProfile, mode: Exclude<ProviderExecutionMode, 'disabled'>,
    endpointUrl: string, authHeaderMode: McpAuthHeaderMode, token: string,
  ): Promise<void> {
    const listRes = await this.invokeMcp(profile, mode, endpointUrl, authHeaderMode, token, 'tools/list', {});
    const { allowedTools } = filterAllowedReadOnlyMcpTools(profile, Array.isArray(listRes.tools) ? listRes.tools : []);
    if (!allowedTools.length) throw new UniversalMcpError('TOOL_NOT_ALLOWED', 403, 'MCP server exposes zero approved read-only tools');
  }
  private async invokeMcp(
    profile: OfficialMcpProfile, mode: Exclude<ProviderExecutionMode, 'disabled'>,
    url: string, authHeaderMode: McpAuthHeaderMode, token: string,
    method: 'initialize' | 'tools/list' | 'tools/call', params: Readonly<Record<string, unknown>>,
  ): Promise<Record<string, unknown>> {
    try {
      const operatorSidecar = profile.connectorId === 'google-ads-mcp'
        ? resolveOperatorGoogleAdsMcpSidecarUrl(this.env, this.safeRuntime()) : null;
      const allowLoopbackHttp = mode === 'synthetic' || Boolean(operatorSidecar && url === operatorSidecar && url.startsWith('http://'));
      const result = await this.mcpCaller({
        url, token, authHeaderMode, method, params, allowedOrigins: profile.allowedOrigins,
        ...(profile.connectorId === 'pancake-remote-mcp' ? { fixedHeaders: PANCAKE_CHAT_MCP_HEADERS } : {}),
        allowSelfHostedHttps: profile.allowSelfHostedHttps, allowLoopbackHttp,
        allowLayeredMetaTools: profile.supportsLayeredMetaTools === true,
        allowedTools: profile.allowedReadOnlyTools, timeoutMs: this.timeoutMs,
      });
      if (JSON.stringify(result).includes(token)) throw new UniversalMcpError('PROVIDER_RESPONSE_INVALID', 502, 'MCP response failed secret-echo check');
      return result;
    } catch (error) {
      if (error instanceof UniversalMcpError) throw error;
      const code = error && typeof error === 'object' && 'code' in error ? String((error as { code: unknown }).code) : '';
      // §12 Provider Error Isolation: upstream provider token rejection MUST return 422, NEVER 401
      // (HTTP 401 is reserved strictly for North Start application session expiration).
      if (code === 'MCP_BINDING_REVOKED') throw new UniversalMcpError('TOKEN_VALIDATION_FAILED', 422, 'MCP server rejected provider token');
      if (code === 'MCP_LIVE_TRANSPORT_FORBIDDEN') throw new UniversalMcpError('BASE_URL_NOT_ALLOWED', 400, 'MCP endpoint is forbidden');
      const errStatus = error && typeof error === 'object' && 'status' in error ? (error as { status?: unknown }).status : undefined;
      if (
        code === 'MCP_TOOL_NOT_ALLOWED'
        || code === 'MCP_TOOL_NOT_READ_ONLY'
        || code === 'TOOL_NOT_ALLOWED'
        || (code === 'MCP_TRANSPORT_ERROR' && errStatus === 403)
      ) {
        throw new UniversalMcpError('TOOL_NOT_ALLOWED', 403, 'MCP tool is outside the read-only allowlist');
      }
      throw new UniversalMcpError('PROVIDER_UNAVAILABLE', 502, 'MCP endpoint call failed');
    }
  }
  /**
   * §15 Multi-Resource Bulk Activation helper: persists one authorized child resource binding
   * from a verified parent OAuth/MCP grant without consuming the grant after the first resource.
   */
  async connectFromGrantPayload(
    actor: AuthContext,
    profile: OfficialMcpProfile,
    mode: Exclude<ProviderExecutionMode, 'disabled'>,
    data: Parameters<typeof persistUniversalMcpConnection>[0]['data'],
  ): Promise<UniversalMcpConnectResult> {
    this.requireExecutionMode(actor, profile.connectorId, ['validate', 'read']);
    return this.persistConnection(actor, profile, mode, data);
  }

  private persistConnection(
    actor: AuthContext, profile: OfficialMcpProfile, mode: Exclude<ProviderExecutionMode, 'disabled'>,
    data: Parameters<typeof persistUniversalMcpConnection>[0]['data'],
  ): Promise<UniversalMcpConnectResult> {
    return persistUniversalMcpConnection({ source: this.opts.source, broker: this.broker, actor, profile, mode, data });
  }
  private readDeploymentOAuth(profile: OfficialMcpProfile, redirectUri: string | null): DeploymentOAuthClientConfig | null {
    if (!redirectUri) return null;
    // §7 Separate MCP OAuth deployment env vars from Marketing API OAuth App env vars.
    const prefix = profile.connectorId === 'meta-ads-mcp'
      ? 'OAUTH_META_MCP'
      : profile.connectorId === 'tiktok-ads-mcp'
        ? 'OAUTH_TIKTOK_MCP'
        : 'OAUTH_PANCAKE_MCP';
    const clientId = (this.env[`${prefix}_CLIENT_ID`] ?? (!profile.supportsDcr && profile.connectorId === 'meta-ads-mcp' ? (this.env.OAUTH_META_CLIENT_ID ?? '') : '')).trim();
    const clientSecret = (this.env[`${prefix}_CLIENT_SECRET`] ?? (!profile.supportsDcr && profile.connectorId === 'meta-ads-mcp' ? (this.env.OAUTH_META_CLIENT_SECRET ?? '') : '')).trim();
    return clientId && clientSecret ? { clientId, clientSecret, redirectUri, source: 'deployment' } : null;
  }
  private requireAdmin(ctx: AuthContext | null): AuthContext {
    if (!ctx?.workspaceId || !ctx.userId) throw new UniversalMcpError('UNAUTHORIZED', 401);
    if (ctx.isDemo || ctx.role !== 'admin') throw new UniversalMcpError('FORBIDDEN', 403);
    return ctx;
  }
  private requireExecutionMode(
    actor: AuthContext, connectorId: string, operations: readonly ScopedPilotReadOperation[],
  ): Exclude<ProviderExecutionMode, 'disabled'> {
    try {
      const resolved = resolveScopedConnectorExecutionMode(this.resolveRuntime(), {
        workspaceId: actor.workspaceId, connectorId, operations, env: this.env, now: new Date(this.now()),
      });
      if (!resolved) throw new UniversalMcpError('PROVIDER_EXECUTION_DISABLED', 403);
      return resolved;
    } catch (error) {
      if (error instanceof UniversalMcpError) throw error;
      throw new UniversalMcpError('PROVIDER_EXECUTION_DISABLED', 403);
    }
  }
  private requireProfile(connectorId: string): OfficialMcpProfile {
    const p = getOfficialMcpProfile(connectorId);
    if (!p) throw new UniversalMcpError('UNKNOWN_MCP_CONNECTOR', 404, `Unknown MCP connector: ${connectorId}`);
    return p;
  }
  private safeRuntime(): Pick<RuntimeClassification, 'deploymentMode' | 'providerExecutionMode'> | undefined {
    try { return this.resolveRuntime(); } catch { return undefined; }
  }
  private resolveEndpoint(profile: OfficialMcpProfile, mode: Exclude<ProviderExecutionMode, 'disabled'>, raw?: string): string {
    const runtime = this.safeRuntime();
    const operatorSidecar = profile.connectorId === 'google-ads-mcp'
      ? resolveOperatorGoogleAdsMcpSidecarUrl(this.env, runtime) : null;
    const candidate = raw?.trim() || operatorSidecar || (mode === 'live' ? profile.canonicalEndpoints[0] : '');
    const valid = validateOfficialMcpEndpointUrl(profile, mode, candidate, this.env, runtime);
    if (!valid) throw new UniversalMcpError('BASE_URL_NOT_ALLOWED', 400, 'MCP endpointUrl is not allowed for active execution mode');
    return valid;
  }
  private resolveHeaderMode(profile: OfficialMcpProfile, mode?: McpAuthHeaderMode): McpAuthHeaderMode {
    const resolved = mode ?? profile.defaultAuthHeaderMode;
    if (!profile.authHeaderModes.includes(resolved)) throw new UniversalMcpError('INPUT_INVALID', 400, 'Unsupported authHeaderMode for connector');
    return resolved;
  }
  private validateToken = validateMcpToken;
  private validateResourceId = validateMcpResourceId;
  private validateGoogleCustomerId = validateMcpGoogleCustomerId;
  private validateOptionalLabel = validateMcpOptionalLabel;
  private callSource = callMcpSource;
  private mapBrokerError = mapMcpBrokerError;
  private mapGrantError(reason: 'not_found' | 'expired' | 'mismatch'): UniversalMcpError {
    return reason === 'expired' ? new UniversalMcpError('OAUTH_GRANT_EXPIRED', 410) : reason === 'mismatch' ? new UniversalMcpError('OAUTH_GRANT_MISMATCH', 403) : new UniversalMcpError('OAUTH_GRANT_NOT_FOUND', 404);
  }
}
