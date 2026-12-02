import { Body, Controller, Header, Headers, HttpException, Inject, Post } from '@nestjs/common';
import { RouteConfig } from '@nestjs/platform-fastify';
import { AUTH_CONTEXT_RESOLVER, MEMBERSHIP_STORE, type AuthContext, type AuthContextResolver, type MembershipReader } from '../ports/auth';
import { ProviderCredentialError, type ProviderConnectionIdentity } from '../ports/provider-credentials';
import { SYNTHETIC_PROVIDER_OAUTH, SyntheticOAuthError } from '../ports/synthetic-provider-oauth';
import { SourceIntegrationError } from '../ports/source-observation';
import { SyntheticProviderOAuthService } from '../application/provider-credentials/synthetic-provider-oauth.service';
import { SourceIntegrationService } from '../application/source-integration/source-integration.service';
import { isObject } from '../application/integration/config';

@Controller('integration/oauth-fixture')
export class SyntheticProviderOAuthController {
  constructor(
    @Inject(SYNTHETIC_PROVIDER_OAUTH) private readonly service: SyntheticProviderOAuthService | null,
    @Inject(AUTH_CONTEXT_RESOLVER) private readonly auth: AuthContextResolver,
    @Inject(MEMBERSHIP_STORE) private readonly members: MembershipReader,
    @Inject(SourceIntegrationService) private readonly sources: SourceIntegrationService,
  ) {}

  @Post('start')
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 4096 })
  start(@Headers() headers: Record<string, string | undefined>, @Body() value: unknown) {
    return this.run(headers, async (service, ctx) => {
      const { connectionId } = this.body(value, 'connectionId');
      if (typeof connectionId !== 'string') throw new SyntheticOAuthError('INPUT_INVALID', 400);
      const source = await this.sources.connection(ctx, connectionId);
      if (source.status !== 'active') throw new SyntheticOAuthError('OAUTH_CONNECTION_UNAVAILABLE', 404);
      return service.start(ctx, connectionId);
    });
  }

  @Post('callback')
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 4096 })
  callback(@Headers() headers: Record<string, string | undefined>, @Body() value: unknown) {
    return this.run(headers, async (service, ctx) => {
      const { state, code } = this.body(value, 'code,state');
      return service.complete(ctx, { state, code }, connection => this.assertConnection(ctx, connection));
    });
  }

  @Post('refresh')
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 4096 })
  refresh(@Headers() headers: Record<string, string | undefined>, @Body() value: unknown) {
    return this.run(headers, (service, ctx) => {
      const { credentialId, expectedVersion } = this.body(value, 'credentialId,expectedVersion');
      return service.refresh(ctx, credentialId, expectedVersion, connection => this.assertConnection(ctx, connection));
    });
  }

  @Post('status')
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 4096 })
  inspect(@Headers() headers: Record<string, string | undefined>, @Body() value: unknown) {
    return this.run(headers, (service, ctx) => service.inspect(ctx, this.body(value, 'credentialId').credentialId));
  }

  @Post('revoke')
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 4096 })
  revoke(@Headers() headers: Record<string, string | undefined>, @Body() value: unknown) {
    return this.run(headers, (service, ctx) => service.revoke(ctx, this.body(value, 'credentialId').credentialId));
  }

  private body(value: unknown, keys: string) {
    if (!isObject(value) || Object.keys(value).sort().join() !== keys) throw new SyntheticOAuthError('INPUT_INVALID', 400);
    return value;
  }

  private async assertCurrent(ctx: AuthContext) {
    const active = await this.members.listActive(ctx.userId);
    if (!active.some(row => row.workspaceId === ctx.workspaceId && row.baseRole === 'admin' &&
      row.status === 'active' && row.revokedAt === null)) {
      throw new SyntheticOAuthError('FORBIDDEN', 403);
    }
  }

  private async assertConnection(ctx: AuthContext, connection: ProviderConnectionIdentity) {
    await this.assertCurrent(ctx);
    const source = await this.sources.connection(ctx, connection.connectionId);
    if (source.status !== 'active' || source.provider !== connection.provider || source.pageId !== connection.accountId) {
      throw new SyntheticOAuthError('OAUTH_CONNECTION_UNAVAILABLE', 404);
    }
  }

  private async run<T>(
    headers: Record<string, string | undefined>,
    operation: (service: SyntheticProviderOAuthService, ctx: AuthContext) => Promise<T>,
  ) {
    try {
      if (!this.service) throw new SyntheticOAuthError('OAUTH_DISABLED', 404);
      const ctx = this.auth.resolve({ headers });
      if (!ctx) throw new HttpException({ code: 'UNAUTHORIZED' }, 401);
      if (ctx.role !== 'admin' || ctx.isDemo) throw new SyntheticOAuthError('FORBIDDEN', 403);
      await this.assertCurrent(ctx);
      return await operation(this.service, ctx);
    } catch (error) {
      if (error instanceof HttpException) throw error;
      if (error instanceof SyntheticOAuthError || error instanceof ProviderCredentialError || error instanceof SourceIntegrationError) {
        throw new HttpException({ code: error.code }, error.status);
      }
      throw new HttpException({ code: 'OAUTH_UNAVAILABLE' }, 503);
    }
  }
}
