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
import { PilotDomainError } from '../ports/pilot-loop.types';
import {
  REVENUE_CONTINUITY_SERVICE,
  RevenueContinuityError,
} from '../ports/revenue-continuity';

const ALLOWED_ORDERS_QUERY_KEYS = new Set(['leadId']);
const ALLOWED_INTELLIGENCE_QUERY_KEYS = new Set(['window']);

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
      });
    });
  }

  @Post('orders')
  @HttpCode(201)
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 32_768 })
  createOrder(@Headers() headers: Record<string, string | undefined>, @Body() body: unknown) {
    return this.run(headers, (ctx) => this.revenue.createOrder(ctx, body));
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
    return this.run(headers, (ctx) => this.revenue.recordPaymentEvidence(ctx, orderId, body));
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
}
