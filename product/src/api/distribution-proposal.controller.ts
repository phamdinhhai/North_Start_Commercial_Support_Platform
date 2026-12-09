import { Body, Controller, Header, Headers, HttpException, Inject, Post } from '@nestjs/common';
import { AUTH_CONTEXT_RESOLVER, type AuthContextResolver } from '../ports/auth';
import { DistributionProposalCommandService } from '../application/distribution/distribution-proposal.command';
import type {
  CapacityScope,
  DistributionCandidatePolicyEntry,
  DistributionEligibilityCriteria,
  DistributionPolicy,
  DistributionRefusalCode,
  DistributionRole,
  FairnessStrategy,
  OverlapResolution,
} from '../domain/distribution/distribution.types';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const OVERLAP_RESOLUTIONS = new Set<OverlapResolution>(['fail_closed_conflict', 'explicit_priority']);
const CAPACITY_SCOPES = new Set<CapacityScope>(['per_policy', 'per_recipient', 'workspace_global']);
const FAIRNESS_STRATEGIES = new Set<FairnessStrategy>(['round_robin', 'lowest_load', 'weighted', 'manager_order']);
const ELIGIBLE_ROLES = new Set<DistributionRole>(['admin', 'manager', 'sales']);
const POLICY_KEYS = new Set([
  'policyId',
  'revision',
  'active',
  'priority',
  'overlapResolution',
  'capacityScope',
  'fairnessStrategy',
  'dailyCapacityLimit',
  'eligibleRoles',
  'criteria',
  'candidates',
]);
const REFUSAL_STATUS: Record<DistributionRefusalCode, number> = {
  DISTRIBUTION_DISABLED: 404,
  ACTOR_UNAUTHORIZED: 403,
  INVALID_INPUT: 400,
  WORKSPACE_MISMATCH: 403,
  ACTOR_MEMBERSHIP_REVOKED: 403,
  LEAD_STATE_INELIGIBLE: 409,
  LEAD_SNAPSHOT_STALE: 409,
  EXISTING_OWNER_PRESENT: 409,
  NO_MATCHING_POLICY: 409,
  POLICY_CONFLICT: 409,
  NO_ELIGIBLE_RECIPIENT: 409,
  ACTIVE_PROPOSAL_EXISTS: 409,
  IDEMPOTENCY_CONFLICT: 409,
  IDEMPOTENCY_DIGEST_UNKNOWN: 409,
};

function isNonEmptyPolicyString(value: unknown, maxLen = 256): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= maxLen && !/[\x00-\x1f]/.test(value);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isOptionalStringArray(value: unknown): value is readonly string[] | undefined {
  return value === undefined || (Array.isArray(value) && value.every((item) => isNonEmptyPolicyString(item, 128)));
}

function parsePolicyPayload(body: unknown, workspaceId: string): DistributionPolicy {
  if (!isPlainObject(body)) throw new HttpException({ code: 'INVALID_INPUT' }, 400);
  if (
    Object.keys(body).some((key) => !POLICY_KEYS.has(key)) ||
    !isNonEmptyPolicyString(body.policyId) ||
    !Number.isSafeInteger(body.revision) || (body.revision as number) < 1 ||
    typeof body.active !== 'boolean' ||
    !Number.isSafeInteger(body.priority) ||
    typeof body.overlapResolution !== 'string' || !OVERLAP_RESOLUTIONS.has(body.overlapResolution as OverlapResolution) ||
    typeof body.capacityScope !== 'string' || !CAPACITY_SCOPES.has(body.capacityScope as CapacityScope) ||
    typeof body.fairnessStrategy !== 'string' || !FAIRNESS_STRATEGIES.has(body.fairnessStrategy as FairnessStrategy) ||
    !Number.isSafeInteger(body.dailyCapacityLimit) || (body.dailyCapacityLimit as number) < 1 ||
    !Array.isArray(body.eligibleRoles) || body.eligibleRoles.length === 0 ||
    body.eligibleRoles.some((r) => typeof r !== 'string' || !ELIGIBLE_ROLES.has(r as DistributionRole)) ||
    !isPlainObject(body.criteria) ||
    !Array.isArray(body.candidates)
  ) {
    throw new HttpException({ code: 'INVALID_INPUT' }, 400);
  }
  const criteria = body.criteria;
  if (
    !isOptionalStringArray(criteria.productIds) ||
    !isOptionalStringArray(criteria.branchIds) ||
    (criteria.allowedDaysOfWeek !== undefined &&
      (!Array.isArray(criteria.allowedDaysOfWeek) ||
        criteria.allowedDaysOfWeek.some((d) => !Number.isSafeInteger(d) || (d as number) < 0 || (d as number) > 6)))
  ) {
    throw new HttpException({ code: 'INVALID_INPUT' }, 400);
  }
  for (const candidate of body.candidates) {
    if (
      !isPlainObject(candidate) ||
      !isNonEmptyPolicyString(candidate.userId) ||
      (candidate.weight !== undefined && (!Number.isSafeInteger(candidate.weight) || (candidate.weight as number) < 1)) ||
      (candidate.managerOrder !== undefined && !Number.isSafeInteger(candidate.managerOrder)) ||
      (candidate.dailyLimitOverride !== undefined && (!Number.isSafeInteger(candidate.dailyLimitOverride) || (candidate.dailyLimitOverride as number) < 1)) ||
      !isOptionalStringArray(candidate.productIds) ||
      !isOptionalStringArray(candidate.branchIds)
    ) {
      throw new HttpException({ code: 'INVALID_INPUT' }, 400);
    }
  }
  return {
    policyId: body.policyId,
    workspaceId,
    revision: body.revision as number,
    active: body.active,
    priority: body.priority as number,
    overlapResolution: body.overlapResolution as OverlapResolution,
    capacityScope: body.capacityScope as CapacityScope,
    fairnessStrategy: body.fairnessStrategy as FairnessStrategy,
    dailyCapacityLimit: body.dailyCapacityLimit as number,
    eligibleRoles: body.eligibleRoles as readonly DistributionRole[],
    criteria: body.criteria as DistributionEligibilityCriteria,
    candidates: body.candidates as readonly DistributionCandidatePolicyEntry[],
  };
}

