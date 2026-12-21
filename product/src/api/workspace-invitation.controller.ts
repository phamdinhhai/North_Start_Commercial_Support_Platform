import { Body, Controller, Get, Headers, HttpCode, HttpException, Inject, Optional, Param, Post, Query, Res } from '@nestjs/common';
import { RouteConfig } from '@nestjs/platform-fastify';
import { WorkspaceInvitationService } from '../application/membership/workspace-invitation.service';
import {
  AUTH_CONTEXT_RESOLVER,
  MEMBERSHIP_ADMIN_CONFIG,
  MEMBERSHIP_STORE,
  type AuthContext,
  type AuthContextResolver,
  type MembershipAdminConfig,
  type MembershipStore,
} from '../ports/auth';
import { BROWSER_SESSION, type BrowserSessionPort } from '../ports/browser-session';
import {
  VERIFIED_IDENTITY_RESOLVER,
  WORKSPACE_INVITATION_STORE,
  WorkspaceInvitationError,
  type VerifiedIdentityResolver,
  type WorkspaceInvitationStorePort,
} from '../ports/workspace-invitation';

interface InvitationReply {
  header(name: string, value: string | readonly string[]): InvitationReply;
}

/**
 * Real Workspace Employee Invitation & Verified IdP Provisioning API (GR02-F05 / §10 / §12 / ADR-006):
 * - `POST /v1/workspace/invitations`            admin/manager creates single-use email invitation
 * - `GET  /v1/workspace/invitations`            admin/manager lists workspace invitations
 * - `POST /v1/workspace/invitations/:id/revoke` admin/manager revokes pending invitation
 * - `POST /v1/workspace/invitations/accept`     verified OIDC identity (Bearer or HttpOnly browser session) redeems single-use token
 */
@Controller('workspace/invitations')
export class WorkspaceInvitationController {
  private readonly service: WorkspaceInvitationService;

  constructor(
    @Inject(AUTH_CONTEXT_RESOLVER) private readonly auth: AuthContextResolver,
    @Inject(WORKSPACE_INVITATION_STORE) invitationStore: WorkspaceInvitationStorePort,
    @Inject(MEMBERSHIP_STORE) membershipStore: MembershipStore,
    @Optional() @Inject(MEMBERSHIP_ADMIN_CONFIG) config?: MembershipAdminConfig | null,
    @Optional() @Inject(VERIFIED_IDENTITY_RESOLVER) private readonly identityResolver?: VerifiedIdentityResolver | null,
    @Optional() @Inject(BROWSER_SESSION) private readonly sessions?: BrowserSessionPort | null,
  ) {
    this.service = new WorkspaceInvitationService(invitationStore, membershipStore, config ?? null);
  }

  @RouteConfig({ bodyLimit: 8192 })
  @Post()
  create(@Headers() headers: Record<string, string | undefined>, @Body() body: unknown) {
    return this.call(() => this.service.createInvitation(this.principal(headers), body));
  }

  @Get()
  list(@Headers() headers: Record<string, string | undefined>, @Query() query: unknown) {
    return this.call(() => this.service.listInvitations(this.principal(headers), query));
  }

  @RouteConfig({ bodyLimit: 8192 })
  @Post(':id/revoke')
  @HttpCode(200)
  revoke(
    @Headers() headers: Record<string, string | undefined>,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.call(() => this.service.revokeInvitation(this.principal(headers), id, body));
  }

  @RouteConfig({ bodyLimit: 8192 })
  @Post('accept')
  @HttpCode(200)
  accept(
    @Headers() headers: Record<string, string | undefined>,
    @Body() body: unknown,
    @Res({ passthrough: true }) reply?: InvitationReply,
  ) {
    return this.call(async () => {
      let verifiedIdentity = this.identityResolver
        ? await this.identityResolver.resolveVerifiedIdentity(headers)
        : null;
      let fromPreMembershipSession = false;
      if (!verifiedIdentity && this.sessions?.resolvePreMembershipIdentity) {
        verifiedIdentity = await this.sessions.resolvePreMembershipIdentity(headers);
        fromPreMembershipSession = verifiedIdentity !== null;
      }
      const pendingHash = fromPreMembershipSession
        ? (this.sessions?.resolvePendingInvitationHashAsync
          ? await this.sessions.resolvePendingInvitationHashAsync(headers)
          : this.sessions?.resolvePendingInvitationHash?.(headers))
        : undefined;
      const result = await this.service.acceptInvitation(verifiedIdentity, body, pendingHash);
      if (fromPreMembershipSession && this.sessions?.upgradePreMembershipSession) {
        const upgraded = await this.sessions.upgradePreMembershipSession(headers, result.membership.workspaceId);
        if (upgraded && reply) {
          reply.header('Cache-Control', 'no-store');
          reply.header('Set-Cookie', upgraded.cookies);
        }
      }
      return result;
    });
  }

  private principal(headers: Record<string, string | undefined>): AuthContext | null {
    return this.auth.resolve({ headers });
  }

  private async call<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (error) {
      if (error instanceof WorkspaceInvitationError) {
        throw new HttpException({ code: error.code, message: error.message }, error.status);
      }
      throw new HttpException({ code: 'INVITATION_UNAVAILABLE' }, 503);
    }
  }
}
