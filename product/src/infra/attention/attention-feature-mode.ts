/** ADR-007: Attention remains unavailable unless explicitly enabled in a safe pilot deployment. */
import { resolveDeploymentMode, resolvePilotStoreMode } from '../postgres/postgres.service';

export function attentionFeatureMode(env: NodeJS.ProcessEnv = process.env): boolean {
  const value = env.ATTENTION_ENABLED ?? '';
  if (value === '' || value === 'false') return false;
  if (value !== 'true' || env.NODE_ENV === 'production' || !['local', 'test'].includes(resolveDeploymentMode(env)) || env.AUTH_MODE !== 'oidc' || resolvePilotStoreMode(env) !== 'postgres') {
    throw new Error('ATTENTION_CONFIGURATION_INVALID');
  }
  return true;
}
