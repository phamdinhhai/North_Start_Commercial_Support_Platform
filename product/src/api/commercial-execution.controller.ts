import { Body, Controller, Get, Header, Headers, HttpCode, HttpException, Inject, Optional, Param, Post, Query } from '@nestjs/common';
import { RouteConfig } from '@nestjs/platform-fastify';
import { CommercialExecutionService } from '../application/operations/commercial-execution.service';
import {
  ConversationQualificationError,
  ConversationQualificationProposalService,
} from '../application/assist/conversation-qualification-proposal.service';
import { AUTH_CONTEXT_RESOLVER, type AuthContext, type AuthContextResolver } from '../ports/auth';
import { CommercialExecutionError } from '../ports/commercial-execution';
import { PilotDomainError } from '../ports/pilot-loop.types';

type H = Record<string, string | undefined>;

/**
 * Persistent Waves B & C Execution HTTP Surface:
 * BG-04 Qualification Candidates, BG-07 Lead Pool & Reclaim + Assignment History,
 * BG-09 Persistent Nurture Enrollment, BG-13 Versioned Bounded Workflow DAG.
 */
@Controller('execution')
export class CommercialExecutionController {
  constructor(
    @Inject(AUTH_CONTEXT_RESOLVER) private readonly auth: AuthContextResolver,
    @Inject(CommercialExecutionService) private readonly service: CommercialExecutionService,
    @Optional() @Inject(ConversationQualificationProposalService) private readonly qualificationProposer?: ConversationQualificationProposalService,
  ) {}

  private async run<T>(headers: H, action: (ctx: AuthContext | null) => Promise<T>): Promise<T> {
    try {
      return await action(this.auth.resolve({ headers }));
    } catch (error) {
      if (error instanceof HttpException) throw error;
      if (error instanceof CommercialExecutionError) throw new HttpException({ code: error.code, message: error.message }, error.status);
      if (error instanceof ConversationQualificationError) throw new HttpException({ code: error.code, message: error.message }, error.status);
      if (error instanceof PilotDomainError) throw new HttpException({ code: error.code }, error.status);
      throw new HttpException({ code: 'COMMERCIAL_EXECUTION_UNAVAILABLE' }, 503);
    }
  }

  private limit(raw: string | undefined): number | undefined {
    if (raw === undefined) return undefined;
    if (!/^\d+$/.test(raw)) throw new CommercialExecutionError('INPUT_INVALID', 400);
    return Number(raw);
  }

  @Post('candidates') @HttpCode(201) @Header('Cache-Control', 'no-store') @RouteConfig({ bodyLimit: 8192 })
  createCandidate(@Headers() h: H, @Body() body: unknown) {
    return this.run(h, (ctx) => this.service.createCandidate(ctx, body));
  }

  @Post('candidates/propose-from-conversation') @HttpCode(201) @Header('Cache-Control', 'no-store') @RouteConfig({ bodyLimit: 4096 })
  proposeFromConversation(@Headers() h: H, @Body() body: { readonly conversationId?: string; readonly connectionId?: string | null }) {
    return this.run(h, (ctx) => {
      if (!this.qualificationProposer) throw new ConversationQualificationError('QUALIFICATION_PROPOSER_UNAVAILABLE', 503);
      return this.qualificationProposer.proposeFromConversation(ctx, {
        conversationId: String(body?.conversationId ?? ''),
        connectionId: body?.connectionId ?? null,
      });
    });
  }

  @Get('candidates') @Header('Cache-Control', 'no-store')
  listCandidates(@Headers() h: H, @Query('status') status?: string, @Query('sourceRef') sourceRef?: string, @Query('limit') limit?: string) {
    return this.run(h, (ctx) => this.service.listCandidates(ctx, { ...(status ? { status } : {}), ...(sourceRef ? { sourceRef } : {}), limit: this.limit(limit) }));
  }

  @Post('candidates/:id/decision') @HttpCode(200) @Header('Cache-Control', 'no-store') @RouteConfig({ bodyLimit: 4096 })
  decideCandidate(@Headers() h: H, @Param('id') id: string, @Body() body: unknown) {
    return this.run(h, (ctx) => this.service.decideCandidate(ctx, id, body));
  }

