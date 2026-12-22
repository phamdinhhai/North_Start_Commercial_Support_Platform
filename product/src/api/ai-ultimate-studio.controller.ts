import { Body, Controller, Delete, Get, Header, Headers, HttpCode, HttpException, Inject, Optional, Param, Post } from '@nestjs/common';
import { RouteConfig } from '@nestjs/platform-fastify';
import { AiStudioAndImprovementService } from '../application/assist/ai-studio-and-improvement.service';
import { ExecutiveMultiAgentService } from '../application/assist/executive-multi-agent.service';
import { MultimodalTabularService } from '../application/assist/multimodal-tabular.service';
import { ProactivePredictiveIntelligenceService } from '../application/assist/proactive-predictive-intelligence.service';
import { AUTH_CONTEXT_RESOLVER, type AuthContext, type AuthContextResolver } from '../ports/auth';
import { DurableAgentRuntimeError } from '../ports/durable-agent-runtime';
import { ModelProviderError, type ModelIntelligenceMode } from '../ports/model-provider';

/**
 * Ultimate AI Command Center, Executive Multi-Agent Collaboration, Multimodal Tabular/Document,
 * Proactive Statistical Intelligence, No-Code Agent/Skill Studio & Governed Self-Improvement HTTP API.
 */
@Controller('ai-center')
export class AiUltimateStudioController {
  constructor(
    @Inject(AUTH_CONTEXT_RESOLVER) private readonly auth: AuthContextResolver,
    @Optional() @Inject(ExecutiveMultiAgentService) private readonly executive?: ExecutiveMultiAgentService,
    @Optional() @Inject(MultimodalTabularService) private readonly tabular?: MultimodalTabularService,
    @Optional() @Inject(ProactivePredictiveIntelligenceService) private readonly proactive?: ProactivePredictiveIntelligenceService,
    @Optional() @Inject(AiStudioAndImprovementService) private readonly studio?: AiStudioAndImprovementService,
  ) {}

  private async run<T>(headers: Record<string, string | undefined>, fn: (ctx: AuthContext | null) => Promise<T>): Promise<T> {
    try {
      return await fn(this.auth.resolve({ headers }));
    } catch (err) {
      if (err instanceof HttpException) throw err;
      if (err instanceof DurableAgentRuntimeError || err instanceof ModelProviderError) {
        throw new HttpException({ code: err.code }, err.status);
      }
      throw new HttpException({ code: 'AI_STUDIO_UNAVAILABLE' }, 503);
    }
  }

