import { Body, Controller, Header, Headers, HttpException, Inject, Post } from '@nestjs/common';
import { AUTH_CONTEXT_RESOLVER, type AuthContextResolver } from '../ports/auth';
import { DistributionProposalCommandService } from '../application/distribution/distribution-proposal.command';
import type { DistributionRefusalCode } from '../domain/distribution/distribution.types';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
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

/** Proposal-only Distribution command boundary; never assigns ownership or responsibility. */
@Controller('distribution/proposals')
export class DistributionProposalController {
  constructor(
    @Inject(AUTH_CONTEXT_RESOLVER) private readonly auth: AuthContextResolver,
    @Inject(DistributionProposalCommandService) private readonly commands: DistributionProposalCommandService,
  ) {}

  @Post()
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
