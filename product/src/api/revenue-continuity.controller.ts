import {
  Body,
  Controller,
  Get,
  Header,
  Headers,
  HttpCode,
  HttpException,
  HttpStatus,
  Inject,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { RouteConfig } from '@nestjs/platform-fastify';
import { RevenueContinuityService } from '../application/revenue/revenue-continuity.service';
import { AUTH_CONTEXT_RESOLVER, type AuthContext, type AuthContextResolver } from '../ports/auth';
import { ExactAttributionError } from '../domain/revenue/exact-attribution-contract';
import { PilotDomainError } from '../ports/pilot-loop.types';
import {
  MARKETING_ATTRIBUTION_CONTINUITY_READER,
  REVENUE_CONTINUITY_SERVICE,
  RevenueContinuityError,
  type MarketingAttributionContinuityPort,
} from '../ports/revenue-continuity';
import { Optional } from '@nestjs/common';

const ALLOWED_ORDERS_QUERY_KEYS = new Set(['leadId', 'customerId']);
const ALLOWED_QUOTES_QUERY_KEYS = new Set(['customerId', 'leadId']);
const ALLOWED_INTELLIGENCE_QUERY_KEYS = new Set(['window']);

function extractIdempotencyKeyHeader(headers: Record<string, string | undefined>): string | undefined {
  const raw = headers['idempotency-key'] ?? headers['Idempotency-Key'];
  return typeof raw === 'string' && raw.trim() ? raw.trim() : undefined;
}

function toHttpException(err: unknown): HttpException {
  if (err instanceof HttpException) return err;
  if (err instanceof RevenueContinuityError) {
    const body = {
      code: err.code,
      message: err.message,
      ...(err.details ? { details: err.details } : {}),
    };
    return new HttpException(body, err.status);
  }
  if (err instanceof ExactAttributionError) {
    return new HttpException({ code: err.code, message: err.message }, err.status);
  }
  if (err instanceof PilotDomainError) {
    const body = {
      code: err.code,
      message: err.message,
      ...(err.details ? { details: err.details } : {}),
    };
    return new HttpException(body, err.status);
  }
  return new HttpException(
    { code: 'INTERNAL', message: 'internal server error' },
    HttpStatus.INTERNAL_SERVER_ERROR,
  );
}

/**
 * Closed-Loop Revenue Continuity, Order/Payment Evidence & Multi-Model Attribution API (`/v1/revenue/...`).
 *
 * Guardrails:
 * - Workspace & actor come strictly from server-verified AuthContext (I-09).
 * - Lead-scoped RBAC enforced via PilotLoopService + LeadAccessPolicy on orders & payment recording.
 * - Corroboration & Revenue Intelligence restricted strictly to `admin` and `manager`.
 * - Verified revenue counts ONLY corroborated payments minus corroborated refunds (I-08, ADR-008).
 * - `Cache-Control: no-store` on every response; sanitized machine-readable error envelopes.
 */
@Controller('revenue')
export class RevenueContinuityController {
  constructor(
    @Inject(AUTH_CONTEXT_RESOLVER) private readonly auth: AuthContextResolver,
    @Inject(REVENUE_CONTINUITY_SERVICE) private readonly revenue: RevenueContinuityService,
    @Optional() @Inject(MARKETING_ATTRIBUTION_CONTINUITY_READER) private readonly continuityReader?: MarketingAttributionContinuityPort,
  ) {}

  private async run<T>(
    headers: Record<string, string | undefined>,
    action: (ctx: AuthContext | null) => Promise<T>,
  ): Promise<T> {
    try {
      const ctx = this.auth.resolve({ headers });
      return await action(ctx);
    } catch (err) {
      throw toHttpException(err);
    }
  }

  @Get('orders')
  @Header('Cache-Control', 'no-store')
  listOrders(
    @Headers() headers: Record<string, string | undefined>,
    @Query() query: Record<string, unknown> = {},
  ) {
    return this.run(headers, (ctx) => {
      for (const [key, value] of Object.entries(query)) {
        if (!ALLOWED_ORDERS_QUERY_KEYS.has(key) || typeof value !== 'string') {
          throw new RevenueContinuityError('INPUT_INVALID', 400, `Unsupported query parameter: ${key}`);
        }
      }
      return this.revenue.listOrders(ctx, {
        ...(typeof query.leadId === 'string' && query.leadId.trim() ? { leadId: query.leadId } : {}),
        ...(typeof query.customerId === 'string' && query.customerId.trim() ? { customerId: query.customerId } : {}),
      });
    });
  }

  @Post('orders')
  @HttpCode(201)
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 65_536 })
  createOrder(@Headers() headers: Record<string, string | undefined>, @Body() body: unknown) {
    return this.run(headers, (ctx) =>
      this.revenue.createOrder(ctx, body, { idempotencyKey: extractIdempotencyKeyHeader(headers) }),
    );
  }

  @Post('orders/:orderId/payments')
  @HttpCode(201)
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 32_768 })
  recordPayment(
    @Headers() headers: Record<string, string | undefined>,
    @Param('orderId') orderId: string,
    @Body() body: unknown,
  ) {
    return this.run(headers, (ctx) =>
      this.revenue.recordPaymentEvidence(ctx, orderId, body, { idempotencyKey: extractIdempotencyKeyHeader(headers) }),
    );
  }

  @Get('quotes')
  @Header('Cache-Control', 'no-store')
  listQuotes(
    @Headers() headers: Record<string, string | undefined>,
    @Query() query: Record<string, unknown> = {},
  ) {
    return this.run(headers, (ctx) => {
      for (const [key, value] of Object.entries(query)) {
        if (!ALLOWED_QUOTES_QUERY_KEYS.has(key) || typeof value !== 'string') {
          throw new RevenueContinuityError('INPUT_INVALID', 400, `Unsupported query parameter: ${key}`);
        }
      }
      return this.revenue.listQuotes(ctx, {
        ...(typeof query.customerId === 'string' && query.customerId.trim() ? { customerId: query.customerId } : {}),
        ...(typeof query.leadId === 'string' && query.leadId.trim() ? { leadId: query.leadId } : {}),
      });
    });
  }

  @Post('quotes')
  @HttpCode(201)
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 65_536 })
  createQuote(@Headers() headers: Record<string, string | undefined>, @Body() body: unknown) {
    return this.run(headers, (ctx) => this.revenue.createQuote(ctx, body));
  }

  @Post('quotes/:quoteId/issue')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  issueQuote(@Headers() headers: Record<string, string | undefined>, @Param('quoteId') quoteId: string) {
    return this.run(headers, (ctx) => this.revenue.issueQuote(ctx, quoteId));
  }

  @Post('quotes/:quoteId/accept')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  acceptQuote(@Headers() headers: Record<string, string | undefined>, @Param('quoteId') quoteId: string) {
    return this.run(headers, (ctx) => this.revenue.acceptQuote(ctx, quoteId));
  }

  @Post('quotes/:quoteId/convert-to-order')
  @HttpCode(201)
  @Header('Cache-Control', 'no-store')
  convertQuoteToOrder(@Headers() headers: Record<string, string | undefined>, @Param('quoteId') quoteId: string) {
    return this.run(headers, (ctx) => this.revenue.convertQuoteToOrder(ctx, quoteId));
  }

  @Post('payments/:paymentId/corroborate')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 16_384 })
  corroboratePayment(
    @Headers() headers: Record<string, string | undefined>,
    @Param('paymentId') paymentId: string,
    @Body() body: unknown,
  ) {
    return this.run(headers, (ctx) => this.revenue.corroboratePaymentEvidence(ctx, paymentId, body));
  }

  @Get('intelligence')
  @Header('Cache-Control', 'no-store')
  getIntelligence(
    @Headers() headers: Record<string, string | undefined>,
    @Query() query: Record<string, unknown> = {},
  ) {
    return this.run(headers, (ctx) => {
      for (const [key, value] of Object.entries(query)) {
        if (!ALLOWED_INTELLIGENCE_QUERY_KEYS.has(key) || typeof value !== 'string') {
          throw new RevenueContinuityError('INPUT_INVALID', 400, `Unsupported query parameter: ${key}`);
        }
      }
      return this.revenue.getRevenueIntelligence(ctx, {
        ...(typeof query.window === 'string' ? { window: query.window } : {}),
      });
    });
  }

  @Get('attribution')
  @Header('Cache-Control', 'no-store')
  getExactAttribution(@Headers() headers: Record<string, string | undefined>) {
    return this.run(headers, (ctx) => this.revenue.getExactAttributionSnapshot(ctx));
  }

  @Post('attribution/recompute')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 65_536 })
  recomputeExactAttribution(
    @Headers() headers: Record<string, string | undefined>,
    @Body() body: unknown,
  ) {
    return this.run(headers, (ctx) => this.revenue.recomputeExactAttribution(ctx, body));
  }

  @Get('marketing-continuity')
  @Header('Cache-Control', 'no-store')
  getMarketingContinuity(
    @Headers() headers: Record<string, string | undefined>,
    @Query('window') rawWindow?: string,
  ) {
    return this.run(headers, async (ctx) => {
      if (!ctx?.workspaceId || !ctx.userId) throw new HttpException({ code: 'UNAUTHORIZED' }, 401);
      if (ctx.isDemo || (ctx.role !== 'admin' && ctx.role !== 'manager' && ctx.role !== 'viewer')) {
        throw new RevenueContinuityError('FORBIDDEN', 403, 'Insufficient permissions');
      }
      const win: '7d' | '30d' | 'all' = rawWindow === '7d' || rawWindow === '30d' ? rawWindow : 'all';
      if (!this.continuityReader) throw new HttpException({ code: 'CONTINUITY_READER_UNAVAILABLE' }, 503);
      return this.continuityReader.query(ctx.workspaceId, win);
    });
  }
}
