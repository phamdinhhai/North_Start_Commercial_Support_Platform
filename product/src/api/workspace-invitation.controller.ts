import { Body, Controller, Get, Headers, HttpCode, HttpException, Inject, Optional, Param, Post, Query } from '@nestjs/common';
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
import {
  VERIFIED_IDENTITY_RESOLVER,
  WORKSPACE_INVITATION_STORE,
  WorkspaceInvitationError,
  type VerifiedIdentityResolver,
  type WorkspaceInvitationStorePort,
} from '../ports/workspace-invitation';

/**
 * Real Workspace Employee Invitation & Verified IdP Provisioning API (GR02-F05 / §10 / ADR-006):
 * - `POST /v1/workspace/invitations`            admin/manager creates single-use email invitation
 * - `GET  /v1/workspace/invitations`            admin/manager lists workspace invitations
 * - `POST /v1/workspace/invitations/:id/revoke` admin/manager revokes pending invitation
 * - `POST /v1/workspace/invitations/accept`     verified OIDC identity redeems single-use token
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
  accept(@Headers() headers: Record<string, string | undefined>, @Body() body: unknown) {
    return this.call(async () => {
      const verifiedIdentity = this.identityResolver
        ? await this.identityResolver.resolveVerifiedIdentity(headers)
        : null;
      return this.service.acceptInvitation(verifiedIdentity, body);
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
