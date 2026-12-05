import { Body, Controller, HttpException, Inject, Post, Headers } from '@nestjs/common';
import { AUTH_CONTEXT_RESOLVER, type AuthContextResolver } from '../ports/auth';
import { SourceIntegrationError } from '../ports/source-observation';
import { SourceIntegrationService } from '../application/source-integration/source-integration.service';
import { GoogleAdsReportingApplicationService } from '../application/ads/google-ads-reporting-application';

@Controller('ads/reporting')
export class GoogleAdsAcquisitionController {
  constructor(
    @Inject(AUTH_CONTEXT_RESOLVER) private readonly auth: AuthContextResolver,
    private readonly sources: SourceIntegrationService,
    private readonly acquisition: GoogleAdsReportingApplicationService,
  ) {}

  @Post('acquire')
  async acquire(@Headers() headers: Record<string, string | undefined>, @Body() body: unknown) {
    try {
      const ctx = this.auth.resolve({ headers });
      if (!ctx || ctx.isDemo || ctx.role !== 'admin') throw new HttpException({ code: 'FORBIDDEN' }, 403);
      if (!body || typeof body !== 'object' || Array.isArray(body)) throw new HttpException({ code: 'INPUT_INVALID' }, 400);
      const value = body as Record<string, unknown>;
      const keys = Object.keys(value).sort().join(',');
      if (keys !== 'accountTimezone,campaignIds,connectionId,periodEnd,periodStart,queryShape' ||
          typeof value.connectionId !== 'string' || typeof value.accountTimezone !== 'string' ||
          typeof value.periodStart !== 'string' || typeof value.periodEnd !== 'string' || typeof value.queryShape !== 'string' ||
          !Array.isArray(value.campaignIds) || value.campaignIds.length < 1 || value.campaignIds.length > 100 ||
          value.campaignIds.some(id => typeof id !== 'string' || !/^\d{1,19}$/u.test(id)) ||
          !/^\d{4}-\d{2}-\d{2}$/u.test(value.periodStart) || !/^\d{4}-\d{2}-\d{2}$/u.test(value.periodEnd) ||
          !/^[A-Za-z0-9_+\-/]{1,64}$/u.test(value.accountTimezone) || value.queryShape.length < 1 || value.queryShape.length > 2048) {
        throw new HttpException({ code: 'INPUT_INVALID' }, 400);
      }
      const connection = await this.sources.connection(ctx, value.connectionId);
      if (connection.provider !== 'google-ads' || connection.route !== 'google-ads-reporting' || connection.status !== 'active') {
        throw new HttpException({ code: 'CONNECTION_NOT_ELIGIBLE' }, 403);
      }
      return await this.acquisition.acquire({
        actor: ctx,
        workspaceId: ctx.workspaceId,
        connectionId: value.connectionId,
        advertiserScope: connection.pageId,
        campaignIds: value.campaignIds,
        periodStart: value.periodStart,
        periodEnd: value.periodEnd,
        accountTimezone: value.accountTimezone,
        queryShape: value.queryShape,
      });
    } catch (error) {
      if (error instanceof HttpException) throw error;
      if (error instanceof SourceIntegrationError) throw new HttpException({ code: error.code }, error.status);
      throw new HttpException({ code: error instanceof Error ? error.message : 'ADS_ACQUISITION_UNAVAILABLE' }, 503);
    }
  }
}
