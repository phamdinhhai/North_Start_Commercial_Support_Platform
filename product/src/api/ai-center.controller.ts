import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Headers,
  HttpCode,
  HttpException,
  Inject,
  Optional,
  Param,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { RouteConfig } from '@nestjs/platform-fastify';
import { AiModelGatewayService } from '../application/assist/ai-model-gateway.service';
import { ModelManagementService } from '../application/assist/model-management.service';
import { CoreBrainService } from '../application/assist/core-brain.service';
import { listSkillsForRole } from '../application/assist/commercial-skill-registry';
import { CommercialSkillRunnerService } from '../application/assist/commercial-skill-runner.service';
import { DurableAgentRuntimeService } from '../application/assist/durable-agent-runtime.service';
import { MarketingIntelligenceAgentService } from '../application/assist/marketing-intelligence-agent.service';
import { UniversalCopilotService } from '../application/assist/universal-copilot.service';
import { AUTH_CONTEXT_RESOLVER, type AuthContext, type AuthContextResolver } from '../ports/auth';
import { CommercialToolError } from '../ports/commercial-tool-registry';
import { DurableAgentRuntimeError } from '../ports/durable-agent-runtime';
import { KnowledgeError } from '../ports/knowledge';
import { ModelProviderError } from '../ports/model-provider';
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
    @Optional() @Inject(AiModelGatewayService) private readonly gateway?: AiModelGatewayService,
    @Optional() @Inject(ModelManagementService) private readonly modelManagement?: ModelManagementService,
    @Optional() @Inject(CoreBrainService) private readonly coreBrain?: CoreBrainService,
    @Optional() @Inject(UniversalCopilotService) private readonly copilot?: UniversalCopilotService,
    @Optional() @Inject(CommercialSkillRunnerService) private readonly skillRunner?: CommercialSkillRunnerService,
    @Optional() @Inject(MarketingIntelligenceAgentService) private readonly marketingAgent?: MarketingIntelligenceAgentService,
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
        error instanceof ModelProviderError ||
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

  @Post('runs/:runId/cancel')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  cancelRun(
    @Headers() headers: Record<string, string | undefined>,
    @Param('runId') runId: string,
  ) {
    return this.run(headers, (ctx) => this.runtime.cancelRun(ctx, runId));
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

  @Get('skills')
  @Header('Cache-Control', 'no-store')
  listSkills(@Headers() headers: Record<string, string | undefined>) {
    return this.run(headers, async (ctx) => {
      if (!ctx || !ctx.workspaceId?.trim() || !ctx.userId?.trim()) {
        throw new DurableAgentRuntimeError('UNAUTHORIZED', 401, 'Authenticated session required');
      }
      if (ctx.isDemo) throw new DurableAgentRuntimeError('FORBIDDEN', 403, 'Demo actor denied');
      return { items: listSkillsForRole(ctx.role) };
    });
  }

  @Post('skills/:skillId/execute')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 8192 })
  executeSkill(
    @Headers() headers: Record<string, string | undefined>,
    @Param('skillId') skillId: string,
    @Body() body: unknown,
  ) {
    return this.run(headers, async (ctx) => {
      if (!this.skillRunner) throw new HttpException({ code: 'SKILL_RUNNER_UNAVAILABLE' }, 503);
      return this.skillRunner.executeSkill(ctx, skillId, body);
    });
  }

  @Get('gateway')
  @Header('Cache-Control', 'no-store')
  getGatewayPolicy(@Headers() headers: Record<string, string | undefined>) {
    return this.run(headers, async (ctx) => {
      if (!this.gateway) throw new HttpException({ code: 'AI_GATEWAY_UNAVAILABLE' }, 503);
      return typeof this.gateway.getWorkspacePolicyAsync === 'function'
        ? this.gateway.getWorkspacePolicyAsync(ctx)
        : this.gateway.getWorkspacePolicy(ctx);
    });
  }

  @Post('gateway/policy')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 8192 })
  updateGatewayPolicy(
    @Headers() headers: Record<string, string | undefined>,
    @Body() body: unknown,
  ) {
    return this.run(headers, async (ctx) => {
      if (!this.gateway) throw new HttpException({ code: 'AI_GATEWAY_UNAVAILABLE' }, 503);
      return typeof this.gateway.updateWorkspacePolicyAsync === 'function'
        ? this.gateway.updateWorkspacePolicyAsync(ctx, body)
        : this.gateway.updateWorkspacePolicy(ctx, body);
    });
  }

  @Get('models')
  @Header('Cache-Control', 'no-store')
  listManagedModels(@Headers() headers: Record<string, string | undefined>) {
    return this.run(headers, async (ctx) => {
      if (!this.modelManagement) throw new HttpException({ code: 'MODEL_MANAGEMENT_UNAVAILABLE' }, 503);
      return { catalog: this.modelManagement.catalog(ctx), ...(await this.modelManagement.snapshot(ctx)) };
    });
  }

  @Post('models/connections')
  @HttpCode(201)
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 4096 })
  addManagedConnection(@Headers() headers: Record<string, string | undefined>, @Body() body: unknown) {
    return this.run(headers, async (ctx) => {
      if (!this.modelManagement) throw new HttpException({ code: 'MODEL_MANAGEMENT_UNAVAILABLE' }, 503);
      return this.modelManagement.addConnection(ctx, body);
    });
  }

  @Get('models/connections/:connectionId/discover')
  @Header('Cache-Control', 'no-store')
  discoverManagedModels(@Headers() headers: Record<string, string | undefined>, @Param('connectionId') connectionId: string) {
    return this.run(headers, async (ctx) => {
      if (!this.modelManagement) throw new HttpException({ code: 'MODEL_MANAGEMENT_UNAVAILABLE' }, 503);
      return this.modelManagement.discoverModels(ctx, connectionId);
    });
  }

  @Post('models/connections/:connectionId/models')
  @HttpCode(201)
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 4096 })
  registerManagedModel(@Headers() headers: Record<string, string | undefined>, @Param('connectionId') connectionId: string, @Body() body: unknown) {
    return this.run(headers, async (ctx) => {
      if (!this.modelManagement) throw new HttpException({ code: 'MODEL_MANAGEMENT_UNAVAILABLE' }, 503);
      return this.modelManagement.registerModel(ctx, connectionId, body);
    });
  }

  @Post('models/connections/:connectionId/test')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  testManagedConnection(@Headers() headers: Record<string, string | undefined>, @Param('connectionId') connectionId: string) {
    return this.run(headers, async (ctx) => {
      if (!this.modelManagement) throw new HttpException({ code: 'MODEL_MANAGEMENT_UNAVAILABLE' }, 503);
      return this.modelManagement.testConnection(ctx, connectionId);
    });
  }

  @Post('models/connections/:connectionId/models/:modelId/qualify')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  qualifyManagedModel(
    @Headers() headers: Record<string, string | undefined>,
    @Param('connectionId') connectionId: string,
    @Param('modelId') modelId: string,
    @Body() body?: { readonly capability?: string },
  ) {
    return this.run(headers, async (ctx) => {
      if (!this.modelManagement) throw new HttpException({ code: 'MODEL_MANAGEMENT_UNAVAILABLE' }, 503);
      const rawCap = typeof body?.capability === 'string' ? body.capability.trim() : '';
      if (rawCap && rawCap !== 'structured_output' && rawCap !== 'tool_calling' && rawCap !== 'text_generation') {
        throw new DurableAgentRuntimeError('INPUT_INVALID', 400, 'capability must be structured_output, tool_calling, or text_generation');
      }
      const capability = rawCap ? (rawCap as 'structured_output' | 'tool_calling' | 'text_generation') : undefined;
      return this.modelManagement.qualifyModel(ctx, connectionId, modelId, capability ? { capability } : undefined);
    });
  }

  @Post('models/assign')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 4096 })
  assignManagedModel(@Headers() headers: Record<string, string | undefined>, @Body() body: unknown) {
    return this.run(headers, async (ctx) => {
      if (!this.modelManagement) throw new HttpException({ code: 'MODEL_MANAGEMENT_UNAVAILABLE' }, 503);
      return this.modelManagement.assign(ctx, body);
    });
  }

  @Put('models/connections/:connectionId/credential')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 4096 })
  setManagedConnectionCredential(
    @Headers() headers: Record<string, string | undefined>,
    @Param('connectionId') connectionId: string,
    @Body() body: unknown,
  ) {
    return this.run(headers, async (ctx) => {
      if (!this.modelManagement) throw new HttpException({ code: 'MODEL_MANAGEMENT_UNAVAILABLE' }, 503);
      return this.modelManagement.setConnectionCredential(ctx, connectionId, body);
    });
  }

  @Delete('models/connections/:connectionId/credential')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  revokeManagedConnectionCredential(
    @Headers() headers: Record<string, string | undefined>,
    @Param('connectionId') connectionId: string,
  ) {
    return this.run(headers, async (ctx) => {
      if (!this.modelManagement) throw new HttpException({ code: 'MODEL_MANAGEMENT_UNAVAILABLE' }, 503);
      return this.modelManagement.revokeConnectionCredential(ctx, connectionId);
    });
  }

  @Post('models/connections/:connectionId/disable')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  disableManagedConnection(@Headers() headers: Record<string, string | undefined>, @Param('connectionId') connectionId: string) {
    return this.run(headers, async (ctx) => {
      if (!this.modelManagement) throw new HttpException({ code: 'MODEL_MANAGEMENT_UNAVAILABLE' }, 503);
      return this.modelManagement.disable(ctx, connectionId);
    });
  }

  @Post('core-brain/ask')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 8192 })
  askCoreBrain(@Headers() headers: Record<string, string | undefined>, @Body() body: unknown) {
    return this.run(headers, async (ctx) => {
      if (!this.coreBrain) throw new HttpException({ code: 'CORE_BRAIN_UNAVAILABLE' }, 503);
      if (!body || typeof body !== 'object' || Array.isArray(body)) throw new DurableAgentRuntimeError('INPUT_INVALID', 400, 'Body must be a JSON object');
      const obj = body as Record<string, unknown>;
      if (Object.keys(obj).some((k) => k !== 'question' && k !== 'maxToolSteps' && k !== 'intelligenceMode')) throw new DurableAgentRuntimeError('INPUT_INVALID', 400, 'Disallowed field in core-brain request');
      const rawMode = obj.intelligenceMode;
      const intelligenceMode = rawMode === 'fast' || rawMode === 'balanced' || rawMode === 'deep' || rawMode === 'research' ? rawMode : undefined;
      if (rawMode !== undefined && !intelligenceMode) throw new DurableAgentRuntimeError('INPUT_INVALID', 400, 'intelligenceMode must be fast, balanced, deep, or research');
      return this.coreBrain.ask(ctx, { question: obj.question as string, ...(intelligenceMode ? { intelligenceMode } : {}), ...(obj.maxToolSteps !== undefined ? { maxToolSteps: obj.maxToolSteps as number } : {}) });
    });
  }

  @Get('core-brain/runs')
  @Header('Cache-Control', 'no-store')
  listCoreBrainRuns(@Headers() headers: Record<string, string | undefined>, @Query('limit') limit?: string) {
    return this.run(headers, async (ctx) => {
      if (!this.coreBrain) throw new HttpException({ code: 'CORE_BRAIN_UNAVAILABLE' }, 503);
      return { items: await this.coreBrain.listRuns(ctx, { limit: limit ? Number(limit) : undefined }) };
    });
  }

  @Get('core-brain/runs/:runId')
  @Header('Cache-Control', 'no-store')
  getCoreBrainRun(@Headers() headers: Record<string, string | undefined>, @Param('runId') runId: string) {
    return this.run(headers, async (ctx) => {
      if (!this.coreBrain) throw new HttpException({ code: 'CORE_BRAIN_UNAVAILABLE' }, 503);
      return this.coreBrain.getRun(ctx, runId);
    });
  }

  @Get('agentops')
  @Header('Cache-Control', 'no-store')
  getAgentOps(@Headers() headers: Record<string, string | undefined>) {
    return this.run(headers, (ctx) => this.runtime.getAgentOpsMetrics(ctx));
  }

  @Post('runs/marketing-intelligence')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 4096 })
  runMarketingIntelligence(
    @Headers() headers: Record<string, string | undefined>,
    @Body() body?: { readonly limit?: number; readonly triggerKey?: string; readonly provider?: string },
  ) {
    return this.run(headers, async (ctx) => {
      if (!this.marketingAgent) throw new HttpException({ code: 'MARKETING_AGENT_UNAVAILABLE' }, 503);
      return this.marketingAgent.runMarketingIntelligence(ctx, body);
    });
  }

  @Post('runs/recover-interrupted')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 1024 })
  recoverInterruptedAgentRuns(
    @Headers() headers: Record<string, string | undefined>,
    @Body() body?: { readonly staleAfterMs?: number },
  ) {
    return this.run(headers, async (ctx) => {
      if (!this.marketingAgent) throw new HttpException({ code: 'MARKETING_AGENT_UNAVAILABLE' }, 503);
      return this.marketingAgent.recoverInterruptedAgentRuns(ctx, body);
    });
  }

  @Post('core-brain/recover-interrupted')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 1024 })
  recoverInterruptedCoreBrainRuns(
    @Headers() headers: Record<string, string | undefined>,
    @Body() body?: { readonly staleAfterMs?: number },
  ) {
    return this.run(headers, async (ctx) => {
      if (!this.coreBrain) throw new HttpException({ code: 'CORE_BRAIN_UNAVAILABLE' }, 503);
      return this.coreBrain.recoverInterruptedRuns(ctx, body);
    });
  }

  @Post('copilot/ask')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 8192 })
  askUniversalCopilot(
    @Headers() headers: Record<string, string | undefined>,
    @Body() body: unknown,
  ) {
    return this.run(headers, async (ctx) => {
      if (!this.copilot) throw new HttpException({ code: 'UNIVERSAL_COPILOT_UNAVAILABLE' }, 503);
      return this.copilot.ask(ctx, body);
    });
  }

  @Get('copilot/threads')
  @Header('Cache-Control', 'no-store')
  listCopilotThreads(@Headers() headers: Record<string, string | undefined>) {
    return this.run(headers, async (ctx) => {
      if (!this.copilot) throw new HttpException({ code: 'UNIVERSAL_COPILOT_UNAVAILABLE' }, 503);
      return { items: await this.copilot.listThreads(ctx) };
    });
  }

  @Get('copilot/threads/:threadId')
  @Header('Cache-Control', 'no-store')
  getCopilotThread(
    @Headers() headers: Record<string, string | undefined>,
    @Param('threadId') threadId: string,
  ) {
    return this.run(headers, async (ctx) => {
      if (!this.copilot) throw new HttpException({ code: 'UNIVERSAL_COPILOT_UNAVAILABLE' }, 503);
      return this.copilot.getThread(ctx, threadId);
    });
  }

  @Post('copilot/threads/:threadId/archive')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 256 })
  archiveCopilotThread(
    @Headers() headers: Record<string, string | undefined>,
    @Param('threadId') threadId: string,
    @Body() body: unknown,
  ) {
    return this.run(headers, async (ctx) => {
      if (!this.copilot) throw new HttpException({ code: 'UNIVERSAL_COPILOT_UNAVAILABLE' }, 503);
      if (!body || typeof body !== 'object' || !('archived' in body) ||
          typeof body.archived !== 'boolean' || Object.keys(body).length !== 1) {
        throw new HttpException({ code: 'INPUT_INVALID' }, 400);
      }
      return this.copilot.archiveThread(ctx, threadId, body.archived);
    });
  }

  @Delete('copilot/threads/:threadId')
  @Header('Cache-Control', 'no-store')
  deleteCopilotThread(
    @Headers() headers: Record<string, string | undefined>,
    @Param('threadId') threadId: string,
  ) {
    return this.run(headers, async (ctx) => {
      if (!this.copilot) throw new HttpException({ code: 'UNIVERSAL_COPILOT_UNAVAILABLE' }, 503);
      return this.copilot.deleteThread(ctx, threadId);
    });
  }
}
