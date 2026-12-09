import { Body, Controller, Delete, Get, Header, Headers, HttpException, Inject, Param, Post, Query, Res } from '@nestjs/common';
import { RouteConfig } from '@nestjs/platform-fastify';
import { AUTH_CONTEXT_RESOLVER, type AuthContext, type AuthContextResolver } from '../ports/auth';
import {
  OAUTH_AUTHORIZATION_FLOW_SERVICE,
  OAuthAuthorizationFlowService,
  OAuthFlowError,
  type OAuthActivateGrantResult,
  type OAuthConnectorStatus,
  type OAuthDiscoveredResourcesResult,
  type OAuthRefreshConnectionResult,
  type StartOAuthResult,
} from '../application/integration/oauth-authorization-flow';

const CALLBACK_ALLOWED_KEYS = new Set(['code', 'auth_code', 'state']);
const ACTIVATE_ALLOWED_KEYS = new Set(['resourceId', 'additionalCredentials']);
const ADDITIONAL_CRED_ALLOWED_KEYS = new Set(['developerToken', 'loginCustomerId']);

export interface OAuthRedirectReply {
  header(name: string, value: string): OAuthRedirectReply;
  code(status: number): OAuthRedirectReply;
  send(body?: unknown): unknown;
}

export interface OAuthCallbackHttpResponse {
  readonly status: 'authorized';
  readonly grantId: string;
  readonly connectorId: string;
  readonly providerFamily: string;
  readonly workspaceId: string;
  readonly tokenType: string;
  readonly expiresAt: string | null;
  readonly grantExpiresAt: string;
  readonly hasRefreshToken: boolean;
  readonly grantedScopes: readonly string[];
  readonly scopes: readonly string[];
  readonly additionalCredentialsRequired: readonly string[];
  readonly resourceDiscoveryKind: string;
  readonly stateStoreDurability: 'process_local_single_instance';
}

/**
 * Strategic OAuth2 Authorization-Code (+ PKCE S256) HTTP Controller (`/v1/integrations/oauth/...`).
 *
 * Security Invariants:
 * - Never exposes deployment client secrets or exchanged raw access/refresh tokens in URLs or HTTP responses.
 * - Automatic browser `GET /:connectorId/callback` redirects with `Cache-Control: no-store` and opaque `oauthGrant` ID only.
 * - Resource discovery, activation, cancellation, and server-side refresh are strictly admin-only and workspace-scoped.
 */
@Controller('integrations/oauth')
export class OAuthAuthorizationFlowController {
  constructor(
    @Inject(AUTH_CONTEXT_RESOLVER) private readonly auth: AuthContextResolver,
    @Inject(OAUTH_AUTHORIZATION_FLOW_SERVICE) private readonly oauth: OAuthAuthorizationFlowService,
  ) {}

  @Get('grants/:grantId/resources')
  @Header('Cache-Control', 'no-store')
  async discoverGrantResources(
    @Headers() headers: Record<string, string | undefined>,
    @Param('grantId') grantId: string,
  ): Promise<OAuthDiscoveredResourcesResult> {
    return this.executeAsync(headers, true, (ctx) => {
      const devToken = this.extractOptionalHeader(headers, 'x-google-ads-developer-token');
      return this.oauth.discoverGrantResources(ctx, grantId, devToken ? { developerToken: devToken } : {});
    });
  }

