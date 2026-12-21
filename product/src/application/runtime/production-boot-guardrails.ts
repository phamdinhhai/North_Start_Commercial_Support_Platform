/**
 * Unified Production Boot Guardrails (P01 / P11).
 *
 * Enforces fail-fast startup refusal when `DEPLOYMENT_MODE=production` (or
 * `NODE_ENV=production`) so production API and sync-worker processes NEVER boot
 * with fixture IdPs, legacy auth, synthetic/demo flags, loopback SSRF bypasses,
 * test-double models, or default development secrets.
 */
import { resolveRuntimeClassification } from './runtime-policy';

const FORBIDDEN_DEFAULT_SECRETS = new Map<string, readonly string[]>([
  ['NORTH_START_CONTACT_HMAC_KEY', ['north-start-local-contact-hmac-v1', 'dev', 'test', 'changeme']],
  ['POSTGRES_PASSWORD', ['north_star', 'postgres', 'synthetic_test', 'changeme', 'password']],
]);

const FORBIDDEN_TRUE_IN_PRODUCTION: readonly string[] = [
  'OIDC_FIXTURE_IDP',
  'AUTH_DEV_UNSIGNED_TOKENS',
  'DEMO_WORKSPACES',
  'SYNTHETIC_PILOT_ONLY',
  'PILOT_SYNTHETIC_ONLY',
  'SOURCE_INTEGRATION_SYNTHETIC_ENABLED',
  'CONVERSATION_DRAFT_FIXTURE_ENABLED',
  'NORTH_START_LAB_RUNTIME',
  'NORTH_START_ALLOW_SYNTHETIC_MEDIA_LOOPBACK',
  'ASSERTION_DELIVERY_ENABLED',
  'RESEARCH_CAPTURE_STORAGE_ENABLED',
  'AIL_ISSUER_SECRET_ENABLED',
  'AIL_RESEARCH_ENABLED',
];

const FORBIDDEN_NON_EMPTY_IN_PRODUCTION: readonly string[] = [
  'BOOTSTRAP_TOKEN',
];

const FORBIDDEN_MODEL_MODES_IN_PRODUCTION = new Set([
  'test_double',
  'loopback_registry',
  'synthetic',
]);

export interface ProductionBootValidationResult {
  readonly deploymentMode: string;
  readonly isProduction: boolean;
  readonly violations: readonly string[];
}

export class ProductionBootGuardrailError extends Error {
  readonly code = 'PRODUCTION_BOOT_GUARDRAIL_VIOLATION';
  readonly violations: readonly string[];

  constructor(violations: readonly string[]) {
    super(`Production boot refused (${violations.length} violation(s)): ${violations.join('; ')}`);
    this.name = 'ProductionBootGuardrailError';
    this.violations = Object.freeze([...violations]);
  }
}

export function isProductionRuntime(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = (env.DEPLOYMENT_MODE ?? env.APP_MODE ?? env.NODE_ENV ?? 'local').trim().toLowerCase();
  return raw === 'production' || raw === 'prod' || (env.NODE_ENV ?? '').trim().toLowerCase() === 'production';
}

