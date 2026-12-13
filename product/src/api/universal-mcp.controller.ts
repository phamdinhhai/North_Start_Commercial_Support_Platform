import { Body, Controller, Get, Header, Headers, HttpException, Inject, Param, Post, Query, Res } from '@nestjs/common';
import { RouteConfig } from '@nestjs/platform-fastify';
import { AUTH_CONTEXT_RESOLVER, type AuthContext, type AuthContextResolver } from '../ports/auth';
import type { McpAuthHeaderMode } from '../application/integration/official-mcp-profiles';
import {
  UNIVERSAL_REMOTE_MCP_SERVICE, UniversalMcpError, UniversalRemoteMcpService,
  type UniversalMcpConnectResult, type UniversalMcpDiscoverResult,
  type UniversalMcpOAuthStartResult, type UniversalMcpProfileSummary,
} from '../application/integration/universal-remote-mcp.service';

const DISCOVER_ALLOWED_KEYS = new Set(['endpointUrl', 'authHeaderMode', 'token']);
const CONNECT_ALLOWED_KEYS = new Set([
  'endpointUrl', 'authHeaderMode', 'token', 'resourceId', 'resourceName', 'loginCustomerId',
  'adAccountId', 'advertiserId', 'shopId', 'pageId', 'customerId',
]);
const OAUTH_START_ALLOWED_KEYS = new Set(['endpointUrl']);
const ACTIVATE_GRANT_ALLOWED_KEYS = new Set(['resourceId', 'resourceName', 'loginCustomerId']);

export interface UniversalMcpRedirectReply {
  header(name: string, value: string): UniversalMcpRedirectReply;
  code(status: number): UniversalMcpRedirectReply;
  send(body?: unknown): unknown;
}

@Controller('integrations/mcp')
export class UniversalMcpController {
  constructor(
    @Inject(AUTH_CONTEXT_RESOLVER) private readonly auth: AuthContextResolver,
    @Inject(UNIVERSAL_REMOTE_MCP_SERVICE) private readonly mcp: UniversalRemoteMcpService,
  ) {}

  @Get('profiles')
  @Header('Cache-Control', 'no-store')
  @Header('Referrer-Policy', 'no-referrer')
  async profiles(
    @Headers() headers: Record<string, string | undefined>,
  ): Promise<{ readonly profiles: readonly UniversalMcpProfileSummary[] }> {
    return this.execute(headers, (ctx) => this.mcp.listProfiles(ctx));
  }

  @Get('grants/:grantId')
  @Header('Cache-Control', 'no-store')
  @Header('Referrer-Policy', 'no-referrer')
  async getPendingGrant(
    @Headers() headers: Record<string, string | undefined>,
    @Param('grantId') grantId: string,
  ) {
    return this.execute(headers, async (ctx) => this.mcp.getPendingGrant(ctx, grantId));
  }

  @Post('grants/:grantId/activate')
  @Header('Cache-Control', 'no-store')
  @Header('Referrer-Policy', 'no-referrer')
  @RouteConfig({ bodyLimit: 8192 })
  async activatePendingGrant(
    @Headers() headers: Record<string, string | undefined>,
    @Param('grantId') grantId: string,
    @Body() body: unknown,
  ): Promise<UniversalMcpConnectResult> {
    return this.execute(headers, (ctx) => {
      const record = this.assertObject(body, ACTIVATE_GRANT_ALLOWED_KEYS);
      if (typeof record.resourceId !== 'string' || !record.resourceId.trim()) throw new UniversalMcpError('INPUT_INVALID', 400, 'resourceId must be a non-empty string');
      if (record.resourceName !== undefined && typeof record.resourceName !== 'string') throw new UniversalMcpError('INPUT_INVALID', 400, 'resourceName must be a string');
      if (record.loginCustomerId !== undefined && typeof record.loginCustomerId !== 'string') throw new UniversalMcpError('INPUT_INVALID', 400, 'loginCustomerId must be a string');
      return this.mcp.activatePendingGrant(ctx, grantId, {
        resourceId: record.resourceId,
        ...(record.resourceName !== undefined ? { resourceName: record.resourceName } : {}),
        ...(record.loginCustomerId !== undefined ? { loginCustomerId: record.loginCustomerId } : {}),
      });
    });
  }

  @Post(':connectorId/discover')
  @Header('Cache-Control', 'no-store')
  @Header('Referrer-Policy', 'no-referrer')
  @RouteConfig({ bodyLimit: 8192 })
  async discover(
    @Headers() headers: Record<string, string | undefined>,
    @Param('connectorId') connectorId: string,
    @Body() body: unknown,
  ): Promise<UniversalMcpDiscoverResult> {
    return this.execute(headers, (ctx) => {
      const record = this.assertObject(body, DISCOVER_ALLOWED_KEYS);
      if (typeof record.token !== 'string' || !record.token.trim()) {
        throw new UniversalMcpError('INPUT_INVALID', 400, 'token must be a non-empty string');
      }
      if (record.endpointUrl !== undefined && typeof record.endpointUrl !== 'string') {
        throw new UniversalMcpError('INPUT_INVALID', 400, 'endpointUrl must be a string');
      }
      const authHeaderMode = this.parseAuthHeaderMode(record.authHeaderMode);
      return this.mcp.discover(ctx, connectorId, {
        token: record.token,
        ...(record.endpointUrl !== undefined ? { endpointUrl: record.endpointUrl } : {}),
        ...(authHeaderMode ? { authHeaderMode } : {}),
      });
    });
  }

