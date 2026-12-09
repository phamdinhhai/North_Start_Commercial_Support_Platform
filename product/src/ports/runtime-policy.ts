/**
 * Explicit, fail-closed runtime classification dimensions (OP-W1 / Section 3.2).
 * Non-production is NOT equivalent to synthetic; live provider execution requires
 * explicit opt-in and is never inferred from NODE_ENV or DEPLOYMENT_MODE.
 */

export type RuntimeDeploymentMode =
  | 'development'
  | 'test'
  | 'sandbox'
  | 'pilot'
  | 'staging'
  | 'production';

export type IdentityExecutionMode = 'legacy' | 'oidc-fixture' | 'oidc-local-idp' | 'oidc-live';

export type TransportSecurityMode = 'loopback-http-local-only' | 'https-required';

export type ProviderExecutionMode = 'disabled' | 'synthetic' | 'live';

export type RuntimeDataClassification = 'synthetic' | 'real';

export interface BuildIdentity {
  readonly version: string;
  readonly buildSha: string | null;
  readonly builtAt: string | null;
  readonly source: 'build-artifact' | 'env-fallback';
}

export interface RuntimeClassification {
  readonly deploymentMode: RuntimeDeploymentMode;
  readonly identityMode: IdentityExecutionMode;
  readonly transportSecurity: TransportSecurityMode;
  readonly fixtureIdentityAllowed: boolean;
  readonly providerExecutionMode: ProviderExecutionMode;
  readonly dataClassification: RuntimeDataClassification;
  readonly syntheticOnly: boolean;
  readonly liveProvidersAuthorized: boolean;
}

export const BUILD_IDENTITY = Symbol('BUILD_IDENTITY');
