import { Body, Controller, Header, Headers, HttpException, Inject, Param, Post } from '@nestjs/common';
import { AUTH_CONTEXT_RESOLVER, type AuthContext, type AuthContextResolver } from '../ports/auth';
import {
  META_SYSTEM_USER_CONNECTOR_SERVICE,
  MetaSystemUserConnectorError,
  MetaSystemUserConnectorService,
  type ConnectMetaSystemUserInput,
  type MetaInsightsSyncResult,
  type MetaSystemUserConnectionResult,
  type RotateMetaSystemUserInput,
  type SyncMetaInsightsInput,
} from '../application/integration/meta-system-user-connector.service';

const CONNECT_ALLOWED_KEYS = new Set(['adAccountId', 'systemUserToken', 'businessId', 'baseUrl']);
const ROTATE_ALLOWED_KEYS = new Set(['systemUserToken', 'businessId', 'baseUrl', 'expectedVersion']);
const SYNC_ALLOWED_KEYS = new Set(['limit']);

@Controller('integrations/connectors/meta-system-user')
export class MetaSystemUserConnectorController {
  constructor(
    @Inject(AUTH_CONTEXT_RESOLVER) private readonly auth: AuthContextResolver,
    @Inject(META_SYSTEM_USER_CONNECTOR_SERVICE) private readonly connector: MetaSystemUserConnectorService,
  ) {}

  @Post('connect')
  @Header('Cache-Control', 'no-store')
  async connect(
    @Headers() headers: Record<string, string | undefined>,
    @Body() body: unknown,
  ): Promise<MetaSystemUserConnectionResult> {
    return this.execute(headers, async (ctx) => {
      const input = this.parseConnectBody(body);
      return this.connector.validateAndConnect(ctx, input);
    });
  }

  @Post(':connectionId/rotate')
  @Header('Cache-Control', 'no-store')
  async rotate(
    @Headers() headers: Record<string, string | undefined>,
    @Param('connectionId') connectionId: string,
    @Body() body: unknown,
  ): Promise<MetaSystemUserConnectionResult> {
    return this.execute(headers, async (ctx) => {
      const input = this.parseRotateBody(body);
      return this.connector.rotateToken(ctx, connectionId, input);
    });
  }

  @Post(':connectionId/revoke')
  @Header('Cache-Control', 'no-store')
  async revoke(
    @Headers() headers: Record<string, string | undefined>,
    @Param('connectionId') connectionId: string,
  ): Promise<MetaSystemUserConnectionResult> {
    return this.execute(headers, (ctx) => this.connector.revoke(ctx, connectionId));
  }

  @Post(':connectionId/sync')
  @Header('Cache-Control', 'no-store')
  async sync(
    @Headers() headers: Record<string, string | undefined>,
    @Param('connectionId') connectionId: string,
    @Body() body: unknown,
  ): Promise<MetaInsightsSyncResult> {
    return this.execute(headers, async (ctx) => {
      const input = this.parseSyncBody(body);
      return this.connector.syncInsights(ctx, connectionId, input);
    });
  }

  private async execute<T>(
    headers: Record<string, string | undefined>,
    action: (ctx: AuthContext) => Promise<T>,
  ): Promise<T> {
    try {
      const ctx = this.auth.resolve({ headers });
      if (!ctx) throw new MetaSystemUserConnectorError('UNAUTHORIZED', 401);
      if (ctx.isDemo || ctx.role !== 'admin') throw new MetaSystemUserConnectorError('FORBIDDEN', 403);
      return await action(ctx);
    } catch (error) {
      if (error instanceof MetaSystemUserConnectorError) {
        throw new HttpException({ code: error.code, message: error.message }, error.status);
      }
      throw new HttpException({ code: 'PROVIDER_UNAVAILABLE' }, 503);
    }
  }

  private assertObject(body: unknown, allowedKeys: Set<string>, allowEmpty = false): Record<string, unknown> {
    if (allowEmpty && (body === undefined || body === null)) return {};
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new MetaSystemUserConnectorError('INPUT_INVALID', 400, 'Request body must be a JSON object');
    }
    const record = body as Record<string, unknown>;
    for (const key of Object.keys(record)) {
      if (!allowedKeys.has(key)) {
        throw new MetaSystemUserConnectorError('INPUT_INVALID', 400, `Unexpected field: ${key}`);
      }
    }
    return record;
  }

  private parseConnectBody(body: unknown): ConnectMetaSystemUserInput {
    const record = this.assertObject(body, CONNECT_ALLOWED_KEYS);
    if (typeof record.adAccountId !== 'string' || !record.adAccountId.trim()) {
      throw new MetaSystemUserConnectorError('INPUT_INVALID', 400, 'adAccountId must be a non-empty string');
    }
    if (typeof record.systemUserToken !== 'string' || !record.systemUserToken.trim()) {
      throw new MetaSystemUserConnectorError('INPUT_INVALID', 400, 'systemUserToken must be a non-empty string');
    }
    if (record.businessId !== undefined && typeof record.businessId !== 'string') {
      throw new MetaSystemUserConnectorError('INPUT_INVALID', 400, 'businessId must be a string');
    }
    if (record.baseUrl !== undefined && typeof record.baseUrl !== 'string') {
      throw new MetaSystemUserConnectorError('INPUT_INVALID', 400, 'baseUrl must be a string');
    }
    return {
      adAccountId: record.adAccountId,
      systemUserToken: record.systemUserToken,
      ...(record.businessId !== undefined ? { businessId: record.businessId } : {}),
      ...(record.baseUrl !== undefined ? { baseUrl: record.baseUrl } : {}),
    };
  }

  private parseRotateBody(body: unknown): RotateMetaSystemUserInput {
    const record = this.assertObject(body, ROTATE_ALLOWED_KEYS);
    if (typeof record.systemUserToken !== 'string' || !record.systemUserToken.trim()) {
      throw new MetaSystemUserConnectorError('INPUT_INVALID', 400, 'systemUserToken must be a non-empty string');
    }
    if (record.businessId !== undefined && typeof record.businessId !== 'string') {
      throw new MetaSystemUserConnectorError('INPUT_INVALID', 400, 'businessId must be a string');
    }
    if (record.baseUrl !== undefined && typeof record.baseUrl !== 'string') {
      throw new MetaSystemUserConnectorError('INPUT_INVALID', 400, 'baseUrl must be a string');
    }
    if (
      record.expectedVersion !== undefined &&
      (typeof record.expectedVersion !== 'number' || !Number.isSafeInteger(record.expectedVersion) || record.expectedVersion < 1)
    ) {
      throw new MetaSystemUserConnectorError('INPUT_INVALID', 400, 'expectedVersion must be a positive integer');
    }
    return {
      systemUserToken: record.systemUserToken,
      ...(record.businessId !== undefined ? { businessId: record.businessId } : {}),
      ...(record.baseUrl !== undefined ? { baseUrl: record.baseUrl } : {}),
      ...(record.expectedVersion !== undefined ? { expectedVersion: record.expectedVersion } : {}),
    };
  }

  private parseSyncBody(body: unknown): SyncMetaInsightsInput {
    const record = this.assertObject(body, SYNC_ALLOWED_KEYS, true);
    if (
      record.limit !== undefined &&
      (typeof record.limit !== 'number' || !Number.isSafeInteger(record.limit) || record.limit < 1)
    ) {
      throw new MetaSystemUserConnectorError('INPUT_INVALID', 400, 'limit must be a positive integer');
    }
    return {
      ...(record.limit !== undefined ? { limit: record.limit } : {}),
    };
  }
}
