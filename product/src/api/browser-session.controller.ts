import { Body, Controller, Get, Headers, HttpException, Inject, Optional, Param, Post, Query, Res } from '@nestjs/common';
import { RouteConfig } from '@nestjs/platform-fastify';
import { createHash } from 'node:crypto';
import {
  BROWSER_SESSION,
  BROWSER_SESSION_IDENTITY_RESOLVER,
  BrowserSessionError,
  sanitizeSessionLabel,
  type BrowserWorkspaceChoice,
  type BrowserSessionContext,
  type BrowserSessionIdentityResolver,
  type BrowserSessionPort,
} from '../ports/browser-session';
import { AUTH_CONTEXT_RESOLVER, type AuthContextResolver } from '../ports/auth';
import { SYNTHETIC_PILOT_MODE } from '../ports/pilot-mode';
import { SOURCE_OPERATIONAL_MODE, SOURCE_SYNTHETIC_MODE } from '../ports/source-fixture-decoder';
import { DISTRIBUTION_FEATURE_CONFIG } from '../ports/distribution';
import { distributionEnabledForWorkspace, type DistributionFeatureConfig } from '../domain/distribution/distribution.types';
import { BUILD_IDENTITY, type BuildIdentity } from '../ports/runtime-policy';
import { liveSourceMode, resolveRuntimeClassification, RuntimePolicyError } from '../application/runtime/runtime-policy';
import { SourceIntegrationService } from '../application/source-integration/source-integration.service';
import {
  EnterpriseGovernanceError,
  EnterpriseGovernanceService,
} from '../application/governance/enterprise-governance.service';
import { hasEffectiveCapability } from '../domain/governance/enterprise-permission-bundles';

interface SessionReply { header(name: string, value: string | readonly string[]): SessionReply; code(status: number): SessionReply; send(body?: unknown): unknown }

function escapeHtml(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}

function isCommercialStableProfile(env: NodeJS.ProcessEnv): boolean {
  const profile = env.NORTH_START_CAPABILITY_PROFILE;
  if (profile === undefined) return false;
  if (profile !== 'commercial_stable') {
    throw new HttpException(
      { code: 'CAPABILITY_PROFILE_INVALID', message: 'Runtime capability profile is invalid.' },
      503,
    );
  }
  return true;
}

const CHOICE_STYLE = `
  :root { color-scheme: light; font: 100%/1.5 system-ui, sans-serif; color: #17233b; background: #f5f7fb; }
  body { min-height: 100svh; margin: 0; padding: 1rem; box-sizing: border-box; display: grid; place-items: center; }
  main { width: min(100%, 29rem); box-sizing: border-box; padding: clamp(1.25rem, 7vw, 2.5rem); background: #fff;
    border: 1px solid #dce2ed; border-radius: 1rem; box-shadow: 0 10px 25px #17233b12; overflow-wrap: anywhere; }
  .brand { color: #2457d6; font-weight: 750; }
  h1 { font-size: 1.5rem; line-height: 1.2; }
  p { color: #475569; }
  ul { list-style: none; padding: 0; margin: 1.25rem 0; display: grid; gap: .5rem; }
  a { color: #1946ba; }
  li a { display: block; padding: .625rem .875rem; font-weight: 600; background: #eef4ff; border-radius: .5rem; }
  a:focus-visible { outline: 2px solid #2457d6; outline-offset: 3px; }
`;
const CHOICE_STYLE_HASH = createHash('sha256').update(CHOICE_STYLE).digest('base64');

function workspaceChoicePage(choices: readonly BrowserWorkspaceChoice[]): string {
  const options = choices.map(choice => `<li><a href="${escapeHtml(choice.loginPath)}">${escapeHtml(choice.label)}</a></li>`);
  return `<!doctype html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Chọn không gian làm việc | North Start</title><style>${CHOICE_STYLE}</style></head><body><main>
    <div class="brand">North Start</div>
    <h1>Chọn không gian làm việc</h1>
    <p>Chọn một không gian bạn có quyền truy cập để tiếp tục vào North Start.</p>
    <ul>${options.join('')}</ul>
    <p><a href="/v1/app/">Quay lại North Start</a></p>
    </main></body></html>`;
}

