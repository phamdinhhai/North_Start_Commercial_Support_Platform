import { Body, Controller, Headers, HttpException, Inject, Post } from '@nestjs/common';
import { AUTH_CONTEXT_RESOLVER, type AuthContextResolver } from '../ports/auth';
import { SourceIntegrationService } from '../application/source-integration/source-integration.service';
import { SourceIntegrationError } from '../ports/source-observation';
import { MetaAdsReportingApplicationService } from '../application/ads/meta-ads-reporting-application';
@Controller('ads/reporting')
export class MetaAdsAcquisitionController {
  constructor(@Inject(AUTH_CONTEXT_RESOLVER) private readonly auth: AuthContextResolver, private readonly sources: SourceIntegrationService, private readonly acquisition: MetaAdsReportingApplicationService) {}
  @Post('acquire-meta') async acquire(@Headers() headers: Record<string, string | undefined>, @Body() body: unknown) {
    try { const ctx = this.auth.resolve({ headers }); if (!ctx || ctx.isDemo || ctx.role !== 'admin') throw new HttpException({ code: 'FORBIDDEN' }, 403); if (!body || typeof body !== 'object' || Array.isArray(body)) throw new HttpException({ code: 'INPUT_INVALID' }, 400); const value = body as Record<string, unknown>;
      if (Object.keys(value).sort().join(',') !== 'accountTimezone,campaignId,connectionId,currency,periodEnd,periodStart' || typeof value.connectionId !== 'string' || typeof value.campaignId !== 'string' || !/^fixture-[1-9]\d{0,19}$/u.test(value.campaignId) || typeof value.currency !== 'string' || !/^[A-Z]{3}$/u.test(value.currency) || typeof value.accountTimezone !== 'string' || typeof value.periodStart !== 'string' || typeof value.periodEnd !== 'string' || !/^\d{4}-\d{2}-\d{2}$/u.test(value.periodStart) || !/^\d{4}-\d{2}-\d{2}$/u.test(value.periodEnd)) throw new HttpException({ code: 'INPUT_INVALID' }, 400);
      const connection = await this.sources.connection(ctx, value.connectionId); if (connection.provider !== 'meta-ads' || connection.route !== 'meta-ads-reporting' || connection.status !== 'active') throw new HttpException({ code: 'CONNECTION_NOT_ELIGIBLE' }, 403);
      return this.acquisition.acquire({ actor: ctx, workspaceId: ctx.workspaceId, connectionId: value.connectionId, advertiserScope: connection.pageId, campaignId: value.campaignId, periodStart: value.periodStart, periodEnd: value.periodEnd, accountTimezone: value.accountTimezone, currency: value.currency });
    } catch (error) { if (error instanceof HttpException) throw error; if (error instanceof SourceIntegrationError) throw new HttpException({ code: error.code }, error.status); throw new HttpException({ code: error instanceof Error ? error.message : 'ADS_ACQUISITION_UNAVAILABLE' }, 503); }
  }
}
