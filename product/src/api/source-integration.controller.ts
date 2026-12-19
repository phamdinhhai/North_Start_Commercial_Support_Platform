import { Body, Controller, Get, Header, Headers, HttpException, Inject, Optional, Param, Post, Query } from '@nestjs/common';
import { RouteConfig } from '@nestjs/platform-fastify';
import { AUTH_CONTEXT_RESOLVER, type AuthContextResolver } from '../ports/auth';
import { CREDENTIAL_BROKER, CredentialBrokerError, type CredentialBrokerPort } from '../ports/connector-credential-bundle';
import { SOURCE_OPERATIONAL_MODE, SOURCE_SYNTHETIC_MODE } from '../ports/source-fixture-decoder';
import { SourceIntegrationError, type SourceConnection } from '../ports/source-observation';
import { SourceIntegrationService } from '../application/source-integration/source-integration.service';
import { SourceFixtureIntake } from '../application/source-integration/fixture-intake';
import { SourceGovernedProposalService } from '../application/source-integration/source-governed-proposal';
import { resolveRuntimeClassification } from '../application/runtime/runtime-policy';
import {
  ALLOWED_SCOPED_PILOT_OPERATIONS,
  hasActiveScopedReadPilotForWorkspace,
  isSyntheticSourceRoute,
} from '../application/integration/provider-scoped-activation';
import { isGovernedActionError } from '../domain/governed-action/governed-action.types';
import { PilotDomainError } from '../ports/pilot-loop.types';
import { CONVERSATION_MESSAGE_PAGE_READER, type ConversationMessagePageReaderPort } from '../ports/wave-b-product-read';

@Controller('source-integrations')
export class SourceIntegrationController {
  constructor(@Inject(AUTH_CONTEXT_RESOLVER) private readonly auth: AuthContextResolver,
    @Inject(SourceIntegrationService) private readonly service: SourceIntegrationService,
    @Inject(SourceFixtureIntake) private readonly fixtures: SourceFixtureIntake,
    @Inject(SOURCE_SYNTHETIC_MODE) private readonly enabled: boolean,
    @Optional() @Inject(SourceGovernedProposalService) private readonly proposals?: SourceGovernedProposalService,
    @Optional() @Inject(SOURCE_OPERATIONAL_MODE) private readonly operationalEnabled?: boolean,
    @Optional() @Inject(CREDENTIAL_BROKER) private readonly broker?: CredentialBrokerPort,
    @Optional() @Inject(CONVERSATION_MESSAGE_PAGE_READER) private readonly messagePages?: ConversationMessagePageReaderPort | null) {}

  private hasScopedPilotOperationalAccess(workspaceId: string): boolean {
    try {
      const runtime = resolveRuntimeClassification(process.env);
      if (runtime.providerExecutionMode !== 'disabled') return false;
      return hasActiveScopedReadPilotForWorkspace(
        workspaceId,
        ALLOWED_SCOPED_PILOT_OPERATIONS,
        process.env,
        new Date(),
        runtime,
      );
    } catch {
      return false;
    }
  }

