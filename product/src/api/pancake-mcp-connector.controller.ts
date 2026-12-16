import { Body, Controller, Get, Header, Headers, HttpException, Inject, Param, Post } from '@nestjs/common';
import { AUTH_CONTEXT_RESOLVER, type AuthContext, type AuthContextResolver } from '../ports/auth';
import {
  PANCAKE_MCP_CONNECTOR_SERVICE,
  PancakeMcpConnectorError,
  PancakeMcpConnectorService,
  type ConnectPancakeMcpInput,
  type PancakeMcpConnectionResult,
  type PancakeMcpConversationSyncResult,
  type PancakeMcpToolDiscoveryResult,
  type RotatePancakeMcpInput,
  type SyncPancakeMcpConversationsInput,
} from '../application/integration/pancake-mcp-connector.service';

const CONNECT_ALLOWED_KEYS = new Set(['pageId', 'mcpServerUrl', 'mcpToken', 'authHeaderMode']);
const ROTATE_ALLOWED_KEYS = new Set(['mcpToken', 'mcpServerUrl', 'expectedVersion', 'authHeaderMode']);
const SYNC_ALLOWED_KEYS = new Set(['limit', 'toolName']);

@Controller('integrations/pancake-mcp')
export class PancakeMcpConnectorController {
  constructor(
    @Inject(AUTH_CONTEXT_RESOLVER) private readonly auth: AuthContextResolver,
    @Inject(PANCAKE_MCP_CONNECTOR_SERVICE) private readonly connector: PancakeMcpConnectorService,
  ) {}

  @Post('discover-pages')
  @Header('Cache-Control', 'no-store')
  async discoverPages(@Headers() headers: Record<string, string | undefined>, @Body() body: unknown) {
    return this.execute(headers, (ctx) => {
      const record = this.assertObject(body, new Set(['mcpServerUrl', 'mcpToken', 'authHeaderMode']));
      if (typeof record.mcpServerUrl !== 'string' || typeof record.mcpToken !== 'string') {
        throw new PancakeMcpConnectorError('INPUT_INVALID', 400);
      }
      const authHeaderMode = this.parseAuthHeaderMode(record.authHeaderMode);
      return this.connector.discoverPages(ctx, {
        mcpServerUrl: record.mcpServerUrl,
        mcpToken: record.mcpToken,
        ...(authHeaderMode ? { authHeaderMode } : {}),
      });
    });
  }

  @Post('connect')
  @Header('Cache-Control', 'no-store')
  async connect(
    @Headers() headers: Record<string, string | undefined>,
    @Body() body: unknown,
  ): Promise<PancakeMcpConnectionResult> {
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
  ): Promise<PancakeMcpConnectionResult> {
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
  ): Promise<PancakeMcpConnectionResult> {
    return this.execute(headers, (ctx) => this.connector.revoke(ctx, connectionId));
  }

  @Get(':connectionId/tools')
  @Header('Cache-Control', 'no-store')
  async discoverTools(
    @Headers() headers: Record<string, string | undefined>,
    @Param('connectionId') connectionId: string,
  ): Promise<PancakeMcpToolDiscoveryResult> {
    return this.execute(headers, (ctx) => this.connector.discoverTools(ctx, connectionId));
  }

  @Post(':connectionId/sync')
  @Header('Cache-Control', 'no-store')
  async sync(
    @Headers() headers: Record<string, string | undefined>,
    @Param('connectionId') connectionId: string,
    @Body() body: unknown,
  ): Promise<PancakeMcpConversationSyncResult> {
    return this.execute(headers, async (ctx) => {
      const input = this.parseSyncBody(body);
      return this.connector.syncConversations(ctx, connectionId, input);
    });
  }

  private async execute<T>(
    headers: Record<string, string | undefined>,
    action: (ctx: AuthContext) => Promise<T>,
  ): Promise<T> {
    try {
      const ctx = this.auth.resolve({ headers });
      if (!ctx) throw new PancakeMcpConnectorError('UNAUTHORIZED', 401);
      if (ctx.isDemo || ctx.role !== 'admin') throw new PancakeMcpConnectorError('FORBIDDEN', 403);
      return await action(ctx);
    } catch (error) {
      if (error instanceof PancakeMcpConnectorError) {
        throw new HttpException({ code: error.code, message: error.message }, error.status);
      }
      throw new HttpException({ code: 'PROVIDER_UNAVAILABLE' }, 503);
    }
  }