@Controller('auth')
export class BrowserSessionController {
  constructor(@Inject(BROWSER_SESSION) private readonly sessions: BrowserSessionPort,
    @Inject(AUTH_CONTEXT_RESOLVER) private readonly auth: AuthContextResolver,
    @Optional() @Inject(SYNTHETIC_PILOT_MODE) private readonly syntheticOnly = false,
    @Optional() @Inject(SOURCE_SYNTHETIC_MODE) private readonly sourceIntegration = false,
    @Optional() @Inject(DISTRIBUTION_FEATURE_CONFIG) private readonly distributionConfig?: DistributionFeatureConfig,
    @Optional() @Inject(BUILD_IDENTITY) private readonly buildIdentity?: BuildIdentity,
    @Optional() @Inject(SOURCE_OPERATIONAL_MODE) private readonly sourceOperational?: boolean,
    @Optional() @Inject(BROWSER_SESSION_IDENTITY_RESOLVER) private readonly identityResolver?: BrowserSessionIdentityResolver | null,
    @Optional() @Inject(SourceIntegrationService) private readonly source?: Partial<Pick<SourceIntegrationService, 'hasScopedPancakeInbox' | 'hasRetainedPancakeInbox'>>,
    @Optional() @Inject(EnterpriseGovernanceService) private readonly enterprise?: EnterpriseGovernanceService | null) { }

