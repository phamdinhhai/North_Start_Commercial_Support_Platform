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
import { WorkflowAutomationService } from '../application/automation/workflow-automation.service';
import { AUTH_CONTEXT_RESOLVER, type AuthContext, type AuthContextResolver } from '../ports/auth';
import { WorkflowAutomationError } from '../ports/workflow-automation';

const ALLOWED_RUNS_QUERY_KEYS = new Set(['limit']);
const ALLOWED_ACTIONS_QUERY_KEYS = new Set(['limit', 'status']);

/**
 * Bounded Internal Workflow Automation HTTP Surface (NCB-WF-01).
 *
 * Guardrails:
 * - Admin & Manager only (`sales`/`viewer`/demo -> 403; unauth -> 401).
 * - Workspace comes solely from server-verified `AUTH_CONTEXT_RESOLVER` (I-09).
 * - `Cache-Control: no-store` on every response; sanitized error codes only.
 * - Advisory findings only; zero autonomous mutation or outbound dispatch (I-03).
 */
@Controller('automation')
export class WorkflowAutomationController {
  constructor(
    @Inject(AUTH_CONTEXT_RESOLVER) private readonly auth: AuthContextResolver,
    @Inject(WorkflowAutomationService) private readonly service: WorkflowAutomationService,
  ) {}

  private async run<T>(
    headers: Record<string, string | undefined>,
    action: (ctx: AuthContext | null) => Promise<T>,
  ): Promise<T> {
    try {
      const ctx = this.auth.resolve({ headers });
      return await action(ctx);
    } catch (error) {
      if (error instanceof HttpException) throw error;
      if (error instanceof WorkflowAutomationError) {
        throw new HttpException({ code: error.code }, error.status);
      }
      throw new HttpException({ code: 'AUTOMATION_UNAVAILABLE' }, 503);
    }
  }

  private parseBoundedLimit(raw: string | undefined): number | undefined {
    if (raw === undefined) return undefined;
    if (!/^\d+$/.test(raw)) throw new WorkflowAutomationError('INPUT_INVALID', 400);
    const parsed = Number(raw);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 50) {
      throw new WorkflowAutomationError('INPUT_INVALID', 400);
    }
    return parsed;
  }

  @Get('rules')
  @Header('Cache-Control', 'no-store')
  getRules(@Headers() headers: Record<string, string | undefined>) {
    return this.run(headers, (ctx) => this.service.getRules(ctx));
  }

  @Post('rules')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 16_384 })
  updateRules(
    @Headers() headers: Record<string, string | undefined>,
    @Body() body: unknown,
  ) {
    return this.run(headers, (ctx) => this.service.updateRules(ctx, body));
  }

  @Post('evaluate')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 4096 })
  evaluate(
    @Headers() headers: Record<string, string | undefined>,
    @Body() body: unknown,
  ) {
    return this.run(headers, (ctx) => this.service.evaluate(ctx, body));
  }

  @Post('draft-from-prompt')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 4096 })
  draftFromPrompt(
    @Headers() headers: Record<string, string | undefined>,
    @Body() body: unknown,
  ) {
    return this.run(headers, (ctx) => this.service.draftFromPrompt(ctx, body));
  }

  @Post('drafts/dry-run')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 8192 })
  dryRunDraft(
    @Headers() headers: Record<string, string | undefined>,
    @Body() body: unknown,
  ) {
    return this.run(headers, (ctx) => this.service.dryRunDraft(ctx, body));
  }

  @Post('drafts/save')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 8192 })
  saveVersionedDraft(
    @Headers() headers: Record<string, string | undefined>,
    @Body() body: unknown,
  ) {
    return this.run(headers, (ctx) => this.service.saveVersionedDraft(ctx, body));
  }

  @Get('drafts')
  @Header('Cache-Control', 'no-store')
  listSavedDrafts(@Headers() headers: Record<string, string | undefined>) {
    return this.run(headers, (ctx) => this.service.listSavedDrafts(ctx));
  }

  @Post('drafts/:draftId/activate')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 4096 })
  activateSavedDraft(
    @Headers() headers: Record<string, string | undefined>,
    @Param('draftId') draftId: string,
    @Body() body: unknown,
  ) {
    return this.run(headers, (ctx) => this.service.activateSavedDraft(ctx, draftId, body));
  }

  @Post('drafts/:draftId/pause')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  pauseSavedDraft(
    @Headers() headers: Record<string, string | undefined>,
    @Param('draftId') draftId: string,
  ) {
    return this.run(headers, (ctx) => this.service.pauseSavedDraft(ctx, draftId));
  }

  @Get('runs')
  @Header('Cache-Control', 'no-store')
  listRuns(
    @Headers() headers: Record<string, string | undefined>,
    @Query() query: Record<string, unknown>,
  ) {
    return this.run(headers, (ctx) => {
      for (const [key, value] of Object.entries(query)) {
        if (!ALLOWED_RUNS_QUERY_KEYS.has(key) || typeof value !== 'string') {
          throw new WorkflowAutomationError('INPUT_INVALID', 400);
        }
      }
      const limit = this.parseBoundedLimit(query.limit as string | undefined);
      return this.service.listRuns(ctx, limit !== undefined ? { limit } : {});
    });
  }

  @Get('actions')
  @Header('Cache-Control', 'no-store')
  listActions(
    @Headers() headers: Record<string, string | undefined>,
    @Query() query: Record<string, unknown>,
  ) {
    return this.run(headers, (ctx) => {
      for (const [key, value] of Object.entries(query)) {
        if (!ALLOWED_ACTIONS_QUERY_KEYS.has(key) || typeof value !== 'string') {
          throw new WorkflowAutomationError('INPUT_INVALID', 400);
        }
      }
      const limit = this.parseBoundedLimit(query.limit as string | undefined);
      return this.service.listActions(ctx, {
        ...(limit !== undefined ? { limit } : {}),
        ...(query.status !== undefined ? { status: query.status } : {}),
      });
    });
  }

  @Post('actions/sync')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  syncCompletedWorkItems(@Headers() headers: Record<string, string | undefined>) {
    return this.run(headers, (ctx) => this.service.syncCompletedWorkItems(ctx));
  }

  @Post('actions/:findingId/resolve')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 8192 })
  resolveAction(
    @Headers() headers: Record<string, string | undefined>,
    @Param('findingId') findingId: string,
    @Body() body: unknown,
  ) {
    return this.run(headers, (ctx) => this.service.resolveAction(ctx, findingId, body));
  }

  @Post('actions/:findingId/cancel')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 8192 })
  cancelAction(
    @Headers() headers: Record<string, string | undefined>,
    @Param('findingId') findingId: string,
    @Body() body: unknown,
  ) {
    return this.run(headers, (ctx) => this.service.cancelAction(ctx, findingId, body));
  }
}
