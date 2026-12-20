import { Body, Controller, Get, Header, Headers, HttpCode, HttpException, Inject, Param, Post, Query } from '@nestjs/common';
import { RouteConfig } from '@nestjs/platform-fastify';
import { BusinessGovernanceService } from '../application/governance/business-governance.service';
import { AUTH_CONTEXT_RESOLVER, type AuthContext, type AuthContextResolver } from '../ports/auth';
import { BusinessGovernanceError } from '../ports/business-governance';
import { PilotDomainError } from '../ports/pilot-loop.types';

type H = Record<string, string | undefined>;

/**
 * Business governance HTTP surface (BG-05 / BG-14 / BG-15).
 * Workspace comes ONLY from the server-verified auth context (I-09); responses are `no-store`.
 * Internal approvals never trigger external provider actions (I-03, O-ACTIONS HOLD).
 */
@Controller('governance')
export class BusinessGovernanceController {
  constructor(
    @Inject(AUTH_CONTEXT_RESOLVER) private readonly auth: AuthContextResolver,
    @Inject(BusinessGovernanceService) private readonly service: BusinessGovernanceService,
  ) {}

  private async run<T>(headers: H, action: (ctx: AuthContext | null) => Promise<T>): Promise<T> {
    try {
      return await action(this.auth.resolve({ headers }));
    } catch (error) {
      if (error instanceof HttpException) throw error;
      if (error instanceof BusinessGovernanceError) throw new HttpException({ code: error.code }, error.status);
      if (error instanceof PilotDomainError) throw new HttpException({ code: error.code }, error.status);
      throw new HttpException({ code: 'GOVERNANCE_UNAVAILABLE' }, 503);
    }
  }

  private limit(raw: string | undefined): number | undefined {
    if (raw === undefined) return undefined;
    if (!/^\d+$/.test(raw)) throw new BusinessGovernanceError('INPUT_INVALID', 400);
    return Number(raw);
  }

  @Post('approvals') @HttpCode(201) @Header('Cache-Control', 'no-store') @RouteConfig({ bodyLimit: 16_384 })
  createApproval(@Headers() h: H, @Body() body: unknown) {
    return this.run(h, (ctx) => this.service.createApproval(ctx, body));
  }

  @Get('approvals') @Header('Cache-Control', 'no-store')
  listApprovals(@Headers() h: H, @Query('status') status?: string, @Query('limit') limit?: string) {
    return this.run(h, (ctx) => this.service.listApprovals(ctx, { ...(status ? { status } : {}), limit: this.limit(limit) }));
  }

  @Post('approvals/:id/decision') @HttpCode(200) @Header('Cache-Control', 'no-store') @RouteConfig({ bodyLimit: 4096 })
  decideApproval(@Headers() h: H, @Param('id') id: string, @Body() body: unknown) {
    return this.run(h, (ctx) => this.service.decideApproval(ctx, id, body));
  }

  @Post('exceptions') @HttpCode(201) @Header('Cache-Control', 'no-store') @RouteConfig({ bodyLimit: 8192 })
  raiseException(@Headers() h: H, @Body() body: unknown) {
    return this.run(h, (ctx) => this.service.raiseException(ctx, body));
  }

  @Get('exceptions') @Header('Cache-Control', 'no-store')
  listExceptions(@Headers() h: H, @Query('status') status?: string, @Query('limit') limit?: string) {
    return this.run(h, (ctx) => this.service.listExceptions(ctx, { ...(status ? { status } : {}), limit: this.limit(limit) }));
  }

  @Post('exceptions/:id/transition') @HttpCode(200) @Header('Cache-Control', 'no-store') @RouteConfig({ bodyLimit: 4096 })
  transitionException(@Headers() h: H, @Param('id') id: string, @Body() body: unknown) {
    return this.run(h, (ctx) => this.service.transitionException(ctx, id, body));
  }

  @Post('leads/:leadId/handoffs') @HttpCode(201) @Header('Cache-Control', 'no-store') @RouteConfig({ bodyLimit: 4096 })
  proposeHandoff(@Headers() h: H, @Param('leadId') leadId: string, @Body() body: unknown) {
    return this.run(h, (ctx) => this.service.proposeHandoff(ctx, leadId, body));
  }

  @Post('leads/:leadId/handoffs/:handoffId/transition') @HttpCode(200) @Header('Cache-Control', 'no-store') @RouteConfig({ bodyLimit: 4096 })
  transitionHandoff(@Headers() h: H, @Param('leadId') leadId: string, @Param('handoffId') handoffId: string, @Body() body: unknown) {
    return this.run(h, (ctx) => this.service.transitionHandoff(ctx, leadId, handoffId, body));
  }

  @Get('leads/:leadId/handoffs') @Header('Cache-Control', 'no-store')
  listHandoffs(@Headers() h: H, @Param('leadId') leadId: string) {
    return this.run(h, (ctx) => this.service.listHandoffEvents(ctx, leadId));
  }
}
