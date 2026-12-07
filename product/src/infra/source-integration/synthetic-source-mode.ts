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
 * Authorized live source-integration mode (§4.2).
 * Enabled only when PROVIDER_EXECUTION_MODE=live with OIDC auth and durable PostgreSQL storage,
 * and strictly incompatible with synthetic fixtures or test/sandbox deployments.
 */
export function liveSourceMode(env: NodeJS.ProcessEnv = process.env): boolean {
  const mode = (env.PROVIDER_EXECUTION_MODE ?? '').trim().toLowerCase();
  if (mode !== 'live') return false;
  const deployment = (env.DEPLOYMENT_MODE ?? env.APP_MODE ?? env.NODE_ENV ?? 'local').trim().toLowerCase();
  if (deployment === 'test' || deployment === 'sandbox' || deployment === 'demo') return false;
  if (env.SOURCE_INTEGRATION_SYNTHETIC_ENABLED === 'true' || env.EXTERNAL_OAUTH_FIXTURE_ENABLED === 'true') return false;
  return env.AUTH_MODE === 'oidc' && env.PILOT_STORE_MODE === 'postgres';
}
