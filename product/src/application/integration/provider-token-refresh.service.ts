import type { AuthContext } from '../../ports/auth';
import type { CredentialBrokerPort, ConnectorCredentialBundle } from '../../ports/connector-credential-bundle';

export const PROVIDER_TOKEN_REFRESH_SERVICE = Symbol('PROVIDER_TOKEN_REFRESH_SERVICE');

export type TokenRefreshOutcomeStatus =
  | 'VALID_NO_REFRESH_NEEDED'
  | 'REFRESHED'
  | 'REAUTHORIZATION_REQUIRED'
  | 'TEMPORARY_FAILURE'
  | 'REFRESH_NOT_SUPPORTED';

export interface TokenRefreshResult {
  readonly status: TokenRefreshOutcomeStatus;
  readonly connectionId: string;
  readonly credentialVersion: number;
  readonly expiresAt: string | null;
  readonly errorCode?: string;
}

export interface RefreshableBundleShape {
  readonly strategy: string;
  readonly refreshToken?: string | null;
  readonly tokenExpiresAt?: string | null;
  readonly expiresAt?: string | null;
  readonly tokenEndpoint?: string | null;
  readonly oauthClientId?: string | null;
  readonly oauthClientSecret?: string | null;
  readonly mcpServerUrl?: string;
}

const DEFAULT_EXPIRY_BUFFER_MS = 5 * 60_000;
const DEFAULT_TIMEOUT_MS = 10_000;
const PERMANENT_INVALID_GRANT_ERRORS = new Set([
  'invalid_grant',
  'invalid_client',
  'unauthorized_client',
  'access_denied',
]);

async function fetchSameOriginPost(
  fetcher: (url: string, init: RequestInit) => Promise<Response>,
  url: string,
  body: string,
  timeoutMs: number,
): Promise<Response> {
  let current = url;
  const origin = new URL(url).origin;
  for (let hop = 0; hop <= 2; hop += 1) {
    const res = await fetcher(current, {
      method: 'POST',
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs),
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body,
    });
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location');
      if (!loc || hop === 2) return res;
      const next = new URL(loc, current);
      if (next.origin !== origin || next.username || next.password || next.hash) return res;
      current = next.toString();
      continue;
    }
    return res;
  }
  throw new Error('REFRESH_REDIRECT_LIMIT');
}

/**
 * §9–§10 Unified Provider-Aware Credential Refresh Coordinator.
 *
 * Guardrails:
 * - Deduplicates concurrent refresh attempts per `(workspaceId, connectionId)` via in-flight promise map.
 * - Atomically rotates refreshed access + refresh tokens via `CredentialBrokerPort.rotate`.
 * - Classifies `invalid_grant` / permanent revocations cleanly as `REAUTHORIZATION_REQUIRED` (no infinite loops).
 * - Never logs access tokens, refresh tokens, or client secrets.
 */
export class ProviderTokenRefreshService {
  private readonly inFlight = new Map<string, Promise<TokenRefreshResult>>();

  constructor(
    private readonly broker: CredentialBrokerPort,
    private readonly fetcher: (url: string, init: RequestInit) => Promise<Response> = (u, i) => fetch(u, i),
    private readonly now: () => number = () => Date.now(),
    private readonly timeoutMs: number = DEFAULT_TIMEOUT_MS,
  ) {}

  async ensureFreshCredential(input: {
    readonly actor: AuthContext;
    readonly connectionId: string;
    readonly connectorId: string;
    readonly resourceId: string;
    readonly executionMode: 'synthetic' | 'live';
    readonly bufferMs?: number;
  }): Promise<TokenRefreshResult> {
    const lockKey = `${input.actor.workspaceId}:${input.connectionId}`;
    const existing = this.inFlight.get(lockKey);
    if (existing) return existing;

    const promise = this.executeRefreshCheck(input).finally(() => {
      if (this.inFlight.get(lockKey) === promise) {
        this.inFlight.delete(lockKey);
      }
    });
    this.inFlight.set(lockKey, promise);
    return promise;
  }

