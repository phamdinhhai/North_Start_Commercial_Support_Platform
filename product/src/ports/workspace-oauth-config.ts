import type { AuthContext } from './auth';

export type OAuthFlowErrorCode =
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'INPUT_INVALID'
  | 'UNSUPPORTED_OAUTH_CONNECTOR'
  | 'OAUTH_APP_NOT_CONFIGURED'
  | 'OAUTH_CUSTODY_UNAVAILABLE'
  | 'PROVIDER_EXECUTION_DISABLED'
  | 'OAUTH_CONSENT_DENIED'
  | 'OAUTH_PROVIDER_ERROR'
  | 'OAUTH_STATE_INVALID'
  | 'OAUTH_STATE_REPLAYED'
  | 'OAUTH_STATE_EXPIRED'
  | 'OAUTH_STATE_MISMATCH'
  | 'OAUTH_SCOPES_INSUFFICIENT'
  | 'OAUTH_TOKEN_EXCHANGE_FAILED'
  | 'OAUTH_TOKEN_REFRESH_FAILED'
  | 'OAUTH_GRANT_NOT_FOUND'
  | 'OAUTH_GRANT_EXPIRED'
  | 'OAUTH_GRANT_MISMATCH'
  | 'OAUTH_GRANT_ALREADY_ACTIVATING'
  | 'OAUTH_GRANT_ALREADY_COMMITTED'
  | 'OAUTH_GRANT_RESOURCE_MISMATCH'
  | 'OAUTH_RESOURCE_DISCOVERY_FAILED'
  | 'OAUTH_RESOURCE_NOT_AUTHORIZED'
  | 'CONNECTION_NOT_FOUND'
  | 'REAUTHORIZATION_REQUIRED';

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

export interface DeploymentOAuthClientConfig {
  readonly clientId: string;
  readonly clientSecret: string;
  readonly redirectUri: string;
  readonly developerToken?: string;
  readonly source?: 'workspace' | 'deployment';
}

export const WORKSPACE_OAUTH_CONFIG_STORE = Symbol('WORKSPACE_OAUTH_CONFIG_STORE');

export type OAuthAppFamily = 'meta' | 'google-ads' | 'tiktok' | 'zalo-oa';
export type WorkspaceCallbackOriginSource =
  | 'deployment_public_base'
  | 'local_development_loopback'
  | 'unconfigured';
export type WorkspaceCallbackLocalhostPolicy =
  | 'supported_loopback'
  | 'dev_mode_or_https'
  | 'https_required';
export interface WorkspaceOAuthApp {
  readonly clientId: string;
  readonly clientSecret: string;
  readonly developerToken?: string;
  readonly redirectBaseUrl?: string;
}
export interface WorkspaceOAuthAppSummary {
  readonly providerFamily: OAuthAppFamily;
  readonly configured: boolean;
  readonly clientIdPreview: string | null;
  readonly hasClientSecret: boolean;
  readonly hasDeveloperToken: boolean;
  readonly redirectBaseUrl: string | null;
  readonly callbackOriginSource?: WorkspaceCallbackOriginSource;
  readonly callbackLocalhostPolicy?: WorkspaceCallbackLocalhostPolicy;
  readonly callbackLocalhostNoticeVi?: string;
  readonly callbackUrls: Readonly<Record<string, string>>;
}
export interface OAuthAuthorizationStateScope {
  readonly stateHash: string;
  readonly workspaceId: string;
  readonly userId: string;
  readonly connectorId: string;
}
export interface OAuthAuthorizationStateSecret {
  readonly codeVerifier: string;
  readonly config: DeploymentOAuthClientConfig;
}
export interface WorkspaceOAuthConfigStore {
  get(actor: AuthContext, family: OAuthAppFamily): Promise<WorkspaceOAuthApp | null>;
  put(actor: AuthContext, family: OAuthAppFamily, input: Partial<WorkspaceOAuthApp> & Pick<WorkspaceOAuthApp, 'clientId'>): Promise<WorkspaceOAuthApp>;
  delete(actor: AuthContext, family: OAuthAppFamily): Promise<void>;
  storeState(actor: AuthContext, scope: OAuthAuthorizationStateScope, secret: OAuthAuthorizationStateSecret, ttlMs: number): Promise<void>;
  consumeState(actor: AuthContext, scope: OAuthAuthorizationStateScope): Promise<OAuthAuthorizationStateSecret>;
}
