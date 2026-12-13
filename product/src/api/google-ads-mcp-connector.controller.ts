import { Body, Controller, Get, Header, Headers, HttpException, Inject, Param, Post } from '@nestjs/common';
import { AUTH_CONTEXT_RESOLVER, type AuthContext, type AuthContextResolver } from '../ports/auth';
import {
  GOOGLE_ADS_MCP_CONNECTOR_SERVICE,
  GoogleAdsMcpConnectorError,
  GoogleAdsMcpConnectorService,
  type ConnectGoogleAdsMcpInput,
  type GoogleAdsMcpConnectionResult,
  type GoogleAdsMcpSyncResult,
  type GoogleAdsMcpToolDiscoveryResult,
  type RotateGoogleAdsMcpInput,
  type SyncGoogleAdsMcpInput,
} from '../application/integration/google-ads-mcp-connector.service';

const CONNECT_ALLOWED_KEYS = new Set(['customerId', 'mcpServerUrl', 'mcpToken', 'loginCustomerId']);
const ROTATE_ALLOWED_KEYS = new Set(['mcpToken', 'mcpServerUrl', 'expectedVersion']);
const SYNC_ALLOWED_KEYS = new Set(['limit', 'toolName']);

@Controller('integrations/connectors/google-ads-mcp')
export class GoogleAdsMcpConnectorController {
  constructor(
    @Inject(AUTH_CONTEXT_RESOLVER) private readonly auth: AuthContextResolver,
    @Inject(GOOGLE_ADS_MCP_CONNECTOR_SERVICE) private readonly connector: GoogleAdsMcpConnectorService,
  ) {}

  @Post('connect')
  @Header('Cache-Control', 'no-store')
  async connect(
    @Headers() headers: Record<string, string | undefined>,
    @Body() body: unknown,
  ): Promise<GoogleAdsMcpConnectionResult> {
    return this.execute(headers, async (ctx) => this.connector.validateAndConnect(ctx, this.parseConnectBody(body)));
  }

  @Post(':connectionId/rotate')
  @Header('Cache-Control', 'no-store')
  async rotate(
    @Headers() headers: Record<string, string | undefined>,
    @Param('connectionId') connectionId: string,
    @Body() body: unknown,
  ): Promise<GoogleAdsMcpConnectionResult> {
    return this.execute(headers, async (ctx) => this.connector.rotateToken(ctx, connectionId, this.parseRotateBody(body)));
  }

  @Post(':connectionId/revoke')
  @Header('Cache-Control', 'no-store')
  async revoke(
    @Headers() headers: Record<string, string | undefined>,
    @Param('connectionId') connectionId: string,
  ): Promise<GoogleAdsMcpConnectionResult> {
    return this.execute(headers, (ctx) => this.connector.revoke(ctx, connectionId));
  }

  @Get(':connectionId/tools')
  @Header('Cache-Control', 'no-store')
  async discoverTools(
    @Headers() headers: Record<string, string | undefined>,
    @Param('connectionId') connectionId: string,
  ): Promise<GoogleAdsMcpToolDiscoveryResult> {
    return this.execute(headers, (ctx) => this.connector.discoverTools(ctx, connectionId));
  }

  @Post(':connectionId/sync')
  @Header('Cache-Control', 'no-store')
  async sync(
    @Headers() headers: Record<string, string | undefined>,
    @Param('connectionId') connectionId: string,
    @Body() body: unknown,
  ): Promise<GoogleAdsMcpSyncResult> {
    return this.execute(headers, async (ctx) => this.connector.syncCampaigns(ctx, connectionId, this.parseSyncBody(body)));
  }

  private async execute<T>(headers: Record<string, string | undefined>, action: (ctx: AuthContext) => Promise<T>): Promise<T> {
    try {
      const ctx = this.auth.resolve({ headers });
      if (!ctx) throw new GoogleAdsMcpConnectorError('UNAUTHORIZED', 401);
      if (ctx.isDemo || ctx.role !== 'admin') throw new GoogleAdsMcpConnectorError('FORBIDDEN', 403);
      return await action(ctx);
    } catch (error) {
      if (error instanceof GoogleAdsMcpConnectorError) {
        throw new HttpException({ code: error.code, message: error.message }, error.status);
      }
      throw new HttpException({ code: 'PROVIDER_UNAVAILABLE' }, 503);
    }
  }

