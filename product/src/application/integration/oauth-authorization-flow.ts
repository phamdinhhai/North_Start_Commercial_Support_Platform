import { createHash, randomBytes } from 'node:crypto';
import type { AuthContext } from '../../ports/auth';
import {
  buildProviderAuthorizeUrl,
  buildProviderTokenExchangeRequest,
  buildProviderTokenRefreshRequest,
  parseProviderTokenPayload,
  parsePublicBaseUrl,
  STRATEGIC_OAUTH_CONNECTOR_IDS,
  STRATEGIC_OAUTH_PROVIDERS,
  type DeploymentOAuthClientConfig,
  type StrategicOAuthConnectorId,
  type StrategicOAuthProviderDefinition,
} from './oauth-provider-descriptors';

export {
  STRATEGIC_OAUTH_CONNECTOR_IDS,
  STRATEGIC_OAUTH_PROVIDERS,
  type StrategicOAuthConnectorId,
  type StrategicOAuthProviderDefinition,
};

export const OAUTH_AUTHORIZATION_FLOW_SERVICE = Symbol('OAUTH_AUTHORIZATION_FLOW_SERVICE');

export type OAuthFlowErrorCode =
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'INPUT_INVALID'
  | 'UNSUPPORTED_OAUTH_CONNECTOR'
  | 'OAUTH_APP_NOT_CONFIGURED'
  | 'OAUTH_STATE_INVALID'
  | 'OAUTH_STATE_REPLAYED'
  | 'OAUTH_STATE_EXPIRED'
  | 'OAUTH_STATE_MISMATCH'
  | 'OAUTH_TOKEN_EXCHANGE_FAILED'
  | 'OAUTH_TOKEN_REFRESH_FAILED';

export class OAuthFlowError extends Error {
  constructor(
    readonly code: OAuthFlowErrorCode,
    readonly status: number,
    message: string,
    readonly details?: Readonly<Record<string, unknown>>,
  ) {
    super(message);
    this.name = 'OAuthFlowError';
  }
}

export interface OAuthConnectorStatus {
  readonly connectorId: StrategicOAuthConnectorId;
  readonly providerFamily: StrategicOAuthProviderDefinition['providerFamily'];
  readonly displayName: string;
  readonly configured: boolean;
  readonly mode: 'interactive_oauth' | 'token_paste_only';
  readonly fallbackConnectEndpoint: string;
  readonly redirectUri: string | null;
  readonly pkceMethod: 'S256';
  readonly scopes: readonly string[];
  readonly missingEnvVars: readonly string[];
  readonly disclosure: string;
}

export interface StartOAuthResult {
  readonly connectorId: StrategicOAuthConnectorId;
  readonly providerFamily: StrategicOAuthProviderDefinition['providerFamily'];
  readonly authorizeUrl: string;
  readonly stateExpiresAt: string;
  readonly pkceMethod: 'S256';
  readonly scopes: readonly string[];
}

export interface OAuthTokenExchangeResult {
  readonly connectorId: StrategicOAuthConnectorId;
  readonly providerFamily: StrategicOAuthProviderDefinition['providerFamily'];
  readonly workspaceId: string;
  readonly actorUserId: string;
  readonly accessToken: string;
  readonly refreshToken: string | null;
  readonly tokenType: string;
  readonly expiresAt: string | null;
  readonly scopes: readonly string[];
}

export interface OAuthHttpResponse {
  readonly ok: boolean;
  readonly status: number;
  json(): Promise<unknown>;
}

export type OAuthFetcher = (url: string, init?: RequestInit) => Promise<OAuthHttpResponse>;

export interface OAuthAuthorizationFlowOptions {
  readonly env?: NodeJS.ProcessEnv;
  readonly fetcher?: OAuthFetcher;
  readonly now?: () => number;
  readonly stateTtlMs?: number;
  readonly maxPendingStates?: number;
  readonly requestTimeoutMs?: number;
}

interface PendingOAuthState {
  readonly state: string;
  readonly codeVerifier: string;
  readonly workspaceId: string;
  readonly userId: string;
  readonly connectorId: StrategicOAuthConnectorId;
  readonly redirectUri: string;
  readonly scopes: readonly string[];
  readonly expiresAtMs: number;
}

