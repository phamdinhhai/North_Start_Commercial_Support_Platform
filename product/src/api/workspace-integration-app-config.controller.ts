import { Body, Controller, Delete, Get, Header, Headers, HttpCode, HttpException, Inject, Param, Put } from '@nestjs/common';
import { RouteConfig } from '@nestjs/platform-fastify';
import { OAuthFlowError } from '../application/integration/oauth-flow-types';
import {
  OAUTH_APP_FAMILIES, parseWorkspaceOAuthApp, requireOAuthAppFamily, summarizeWorkspaceOAuthApp,
  WORKSPACE_OAUTH_CONFIG_STORE, type OAuthAppFamily, type WorkspaceOAuthAppSummary, type WorkspaceOAuthConfigStore,
} from '../application/integration/workspace-integration-app-config';
import { AUTH_CONTEXT_RESOLVER, type AuthContext, type AuthContextResolver } from '../ports/auth';

@Controller('integrations/app-configs')
export class WorkspaceIntegrationAppConfigController {
  constructor(
    @Inject(AUTH_CONTEXT_RESOLVER) private readonly auth: AuthContextResolver,
    @Inject(WORKSPACE_OAUTH_CONFIG_STORE) private readonly store: WorkspaceOAuthConfigStore | null,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @Header('Pragma', 'no-cache')
  list(@Headers() headers: Record<string, string | undefined>): Promise<{ readonly items: readonly WorkspaceOAuthAppSummary[] }> {
    return this.executeWorkspace(headers, async (store, actor) => {
      const items = await Promise.all(
        OAUTH_APP_FAMILIES.map(async (provider) =>
          summarizeWorkspaceOAuthApp(provider, await store.get(actor, provider), process.env)),
      );
      return { items };
    });
  }

  @Get(':providerFamily')
  @Header('Cache-Control', 'no-store')
  @Header('Pragma', 'no-cache')
  get(@Headers() headers: Record<string, string | undefined>, @Param('providerFamily') family: string): Promise<WorkspaceOAuthAppSummary> {
    return this.execute(headers, family, async (store, actor, provider) =>
      summarizeWorkspaceOAuthApp(provider, await store.get(actor, provider), process.env));
  }

  @Put(':providerFamily')
  @Header('Cache-Control', 'no-store')
  @Header('Pragma', 'no-cache')
  @RouteConfig({ bodyLimit: 8192 })
  put(
    @Headers() headers: Record<string, string | undefined>, @Param('providerFamily') family: string, @Body() body: unknown,
  ): Promise<WorkspaceOAuthAppSummary> {
    return this.execute(headers, family, async (store, actor, provider) => {
      const input = parseWorkspaceOAuthApp(body, provider, process.env);
      return summarizeWorkspaceOAuthApp(provider, await store.put(actor, provider, input), process.env);
    });
  }

  @Delete(':providerFamily')
  @Header('Cache-Control', 'no-store')
  @Header('Pragma', 'no-cache')
  @HttpCode(204)
  delete(@Headers() headers: Record<string, string | undefined>, @Param('providerFamily') family: string): Promise<void> {
    return this.execute(headers, family, (store, actor, provider) => store.delete(actor, provider));
  }

  private async executeWorkspace<T>(
    headers: Record<string, string | undefined>,
    fn: (store: WorkspaceOAuthConfigStore, actor: AuthContext) => Promise<T>,
    validate?: () => void,
  ): Promise<T> {
    try {
      const actor = this.auth.resolve({ headers });
      if (!actor) throw new OAuthFlowError('UNAUTHORIZED', 401, 'Authentication required');
      if (actor.isDemo || actor.role !== 'admin') throw new OAuthFlowError('FORBIDDEN', 403, 'Workspace admin role required');
      validate?.();
      if (!this.store) throw new OAuthFlowError('OAUTH_CUSTODY_UNAVAILABLE', 503, 'Workspace app configuration requires PostgreSQL custody');
      return await fn(this.store, actor);
    } catch (error) {
      const safe = error instanceof OAuthFlowError
        ? error : new OAuthFlowError('OAUTH_CUSTODY_UNAVAILABLE', 503, 'Workspace app configuration is unavailable');
      throw new HttpException({ code: safe.code, message: safe.message }, safe.status);
    }
  }

  private async execute<T>(
    headers: Record<string, string | undefined>, family: string,
    fn: (store: WorkspaceOAuthConfigStore, actor: AuthContext, provider: OAuthAppFamily) => Promise<T>,
  ): Promise<T> {
    let provider!: OAuthAppFamily;
    return this.executeWorkspace(
      headers,
      (store, actor) => fn(store, actor, provider),
      () => { provider = requireOAuthAppFamily(family); },
    );
  }
}
