import { adsObservationSummary } from '../application/assist/ads-observation-summary';
import { Controller, Get, Headers, HttpException, Inject, Query } from '@nestjs/common';
import { AUTH_CONTEXT_RESOLVER, type AuthContextResolver } from '../ports/auth';
import { ADS_REPORTING_STORE } from '../ports/ads-reporting-token';
import type {
  AdsDataOriginFilter,
  AdsReportingEntitiesSortBy,
  AdsReportingFilters,
  AdsReportingPageStore,
  AdsReportingProvider,
} from '../ports/ads-reporting';

const VALID_PROVIDERS = new Set(['meta-ads', 'tiktok-ads', 'google-ads']);
const VALID_ENTITY_LEVELS = new Set(['account', 'campaign', 'ad_set', 'ad_group', 'adgroup', 'ad']);
const VALID_DATA_ORIGINS = new Set(['live', 'synthetic', 'imported', 'unknown', 'all']);
const VALID_SORT_BY = new Set(['spend', 'impressions', 'clicks', 'leads', 'periodEnd']);
const VALID_SORT_DIR = new Set(['asc', 'desc']);
const CURRENCY_RE = /^[A-Za-z]{3}$/u;

function isIsoDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(value)) return false;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) && new Date(parsed).toISOString().slice(0, 10) === value;
}

function parseSharedFilters(query: Record<string, string | undefined>): AdsReportingFilters {
  const provider = query.provider as AdsReportingProvider | undefined;
  if (provider !== undefined && !VALID_PROVIDERS.has(provider)) throw new HttpException({ code: 'INPUT_INVALID' }, 400);
  if (query.periodStart !== undefined && !isIsoDay(query.periodStart)) throw new HttpException({ code: 'INPUT_INVALID' }, 400);
  if (query.periodEnd !== undefined && !isIsoDay(query.periodEnd)) throw new HttpException({ code: 'INPUT_INVALID' }, 400);
  if (query.periodStart !== undefined && query.periodEnd !== undefined && query.periodStart > query.periodEnd) {
    throw new HttpException({ code: 'INPUT_INVALID' }, 400);
  }
  if ([query.advertiserScope, query.campaignSearch, query.parentEntityId].some(v => v !== undefined && typeof v !== 'string')) {
    throw new HttpException({ code: 'INPUT_INVALID' }, 400);
  }
  const advertiserScope = query.advertiserScope?.trim();
  const campaignSearch = query.campaignSearch?.trim();
  const parentEntityId = query.parentEntityId?.trim();
  const entityLevel = query.entityLevel?.trim() as AdsReportingFilters['entityLevel'] | undefined;
  if (entityLevel && !VALID_ENTITY_LEVELS.has(entityLevel)) throw new HttpException({ code: 'INPUT_INVALID' }, 400);
  const dataOrigin = query.dataOrigin?.trim() as AdsDataOriginFilter | undefined;
  if (dataOrigin && !VALID_DATA_ORIGINS.has(dataOrigin)) throw new HttpException({ code: 'INPUT_INVALID' }, 400);
  if (advertiserScope && advertiserScope.length > 160) throw new HttpException({ code: 'INPUT_INVALID' }, 400);
  if (campaignSearch && campaignSearch.length > 160) throw new HttpException({ code: 'INPUT_INVALID' }, 400);
  if (parentEntityId && parentEntityId.length > 160) throw new HttpException({ code: 'INPUT_INVALID' }, 400);
  return {
    ...(provider ? { provider } : {}),
    ...(query.periodStart ? { periodStart: query.periodStart } : {}),
    ...(query.periodEnd ? { periodEnd: query.periodEnd } : {}),
    ...(advertiserScope ? { advertiserScope } : {}),
    ...(campaignSearch ? { campaignSearch } : {}),
    ...(entityLevel ? { entityLevel } : {}),
    ...(parentEntityId ? { parentEntityId } : {}),
    ...(dataOrigin ? { dataOrigin } : {}),
  };
}

