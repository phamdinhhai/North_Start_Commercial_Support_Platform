import { Controller, Get, Headers, HttpException, Inject, Query } from '@nestjs/common';
import { AUTH_CONTEXT_RESOLVER, type AuthContextResolver } from '../ports/auth';
import { ADS_REPORTING_STORE } from '../ports/ads-reporting-token';
import type { AdsReportingProvider, AdsReportingStore } from '../ports/ads-reporting';

@Controller('ads/reporting')
export class AdsReportingController {
  constructor(@Inject(AUTH_CONTEXT_RESOLVER) private readonly auth: AuthContextResolver, @Inject(ADS_REPORTING_STORE) private readonly store: AdsReportingStore) {}
  @Get()
  async list(@Headers() headers: Record<string, string | undefined>, @Query() query: Record<string, string | undefined>) {
    const ctx = this.auth.resolve({ headers });
    if (!ctx || ctx.isDemo || !['admin', 'manager', 'sales', 'viewer'].includes(ctx.role)) throw new HttpException({ code: 'FORBIDDEN' }, 403);
    const provider = query.provider as AdsReportingProvider | undefined;
    if (provider !== undefined && !['meta-ads', 'tiktok-ads', 'google-ads'].includes(provider)) throw new HttpException({ code: 'INPUT_INVALID' }, 400);
    if (query.periodStart !== undefined && !/^\d{4}-\d{2}-\d{2}$/u.test(query.periodStart)) throw new HttpException({ code: 'INPUT_INVALID' }, 400);
    if (query.periodEnd !== undefined && !/^\d{4}-\d{2}-\d{2}$/u.test(query.periodEnd)) throw new HttpException({ code: 'INPUT_INVALID' }, 400);
    return { items: await this.store.list(ctx.workspaceId, { ...(provider ? { provider } : {}), ...(query.periodStart ? { periodStart: query.periodStart } : {}), ...(query.periodEnd ? { periodEnd: query.periodEnd } : {}) }), attribution: 'UNKNOWN', revenue: 'UNKNOWN' };
  }
}
