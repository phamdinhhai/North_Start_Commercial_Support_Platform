import { Controller, Get, Header, Headers, HttpException, Inject, Param, Query } from '@nestjs/common';
import type { LeadId } from '../domain/lead/lead';
import type { DistributionProposalStatus } from '../domain/distribution/distribution.types';
import { AUTH_CONTEXT_RESOLVER, type AuthContextResolver } from '../ports/auth';
import { DISTRIBUTION_FEATURE_CONFIG } from '../ports/distribution';
import { distributionEnabledForWorkspace, type DistributionFeatureConfig } from '../domain/distribution/distribution.types';
import { DistributionReadError, DistributionReadService } from '../application/distribution/distribution-read.service';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ALLOWED_LIST_KEYS = new Set(['limit', 'after', 'leadId', 'status']);
const ALLOWED_STATUSES = new Set<DistributionProposalStatus>(['proposed', 'expired', 'stale']);

/**
 * Read-only HTTP visibility controller for R4.16.4 proposal-only Lead Distribution.
 *
 * Guardrails:
 * - Disabled by default (ADR-007 / LG-1): returns 404 DISTRIBUTION_DISABLED when off.
 * - Read-only (DIST-POL-04 / I-03 / I-09): GET endpoints only; zero recipient acceptance,
 *   zero ownership mutation, zero CE-1 state mutation, zero provider calls.
 * - Strict query/UUID/cursor allowlist validation; rejects unknown/forged params (e.g. workspaceId).
 * - `Cache-Control: no-store` on all responses; sanitized error bodies.
 */
@Controller('distribution')
export class DistributionReadController {
  constructor(
    @Inject(AUTH_CONTEXT_RESOLVER) private readonly auth: AuthContextResolver,
    @Inject(DISTRIBUTION_FEATURE_CONFIG) private readonly config: DistributionFeatureConfig,
    @Inject(DistributionReadService) private readonly service: DistributionReadService,
  ) {}

  private authenticate(headers: Record<string, string | undefined>) {
    if (!this.config.enabled) {
      throw new HttpException({ code: 'DISTRIBUTION_DISABLED', message: 'Distribution visibility is disabled.' }, 404);
    }
    const ctx = this.auth.resolve({ headers });
    if (!ctx) {
      throw new HttpException({ code: 'UNAUTHENTICATED', message: 'Authentication required.' }, 401);
    }
    if (!distributionEnabledForWorkspace(this.config, ctx.workspaceId)) {
      throw new HttpException({ code: 'DISTRIBUTION_DISABLED', message: 'Distribution visibility is disabled.' }, 404);
    }
    return ctx;
  }

  private mapError(err: unknown): never {
    if (err instanceof HttpException) throw err;
    if (err instanceof DistributionReadError) {
      const messages: Record<DistributionReadError['code'], string> = {
        DISTRIBUTION_DISABLED: 'Distribution visibility is disabled.',
        FORBIDDEN: 'Access denied.',
        NOT_FOUND: 'Distribution proposal not found.',
        INPUT_INVALID: 'Invalid distribution query or identifier.',
        DURABLE_STORAGE_REQUIRED: 'Distribution visibility requires durable storage.',
      };
      throw new HttpException({ code: err.code, message: messages[err.code] }, err.status);
    }
    throw new HttpException({ code: 'DISTRIBUTION_UNAVAILABLE', message: 'Distribution visibility is temporarily unavailable.' }, 503);
  }

  @Get('policies')
  @Header('Cache-Control', 'no-store')
  async listPolicies(@Headers() headers: Record<string, string | undefined>) {
    try {
      const ctx = this.authenticate(headers);
      return await this.service.listPolicies(ctx);
    } catch (err) {
      this.mapError(err);
    }
  }

  @Get('proposals')
  @Header('Cache-Control', 'no-store')
  async list(
    @Headers() headers: Record<string, string | undefined>,
    @Query() query: Record<string, unknown>,
  ) {
    try {
      const ctx = this.authenticate(headers);
      for (const [key, value] of Object.entries(query)) {
        if (!ALLOWED_LIST_KEYS.has(key) || typeof value !== 'string') {
          throw new HttpException({ code: 'INPUT_INVALID', message: 'Invalid query parameters.' }, 400);
        }
      }
      const rawLimit = query.limit as string | undefined;
      let limit = 50;
      if (rawLimit !== undefined) {
        if (!/^\d+$/.test(rawLimit)) {
          throw new HttpException({ code: 'INPUT_INVALID', message: 'limit must be an integer between 1 and 100.' }, 400);
        }
        limit = Number(rawLimit);
        if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
          throw new HttpException({ code: 'INPUT_INVALID', message: 'limit must be an integer between 1 and 100.' }, 400);
        }
      }
      const after = query.after as string | undefined;
      if (after !== undefined && !UUID_RE.test(after)) {
        throw new HttpException({ code: 'INPUT_INVALID', message: 'after cursor must be a valid UUID.' }, 400);
      }
      const leadId = query.leadId as string | undefined;
      if (leadId !== undefined && !UUID_RE.test(leadId)) {
        throw new HttpException({ code: 'INPUT_INVALID', message: 'leadId must be a valid UUID.' }, 400);
      }
      const status = query.status as string | undefined;
      if (status !== undefined && !ALLOWED_STATUSES.has(status as DistributionProposalStatus)) {
        throw new HttpException({ code: 'INPUT_INVALID', message: 'status must be proposed, expired, or stale.' }, 400);
      }
      return await this.service.list(ctx, {
        limit,
        after,
        leadId: leadId as LeadId | undefined,
        status: status as DistributionProposalStatus | undefined,
      });
    } catch (err) {
      this.mapError(err);
    }
  }

  @Get('proposals/:id')
  @Header('Cache-Control', 'no-store')
  async get(
    @Headers() headers: Record<string, string | undefined>,
    @Param('id') id: string,
  ) {
    try {
      const ctx = this.authenticate(headers);
      if (typeof id !== 'string' || !UUID_RE.test(id)) {
        throw new HttpException({ code: 'INPUT_INVALID', message: 'proposal id must be a valid UUID.' }, 400);
      }
      return await this.service.get(ctx, id);
    } catch (err) {
      this.mapError(err);
    }
  }
}