  private async executeRefreshCheck(input: {
    readonly actor: AuthContext;
    readonly connectionId: string;
    readonly connectorId: string;
    readonly resourceId: string;
    readonly executionMode: 'synthetic' | 'live';
    readonly bufferMs?: number;
  }): Promise<TokenRefreshResult> {
    const lease = await this.broker.resolve<ConnectorCredentialBundle & RefreshableBundleShape>({
      workspaceId: input.actor.workspaceId,
      connectionId: input.connectionId,
      connectorId: input.connectorId,
      resourceId: input.resourceId,
      capability: 'sync',
      executionMode: input.executionMode,
      connectionStatus: 'active',
    });

    const bundle = lease.bundle;
    const rawExpiry = bundle.tokenExpiresAt ?? bundle.expiresAt ?? lease.metadata.expiresAt ?? null;
    const expiryMs = rawExpiry ? Date.parse(rawExpiry) : NaN;
    const bufferMs = input.bufferMs ?? DEFAULT_EXPIRY_BUFFER_MS;

    if (!Number.isFinite(expiryMs) || expiryMs - this.now() > bufferMs) {
      return Object.freeze({
        status: 'VALID_NO_REFRESH_NEEDED',
        connectionId: input.connectionId,
        credentialVersion: lease.metadata.credentialVersion,
        expiresAt: rawExpiry,
      });
    }

    const refreshToken = typeof bundle.refreshToken === 'string' && bundle.refreshToken.trim() ? bundle.refreshToken.trim() : null;
    const tokenEndpoint = typeof bundle.tokenEndpoint === 'string' && bundle.tokenEndpoint.trim() ? bundle.tokenEndpoint.trim() : null;
    const clientId = typeof bundle.oauthClientId === 'string' && bundle.oauthClientId.trim() ? bundle.oauthClientId.trim() : null;
    const clientSecret = typeof bundle.oauthClientSecret === 'string' && bundle.oauthClientSecret.trim() ? bundle.oauthClientSecret.trim() : null;

    if (!refreshToken || !tokenEndpoint || !clientId) {
      return Object.freeze({
        status: expiryMs <= this.now() ? 'REAUTHORIZATION_REQUIRED' : 'REFRESH_NOT_SUPPORTED',
        connectionId: input.connectionId,
        credentialVersion: lease.metadata.credentialVersion,
        expiresAt: rawExpiry,
        errorCode: !refreshToken ? 'NO_REFRESH_TOKEN' : 'MISSING_REFRESH_ENDPOINT',
      });
    }

    const params = new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
      client_id: clientId,
      ...(clientSecret ? { client_secret: clientSecret } : {}),
      ...(bundle.mcpServerUrl ? { resource: bundle.mcpServerUrl } : {}),
    });

    let res: Response;
    try {
      res = await fetchSameOriginPost(this.fetcher, tokenEndpoint, params.toString(), this.timeoutMs);
    } catch {
      return Object.freeze({
        status: 'TEMPORARY_FAILURE',
        connectionId: input.connectionId,
        credentialVersion: lease.metadata.credentialVersion,
        expiresAt: rawExpiry,
        errorCode: 'REFRESH_NETWORK_ERROR',
      });
    }

    const raw = await res.json().catch(() => null) as Record<string, unknown> | null;
    if (!res.ok) {
      const oauthErr = typeof raw?.error === 'string' ? raw.error.toLowerCase() : '';
      const permanent = res.status === 400 || res.status === 401 || PERMANENT_INVALID_GRANT_ERRORS.has(oauthErr);
      console.warn(JSON.stringify({
        event: 'credential.refresh.failed',
        connectorId: input.connectorId,
        connectionId: input.connectionId,
        httpStatus: res.status,
        oauthError: oauthErr || null,
        permanent,
      }));
      return Object.freeze({
        status: permanent ? 'REAUTHORIZATION_REQUIRED' : 'TEMPORARY_FAILURE',
        connectionId: input.connectionId,
        credentialVersion: lease.metadata.credentialVersion,
        expiresAt: rawExpiry,
        errorCode: oauthErr || `HTTP_${res.status}`,
      });
    }

    const dataObj = raw && typeof raw.data === 'object' && raw.data !== null && !Array.isArray(raw.data)
      ? (raw.data as Record<string, unknown>)
      : raw;
    const newAccessToken = typeof dataObj?.access_token === 'string' ? dataObj.access_token.trim() : '';
    if (!newAccessToken) {
      return Object.freeze({
        status: 'TEMPORARY_FAILURE',
        connectionId: input.connectionId,
        credentialVersion: lease.metadata.credentialVersion,
        expiresAt: rawExpiry,
        errorCode: 'EMPTY_ACCESS_TOKEN',
      });
    }
    const rotatedRefresh = typeof dataObj?.refresh_token === 'string' && dataObj.refresh_token.trim()
      ? dataObj.refresh_token.trim()
      : refreshToken;
    const expSec = typeof dataObj?.expires_in === 'string' ? Number(dataObj.expires_in) : dataObj?.expires_in;
    const newExpiresAt = typeof expSec === 'number' && Number.isFinite(expSec) && expSec > 0
      ? new Date(this.now() + expSec * 1000).toISOString()
      : null;

    const updatedBundle = {
      ...bundle,
      ...(bundle.strategy === 'mcp-token' ? { mcpToken: newAccessToken } : { accessToken: newAccessToken }),
      refreshToken: rotatedRefresh,
      tokenExpiresAt: newExpiresAt,
      expiresAt: newExpiresAt,
      lastRefreshedAt: new Date(this.now()).toISOString(),
    } as unknown as ConnectorCredentialBundle;

    const rotated = await this.broker.rotate(
      input.actor,
      input.connectionId,
      updatedBundle,
      lease.metadata.credentialVersion,
    );

    return Object.freeze({
      status: 'REFRESHED',
      connectionId: input.connectionId,
      credentialVersion: rotated.credentialVersion,
      expiresAt: newExpiresAt,
    });
  }
}