  @Post('executive/root-cause-analysis')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 8_192 })
  runExecutiveRootCause(@Headers() headers: Record<string, string | undefined>, @Body() body: unknown) {
    return this.run(headers, async (ctx) => {
      if (!this.executive) throw new HttpException({ code: 'EXECUTIVE_AGENT_UNAVAILABLE' }, 503);
      const obj = body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
      const rawMode = typeof obj.intelligenceMode === 'string' ? obj.intelligenceMode : undefined;
      const intelligenceMode = rawMode === 'fast' || rawMode === 'balanced' || rawMode === 'deep' || rawMode === 'research'
        ? (rawMode as ModelIntelligenceMode) : undefined;
      return this.executive.runExecutiveRootCauseAnalysis(ctx, {
        ...(typeof obj.question === 'string' ? { question: obj.question } : {}),
        ...(intelligenceMode ? { intelligenceMode } : {}),
        ...(typeof obj.emitProposal === 'boolean' ? { emitProposal: obj.emitProposal } : {}),
      });
    });
  }

  @Post('multimodal/analyze-tabular')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 600_000 })
  analyzeTabular(@Headers() headers: Record<string, string | undefined>, @Body() body: unknown) {
    return this.run(headers, async (ctx) => {
      if (!this.tabular) throw new HttpException({ code: 'MULTIMODAL_TABULAR_UNAVAILABLE' }, 503);
      const obj = body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
      return this.tabular.analyzeTabularOrDocument(ctx, {
        format: obj.format as 'csv' | 'tsv' | 'json' | 'document_text',
        content: typeof obj.content === 'string' ? obj.content : '',
        ...(typeof obj.title === 'string' ? { title: obj.title } : {}),
        ...(typeof obj.question === 'string' ? { question: obj.question } : {}),
      });
    });
  }

  @Get('intelligence/proactive-signals')
  @Header('Cache-Control', 'no-store')
  getProactiveSignals(@Headers() headers: Record<string, string | undefined>) {
    return this.run(headers, async (ctx) => {
      if (!this.proactive) throw new HttpException({ code: 'PROACTIVE_AI_UNAVAILABLE' }, 503);
      return this.proactive.evaluateWorkspaceSignals(ctx, { emitProposals: false });
    });
  }

  @Post('intelligence/detect-anomalies')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 4096 })
  detectAnomalies(@Headers() headers: Record<string, string | undefined>) {
    return this.run(headers, async (ctx) => {
      if (!this.proactive) throw new HttpException({ code: 'PROACTIVE_AI_UNAVAILABLE' }, 503);
      return this.proactive.evaluateWorkspaceSignals(ctx, { emitProposals: true });
    });
  }

  @Get('studio/agents')
  @Header('Cache-Control', 'no-store')
  listCustomAgents(@Headers() headers: Record<string, string | undefined>) {
    return this.run(headers, async (ctx) => {
      if (!this.studio) throw new HttpException({ code: 'AI_STUDIO_UNAVAILABLE' }, 503);
      return { items: await this.studio.listCustomAgents(ctx) };
    });
  }

  @Post('studio/agents')
  @HttpCode(201)
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 16_384 })
  upsertCustomAgent(@Headers() headers: Record<string, string | undefined>, @Body() body: unknown) {
    return this.run(headers, async (ctx) => {
      if (!this.studio) throw new HttpException({ code: 'AI_STUDIO_UNAVAILABLE' }, 503);
      return { agent: await this.studio.upsertCustomAgent(ctx, body) };
    });
  }

  @Delete('studio/agents/:id')
  @Header('Cache-Control', 'no-store')
  archiveCustomAgent(@Headers() headers: Record<string, string | undefined>, @Param('id') id: string) {
    return this.run(headers, async (ctx) => {
      if (!this.studio) throw new HttpException({ code: 'AI_STUDIO_UNAVAILABLE' }, 503);
      return this.studio.archiveCustomAgent(ctx, id);
    });
  }

  @Get('studio/skills')
  @Header('Cache-Control', 'no-store')
  listCustomSkills(@Headers() headers: Record<string, string | undefined>) {
    return this.run(headers, async (ctx) => {
      if (!this.studio) throw new HttpException({ code: 'AI_STUDIO_UNAVAILABLE' }, 503);
      return { items: await this.studio.listCustomSkills(ctx) };
    });
  }

  @Post('studio/skills')
  @HttpCode(201)
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 16_384 })
  createCustomSkill(@Headers() headers: Record<string, string | undefined>, @Body() body: unknown) {
    return this.run(headers, async (ctx) => {
      if (!this.studio) throw new HttpException({ code: 'AI_STUDIO_UNAVAILABLE' }, 503);
      return { skill: await this.studio.createCustomSkill(ctx, body) };
    });
  }

  @Post('studio/skills/:id/approve')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 4096 })
  approveCustomSkill(@Headers() headers: Record<string, string | undefined>, @Param('id') id: string) {
    return this.run(headers, async (ctx) => {
      if (!this.studio) throw new HttpException({ code: 'AI_STUDIO_UNAVAILABLE' }, 503);
      return { skill: await this.studio.approveCustomSkill(ctx, id) };
    });
  }

  @Get('improvement/analytics')
  @Header('Cache-Control', 'no-store')
  getFeedbackAnalytics(@Headers() headers: Record<string, string | undefined>) {
    return this.run(headers, async (ctx) => {
      if (!this.studio) throw new HttpException({ code: 'AI_STUDIO_UNAVAILABLE' }, 503);
      return this.studio.getFeedbackAnalytics(ctx);
    });
  }

  @Get('improvement/proposals')
  @Header('Cache-Control', 'no-store')
  listImprovementProposals(@Headers() headers: Record<string, string | undefined>) {
    return this.run(headers, async (ctx) => {
      if (!this.studio) throw new HttpException({ code: 'AI_STUDIO_UNAVAILABLE' }, 503);
      return { items: await this.studio.listImprovementProposals(ctx) };
    });
  }

  @Post('improvement/proposals')
  @HttpCode(201)
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 16_384 })
  createImprovementProposal(@Headers() headers: Record<string, string | undefined>, @Body() body: unknown) {
    return this.run(headers, async (ctx) => {
      if (!this.studio) throw new HttpException({ code: 'AI_STUDIO_UNAVAILABLE' }, 503);
      return { proposal: await this.studio.createImprovementProposal(ctx, body) };
    });
  }

  @Post('improvement/proposals/:id/review')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 4_096 })
  reviewImprovementProposal(@Headers() headers: Record<string, string | undefined>, @Param('id') id: string, @Body() body: unknown) {
    return this.run(headers, async (ctx) => {
      if (!this.studio) throw new HttpException({ code: 'AI_STUDIO_UNAVAILABLE' }, 503);
      return { proposal: await this.studio.reviewImprovementProposal(ctx, id, body) };
    });
  }
}