@Controller('ads/reporting')
export class AdsReportingController {
  constructor(
    @Inject(AUTH_CONTEXT_RESOLVER) private readonly auth: AuthContextResolver,
    @Inject(ADS_REPORTING_STORE) private readonly store: AdsReportingPageStore,
  ) {}

  private requireContext(headers: Record<string, string | undefined>) {
    const ctx = this.auth.resolve({ headers });
    if (!ctx || ctx.isDemo || !['admin', 'manager', 'sales', 'viewer'].includes(ctx.role)) {
      throw new HttpException({ code: 'FORBIDDEN' }, 403);
    }
    return ctx;
  }

  @Get()
  async list(@Headers() headers: Record<string, string | undefined>, @Query() query: Record<string, string | undefined>) {
    const ctx = this.requireContext(headers);
    const limit = query.limit === undefined ? 100 : Number(query.limit);
    if (query.limit !== undefined && (!/^\d+$/.test(query.limit) || limit < 1 || limit > 100)) {
      throw new HttpException({ code: 'INPUT_INVALID' }, 400);
    }
    const after = query.after;
    if (after !== undefined && !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu.test(after)) {
      throw new HttpException({ code: 'INPUT_INVALID' }, 400);
    }
    const filters = parseSharedFilters(query);
    const page = await this.store.listPage(ctx.workspaceId, { ...filters, limit, ...(after ? { after } : {}) });
    const summary = query.summary === 'full' && !after ? await adsObservationSummary(this.store, ctx.workspaceId, filters) : undefined;
    return { ...page, ...(summary ? { summary } : {}), attribution: 'UNKNOWN', revenue: 'UNKNOWN' };
  }

  @Get('entities')
  async listEntities(@Headers() headers: Record<string, string | undefined>, @Query() query: Record<string, string | undefined>) {
    const ctx = this.requireContext(headers);
    const filters = parseSharedFilters(query);
    const limit = query.limit === undefined ? 50 : Number(query.limit);
    if (query.limit !== undefined && (!/^\d+$/.test(query.limit) || limit < 1 || limit > 100)) {
      throw new HttpException({ code: 'INPUT_INVALID' }, 400);
    }
    const offset = query.offset === undefined ? 0 : Number(query.offset);
    if (query.offset !== undefined && (!/^\d+$/.test(query.offset) || offset < 0 || offset > 1_000_000)) {
      throw new HttpException({ code: 'INPUT_INVALID' }, 400);
    }
    const currency = query.currency?.trim();
    if (currency !== undefined && currency !== '' && !CURRENCY_RE.test(currency)) {
      throw new HttpException({ code: 'INPUT_INVALID' }, 400);
    }
    const timezone = query.timezone?.trim();
    if (timezone && timezone.length > 64) throw new HttpException({ code: 'INPUT_INVALID' }, 400);
    const queryShape = query.queryShape?.trim();
    if (queryShape && queryShape.length > 128) throw new HttpException({ code: 'INPUT_INVALID' }, 400);
    const sortBy = query.sortBy?.trim() as AdsReportingEntitiesSortBy | undefined;
    if (sortBy && !VALID_SORT_BY.has(sortBy)) throw new HttpException({ code: 'INPUT_INVALID' }, 400);
    const sortDir = query.sortDir?.trim() as 'asc' | 'desc' | undefined;
    if (sortDir && !VALID_SORT_DIR.has(sortDir)) throw new HttpException({ code: 'INPUT_INVALID' }, 400);

    if (typeof this.store.listEntitiesPage !== 'function') {
      throw new HttpException({ code: 'ENTITIES_NOT_SUPPORTED' }, 501);
    }
    return this.store.listEntitiesPage(ctx.workspaceId, {
      ...filters,
      entityLevel: filters.entityLevel ?? 'campaign',
      dataOrigin: filters.dataOrigin ?? 'all',
      ...(currency ? { currency: currency.toUpperCase() } : {}),
      ...(timezone ? { timezone } : {}),
      ...(queryShape ? { queryShape } : {}),
      ...(sortBy ? { sortBy } : {}),
      ...(sortDir ? { sortDir } : {}),
      limit,
      offset,
    });
  }
}