  @Get('login')
  async login(
    @Query('workspace') workspace: string | undefined,
    @Query('returnTo') returnTo: string | undefined,
    @Query('next') next: string | undefined,
    @Res() reply: SessionReply,
  ) {
    try {
      if (returnTo !== undefined && next !== undefined && returnTo !== next) {
        throw new BrowserSessionError('RETURN_TO_INVALID');
      }
      const targetReturnTo = returnTo ?? next;
      const started = this.sessions.beginAsync
        ? await this.sessions.beginAsync(workspace, targetReturnTo)
        : this.sessions.begin(workspace, targetReturnTo);
      return this.redirect(reply, started);
    } catch (error) { throw this.failure(error); }
  }
  @Get('callback')
  async callback(@Query() query: { code?: string; state?: string; error?: string }, @Headers() headers: Record<string, string | undefined>, @Res() reply: SessionReply) {
    try {
      const result = await this.sessions.complete(query, headers);
      if (!result.workspaceChoices) return this.redirect(reply, result);
      return reply.header('Cache-Control', 'no-store').header('Referrer-Policy', 'no-referrer')
        .header('Content-Security-Policy', `default-src 'none'; style-src 'sha256-${CHOICE_STYLE_HASH}'; frame-ancestors 'none'; base-uri 'none'`)
        .header('Content-Type', 'text/html; charset=utf-8').header('Set-Cookie', result.cookies)
        .code(200).send(workspaceChoicePage(result.workspaceChoices));
    } catch (error) { throw this.failure(error); }
  }
  @RouteConfig({ bodyLimit: 1024 })
  @Post('invitation-login')
  async startInvitation(
    @Headers() headers: Record<string, string | undefined>,
    @Body() body: unknown,
    @Res() reply: SessionReply,
  ) {
    try {
      if (!this.sessions.beginInvitationLogin) throw new BrowserSessionError('LOGIN_NOT_CONFIGURED', 503);
      const started = await this.sessions.beginInvitationLogin(headers, body);
      return reply.header('Cache-Control', 'no-store').header('Referrer-Policy', 'no-referrer')
        .header('Set-Cookie', started.cookies).code(200).send({ authorizationUrl: started.location });
    } catch (error) { throw this.failure(error); }
  }
  @Get('session')
  async session(@Headers() headers: Record<string, string | undefined>, @Res() reply: SessionReply) {
    let classification;
    try {
      classification = resolveRuntimeClassification(process.env);
    } catch (error) {
      const code = error instanceof RuntimePolicyError ? error.code : 'RUNTIME_POLICY_INVALID';
      throw new HttpException({ code, message: 'Runtime policy classification failed.' }, 503);
    }
    const commercialStable = isCommercialStableProfile(process.env);
    const buildSha = this.buildIdentity?.buildSha?.slice(0, 12)
      ?? ((process.env.APP_BUILD_SHA ?? process.env.GITHUB_SHA ?? '').trim().slice(0, 12) || undefined);
    const context = this.auth.resolve({ headers });
    const rawView = this.sessions.viewAsync
      ? await this.sessions.viewAsync(headers, context)
      : this.sessions.view(headers, context);
    const view = await this.sanitizeAndEnrichSessionView(rawView);
    const sourceIntegration = this.sourceOperational !== undefined
      ? this.sourceOperational
      : (this.sourceIntegration || liveSourceMode(process.env));
    const scopedPancakeInbox = !sourceIntegration && view.authenticated && context && view.context?.workspaceId === context.workspaceId
      && view.context.userId === context.userId && this.source
      ? await ((this.source.hasScopedPancakeInbox?.(context) ?? Promise.resolve(false)).then(found => found || (this.source?.hasRetainedPancakeInbox?.(context) ?? Promise.resolve(false)))).catch(() => false)
      : false;
    return reply.header('Cache-Control', 'no-store').send({
      ...view,
      syntheticOnly: this.syntheticOnly,
      sourceIntegration,
      scopedPancakeInbox,
      distributionEnabled: this.distributionConfig ? distributionEnabledForWorkspace(this.distributionConfig, view.context?.workspaceId) : false,
      capabilityProfile: commercialStable ? 'commercial_stable' : 'full',
      capabilities: {
        aiCopilot: !commercialStable,
        embeddedAi: !commercialStable,
        aiWorkforce: !commercialStable,
        automation: !commercialStable,
        externalSync: !commercialStable,
        modelGateway: !commercialStable,
        commercialCore: true,
      },
      runtime: {
        version: this.buildIdentity?.version ?? process.env.npm_package_version ?? '0.1.0',
        deploymentMode: classification.deploymentMode,
        authMode: classification.identityMode,
        transportSecurity: classification.transportSecurity,
        fixtureIdentityAllowed: classification.fixtureIdentityAllowed,
        providerExecutionMode: classification.providerExecutionMode,
        dataClassification: classification.dataClassification,
        buildSource: this.buildIdentity?.source ?? 'env-fallback',
        ...(buildSha ? { buildSha } : {}),
        ...(this.buildIdentity?.builtAt ? { builtAt: this.buildIdentity.builtAt } : {}),
      },
    });
  }
  @Post('logout')
  async logout(@Headers() headers: Record<string, string | undefined>, @Res() reply: SessionReply) {
    const cookie = this.sessions.logoutAsync
      ? await this.sessions.logoutAsync(headers)
      : this.sessions.logout(headers);
    return reply
      .header('Cache-Control', 'no-store')
      .header('X-OIDC-End-Session-Supported', String(Boolean(this.sessions.ssoLogoutAvailable)))
      .header('Set-Cookie', cookie)
      .code(204)
      .send();
  }
  @Post('logout-sso')
  async logoutSso(@Headers() headers: Record<string, string | undefined>, @Res() reply: SessionReply) {
    try {
      const result = this.sessions.logoutSso
        ? await this.sessions.logoutSso(headers)
        : {
          location: '/v1/app/',
          cookies: [this.sessions.logoutAsync ? await this.sessions.logoutAsync(headers) : this.sessions.logout(headers)],
          ssoEndSessionSupported: false,
        };
      return reply
        .header('Cache-Control', 'no-store')
        .header('Referrer-Policy', 'no-referrer')
        .header('X-OIDC-End-Session-Supported', String(result.ssoEndSessionSupported))
        .header('Set-Cookie', result.cookies)
        .code(200)
        .send({
          loggedOut: true,
          ssoRedirectUrl: result.ssoEndSessionSupported ? result.location : null,
          redirectUrl: result.location,
        });
    } catch (error) {
      throw this.failure(error, 'Session logout could not be completed.');
    }
  }

