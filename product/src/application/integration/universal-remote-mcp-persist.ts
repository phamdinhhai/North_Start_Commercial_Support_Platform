import { CredentialBrokerError, type ConnectorCapability, type CredentialBrokerPort, type McpTokenBundle } from '../../ports/connector-credential-bundle';
import type { AuthContext } from '../../ports/auth';
import type { ProviderExecutionMode } from '../../ports/runtime-policy';
import { SourceIntegrationError } from '../../ports/source-observation';
import { normalizeGoogleAdsCustomerId } from './google-ads-oauth-connector.service';
import type { McpAuthHeaderMode, OfficialMcpProfile } from './official-mcp-profiles';
import { mapUniversalMcpSourceError, RESOURCE_ID_RE, UniversalMcpError } from './universal-remote-mcp-helpers';
import type { UniversalMcpConnectResult, UniversalMcpSourcePort } from './universal-remote-mcp-oauth';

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
