import { Body, Controller, Get, Header, Headers, HttpCode, HttpException, Inject, Optional, Post, Query } from '@nestjs/common';
import { RouteConfig } from '@nestjs/platform-fastify';
import {
  CustomerConsentAndScopeService,
  type ConsentChannel,
  type ConsentPurpose,
  type ConsentStatus,
  type ConversationAssignmentStatus,
  type ResourceScopeKind,
} from '../application/governance/customer-consent-and-scope.service';
import { AUTH_CONTEXT_RESOLVER, type AuthContext, type AuthContextResolver } from '../ports/auth';

type H = Record<string, string | undefined>;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CHANNELS: readonly ConsentChannel[] = ['all', 'phone', 'email', 'facebook', 'tiktok', 'zalo', 'sms', 'ai'];
const PURPOSES: readonly ConsentPurpose[] = ['marketing', 'sales_outreach', 'service_support', 'ai_training', 'ai_processing'];
const STATUSES: readonly ConsentStatus[] = ['granted', 'opted_out', 'unknown'];
const RESOURCE_KINDS: readonly ResourceScopeKind[] = ['page', 'branch', 'team', 'ad_account'];
const SCOPE_ROLES = ['operator', 'lead_owner', 'supervisor'] as const;
const CONV_ASSIGN_STATUSES: readonly ConversationAssignmentStatus[] = ['active', 'reassigned', 'revoked'];

const isObj = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const oneOf = <T extends string>(v: unknown, allowed: readonly T[]): T => {
  if (typeof v !== 'string' || !(allowed as readonly string[]).includes(v)) throw new HttpException({ code: 'INPUT_INVALID' }, 400);
  return v as T;
};
const reqStr = (v: unknown, max = 256): string => {
  if (typeof v !== 'string' || v.trim().length < 1 || v.trim().length > max) throw new HttpException({ code: 'INPUT_INVALID' }, 400);
  return v.trim();
};

/**
 * Wave A (BG-29 & BG-30) Privacy Consent Ledger, Workspace Resource Scope & Offboarding HTTP Surface.
 * Enforces I-09 per-customer sales authorization, fails closed when PG is unavailable, and maps PG FK 23503 -> 404.
 */
@Controller('governance')
export class GovernanceConsentController {
  constructor(
    @Inject(AUTH_CONTEXT_RESOLVER) private readonly auth: AuthContextResolver,
    @Optional() @Inject(CustomerConsentAndScopeService) private readonly consent: CustomerConsentAndScopeService | null,
  ) {}

  private async run<T>(
    headers: H,
    roles: readonly AuthContext['role'][],
    action: (ctx: AuthContext, svc: CustomerConsentAndScopeService) => Promise<T>,
  ): Promise<T> {
    try {
      const ctx = this.auth.resolve({ headers });
      if (!ctx) throw new HttpException({ code: 'UNAUTHENTICATED' }, 401);
      if (ctx.isDemo || !roles.includes(ctx.role)) throw new HttpException({ code: 'FORBIDDEN' }, 403);
      if (!this.consent) throw new HttpException({ code: 'CONSENT_STORE_REQUIRES_POSTGRES' }, 503);
      return await action(ctx, this.consent);
    } catch (error) {
      if (error instanceof HttpException) throw error;
      const pgCode = typeof error === 'object' && error !== null ? (error as { code?: string }).code : undefined;
      if (pgCode === '23503') throw new HttpException({ code: 'CUSTOMER_NOT_FOUND' }, 404);
      throw new HttpException({ code: 'GOVERNANCE_CONSENT_UNAVAILABLE' }, 503);
    }
  }

  private async assertCustomerAccess(ctx: AuthContext, svc: CustomerConsentAndScopeService, customerId: string): Promise<void> {
    const verdict = await svc.checkCustomerConsentAccess(ctx, customerId);
    if (verdict === 'not_found') throw new HttpException({ code: 'CUSTOMER_NOT_FOUND' }, 404);
    if (verdict === 'forbidden') throw new HttpException({ code: 'FORBIDDEN' }, 403);
  }

  @Post('consent') @HttpCode(201) @Header('Cache-Control', 'no-store') @RouteConfig({ bodyLimit: 4096 })
  recordConsent(@Headers() h: H, @Body() body: unknown) {
    return this.run(h, ['admin', 'manager', 'sales'], async (ctx, svc) => {
      if (!isObj(body)) throw new HttpException({ code: 'INPUT_INVALID' }, 400);
      const customerId = reqStr(body.customerId, 64);
      if (!UUID_RE.test(customerId)) throw new HttpException({ code: 'INPUT_INVALID' }, 400);
      await this.assertCustomerAccess(ctx, svc, customerId);
      const record = await svc.recordConsentPreference(ctx, {
        customerId,
        channel: oneOf(body.channel, CHANNELS),
        purpose: oneOf(body.purpose, PURPOSES),
        status: oneOf(body.status, STATUSES),
        reason: reqStr(body.reason, 500),
        evidenceRef: body.evidenceRef === undefined || body.evidenceRef === null ? null : reqStr(body.evidenceRef, 256),
      });
      return Object.freeze({ consent: record });
    });
  }

