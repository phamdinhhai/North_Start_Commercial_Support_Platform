import { Body, Controller, Get, Header, Headers, HttpCode, HttpException, Inject, Optional, Param, Post } from '@nestjs/common';
import { RouteConfig } from '@nestjs/platform-fastify';
import { WorkflowAutomationService } from '../application/automation/workflow-automation.service';
import { AUTH_CONTEXT_RESOLVER, type AuthContext, type AuthContextResolver } from '../ports/auth';
import { DurableAgentRuntimeError } from '../ports/durable-agent-runtime';
import { WORKFORCE_GOVERNANCE_STORE, type WorkforceGovernanceStorePort } from '../ports/wave-c-workforce-governance';

@Controller('ai-center')
export class WorkforceGovernanceController {
  constructor(
    @Inject(AUTH_CONTEXT_RESOLVER) private readonly auth: AuthContextResolver,
    @Optional() @Inject(WORKFORCE_GOVERNANCE_STORE) private readonly gov?: WorkforceGovernanceStorePort | null,
    @Optional() @Inject(WorkflowAutomationService) private readonly automation?: WorkflowAutomationService,
  ) {}

  private async run<T>(headers: Record<string, string | undefined>, roles: readonly AuthContext['role'][], fn: (ctx: AuthContext) => Promise<T>): Promise<T> {
    const ctx = this.auth.resolve({ headers });
    if (!ctx || ctx.isDemo) throw new HttpException({ code: 'UNAUTHORIZED' }, 401);
    if (!roles.includes(ctx.role)) throw new HttpException({ code: 'FORBIDDEN' }, 403);
    if (!this.gov) throw new HttpException({ code: 'WORKFORCE_GOVERNANCE_UNAVAILABLE' }, 503);
    try {
      return await fn(ctx);
    } catch (err) {
      if (err instanceof HttpException) throw err;
      if (err instanceof DurableAgentRuntimeError) {
        throw new HttpException({ code: err.code, message: err.message }, err.status);
      }
      throw new HttpException({ code: 'INTERNAL' }, 500);
    }
  }

  @Get('workforce/schedules')
  @Header('Cache-Control', 'no-store')
  listSchedules(@Headers() headers: Record<string, string | undefined>) {
    return this.run(headers, ['admin', 'manager', 'sales'], async (ctx) => ({
      items: await this.gov!.listAgentSchedules(ctx.workspaceId),
    }));
  }

