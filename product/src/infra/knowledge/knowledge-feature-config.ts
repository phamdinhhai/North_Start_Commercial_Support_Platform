import type { KnowledgeFeatureConfig } from '../../ports/knowledge';
import { resolveDeploymentMode } from '../postgres/postgres.service';

/**
 * Resolves KB-01 / KB-02 feature configuration from environment variables.
 *
 * Guardrails:
 * - Disabled by default (ADR-007 / LG-1): unset or `false` returns `enabled: false`.
 * - Synthetic-only by default (`KNOWLEDGE_SYNTHETIC_ONLY` defaults to `true`).
 * - Real business documents require explicit opt-in via `KNOWLEDGE_ALLOW_REAL_DOCUMENTS=true`;
 *   disabling `KNOWLEDGE_SYNTHETIC_ONLY` without explicit real-document opt-in remains blocked
 *   in production.
 */
export function resolveKnowledgeFeatureConfig(env: NodeJS.ProcessEnv = process.env): KnowledgeFeatureConfig {
  const rawEnabled = env.KNOWLEDGE_ENABLED ?? '';
  if (rawEnabled !== '' && rawEnabled !== 'false' && rawEnabled !== 'true') {
    throw new Error('INVALID_KNOWLEDGE_ENABLED');
  }
  const enabled = rawEnabled === 'true';

  const rawSyntheticOnly = env.KNOWLEDGE_SYNTHETIC_ONLY ?? '';
  if (rawSyntheticOnly !== '' && rawSyntheticOnly !== 'false' && rawSyntheticOnly !== 'true') {
    throw new Error('INVALID_KNOWLEDGE_SYNTHETIC_ONLY');
  }
  const syntheticOnly = rawSyntheticOnly === '' ? true : rawSyntheticOnly === 'true';

  const rawAllowReal = env.KNOWLEDGE_ALLOW_REAL_DOCUMENTS ?? '';
  if (rawAllowReal !== '' && rawAllowReal !== 'false' && rawAllowReal !== 'true') {
    throw new Error('INVALID_KNOWLEDGE_ALLOW_REAL_DOCUMENTS');
  }
  const allowRealDocuments = rawAllowReal === 'true';

  if (
    enabled &&
    !syntheticOnly &&
    !allowRealDocuments &&
    (env.NODE_ENV === 'production' || resolveDeploymentMode(env) === 'production')
  ) {
    throw new Error('KNOWLEDGE_NON_SYNTHETIC_NOT_AUTHORIZED');
  }

  return Object.freeze(
    allowRealDocuments
      ? { enabled, syntheticOnly, allowRealDocuments: true }
      : { enabled, syntheticOnly },
  );
}
