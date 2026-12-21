import { parseWorkspaceAllowlist } from '../workspace-allowlist';
import {
  DEFAULT_DISTRIBUTION_FEATURE_CONFIG,
  type DistributionFeatureConfig,
} from '../../domain/distribution/distribution.types';

/**
 * Resolves R4.16.4 Distribution feature configuration from environment variables.
 *
 * Guardrails:
 * - Disabled by default (ADR-007 / LG-1): unset or `false` returns `enabled: false`.
 * - Fail-closed on invalid boolean or invalid TTL values.
 */
export function resolveDistributionFeatureConfig(
  env: NodeJS.ProcessEnv = process.env,
): DistributionFeatureConfig {
  const rawEnabled = env.DISTRIBUTION_ENABLED ?? '';
  if (rawEnabled !== '' && rawEnabled !== 'false' && rawEnabled !== 'true') {
    throw new Error('INVALID_DISTRIBUTION_ENABLED');
  }
  const enabled = rawEnabled === 'true';

  const rawTtl = env.DISTRIBUTION_PROPOSAL_TTL_SECONDS;
  let proposalTtlSeconds = DEFAULT_DISTRIBUTION_FEATURE_CONFIG.proposalTtlSeconds;
  if (rawTtl !== undefined && rawTtl !== '') {
    if (!/^\d+$/.test(rawTtl)) {
      throw new Error('INVALID_DISTRIBUTION_PROPOSAL_TTL_SECONDS');
    }
    const parsed = Number(rawTtl);
    if (!Number.isInteger(parsed) || parsed <= 0 || parsed > 86400 * 30) {
      throw new Error('INVALID_DISTRIBUTION_PROPOSAL_TTL_SECONDS');
    }
    proposalTtlSeconds = parsed;
  }

  const deployment = (env.DEPLOYMENT_MODE ?? env.APP_MODE ?? env.NODE_ENV ?? '').trim().toLowerCase();
  const allowAllEnterprise =
    enabled
    && env.DISTRIBUTION_ALLOW_ALL_ENTERPRISE_WORKSPACES === 'true'
    && (deployment === 'production' || deployment === 'prod')
    && env.AUTH_MODE === 'oidc';
  const allowedWorkspaces = enabled && !allowAllEnterprise
    ? parseWorkspaceAllowlist(env.DISTRIBUTION_ALLOWED_WORKSPACES)
    : undefined;
  return Object.freeze({ enabled, proposalTtlSeconds, ...(allowedWorkspaces ? { allowedWorkspaces } : {}) });
}
