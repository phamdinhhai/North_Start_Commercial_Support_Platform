import { Body, Controller, Get, Header, Headers, HttpException, Inject, Param, Post, Query } from '@nestjs/common';
import { AUTH_CONTEXT_RESOLVER, type AuthContextResolver } from '../ports/auth';
import { CONVERSATION_ATTENTION_SERVICE } from '../ports/conversation-attention';
import { ConversationAttentionError, type AttentionObligationPageOptions } from '../ports/conversation-attention';
import { ConversationAttentionService } from '../application/attention/conversation-attention.service';
import { ATTENTION_LIFECYCLE_STATES, DEADLINE_STATUSES, isCalendarValidIsoInstant } from '../domain/attention/attention-types';

const UUID_RE = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const STATES = new Set<string>(ATTENTION_LIFECYCLE_STATES);
const DEADLINES = new Set<string>(DEADLINE_STATUSES);
const CLASSIFICATIONS = new Set(['real', 'synthetic', 'all']);
function validIsoInstant(value: string): boolean {
  return isCalendarValidIsoInstant(value);
}
function validBoundedToken(value: string, max: number): boolean {
  return value.length > 0 && value.length <= max && !/[\x00-\x1f\x7f]/.test(value);
}

/** Read-only operator/manager boundary. Attention commands remain application-only in this slice. */
@Controller('attention')
export class AttentionController {
  constructor(
    @Inject(AUTH_CONTEXT_RESOLVER) private readonly auth: AuthContextResolver,
    @Inject(CONVERSATION_ATTENTION_SERVICE) private readonly service: ConversationAttentionService,
  ) {}

  @Get('obligations')
  @Header('Cache-Control', 'no-store')
  list(@Headers() headers: Record<string, string | undefined>, @Query() query: Record<string, string | undefined>) {
    return this.run(headers, async ctx => {
      const options = this.parseQuery(query);
      return this.service.listObligations(ctx, options);
    });
  }

  @Get('policy')
  @Header('Cache-Control', 'no-store')
  policy(@Headers() headers: Record<string, string | undefined>) {
    return this.run(headers, ctx => this.service.getPolicy(ctx));
  }

  @Post('obligations/:id/close')
  close(@Headers() headers: Record<string, string | undefined>, @Param('id') obligationId: string, @Body() body: unknown) {
    return this.run(headers, ctx => this.service.closeWithHumanReply(ctx, this.requireObligationId(obligationId), body));
  }

  @Post('obligations/:id/archive')
  archive(@Headers() headers: Record<string, string | undefined>, @Param('id') obligationId: string, @Body() body: unknown) {
    return this.run(headers, ctx => this.service.archiveObligation(ctx, this.requireObligationId(obligationId), body));
  }

  @Post('obligations/:id/reopen')
  reopen(@Headers() headers: Record<string, string | undefined>, @Param('id') obligationId: string, @Body() body: unknown) {
    return this.run(headers, ctx => this.service.reopenObligation(ctx, this.requireObligationId(obligationId), body));
  }

  @Post('obligations/:id/resolve-reconciliation')
  resolveReconciliation(@Headers() headers: Record<string, string | undefined>, @Param('id') obligationId: string, @Body() body: unknown) {
    return this.run(headers, ctx => this.service.resolveReconciliation(ctx, this.requireObligationId(obligationId), body));
  }

  @Post('policy')
  configurePolicy(@Headers() headers: Record<string, string | undefined>, @Body() body: unknown) {
    return this.run(headers, ctx => this.service.configurePolicy(ctx, body));
  }