  @Post(':connectorId/connect')
  @Header('Cache-Control', 'no-store')
  @Header('Referrer-Policy', 'no-referrer')
  @RouteConfig({ bodyLimit: 8192 })
  async connect(
    @Headers() headers: Record<string, string | undefined>,
    @Param('connectorId') connectorId: string,
    @Body() body: unknown,
  ): Promise<UniversalMcpConnectResult> {
    return this.execute(headers, (ctx) => this.mcp.connect(ctx, connectorId, this.parseConnectBody(body)));
  }

  @Post(':connectorId/oauth/start')
  @Header('Cache-Control', 'no-store')
  @Header('Referrer-Policy', 'no-referrer')
  @RouteConfig({ bodyLimit: 4096 })
  async oauthStart(
    @Headers() headers: Record<string, string | undefined>,
    @Param('connectorId') connectorId: string,
    @Body() body: unknown,
  ): Promise<UniversalMcpOAuthStartResult> {
    return this.execute(headers, (ctx) => {
      const record = this.assertObject(body, OAUTH_START_ALLOWED_KEYS, true);
      if (record.endpointUrl !== undefined && typeof record.endpointUrl !== 'string') {
        throw new UniversalMcpError('INPUT_INVALID', 400, 'endpointUrl must be a string');
      }
      return this.mcp.startOAuth(ctx, connectorId, {
        ...(record.endpointUrl !== undefined ? { endpointUrl: record.endpointUrl } : {}),
      });
    });
  }

  @Get(':connectorId/oauth/callback')
  async oauthCallback(
    @Headers() headers: Record<string, string | undefined>,
    @Param('connectorId') connectorId: string,
    @Query() query: Record<string, string | undefined>,
    @Res() reply: UniversalMcpRedirectReply,
  ): Promise<unknown> {
    const actor = this.auth.resolve({ headers });
    const result = await this.mcp.handleOAuthCallback({ connectorId, query: query ?? {}, actor });
    return reply
      .header('Cache-Control', 'no-store')
      .header('Referrer-Policy', 'no-referrer')
      .header('Location', result.redirectUrl)
      .code(302)
      .send();
  }

  private async execute<T>(
    headers: Record<string, string | undefined>,
    action: (ctx: AuthContext) => Promise<T>,
  ): Promise<T> {
    try {
      const ctx = this.auth.resolve({ headers });
      if (!ctx) throw new UniversalMcpError('UNAUTHORIZED', 401, 'Authentication required');
      if (ctx.isDemo || ctx.role !== 'admin') {
        throw new UniversalMcpError('FORBIDDEN', 403, 'Workspace admin role required');
      }
      return await action(ctx);
    } catch (error) {
      if (error instanceof HttpException) throw error;
      if (error instanceof UniversalMcpError) {
        throw new HttpException({ code: error.code, message: error.message }, error.status);
      }
      throw new HttpException({ code: 'PROVIDER_UNAVAILABLE', message: 'Universal MCP operation failed' }, 503);
    }
  }

  private assertObject(body: unknown, allowedKeys: Set<string>, allowEmpty = false): Record<string, unknown> {
    if (allowEmpty && (body === undefined || body === null)) return {};
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new UniversalMcpError('INPUT_INVALID', 400, 'Request body must be a JSON object');
    }
    const record = body as Record<string, unknown>;
    for (const key of Object.keys(record)) {
      if (!allowedKeys.has(key)) throw new UniversalMcpError('INPUT_INVALID', 400, `Unexpected field: ${key}`);
    }
    return record;
  }

  private parseAuthHeaderMode(raw: unknown): McpAuthHeaderMode | undefined {
    if (raw === undefined) return undefined;
    if (
      raw === 'authorization-bearer'
      || raw === 'x-api-key'
      || raw === 'x-pancake-page-access-token'
      || raw === 'x-pancake-user-access-token'
    ) return raw;
    throw new UniversalMcpError('INPUT_INVALID', 400, 'authHeaderMode must be authorization-bearer, x-api-key, x-pancake-page-access-token, or x-pancake-user-access-token');
  }

  private parseConnectBody(body: unknown): ConnectUniversalMcpInput {
    const record = this.assertObject(body, CONNECT_ALLOWED_KEYS);
    if (typeof record.token !== 'string' || !record.token.trim()) throw new UniversalMcpError('INPUT_INVALID', 400, 'token must be a non-empty string');
    const rawResourceId = record.resourceId ?? record.adAccountId ?? record.advertiserId ?? record.shopId ?? record.pageId ?? record.customerId;
    if (typeof rawResourceId !== 'string' || !rawResourceId.trim()) throw new UniversalMcpError('INPUT_INVALID', 400, 'resourceId must be a non-empty string');
    if (record.endpointUrl !== undefined && typeof record.endpointUrl !== 'string') throw new UniversalMcpError('INPUT_INVALID', 400, 'endpointUrl must be a string');
    if (record.resourceName !== undefined && typeof record.resourceName !== 'string') throw new UniversalMcpError('INPUT_INVALID', 400, 'resourceName must be a string');
    if (record.loginCustomerId !== undefined && typeof record.loginCustomerId !== 'string') throw new UniversalMcpError('INPUT_INVALID', 400, 'loginCustomerId must be a string');
    const authHeaderMode = this.parseAuthHeaderMode(record.authHeaderMode);
    return {
      token: record.token, resourceId: rawResourceId,
      ...(record.endpointUrl !== undefined ? { endpointUrl: record.endpointUrl } : {}),
      ...(authHeaderMode ? { authHeaderMode } : {}),
      ...(record.resourceName !== undefined ? { resourceName: record.resourceName } : {}),
      ...(record.loginCustomerId !== undefined ? { loginCustomerId: record.loginCustomerId } : {}),
    };
  }
}

interface ConnectUniversalMcpInput {
  readonly endpointUrl?: string; readonly authHeaderMode?: McpAuthHeaderMode; readonly token: string;
  readonly resourceId: string; readonly resourceName?: string; readonly loginCustomerId?: string;
}