  private async run<T>(
    headers: Record<string, string | undefined>,
    operation: (ctx: NonNullable<ReturnType<AuthContextResolver['resolve']>>) => Promise<T>,
    mode: 'synthetic' | 'operational' | 'conversation' | 'revoke' = 'synthetic',
  ) {
    try {
      const active = mode !== 'synthetic' ? (this.operationalEnabled ?? this.enabled) : this.enabled;
      if (!active) {
        if (mode !== 'synthetic') {
          const scopedCtx = this.auth.resolve({ headers });
          if (scopedCtx && (mode === 'conversation' || mode === 'revoke' || this.hasScopedPilotOperationalAccess(scopedCtx.workspaceId))) {
            return await operation(scopedCtx);
          }
        }
        throw new SourceIntegrationError('SOURCE_INTEGRATION_DISABLED', 404);
      }
      const ctx = this.auth.resolve({ headers });
      if (!ctx) throw new SourceIntegrationError('UNAUTHORIZED', 401);
      return await operation(ctx);
    } catch (error) {
      if (error instanceof SourceIntegrationError || error instanceof PilotDomainError) {
        throw new HttpException({ code: error.code }, error.status);
      }
      throw new HttpException({ code: 'SOURCE_UNAVAILABLE' }, 503);
    }
  }
  private id(value: string) {
    if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)) throw new SourceIntegrationError('INPUT_INVALID', 400);
    return value;
  }
  @Get('connections') @Header('Cache-Control', 'no-store') list(@Headers() h: Record<string, string | undefined>) {
    return this.run(h, async ctx => ({ items: await this.service.listConnections(ctx), limit: 100, completeness: 'UNKNOWN' }), 'operational');
  }
  @Post('connections') @Header('Cache-Control', 'no-store') create(@Headers() h: Record<string, string | undefined>, @Body() body: Pick<SourceConnection, 'provider' | 'route' | 'pageId'>) {
    return this.run(h, ctx => {
      // Live connections must be admitted by the connector's credential and resource validation flow.
      if (body && typeof body.route === 'string' && !isSyntheticSourceRoute(body.route)) {
        throw new SourceIntegrationError('SOURCE_SCOPE_MISMATCH', 403);
      }
      return this.service.createConnection(ctx, body);
    });
  }
  @Post('connections/:id/revoke') @Header('Cache-Control', 'no-store') revoke(@Headers() h: Record<string, string | undefined>, @Param('id') id: string, @Body() body: unknown) {
    return this.run(h, ctx => {
      if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length) throw new SourceIntegrationError('INPUT_INVALID', 400);
      const connectionId = this.id(id);
      const broker = this.broker;
      return this.service.revokeConnection(ctx, connectionId, broker ? async (connection) => {
        try {
          await broker.revoke(ctx, connectionId);
        } catch (error) {
          if (error instanceof CredentialBrokerError && error.code === 'CREDENTIAL_NOT_FOUND') return;
          if (error instanceof CredentialBrokerError && error.code === 'CREDENTIAL_UNAVAILABLE' && connection.health === 'SYNTHETIC_ONLY') return;
          if (error instanceof CredentialBrokerError && error.code === 'FORBIDDEN') throw new SourceIntegrationError('FORBIDDEN', 403);
          throw error;
        }
      } : undefined);
    }, 'revoke');
  }
  @Get('connections/:id/example') @Header('Cache-Control', 'no-store') example(@Headers() h: Record<string, string | undefined>, @Param('id') id: string) {
    return this.run(h, ctx => this.fixtures.example(ctx, this.id(id)));
  }
  @Post('connections/:id/observations') @Header('Cache-Control', 'no-store') intake(@Headers() h: Record<string, string | undefined>, @Param('id') id: string, @Body() body: unknown) {
    return this.run(h, ctx => this.fixtures.intake(ctx, this.id(id), body));
  }
  @Post('connections/:id/governed-tag-proposals')
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 65536 })
  proposeTag(@Headers() headers: Record<string, string | undefined>, @Param('id') id: string, @Body() body: unknown) {
    return this.run(headers, async ctx => {
      if (!this.proposals) throw new SourceIntegrationError('SOURCE_GOVERNED_PROPOSAL_DISABLED', 404);
      if (!body || typeof body !== 'object' || Array.isArray(body)) throw new SourceIntegrationError('INPUT_INVALID', 400);
      const { fixture, requestKey, rationale, tagRef } = body as Record<string, unknown>;
      if (Object.keys(body).sort().join() !== 'fixture,rationale,requestKey,tagRef' ||
          typeof requestKey !== 'string' || typeof rationale !== 'string' || typeof tagRef !== 'string') {
        throw new SourceIntegrationError('INPUT_INVALID', 400);
      }
      const connectionId = this.id(id);
      const observation = await this.fixtures.decodeForPancakeProposal(ctx, connectionId, fixture);
      try {
        const result = await this.proposals.proposeTag(ctx, connectionId, { observation, requestKey, rationale, tagRef });
        if (result.status === 'UNKNOWN') return result;
        const { id: proposalId, state, capabilityId, evidenceRefs } = result.proposal;
        return { status: result.status, receipt: result.receipt, proposal: { id: proposalId, state, capabilityId, evidenceRefs } };
      } catch (error) {
        if (isGovernedActionError(error)) {
          if (error.code === 'REQUEST_KEY_CONFLICT') throw new SourceIntegrationError(error.code, 409);
          if (error.code === 'UNKNOWN_CAPABILITY') throw new SourceIntegrationError('SOURCE_GOVERNED_PROPOSAL_DISABLED', 404);
          if (error.code === 'ACTOR_NOT_AUTHORIZED') throw new SourceIntegrationError('FORBIDDEN', 403);
          if (error.code === 'INVALID_INPUT' || error.code === 'INVALID_ARGUMENTS') {
            throw new SourceIntegrationError('INPUT_INVALID', 400);
          }
        }
        throw error;
      }
    });
  }
  @Get('leads/:id/evidence') @Header('Cache-Control', 'no-store') evidence(@Headers() h: Record<string, string | undefined>, @Param('id') id: string, @Query() q: Record<string,string|undefined>) {
    return this.run(h, ctx => {
      if(Object.keys(q).some(k=>!['limit','cursor'].includes(k)) || (q.limit!==undefined&&(!Number.isInteger(Number(q.limit))||Number(q.limit)<1||Number(q.limit)>100)) ||
        (q.cursor!==undefined&&(typeof q.cursor!=='string'||q.cursor.length>2048))) throw new SourceIntegrationError('INPUT_INVALID',400);
      return this.service.evidence(ctx, this.id(id),{...(q.limit!==undefined?{limit:Number(q.limit)}:{}),...(q.cursor!==undefined?{cursor:q.cursor}:{})});
    }, 'operational');
  }
  @Get('conversations') @Header('Cache-Control', 'no-store') conversations(@Headers() h: Record<string,string|undefined>, @Query() q: Record<string,string|undefined>) {
    return this.run(h, ctx => {
      if (Object.keys(q).some(k => !['limit','cursor','conversationId','pageId','connectionId','provider'].includes(k)) ||
        (q.limit !== undefined && (!Number.isInteger(Number(q.limit)) || Number(q.limit)<1 || Number(q.limit)>100)) ||
        (q.cursor !== undefined && q.cursor.length > 2048)) throw new SourceIntegrationError('INPUT_INVALID',400);
      if (q.connectionId !== undefined) this.id(q.connectionId);
      if (q.provider !== undefined && q.provider !== 'pancake' && q.provider !== 'meta-page' && q.provider !== 'zalo-personal' && q.provider !== 'zalo-oa') {
        throw new SourceIntegrationError('INPUT_INVALID', 400);
      }
      return this.service.conversations(ctx, {
        ...(q.limit !== undefined ? {limit:Number(q.limit)}:{}),
        ...(q.cursor !== undefined ? {cursor:q.cursor}:{}),
        ...(q.conversationId !== undefined ? {conversationId:q.conversationId}:{}),
        ...(q.pageId !== undefined ? {pageId:q.pageId}: {}),
        ...(q.connectionId !== undefined ? {connectionId:q.connectionId}: {}),
        ...(q.provider !== undefined ? {provider:q.provider}: {}),
      });
    }, 'conversation');
  }
  @Get('conversations/:conversationId/context') @Header('Cache-Control', 'no-store') context(
    @Headers() h: Record<string,string|undefined>,
    @Param('conversationId') conversationId: string,
    @Query() q: Record<string,string|undefined> = {},
  ) {
    return this.run(h, async ctx => {
      if (!/^[A-Za-z0-9:_./+=-]{1,256}$/u.test(conversationId)) throw new SourceIntegrationError('INPUT_INVALID', 400);
      if (Object.keys(q).some(k => !['connectionId', 'pageId', 'provider'].includes(k))) {
        throw new SourceIntegrationError('INPUT_INVALID', 400);
      }
      if (q.connectionId !== undefined) this.id(q.connectionId);
      if (q.pageId !== undefined && (typeof q.pageId !== 'string' || !q.pageId || q.pageId.length > 256 || /[\x00-\x1f\x7f]/.test(q.pageId))) {
        throw new SourceIntegrationError('INPUT_INVALID', 400);
      }
      if (q.provider !== undefined && q.provider !== 'pancake' && q.provider !== 'meta-page' && q.provider !== 'zalo-personal' && q.provider !== 'zalo-oa') {
        throw new SourceIntegrationError('INPUT_INVALID', 400);
      }
      return this.service.protectedConversation(ctx, {
        conversationId,
        ...(q.connectionId !== undefined ? { connectionId: q.connectionId } : {}),
        ...(q.pageId !== undefined ? { pageId: q.pageId } : {}),
        ...(q.provider !== undefined ? { provider: q.provider } : {}),
      });
    }, 'conversation');
  }

  @Get('conversations/:conversationId/messages')
  @Header('Cache-Control', 'no-store')
  conversationMessages(
    @Headers() h: Record<string, string | undefined>,
    @Param('conversationId') conversationId: string,
    @Query() q: Record<string, string | undefined> = {},
  ) {
    return this.run(h, async (ctx) => {
      if (!/^[A-Za-z0-9:_./+=-]{1,256}$/u.test(conversationId)) throw new SourceIntegrationError('INPUT_INVALID', 400);
      if (Object.keys(q).some((k) => !['connectionId', 'pageId', 'beforeTime', 'search', 'limit'].includes(k))) {
        throw new SourceIntegrationError('INPUT_INVALID', 400);
      }
      if (q.connectionId !== undefined) this.id(q.connectionId);
      const limit = q.limit === undefined ? 50 : Number(q.limit);
      if (q.limit !== undefined && (!Number.isInteger(limit) || limit < 1 || limit > 100)) {
        throw new SourceIntegrationError('INPUT_INVALID', 400);
      }
      if (q.beforeTime !== undefined && !Number.isFinite(Date.parse(q.beforeTime))) {
        throw new SourceIntegrationError('INPUT_INVALID', 400);
      }
      if (!this.messagePages) {
        return { conversationId, items: [], hasMoreOlder: false, nextBeforeTime: null, totalLoaded: 0 };
      }
      return this.messagePages.listMessages(ctx, {
        conversationId,
        ...(q.connectionId ? { connectionId: q.connectionId } : {}),
        ...(q.pageId ? { pageId: q.pageId } : {}),
        ...(q.beforeTime ? { beforeTime: q.beforeTime } : {}),
        ...(q.search ? { search: q.search } : {}),
        limit,
      });
    }, 'conversation');
  }
}
