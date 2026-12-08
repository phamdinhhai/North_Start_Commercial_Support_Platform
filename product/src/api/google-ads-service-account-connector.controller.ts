import { Body, Controller, Header, Headers, HttpException, Inject, Param, Post } from '@nestjs/common';
import { AUTH_CONTEXT_RESOLVER, type AuthContext, type AuthContextResolver } from '../ports/auth';
import {
  GOOGLE_ADS_SA_CONNECTOR_SERVICE,
  GoogleAdsServiceAccountConnectorError,
  GoogleAdsServiceAccountConnectorService,
  type ConnectGoogleAdsServiceAccountInput,
  type GoogleAdsServiceAccountConnectionResult,
  type GoogleAdsServiceAccountSyncResult,
  type RotateGoogleAdsServiceAccountInput,
  type SyncGoogleAdsServiceAccountInput,
} from '../application/integration/google-ads-service-account-connector.service';

const CONNECT_ALLOWED_KEYS = new Set(['customerId', 'clientEmail', 'projectId', 'privateKeyPem', 'baseUrl']);
const ROTATE_ALLOWED_KEYS = new Set(['privateKeyPem', 'clientEmail', 'projectId', 'baseUrl', 'expectedVersion']);
const SYNC_ALLOWED_KEYS = new Set(['limit']);

@Controller('integrations/connectors/google-ads-sa')
export class GoogleAdsServiceAccountConnectorController {
  constructor(
    @Inject(AUTH_CONTEXT_RESOLVER) private readonly auth: AuthContextResolver,
    @Inject(GOOGLE_ADS_SA_CONNECTOR_SERVICE) private readonly connector: GoogleAdsServiceAccountConnectorService,
  ) {}

  @Post('connect')
  @Header('Cache-Control', 'no-store')
  async connect(
    @Headers() headers: Record<string, string | undefined>,
    @Body() body: unknown,
  ): Promise<GoogleAdsServiceAccountConnectionResult> {
    return this.execute(headers, async (ctx) => this.connector.validateAndConnect(ctx, this.parseConnectBody(body)));
  }

  @Post(':connectionId/rotate')
  @Header('Cache-Control', 'no-store')
  async rotate(
    @Headers() headers: Record<string, string | undefined>,
    @Param('connectionId') connectionId: string,
    @Body() body: unknown,
  ): Promise<GoogleAdsServiceAccountConnectionResult> {
    return this.execute(headers, async (ctx) => this.connector.rotateCredential(ctx, connectionId, this.parseRotateBody(body)));
  }

  @Post(':connectionId/revoke')
  @Header('Cache-Control', 'no-store')
  async revoke(
    @Headers() headers: Record<string, string | undefined>,
    @Param('connectionId') connectionId: string,
  ): Promise<GoogleAdsServiceAccountConnectionResult> {
    return this.execute(headers, (ctx) => this.connector.revoke(ctx, connectionId));
  }

  @Post(':connectionId/sync')
  @Header('Cache-Control', 'no-store')
  async sync(
    @Headers() headers: Record<string, string | undefined>,
    @Param('connectionId') connectionId: string,
    @Body() body: unknown,
  ): Promise<GoogleAdsServiceAccountSyncResult> {
    return this.execute(headers, async (ctx) => this.connector.syncCampaigns(ctx, connectionId, this.parseSyncBody(body)));
  }

  private async execute<T>(headers: Record<string, string | undefined>, action: (ctx: AuthContext) => Promise<T>): Promise<T> {
    try {
      const ctx = this.auth.resolve({ headers });
      if (!ctx) throw new GoogleAdsServiceAccountConnectorError('UNAUTHORIZED', 401);
      if (ctx.isDemo || ctx.role !== 'admin') throw new GoogleAdsServiceAccountConnectorError('FORBIDDEN', 403);
      return await action(ctx);
    } catch (error) {
      if (error instanceof GoogleAdsServiceAccountConnectorError) {
        throw new HttpException({ code: error.code, message: error.message }, error.status);
      }
      throw new HttpException({ code: 'PROVIDER_UNAVAILABLE' }, 503);
    }
  }

