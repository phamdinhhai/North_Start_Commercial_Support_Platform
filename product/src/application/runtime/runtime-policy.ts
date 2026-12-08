import type {
  IdentityExecutionMode,
  ProviderExecutionMode,
  RuntimeClassification,
  RuntimeDeploymentMode,
  TransportSecurityMode,
} from '../../ports/runtime-policy';

export class RuntimePolicyError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
    this.name = 'RuntimePolicyError';
  }
}

export function resolveRuntimeDeploymentMode(env: NodeJS.ProcessEnv = process.env): RuntimeDeploymentMode {
  const raw = (env.DEPLOYMENT_MODE ?? env.APP_MODE ?? env.NODE_ENV ?? 'local').trim().toLowerCase();
  if (raw === 'prod' || raw === 'production') return 'production';
  if (raw === 'staging' || raw === 'stage') return 'staging';
  if (raw === 'pilot') return 'pilot';
  if (raw === 'sandbox' || raw === 'demo') return 'sandbox';
  if (raw === 'test') return 'test';
  if (raw === 'local' || raw === 'development' || raw === 'dev') return 'development';
  throw new RuntimePolicyError('RUNTIME_DEPLOYMENT_INVALID', `Unsupported deployment mode: ${raw}`);
}

export function resolveIdentityExecutionMode(
  deploymentMode: RuntimeDeploymentMode,
  env: NodeJS.ProcessEnv = process.env,
): IdentityExecutionMode {
  const authRaw = (env.AUTH_MODE ?? 'legacy').trim().toLowerCase();
  if (authRaw !== 'oidc') {
    if (deploymentMode === 'production' || deploymentMode === 'staging' || deploymentMode === 'pilot') {
      throw new RuntimePolicyError('IDENTITY_MODE_FORBIDDEN', `Legacy auth is not allowed in ${deploymentMode} mode`);
    }
    return 'legacy';
  }
  const issuer = (env.OIDC_ISSUER ?? '').trim();
  const isLoopbackIssuer = /^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?(?:\/|$)/i.test(issuer);
  const explicitFixture = env.OIDC_FIXTURE_IDP === 'true';
  if (explicitFixture) {
    if (deploymentMode === 'production' || deploymentMode === 'staging') {
      throw new RuntimePolicyError(
        'FIXTURE_IDENTITY_FORBIDDEN',
        `Fixture identity provider is forbidden in ${deploymentMode} mode`,
      );
    }
    return 'oidc-fixture';
  }
  if (isLoopbackIssuer) {
    if (deploymentMode === 'production' || deploymentMode === 'staging') {
      throw new RuntimePolicyError(
        'LOCAL_IDP_FORBIDDEN',
        `Loopback HTTP identity provider is forbidden in ${deploymentMode} mode`,
      );
    }
    return 'oidc-local-idp';
  }
  return 'oidc-live';
}

export function resolveProviderExecutionMode(
  deploymentMode: RuntimeDeploymentMode,
  env: NodeJS.ProcessEnv = process.env,
): ProviderExecutionMode {
  const explicit = (env.PROVIDER_EXECUTION_MODE ?? '').trim().toLowerCase();
  const syntheticEnabled = env.SOURCE_INTEGRATION_SYNTHETIC_ENABLED === 'true'
    || env.EXTERNAL_OAUTH_FIXTURE_ENABLED === 'true';

  if (explicit) {
    if (explicit !== 'disabled' && explicit !== 'synthetic' && explicit !== 'live') {
      throw new RuntimePolicyError('PROVIDER_MODE_INVALID', `Unsupported PROVIDER_EXECUTION_MODE: ${explicit}`);
    }
    if (explicit === 'synthetic' && deploymentMode === 'production') {
      throw new RuntimePolicyError('SYNTHETIC_PROVIDER_FORBIDDEN', 'Synthetic provider mode is forbidden in production');
    }
    if (explicit === 'live' && (deploymentMode === 'test' || deploymentMode === 'sandbox')) {
      throw new RuntimePolicyError(
        'LIVE_PROVIDER_FORBIDDEN',
        `Live provider execution is forbidden in ${deploymentMode} mode`,
      );
    }
    if (explicit === 'live' && syntheticEnabled) {
      throw new RuntimePolicyError(
        'MIXED_PROVIDER_MODE_FORBIDDEN',
        'Cannot enable synthetic provider fixtures when PROVIDER_EXECUTION_MODE=live',
      );
    }
    return explicit;
  }

  if (syntheticEnabled) {
    if (deploymentMode === 'production') {
      throw new RuntimePolicyError('SYNTHETIC_PROVIDER_FORBIDDEN', 'Synthetic provider fixtures are forbidden in production');
    }
    return 'synthetic';
  }

  return 'disabled';
}

export function resolveRuntimeClassification(env: NodeJS.ProcessEnv = process.env): RuntimeClassification {
  const deploymentMode = resolveRuntimeDeploymentMode(env);
  const identityMode = resolveIdentityExecutionMode(deploymentMode, env);
  const providerExecutionMode = resolveProviderExecutionMode(deploymentMode, env);

  // §3.1 hard rule: explicit fixture identity providers MUST NEVER access live external provider data.
  if (identityMode === 'oidc-fixture' && providerExecutionMode === 'live') {
    throw new RuntimePolicyError(
      'FIXTURE_IDENTITY_LIVE_FORBIDDEN',
      'Fixture identity provider (OIDC_FIXTURE_IDP=true) is forbidden when PROVIDER_EXECUTION_MODE=live',
    );
  }

  const transportSecurity: TransportSecurityMode = identityMode === 'oidc-live'
    ? 'https-required'
    : 'loopback-http-local-only';
  const fixtureIdentityAllowed = identityMode === 'oidc-fixture';

  const syntheticOnly = providerExecutionMode === 'synthetic'
    || deploymentMode === 'test'
    || deploymentMode === 'sandbox'
    || env.PILOT_SYNTHETIC_ONLY === 'true';

  const liveProvidersAuthorized = providerExecutionMode === 'live'
    && (deploymentMode === 'pilot' || deploymentMode === 'staging' || deploymentMode === 'production' || deploymentMode === 'development');

  const dataClassification = syntheticOnly ? 'synthetic' : 'real';

  return Object.freeze({
    deploymentMode,
    identityMode,
    transportSecurity,
    fixtureIdentityAllowed,
    providerExecutionMode,
    dataClassification,
    syntheticOnly,
    liveProvidersAuthorized,
  });
}

/**
 * Authoritative live operational source-integration predicate (§3.1 / §4.2).
 * Enabled only when runtime classification authorizes live providers AND
 * AUTH_MODE=oidc AND PILOT_STORE_MODE=postgres. Rejects fixture IdP and mixed modes
 * (both fail closed via resolveRuntimeClassification).
 */
export function liveSourceMode(env: NodeJS.ProcessEnv = process.env): boolean {
  let classification: RuntimeClassification;
  try {
    classification = resolveRuntimeClassification(env);
  } catch {
    return false;
  }
  if (!classification.liveProvidersAuthorized) return false;
  if ((env.AUTH_MODE ?? '').trim().toLowerCase() !== 'oidc') return false;
  return (env.PILOT_STORE_MODE ?? '').trim().toLowerCase() === 'postgres';
}

/**
 * Operational source-integration surface predicate: active in either authorized synthetic
 * fixture mode or authorized live operational mode, never in disabled/invalid/mixed modes.
 */
export function operationalSourceMode(
  syntheticEnabled: boolean,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  return syntheticEnabled || liveSourceMode(env);
}
