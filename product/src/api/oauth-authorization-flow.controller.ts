import { Body, Controller, Get, Header, Headers, HttpException, Inject, Param, Post } from '@nestjs/common';
import { RouteConfig } from '@nestjs/platform-fastify';
import { AUTH_CONTEXT_RESOLVER, type AuthContext, type AuthContextResolver } from '../ports/auth';
import {
  OAUTH_AUTHORIZATION_FLOW_SERVICE,
  OAuthAuthorizationFlowService,
  OAuthFlowError,
  type OAuthConnectorStatus,
  type StartOAuthResult,
} from '../application/integration/oauth-authorization-flow';

const CALLBACK_ALLOWED_KEYS = new Set(['code', 'state']);

export interface OAuthCallbackHttpResponse {
  readonly status: 'authorized';
  readonly connectorId: string;
  readonly providerFamily: string;
  readonly workspaceId: string;
  readonly tokenType: string;
  readonly expiresAt: string | null;
  readonly hasRefreshToken: boolean;
  readonly scopes: readonly string[];
}

/**
 * Strategic OAuth2 Authorization-Code (+ PKCE S256) HTTP Controller (`/v1/integrations/oauth/...`).
 *
 * Security Invariants:
 * - Never exposes deployment client secrets or exchanged raw access/refresh tokens in HTTP responses.
 * - `status` honestly discloses `interactive_oauth` vs `token_paste_only` fallback.
 * - `start` and `callback` are strictly admin-only and fail closed when deployment OAuth apps are unconfigured.
 */
@Controller('integrations/oauth')
export class OAuthAuthorizationFlowController {
  constructor(
    @Inject(AUTH_CONTEXT_RESOLVER) private readonly auth: AuthContextResolver,
    @Inject(OAUTH_AUTHORIZATION_FLOW_SERVICE) private readonly oauth: OAuthAuthorizationFlowService,
  ) {}

  @Get(':connectorId/status')
  @Header('Cache-Control', 'no-store')
  status(
    @Headers() headers: Record<string, string | undefined>,
    @Param('connectorId') connectorId: string,
  ): OAuthConnectorStatus {
    return this.executeSync(headers, false, () => this.oauth.getStatus(connectorId));
  }

  @Post(':connectorId/start')
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 4096 })
  start(
    @Headers() headers: Record<string, string | undefined>,
    @Param('connectorId') connectorId: string,
  ): StartOAuthResult {
    return this.executeSync(headers, true, (ctx) => this.oauth.startAuthorization(connectorId, ctx));
  }

  @Post(':connectorId/callback')
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 8192 })
  async callback(
    @Headers() headers: Record<string, string | undefined>,
    @Param('connectorId') connectorId: string,
    @Body() body: unknown,
  ): Promise<OAuthCallbackHttpResponse> {
    try {
      const ctx = this.resolveContext(headers, true);
      const { code, state } = this.parseCallbackBody(body);
      const exchanged = await this.oauth.handleCallback({ connectorId, code, state, actor: ctx });
      // Redact raw OAuth tokens at HTTP boundary — never echo accessToken or refreshToken back to client.
      return Object.freeze({
        status: 'authorized',
        connectorId: exchanged.connectorId,
        providerFamily: exchanged.providerFamily,
        workspaceId: exchanged.workspaceId,
        tokenType: exchanged.tokenType,
        expiresAt: exchanged.expiresAt,
        hasRefreshToken: exchanged.refreshToken !== null,
        scopes: exchanged.scopes,
      });
    } catch (error) {
      throw this.toHttpException(error);
    }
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

  private executeSync<T>(
    headers: Record<string, string | undefined>,
    requireAdmin: boolean,
    operation: (ctx: AuthContext) => T,
  ): T {
    try {
      const ctx = this.resolveContext(headers, requireAdmin);
      return operation(ctx);
    } catch (error) {
      throw this.toHttpException(error);
    }
  }

  private parseCallbackBody(body: unknown): { code: string; state: string } {
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new OAuthFlowError('INPUT_INVALID', 400, 'Request body must be a JSON object');
    }
    const record = body as Record<string, unknown>;
    for (const key of Object.keys(record)) {
      if (!CALLBACK_ALLOWED_KEYS.has(key)) {
        throw new OAuthFlowError('INPUT_INVALID', 400, `Unexpected field: ${key}`);
      }
    }
    if (typeof record.code !== 'string' || !record.code.trim()) {
      throw new OAuthFlowError('INPUT_INVALID', 400, 'code must be a non-empty string');
    }
    if (typeof record.state !== 'string' || !record.state.trim()) {
      throw new OAuthFlowError('INPUT_INVALID', 400, 'state must be a non-empty string');
    }
    return { code: record.code, state: record.state };
  }

  private toHttpException(error: unknown): HttpException {
    if (error instanceof HttpException) return error;
    if (error instanceof OAuthFlowError) {
      return new HttpException(
        {
          code: error.code,
          message: error.message,
          ...(error.details ? { details: error.details } : {}),
        },
        error.status,
      );
    }
    return new HttpException({ code: 'OAUTH_UNAVAILABLE', message: 'OAuth flow unavailable' }, 503);
  }
}