  @Get('workspaces')
  async listWorkspaces(@Headers() headers: Record<string, string | undefined>, @Res() reply: SessionReply) {
    const context = this.auth.resolve({ headers });
    if (context && !context.isDemo && this.enterprise) {
      const res = await this.enterprise.listActiveWorkspacesForUser(context.userId);
      return reply.header('Cache-Control', 'no-store').code(200).send({
        currentWorkspaceId: context.workspaceId,
        workspaces: res.items,
        canCreateEnterprise: false,
      });
    }
    const pre = this.sessions.resolvePreMembershipIdentity
      ? await this.sessions.resolvePreMembershipIdentity(headers)
      : null;
    if (!pre) throw new HttpException({ code: 'UNAUTHENTICATED', message: 'Authentication required.' }, 401);
    return reply.header('Cache-Control', 'no-store').code(200).send({
      currentWorkspaceId: null,
      workspaces: [],
      canCreateEnterprise: true,
    });
  }

  @RouteConfig({ bodyLimit: 4096 })
  @Post('workspaces')
  async createFirstEnterprise(
    @Headers() headers: Record<string, string | undefined>,
    @Body() body: unknown,
    @Res() reply: SessionReply,
  ) {
    if (!this.enterprise) {
      throw new HttpException({ code: 'STORAGE_UNAVAILABLE', message: 'Enterprise creation requires PostgreSQL.' }, 503);
    }
    const pre = this.sessions.resolvePreMembershipIdentity
      ? await this.sessions.resolvePreMembershipIdentity(headers)
      : null;
    if (!pre) {
      throw new HttpException({ code: 'PRE_MEMBERSHIP_REQUIRED', message: 'Pre-membership authenticated session required.' }, 401);
    }
    try {
      const created = await this.enterprise.bootstrapEnterpriseForIdentity(
        {
          issuer: pre.issuer,
          subject: pre.subject,
          ...(pre.email ? { email: pre.email } : {}),
        },
        body,
      );
      const upgraded = this.sessions.upgradePreMembershipSession
        ? await this.sessions.upgradePreMembershipSession(headers, created.workspaceId)
        : null;
      reply.header('Cache-Control', 'no-store');
      if (upgraded) reply.header('Set-Cookie', upgraded.cookies);
      return reply.code(201).send(created);
    } catch (error) {
      if (error instanceof EnterpriseGovernanceError) {
        throw new HttpException({ code: error.code, message: error.message }, error.statusCode);
      }
      throw this.failure(error, 'Enterprise creation could not be completed.');
    }
  }

  @RouteConfig({ bodyLimit: 1024 })
  @Post('switch-workspace')
  async switchWorkspace(
    @Headers() headers: Record<string, string | undefined>,
    @Body() body: unknown,
    @Res() reply: SessionReply,
  ) {
    const workspaceId = body && typeof body === 'object' && !Array.isArray(body) && typeof (body as Record<string, unknown>).workspaceId === 'string'
      ? String((body as Record<string, unknown>).workspaceId).trim()
      : '';
    if (!workspaceId) throw new HttpException({ code: 'INPUT_INVALID', message: 'workspaceId is required.' }, 400);
    if (!this.sessions.switchWorkspaceSession) {
      throw new HttpException({ code: 'LOGIN_NOT_CONFIGURED', message: 'Workspace switching unavailable.' }, 503);
    }
    try {
      const switched = await this.sessions.switchWorkspaceSession(headers, workspaceId);
      if (!switched) throw new HttpException({ code: 'SESSION_EXPIRED', message: 'Active session required.' }, 401);
      return reply
        .header('Cache-Control', 'no-store')
        .header('Set-Cookie', switched.cookies)
        .code(200)
        .send({
          workspaceId: switched.workspaceId,
          role: switched.role,
          csrfToken: switched.csrfToken,
          expiresAt: switched.expiresAt,
        });
    } catch (error) {
      if (error instanceof HttpException) throw error;
      throw this.failure(error, 'Workspace switch could not be completed.');
    }
  }