  @Get('consent') @Header('Cache-Control', 'no-store')
  listConsent(@Headers() h: H, @Query('customerId') customerId?: string) {
    return this.run(h, ['admin', 'manager', 'sales'], async (ctx, svc) => {
      if (!customerId || !UUID_RE.test(customerId)) throw new HttpException({ code: 'INPUT_INVALID' }, 400);
      await this.assertCustomerAccess(ctx, svc, customerId);
      const items = await svc.listConsentHistory(ctx.workspaceId, customerId);
      return Object.freeze({ items });
    });
  }

  @Get('consent/evaluate') @Header('Cache-Control', 'no-store')
  evaluateConsent(
    @Headers() h: H,
    @Query('customerId') customerId?: string,
    @Query('channel') channel?: string,
    @Query('purpose') purpose?: string,
  ) {
    return this.run(h, ['admin', 'manager', 'sales'], async (ctx, svc) => {
      if (!customerId || !UUID_RE.test(customerId)) throw new HttpException({ code: 'INPUT_INVALID' }, 400);
      await this.assertCustomerAccess(ctx, svc, customerId);
      return svc.evaluateCommunicationPolicy(ctx.workspaceId, customerId, oneOf(channel, CHANNELS), oneOf(purpose, PURPOSES));
    });
  }

  @Get('resources') @Header('Cache-Control', 'no-store')
  listResources(@Headers() h: H, @Query('userId') userId?: string) {
    return this.run(h, ['admin', 'manager'], async (ctx, svc) => {
      const items = await svc.listWorkspaceResources(ctx.workspaceId, userId ? reqStr(userId, 128) : undefined);
      return Object.freeze({ items });
    });
  }

  @Post('resources/assign') @HttpCode(200) @Header('Cache-Control', 'no-store') @RouteConfig({ bodyLimit: 4096 })
  assignResource(@Headers() h: H, @Body() body: unknown) {
    return this.run(h, ['admin', 'manager'], async (ctx, svc) => {
      if (!isObj(body)) throw new HttpException({ code: 'INPUT_INVALID' }, 400);
      const assignment = await svc.assignWorkspaceResource(ctx, {
        userId: reqStr(body.userId, 128),
        resourceKind: oneOf(body.resourceKind, RESOURCE_KINDS),
        resourceId: reqStr(body.resourceId, 128),
        scopeRole: body.scopeRole === undefined ? 'operator' : oneOf(body.scopeRole, SCOPE_ROLES),
      });
      return Object.freeze({ assignment });
    });
  }

  @Post('resources/revoke') @HttpCode(200) @Header('Cache-Control', 'no-store') @RouteConfig({ bodyLimit: 4096 })
  revokeResource(@Headers() h: H, @Body() body: unknown) {
    return this.run(h, ['admin', 'manager'], async (ctx, svc) => {
      if (!isObj(body)) throw new HttpException({ code: 'INPUT_INVALID' }, 400);
      const revoked = await svc.revokeWorkspaceResource(
        ctx.workspaceId,
        reqStr(body.userId, 128),
        oneOf(body.resourceKind, RESOURCE_KINDS),
        reqStr(body.resourceId, 128),
      );
      return Object.freeze({ revoked });
    });
  }

  @Get('offboarding/preview') @Header('Cache-Control', 'no-store')
  previewOffboarding(@Headers() h: H, @Query('targetUserId') targetUserId?: string) {
    return this.run(h, ['admin', 'manager'], (ctx, svc) => svc.previewOffboardingImpact(ctx.workspaceId, reqStr(targetUserId, 128)));
  }

  @Post('conversations/assign') @HttpCode(201) @Header('Cache-Control', 'no-store') @RouteConfig({ bodyLimit: 4096 })
  assignConversation(@Headers() h: H, @Body() body: unknown) {
    return this.run(h, ['admin', 'manager'], async (ctx, svc) => {
      if (!isObj(body)) throw new HttpException({ code: 'INPUT_INVALID' }, 400);
      const assignment = await svc.assignConversation(ctx, {
        nativeSystem: reqStr(body.nativeSystem, 64),
        pageId: reqStr(body.pageId, 128),
        conversationId: reqStr(body.conversationId, 128),
        assigneeUserId: reqStr(body.assigneeUserId, 128),
        status: body.status === undefined ? 'active' : oneOf(body.status, CONV_ASSIGN_STATUSES),
        reason: reqStr(body.reason, 500),
      });
      return Object.freeze({ assignment });
    });
  }

  @Get('conversations/assignments') @Header('Cache-Control', 'no-store')
  listConversationAssignments(@Headers() h: H, @Query('conversationId') conversationId?: string) {
    return this.run(h, ['admin', 'manager'], async (ctx, svc) => {
      const items = await svc.listConversationAssignments(
        ctx.workspaceId,
        conversationId ? reqStr(conversationId, 128) : undefined,
      );
      return Object.freeze({ items });
    });
  }
}