  @Post('workforce/schedules/:agentId')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 4096 })
  upsertSchedule(
    @Headers() headers: Record<string, string | undefined>,
    @Param('agentId') agentId: string,
    @Body() body: unknown,
  ) {
    return this.run(headers, ['admin', 'manager'], async (ctx) => {
      const obj = body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
      if (typeof obj.paused !== 'boolean') throw new DurableAgentRuntimeError('INPUT_INVALID', 400, 'paused boolean required');
      const scheduleCron = typeof obj.scheduleCron === 'string' && obj.scheduleCron.trim() ? obj.scheduleCron.trim().slice(0, 64) : null;
      return this.gov!.upsertAgentSchedule(ctx, agentId.trim(), {
        paused: obj.paused,
        scheduleCron,
        ...(typeof obj.ownerUserId === 'string' && obj.ownerUserId.trim() ? { ownerUserId: obj.ownerUserId.trim() } : {}),
        ...(Array.isArray(obj.allowedToolIds) ? { allowedToolIds: obj.allowedToolIds.map(String) } : {}),
        ...(obj.scopeFilterJson && typeof obj.scopeFilterJson === 'object' && !Array.isArray(obj.scopeFilterJson) ? { scopeFilterJson: obj.scopeFilterJson as Record<string, unknown> } : {}),
        ...(typeof obj.dailyBudgetMicroUsd === 'number' ? { dailyBudgetMicroUsd: obj.dailyBudgetMicroUsd } : {}),
        ...(typeof obj.maxRunsPerDay === 'number' ? { maxRunsPerDay: obj.maxRunsPerDay } : {}),
      });
    });
  }

  @Post('workforce/agents/:agentId/owner')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 2048 })
  transferOwner(
    @Headers() headers: Record<string, string | undefined>,
    @Param('agentId') agentId: string,
    @Body() body: unknown,
  ) {
    return this.run(headers, ['admin', 'manager'], async (ctx) => {
      const obj = body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
      const ownerUserId = typeof obj.ownerUserId === 'string' ? obj.ownerUserId.trim() : '';
      if (!ownerUserId || !this.gov?.transferAgentOwner) throw new DurableAgentRuntimeError('INPUT_INVALID', 400, 'ownerUserId required');
      return this.gov.transferAgentOwner(ctx, agentId.trim(), ownerUserId);
    });
  }

  @Post('workforce/agents/:agentId/revoke')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  revokeAgent(
    @Headers() headers: Record<string, string | undefined>,
    @Param('agentId') agentId: string,
  ) {
    return this.run(headers, ['admin'], async (ctx) => {
      if (!this.gov?.revokeAgentPolicy) throw new DurableAgentRuntimeError('INPUT_INVALID', 400, 'Revoke unsupported');
      return this.gov.revokeAgentPolicy(ctx, agentId.trim());
    });
  }

  @Get('workforce/runtime-policy')
  @Header('Cache-Control', 'no-store')
  getRuntimePolicy(@Headers() headers: Record<string, string | undefined>) {
    return this.run(headers, ['admin', 'manager'], async (ctx) => ({
      policy: (await this.gov?.getAiWorkspaceRuntimePolicy?.(ctx.workspaceId)) ?? {
        workspaceId: ctx.workspaceId, emergencyDisabled: false, emergencyReason: null, customRoutesJson: {},
      },
    }));
  }

  @Post('workforce/runtime-policy')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 4096 })
  upsertRuntimePolicy(
    @Headers() headers: Record<string, string | undefined>,
    @Body() body: unknown,
  ) {
    return this.run(headers, ['admin'], async (ctx) => {
      const obj = body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
      if (typeof obj.emergencyDisabled !== 'boolean' || !this.gov?.upsertAiWorkspaceRuntimePolicy) {
        throw new DurableAgentRuntimeError('INPUT_INVALID', 400, 'emergencyDisabled boolean required');
      }
      return this.gov.upsertAiWorkspaceRuntimePolicy(ctx, {
        emergencyDisabled: obj.emergencyDisabled,
        emergencyReason: typeof obj.emergencyReason === 'string' ? obj.emergencyReason.trim().slice(0, 300) : null,
        ...(obj.customRoutesJson && typeof obj.customRoutesJson === 'object' && !Array.isArray(obj.customRoutesJson)
          ? { customRoutesJson: obj.customRoutesJson as Record<string, unknown> } : {}),
      });
    });
  }

  @Post('proposals/:proposalId/edit')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 16_384 })
  editProposal(
    @Headers() headers: Record<string, string | undefined>,
    @Param('proposalId') proposalId: string,
    @Body() body: unknown,
  ) {
    return this.run(headers, ['admin', 'manager'], async (ctx) => {
      const obj = body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
      const expectedVersion = typeof obj.expectedVersion === 'number' && Number.isInteger(obj.expectedVersion) ? obj.expectedVersion : 0;
      if (expectedVersion < 1) throw new DurableAgentRuntimeError('INPUT_INVALID', 400, 'expectedVersion >= 1 required');
      return this.gov!.editProposalAndInvalidateApproval(ctx, proposalId, {
        expectedVersion,
        ...(typeof obj.title === 'string' ? { title: obj.title } : {}),
        ...(typeof obj.rationale === 'string' ? { rationale: obj.rationale } : {}),
        ...(obj.payloadJson && typeof obj.payloadJson === 'object' && !Array.isArray(obj.payloadJson) ? { payloadJson: obj.payloadJson as Record<string, unknown> } : {}),
        ...(typeof obj.expiresAt === 'string' || obj.expiresAt === null ? { expiresAt: obj.expiresAt as string | null } : {}),
      });
    });
  }

  @Post('proposals/:proposalId/dispatch')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 8_192 })
  dispatchProposal(
    @Headers() headers: Record<string, string | undefined>,
    @Param('proposalId') proposalId: string,
    @Body() body: unknown,
  ) {
    return this.run(headers, ['admin', 'manager'], async (ctx) => {
      const obj = body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
      const expectedVersion = typeof obj.expectedVersion === 'number' && Number.isInteger(obj.expectedVersion) ? obj.expectedVersion : 0;
      const idempotencyKey = typeof obj.idempotencyKey === 'string' ? obj.idempotencyKey.trim() : '';
      if (expectedVersion < 1 || !idempotencyKey || idempotencyKey.length > 128) {
        throw new DurableAgentRuntimeError('INPUT_INVALID', 400, 'expectedVersion >= 1 and idempotencyKey are required');
      }
      const killSwitchActive = this.automation ? await this.automation.isKillSwitchActive(ctx.workspaceId) : false;
      return this.gov!.dispatchGovernedProposal(ctx, proposalId, { expectedVersion, idempotencyKey, killSwitchActive });
    });
  }
}
