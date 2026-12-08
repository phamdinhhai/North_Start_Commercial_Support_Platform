import { resolveRuntimeClassification } from '../../application/runtime/runtime-policy';

/** ADR-007: never admit real provider traffic by enabling a fabricated fixture surface. */
export function syntheticSourceMode(env: NodeJS.ProcessEnv = process.env): boolean {
  const value = env.SOURCE_INTEGRATION_SYNTHETIC_ENABLED ?? '';
  if (value === '' || value === 'false') return false;
  if (value !== 'true' || !['local', 'test'].includes(env.DEPLOYMENT_MODE ?? '') ||
      env.NODE_ENV === 'production' || env.AUTH_MODE !== 'oidc' || env.PILOT_STORE_MODE !== 'postgres') {
    throw new Error('SOURCE_SYNTHETIC_CONFIGURATION_INVALID');
  }
  return true;
}

/**
 * Authoritative live operational source-integration predicate (§3.1 / §4.2).
 * Enabled only when runtime classification authorizes live providers AND
 * AUTH_MODE=oidc AND PILOT_STORE_MODE=postgres. Rejects fixture IdP and mixed modes
 * (both fail closed via resolveRuntimeClassification).
 */
export function liveSourceMode(env: NodeJS.ProcessEnv = process.env): boolean {
  let classification;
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
export function operationalSourceMode(env: NodeJS.ProcessEnv = process.env): boolean {
  return syntheticSourceMode(env) || liveSourceMode(env);
}
