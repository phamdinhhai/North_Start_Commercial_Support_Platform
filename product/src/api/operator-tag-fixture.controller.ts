import { Body, Controller, Get, Header, Headers, HttpException, Inject, Param, Post } from '@nestjs/common';
import { RouteConfig } from '@nestjs/platform-fastify';
import { isGovernedActionError, type ActionProposal } from '../domain/governed-action/governed-action.types';
import { AUTH_CONTEXT_RESOLVER, type AuthContext, type AuthContextResolver } from '../ports/auth';
import { OPERATOR_TAG_FIXTURE, type OperatorTagFixtureCommands } from '../ports/operator-tag-fixture';
import { SourceIntegrationError } from '../ports/source-observation';

const id = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u;
const invalid = () => new SourceIntegrationError('INPUT_INVALID', 400);
const denied = () => new SourceIntegrationError('CONNECTION_REVOKED', 403);
const statuses: Record<string, number> = {
  ACTION_NOT_FOUND: 404, UNKNOWN_CAPABILITY: 404, ACTOR_NOT_AUTHORIZED: 403,
  SELF_APPROVAL_DENIED: 403, INVALID_INPUT: 400, INVALID_ARGUMENTS: 400,
  POLICY_UNAVAILABLE: 503,
};

@Controller('source-integrations')
export class OperatorTagFixtureController {
  constructor(
    @Inject(AUTH_CONTEXT_RESOLVER) private readonly auth: AuthContextResolver,
    @Inject(OPERATOR_TAG_FIXTURE) private readonly commands: OperatorTagFixtureCommands | null,
  ) {}

  @Get('governed-tag-fixtures')
  @Header('Cache-Control', 'no-store')
  discover(@Headers() headers: Record<string, string | undefined>) {
    return this.run(headers, async (ctx, actions) => ({
      executionEnvironment: 'synthetic_fixture', items: await actions.discover(ctx),
    }));
  }

  @Get('connections/:connectionId/governed-tag-proposals/:proposalId')
  @Header('Cache-Control', 'no-store')
  get(@Headers() headers: Record<string, string | undefined>, @Param('connectionId') connectionId: string,
    @Param('proposalId') proposalId: string) {
    return this.run(headers, async (ctx, actions) => {
      this.ids(connectionId, proposalId);
      return this.view((await actions.get(ctx, connectionId, proposalId)).proposal, ctx);
    });
  }

  @Post('connections/:connectionId/governed-tag-proposals/:proposalId/:stage')
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 4096 })
  stage(@Headers() headers: Record<string, string | undefined>, @Param('connectionId') connectionId: string,
    @Param('proposalId') proposalId: string, @Param('stage') stage: string, @Body() body: unknown) {
    return this.run(headers, async (ctx, actions) => {
      this.ids(connectionId, proposalId);
      if (!['preview', 'authorize', 'execute', 'verify'].includes(stage)) throw new SourceIntegrationError('INPUT_INVALID', 404);
      if (!body || typeof body !== 'object' || Array.isArray(body)) throw invalid();
      const { active } = await actions.get(ctx, connectionId, proposalId);
      if (!active && stage !== 'verify') throw denied();
      const principal = { id: ctx.userId, workspaceId: ctx.workspaceId };
      let result: ActionProposal;
      if (stage === 'authorize') {
        const { reason, reviewedArgumentDigest, reviewedPreviewDigest } = body as Record<string, unknown>;
        if (Object.keys(body).sort().join() !== 'reason,reviewedArgumentDigest,reviewedPreviewDigest' ||
            typeof reason !== 'string' || typeof reviewedArgumentDigest !== 'string' || typeof reviewedPreviewDigest !== 'string' ||
            reason.length > 256 || reviewedArgumentDigest.length > 256 || reviewedPreviewDigest.length > 256) throw invalid();
        result = await actions.authorize(principal, proposalId, { reason, reviewedArgumentDigest, reviewedPreviewDigest });
      } else {
        if (Object.keys(body).length) throw invalid();
        const step = stage as 'preview' | 'execute' | 'verify';
        result = await actions[step](principal, proposalId);
      }
      return this.view(result, ctx);
    });
  }

  private ids(connectionId: string, proposalId: string) {
    if (!id.test(connectionId) || !id.test(proposalId)) throw invalid();
  }

  private view(proposal: ActionProposal, ctx: AuthContext) {
    const { id: proposalId, state, target, evidenceRefs, preview, argumentDigest, attempts, outcome, approval } = proposal;
    return {
      id: proposalId, state, target, evidenceRefs, attempts, executionEnvironment: 'synthetic_fixture',
      proposedByCurrentOperator: proposal.proposer.id === ctx.userId,
      preview: preview ? { beforeState: preview.beforeState, changes: preview.changes, reviewedPreviewDigest: preview.previewDigest,
        reviewedArgumentDigest: argumentDigest } : null,
      approval: approval ? { expiresAt: approval.expiresAt, consumed: approval.consumed } : null,
      outcome: outcome ? { state: outcome.state, reason: outcome.reason, observation: outcome.verification?.observation } : null,
    };
  }

  private async run<T>(headers: Record<string, string | undefined>, fn: (actor: AuthContext, actions: OperatorTagFixtureCommands) => Promise<T>) {
    try {
      if (!this.commands) throw new SourceIntegrationError('SOURCE_GOVERNED_PROPOSAL_DISABLED', 404);
      const actor = this.auth.resolve({ headers });
      if (!actor) throw new SourceIntegrationError('UNAUTHORIZED', 401);
      return await fn(actor, this.commands);
    } catch (error) {
      if (error instanceof SourceIntegrationError) throw new HttpException({ code: error.code }, error.status);
      if (isGovernedActionError(error)) throw new HttpException({ code: error.code }, statuses[error.code] ?? 409);
      throw new HttpException({ code: 'SOURCE_UNAVAILABLE' }, 503);
    }
  }
}
