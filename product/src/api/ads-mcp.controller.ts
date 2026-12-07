import { Body, Controller, Get, Headers, HttpException, Inject, Param, Post } from '@nestjs/common';
import { AdsMcpApplicationService } from '../application/mcp/ads-mcp-application.service';
import { AUTH_CONTEXT_RESOLVER, type AuthContextResolver } from '../ports/auth';
import { McpRuntimeError } from '../ports/mcp-runtime';

const CONNECTION_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u;
const TOOL = /^[A-Za-z0-9_.:-]{1,128}$/u;

@Controller('ads/mcp')
export class AdsMcpController {
  constructor(
    @Inject(AUTH_CONTEXT_RESOLVER) private readonly auth: AuthContextResolver,
    private readonly mcp: AdsMcpApplicationService,
  ) {}

  @Get(':connectionId/tools')
  discover(@Headers() headers: Record<string, string | undefined>, @Param('connectionId') id: string) {
    return this.run(headers, id, actor => this.mcp.discover(actor, id));
  }

  @Post(':connectionId/invoke')
  invoke(@Headers() headers: Record<string, string | undefined>, @Param('connectionId') id: string, @Body() body: unknown) {
    return this.run(headers, id, actor => {
      const value = body as { tool?: unknown } | null;
      if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).join() !== 'tool' ||
          typeof value.tool !== 'string' || !TOOL.test(value.tool)) throw new HttpException({ code: 'INPUT_INVALID' }, 400);
      return this.mcp.invoke(actor, id, value.tool);
    });
  }

  private async run(
    headers: Record<string, string | undefined>, id: string,
    operation: (actor: NonNullable<ReturnType<AuthContextResolver['resolve']>>) => Promise<unknown>,
  ) {
    try {
      const actor = this.auth.resolve({ headers });
      if (!actor || actor.isDemo || actor.role !== 'admin') throw new HttpException({ code: 'FORBIDDEN' }, 403);
      if (!CONNECTION_ID.test(id)) throw new HttpException({ code: 'INPUT_INVALID' }, 400);
      return await operation(actor);
    } catch (error) {
      if (error instanceof HttpException) throw error;
      if (error instanceof McpRuntimeError) throw new HttpException({ code: error.code }, error.status);
      throw new HttpException({ code: 'MCP_UNAVAILABLE' }, 503);
    }
  }
}