  private assertObject(body: unknown, allowedKeys: Set<string>, allowEmpty = false): Record<string, unknown> {
    if (allowEmpty && (body === undefined || body === null)) return {};
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new GoogleAdsMcpConnectorError('INPUT_INVALID', 400, 'Request body must be a JSON object');
    }
    const record = body as Record<string, unknown>;
    for (const key of Object.keys(record)) {
      if (!allowedKeys.has(key)) throw new GoogleAdsMcpConnectorError('INPUT_INVALID', 400, `Unexpected field: ${key}`);
    }
    return record;
  }

  private parseConnectBody(body: unknown): ConnectGoogleAdsMcpInput {
    const record = this.assertObject(body, CONNECT_ALLOWED_KEYS);
    if (typeof record.customerId !== 'string' || !record.customerId.trim()) {
      throw new GoogleAdsMcpConnectorError('INPUT_INVALID', 400, 'customerId must be a non-empty string');
    }
    if (record.mcpServerUrl !== undefined && typeof record.mcpServerUrl !== 'string') {
      throw new GoogleAdsMcpConnectorError('INPUT_INVALID', 400, 'mcpServerUrl must be a string');
    }
    if (typeof record.mcpToken !== 'string' || !record.mcpToken.trim()) {
      throw new GoogleAdsMcpConnectorError('INPUT_INVALID', 400, 'mcpToken must be a non-empty string');
    }
    if (record.loginCustomerId !== undefined && typeof record.loginCustomerId !== 'string') {
      throw new GoogleAdsMcpConnectorError('INPUT_INVALID', 400, 'loginCustomerId must be a string');
    }
    return {
      customerId: record.customerId,
      mcpToken: record.mcpToken,
      ...(record.mcpServerUrl !== undefined && record.mcpServerUrl.trim() ? { mcpServerUrl: record.mcpServerUrl } : {}),
      ...(record.loginCustomerId !== undefined && record.loginCustomerId.trim() ? { loginCustomerId: record.loginCustomerId } : {}),
    };
  }

  private parseRotateBody(body: unknown): RotateGoogleAdsMcpInput {
    const record = this.assertObject(body, ROTATE_ALLOWED_KEYS);
    if (typeof record.mcpToken !== 'string' || !record.mcpToken.trim()) {
      throw new GoogleAdsMcpConnectorError('INPUT_INVALID', 400, 'mcpToken must be a non-empty string');
    }
    if (record.mcpServerUrl !== undefined && typeof record.mcpServerUrl !== 'string') {
      throw new GoogleAdsMcpConnectorError('INPUT_INVALID', 400, 'mcpServerUrl must be a string');
    }
    if (
      record.expectedVersion !== undefined &&
      (typeof record.expectedVersion !== 'number' || !Number.isSafeInteger(record.expectedVersion) || record.expectedVersion < 1)
    ) {
      throw new GoogleAdsMcpConnectorError('INPUT_INVALID', 400, 'expectedVersion must be a positive integer');
    }
    return {
      mcpToken: record.mcpToken,
      ...(record.mcpServerUrl !== undefined ? { mcpServerUrl: record.mcpServerUrl } : {}),
      ...(record.expectedVersion !== undefined ? { expectedVersion: record.expectedVersion } : {}),
    };
  }

  private parseSyncBody(body: unknown): SyncGoogleAdsMcpInput {
    const record = this.assertObject(body, SYNC_ALLOWED_KEYS, true);
    if (
      record.limit !== undefined &&
      (typeof record.limit !== 'number' || !Number.isSafeInteger(record.limit) || record.limit < 1)
    ) {
      throw new GoogleAdsMcpConnectorError('INPUT_INVALID', 400, 'limit must be a positive integer');
    }
    if (record.toolName !== undefined && (typeof record.toolName !== 'string' || !record.toolName.trim())) {
      throw new GoogleAdsMcpConnectorError('INPUT_INVALID', 400, 'toolName must be a non-empty string');
    }
    return {
      ...(record.limit !== undefined ? { limit: record.limit } : {}),
      ...(record.toolName !== undefined ? { toolName: record.toolName.trim() } : {}),
    };
  }
}
