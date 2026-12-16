/**
 * Typed connector credential bundles and broker contract (UIF-02).
 *
 * Supports multi-strategy provider authentication without forcing OAuth2 on
 * token/key connectors. Raw secrets live strictly inside server-side
 * CredentialBrokerPort resolution and MUST never be returned in API responses,
 * errors, or audit logs (ADR-006 / ADR-009).
 */

import type { AuthContext } from './auth';
import type { ProviderExecutionMode } from './runtime-policy';

export type ConnectorAuthStrategy =
  | 'page-access-token'
  | 'api-key'
  | 'system-user-token'
  | 'private-app-token'
  | 'oauth2-bundle'
  | 'service-account'
  | 'mcp-token';

export type CredentialAlgorithmVersion = 'aes-256-gcm-v1';

export type ConnectorCredentialState = 'active' | 'rotated' | 'revoked' | 'expired';

export type ConnectorCapability = 'read' | 'validate' | 'sync' | 'write';

export interface PageAccessTokenBundle {
  readonly strategy: 'page-access-token';
  readonly pageId: string;
  readonly pageAccessToken: string;
  readonly baseUrl: string;
}

export interface ApiKeyBundle {
  readonly strategy: 'api-key';
  readonly apiKey: string;
  readonly keyHeader?: string;
  readonly accountId?: string;
}

export interface SystemUserTokenBundle {
  readonly strategy: 'system-user-token';
  readonly systemUserToken: string;
  readonly businessId: string;
  readonly scopes: readonly string[];
}

export interface PrivateAppTokenBundle {
  readonly strategy: 'private-app-token';
  readonly privateAppToken: string;
  readonly portalId: string;
  readonly scopes: readonly string[];
}

export interface OAuth2CredentialBundle {
  readonly oauthClientId?: string;
  readonly oauthConfigSource?: 'workspace' | 'deployment';
  readonly strategy: 'oauth2-bundle';
  readonly accessToken: string;
  readonly refreshToken?: string;
  readonly tokenType: 'Bearer';
  readonly scopes: readonly string[];
  readonly expiresAt: string | null;
}

export interface ServiceAccountBundle {
  readonly strategy: 'service-account';
  readonly clientEmail: string;
  readonly privateKeyPem: string;
  readonly projectId: string;
  readonly scopes: readonly string[];
}

export interface McpTokenBundle {
  readonly strategy: 'mcp-token';
  readonly mcpServerUrl: string;
  readonly mcpToken: string;
  readonly pageId: string;
}

export type ConnectorCredentialBundle =
  | PageAccessTokenBundle
  | ApiKeyBundle
  | SystemUserTokenBundle
  | PrivateAppTokenBundle
  | OAuth2CredentialBundle
  | ServiceAccountBundle
  | McpTokenBundle;

/** Secret-free credential metadata safe to return in API responses and audit entries. */
export interface ConnectorCredentialMetadata {
  readonly workspaceId: string;
  readonly connectionId: string;
  readonly connectorId: string;
  readonly authStrategy: ConnectorAuthStrategy;
  readonly resourceId: string;
  readonly credentialVersion: number;
  readonly state: ConnectorCredentialState;
  readonly allowedCapabilities: readonly ConnectorCapability[];
  readonly allowedExecutionModes: readonly Exclude<ProviderExecutionMode, 'disabled'>[];
  readonly createdAt: string;
  readonly rotatedAt: string;
  readonly revokedAt: string | null;
  readonly expiresAt: string | null;
  readonly keyId?: string;
  readonly algorithmVersion?: CredentialAlgorithmVersion;
}

export interface CredentialBrokerStoreInput {
  readonly workspaceId: string;
  readonly connectionId: string;
  readonly connectorId: string;
  readonly resourceId: string;
  readonly bundle: ConnectorCredentialBundle;
  readonly allowedCapabilities: readonly ConnectorCapability[];
  readonly allowedExecutionModes: readonly Exclude<ProviderExecutionMode, 'disabled'>[];
  readonly expiresAt?: string | null;
}

export interface CredentialBrokerResolveRequest {
  readonly workspaceId: string;
  readonly connectionId: string;
  readonly connectorId: string;
  readonly resourceId: string;
  readonly capability: ConnectorCapability;
  readonly executionMode: ProviderExecutionMode;
  readonly connectionStatus: 'active' | 'revoked';
}

export interface ResolvedCredentialLease<T extends ConnectorCredentialBundle = ConnectorCredentialBundle> {
  readonly metadata: ConnectorCredentialMetadata;
  readonly bundle: T;
}

export type CredentialBrokerErrorCode =
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'CREDENTIAL_NOT_FOUND'
  | 'CREDENTIAL_REVOKED'
  | 'CREDENTIAL_EXPIRED'
  | 'CREDENTIAL_SCOPE_MISMATCH'
  | 'CREDENTIAL_CAPABILITY_DENIED'
  | 'CREDENTIAL_EXECUTION_MODE_DENIED'
  | 'CREDENTIAL_CONNECTION_INACTIVE'
  | 'CREDENTIAL_VERSION_CONFLICT'
  | 'CREDENTIAL_UNAVAILABLE';

export class CredentialBrokerError extends Error {
  constructor(
    readonly code: CredentialBrokerErrorCode,
    readonly status: number,
    message?: string,
  ) {
    super(message ?? code);
    this.name = 'CredentialBrokerError';
  }
}

/**
 * Server-side credential custody broker.
 * Enforces workspace, connector, connection state, capability, resource,
 * execution mode, and revocation checks before releasing a decrypted bundle.
 * Public inspection methods return secret-free ConnectorCredentialMetadata only.
 */
export interface CredentialBrokerPort {
  store(ctx: AuthContext, input: CredentialBrokerStoreInput): Promise<ConnectorCredentialMetadata>;
  rotate(
    ctx: AuthContext,
    connectionId: string,
    bundle: ConnectorCredentialBundle,
    expectedVersion?: number,
  ): Promise<ConnectorCredentialMetadata>;
  revoke(ctx: AuthContext, connectionId: string): Promise<ConnectorCredentialMetadata>;
  inspect(ctx: AuthContext, connectionId: string): Promise<ConnectorCredentialMetadata | null>;
  resolve<T extends ConnectorCredentialBundle = ConnectorCredentialBundle>(
    request: CredentialBrokerResolveRequest,
  ): Promise<ResolvedCredentialLease<T>>;
}

export const CREDENTIAL_BROKER = Symbol('CREDENTIAL_BROKER');
