import { Body, Controller, Header, Headers, HttpException, Inject, Param, Post } from '@nestjs/common';
import { AUTH_CONTEXT_RESOLVER, type AuthContext, type AuthContextResolver } from '../ports/auth';
import {
  PANCAKE_TOKEN_CONNECTOR_SERVICE,
  PancakeTokenConnectorError,
  PancakeTokenConnectorService,
  type ConnectPancakeAccountPagesInput,
  type ConnectPancakeAccountPagesResult,
  type ConnectPancakeTokenInput,
  type DiscoverPancakePagesInput,
  type PancakeConversationSyncResult,
  type PancakePageDiscoveryResult,
  type PancakeTokenConnectionResult,
  type RotatePancakeTokenInput,
  type SyncPancakeConversationsInput,
} from '../application/integration/pancake-token-connector.service';

const DISCOVER_ALLOWED_KEYS = new Set(['accessToken', 'baseUrl']);
const CONNECT_ACCOUNT_ALLOWED_KEYS = new Set(['accessToken', 'pageIds', 'baseUrl']);
const CONNECT_ALLOWED_KEYS = new Set(['pageId', 'pageAccessToken', 'baseUrl']);
const ROTATE_ALLOWED_KEYS = new Set(['pageAccessToken', 'baseUrl', 'expectedVersion']);
const SYNC_ALLOWED_KEYS = new Set(['limit', 'conversationId', 'maxMessages']);

@Controller('integrations/connectors/pancake-token')
export class PancakeTokenConnectorController {
  constructor(
    @Inject(AUTH_CONTEXT_RESOLVER) private readonly auth: AuthContextResolver,
    @Inject(PANCAKE_TOKEN_CONNECTOR_SERVICE) private readonly connector: PancakeTokenConnectorService,
  ) {}

  @Post('discover-pages')
  @Header('Cache-Control', 'no-store')
  async discoverPages(
    @Headers() headers: Record<string, string | undefined>,
    @Body() body: unknown,
  ): Promise<PancakePageDiscoveryResult> {
    return this.execute(headers, async (ctx) => {
      const input = this.parseDiscoverBody(body);
      return this.connector.discoverPages(ctx, input);
    });
  }

  @Post('connect-account')
  @Header('Cache-Control', 'no-store')
  async connectAccount(
    @Headers() headers: Record<string, string | undefined>,
    @Body() body: unknown,
  ): Promise<ConnectPancakeAccountPagesResult> {
    return this.execute(headers, async (ctx) => {
      const record = this.assertObject(body, CONNECT_ACCOUNT_ALLOWED_KEYS);
      if (typeof record.accessToken !== 'string' || !record.accessToken.trim()) {
        throw new PancakeTokenConnectorError('INPUT_INVALID', 400, 'accessToken must be a non-empty string');
      }
      if (!Array.isArray(record.pageIds) || record.pageIds.length === 0 || record.pageIds.length > 50 || !record.pageIds.every((x) => typeof x === 'string' && x.trim().length > 0)) {
        throw new PancakeTokenConnectorError('INPUT_INVALID', 400, 'pageIds must be a non-empty array of page IDs');
      }
      if (record.baseUrl !== undefined && typeof record.baseUrl !== 'string') {
        throw new PancakeTokenConnectorError('INPUT_INVALID', 400, 'baseUrl must be a string');
      }
      const input: ConnectPancakeAccountPagesInput = {
        accessToken: record.accessToken,
        pageIds: record.pageIds.map((p) => (p as string).trim()),
        ...(record.baseUrl !== undefined ? { baseUrl: record.baseUrl } : {}),
      };
      return this.connector.connectAccountPages(ctx, input);
    });
  }

  @Post('connect')
  @Header('Cache-Control', 'no-store')
  async connect(
    @Headers() headers: Record<string, string | undefined>,
    @Body() body: unknown,
  ): Promise<PancakeTokenConnectionResult> {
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
  ): Promise<PancakeTokenConnectionResult> {
    return this.execute(headers, async (ctx) => {
      const input = this.parseRotateBody(body);
      return this.connector.rotateToken(ctx, connectionId, input);
    });
  }

