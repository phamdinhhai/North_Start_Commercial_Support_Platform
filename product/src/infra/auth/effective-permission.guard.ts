import {
  CanActivate,
  ExecutionContext,
  HttpException,
  Inject,
  Injectable,
  Optional,
} from '@nestjs/common';
import { AUTH_CONTEXT_RESOLVER, type AuthContextResolver } from '../../ports/auth';
import {
  EFFECTIVE_PERMISSION_EVALUATOR,
  type EffectivePermissionEvaluator,
} from '../../ports/effective-permissions';
import {
  hasEffectiveCapability,
  resolveEffectivePermissions,
  type EffectivePermissionEvaluation,
} from '../../domain/governance/enterprise-permission-bundles';
import {
  MalformedPolicyPathError,
  resolveRequiredRouteCapability,
} from '../../domain/governance/route-capability-policy';

/**
 * Single Global Server-Side Effective Permission Guard (Wave H / P04).
 *
 * Enforces ADR-006 canonical role ceilings + assigned functional permission bundles
 * + active time-bounded delegations + explicit denials across all protected HTTP routes.
 * Memoizes per-request evaluation on the request object so multiple guards/services
 * never re-query PostgreSQL within one request while revocations take effect immediately
 * on the very next request.
 */
@Injectable()
export class EffectivePermissionGuard implements CanActivate {
  private readonly requestCache = new WeakMap<object, Promise<EffectivePermissionEvaluation>>();

  constructor(
    @Optional() @Inject(AUTH_CONTEXT_RESOLVER) private readonly auth?: AuthContextResolver,
    @Optional() @Inject(EFFECTIVE_PERMISSION_EVALUATOR) private readonly evaluator?: EffectivePermissionEvaluator,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') return true;
    const req = context.switchToHttp().getRequest<{
      method?: string;
      url?: string;
      routeOptions?: { url?: string };
      raw?: { url?: string };
      headers?: Record<string, string | undefined>;
      query?: Record<string, string | undefined>;
    }>();
    if (!req) return true;

    const method = req.method ?? 'GET';
    // Prefer Fastify's resolved route template (`req.routeOptions.url`) to prevent percent-encoding
    // static segment bypasses (P0-1); also inspect percent-decoded raw URL when template is absent.
    const candidatePath = req.routeOptions?.url || req.raw?.url || req.url || '/';
    let requiredCapability: ReturnType<typeof resolveRequiredRouteCapability>;
    try {
      requiredCapability = resolveRequiredRouteCapability(method, candidatePath);
      if (!requiredCapability && req.raw?.url && req.raw.url !== candidatePath) {
        requiredCapability = resolveRequiredRouteCapability(method, req.raw.url);
      }
    } catch (err) {
      if (err instanceof MalformedPolicyPathError) {
        throw new HttpException({ code: err.code, message: err.message }, 400);
      }
      throw err;
    }
    if (!requiredCapability) return true;

    if (!this.auth) return true;
    const ctx = this.auth.resolve({ headers: req.headers ?? {}, query: req.query });
    // Let controllers preserve standard 401/403 unauthenticated/demo responses
    if (!ctx || ctx.isDemo) return true;

    let pending = this.requestCache.get(req);
    if (!pending) {
      pending = this.evaluator
        ? this.evaluator.evaluate(ctx)
        : Promise.resolve(resolveEffectivePermissions({ baseRole: ctx.role, activeBundles: [] }));
      this.requestCache.set(req, pending);
    }
    const evaluation = await pending;

    if (!hasEffectiveCapability(evaluation, requiredCapability)) {
      throw new HttpException(
        {
          code: 'CAPABILITY_DENIED',
          requiredCapability,
          baseRole: evaluation.baseRole,
          activeBundles: evaluation.activeBundles,
          delegatedBundles: evaluation.delegatedBundles,
          message: `Từ chối theo gói quyền hiệu lực (${requiredCapability}): ${evaluation.explanationVi}`,
        },
        403,
      );
    }
    return true;
  }
}
