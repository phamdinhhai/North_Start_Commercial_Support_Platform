import { Body, Controller, Header, Headers, HttpException, Inject, Param, Post } from '@nestjs/common';
import { AUTH_CONTEXT_RESOLVER, type AuthContext, type AuthContextResolver } from '../ports/auth';
import {
  GOOGLE_ADS_OAUTH_CONNECTOR_SERVICE,
  GoogleAdsOAuthConnectorError,
  GoogleAdsOAuthConnectorService,
  type ConnectGoogleAdsOAuthInput,
  type GoogleAdsOAuthCampaignSyncResult,
  type GoogleAdsOAuthConnectionResult,
  type RotateGoogleAdsOAuthInput,
  type SyncGoogleAdsOAuthInput,
} from '../application/integration/google-ads-oauth-connector.service';

const CONNECT_ALLOWED_KEYS = new Set(['customerId', 'loginCustomerId', 'developerToken', 'accessToken', 'baseUrl']);
const ROTATE_ALLOWED_KEYS = new Set(['accessToken', 'developerToken', 'loginCustomerId', 'baseUrl', 'expectedVersion']);
const SYNC_ALLOWED_KEYS = new Set(['limit']);

@Controller('integrations/connectors/google-ads-oauth')
export class GoogleAdsOAuthConnectorController {
  constructor(
    @Inject(AUTH_CONTEXT_RESOLVER) private readonly auth: AuthContextResolver,
    @Inject(GOOGLE_ADS_OAUTH_CONNECTOR_SERVICE) private readonly connector: GoogleAdsOAuthConnectorService,
  ) {}

  @Post('connect')
  @Header('Cache-Control', 'no-store')
  async connect(
    @Headers() headers: Record<string, string | undefined>,
    @Body() body: unknown,
  ): Promise<GoogleAdsOAuthConnectionResult> {
    return this.execute(headers, async (ctx) => this.connector.validateAndConnect(ctx, this.parseConnectBody(body)));
  }

  @Post(':connectionId/rotate')
  @Header('Cache-Control', 'no-store')
  async rotate(
    @Headers() headers: Record<string, string | undefined>,
    @Param('connectionId') connectionId: string,
    @Body() body: unknown,
  ): Promise<GoogleAdsOAuthConnectionResult> {
    return this.execute(headers, async (ctx) => this.connector.rotateToken(ctx, connectionId, this.parseRotateBody(body)));
  }

  @Post(':connectionId/revoke')
  @Header('Cache-Control', 'no-store')
  async revoke(
    @Headers() headers: Record<string, string | undefined>,
    @Param('connectionId') connectionId: string,
  ): Promise<GoogleAdsOAuthConnectionResult> {
    return this.execute(headers, (ctx) => this.connector.revoke(ctx, connectionId));
  }

  @Post(':connectionId/sync')
  @Header('Cache-Control', 'no-store')
  async sync(
    @Headers() headers: Record<string, string | undefined>,
    @Param('connectionId') connectionId: string,
    @Body() body: unknown,
  ): Promise<GoogleAdsOAuthCampaignSyncResult> {
    return this.execute(headers, async (ctx) => this.connector.syncCampaigns(ctx, connectionId, this.parseSyncBody(body)));
  }

  private async execute<T>(headers: Record<string, string | undefined>, action: (ctx: AuthContext) => Promise<T>): Promise<T> {
    try {
      const ctx = this.auth.resolve({ headers });
      if (!ctx) throw new GoogleAdsOAuthConnectorError('UNAUTHORIZED', 401);
      if (ctx.isDemo || ctx.role !== 'admin') throw new GoogleAdsOAuthConnectorError('FORBIDDEN', 403);
      return await action(ctx);
    } catch (error) {
      if (error instanceof GoogleAdsOAuthConnectorError) {
        throw new HttpException({ code: error.code, message: error.message }, error.status);
      }
      throw new HttpException({ code: 'PROVIDER_UNAVAILABLE' }, 503);
    }
  }