  private assertObject(body: unknown, allowedKeys: Set<string>, allowEmpty = false): Record<string, unknown> {
    if (allowEmpty && (body === undefined || body === null)) return {};
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new GoogleAdsServiceAccountConnectorError('INPUT_INVALID', 400, 'Request body must be a JSON object');
    }
    const record = body as Record<string, unknown>;
    for (const key of Object.keys(record)) {
      if (!allowedKeys.has(key)) throw new GoogleAdsServiceAccountConnectorError('INPUT_INVALID', 400, `Unexpected field: ${key}`);
    }
    return record;
  }

  private parseConnectBody(body: unknown): ConnectGoogleAdsServiceAccountInput {
    const record = this.assertObject(body, CONNECT_ALLOWED_KEYS);
    if (typeof record.customerId !== 'string' || !record.customerId.trim()) {
      throw new GoogleAdsServiceAccountConnectorError('INPUT_INVALID', 400, 'customerId must be a non-empty string');
    }
    if (typeof record.clientEmail !== 'string' || !record.clientEmail.trim()) {
      throw new GoogleAdsServiceAccountConnectorError('INPUT_INVALID', 400, 'clientEmail must be a non-empty string');
    }
    if (typeof record.projectId !== 'string' || !record.projectId.trim()) {
      throw new GoogleAdsServiceAccountConnectorError('INPUT_INVALID', 400, 'projectId must be a non-empty string');
    }
    if (typeof record.privateKeyPem !== 'string' || !record.privateKeyPem.trim()) {
      throw new GoogleAdsServiceAccountConnectorError('INPUT_INVALID', 400, 'privateKeyPem must be a non-empty string');
    }
    if (record.baseUrl !== undefined && typeof record.baseUrl !== 'string') {
      throw new GoogleAdsServiceAccountConnectorError('INPUT_INVALID', 400, 'baseUrl must be a string');
    }
    return {
      customerId: record.customerId,
      clientEmail: record.clientEmail,
      projectId: record.projectId,
      privateKeyPem: record.privateKeyPem,
      ...(record.baseUrl !== undefined ? { baseUrl: record.baseUrl } : {}),
    };
  }

  private parseRotateBody(body: unknown): RotateGoogleAdsServiceAccountInput {
    const record = this.assertObject(body, ROTATE_ALLOWED_KEYS);
    if (typeof record.privateKeyPem !== 'string' || !record.privateKeyPem.trim()) {
      throw new GoogleAdsServiceAccountConnectorError('INPUT_INVALID', 400, 'privateKeyPem must be a non-empty string');
    }
    if (record.clientEmail !== undefined && typeof record.clientEmail !== 'string') {
      throw new GoogleAdsServiceAccountConnectorError('INPUT_INVALID', 400, 'clientEmail must be a string');
    }
    if (record.projectId !== undefined && typeof record.projectId !== 'string') {
      throw new GoogleAdsServiceAccountConnectorError('INPUT_INVALID', 400, 'projectId must be a string');
    }
    if (record.baseUrl !== undefined && typeof record.baseUrl !== 'string') {
      throw new GoogleAdsServiceAccountConnectorError('INPUT_INVALID', 400, 'baseUrl must be a string');
    }
    if (
      record.expectedVersion !== undefined &&
      (typeof record.expectedVersion !== 'number' || !Number.isSafeInteger(record.expectedVersion) || record.expectedVersion < 1)
    ) {
      throw new GoogleAdsServiceAccountConnectorError('INPUT_INVALID', 400, 'expectedVersion must be a positive integer');
    }
    return {
      privateKeyPem: record.privateKeyPem,
      ...(record.clientEmail !== undefined ? { clientEmail: record.clientEmail } : {}),
      ...(record.projectId !== undefined ? { projectId: record.projectId } : {}),
      ...(record.baseUrl !== undefined ? { baseUrl: record.baseUrl } : {}),
      ...(record.expectedVersion !== undefined ? { expectedVersion: record.expectedVersion } : {}),
    };
  }

  private parseSyncBody(body: unknown): SyncGoogleAdsServiceAccountInput {
    const record = this.assertObject(body, SYNC_ALLOWED_KEYS, true);
    if (
      record.limit !== undefined &&
      (typeof record.limit !== 'number' || !Number.isSafeInteger(record.limit) || record.limit < 1)
    ) {
      throw new GoogleAdsServiceAccountConnectorError('INPUT_INVALID', 400, 'limit must be a positive integer');
    }
    return { ...(record.limit !== undefined ? { limit: record.limit } : {}) };
  }
}
