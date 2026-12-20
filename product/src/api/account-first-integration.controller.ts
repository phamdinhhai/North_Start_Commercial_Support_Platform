import { Body, Controller, Get, Header, Headers, HttpException, Inject, Param, Post } from '@nestjs/common';
import { RouteConfig } from '@nestjs/platform-fastify';
import { AUTH_CONTEXT_RESOLVER, type AuthContext, type AuthContextResolver } from '../ports/auth';
import {
  ACCOUNT_FIRST_INTEGRATION_SERVICE,
  AccountFirstIntegrationService,
  MAX_ACCOUNT_ACTIVATION_RESOURCES,
  type BulkActivationResourceItem,
} from '../application/integration/account-first-integration.service';
import type { IntegrationHistoryMode } from '../ports/integration-sync';
import type { McpAuthHeaderMode } from '../application/integration/official-mcp-profiles';
import { UniversalMcpError } from '../application/integration/universal-remote-mcp-helpers';
import { OAuthFlowError } from '../application/integration/oauth-flow-types';

const UUID_RE = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function parseResourceItems(body: unknown): {
  readonly items: BulkActivationResourceItem[];
  readonly additionalCredentials?: Record<string, string>;
} {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new UniversalMcpError('INPUT_INVALID', 400, 'Request body must be a JSON object');
  }
  const record = body as Record<string, unknown>;
  if (!Array.isArray(record.resources) || record.resources.length === 0 || record.resources.length > MAX_ACCOUNT_ACTIVATION_RESOURCES) {
    throw new UniversalMcpError('INPUT_INVALID', 400, `resources must be a non-empty array of up to ${MAX_ACCOUNT_ACTIVATION_RESOURCES} items`);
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
  return { items, additionalCredentials };
}

/**
 * §14–§15 Account-First Parent Account, Direct-Token Auth, Multi-Resource Binding & Bulk Sync HTTP Surface.
 */
@Controller('integrations')
export class AccountFirstIntegrationController {
  constructor(
    @Inject(AUTH_CONTEXT_RESOLVER) private readonly auth: AuthContextResolver,
    @Inject(ACCOUNT_FIRST_INTEGRATION_SERVICE) private readonly accounts: AccountFirstIntegrationService,
  ) {}