  private assertObject(body: unknown, allowedKeys: Set<string>, allowEmpty = false): Record<string, unknown> {
    if (allowEmpty && (body === undefined || body === null)) return {};
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new GoogleAdsOAuthConnectorError('INPUT_INVALID', 400, 'Request body must be a JSON object');
    }
    const record = body as Record<string, unknown>;
    for (const key of Object.keys(record)) {
      if (!allowedKeys.has(key)) throw new GoogleAdsOAuthConnectorError('INPUT_INVALID', 400, `Unexpected field: ${key}`);
    }
    return record;
  }

  private parseConnectBody(body: unknown): ConnectGoogleAdsOAuthInput {
    const record = this.assertObject(body, CONNECT_ALLOWED_KEYS);
    if (typeof record.customerId !== 'string' || !record.customerId.trim()) {
      throw new GoogleAdsOAuthConnectorError('INPUT_INVALID', 400, 'customerId must be a non-empty string');
    }
    if (typeof record.developerToken !== 'string' || !record.developerToken.trim()) {
      throw new GoogleAdsOAuthConnectorError('INPUT_INVALID', 400, 'developerToken must be a non-empty string');
    }
    if (typeof record.accessToken !== 'string' || !record.accessToken.trim()) {
      throw new GoogleAdsOAuthConnectorError('INPUT_INVALID', 400, 'accessToken must be a non-empty string');
    }
    if (record.loginCustomerId !== undefined && typeof record.loginCustomerId !== 'string') {
      throw new GoogleAdsOAuthConnectorError('INPUT_INVALID', 400, 'loginCustomerId must be a string');
    }
    if (record.baseUrl !== undefined && typeof record.baseUrl !== 'string') {
      throw new GoogleAdsOAuthConnectorError('INPUT_INVALID', 400, 'baseUrl must be a string');
    }
    return {
      customerId: record.customerId,
      developerToken: record.developerToken,
      accessToken: record.accessToken,
      ...(record.loginCustomerId !== undefined ? { loginCustomerId: record.loginCustomerId } : {}),
      ...(record.baseUrl !== undefined ? { baseUrl: record.baseUrl } : {}),
    };
  }

  private parseRotateBody(body: unknown): RotateGoogleAdsOAuthInput {
    const record = this.assertObject(body, ROTATE_ALLOWED_KEYS);
    if (typeof record.accessToken !== 'string' || !record.accessToken.trim()) {
      throw new GoogleAdsOAuthConnectorError('INPUT_INVALID', 400, 'accessToken must be a non-empty string');
    }
    if (record.developerToken !== undefined && typeof record.developerToken !== 'string') {
      throw new GoogleAdsOAuthConnectorError('INPUT_INVALID', 400, 'developerToken must be a string');
    }
    if (record.loginCustomerId !== undefined && typeof record.loginCustomerId !== 'string') {
      throw new GoogleAdsOAuthConnectorError('INPUT_INVALID', 400, 'loginCustomerId must be a string');
    }
    if (record.baseUrl !== undefined && typeof record.baseUrl !== 'string') {
      throw new GoogleAdsOAuthConnectorError('INPUT_INVALID', 400, 'baseUrl must be a string');
    }
    if (
      record.expectedVersion !== undefined &&
      (typeof record.expectedVersion !== 'number' || !Number.isSafeInteger(record.expectedVersion) || record.expectedVersion < 1)
    ) {
      throw new GoogleAdsOAuthConnectorError('INPUT_INVALID', 400, 'expectedVersion must be a positive integer');
    }
    return {
      accessToken: record.accessToken,
      ...(record.developerToken !== undefined ? { developerToken: record.developerToken } : {}),
      ...(record.loginCustomerId !== undefined ? { loginCustomerId: record.loginCustomerId } : {}),
      ...(record.baseUrl !== undefined ? { baseUrl: record.baseUrl } : {}),
      ...(record.expectedVersion !== undefined ? { expectedVersion: record.expectedVersion } : {}),
    };
  }

  private parseSyncBody(body: unknown): SyncGoogleAdsOAuthInput {
    const record = this.assertObject(body, SYNC_ALLOWED_KEYS, true);
    if (
      record.limit !== undefined &&
      (typeof record.limit !== 'number' || !Number.isSafeInteger(record.limit) || record.limit < 1)
    ) {
      throw new GoogleAdsOAuthConnectorError('INPUT_INVALID', 400, 'limit must be a positive integer');
    }
    return { ...(record.limit !== undefined ? { limit: record.limit } : {}) };
  }
}
