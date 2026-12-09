import { Body, Controller, Header, Headers, HttpException, Inject, Param, Post } from '@nestjs/common';
import { AUTH_CONTEXT_RESOLVER, type AuthContext, type AuthContextResolver } from '../ports/auth';
import {
  META_LEAD_ADS_CONNECTOR_SERVICE,
  MetaLeadAdsConnectorError,
  MetaLeadAdsConnectorService,
  type ConnectMetaLeadAdsInput,
  type MetaLeadAdsConnectionResult,
  type MetaLeadAdsSyncResult,
  type RotateMetaLeadAdsInput,
  type SyncMetaLeadAdsInput,
} from '../application/integration/meta-lead-ads-connector.service';

const CONNECT_ALLOWED_KEYS = new Set(['pageId', 'pageAccessToken', 'baseUrl']);
const ROTATE_ALLOWED_KEYS = new Set(['pageAccessToken', 'baseUrl', 'expectedVersion']);
const SYNC_ALLOWED_KEYS = new Set(['limit']);

@Controller('integrations/connectors/meta-lead-ads')
export class MetaLeadAdsConnectorController {
  constructor(
    @Inject(AUTH_CONTEXT_RESOLVER) private readonly auth: AuthContextResolver,
    @Inject(META_LEAD_ADS_CONNECTOR_SERVICE) private readonly connector: MetaLeadAdsConnectorService,
  ) {}

  @Post('connect')
  @Header('Cache-Control', 'no-store')
  async connect(
    @Headers() headers: Record<string, string | undefined>,
    @Body() body: unknown,
  ): Promise<MetaLeadAdsConnectionResult> {
    return this.execute(headers, async (ctx) => this.connector.validateAndConnect(ctx, this.parseConnectBody(body)));
  }

  @Post(':connectionId/rotate')
  @Header('Cache-Control', 'no-store')
  async rotate(
    @Headers() headers: Record<string, string | undefined>,
    @Param('connectionId') connectionId: string,
    @Body() body: unknown,
  ): Promise<MetaLeadAdsConnectionResult> {
    return this.execute(headers, async (ctx) => this.connector.rotateToken(ctx, connectionId, this.parseRotateBody(body)));
  }

  @Post(':connectionId/revoke')
  @Header('Cache-Control', 'no-store')
  async revoke(
    @Headers() headers: Record<string, string | undefined>,
    @Param('connectionId') connectionId: string,
  ): Promise<MetaLeadAdsConnectionResult> {
    return this.execute(headers, (ctx) => this.connector.revoke(ctx, connectionId));
  }

  @Post(':connectionId/sync')
  @Header('Cache-Control', 'no-store')
  async sync(
    @Headers() headers: Record<string, string | undefined>,
    @Param('connectionId') connectionId: string,
    @Body() body: unknown,
  ): Promise<MetaLeadAdsSyncResult> {
    return this.execute(headers, async (ctx) => this.connector.syncConversations(ctx, connectionId, this.parseSyncBody(body)));
  }

  private async execute<T>(headers: Record<string, string | undefined>, action: (ctx: AuthContext) => Promise<T>): Promise<T> {
    try {
      const ctx = this.auth.resolve({ headers });
      if (!ctx) throw new MetaLeadAdsConnectorError('UNAUTHORIZED', 401);
      if (ctx.isDemo || ctx.role !== 'admin') throw new MetaLeadAdsConnectorError('FORBIDDEN', 403);
      return await action(ctx);
    } catch (error) {
      if (error instanceof MetaLeadAdsConnectorError) {
        throw new HttpException({ code: error.code, message: error.message }, error.status);
      }
      throw new HttpException({ code: 'PROVIDER_UNAVAILABLE' }, 503);
    }
  }

  private assertObject(body: unknown, allowedKeys: Set<string>, allowEmpty = false): Record<string, unknown> {
    if (allowEmpty && (body === undefined || body === null)) return {};
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new MetaLeadAdsConnectorError('INPUT_INVALID', 400, 'Request body must be a JSON object');
    }
    const record = body as Record<string, unknown>;
    for (const key of Object.keys(record)) {
      if (!allowedKeys.has(key)) throw new MetaLeadAdsConnectorError('INPUT_INVALID', 400, `Unexpected field: ${key}`);
    }
    return record;
  }

  private parseConnectBody(body: unknown): ConnectMetaLeadAdsInput {
    const record = this.assertObject(body, CONNECT_ALLOWED_KEYS);
    if (typeof record.pageId !== 'string' || !record.pageId.trim()) {
      throw new MetaLeadAdsConnectorError('INPUT_INVALID', 400, 'pageId must be a non-empty string');
    }
    if (typeof record.pageAccessToken !== 'string' || !record.pageAccessToken.trim()) {
      throw new MetaLeadAdsConnectorError('INPUT_INVALID', 400, 'pageAccessToken must be a non-empty string');
    }
    if (record.baseUrl !== undefined && typeof record.baseUrl !== 'string') {
      throw new MetaLeadAdsConnectorError('INPUT_INVALID', 400, 'baseUrl must be a string');
    }
    return {
      pageId: record.pageId,
      pageAccessToken: record.pageAccessToken,
      ...(record.baseUrl !== undefined ? { baseUrl: record.baseUrl } : {}),
    };
  }

  private parseRotateBody(body: unknown): RotateMetaLeadAdsInput {
    const record = this.assertObject(body, ROTATE_ALLOWED_KEYS);
    if (typeof record.pageAccessToken !== 'string' || !record.pageAccessToken.trim()) {
      throw new MetaLeadAdsConnectorError('INPUT_INVALID', 400, 'pageAccessToken must be a non-empty string');
    }
    if (record.baseUrl !== undefined && typeof record.baseUrl !== 'string') {
      throw new MetaLeadAdsConnectorError('INPUT_INVALID', 400, 'baseUrl must be a string');
    }
    if (
      record.expectedVersion !== undefined &&
      (typeof record.expectedVersion !== 'number' || !Number.isSafeInteger(record.expectedVersion) || record.expectedVersion < 1)
    ) {
      throw new MetaLeadAdsConnectorError('INPUT_INVALID', 400, 'expectedVersion must be a positive integer');
    }
    return {
      pageAccessToken: record.pageAccessToken,
      ...(record.baseUrl !== undefined ? { baseUrl: record.baseUrl } : {}),
      ...(record.expectedVersion !== undefined ? { expectedVersion: record.expectedVersion } : {}),
    };
  }

  private parseSyncBody(body: unknown): SyncMetaLeadAdsInput {
    const record = this.assertObject(body, SYNC_ALLOWED_KEYS, true);
    if (
      record.limit !== undefined &&
      (typeof record.limit !== 'number' || !Number.isSafeInteger(record.limit) || record.limit < 1)
    ) {
      throw new MetaLeadAdsConnectorError('INPUT_INVALID', 400, 'limit must be a positive integer');
    }
    return { ...(record.limit !== undefined ? { limit: record.limit } : {}) };
  }
}