  @Post('accounts/authenticate-token')
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 16_384 })
  authenticateDirectToken(
    @Headers() headers: Record<string, string | undefined>,
    @Body() body: unknown,
  ) {
    return this.execute(headers, (ctx) => {
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        throw new UniversalMcpError('INPUT_INVALID', 400, 'Request body must be a JSON object');
      }
      const r = body as Record<string, unknown>;
      if (typeof r.connectorId !== 'string' || !r.connectorId.trim()) {
        throw new UniversalMcpError('INPUT_INVALID', 400, 'connectorId is required');
      }
      if (typeof r.token !== 'string' || !r.token.trim()) {
        throw new UniversalMcpError('INPUT_INVALID', 400, 'token is required');
      }
      return this.accounts.authenticateDirectToken(ctx, {
        connectorId: r.connectorId.trim(),
        token: r.token.trim(),
        ...(typeof r.baseUrl === 'string' && r.baseUrl.trim() ? { baseUrl: r.baseUrl.trim() } : {}),
        ...(typeof r.endpointUrl === 'string' && r.endpointUrl.trim() ? { endpointUrl: r.endpointUrl.trim() } : {}),
        ...(typeof r.authHeaderMode === 'string' && r.authHeaderMode.trim()
          ? { authHeaderMode: r.authHeaderMode.trim() as McpAuthHeaderMode }
          : {}),
      });
    });
  }

  @Get('accounts')
  @Header('Cache-Control', 'no-store')
  listAccounts(@Headers() headers: Record<string, string | undefined>) {
    return this.execute(headers, (ctx) => this.accounts.listAccounts(ctx));
  }

  @Get('portfolio-inventory')
  @Header('Cache-Control', 'no-store')
  getPortfolioInventory(@Headers() headers: Record<string, string | undefined>) {
    return this.execute(headers, (ctx) => this.accounts.getPortfolioInventory(ctx));
  }

  @Get('accounts/:accountId/resources')
  @Header('Cache-Control', 'no-store')
  getAccountResources(
    @Headers() headers: Record<string, string | undefined>,
    @Param('accountId') accountId: string,
  ) {
    return this.execute(headers, (ctx) => {
      if (!UUID_RE.test(accountId)) throw new UniversalMcpError('INPUT_INVALID', 400, 'Invalid accountId');
      return this.accounts.getAccountResources(ctx, accountId);
    });
  }

  @Post('accounts/:accountId/discover')
  @Header('Cache-Control', 'no-store')
  discoverAccountResources(
    @Headers() headers: Record<string, string | undefined>,
    @Param('accountId') accountId: string,
  ) {
    return this.execute(headers, (ctx) => {
      if (!UUID_RE.test(accountId)) throw new UniversalMcpError('INPUT_INVALID', 400, 'Invalid accountId');
      return this.accounts.discoverAccountResources(ctx, accountId);
    });
  }

  @Post('accounts/:accountId/bindings')
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 131_072 })
  bindAccountResources(
    @Headers() headers: Record<string, string | undefined>,
    @Param('accountId') accountId: string,
    @Body() body: unknown,
  ) {
    return this.execute(headers, (ctx) => {
      if (!UUID_RE.test(accountId)) throw new UniversalMcpError('INPUT_INVALID', 400, 'Invalid accountId');
      const { items, additionalCredentials } = parseResourceItems(body);
      return this.accounts.bindAccountResources(ctx, accountId, items, additionalCredentials);
    });
  }

  @Post('accounts/:accountId/sync')
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 65_536 })
  syncAccount(
    @Headers() headers: Record<string, string | undefined>,
    @Param('accountId') accountId: string,
    @Body() body: unknown,
  ) {
    return this.execute(headers, (ctx) => {
      if (!UUID_RE.test(accountId)) throw new UniversalMcpError('INPUT_INVALID', 400, 'Invalid accountId');
      const r = body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
      const connectionIds = Array.isArray(r.connectionIds)
        ? r.connectionIds.filter((id): id is string => typeof id === 'string' && UUID_RE.test(id))
        : undefined;
      const syncWindowDays = typeof r.syncWindowDays === 'number' && Number.isInteger(r.syncWindowDays)
        ? r.syncWindowDays
        : undefined;
      const mode = r.mode === 'initial' || r.mode === 'manual' ? r.mode : undefined;
      const historyMode = typeof r.historyMode === 'string' ? (r.historyMode as IntegrationHistoryMode) : undefined;
      const sinceDate = typeof r.sinceDate === 'string' && r.sinceDate.trim() ? r.sinceDate.trim() : undefined;
      const untilDate = typeof r.untilDate === 'string' && r.untilDate.trim() ? r.untilDate.trim() : undefined;
      const selectedDatasets = Array.isArray(r.selectedDatasets)
        ? r.selectedDatasets.filter((d): d is string => typeof d === 'string' && d.trim().length > 0).map((d) => d.trim())
        : undefined;
      const continuationCursor = typeof r.continuationCursor === 'string' && r.continuationCursor.trim()
        ? r.continuationCursor.trim()
        : undefined;
      return this.accounts.syncAccount(ctx, accountId, {
        connectionIds, syncWindowDays, mode, historyMode, sinceDate, untilDate, selectedDatasets, continuationCursor,
      });
    });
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
  @RouteConfig({ bodyLimit: 131_072 })
  activateGrantBulk(
    @Headers() headers: Record<string, string | undefined>,
    @Param('grantId') grantId: string,
    @Body() body: unknown,
  ) {
    return this.execute(headers, (ctx) => {
      const { items, additionalCredentials } = parseResourceItems(body);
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