export function evaluateProductionBootGuardrails(
  env: NodeJS.ProcessEnv = process.env,
): ProductionBootValidationResult {
  const rawMode = (env.DEPLOYMENT_MODE ?? env.APP_MODE ?? env.NODE_ENV ?? 'local').trim().toLowerCase();
  const prod = isProductionRuntime(env);
  if (!prod) {
    return Object.freeze({ deploymentMode: rawMode, isProduction: false, violations: [] });
  }

  const violations: string[] = [];

  // 1. Canonical Runtime Classification must succeed cleanly (rejects fixture IdP / synthetic mismatches)
  try {
    const classification = resolveRuntimeClassification(env);
    if (classification.dataClassification !== 'real') {
      violations.push(`dataClassification must be 'real' in production (got '${classification.dataClassification}')`);
    }
    if (classification.providerExecutionMode === 'synthetic') {
      violations.push('PROVIDER_EXECUTION_MODE=synthetic is forbidden in production');
    }
  } catch (err) {
    violations.push(`runtime classification rejected: ${err instanceof Error ? err.message : String(err)}`);
  }

  // 2. Strict OIDC authentication required in production
  if ((env.AUTH_MODE ?? '').trim().toLowerCase() !== 'oidc') {
    violations.push('AUTH_MODE must be "oidc" in production (legacy auth is forbidden)');
  }

  // 3. Explicit forbidden dev/fixture/synthetic/SSRF booleans
  for (const key of FORBIDDEN_TRUE_IN_PRODUCTION) {
    if ((env[key] ?? '').trim().toLowerCase() === 'true') {
      violations.push(`${key}=true is forbidden in production`);
    }
  }

  // 4. Reject ANY *_FIXTURE_ENABLED=true flag dynamically so future fixture flags fail closed
  for (const [key, value] of Object.entries(env)) {
    if (key.endsWith('_FIXTURE_ENABLED') && (value ?? '').trim().toLowerCase() === 'true') {
      if (!violations.some((v) => v.startsWith(`${key}=`))) {
        violations.push(`${key}=true is forbidden in production`);
      }
    }
  }

  // 5. Forbidden non-empty legacy bypass hooks
  for (const key of FORBIDDEN_NON_EMPTY_IN_PRODUCTION) {
    if ((env[key] ?? '').trim().length > 0) {
      violations.push(`${key} must be unset in production`);
    }
  }

  // 6. Model provider mode cannot be test_double or loopback_registry
  const modelMode = (env.MODEL_PROVIDER_MODE ?? 'disabled').trim().toLowerCase();
  if (FORBIDDEN_MODEL_MODES_IN_PRODUCTION.has(modelMode)) {
    violations.push(`MODEL_PROVIDER_MODE=${modelMode} is forbidden in production`);
  }

  // 7. Knowledge Base must not silently run in synthetic-only mode in production
  if ((env.KNOWLEDGE_ENABLED ?? '').trim().toLowerCase() === 'true') {
    if ((env.KNOWLEDGE_SYNTHETIC_ONLY ?? 'true').trim().toLowerCase() !== 'false') {
      violations.push('KNOWLEDGE_ENABLED=true requires KNOWLEDGE_SYNTHETIC_ONLY=false in production');
    }
  }

  // 8. Required non-default cryptographic secrets
  const contactHmac = (env.NORTH_START_CONTACT_HMAC_KEY ?? '').trim();
  if (contactHmac.length < 16 || FORBIDDEN_DEFAULT_SECRETS.get('NORTH_START_CONTACT_HMAC_KEY')!.includes(contactHmac)) {
    violations.push('NORTH_START_CONTACT_HMAC_KEY must be set to a strong non-default secret (>= 16 chars) in production');
  }

  const hasAiKey = Boolean(
    env.AI_MODEL_CREDENTIAL_ENCRYPTION_KEY?.trim()
    || env.AI_MODEL_CREDENTIAL_ENCRYPTION_KEYRING_JSON?.trim(),
  );
  if (!hasAiKey) {
    violations.push('AI_MODEL_CREDENTIAL_ENCRYPTION_KEY (or KEYRING_JSON) is required in production');
  }

  if (!env.DATABASE_URL?.trim()) {
    const pgPass = (env.POSTGRES_PASSWORD ?? '').trim();
    if (!pgPass || FORBIDDEN_DEFAULT_SECRETS.get('POSTGRES_PASSWORD')!.includes(pgPass)) {
      violations.push('POSTGRES_PASSWORD must be non-default when DATABASE_URL is not set in production');
    }
  }

  if ((env.OIDC_BROWSER_ENABLED ?? '').trim().toLowerCase() === 'true' && !env.BROWSER_SESSION_ENCRYPTION_KEY?.trim()) {
    violations.push('BROWSER_SESSION_ENCRYPTION_KEY is required when OIDC_BROWSER_ENABLED=true in production');
  }

  if ((env.NORTH_START_REQUIRE_IMMUTABLE_MANIFEST ?? '').trim().toLowerCase() === 'false') {
    violations.push('NORTH_START_REQUIRE_IMMUTABLE_MANIFEST cannot be disabled in production');
  }

  return Object.freeze({
    deploymentMode: rawMode,
    isProduction: true,
    violations: Object.freeze(violations),
  });
}

export function validateProductionBootGuardrails(env: NodeJS.ProcessEnv = process.env): void {
  const result = evaluateProductionBootGuardrails(env);
  if (result.violations.length > 0) {
    throw new ProductionBootGuardrailError(result.violations);
  }
}
