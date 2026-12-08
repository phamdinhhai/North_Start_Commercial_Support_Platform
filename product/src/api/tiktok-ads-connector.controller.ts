import { Body, Controller, Header, Headers, HttpException, Inject, Param, Post } from '@nestjs/common';
import { AUTH_CONTEXT_RESOLVER, type AuthContext, type AuthContextResolver } from '../ports/auth';
import {
  TIKTOK_ADS_CONNECTOR_SERVICE,
  TikTokAdsConnectorError,
  TikTokAdsConnectorService,
  type ConnectTikTokAdsInput,
  type RotateTikTokAdsInput,
  type SyncTikTokAdsInput,
  type TikTokAdsCampaignSyncResult,
  type TikTokAdsConnectionResult,
} from '../application/integration/tiktok-ads-connector.service';

const CONNECT_ALLOWED_KEYS = new Set(['advertiserId', 'accessToken', 'baseUrl']);
const ROTATE_ALLOWED_KEYS = new Set(['accessToken', 'baseUrl', 'expectedVersion']);
const SYNC_ALLOWED_KEYS = new Set(['limit']);

@Controller('integrations/connectors/tiktok-ads')
export class TikTokAdsConnectorController {
  constructor(
    @Inject(AUTH_CONTEXT_RESOLVER) private readonly auth: AuthContextResolver,
    @Inject(TIKTOK_ADS_CONNECTOR_SERVICE) private readonly connector: TikTokAdsConnectorService,
  ) {}

  @Post('connect')
  @Header('Cache-Control', 'no-store')
  async connect(
    @Headers() headers: Record<string, string | undefined>,
    @Body() body: unknown,
  ): Promise<TikTokAdsConnectionResult> {
    return this.execute(headers, async (ctx) => this.connector.validateAndConnect(ctx, this.parseConnectBody(body)));
  }

  @Post(':connectionId/rotate')
  @Header('Cache-Control', 'no-store')
  async rotate(
    @Headers() headers: Record<string, string | undefined>,
    @Param('connectionId') connectionId: string,
    @Body() body: unknown,
  ): Promise<TikTokAdsConnectionResult> {
    return this.execute(headers, async (ctx) => this.connector.rotateToken(ctx, connectionId, this.parseRotateBody(body)));
  }

  @Post(':connectionId/revoke')
  @Header('Cache-Control', 'no-store')
  async revoke(
    @Headers() headers: Record<string, string | undefined>,
    @Param('connectionId') connectionId: string,
  ): Promise<TikTokAdsConnectionResult> {
    return this.execute(headers, (ctx) => this.connector.revoke(ctx, connectionId));
  }

  @Post(':connectionId/sync')
  @Header('Cache-Control', 'no-store')
  async sync(
    @Headers() headers: Record<string, string | undefined>,
    @Param('connectionId') connectionId: string,
    @Body() body: unknown,
  ): Promise<TikTokAdsCampaignSyncResult> {
    return this.execute(headers, async (ctx) => this.connector.syncCampaigns(ctx, connectionId, this.parseSyncBody(body)));
  }

  private async execute<T>(headers: Record<string, string | undefined>, action: (ctx: AuthContext) => Promise<T>): Promise<T> {
    try {
      const ctx = this.auth.resolve({ headers });
      if (!ctx) throw new TikTokAdsConnectorError('UNAUTHORIZED', 401);
      if (ctx.isDemo || ctx.role !== 'admin') throw new TikTokAdsConnectorError('FORBIDDEN', 403);
      return await action(ctx);
    } catch (error) {
      if (error instanceof TikTokAdsConnectorError) {
        throw new HttpException({ code: error.code, message: error.message }, error.status);
      }
      throw new HttpException({ code: 'PROVIDER_UNAVAILABLE' }, 503);
    }
  }

  private assertObject(body: unknown, allowedKeys: Set<string>, allowEmpty = false): Record<string, unknown> {
    if (allowEmpty && (body === undefined || body === null)) return {};
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new TikTokAdsConnectorError('INPUT_INVALID', 400, 'Request body must be a JSON object');
    }
    const record = body as Record<string, unknown>;
    for (const key of Object.keys(record)) {
      if (!allowedKeys.has(key)) throw new TikTokAdsConnectorError('INPUT_INVALID', 400, `Unexpected field: ${key}`);
    }
    return record;
  }

  private parseConnectBody(body: unknown): ConnectTikTokAdsInput {
    const record = this.assertObject(body, CONNECT_ALLOWED_KEYS);
    if (typeof record.advertiserId !== 'string' || !record.advertiserId.trim()) {
      throw new TikTokAdsConnectorError('INPUT_INVALID', 400, 'advertiserId must be a non-empty string');
    }
    if (typeof record.accessToken !== 'string' || !record.accessToken.trim()) {
      throw new TikTokAdsConnectorError('INPUT_INVALID', 400, 'accessToken must be a non-empty string');
    }
    if (record.baseUrl !== undefined && typeof record.baseUrl !== 'string') {
      throw new TikTokAdsConnectorError('INPUT_INVALID', 400, 'baseUrl must be a string');
    }
    return {
      advertiserId: record.advertiserId,
      accessToken: record.accessToken,
      ...(record.baseUrl !== undefined ? { baseUrl: record.baseUrl } : {}),
    };
  }

  private parseRotateBody(body: unknown): RotateTikTokAdsInput {
    const record = this.assertObject(body, ROTATE_ALLOWED_KEYS);
    if (typeof record.accessToken !== 'string' || !record.accessToken.trim()) {
      throw new TikTokAdsConnectorError('INPUT_INVALID', 400, 'accessToken must be a non-empty string');
    }
    if (record.baseUrl !== undefined && typeof record.baseUrl !== 'string') {
      throw new TikTokAdsConnectorError('INPUT_INVALID', 400, 'baseUrl must be a string');
    }
    if (
      record.expectedVersion !== undefined &&
      (typeof record.expectedVersion !== 'number' || !Number.isSafeInteger(record.expectedVersion) || record.expectedVersion < 1)
    ) {
      throw new TikTokAdsConnectorError('INPUT_INVALID', 400, 'expectedVersion must be a positive integer');
    }
    return {
      accessToken: record.accessToken,
      ...(record.baseUrl !== undefined ? { baseUrl: record.baseUrl } : {}),
      ...(record.expectedVersion !== undefined ? { expectedVersion: record.expectedVersion } : {}),
    };
  }

  private parseSyncBody(body: unknown): SyncTikTokAdsInput {
    const record = this.assertObject(body, SYNC_ALLOWED_KEYS, true);
    if (
      record.limit !== undefined &&
      (typeof record.limit !== 'number' || !Number.isSafeInteger(record.limit) || record.limit < 1)
    ) {
      throw new TikTokAdsConnectorError('INPUT_INVALID', 400, 'limit must be a positive integer');
    }
    return { ...(record.limit !== undefined ? { limit: record.limit } : {}) };
  }
}
