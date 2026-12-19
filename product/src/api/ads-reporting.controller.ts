import { adsObservationSummary } from '../application/assist/ads-observation-summary';
import { Controller, Get, Headers, HttpException, Inject, Query } from '@nestjs/common';
import { AUTH_CONTEXT_RESOLVER, type AuthContextResolver } from '../ports/auth';
import { ADS_REPORTING_STORE } from '../ports/ads-reporting-token';
import type { AdsReportingFilters, AdsReportingProvider, AdsReportingPageStore } from '../ports/ads-reporting';

function isIsoDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(value)) return false;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) && new Date(parsed).toISOString().slice(0, 10) === value;
}

@Controller('ads/reporting')
export class AdsReportingController {
  constructor(@Inject(AUTH_CONTEXT_RESOLVER) private readonly auth: AuthContextResolver, @Inject(ADS_REPORTING_STORE) private readonly store: AdsReportingPageStore) {}
  @Get()
  async list(@Headers() headers: Record<string, string | undefined>, @Query() query: Record<string, string | undefined>) {
    const ctx = this.auth.resolve({ headers });
    if (!ctx || ctx.isDemo || !['admin', 'manager', 'sales', 'viewer'].includes(ctx.role)) throw new HttpException({ code: 'FORBIDDEN' }, 403);
    const provider = query.provider as AdsReportingProvider | undefined;
    if (provider !== undefined && !['meta-ads', 'tiktok-ads', 'google-ads'].includes(provider)) throw new HttpException({ code: 'INPUT_INVALID' }, 400);
    if (query.periodStart !== undefined && !isIsoDay(query.periodStart)) throw new HttpException({ code: 'INPUT_INVALID' }, 400);
    if (query.periodEnd !== undefined && !isIsoDay(query.periodEnd)) throw new HttpException({ code: 'INPUT_INVALID' }, 400);
    if (query.periodStart !== undefined && query.periodEnd !== undefined && query.periodStart > query.periodEnd) {
      throw new HttpException({ code: 'INPUT_INVALID' }, 400);
    }
    const limit = query.limit === undefined ? 100 : Number(query.limit);
    if (query.limit !== undefined && (!/^\d+$/.test(query.limit) || limit < 1 || limit > 100)) {
      throw new HttpException({ code: 'INPUT_INVALID' }, 400);
    }
    const after = query.after;
    if (after !== undefined && !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu.test(after)) {
      throw new HttpException({ code: 'INPUT_INVALID' }, 400);
    }
    if ([query.advertiserScope, query.campaignSearch, query.parentEntityId].some(v => v !== undefined && typeof v !== 'string')) throw new HttpException({ code: 'INPUT_INVALID' }, 400);
    const advertiserScope = query.advertiserScope?.trim();
    const campaignSearch = query.campaignSearch?.trim();
    const parentEntityId = query.parentEntityId?.trim();
    const entityLevel = query.entityLevel?.trim() as AdsReportingFilters['entityLevel'] | undefined;
    if (entityLevel && !['account', 'campaign', 'ad_set', 'ad_group', 'ad'].includes(entityLevel)) throw new HttpException({ code: 'INPUT_INVALID' }, 400);
    if (advertiserScope && advertiserScope.length > 160) throw new HttpException({ code: 'INPUT_INVALID' }, 400);
    if (campaignSearch && campaignSearch.length > 160) throw new HttpException({ code: 'INPUT_INVALID' }, 400);
    if (parentEntityId && parentEntityId.length > 160) throw new HttpException({ code: 'INPUT_INVALID' }, 400);
    const filters = {
      ...(provider ? { provider } : {}),
      ...(query.periodStart ? { periodStart: query.periodStart } : {}),
      ...(query.periodEnd ? { periodEnd: query.periodEnd } : {}),
      ...(advertiserScope ? { advertiserScope } : {}),
      ...(campaignSearch ? { campaignSearch } : {}),
      ...(entityLevel ? { entityLevel } : {}),
      ...(parentEntityId ? { parentEntityId } : {}),
    };
    const page = await this.store.listPage(ctx.workspaceId, { ...filters, limit, ...(after ? { after } : {}) });
    const summary = query.summary === 'full' && !after ? await adsObservationSummary(this.store, ctx.workspaceId, filters) : undefined;
    return { ...page, ...(summary ? { summary } : {}), attribution: 'UNKNOWN', revenue: 'UNKNOWN' };
  }
}
