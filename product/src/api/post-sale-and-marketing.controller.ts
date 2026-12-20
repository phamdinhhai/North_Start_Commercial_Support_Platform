import { Body, Controller, Get, Header, Headers, HttpCode, HttpException, Inject, Param, Post, Query } from '@nestjs/common';
import { RouteConfig } from '@nestjs/platform-fastify';
import { PostSaleAndMarketingService } from '../application/revenue/post-sale-and-marketing.service';
import { AUTH_CONTEXT_RESOLVER, type AuthContext, type AuthContextResolver } from '../ports/auth';
import { PostSaleMarketingError } from '../ports/post-sale-and-marketing';

type H = Record<string, string | undefined>;

/**
 * Persistent Waves D & E Lifecycle HTTP Surface:
 * BG-17 Pricing Policy CRUD, BG-21 Onboarding Plans & Steps, BG-23 Retention Schedules,
 * BG-24 Marketing Initiatives, BG-28 Optimization Experiments (zero external mutation).
 */
@Controller('lifecycle')
export class PostSaleAndMarketingController {
  constructor(
    @Inject(AUTH_CONTEXT_RESOLVER) private readonly auth: AuthContextResolver,
    @Inject(PostSaleAndMarketingService) private readonly service: PostSaleAndMarketingService,
  ) {}

  private async run<T>(headers: H, action: (ctx: AuthContext | null) => Promise<T>): Promise<T> {
    try {
      return await action(this.auth.resolve({ headers }));
    } catch (error) {
      if (error instanceof HttpException) throw error;
      if (error instanceof PostSaleMarketingError) throw new HttpException({ code: error.code, message: error.message }, error.status);
      const pgCode = typeof error === 'object' && error !== null ? (error as { code?: string }).code : undefined;
      if (pgCode === '23505') throw new HttpException({ code: 'DUPLICATE_CODE' }, 409);
      throw new HttpException({ code: 'LIFECYCLE_UNAVAILABLE' }, 503);
    }
  }

  private limit(raw: string | undefined): number | undefined {
    if (raw === undefined) return undefined;
    if (!/^\d+$/.test(raw)) throw new PostSaleMarketingError('INPUT_INVALID', 400);
    return Number(raw);
  }

  @Post('pricing-policies') @HttpCode(201) @Header('Cache-Control', 'no-store') @RouteConfig({ bodyLimit: 4096 })
  createPricingPolicy(@Headers() h: H, @Body() body: unknown) {
    return this.run(h, (ctx) => this.service.createPricingPolicy(ctx, body));
  }

  @Get('pricing-policies') @Header('Cache-Control', 'no-store')
  listPricingPolicies(@Headers() h: H) {
    return this.run(h, (ctx) => this.service.listPricingPolicies(ctx));
  }

  @Post('onboarding') @HttpCode(201) @Header('Cache-Control', 'no-store') @RouteConfig({ bodyLimit: 8192 })
  createOnboarding(@Headers() h: H, @Body() body: unknown) {
    return this.run(h, (ctx) => this.service.createOnboardingPlan(ctx, body));
  }

  @Get('onboarding') @Header('Cache-Control', 'no-store')
  listOnboarding(@Headers() h: H, @Query('customerId') customerId?: string, @Query('limit') limit?: string) {
    return this.run(h, (ctx) => this.service.listOnboardingPlans(ctx, { ...(customerId ? { customerId } : {}), limit: this.limit(limit) }));
  }

  @Post('onboarding/:planId/handoff') @HttpCode(200) @Header('Cache-Control', 'no-store') @RouteConfig({ bodyLimit: 4096 })
  transitionOnboarding(@Headers() h: H, @Param('planId') planId: string, @Body() body: unknown) {
    return this.run(h, (ctx) => this.service.transitionOnboardingHandoff(ctx, planId, body));
  }

  @Post('onboarding/:planId/steps/:stepId') @HttpCode(200) @Header('Cache-Control', 'no-store') @RouteConfig({ bodyLimit: 4096 })
  updateOnboardingStep(@Headers() h: H, @Param('planId') planId: string, @Param('stepId') stepId: string, @Body() body: unknown) {
    return this.run(h, (ctx) => this.service.updateOnboardingStep(ctx, planId, stepId, body));
  }

  @Post('retention') @HttpCode(201) @Header('Cache-Control', 'no-store') @RouteConfig({ bodyLimit: 4096 })
  createRetention(@Headers() h: H, @Body() body: unknown) {
    return this.run(h, (ctx) => this.service.createRetentionSchedule(ctx, body));
  }

  @Get('retention') @Header('Cache-Control', 'no-store')
  listRetention(@Headers() h: H, @Query('customerId') customerId?: string, @Query('limit') limit?: string) {
    return this.run(h, (ctx) => this.service.listRetentionSchedules(ctx, { ...(customerId ? { customerId } : {}), limit: this.limit(limit) }));
  }

  @Post('initiatives') @HttpCode(201) @Header('Cache-Control', 'no-store') @RouteConfig({ bodyLimit: 8192 })
  createInitiative(@Headers() h: H, @Body() body: unknown) {
    return this.run(h, (ctx) => this.service.createInitiative(ctx, body));
  }

  @Get('initiatives') @Header('Cache-Control', 'no-store')
  listInitiatives(@Headers() h: H, @Query('limit') limit?: string) {
    return this.run(h, (ctx) => this.service.listInitiatives(ctx, this.limit(limit)));
  }

  @Post('experiments') @HttpCode(201) @Header('Cache-Control', 'no-store') @RouteConfig({ bodyLimit: 8192 })
  createExperiment(@Headers() h: H, @Body() body: unknown) {
    return this.run(h, (ctx) => this.service.createExperiment(ctx, body));
  }

  @Get('experiments') @Header('Cache-Control', 'no-store')
  listExperiments(@Headers() h: H, @Query('limit') limit?: string) {
    return this.run(h, (ctx) => this.service.listExperiments(ctx, this.limit(limit)));
  }

  @Post('experiments/:id/outcome') @HttpCode(200) @Header('Cache-Control', 'no-store') @RouteConfig({ bodyLimit: 8192 })
  recordOutcome(@Headers() h: H, @Param('id') id: string, @Body() body: unknown) {
    return this.run(h, (ctx) => this.service.recordExperimentOutcome(ctx, id, body));
  }
}