  @Post(':connectionId/sync')
  @Header('Cache-Control', 'no-store')
  async sync(
    @Headers() headers: Record<string, string | undefined>,
    @Param('connectionId') connectionId: string,
    @Body() body: unknown,
  ): Promise<PancakeConversationSyncResult> {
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
      if (!ctx) throw new PancakeTokenConnectorError('UNAUTHORIZED', 401);
      if (ctx.isDemo || ctx.role !== 'admin') throw new PancakeTokenConnectorError('FORBIDDEN', 403);
      return await action(ctx);
    } catch (error) {
      if (error instanceof PancakeTokenConnectorError) {
        throw new HttpException({ code: error.code, message: error.message }, error.status);
      }
      throw new HttpException({ code: 'PROVIDER_UNAVAILABLE' }, 503);
    }
  }

  private assertObject(body: unknown, allowedKeys: Set<string>, allowEmpty = false): Record<string, unknown> {
    if (allowEmpty && (body === undefined || body === null)) return {};
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new PancakeTokenConnectorError('INPUT_INVALID', 400, 'Request body must be a JSON object');
    }
    const record = body as Record<string, unknown>;
    for (const key of Object.keys(record)) {
      if (!allowedKeys.has(key)) {
        throw new PancakeTokenConnectorError('INPUT_INVALID', 400, `Unexpected field: ${key}`);
      }
    }
    return record;
  }

  private parseDiscoverBody(body: unknown): DiscoverPancakePagesInput {
    const record = this.assertObject(body, DISCOVER_ALLOWED_KEYS);
    if (typeof record.accessToken !== 'string' || !record.accessToken.trim()) {
      throw new PancakeTokenConnectorError('INPUT_INVALID', 400, 'accessToken must be a non-empty string');
    }
    if (record.baseUrl !== undefined && typeof record.baseUrl !== 'string') {
      throw new PancakeTokenConnectorError('INPUT_INVALID', 400, 'baseUrl must be a string');
    }
    return {
      accessToken: record.accessToken,
      ...(record.baseUrl !== undefined ? { baseUrl: record.baseUrl } : {}),
    };
  }

  private parseConnectBody(body: unknown): ConnectPancakeTokenInput {
    const record = this.assertObject(body, CONNECT_ALLOWED_KEYS);
    if (typeof record.pageId !== 'string' || !record.pageId.trim()) {
      throw new PancakeTokenConnectorError('INPUT_INVALID', 400, 'pageId must be a non-empty string');
    }
    if (typeof record.pageAccessToken !== 'string' || !record.pageAccessToken.trim()) {
      throw new PancakeTokenConnectorError('INPUT_INVALID', 400, 'pageAccessToken must be a non-empty string');
    }
    if (record.baseUrl !== undefined && typeof record.baseUrl !== 'string') {
      throw new PancakeTokenConnectorError('INPUT_INVALID', 400, 'baseUrl must be a string');
    }
    return {
      pageId: record.pageId,
      pageAccessToken: record.pageAccessToken,
      ...(record.baseUrl !== undefined ? { baseUrl: record.baseUrl } : {}),
    };
  }

  private parseRotateBody(body: unknown): RotatePancakeTokenInput {
    const record = this.assertObject(body, ROTATE_ALLOWED_KEYS);
    if (typeof record.pageAccessToken !== 'string' || !record.pageAccessToken.trim()) {
      throw new PancakeTokenConnectorError('INPUT_INVALID', 400, 'pageAccessToken must be a non-empty string');
    }
    if (record.baseUrl !== undefined && typeof record.baseUrl !== 'string') {
      throw new PancakeTokenConnectorError('INPUT_INVALID', 400, 'baseUrl must be a string');
    }
    if (
      record.expectedVersion !== undefined &&
      (typeof record.expectedVersion !== 'number' || !Number.isSafeInteger(record.expectedVersion) || record.expectedVersion < 1)
    ) {
      throw new PancakeTokenConnectorError('INPUT_INVALID', 400, 'expectedVersion must be a positive integer');
    }
    return {
      pageAccessToken: record.pageAccessToken,
      ...(record.baseUrl !== undefined ? { baseUrl: record.baseUrl } : {}),
      ...(record.expectedVersion !== undefined ? { expectedVersion: record.expectedVersion } : {}),
    };
  }

  private parseSyncBody(body: unknown): SyncPancakeConversationsInput {
    const record = this.assertObject(body, SYNC_ALLOWED_KEYS, true);
    if (
      record.limit !== undefined &&
      (typeof record.limit !== 'number' || !Number.isSafeInteger(record.limit) || record.limit < 1)
    ) {
      throw new PancakeTokenConnectorError('INPUT_INVALID', 400, 'limit must be a positive integer');
    }
    if (record.conversationId !== undefined && (typeof record.conversationId !== 'string' || !record.conversationId.trim())) {
      throw new PancakeTokenConnectorError('INPUT_INVALID', 400, 'conversationId must be a non-empty string');
    }
    if (record.maxMessages !== undefined && (typeof record.maxMessages !== 'number' || !Number.isSafeInteger(record.maxMessages) || record.maxMessages < 1)) {
      throw new PancakeTokenConnectorError('INPUT_INVALID', 400, 'maxMessages must be a positive integer');
    }
    return {
      ...(record.limit !== undefined ? { limit: record.limit } : {}),
      ...(record.conversationId !== undefined ? { conversationId: record.conversationId } : {}),
      ...(record.maxMessages !== undefined ? { maxMessages: record.maxMessages } : {}),
    };
  }
}