const DEFAULT_STATE_TTL_MS = 10 * 60 * 1000;
const DEFAULT_MAX_PENDING_STATES = 500;
const DEFAULT_REQUEST_TIMEOUT_MS = 10_000;
const MAX_CONSUMED_STATE_DIGESTS = 2000;

function sha256Base64Url(input: string): string {
  return createHash('sha256').update(input, 'utf8').digest('base64url');
}

/**
 * Framework-independent Strategic OAuth2 Authorization-Code (+ PKCE S256) flow service.
 *
 * Security & Governance Boundaries:
 * - Supports only the 5 strategic Native-CRM-supporting OAuth connectors (HubSpot deferred per ADR-013).
 * - Strictly separates deployment-level OAuth client credentials (`OAUTH_<PROVIDER>_CLIENT_ID`,
 *   `OAUTH_<PROVIDER>_CLIENT_SECRET`, `PUBLIC_BASE_URL`) from workspace-level authorization state.
 * - Fails closed (`OAUTH_APP_NOT_CONFIGURED`, 503) when deployment client config is absent while
 *   honestly disclosing `token_paste_only` fallback availability and never exposing client secrets.
 * - Single-use cryptographic `state` bound to `(workspaceId, userId, connectorId, expiresAt)` with replay
 *   protection and PKCE `S256` verification.
 */
export class OAuthAuthorizationFlowService {
  private readonly env: NodeJS.ProcessEnv;
  private readonly fetcher: OAuthFetcher;
  private readonly now: () => number;
  private readonly stateTtlMs: number;
  private readonly maxPendingStates: number;
  private readonly requestTimeoutMs: number;
  private readonly pendingStates = new Map<string, PendingOAuthState>();
  private readonly consumedStateDigests = new Set<string>();

  constructor(options: OAuthAuthorizationFlowOptions = {}) {
    this.env = options.env ?? process.env;
    this.fetcher = options.fetcher ?? ((url, init) => fetch(url, init));
    this.now = options.now ?? (() => Date.now());
    this.stateTtlMs = options.stateTtlMs ?? DEFAULT_STATE_TTL_MS;
    this.maxPendingStates = options.maxPendingStates ?? DEFAULT_MAX_PENDING_STATES;
    this.requestTimeoutMs = options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
  }

  getStatus(connectorId: string): OAuthConnectorStatus {
    const provider = this.resolveProvider(connectorId);
    const inspection = this.inspectDeploymentConfig(provider);
    const configured = inspection.config !== null;
    return Object.freeze({
      connectorId: provider.connectorId,
      providerFamily: provider.providerFamily,
      displayName: provider.displayName,
      configured,
      mode: configured ? 'interactive_oauth' : 'token_paste_only',
      fallbackConnectEndpoint: provider.fallbackConnectEndpoint,
      redirectUri: inspection.config?.redirectUri ?? null,
      pkceMethod: 'S256',
      scopes: provider.scopes,
      missingEnvVars: Object.freeze(inspection.missingEnvVars),
      disclosure: configured
        ? `Deployment OAuth app is configured for ${provider.displayName}. Interactive PKCE (S256) authorization is available.`
        : `Interactive OAuth for ${provider.displayName} requires deployment-level app registration (${inspection.missingEnvVars.join(', ')}). Direct token-paste setup remains available at ${provider.fallbackConnectEndpoint}.`,
    });
  }

  startAuthorization(connectorId: string, actor: AuthContext | null): StartOAuthResult {
    const admin = this.requireAdmin(actor);
    const provider = this.resolveProvider(connectorId);
    const config = this.requireDeploymentConfig(provider);

    this.pruneExpiredStates();
    if (this.pendingStates.size >= this.maxPendingStates) {
      const oldestKey = this.pendingStates.keys().next().value;
      if (oldestKey !== undefined) this.pendingStates.delete(oldestKey);
    }

    const state = randomBytes(32).toString('base64url');
    const codeVerifier = randomBytes(32).toString('base64url');
    const codeChallenge = sha256Base64Url(codeVerifier);
    const expiresAtMs = this.now() + this.stateTtlMs;

    this.pendingStates.set(state, {
      state,
      codeVerifier,
      workspaceId: admin.workspaceId,
      userId: admin.userId,
      connectorId: provider.connectorId,
      redirectUri: config.redirectUri,
      scopes: provider.scopes,
      expiresAtMs,
    });

    const authorizeUrl = buildProviderAuthorizeUrl(provider, config, state, codeChallenge);
    return Object.freeze({
      connectorId: provider.connectorId,
      providerFamily: provider.providerFamily,
      authorizeUrl,
      stateExpiresAt: new Date(expiresAtMs).toISOString(),
      pkceMethod: 'S256',
      scopes: provider.scopes,
    });
  }

