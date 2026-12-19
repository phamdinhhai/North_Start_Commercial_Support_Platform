import { Controller, Get, Header, Headers, HttpException, Inject, Optional, Query } from '@nestjs/common';
import { DashboardSummaryService } from '../application/dashboard/dashboard-summary.service';
import { AUTH_CONTEXT_RESOLVER, type AuthContext, type AuthContextResolver } from '../ports/auth';
import {
  DashboardSummaryError,
  type DashboardClassification,
  type DashboardWindow,
} from '../ports/dashboard-summary';
import { CHANNEL_PERFORMANCE_READER, type ChannelPerformanceReaderPort } from '../ports/wave-b-product-read';

const ALLOWED_SUMMARY_KEYS = new Set(['classification', 'window']);

/**
 * Role-Scoped Command Center Dashboard HTTP Surface (`GET /v1/dashboard/summary`).
 *
 * Guardrails:
 * - Workspace and role come solely from server-verified `AUTH_CONTEXT_RESOLVER` (I-09, ADR-006).
 * - Query allowlist rejects forged `workspaceId`, `userId`, or `role` overrides with 400.
 * - `Cache-Control: no-store` on every response; sanitized error codes only.
 */
@Controller('dashboard')
export class DashboardSummaryController {
  constructor(
    @Inject(AUTH_CONTEXT_RESOLVER) private readonly auth: AuthContextResolver,
    @Inject(DashboardSummaryService) private readonly service: DashboardSummaryService,
    @Optional() @Inject(CHANNEL_PERFORMANCE_READER) private readonly channelPerformance?: ChannelPerformanceReaderPort | null,
  ) {}

  private async run<T>(
    headers: Record<string, string | undefined>,
    action: (ctx: AuthContext | null) => Promise<T>,
  ): Promise<T> {
    try {
      const ctx = this.auth.resolve({ headers });
      return await action(ctx);
    } catch (error) {
      if (error instanceof HttpException) throw error;
      if (error instanceof DashboardSummaryError) {
        throw new HttpException({ code: error.code }, error.status);
      }
      throw new HttpException({ code: 'DASHBOARD_UNAVAILABLE' }, 503);
    }
  }

  @Get('summary')
  @Header('Cache-Control', 'no-store')
  summary(
    @Headers() headers: Record<string, string | undefined>,
    @Query() query: Record<string, unknown>,
  ) {
    return this.run(headers, (ctx) => {
      for (const [key, value] of Object.entries(query)) {
        if (!ALLOWED_SUMMARY_KEYS.has(key) || typeof value !== 'string') {
          throw new DashboardSummaryError('INPUT_INVALID', 400);
        }
      }
      return this.service.getSummary(ctx, {
        ...(query.classification !== undefined
          ? { classification: query.classification as DashboardClassification }
          : {}),
        ...(query.window !== undefined ? { window: query.window as DashboardWindow } : {}),
      });
    });
  }

  @Get('channel-performance')
  @Header('Cache-Control', 'no-store')
  channelPerf(@Headers() headers: Record<string, string | undefined>) {
    return this.run(headers, async (ctx) => {
      if (!ctx || ctx.isDemo || (ctx.role !== 'admin' && ctx.role !== 'manager')) {
        throw new DashboardSummaryError('FORBIDDEN', 403);
      }
      if (!this.channelPerformance) {
        return { pageStatistics: [], staffPerformance: [], completeness: 'UNKNOWN' as const };
      }
      return this.channelPerformance.readChannelPerformance(ctx);
    });
  }
}
