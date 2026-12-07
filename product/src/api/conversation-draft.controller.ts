import { Body, Controller, Header, Headers, HttpCode, HttpException, Inject, Post } from '@nestjs/common';
import { RouteConfig } from '@nestjs/platform-fastify';
import { ConversationDraftService } from '../application/assist/conversation-draft.service';
import { AUTH_CONTEXT_RESOLVER, type AuthContextResolver } from '../ports/auth';
import { KnowledgeError } from '../ports/knowledge';
import { SourceIntegrationError } from '../ports/source-observation';

@Controller('assist')
export class ConversationDraftController {
  constructor(
    @Inject(AUTH_CONTEXT_RESOLVER) private readonly auth: AuthContextResolver,
    @Inject(ConversationDraftService) private readonly service: ConversationDraftService,
  ) {}

  @Post('reply-draft')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 4096 })
  async generate(@Headers() headers: Record<string, string | undefined>, @Body() body: unknown) {
    try {
      return await this.service.generate(this.auth.resolve({ headers }), body);
    } catch (error) {
      if (error instanceof HttpException) throw error;
      if (error instanceof SourceIntegrationError || error instanceof KnowledgeError) {
        throw new HttpException({ code: error.code }, error.status);
      }
      throw new HttpException({ code: 'DRAFT_ASSISTANT_UNAVAILABLE' }, 503);
    }
  }
}
