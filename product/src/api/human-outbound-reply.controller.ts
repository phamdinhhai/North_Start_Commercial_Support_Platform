import {
  Body,
  Controller,
  Get,
  Header,
  Headers,
  HttpCode,
  HttpException,
  Inject,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { RouteConfig } from '@nestjs/platform-fastify';
import { AUTH_CONTEXT_RESOLVER, type AuthContextResolver } from '../ports/auth';
import {
  HUMAN_OUTBOUND_REPLY_SERVICE,
  HumanOutboundReplyError,
  type HumanOutboundReplyServicePort,
  type SendHumanReplyInput,
} from '../ports/human-outbound-reply';

const REPLY_ALLOWED_KEYS = new Set([
  'connectionId',
  'conversationId',
  'messageText',
  'idempotencyKey',
  'replyToMessageId',
  'origin',
]);

@Controller('inbox/outbound')
export class HumanOutboundReplyController {
  constructor(
    @Inject(AUTH_CONTEXT_RESOLVER) private readonly auth: AuthContextResolver,
    @Inject(HUMAN_OUTBOUND_REPLY_SERVICE) private readonly service: HumanOutboundReplyServicePort,
  ) {}

  private async run<T>(
    headers: Record<string, string | undefined>,
    fn: (ctx: ReturnType<AuthContextResolver['resolve']>) => Promise<T>,
  ): Promise<T> {
    try {
      const ctx = this.auth.resolve({ headers });
      return await fn(ctx);
    } catch (error: unknown) {
      if (error instanceof HttpException) throw error;
      if (error instanceof HumanOutboundReplyError) {
        throw new HttpException(
          {
            code: error.code,
            message: error.message,
            ...(error.dispatchId ? { dispatchId: error.dispatchId } : {}),
          },
          error.status,
        );
      }
      throw new HttpException({ code: 'OUTBOUND_UNAVAILABLE', message: 'Human outbound service unavailable' }, 503);
    }
  }

  @Get('capabilities')
  @Header('Cache-Control', 'no-store')
  capabilities(
    @Headers() headers: Record<string, string | undefined>,
    @Query() query: Record<string, string | undefined> = {},
  ) {
    return this.run(headers, (ctx) => {
      if (Object.keys(query).some((k) => !['connectionId', 'conversationId'].includes(k))) {
        throw new HumanOutboundReplyError('INPUT_INVALID', 400, 'Unexpected query parameter');
      }
      return this.service.getCapabilities(ctx, {
        ...(query.connectionId ? { connectionId: query.connectionId } : {}),
        ...(query.conversationId ? { conversationId: query.conversationId } : {}),
      });
    });
  }

  @Get('dispatches')
  @Header('Cache-Control', 'no-store')
  dispatches(
    @Headers() headers: Record<string, string | undefined>,
    @Query() query: Record<string, string | undefined> = {},
  ) {
    return this.run(headers, (ctx) => {
      if (Object.keys(query).some((k) => !['connectionId', 'conversationId', 'limit'].includes(k))) {
        throw new HumanOutboundReplyError('INPUT_INVALID', 400, 'Unexpected query parameter');
      }
      const limit = query.limit !== undefined ? Number(query.limit) : undefined;
      if (limit !== undefined && (!Number.isInteger(limit) || limit < 1 || limit > 100)) {
        throw new HumanOutboundReplyError('INPUT_INVALID', 400, 'limit must be an integer between 1 and 100');
      }
      if (!query.connectionId || !query.conversationId) {
        throw new HumanOutboundReplyError('INPUT_INVALID', 400, 'connectionId and conversationId are required');
      }
      return this.service.listDispatches(ctx, {
        connectionId: query.connectionId,
        conversationId: query.conversationId,
        ...(limit !== undefined ? { limit } : {}),
      });
    });
  }

  @Post('reply')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 16384 })
  sendReply(@Headers() headers: Record<string, string | undefined>, @Body() body: unknown) {
    return this.run(headers, (ctx) => {
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        throw new HumanOutboundReplyError('INPUT_INVALID', 400, 'Request body must be a JSON object');
      }
      const record = body as Record<string, unknown>;
      const keys = Object.keys(record);
      if (keys.some((k) => !REPLY_ALLOWED_KEYS.has(k))) {
        throw new HumanOutboundReplyError('INPUT_INVALID', 400, 'Unexpected field in reply payload');
      }
      if (
        record.replyToMessageId !== undefined &&
        record.replyToMessageId !== null &&
        typeof record.replyToMessageId !== 'string'
      ) {
        throw new HumanOutboundReplyError('INPUT_INVALID', 400, 'replyToMessageId must be a string or null');
      }
      const input: SendHumanReplyInput = {
        connectionId: typeof record.connectionId === 'string' ? record.connectionId : '',
        conversationId: typeof record.conversationId === 'string' ? record.conversationId : '',
        messageText: typeof record.messageText === 'string' ? record.messageText : '',
        idempotencyKey: typeof record.idempotencyKey === 'string' ? record.idempotencyKey : '',
        ...(record.replyToMessageId !== undefined ? { replyToMessageId: record.replyToMessageId as string | null } : {}),
        ...(record.origin !== undefined ? { origin: record.origin as 'human_operator' } : {}),
      };
      return this.service.sendReply(ctx, input);
    });
  }

  @Post('connections/:connectionId/policy')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 1024 })
  setConnectionPolicy(
    @Headers() headers: Record<string, string | undefined>,
    @Param('connectionId') connectionId: string,
    @Body() body: unknown,
  ) {
    return this.run(headers, (ctx) => {
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        throw new HumanOutboundReplyError('INPUT_INVALID', 400, 'Request body must be a JSON object');
      }
      const keys = Object.keys(body);
      if (keys.length !== 1 || keys[0] !== 'enabled' || typeof (body as { enabled?: unknown }).enabled !== 'boolean') {
        throw new HumanOutboundReplyError('INPUT_INVALID', 400, 'Body must contain only boolean "enabled"');
      }
      return this.service.setConnectionWritePolicy(ctx, connectionId, (body as { enabled: boolean }).enabled);
    });
  }

  @Post('conversations/:conversationId/refresh')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 1024 })
  refreshConversation(
    @Headers() headers: Record<string, string | undefined>,
    @Param('conversationId') conversationId: string,
    @Body() body: unknown,
  ) {
    return this.run(headers, (ctx) => {
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        throw new HumanOutboundReplyError('INPUT_INVALID', 400, 'Request body must be a JSON object');
      }
      const keys = Object.keys(body);
      if (keys.length !== 1 || keys[0] !== 'connectionId' || typeof (body as { connectionId?: unknown }).connectionId !== 'string') {
        throw new HumanOutboundReplyError('INPUT_INVALID', 400, 'Body must contain only string "connectionId"');
      }
      if (!this.service.refreshConversation) {
        return Promise.resolve({ refreshed: false, newlyAdmitted: 0, cooldownMs: 0 });
      }
      return this.service.refreshConversation(ctx, {
        connectionId: (body as { connectionId: string }).connectionId,
        conversationId,
      });
    });
  }
}