  @Get('leads/:id/obligations')
  @Header('Cache-Control', 'no-store')
  lead(@Headers() headers: Record<string, string | undefined>, @Param('id') leadId: string, @Query() query: Record<string, string | undefined>) {
    return this.run(headers, async ctx => {
      if (!UUID_RE.test(leadId)) throw new ConversationAttentionError('INPUT_INVALID', 400);
      if (Object.keys(query).some(key => !['includeHistory', 'asOf'].includes(key))) throw new ConversationAttentionError('INPUT_INVALID', 400);
      if (query.includeHistory !== undefined && !['true', 'false'].includes(query.includeHistory)) throw new ConversationAttentionError('INPUT_INVALID', 400);
      if (query.asOf !== undefined && !validIsoInstant(query.asOf)) throw new ConversationAttentionError('INPUT_INVALID', 400);
      return this.service.listLeadObligations(ctx, leadId, {
        ...(query.includeHistory === 'true' ? { includeHistory: true } : {}),
        ...(query.asOf ? { asOfIso: query.asOf } : {}),
      });
    });
  }

  private parseQuery(query: Record<string, string | undefined>): AttentionObligationPageOptions {
    const allowed = ['state', 'deadlineStatus', 'classification', 'conversationId', 'pageId', 'limit', 'cursor', 'asOf'];
    if (Object.keys(query).some(key => !allowed.includes(key))) throw new ConversationAttentionError('INPUT_INVALID', 400);
    if (query.state !== undefined && !STATES.has(query.state)) throw new ConversationAttentionError('INPUT_INVALID', 400);
    if (query.deadlineStatus !== undefined && !DEADLINES.has(query.deadlineStatus)) throw new ConversationAttentionError('INPUT_INVALID', 400);
    if (query.classification !== undefined && !CLASSIFICATIONS.has(query.classification)) throw new ConversationAttentionError('INPUT_INVALID', 400);
    let limit: number | undefined;
    if (query.limit !== undefined) {
      if (!/^\d+$/.test(query.limit) || Number(query.limit) < 1 || Number(query.limit) > 100) throw new ConversationAttentionError('INPUT_INVALID', 400);
      limit = Number(query.limit);
    }
    if (query.cursor !== undefined && !validBoundedToken(query.cursor, 512)) throw new ConversationAttentionError('INPUT_INVALID', 400);
    if (query.conversationId !== undefined && !validBoundedToken(query.conversationId, 256)) throw new ConversationAttentionError('INPUT_INVALID', 400);
    if (query.pageId !== undefined && !validBoundedToken(query.pageId, 256)) throw new ConversationAttentionError('INPUT_INVALID', 400);
    if (query.asOf !== undefined && !validIsoInstant(query.asOf)) throw new ConversationAttentionError('INPUT_INVALID', 400);
    return {
      ...(query.state ? { state: query.state as AttentionObligationPageOptions['state'] } : {}),
      ...(query.deadlineStatus ? { deadlineStatus: query.deadlineStatus as AttentionObligationPageOptions['deadlineStatus'] } : {}),
      ...(query.classification ? { classification: query.classification as AttentionObligationPageOptions['classification'] } : {}),
      ...(query.conversationId ? { conversationId: query.conversationId } : {}),
      ...(query.pageId ? { pageId: query.pageId } : {}), ...(limit ? { limit } : {}),
      ...(query.cursor ? { cursor: query.cursor } : {}), ...(query.asOf ? { asOfIso: query.asOf } : {}),
    };
  }

  private requireObligationId(value: string): string {
    if (!UUID_RE.test(value)) throw new ConversationAttentionError('INPUT_INVALID', 400);
    return value;
  }

  private async run<T>(headers: Record<string, string | undefined>, operation: (ctx: NonNullable<ReturnType<AuthContextResolver['resolve']>>) => Promise<T>): Promise<T> {
    try {
      const ctx = this.auth.resolve({ headers });
      if (!ctx) throw new ConversationAttentionError('UNAUTHORIZED', 401);
      return await operation(ctx);
    } catch (error) {
      if (error instanceof ConversationAttentionError) throw new HttpException({ code: error.code }, error.status);
      throw new HttpException({ code: 'ATTENTION_UNAVAILABLE' }, 503);
    }
  }
}
