import { Body, Controller, Get, Header, Headers, HttpException, Inject, Param, Post } from '@nestjs/common';
import { RouteConfig } from '@nestjs/platform-fastify';
import { AUTH_CONTEXT_RESOLVER, type AuthContext, type AuthContextResolver } from '../ports/auth';
import {
  ACCOUNT_FIRST_INTEGRATION_SERVICE,
  AccountFirstIntegrationService,
  type BulkActivationResourceItem,
} from '../application/integration/account-first-integration.service';
import { UniversalMcpError } from '../application/integration/universal-remote-mcp-helpers';
import { OAuthFlowError } from '../application/integration/oauth-flow-types';

const UUID_RE = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/**
 * §14–§15 Account-First Parent Account & Multi-Resource Bulk Activation HTTP Surface.
 */
@Controller('integrations')
export class AccountFirstIntegrationController {
  constructor(
    @Inject(AUTH_CONTEXT_RESOLVER) private readonly auth: AuthContextResolver,
    @Inject(ACCOUNT_FIRST_INTEGRATION_SERVICE) private readonly accounts: AccountFirstIntegrationService,
  ) {}

  @Get('accounts')
  @Header('Cache-Control', 'no-store')
  listAccounts(@Headers() headers: Record<string, string | undefined>) {
    return this.execute(headers, (ctx) => this.accounts.listAccounts(ctx));
  }

  @Post('accounts/:accountId/revoke')
  @Header('Cache-Control', 'no-store')
  revokeAccount(
    @Headers() headers: Record<string, string | undefined>,
    @Param('accountId') accountId: string,
  ) {
    return this.execute(headers, (ctx) => {
      if (!UUID_RE.test(accountId)) throw new UniversalMcpError('INPUT_INVALID', 400, 'Invalid accountId');
      return this.accounts.revokeAccount(ctx, accountId);
    });
  }

  @Post('oauth/grants/:grantId/discover')
  @Header('Cache-Control', 'no-store')
  retryGrantDiscovery(
    @Headers() headers: Record<string, string | undefined>,
    @Param('grantId') grantId: string,
  ) {
    return this.execute(headers, (ctx) => this.accounts.retryGrantDiscovery(ctx, grantId));
  }

  @Post('oauth/grants/:grantId/activate-bulk')
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 32_768 })
  activateGrantBulk(
    @Headers() headers: Record<string, string | undefined>,
    @Param('grantId') grantId: string,
    @Body() body: unknown,
  ) {
    return this.execute(headers, (ctx) => {
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        throw new UniversalMcpError('INPUT_INVALID', 400, 'Request body must be a JSON object');
      }
      const record = body as Record<string, unknown>;
      if (!Array.isArray(record.resources) || record.resources.length === 0 || record.resources.length > 50) {
        throw new UniversalMcpError('INPUT_INVALID', 400, 'resources must be a non-empty array of up to 50 items');
      }
      const items: BulkActivationResourceItem[] = record.resources.map((raw) => {
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
          throw new UniversalMcpError('INPUT_INVALID', 400, 'Every resource entry must be an object');
        }
        const r = raw as Record<string, unknown>;
        if (typeof r.resourceId !== 'string' || !r.resourceId.trim()) {
          throw new UniversalMcpError('INPUT_INVALID', 400, 'Each resource must include a non-empty resourceId');
        }
        return {
          resourceId: r.resourceId.trim(),
          ...(typeof r.resourceName === 'string' ? { resourceName: r.resourceName.trim() } : {}),
          ...(Array.isArray(r.selectedDatasets) ? { selectedDatasets: r.selectedDatasets.filter((x): x is string => typeof x === 'string') } : {}),
          ...(typeof r.syncWindowDays === 'number' && Number.isInteger(r.syncWindowDays) ? { syncWindowDays: r.syncWindowDays } : {}),
          ...(typeof r.loginCustomerId === 'string' ? { loginCustomerId: r.loginCustomerId.trim() } : {}),
        };
      });
      const additionalCredentials = record.additionalCredentials && typeof record.additionalCredentials === 'object' && !Array.isArray(record.additionalCredentials)
        ? (record.additionalCredentials as Record<string, string>)
        : undefined;
      return this.accounts.activateGrantBulk(ctx, grantId, items, additionalCredentials);
    });
  }

  private async execute<T>(
    headers: Record<string, string | undefined>,
    action: (ctx: AuthContext) => Promise<T>,
  ): Promise<T> {
    try {
      const ctx = this.auth.resolve({ headers });
      if (!ctx) throw new UniversalMcpError('UNAUTHORIZED', 401, 'Authentication required');
      if (ctx.isDemo || ctx.role !== 'admin') throw new UniversalMcpError('FORBIDDEN', 403, 'Workspace admin role required');
      return await action(ctx);
    } catch (error) {
      if (error instanceof HttpException) throw error;
      if (error instanceof UniversalMcpError) throw new HttpException({ code: error.code, message: error.message }, error.status);
      if (error instanceof OAuthFlowError) throw new HttpException({ code: error.code, message: error.message }, error.status);
      throw new HttpException({ code: 'PROVIDER_UNAVAILABLE', message: 'Account-first operation failed' }, 503);
    }
  }
}
