import { Controller, Get, Headers, HttpException, Inject, Optional, Post, Query, Res } from '@nestjs/common';
import { BROWSER_SESSION, BrowserSessionError, type BrowserSessionPort } from '../ports/browser-session';
import { AUTH_CONTEXT_RESOLVER, type AuthContextResolver } from '../ports/auth';
import { SYNTHETIC_PILOT_MODE } from '../ports/pilot-mode';
import { SOURCE_SYNTHETIC_MODE } from '../ports/source-fixture-decoder';
import { DISTRIBUTION_FEATURE_CONFIG } from '../ports/distribution';
import type { DistributionFeatureConfig } from '../domain/distribution/distribution.types';
import { BUILD_IDENTITY, type BuildIdentity } from '../ports/runtime-policy';
import { resolveRuntimeClassification } from '../application/runtime/runtime-policy';

interface SessionReply { header(name: string, value: string | readonly string[]): SessionReply; code(status: number): SessionReply; send(body?: unknown): unknown }
@Controller('auth')
export class BrowserSessionController {
  constructor(@Inject(BROWSER_SESSION) private readonly sessions: BrowserSessionPort,
    @Inject(AUTH_CONTEXT_RESOLVER) private readonly auth: AuthContextResolver,
    @Optional() @Inject(SYNTHETIC_PILOT_MODE) private readonly syntheticOnly = false,
    @Optional() @Inject(SOURCE_SYNTHETIC_MODE) private readonly sourceIntegration = false,
    @Optional() @Inject(DISTRIBUTION_FEATURE_CONFIG) private readonly distributionConfig?: DistributionFeatureConfig,
    @Optional() @Inject(BUILD_IDENTITY) private readonly buildIdentity?: BuildIdentity) {}

  @Get('login')
  login(
    @Query('workspace') workspace: string | undefined,
    @Query('returnTo') returnTo: string | undefined,
    @Res() reply: SessionReply,
  ) {
    try { return this.redirect(reply, this.sessions.begin(workspace, returnTo)); } catch (error) { throw this.failure(error); }
  }
  @Get('callback')
  async callback(@Query() query: { code?: string; state?: string; error?: string }, @Headers() headers: Record<string, string | undefined>, @Res() reply: SessionReply) {
    try { return this.redirect(reply, await this.sessions.complete(query, headers)); } catch (error) { throw this.failure(error); }
  }
  @Get('session')
  session(@Headers() headers: Record<string, string | undefined>, @Res() reply: SessionReply) {
    let classification;
    try {
      classification = resolveRuntimeClassification(process.env);
    } catch {
      classification = {
        deploymentMode: 'development',
        identityMode: process.env.AUTH_MODE === 'oidc' ? 'oidc-live' : 'legacy',
        providerExecutionMode: 'disabled',
        dataClassification: this.syntheticOnly ? 'synthetic' : 'real',
        syntheticOnly: this.syntheticOnly,
        liveProvidersAuthorized: false,
      } as const;
    }
    const buildSha = this.buildIdentity?.buildSha?.slice(0, 12)
      ?? ((process.env.APP_BUILD_SHA ?? process.env.GITHUB_SHA ?? '').trim().slice(0, 12) || undefined);
    return reply.header('Cache-Control', 'no-store').send({
      ...this.sessions.view(headers, this.auth.resolve({ headers })),
      syntheticOnly: this.syntheticOnly,
      sourceIntegration: this.sourceIntegration,
      distributionEnabled: Boolean(this.distributionConfig?.enabled),
      runtime: {
        version: this.buildIdentity?.version ?? process.env.npm_package_version ?? '0.1.0',
        deploymentMode: classification.deploymentMode,
        authMode: classification.identityMode,
        providerExecutionMode: classification.providerExecutionMode,
        dataClassification: classification.dataClassification,
        buildSource: this.buildIdentity?.source ?? 'env-fallback',
        ...(buildSha ? { buildSha } : {}),
        ...(this.buildIdentity?.builtAt ? { builtAt: this.buildIdentity.builtAt } : {}),
      },
    });
  }
  @Post('logout')
  logout(@Headers() headers: Record<string, string | undefined>, @Res() reply: SessionReply) {
    return reply.header('Cache-Control', 'no-store').header('Set-Cookie', this.sessions.logout(headers)).code(204).send();
  }
  private redirect(reply: SessionReply, result: { location: string; cookies: readonly string[] }) {
    return reply.header('Cache-Control', 'no-store').header('Referrer-Policy', 'no-referrer')
      .header('Set-Cookie', result.cookies).header('Location', result.location).code(302).send();
  }
  private failure(error: unknown) {
    return new HttpException({ code: error instanceof BrowserSessionError ? error.code : 'LOGIN_UNAVAILABLE', message: 'Sign in could not be completed.' },
      error instanceof BrowserSessionError ? error.status : 503);
  }
}
