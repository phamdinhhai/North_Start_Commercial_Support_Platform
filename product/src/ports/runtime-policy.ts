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

export type IdentityExecutionMode = 'oidc-live' | 'oidc-fixture' | 'legacy';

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
  readonly providerExecutionMode: ProviderExecutionMode;
  readonly dataClassification: RuntimeDataClassification;
  readonly syntheticOnly: boolean;
  readonly liveProvidersAuthorized: boolean;
}

export const BUILD_IDENTITY = Symbol('BUILD_IDENTITY');