  async handleCallback(input: {
    readonly connectorId: string;
    readonly code: string;
    readonly state: string;
    readonly actor: AuthContext | null;
  }): Promise<OAuthTokenExchangeResult> {
    const admin = this.requireAdmin(input.actor);
    const provider = this.resolveProvider(input.connectorId);
    const config = this.requireDeploymentConfig(provider);

    const code = typeof input.code === 'string' ? input.code.trim() : '';
    const state = typeof input.state === 'string' ? input.state.trim() : '';
    if (!code || code.length > 2048 || !state || state.length > 512) {
      throw new OAuthFlowError('INPUT_INVALID', 400, 'Authorization code and state are required');
    }

    const stateDigest = sha256Base64Url(state);
    const pending = this.pendingStates.get(state);
    if (!pending) {
      if (this.consumedStateDigests.has(stateDigest)) {
        throw new OAuthFlowError('OAUTH_STATE_REPLAYED', 400, 'OAuth authorization state has already been consumed');
      }
      throw new OAuthFlowError('OAUTH_STATE_INVALID', 400, 'OAuth authorization state is unknown or invalid');
    }

    // Consume immediately (single-use) before any further checks or network I/O.
    this.pendingStates.delete(state);
    this.recordConsumedState(stateDigest);

    if (this.now() >= pending.expiresAtMs) {
      throw new OAuthFlowError('OAUTH_STATE_EXPIRED', 400, 'OAuth authorization state has expired');
    }
    if (
      pending.workspaceId !== admin.workspaceId ||
      pending.userId !== admin.userId ||
      pending.connectorId !== provider.connectorId
    ) {
      throw new OAuthFlowError(
        'OAUTH_STATE_MISMATCH',
        403,
        'OAuth state does not match authenticated workspace, actor, or connector',
      );
    }

    const init = buildProviderTokenExchangeRequest(provider, config, code, pending.codeVerifier);
    const raw = await this.performTokenHttpCall(provider.tokenUrl, init, 'OAUTH_TOKEN_EXCHANGE_FAILED');
    const parsed = parseProviderTokenPayload(provider, raw, this.now());
    if (!parsed.ok) throw new OAuthFlowError('OAUTH_TOKEN_EXCHANGE_FAILED', 502, parsed.reason);

    return Object.freeze({
      connectorId: provider.connectorId,
      providerFamily: provider.providerFamily,
      workspaceId: admin.workspaceId,
      actorUserId: admin.userId,
      accessToken: parsed.data.accessToken,
      refreshToken: parsed.data.refreshToken,
      tokenType: parsed.data.tokenType,
      expiresAt: parsed.data.expiresAt,
      scopes: parsed.data.scopes.length > 0 ? Object.freeze(parsed.data.scopes) : provider.scopes,
    });
  }

  async refreshAccessToken(input: {
    readonly connectorId: string;
    readonly refreshToken: string;
    readonly actor: AuthContext | null;
  }): Promise<OAuthTokenExchangeResult> {
    const admin = this.requireAdmin(input.actor);
    const provider = this.resolveProvider(input.connectorId);
    const config = this.requireDeploymentConfig(provider);

    const refreshToken = typeof input.refreshToken === 'string' ? input.refreshToken.trim() : '';
    if (!refreshToken || refreshToken.length > 4096) {
      throw new OAuthFlowError('INPUT_INVALID', 400, 'refreshToken must be a non-empty string');
    }

    const init = buildProviderTokenRefreshRequest(provider, config, refreshToken);
    const raw = await this.performTokenHttpCall(provider.tokenUrl, init, 'OAUTH_TOKEN_REFRESH_FAILED');
    const parsed = parseProviderTokenPayload(provider, raw, this.now());
    if (!parsed.ok) throw new OAuthFlowError('OAUTH_TOKEN_REFRESH_FAILED', 502, parsed.reason);

    return Object.freeze({
      connectorId: provider.connectorId,
      providerFamily: provider.providerFamily,
      workspaceId: admin.workspaceId,
      actorUserId: admin.userId,
      accessToken: parsed.data.accessToken,
      refreshToken: parsed.data.refreshToken ?? refreshToken,
      tokenType: parsed.data.tokenType,
      expiresAt: parsed.data.expiresAt,
      scopes: parsed.data.scopes.length > 0 ? Object.freeze(parsed.data.scopes) : provider.scopes,
    });
  }

