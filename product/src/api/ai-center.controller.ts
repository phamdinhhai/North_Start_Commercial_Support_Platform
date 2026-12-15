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
import { DurableAgentRuntimeService } from '../application/assist/durable-agent-runtime.service';
import { AUTH_CONTEXT_RESOLVER, type AuthContext, type AuthContextResolver } from '../ports/auth';
import { CommercialToolError } from '../ports/commercial-tool-registry';
import { DurableAgentRuntimeError } from '../ports/durable-agent-runtime';
import { KnowledgeError } from '../ports/knowledge';
import { NativeCrmError } from '../ports/native-crm';
import { PilotDomainError } from '../ports/pilot-loop.types';
import { RevenueContinuityError } from '../ports/revenue-continuity';
import { WorkflowAutomationError } from '../ports/workflow-automation';

/**
 * H2 AI Center HTTP Surface (`AIP-05` Durable Agent Runtime & `AUT-T03 / AG-06` ActionProposal Lifecycle).
 *
 * Guardrails:
 * - `Cache-Control: no-store` on every route.
 * - Server-resolved `AuthContext` only; strict per-agent RBAC and I-09 Lead scoping.
 * - Sanitized machine-readable `{ code }` errors only (never leaks stack traces or internals).
 */
@Controller('ai-center')
export class AiCenterController {
  constructor(
    @Inject(AUTH_CONTEXT_RESOLVER) private readonly auth: AuthContextResolver,
    @Inject(DurableAgentRuntimeService) private readonly runtime: DurableAgentRuntimeService,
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
      if (
        error instanceof DurableAgentRuntimeError ||
        error instanceof CommercialToolError ||
        error instanceof NativeCrmError ||
        error instanceof KnowledgeError ||
        error instanceof RevenueContinuityError ||
        error instanceof WorkflowAutomationError ||
        error instanceof PilotDomainError
      ) {
        throw new HttpException({ code: error.code }, error.status);
      }
      throw new HttpException({ code: 'AI_CENTER_UNAVAILABLE' }, 503);
    }
  }

  @Get('agents')
  @Header('Cache-Control', 'no-store')
  listAgents(@Headers() headers: Record<string, string | undefined>) {
    return this.run(headers, async (ctx) => ({
      items: this.runtime.listAgentCatalog(ctx),
    }));
  }

  @Get('runs')
  @Header('Cache-Control', 'no-store')
  listRuns(
    @Headers() headers: Record<string, string | undefined>,
    @Query('agentId') agentId?: string,
    @Query('limit') limit?: string,
  ) {
    return this.run(headers, async (ctx) => ({
      items: await this.runtime.listRuns(ctx, { agentId, limit }),
    }));
  }

  @Get('runs/:runId')
  @Header('Cache-Control', 'no-store')
  getRun(
    @Headers() headers: Record<string, string | undefined>,
    @Param('runId') runId: string,
  ) {
    return this.run(headers, (ctx) => this.runtime.getRun(ctx, runId));
  }

  @Post('runs/sales-daily-brief')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 8192 })
  runSalesDailyBrief(
    @Headers() headers: Record<string, string | undefined>,
    @Body() body: unknown,
  ) {
    return this.run(headers, (ctx) => this.runtime.runSalesDailyBrief(ctx, body));
  }

  @Post('runs/:agentId')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 8192 })
  runAgent(
    @Headers() headers: Record<string, string | undefined>,
    @Param('agentId') agentId: string,
    @Body() body: unknown,
  ) {
    return this.run(headers, (ctx) => this.runtime.runAgent(ctx, agentId, body));
  }

  @Get('proposals')
  @Header('Cache-Control', 'no-store')
  listProposals(
    @Headers() headers: Record<string, string | undefined>,
    @Query('status') status?: string,
    @Query('limit') limit?: string,
  ) {
    return this.run(headers, async (ctx) => ({
      items: await this.runtime.listProposals(ctx, { status, limit }),
    }));
  }

  @Post('proposals/:proposalId/review')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 4096 })
  reviewProposal(
    @Headers() headers: Record<string, string | undefined>,
    @Param('proposalId') proposalId: string,
    @Body() body: unknown,
  ) {
    return this.run(headers, (ctx) => this.runtime.reviewProposal(ctx, proposalId, body));
  }

  @Post('proposals/:proposalId/execute-work-item')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 4096 })
  executeProposalAsWorkItem(
    @Headers() headers: Record<string, string | undefined>,
    @Param('proposalId') proposalId: string,
    @Body() body: unknown,
  ) {
    return this.run(headers, (ctx) => this.runtime.executeProposalAsWorkItem(ctx, proposalId, body));
  }
}
