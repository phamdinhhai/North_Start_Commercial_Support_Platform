import { Body, Controller, Header, Headers, HttpException, Inject, Param, Post } from '@nestjs/common';
import { AUTH_CONTEXT_RESOLVER, type AuthContext, type AuthContextResolver } from '../ports/auth';
import {
  HUBSPOT_PRIVATE_APP_CONNECTOR_SERVICE,
  HubSpotPrivateAppConnectorError,
  HubSpotPrivateAppConnectorService,
  type ConnectHubSpotPrivateAppInput,
  type HubSpotConnectionResult,
  type HubSpotCrmSyncResult,
  type RotateHubSpotPrivateAppInput,
  type SyncHubSpotCrmContextInput,
} from '../application/integration/hubspot-private-app-connector.service';

const CONNECT_ALLOWED_KEYS = new Set(['portalId', 'privateAppToken', 'baseUrl']);
const ROTATE_ALLOWED_KEYS = new Set(['privateAppToken', 'baseUrl', 'expectedVersion']);
const SYNC_ALLOWED_KEYS = new Set(['limit']);

@Controller('integrations/connectors/hubspot-private-app')
export class HubSpotPrivateAppConnectorController {
  constructor(
    @Inject(AUTH_CONTEXT_RESOLVER) private readonly auth: AuthContextResolver,
    @Inject(HUBSPOT_PRIVATE_APP_CONNECTOR_SERVICE) private readonly connector: HubSpotPrivateAppConnectorService,
  ) {}

  @Post('connect')
  @Header('Cache-Control', 'no-store')
  async connect(
    @Headers() headers: Record<string, string | undefined>,
    @Body() body: unknown,
  ): Promise<HubSpotConnectionResult> {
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
  ): Promise<HubSpotConnectionResult> {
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
  ): Promise<HubSpotConnectionResult> {
    return this.execute(headers, (ctx) => this.connector.revoke(ctx, connectionId));
  }

  @Post(':connectionId/sync')
  @Header('Cache-Control', 'no-store')
  async sync(
    @Headers() headers: Record<string, string | undefined>,
    @Param('connectionId') connectionId: string,
    @Body() body: unknown,
  ): Promise<HubSpotCrmSyncResult> {
    return this.execute(headers, async (ctx) => {
      const input = this.parseSyncBody(body);
      return this.connector.syncCrmContext(ctx, connectionId, input);
    });
  }

  private async execute<T>(
    headers: Record<string, string | undefined>,
    action: (ctx: AuthContext) => Promise<T>,
  ): Promise<T> {
    try {
      const ctx = this.auth.resolve({ headers });
      if (!ctx) throw new HubSpotPrivateAppConnectorError('UNAUTHORIZED', 401);
      if (ctx.isDemo || ctx.role !== 'admin') throw new HubSpotPrivateAppConnectorError('FORBIDDEN', 403);
      return await action(ctx);
    } catch (error) {
      if (error instanceof HubSpotPrivateAppConnectorError) {
        throw new HttpException({ code: error.code, message: error.message }, error.status);
      }
      throw new HttpException({ code: 'PROVIDER_UNAVAILABLE' }, 503);
    }
  }

  private assertObject(body: unknown, allowedKeys: Set<string>, allowEmpty = false): Record<string, unknown> {
    if (allowEmpty && (body === undefined || body === null)) return {};
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new HubSpotPrivateAppConnectorError('INPUT_INVALID', 400, 'Request body must be a JSON object');
    }
    const record = body as Record<string, unknown>;
    for (const key of Object.keys(record)) {
      if (!allowedKeys.has(key)) {
        throw new HubSpotPrivateAppConnectorError('INPUT_INVALID', 400, `Unexpected field: ${key}`);
      }
    }
    return record;
  }

  private parseConnectBody(body: unknown): ConnectHubSpotPrivateAppInput {
    const record = this.assertObject(body, CONNECT_ALLOWED_KEYS);
    if (typeof record.portalId !== 'string' || !record.portalId.trim()) {
      throw new HubSpotPrivateAppConnectorError('INPUT_INVALID', 400, 'portalId must be a non-empty string');
    }
    if (typeof record.privateAppToken !== 'string' || !record.privateAppToken.trim()) {
      throw new HubSpotPrivateAppConnectorError('INPUT_INVALID', 400, 'privateAppToken must be a non-empty string');
    }
    if (record.baseUrl !== undefined && typeof record.baseUrl !== 'string') {
      throw new HubSpotPrivateAppConnectorError('INPUT_INVALID', 400, 'baseUrl must be a string');
    }
    return {
      portalId: record.portalId,
      privateAppToken: record.privateAppToken,
      ...(record.baseUrl !== undefined ? { baseUrl: record.baseUrl } : {}),
    };
  }

  private parseRotateBody(body: unknown): RotateHubSpotPrivateAppInput {
    const record = this.assertObject(body, ROTATE_ALLOWED_KEYS);
    if (typeof record.privateAppToken !== 'string' || !record.privateAppToken.trim()) {
      throw new HubSpotPrivateAppConnectorError('INPUT_INVALID', 400, 'privateAppToken must be a non-empty string');
    }
    if (record.baseUrl !== undefined && typeof record.baseUrl !== 'string') {
      throw new HubSpotPrivateAppConnectorError('INPUT_INVALID', 400, 'baseUrl must be a string');
    }
    if (
      record.expectedVersion !== undefined &&
      (typeof record.expectedVersion !== 'number' || !Number.isSafeInteger(record.expectedVersion) || record.expectedVersion < 1)
    ) {
      throw new HubSpotPrivateAppConnectorError('INPUT_INVALID', 400, 'expectedVersion must be a positive integer');
    }
    return {
      privateAppToken: record.privateAppToken,
      ...(record.baseUrl !== undefined ? { baseUrl: record.baseUrl } : {}),
      ...(record.expectedVersion !== undefined ? { expectedVersion: record.expectedVersion } : {}),
    };
  }

  private parseSyncBody(body: unknown): SyncHubSpotCrmContextInput {
    const record = this.assertObject(body, SYNC_ALLOWED_KEYS, true);
    if (
      record.limit !== undefined &&
      (typeof record.limit !== 'number' || !Number.isSafeInteger(record.limit) || record.limit < 1)
    ) {
      throw new HubSpotPrivateAppConnectorError('INPUT_INVALID', 400, 'limit must be a positive integer');
    }
    return {
      ...(record.limit !== undefined ? { limit: record.limit } : {}),
    };
  }
}