/** Proposal-only Distribution command boundary; never assigns ownership or responsibility. */
@Controller('distribution')
export class DistributionProposalController {
  constructor(
    @Inject(AUTH_CONTEXT_RESOLVER) private readonly auth: AuthContextResolver,
    @Inject(DistributionProposalCommandService) private readonly commands: DistributionProposalCommandService,
  ) {}

  @Post('policies')
  @Header('Cache-Control', 'no-store')
  async recordPolicy(
    @Headers() headers: Record<string, string | undefined>,
    @Body() body: unknown,
  ) {
    const ctx = this.auth.resolve({ headers });
    if (!ctx) throw new HttpException({ code: 'UNAUTHENTICATED' }, 401);
    if (ctx.isDemo || (ctx.role !== 'admin' && ctx.role !== 'manager')) {
      throw new HttpException({ code: 'ACTOR_UNAUTHORIZED', message: 'Admin or manager role required.' }, 403);
    }
    const policy = parsePolicyPayload(body, ctx.workspaceId);
    const outcome = await this.commands.recordPolicyRevision({ auth: ctx, policy });
    if (outcome.kind === 'refused') {
      throw new HttpException({ code: outcome.code, message: outcome.reason }, REFUSAL_STATUS[outcome.code] ?? 409);
    }
    return outcome;
  }

  @Post('proposals')
  @Header('Cache-Control', 'no-store')
  async propose(
    @Headers() headers: Record<string, string | undefined>,
    @Body() body: unknown,
  ) {
    const ctx = this.auth.resolve({ headers });
    if (!ctx) throw new HttpException({ code: 'UNAUTHENTICATED' }, 401);
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new HttpException({ code: 'INVALID_INPUT' }, 400);
    }
    const input = body as Record<string, unknown>;
    if (Object.keys(input).some(key => !['leadId', 'idempotencyKey', 'productId', 'branchId', 'ttlSeconds', 'workflow'].includes(key)) ||
      typeof input.leadId !== 'string' || !UUID_RE.test(input.leadId) ||
      typeof input.idempotencyKey !== 'string' || input.idempotencyKey.length === 0 || input.idempotencyKey.length > 256 ||
      (input.productId !== undefined && typeof input.productId !== 'string') ||
      (input.branchId !== undefined && typeof input.branchId !== 'string') ||
      (input.workflow !== undefined && (typeof input.workflow !== 'string' || !['j02', 'manual', 'legacy', 'pancake'].includes(input.workflow))) ||
      (input.ttlSeconds !== undefined && (!Number.isSafeInteger(input.ttlSeconds) || (input.ttlSeconds as number) < 1))) {
      throw new HttpException({ code: 'INVALID_INPUT' }, 400);
    }

    const outcome = await this.commands.generateForLead({
      auth: ctx,
      leadId: input.leadId as never,
      idempotencyKey: input.idempotencyKey,
      ...(input.productId !== undefined ? { productId: input.productId } : {}),
      ...(input.branchId !== undefined ? { branchId: input.branchId } : {}),
      ...(input.ttlSeconds !== undefined ? { ttlSeconds: input.ttlSeconds as number } : {}),
      // Existing clients remain legacy by default. J02 callers must opt into its
      // qualification authority explicitly at this boundary.
      workflow: (input.workflow ?? 'legacy') as 'j02' | 'manual' | 'legacy' | 'pancake',
    });
    if (outcome.kind === 'refused') {
      throw new HttpException({ code: outcome.code, message: outcome.reason }, REFUSAL_STATUS[outcome.code] ?? 409);
    }
    return outcome;
  }
}
