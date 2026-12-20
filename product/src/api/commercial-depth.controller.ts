import { Body, Controller, Get, Header, Headers, HttpCode, HttpException, Inject, Param, Post, Query } from '@nestjs/common';
import { RouteConfig } from '@nestjs/platform-fastify';
import { CommercialDepthService } from '../application/revenue/commercial-depth.service';
import { AUTH_CONTEXT_RESOLVER, type AuthContext, type AuthContextResolver } from '../ports/auth';
import { CommercialDepthError } from '../ports/commercial-depth';

type H = Record<string, string | undefined>;

/**
 * Waves B/D/E Commercial Depth HTTP Surface (BG-07, BG-09, BG-17, BG-18, BG-20, BG-22, BG-25, BG-26).
 * Strictly enforces workspace isolation (I-09), per-currency totals (I-08), and O-ACTIONS HOLD.
 */
@Controller('commercial')
export class CommercialDepthController {
  constructor(
    @Inject(AUTH_CONTEXT_RESOLVER) private readonly auth: AuthContextResolver,
    @Inject(CommercialDepthService) private readonly service: CommercialDepthService,
  ) {}

  private async run<T>(headers: H, action: (ctx: AuthContext | null) => Promise<T>): Promise<T> {
    try {
      return await action(this.auth.resolve({ headers }));
    } catch (error) {
      if (error instanceof HttpException) throw error;
      if (error instanceof CommercialDepthError) throw new HttpException({ code: error.code }, error.status);
      throw new HttpException({ code: 'COMMERCIAL_DEPTH_UNAVAILABLE' }, 503);
    }
  }

  private limit(raw: string | undefined): number | undefined {
    if (raw === undefined) return undefined;
    if (!/^\d+$/.test(raw)) throw new CommercialDepthError('INPUT_INVALID', 400);
    return Number(raw);
  }

  @Post('service-cases') @HttpCode(201) @Header('Cache-Control', 'no-store') @RouteConfig({ bodyLimit: 8192 })
  createServiceCase(@Headers() h: H, @Body() body: unknown) {
    return this.run(h, (ctx) => this.service.createServiceCase(ctx, body));
  }

  @Get('service-cases') @Header('Cache-Control', 'no-store')
  listServiceCases(@Headers() h: H, @Query('customerId') customerId?: string, @Query('status') status?: string, @Query('limit') limit?: string) {
    return this.run(h, (ctx) => this.service.listServiceCases(ctx, {
      ...(customerId ? { customerId } : {}), ...(status ? { status } : {}), limit: this.limit(limit),
    }));
  }

  @Post('service-cases/:id/events') @HttpCode(200) @Header('Cache-Control', 'no-store') @RouteConfig({ bodyLimit: 4096 })
  applyServiceCaseEvent(@Headers() h: H, @Param('id') id: string, @Body() body: unknown) {
    return this.run(h, (ctx) => this.service.applyServiceCaseEvent(ctx, id, body));
  }

  @Get('forecast') @Header('Cache-Control', 'no-store')
  getForecast(@Headers() h: H, @Query('periodStartDate') periodStartDate?: string, @Query('periodEndDate') periodEndDate?: string) {
    return this.run(h, (ctx) => this.service.getScopedForecast(ctx, {
      ...(periodStartDate ? { periodStartDate } : {}), ...(periodEndDate ? { periodEndDate } : {}),
    }));
  }

  @Get('revenue-periods') @Header('Cache-Control', 'no-store')
  getRevenuePeriods(@Headers() h: H, @Query('asOfIso') asOfIso?: string) {
    return this.run(h, (ctx) => this.service.getRevenuePeriods(ctx, { ...(asOfIso ? { asOfIso } : {}) }));
  }

  @Get('attribution-conservation') @Header('Cache-Control', 'no-store')
  getAttributionConservation(@Headers() h: H, @Query('model') model?: string) {
    return this.run(h, (ctx) => this.service.getConservedAttribution(ctx, { ...(model ? { model } : {}) }));
  }

  @Post('pricing/evaluate') @HttpCode(200) @Header('Cache-Control', 'no-store') @RouteConfig({ bodyLimit: 4096 })
  evaluatePricing(@Headers() h: H, @Body() body: unknown) {
    return this.run(h, (ctx) => this.service.evaluatePricing(ctx, body));
  }

  @Post('reclaim/evaluate') @HttpCode(200) @Header('Cache-Control', 'no-store') @RouteConfig({ bodyLimit: 4096 })
  evaluateReclaim(@Headers() h: H, @Body() body: unknown) {
    return this.run(h, (ctx) => this.service.evaluateReclaimPolicy(ctx, body));
  }

  @Post('nurture/evaluate') @HttpCode(200) @Header('Cache-Control', 'no-store') @RouteConfig({ bodyLimit: 4096 })
  evaluateNurture(@Headers() h: H, @Body() body: unknown) {
    return this.run(h, (ctx) => this.service.evaluateNurturePolicy(ctx, body));
  }
}