  @Get('lead-pool') @Header('Cache-Control', 'no-store')
  listPool(@Headers() h: H, @Query('poolStatus') poolStatus?: string, @Query('limit') limit?: string) {
    return this.run(h, (ctx) => this.service.listPoolLeads(ctx, { ...(poolStatus ? { poolStatus } : {}), limit: this.limit(limit) }));
  }

  @Post('leads/:leadId/reclaim') @HttpCode(200) @Header('Cache-Control', 'no-store') @RouteConfig({ bodyLimit: 4096 })
  reclaimLead(@Headers() h: H, @Param('leadId') leadId: string, @Body() body: unknown) {
    return this.run(h, (ctx) => this.service.reclaimLeadToPool(ctx, leadId, body));
  }

  @Post('leads/:leadId/claim') @HttpCode(200) @Header('Cache-Control', 'no-store') @RouteConfig({ bodyLimit: 4096 })
  claimLead(@Headers() h: H, @Param('leadId') leadId: string, @Body() body: unknown) {
    return this.run(h, (ctx) => this.service.claimLeadFromPool(ctx, leadId, body));
  }

  @Get('leads/:leadId/assignment-history') @Header('Cache-Control', 'no-store')
  listAssignmentHistory(@Headers() h: H, @Param('leadId') leadId: string) {
    return this.run(h, (ctx) => this.service.listAssignmentHistory(ctx, leadId));
  }

  @Post('nurture') @HttpCode(201) @Header('Cache-Control', 'no-store') @RouteConfig({ bodyLimit: 4096 })
  enrollNurture(@Headers() h: H, @Body() body: unknown) {
    return this.run(h, (ctx) => this.service.enrollNurture(ctx, body));
  }

  @Get('nurture') @Header('Cache-Control', 'no-store')
  listNurture(@Headers() h: H, @Query('leadId') leadId?: string, @Query('limit') limit?: string) {
    return this.run(h, (ctx) => this.service.listNurtureEnrollments(ctx, { ...(leadId ? { leadId } : {}), limit: this.limit(limit) }));
  }

  @Post('nurture/:id/trigger') @HttpCode(200) @Header('Cache-Control', 'no-store') @RouteConfig({ bodyLimit: 4096 })
  applyNurtureTrigger(@Headers() h: H, @Param('id') id: string, @Body() body: unknown) {
    return this.run(h, (ctx) => this.service.applyNurtureTrigger(ctx, id, body));
  }

  @Post('workflows/templates') @HttpCode(201) @Header('Cache-Control', 'no-store') @RouteConfig({ bodyLimit: 8192 })
  publishTemplate(@Headers() h: H, @Body() body: unknown) {
    return this.run(h, (ctx) => this.service.publishWorkflowTemplate(ctx, body));
  }

  @Get('workflows/templates') @Header('Cache-Control', 'no-store')
  listTemplates(@Headers() h: H) {
    return this.run(h, (ctx) => this.service.listWorkflowTemplates(ctx));
  }

  @Post('workflows/instances') @HttpCode(201) @Header('Cache-Control', 'no-store') @RouteConfig({ bodyLimit: 4096 })
  startInstance(@Headers() h: H, @Body() body: unknown) {
    return this.run(h, (ctx) => this.service.startWorkflowInstance(ctx, body));
  }

  @Get('workflows/instances') @Header('Cache-Control', 'no-store')
  listInstances(@Headers() h: H, @Query('limit') limit?: string) {
    return this.run(h, (ctx) => this.service.listWorkflowInstances(ctx, this.limit(limit)));
  }

  @Post('workflows/instances/:id/steps') @HttpCode(200) @Header('Cache-Control', 'no-store') @RouteConfig({ bodyLimit: 4096 })
  recordStep(@Headers() h: H, @Param('id') id: string, @Body() body: unknown) {
    return this.run(h, (ctx) => this.service.recordWorkflowStep(ctx, id, body));
  }
}