  @Get('sessions')
  async listSessions(
    @Headers() headers: Record<string, string | undefined>,
    @Query('userId') targetUserId: string | undefined,
    @Res() reply: SessionReply,
  ) {
    const context = this.auth.resolve({ headers });
    if (!context || context.isDemo) throw new HttpException({ code: 'UNAUTHENTICATED', message: 'Authentication required.' }, 401);
    const effectiveUserId = targetUserId?.trim() || context.userId;
    if (effectiveUserId !== context.userId) {
      await this.requireMembershipManageForCrossUserSession(context);
    }
    const items = this.sessions.listUserSessions
      ? await this.sessions.listUserSessions(headers, context.workspaceId, effectiveUserId)
      : [];
    return reply.header('Cache-Control', 'no-store').code(200).send({ userId: effectiveUserId, items });
  }

  @Post('sessions/:sessionDigest/revoke')
  async revokeUserSession(
    @Headers() headers: Record<string, string | undefined>,
    @Param('sessionDigest') sessionDigest: string,
    @Query('userId') targetUserId: string | undefined,
    @Res() reply: SessionReply,
  ) {
    const context = this.auth.resolve({ headers });
    if (!context || context.isDemo) throw new HttpException({ code: 'UNAUTHENTICATED', message: 'Authentication required.' }, 401);
    const effectiveUserId = targetUserId?.trim() || context.userId;
    if (effectiveUserId !== context.userId) {
      await this.requireMembershipManageForCrossUserSession(context);
    }
    const revoked = this.sessions.revokeUserSession
      ? await this.sessions.revokeUserSession(context.workspaceId, effectiveUserId, sessionDigest)
      : false;
    if (!revoked) throw new HttpException({ code: 'SESSION_NOT_FOUND', message: 'Active session not found.' }, 404);
    return reply.header('Cache-Control', 'no-store').code(200).send({ revoked: true, sessionDigest });
  }

  private async requireMembershipManageForCrossUserSession(context: NonNullable<ReturnType<AuthContextResolver['resolve']>>) {
    if (context.role !== 'admin') {
      throw new HttpException({ code: 'FORBIDDEN', message: 'Only workspace admins with membership:manage may access another user sessions.' }, 403);
    }
    if (this.enterprise) {
      const evaluation = await this.enterprise.getEffectivePermissionsForUser(context.workspaceId, context.userId, context.role);
      if (!hasEffectiveCapability(evaluation, 'membership:manage')) {
        throw new HttpException({ code: 'FORBIDDEN', message: 'Effective capability membership:manage required.' }, 403);
      }
    }
  }
  private async sanitizeAndEnrichSessionView(view: Awaited<ReturnType<BrowserSessionPort['view']>>) {
    if (!view.authenticated || !view.context) return view;
    let displayName = sanitizeSessionLabel(view.context.displayName);
    let workspaceName = sanitizeSessionLabel(view.context.workspaceName);
    if (!this.sessions.viewAsync && !view.context.isDemo && this.identityResolver && (!displayName || !workspaceName)) {
      const resolved = await this.identityResolver.resolve(view.context).catch(() => null);
      if (resolved) {
        displayName = displayName ?? sanitizeSessionLabel(resolved.displayName);
        workspaceName = workspaceName ?? sanitizeSessionLabel(resolved.workspaceName);
      }
    }
    const { workspaceId, userId, role, isDemo } = view.context;
    const safeContext: BrowserSessionContext = {
      workspaceId,
      userId,
      role,
      isDemo,
      ...(displayName ? { displayName } : {}),
      ...(workspaceName ? { workspaceName } : {}),
    };
    return { ...view, context: safeContext };
  }
  private redirect(reply: SessionReply, result: { location: string; cookies: readonly string[] }) {
    return reply.header('Cache-Control', 'no-store').header('Referrer-Policy', 'no-referrer')
      .header('Set-Cookie', result.cookies).header('Location', result.location).code(302).send();
  }
  private failure(error: unknown, message = 'Sign in could not be completed.') {
    return new HttpException({ code: error instanceof BrowserSessionError ? error.code : 'LOGIN_UNAVAILABLE', message },
      error instanceof BrowserSessionError ? error.status : 503);
  }
}
