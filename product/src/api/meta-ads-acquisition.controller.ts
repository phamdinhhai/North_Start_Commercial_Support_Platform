import { Body, Controller, Headers, HttpException, Inject, Post } from '@nestjs/common';
import { AUTH_CONTEXT_RESOLVER, type AuthContextResolver } from '../ports/auth';
import { IntegrationError } from '../ports/integration';
import { SourceIntegrationService } from '../application/source-integration/source-integration.service';
import { SourceIntegrationError } from '../ports/source-observation';
import { MetaAdsReportingApplicationService } from '../application/ads/meta-ads-reporting-application';

const validCalendarDate = (value: string): boolean =>
  /^\d{4}-\d{2}-\d{2}$/u.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;

const TIMEZONE = /^[A-Za-z0-9_+\-/]{1,64}$/u;

function isIanaTimezone(value: unknown): value is string {
  if (typeof value !== 'string' || !TIMEZONE.test(value)) return false;
  try {
    new Intl.DateTimeFormat('en', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

@Controller('ads/reporting')
export class MetaAdsAcquisitionController {
  constructor(
    @Inject(AUTH_CONTEXT_RESOLVER) private readonly auth: AuthContextResolver,
    private readonly sources: SourceIntegrationService,
    private readonly acquisition: MetaAdsReportingApplicationService,
  ) {}

  @Post('acquire-meta')
  async acquire(@Headers() headers: Record<string, string | undefined>, @Body() body: unknown) {
    try {
      const ctx = this.auth.resolve({ headers });
      if (!ctx || ctx.isDemo || ctx.role !== 'admin') throw new HttpException({ code: 'FORBIDDEN' }, 403);
      if (!body || typeof body !== 'object' || Array.isArray(body)) throw new HttpException({ code: 'INPUT_INVALID' }, 400);
      const value = body as Record<string, unknown>;
      if (Object.keys(value).sort().join(',') !== 'accountTimezone,campaignId,connectionId,currency,periodEnd,periodStart' ||
          typeof value.connectionId !== 'string' || !value.connectionId || value.connectionId.length > 256 ||
          typeof value.campaignId !== 'string' || !/^fixture-[1-9]\d{0,19}$/u.test(value.campaignId) ||
          typeof value.currency !== 'string' || !/^[A-Z]{3}$/u.test(value.currency) ||
          !isIanaTimezone(value.accountTimezone) ||
          typeof value.periodStart !== 'string' || typeof value.periodEnd !== 'string' ||
          !validCalendarDate(value.periodStart) || !validCalendarDate(value.periodEnd) || value.periodStart > value.periodEnd) {
        throw new HttpException({ code: 'INPUT_INVALID' }, 400);
      }
      const connection = await this.sources.connection(ctx, value.connectionId);
      if (connection.provider !== 'meta-ads' || connection.route !== 'meta-ads-reporting' || connection.status !== 'active' ||
          !/^act_[1-9]\d{0,19}$/u.test(connection.pageId)) {
        throw new HttpException({ code: 'CONNECTION_NOT_ELIGIBLE' }, 403);
      }
      return await this.acquisition.acquire({
        actor: ctx,
        workspaceId: ctx.workspaceId,
        connectionId: value.connectionId,
        advertiserScope: connection.pageId,
        campaignId: value.campaignId,
        periodStart: value.periodStart,
        periodEnd: value.periodEnd,
        accountTimezone: value.accountTimezone,
        currency: value.currency,
      });
    } catch (error) {
      if (error instanceof HttpException) throw error;
      if (error instanceof SourceIntegrationError || error instanceof IntegrationError) {
        throw new HttpException({ code: error.code }, error.status);
      }
      throw new HttpException({ code: 'ADS_ACQUISITION_UNAVAILABLE' }, 503);
    }
  }
}
