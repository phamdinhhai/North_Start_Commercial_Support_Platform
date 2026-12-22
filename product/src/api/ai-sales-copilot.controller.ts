import {
  Body,
  Controller,
  Get,
  Header,
  Headers,
  HttpCode,
  HttpException,
  Inject,
  Optional,
  Param,
  Post,
} from '@nestjs/common';
import { RouteConfig } from '@nestjs/platform-fastify';
import {
  AiSalesCopilotError,
  AiSalesCopilotService,
} from '../application/assist/ai-sales-copilot.service';
import { CommercialIntelligenceAgentsService } from '../application/assist/commercial-intelligence-agents.service';
import { AUTH_CONTEXT_RESOLVER, type AuthContext, type AuthContextResolver } from '../ports/auth';
import { CommercialToolError } from '../ports/commercial-tool-registry';
import { KnowledgeError } from '../ports/knowledge';
import { NativeCrmError } from '../ports/native-crm';
import { PilotDomainError } from '../ports/pilot-loop.types';
import { RevenueContinuityError } from '../ports/revenue-continuity';
import { SourceIntegrationError } from '../ports/source-observation';
import { WorkflowAutomationError } from '../ports/workflow-automation';

/**
 * 4-Tier AI Sales Copilot HTTP Surface (J05).
 *
 * Guardrails:
 * - Strictly I-03 draft-only: zero autonomous mutation or outbound dispatch.
 * - Roles: admin, manager, sales only; viewer/demo -> 403; unauth -> 401.
 * - Lead analysis enforces I-09 Lead-scoped RBAC via PilotLoopService + LeadAccessPolicy.
 * - `Cache-Control: no-store` on every response; sanitized error codes only.
 */
@Controller('copilot')
export class AiSalesCopilotController {
  constructor(
    @Inject(AUTH_CONTEXT_RESOLVER) private readonly auth: AuthContextResolver,
    @Inject(AiSalesCopilotService) private readonly service: AiSalesCopilotService,
    @Optional() @Inject(CommercialIntelligenceAgentsService) private readonly agents?: CommercialIntelligenceAgentsService,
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
        error instanceof AiSalesCopilotError ||
        error instanceof CommercialToolError ||
        error instanceof SourceIntegrationError ||
        error instanceof KnowledgeError ||
        error instanceof NativeCrmError ||
        error instanceof RevenueContinuityError ||
        error instanceof WorkflowAutomationError ||
        error instanceof PilotDomainError
      ) {
        throw new HttpException({ code: error.code }, error.status);
      }
      throw new HttpException({ code: 'COPILOT_UNAVAILABLE' }, 503);
    }
  }

  @Post('analyze-conversation')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 8192 })
  analyzeConversation(
    @Headers() headers: Record<string, string | undefined>,
    @Body() body: unknown,
  ) {
    return this.run(headers, (ctx) => this.service.analyzeConversation(ctx, body));
  }

  @Post('analyze-lead')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 8192 })
  analyzeLead(
    @Headers() headers: Record<string, string | undefined>,
    @Body() body: unknown,
  ) {
    return this.run(headers, (ctx) => this.service.analyzeLead(ctx, body));
  }

  @Post('corrections')
  @HttpCode(201)
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 16_384 })
  recordCorrection(
    @Headers() headers: Record<string, string | undefined>,
    @Body() body: unknown,
  ) {
    return this.run(headers, (ctx) => {
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        throw new AiSalesCopilotError('INPUT_INVALID', 400);
      }
      const { leadId, ...rest } = body as Record<string, unknown>;
      if (typeof leadId !== 'string') {
        throw new AiSalesCopilotError('INPUT_INVALID', 400);
      }
      return this.service.recordCorrection(ctx, leadId, rest);
    });
  }

  @Get('corrections/:leadId')
  @Header('Cache-Control', 'no-store')
  listCorrections(
    @Headers() headers: Record<string, string | undefined>,
    @Param('leadId') leadId: string,
  ) {
    return this.run(headers, async (ctx) => ({
      items: await this.service.listCorrectionsForLead(ctx, leadId),
    }));
  }

  @Get('tools')
  @Header('Cache-Control', 'no-store')
  listTools(@Headers() headers: Record<string, string | undefined>) {
    return this.run(headers, async (ctx) => {
      if (!this.agents) throw new HttpException({ code: 'COPILOT_UNAVAILABLE' }, 503);
      return { items: await this.agents.listAuthorizedToolsAsync(ctx) };
    });
  }

  @Post('manager-brief')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 4096 })
  managerBrief(@Headers() headers: Record<string, string | undefined>) {
    return this.run(headers, async (ctx) => {
      if (!this.agents) throw new HttpException({ code: 'COPILOT_UNAVAILABLE' }, 503);
      return this.agents.generateManagerOpsBrief(ctx);
    });
  }

  @Post('customer-intelligence')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 8192 })
  customerIntelligence(
    @Headers() headers: Record<string, string | undefined>,
    @Body() body: unknown,
  ) {
    return this.run(headers, async (ctx) => {
      if (!this.agents) throw new HttpException({ code: 'COPILOT_UNAVAILABLE' }, 503);
      return this.agents.generateCustomerIntelligence(ctx, body);
    });
  }

  @Post('knowledge-steward')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 4096 })
  knowledgeSteward(@Headers() headers: Record<string, string | undefined>) {
    return this.run(headers, async (ctx) => {
      if (!this.agents) throw new HttpException({ code: 'COPILOT_UNAVAILABLE' }, 503);
      return this.agents.generateKnowledgeStewardBrief(ctx);
    });
  }
}