  @Post('grants/:grantId/activate')
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 8192 })
  async activateGrant(
    @Headers() headers: Record<string, string | undefined>,
    @Param('grantId') grantId: string,
    @Body() body: unknown,
  ): Promise<OAuthActivateGrantResult> {
    return this.executeAsync(headers, true, (ctx) => {
      const parsed = this.parseActivateBody(body);
      return this.oauth.activateGrant(ctx, grantId, parsed);
    });
  }

  @Delete('grants/:grantId')
  @Header('Cache-Control', 'no-store')
  cancelGrant(
    @Headers() headers: Record<string, string | undefined>,
    @Param('grantId') grantId: string,
  ): { readonly cancelled: true; readonly grantId: string; readonly connectorId: string } {
    return this.executeSync(headers, true, (ctx) => this.oauth.cancelGrant(ctx, grantId));
  }

  @Get(':connectorId/status')
  @Header('Cache-Control', 'no-store')
  status(
    @Headers() headers: Record<string, string | undefined>,
    @Param('connectorId') connectorId: string,
  ): Promise<OAuthConnectorStatus> {
    return this.executeAsync(headers, false, (ctx) => this.oauth.getScopedStatus(connectorId, ctx));
  }

  @Post(':connectorId/start')
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 4096 })
  start(
    @Headers() headers: Record<string, string | undefined>,
    @Param('connectorId') connectorId: string,
  ): Promise<StartOAuthResult> {
    return this.executeAsync(headers, true, (ctx) => this.oauth.startScopedAuthorization(connectorId, ctx));
  }

  @Get(':connectorId/callback')
  async browserCallback(
    @Headers() headers: Record<string, string | undefined>,
    @Param('connectorId') connectorId: string,
    @Query() query: Record<string, string | undefined>,
    @Res() reply: OAuthRedirectReply,
  ): Promise<unknown> {
    const actor = this.auth.resolve({ headers });
    const result = await this.oauth.handleBrowserCallback({
      connectorId,
      query: query ?? {},
      actor,
    });
    return reply
      .header('Cache-Control', 'no-store')
      .header('Referrer-Policy', 'no-referrer')
      .header('Location', result.redirectUrl)
      .code(302)
      .send();
  }

  @Post(':connectorId/callback')
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 8192 })
  async callback(
    @Headers() headers: Record<string, string | undefined>,
    @Param('connectorId') connectorId: string,
    @Body() body: unknown,
  ): Promise<OAuthCallbackHttpResponse> {
    return this.executeAsync(headers, true, async (ctx) => {
      const { code, authCode, state } = this.parseCallbackBody(body);
      const pendingGrant = await this.oauth.handleCallback({ connectorId, code, authCode, state, actor: ctx });
      return Object.freeze({
        status: 'authorized',
        grantId: pendingGrant.grantId,
        connectorId: pendingGrant.connectorId,
        providerFamily: pendingGrant.providerFamily,
        workspaceId: pendingGrant.workspaceId,
        tokenType: pendingGrant.tokenType,
        expiresAt: pendingGrant.expiresAt,
        grantExpiresAt: pendingGrant.grantExpiresAt,
        hasRefreshToken: pendingGrant.hasRefreshToken,
        grantedScopes: pendingGrant.grantedScopes,
        scopes: pendingGrant.scopes,
        additionalCredentialsRequired: pendingGrant.additionalCredentialsRequired,
        resourceDiscoveryKind: pendingGrant.resourceDiscoveryKind,
        stateStoreDurability: pendingGrant.stateStoreDurability,
      });
    });
  }

  @Post(':connectorId/connections/:connectionId/refresh')
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 4096 })
  async refreshConnection(
    @Headers() headers: Record<string, string | undefined>,
    @Param('connectorId') connectorId: string,
    @Param('connectionId') connectionId: string,
  ): Promise<OAuthRefreshConnectionResult> {
    return this.executeAsync(headers, true, (ctx) => this.oauth.refreshConnectionToken(ctx, connectionId, connectorId));
  }

  private resolveContext(headers: Record<string, string | undefined>, requireAdmin: boolean): AuthContext {
    const ctx = this.auth.resolve({ headers });
    if (!ctx) throw new OAuthFlowError('UNAUTHORIZED', 401, 'Authentication required');
    if (ctx.isDemo) throw new OAuthFlowError('FORBIDDEN', 403, 'Demo workspaces cannot access OAuth endpoints');
    if (requireAdmin && ctx.role !== 'admin') {
      throw new OAuthFlowError('FORBIDDEN', 403, 'Workspace admin role required for OAuth authorization');
    }
    return ctx;
  }

  private executeSync<T>(headers: Record<string, string | undefined>, requireAdmin: boolean, operation: (ctx: AuthContext) => T): T {
    try {
      return operation(this.resolveContext(headers, requireAdmin));
    } catch (error) {
      throw this.toHttpException(error);
    }
  }

  private async executeAsync<T>(
    headers: Record<string, string | undefined>,
    requireAdmin: boolean,
    operation: (ctx: AuthContext) => Promise<T>,
  ): Promise<T> {
    try {
      return await operation(this.resolveContext(headers, requireAdmin));
    } catch (error) {
      throw this.toHttpException(error);
    }
  }

  private extractOptionalHeader(headers: Record<string, string | undefined>, name: string): string | undefined {
    const target = name.toLowerCase();
    for (const [key, value] of Object.entries(headers ?? {})) {
      if (key.toLowerCase() === target && typeof value === 'string' && value.trim()) {
        return value.trim();
      }
    }
    return undefined;
  }

  private parseCallbackBody(body: unknown): { code?: string; authCode?: string; state: string } {
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new OAuthFlowError('INPUT_INVALID', 400, 'Request body must be a JSON object');
    }
    const record = body as Record<string, unknown>;
    for (const key of Object.keys(record)) {
      if (!CALLBACK_ALLOWED_KEYS.has(key)) throw new OAuthFlowError('INPUT_INVALID', 400, `Unexpected field: ${key}`);
    }
    const code = typeof record.code === 'string' && record.code.trim() ? record.code : undefined;
    const authCode = typeof record.auth_code === 'string' && record.auth_code.trim() ? record.auth_code : undefined;
    if (!code && !authCode) {
      throw new OAuthFlowError('INPUT_INVALID', 400, 'code or auth_code must be a non-empty string');
    }
    if (typeof record.state !== 'string' || !record.state.trim()) {
      throw new OAuthFlowError('INPUT_INVALID', 400, 'state must be a non-empty string');
    }
    return { code, authCode, state: record.state };
  }

  private parseActivateBody(body: unknown): {
    readonly resourceId: string;
    readonly additionalCredentials?: Readonly<Record<string, string>>;
  } {
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new OAuthFlowError('INPUT_INVALID', 400, 'Request body must be a JSON object');
    }
    const record = body as Record<string, unknown>;
    for (const key of Object.keys(record)) {
      if (!ACTIVATE_ALLOWED_KEYS.has(key)) throw new OAuthFlowError('INPUT_INVALID', 400, `Unexpected field: ${key}`);
    }
    if (typeof record.resourceId !== 'string' || !record.resourceId.trim()) {
      throw new OAuthFlowError('INPUT_INVALID', 400, 'resourceId must be a non-empty string');
    }
    let additionalCredentials: Record<string, string> | undefined;
    if (record.additionalCredentials !== undefined) {
      if (!record.additionalCredentials || typeof record.additionalCredentials !== 'object' || Array.isArray(record.additionalCredentials)) {
        throw new OAuthFlowError('INPUT_INVALID', 400, 'additionalCredentials must be an object');
      }
      additionalCredentials = {};
      for (const [k, v] of Object.entries(record.additionalCredentials as Record<string, unknown>)) {
        if (!ADDITIONAL_CRED_ALLOWED_KEYS.has(k)) {
          throw new OAuthFlowError('INPUT_INVALID', 400, `Unexpected additionalCredentials field: ${k}`);
        }
        if (typeof v !== 'string') {
          throw new OAuthFlowError('INPUT_INVALID', 400, `additionalCredentials.${k} must be a string`);
        }
        additionalCredentials[k] = v;
      }
    }
    return { resourceId: record.resourceId.trim(), ...(additionalCredentials ? { additionalCredentials } : {}) };
  }

  private toHttpException(error: unknown): HttpException {
    if (error instanceof HttpException) return error;
    if (error instanceof OAuthFlowError) {
      return new HttpException(
        { code: error.code, message: error.message, ...(error.details ? { details: error.details } : {}) },
        error.status,
      );
    }
    return new HttpException({ code: 'OAUTH_UNAVAILABLE', message: 'OAuth flow unavailable' }, 503);
  }
}