  private assertObject(body: unknown, allowedKeys: Set<string>, allowEmpty = false): Record<string, unknown> {
    if (allowEmpty && (body === undefined || body === null)) return {};
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new PancakeMcpConnectorError('INPUT_INVALID', 400, 'Request body must be a JSON object');
    }
    const record = body as Record<string, unknown>;
    for (const key of Object.keys(record)) {
      if (!allowedKeys.has(key)) {
        throw new PancakeMcpConnectorError('INPUT_INVALID', 400, `Unexpected field: ${key}`);
      }
    }
    return record;
  }

  private parseConnectBody(body: unknown): ConnectPancakeMcpInput {
    const record = this.assertObject(body, CONNECT_ALLOWED_KEYS);
    if (typeof record.pageId !== 'string' || !record.pageId.trim()) {
      throw new PancakeMcpConnectorError('INPUT_INVALID', 400, 'pageId must be a non-empty string');
    }
    if (typeof record.mcpServerUrl !== 'string' || !record.mcpServerUrl.trim()) {
      throw new PancakeMcpConnectorError('INPUT_INVALID', 400, 'mcpServerUrl must be a non-empty string');
    }
    if (typeof record.mcpToken !== 'string' || !record.mcpToken.trim()) {
      throw new PancakeMcpConnectorError('INPUT_INVALID', 400, 'mcpToken must be a non-empty string');
    }
    const authHeaderMode = this.parseAuthHeaderMode(record.authHeaderMode);
    return {
      pageId: record.pageId,
      mcpServerUrl: record.mcpServerUrl,
      mcpToken: record.mcpToken,
      ...(authHeaderMode ? { authHeaderMode } : {}),
    };
  }

  private parseAuthHeaderMode(raw: unknown): 'authorization-bearer' | 'x-api-key' | 'x-pancake-page-access-token' | 'x-pancake-user-access-token' | undefined {
    if (raw === undefined) return undefined;
    if (raw === 'authorization-bearer' || raw === 'x-api-key' || raw === 'x-pancake-page-access-token' || raw === 'x-pancake-user-access-token') return raw;
    throw new PancakeMcpConnectorError('INPUT_INVALID', 400, 'authHeaderMode must be authorization-bearer, x-pancake-page-access-token, x-pancake-user-access-token, or x-api-key');
  }

  private parseRotateBody(body: unknown): RotatePancakeMcpInput {
    const record = this.assertObject(body, ROTATE_ALLOWED_KEYS);
    if (typeof record.mcpToken !== 'string' || !record.mcpToken.trim()) {
      throw new PancakeMcpConnectorError('INPUT_INVALID', 400, 'mcpToken must be a non-empty string');
    }
    if (record.mcpServerUrl !== undefined && typeof record.mcpServerUrl !== 'string') {
      throw new PancakeMcpConnectorError('INPUT_INVALID', 400, 'mcpServerUrl must be a string');
    }
    if (
      record.expectedVersion !== undefined &&
      (typeof record.expectedVersion !== 'number' || !Number.isSafeInteger(record.expectedVersion) || record.expectedVersion < 1)
    ) {
      throw new PancakeMcpConnectorError('INPUT_INVALID', 400, 'expectedVersion must be a positive integer');
    }
    const authHeaderMode = this.parseAuthHeaderMode(record.authHeaderMode);
    return {
      mcpToken: record.mcpToken,
      ...(record.mcpServerUrl !== undefined ? { mcpServerUrl: record.mcpServerUrl } : {}),
      ...(record.expectedVersion !== undefined ? { expectedVersion: record.expectedVersion } : {}),
      ...(authHeaderMode ? { authHeaderMode } : {}),
    };
  }

  private parseSyncBody(body: unknown): SyncPancakeMcpConversationsInput {
    const record = this.assertObject(body, SYNC_ALLOWED_KEYS, true);
    if (
      record.limit !== undefined &&
      (typeof record.limit !== 'number' || !Number.isSafeInteger(record.limit) || record.limit < 1)
    ) {
      throw new PancakeMcpConnectorError('INPUT_INVALID', 400, 'limit must be a positive integer');
    }
    if (record.toolName !== undefined && (typeof record.toolName !== 'string' || !record.toolName.trim())) {
      throw new PancakeMcpConnectorError('INPUT_INVALID', 400, 'toolName must be a non-empty string');
    }
    return {
      ...(record.limit !== undefined ? { limit: record.limit } : {}),
      ...(record.toolName !== undefined ? { toolName: record.toolName.trim() } : {}),
    };
  }
}
