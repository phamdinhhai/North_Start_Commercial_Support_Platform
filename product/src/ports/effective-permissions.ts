import type { AuthContext } from './auth';
import type { EffectivePermissionEvaluation } from '../domain/governance/enterprise-permission-bundles';

export const EFFECTIVE_PERMISSION_EVALUATOR = Symbol('EFFECTIVE_PERMISSION_EVALUATOR');

/**
 * Single server-side effective-permission evaluator port (Wave H / P04).
 * Resolves canonical ADR-006 role ceiling + assigned functional permission bundles
 * + active time-bounded delegations + explicit denials.
 */
export interface EffectivePermissionEvaluator {
  evaluate(ctx: AuthContext): Promise<EffectivePermissionEvaluation>;
}
