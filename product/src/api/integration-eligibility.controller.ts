import { Controller, Get, Header, Headers, HttpException, Inject } from '@nestjs/common';
import { AUTH_CONTEXT_RESOLVER, type AuthContextResolver } from '../ports/auth';
import {
  INTEGRATION_ELIGIBILITY_SERVICE,
  IntegrationEligibilityService,
  type IntegrationEligibilityResponse,
} from '../application/integration/integration-eligibility.service';

/**
 * Authoritative workspace-scoped integration eligibility endpoint (`GET /v1/integrations/eligibility`).
 * Admin/Manager only, strictly workspace-scoped from authenticated session, Cache-Control: no-store.
 */
@Controller('integrations')
export class IntegrationEligibilityController {
  constructor(
    @Inject(AUTH_CONTEXT_RESOLVER) private readonly auth: AuthContextResolver,
    @Inject(INTEGRATION_ELIGIBILITY_SERVICE) private readonly eligibility: IntegrationEligibilityService,
  ) {}

  @Get('eligibility')
  @Header('Cache-Control', 'no-store')
  async getEligibility(
    @Headers() headers: Record<string, string | undefined>,
  ): Promise<IntegrationEligibilityResponse> {
    const ctx = this.auth.resolve({ headers });
    if (!ctx) throw new HttpException({ code: 'UNAUTHORIZED' }, 401);
    if (ctx.isDemo || (ctx.role !== 'admin' && ctx.role !== 'manager')) {
      throw new HttpException({ code: 'FORBIDDEN' }, 403);
    }
    return this.eligibility.project(ctx);
  }
}
