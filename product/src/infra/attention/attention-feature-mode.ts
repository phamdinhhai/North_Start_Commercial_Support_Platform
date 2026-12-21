/** ADR-007: Attention remains unavailable unless explicitly enabled in a safe local/test/scoped pilot deployment. */
import { parseWorkspaceAllowlist } from '../workspace-allowlist';
import { resolveDeploymentMode, resolvePilotStoreMode } from '../postgres/postgres.service';

export function attentionFeatureMode(env: NodeJS.ProcessEnv = process.env): boolean {
  const value = env.ATTENTION_ENABLED ?? '';
  if (value === '' || value === 'false') return false;
  const deployment = resolveDeploymentMode(env);
  if (
    value !== 'true'
    || !['local', 'test', 'pilot', 'production'].includes(deployment)
    || env.AUTH_MODE !== 'oidc'
    || resolvePilotStoreMode(env) !== 'postgres'
  ) {
    throw new Error('ATTENTION_CONFIGURATION_INVALID');
  }
  const allowAllEnterprise =
    deployment === 'production' && env.ATTENTION_ALLOW_ALL_ENTERPRISE_WORKSPACES === 'true';
  const requiresWorkspaceAllowlist = deployment === 'pilot' || deployment === 'production' || env.NODE_ENV === 'production';
  if (requiresWorkspaceAllowlist && !allowAllEnterprise && parseWorkspaceAllowlist(env.ATTENTION_ALLOWED_WORKSPACES).length === 0) {
    throw new Error('ATTENTION_CONFIGURATION_INVALID');
  }
  return true;
}

export function resolveAttentionWorkspaceGate(env: NodeJS.ProcessEnv = process.env): (workspaceId: string) => boolean {
  const enabled = attentionFeatureMode(env);
  const deployment = enabled ? resolveDeploymentMode(env) : 'test';
  const allowAllEnterprise =
    enabled && deployment === 'production' && env.ATTENTION_ALLOW_ALL_ENTERPRISE_WORKSPACES === 'true';
  const allowed = enabled ? parseWorkspaceAllowlist(env.ATTENTION_ALLOWED_WORKSPACES) : [];
  return (workspaceId) => {
    if (!workspaceId || workspaceId === 'demo' || workspaceId.startsWith('demo-')) return false;
    return allowAllEnterprise || allowed.includes(workspaceId);
  };
}