  private requireAdmin(actor: AuthContext | null): AuthContext {
    if (!actor) throw new OAuthFlowError('UNAUTHORIZED', 401, 'Authentication required');
    if (actor.isDemo || actor.role !== 'admin') {
      throw new OAuthFlowError('FORBIDDEN', 403, 'Workspace admin role required for OAuth authorization');
    }
    return actor;
  }

  private resolveProvider(connectorId: string): StrategicOAuthProviderDefinition {
    if (!Object.prototype.hasOwnProperty.call(STRATEGIC_OAUTH_PROVIDERS, connectorId)) {
      throw new OAuthFlowError(
        'UNSUPPORTED_OAUTH_CONNECTOR',
        404,
        `Connector "${connectorId}" is not an enabled strategic OAuth connector`,
      );
    }
    return STRATEGIC_OAUTH_PROVIDERS[connectorId as StrategicOAuthConnectorId];
  }

  private inspectDeploymentConfig(provider: StrategicOAuthProviderDefinition): {
    readonly config: DeploymentOAuthClientConfig | null;
    readonly missingEnvVars: string[];
  } {
    const clientIdKey = `OAUTH_${provider.envPrefix}_CLIENT_ID`;
    const clientSecretKey = `OAUTH_${provider.envPrefix}_CLIENT_SECRET`;
    const clientId = (this.env[clientIdKey] ?? '').trim();
    const clientSecret = (this.env[clientSecretKey] ?? '').trim();
    const publicBaseUrl = parsePublicBaseUrl(this.env);

    const missingEnvVars: string[] = [];
    if (!clientId) missingEnvVars.push(clientIdKey);
    if (!clientSecret) missingEnvVars.push(clientSecretKey);
    if (!publicBaseUrl) missingEnvVars.push('PUBLIC_BASE_URL');

    if (missingEnvVars.length > 0) return { config: null, missingEnvVars };
    return {
      config: {
        clientId,
        clientSecret,
        redirectUri: `${publicBaseUrl}/v1/integrations/oauth/${provider.connectorId}/callback`,
      },
      missingEnvVars: [],
    };
  }

  private requireDeploymentConfig(provider: StrategicOAuthProviderDefinition): DeploymentOAuthClientConfig {
    const inspection = this.inspectDeploymentConfig(provider);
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

  private async performTokenHttpCall(
    url: string,
    init: RequestInit,
    errorCode: 'OAUTH_TOKEN_EXCHANGE_FAILED' | 'OAUTH_TOKEN_REFRESH_FAILED',
  ): Promise<unknown> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.requestTimeoutMs);
    try {
      const response = await this.fetcher(url, { ...init, signal: controller.signal });
      if (!response.ok) {
        throw new OAuthFlowError(errorCode, 502, `Provider OAuth token endpoint returned HTTP ${response.status}`);
      }
      return await response.json();
    } catch (error) {
      if (error instanceof OAuthFlowError) throw error;
      throw new OAuthFlowError(errorCode, 502, 'Provider OAuth token request failed');
    } finally {
      clearTimeout(timer);
    }
  }

  private pruneExpiredStates(): void {
    const current = this.now();
    for (const [key, item] of this.pendingStates.entries()) {
      if (current >= item.expiresAtMs) this.pendingStates.delete(key);
    }
  }

  private recordConsumedState(digest: string): void {
    if (this.consumedStateDigests.size >= MAX_CONSUMED_STATE_DIGESTS) {
      const oldest = this.consumedStateDigests.values().next().value;
      if (oldest !== undefined) this.consumedStateDigests.delete(oldest);
    }
    this.consumedStateDigests.add(digest);
  }
}
