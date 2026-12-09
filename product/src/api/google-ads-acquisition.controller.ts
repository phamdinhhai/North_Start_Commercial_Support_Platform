import { Body, Controller, HttpException, Inject, Post, Headers } from '@nestjs/common';
import { AUTH_CONTEXT_RESOLVER, type AuthContextResolver } from '../ports/auth';
import { IntegrationError } from '../ports/integration';
import { SourceIntegrationError } from '../ports/source-observation';
import { SourceIntegrationService } from '../application/source-integration/source-integration.service';
import { GoogleAdsReportingApplicationService } from '../application/ads/google-ads-reporting-application';

const CUSTOMER_ID = /^\d{10}$/u;
const CAMPAIGN_ID = /^[1-9]\d{0,18}$/u;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/u;
const TIMEZONE = /^[A-Za-z0-9_+\-/]{1,64}$/u;
const CONTROL_CHARS = /[\x00-\x1f\x7f]/u;

function isIsoDay(value: unknown): value is string {
  if (typeof value !== 'string' || !ISO_DAY.test(value)) return false;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) && new Date(parsed).toISOString().slice(0, 10) === value;
}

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
          typeof value.connectionId !== 'string' || value.connectionId.length < 1 || value.connectionId.length > 256 ||
          CONTROL_CHARS.test(value.connectionId) ||
          typeof value.queryShape !== 'string' || value.queryShape.length < 1 || value.queryShape.length > 2048 ||
          CONTROL_CHARS.test(value.queryShape) ||
          !isIsoDay(value.periodStart) || !isIsoDay(value.periodEnd) || value.periodStart > value.periodEnd ||
          !isIanaTimezone(value.accountTimezone) ||
          !Array.isArray(value.campaignIds) || value.campaignIds.length !== 1 ||
          value.campaignIds.some(id => typeof id !== 'string' || !CAMPAIGN_ID.test(id))) {
        throw new HttpException({ code: 'INPUT_INVALID' }, 400);
      }
      const connection = await this.sources.connection(ctx, value.connectionId);
      if (connection.provider !== 'google-ads' || connection.route !== 'google-ads-reporting' ||
          connection.status !== 'active' || !CUSTOMER_ID.test(connection.pageId)) {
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
      if (error instanceof SourceIntegrationError || error instanceof IntegrationError) {
        throw new HttpException({ code: error.code }, error.status);
      }
      throw new HttpException({ code: 'ADS_ACQUISITION_UNAVAILABLE' }, 503);
    }
  }
}
