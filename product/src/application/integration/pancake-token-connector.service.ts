import type { AuthContext } from '../../ports/auth';
import {
  CredentialBrokerError, type ConnectorCapability, type CredentialBrokerPort,
  type PageAccessTokenBundle, type ResolvedCredentialLease,
} from '../../ports/connector-credential-bundle';
import type { IntegrationHistoryMode, IntegrationSyncDateCoverage } from '../../ports/integration-sync';
import type { ProviderExecutionMode, RuntimeClassification } from '../../ports/runtime-policy';
import { SourceIntegrationError, type SourceConnection, type SourceReceipt } from '../../ports/source-observation';
import { resolveRuntimeClassification } from '../runtime/runtime-policy';
import type { SourceIntegrationService } from '../source-integration/source-integration.service';
import { AesGcmCredentialBroker, deriveCustodyKeyFromEnv } from './aes-gcm-credential-broker';
import { subtractIsoDays } from './connector-checkpoint-window';
import { mapPancakeMessagesResponseContext } from './pancake-native-customer-context';
import { resolveScopedConnectorExecutionMode, resolveScopedPilotResourceBounds, type ScopedPilotReadOperation } from './provider-scoped-activation';
import {
  DEFAULT_MAX_PANCAKE_PAGINATION_PAGES, defaultPancakeFetcher, discoverPancakePages, fetchPancakeConversations,
  generatePancakePageAccessTokenDetailed, MAX_PANCAKE_PAGINATION_PAGES, PancakeTokenConnectorError,
  probePancakeEndpoint, resolveAllowedPancakeBaseUrl, type DiscoveredPancakePage, type PancakeHttpFetcher, type PancakeTokenHint,
} from './pancake-token-http';
import { buildPancakeSourceObservation, PANCAKE_BROKER_ERROR_MAP, PANCAKE_SOURCE_ERROR_MAP, resolveEnforcedPancakeSyncBounds } from './pancake-token-normalize';

export { AesGcmCredentialBroker, deriveCustodyKeyFromEnv } from './aes-gcm-credential-broker';
export {
  DEFAULT_MAX_PANCAKE_PAGINATION_PAGES, MAX_PANCAKE_PAGINATION_PAGES, PancakeTokenConnectorError, redactSensitiveUrlTokens,
  resolveAllowedPancakeBaseUrl, type DiscoveredPancakePage, type PancakeHttpFetcher, type PancakeHttpResponse, type PancakeTokenConnectorErrorCode,
} from './pancake-token-http';

export const PANCAKE_TOKEN_CONNECTOR_SERVICE = Symbol('PANCAKE_TOKEN_CONNECTOR_SERVICE');
export const PANCAKE_PAGE_TOKEN_CONNECTOR_ID = 'pancake-page-token-api';

const CONNECTOR_ID = PANCAKE_PAGE_TOKEN_CONNECTOR_ID;
const UUID_RE = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const PAGE_ID_RE = /^[A-Za-z0-9._:@=-]{1,128}$/;
const TOKEN_MIN_LENGTH = 8;
const TOKEN_MAX_LENGTH = 4096;
const MAX_CONVERSATIONS_PER_SYNC = 100;

export interface DiscoverPancakePagesInput { readonly accessToken: string; readonly baseUrl?: string; }
export interface PancakePageDiscoveryResult { readonly pages: readonly DiscoveredPancakePage[]; }
export interface ConnectPancakeAccountPagesInput {
  readonly accessToken: string;
  readonly pageIds: readonly string[];
  readonly baseUrl?: string;
}
export interface ConnectPancakeAccountPagesResult {
  readonly activated: readonly PancakeTokenConnectionResult[];
  readonly failed: readonly { readonly pageId: string; readonly code: string; readonly message: string }[];
  readonly discoveredCount: number;
}
export interface ConnectPancakeTokenInput {
  readonly pageId: string;
  readonly pageAccessToken: string;
  readonly baseUrl?: string;
  readonly tokenHint?: PancakeTokenHint;
  readonly pageName?: string | null;
  readonly pagePlatform?: string | null;
  readonly pageAvatarUrl?: string | null;
}
export interface RotatePancakeTokenInput { readonly pageAccessToken: string; readonly baseUrl?: string; readonly expectedVersion?: number; }
export interface SyncPancakeConversationsInput {
  readonly limit?: number;
  readonly conversationId?: string;
  readonly maxMessages?: number;
  readonly maxPages?: number;
  readonly syncWindowDays?: number;
  readonly historyMode?: IntegrationHistoryMode;
  readonly sinceDate?: string;
  readonly untilDate?: string;
  readonly selectedDatasets?: readonly string[];
  readonly continuationCursor?: string | null;
}
export interface PancakeTokenConnectionResult {
  readonly connectionId: string; readonly provider: 'pancake'; readonly authStrategy: 'page-access-token';
  readonly pageId: string; readonly credentialVersion: number; readonly status: 'active' | 'revoked';
  readonly executionMode: Exclude<ProviderExecutionMode, 'disabled'>; readonly validatedAt: string;
}
export interface PancakeConversationSyncResult {
  readonly connectionId: string; readonly provider: 'pancake'; readonly pageId: string;
  readonly executionMode: Exclude<ProviderExecutionMode, 'disabled'>;
  readonly fetchedConversations: number; readonly pagesProcessed?: number;
  readonly truncated?: boolean; readonly hasMore?: boolean; readonly continuationCursor?: string | null;
  readonly dateCoverage?: IntegrationSyncDateCoverage;
  readonly acquiredReceipts: number; readonly duplicateReceipts: number;
  readonly completeness: 'UNKNOWN' | 'PARTIAL'; readonly syncedAt: string; readonly receipts: readonly SourceReceipt[];
}
export interface PancakeCanonicalCustomerProjectorPort {
  (actor: AuthContext, record: {
    readonly identity: {
      readonly pageId: string; readonly pageCustomerId: string | null; readonly psid: string | null;
      readonly globalCustomerId: string | null; readonly globalCustomerScopeVerification: 'UNVERIFIED_DOCUMENTED_GLOBAL_ID' | 'NOT_PRESENT';
    };
    readonly name: string | null; readonly gender?: string | null; readonly birthday?: string | null;
    readonly livesIn?: string | null; readonly canInbox?: boolean | null; readonly avatarUrl?: string | null;
    readonly orderCount?: number | null; readonly purchasedAmount?: number | null; readonly levelName?: string | null;
    readonly recentOrdersSummary?: readonly Readonly<Record<string, unknown>>[];
    readonly adClicks?: readonly Readonly<Record<string, unknown>>[];
    readonly phoneNumbers: readonly string[]; readonly emails: readonly string[]; readonly tags: readonly string[];
    readonly allowUseDataForTrainingAi: boolean | null;
  }): Promise<{ readonly customerId: string; readonly created: boolean }>;
}
export interface PancakeTokenConnectorSourcePort {
  createConnection(ctx: AuthContext, input: Pick<SourceConnection, 'provider' | 'route' | 'pageId'> & { readonly pageName?: string | null; readonly pagePlatform?: string | null; readonly pageAvatarUrl?: string | null }): Promise<SourceConnection>;
  connection(ctx: AuthContext, id: string): Promise<SourceConnection>;
  revokeConnection(ctx: AuthContext, id: string): Promise<SourceConnection>;
  intake(ctx: AuthContext, connectionId: string, value: unknown, options?: { claimResponsibility: boolean }): Promise<SourceReceipt>;
}

/**
 * P0 Pancake Direct Page-Access-Token Connector Service (UIF-02 / GR02-E-03).
 * Connects Pancake pages via direct page_access_token without forcing OAuth,
 * enforces server-side workspace page/conversation/message allowlist bounds,
 * seals credentials via AES-256-GCM, and acquires conversations with bounded pagination.
 */
export class PancakeTokenConnectorService {
  constructor(
    private readonly source: PancakeTokenConnectorSourcePort | SourceIntegrationService,
    private readonly broker: CredentialBrokerPort = new AesGcmCredentialBroker(
      deriveCustodyKeyFromEnv(process.env, { allowEphemeralTestFallback: true }),
    ),
    private readonly fetcher: PancakeHttpFetcher = defaultPancakeFetcher,
    private readonly resolveRuntime: () => Pick<
      RuntimeClassification,
      'deploymentMode' | 'providerExecutionMode' | 'liveProvidersAuthorized'
    > = () => resolveRuntimeClassification(),
    private readonly now: () => Date = () => new Date(),
    private readonly env: NodeJS.ProcessEnv = process.env,
    private readonly projectCanonicalCustomer?: PancakeCanonicalCustomerProjectorPort | null,
  ) {}

  async discoverPages(ctx: AuthContext | null, input: DiscoverPancakePagesInput): Promise<PancakePageDiscoveryResult> {
    const actor = this.requireAdmin(ctx);
    const executionMode = this.requireExecutionMode(actor, ['discover']);
    const token = this.validateToken(input?.accessToken);
    const baseUrl = resolveAllowedPancakeBaseUrl(executionMode, input?.baseUrl);
    const pages = await discoverPancakePages(this.fetcher, baseUrl, token);
    const bounds = resolveScopedPilotResourceBounds({
      workspaceId: actor.workspaceId, connectorId: CONNECTOR_ID, operation: 'discover', env: this.env, now: this.now(),
    });
    return { pages: bounds?.allowedPageIds ? pages.filter((p) => bounds.allowedPageIds!.includes(p.pageId)) : pages };
  }

  /**
   * §17 Account-First Pancake Multi-Page Activation:
   * Authenticates once with a Pancake User Access Token, verifies selected Pages belong to the
   * discovered account inventory, derives a narrow Page Access Token per Page when supported,
   * and activates each selected Page with partial-success reporting (zero manual Page ID required).
   */
  async connectAccountPages(
    ctx: AuthContext | null,
    input: ConnectPancakeAccountPagesInput,
  ): Promise<ConnectPancakeAccountPagesResult> {
    const actor = this.requireAdmin(ctx);
    const executionMode = this.requireExecutionMode(actor, ['discover', 'validate', 'read']);
    const userToken = this.validateToken(input?.accessToken);
    if (!Array.isArray(input?.pageIds) || input.pageIds.length === 0 || input.pageIds.length > 500) {
      throw new PancakeTokenConnectorError('INPUT_INVALID', 400, 'pageIds must contain between 1 and 500 selected pages');
    }
    const baseUrl = resolveAllowedPancakeBaseUrl(executionMode, input?.baseUrl);
    const discovered = await discoverPancakePages(this.fetcher, baseUrl, userToken);
    const discoveredMap = new Map(discovered.map((p) => [p.pageId, p]));
    const uniqueIds = [...new Set(input.pageIds.map((id) => String(id ?? '').trim()).filter(Boolean))];
    const activated: PancakeTokenConnectionResult[] = [];
    const failed: { readonly pageId: string; readonly code: string; readonly message: string }[] = [];

    for (let idx = 0; idx < uniqueIds.length; idx += 1) {
      const rawPageId = uniqueIds[idx];
      if (idx > 0 && executionMode === 'live') {
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
      try {
        const pageId = this.validatePageId(rawPageId);
        const matchedPage = discoveredMap.get(pageId);
        if (!matchedPage) {
          failed.push({ pageId, code: 'PAGE_NOT_AUTHORIZED', message: 'Selected page is not accessible under this Pancake account token' });
          continue;
        }
        if (matchedPage.isQueryable === false) {
          failed.push({ pageId, code: 'PAGE_NOT_QUERYABLE', message: matchedPage.unavailableReason ?? 'Selected page is inactivated in Pancake' });
          continue;
        }
        this.assertPageAllowed(actor, pageId, ['validate', 'read']);
        const generated = await generatePancakePageAccessTokenDetailed(baseUrl, pageId, userToken, this.fetcher);
        const pageMeta = { pageName: matchedPage.name, pagePlatform: matchedPage.platform, pageAvatarUrl: matchedPage.avatarUrl ?? null };
        let conn: PancakeTokenConnectionResult;
        if (generated.token) {
          try {
            conn = await this.validateAndConnect(actor, { pageId, pageAccessToken: generated.token, baseUrl, tokenHint: 'page-token', ...pageMeta });
          } catch (pageErr) {
            if (pageErr instanceof PancakeTokenConnectorError && pageErr.code === 'TOKEN_VALIDATION_FAILED') {
              conn = await this.validateAndConnect(actor, { pageId, pageAccessToken: userToken, baseUrl, tokenHint: 'account-jwt', ...pageMeta });
            } else { throw pageErr; }
          }
        } else {
          try {
            conn = await this.validateAndConnect(actor, { pageId, pageAccessToken: userToken, baseUrl, tokenHint: 'account-jwt', ...pageMeta });
          } catch (fallbackErr) {
            if (fallbackErr instanceof PancakeTokenConnectorError && fallbackErr.code === 'TOKEN_VALIDATION_FAILED' && generated.reason) {
              throw new PancakeTokenConnectorError(
                'TOKEN_VALIDATION_FAILED', 422,
                `Pancake could not generate page_access_token (${generated.reason}) and rejected direct user-token read. Ensure this Pancake user has Admin permission on the Page or paste the Page Access Token from Settings -> Tools.`,
              );
            }
            throw fallbackErr;
          }
        }
        activated.push(conn);
      } catch (err) {
        const code = err instanceof PancakeTokenConnectorError ? err.code : 'PROVIDER_UNAVAILABLE';
        const message = err instanceof PancakeTokenConnectorError ? err.message : 'Unable to activate Pancake page';
        failed.push({ pageId: rawPageId, code, message });
      }
    }
    return Object.freeze({
      activated: Object.freeze(activated),
      failed: Object.freeze(failed),
      discoveredCount: discovered.length,
    });
  }

  async validateAndConnect(ctx: AuthContext | null, input: ConnectPancakeTokenInput): Promise<PancakeTokenConnectionResult> {
    const actor = this.requireAdmin(ctx);
    const executionMode = this.requireExecutionMode(actor, ['validate', 'read']);
    const pageId = this.validatePageId(input?.pageId);
    this.assertPageAllowed(actor, pageId, ['validate', 'read']);
    const token = this.validateToken(input?.pageAccessToken);
    const baseUrl = resolveAllowedPancakeBaseUrl(executionMode, input?.baseUrl);

    await probePancakeEndpoint(this.fetcher, baseUrl, pageId, token, input?.tokenHint);

    const route: SourceConnection['route'] = executionMode === 'live' ? 'pancake-page-api' : 'pancake-synthetic';
    const connection = await this.callSource(() =>
      this.source.createConnection(actor, {
        provider: 'pancake', route, pageId,
        ...(input?.pageName ? { pageName: input.pageName } : {}),
        ...(input?.pagePlatform ? { pagePlatform: input.pagePlatform } : {}),
        ...(input?.pageAvatarUrl ? { pageAvatarUrl: input.pageAvatarUrl } : {}),
      }),
    );
    const bundle: PageAccessTokenBundle = { strategy: 'page-access-token', pageId, pageAccessToken: token, baseUrl };
    const allowedCapabilities: readonly ConnectorCapability[] = ['read', 'validate', 'sync'];
    const metadata = await this.broker.store(actor, {
      workspaceId: actor.workspaceId, connectionId: connection.id, connectorId: CONNECTOR_ID,
      resourceId: pageId, bundle, allowedCapabilities, allowedExecutionModes: [executionMode],
    });
    return {
      connectionId: connection.id, provider: 'pancake', authStrategy: 'page-access-token',
      pageId, credentialVersion: metadata.credentialVersion, status: 'active', executionMode, validatedAt: metadata.rotatedAt,
    };
  }

  async rotateToken(
    ctx: AuthContext | null,
    connectionId: string,
    input: RotatePancakeTokenInput,
  ): Promise<PancakeTokenConnectionResult> {
    const actor = this.requireAdmin(ctx);
    const executionMode = this.requireExecutionMode(actor, ['validate', 'read']);
    this.validateConnectionId(connectionId);
    const token = this.validateToken(input?.pageAccessToken);
    if (input?.expectedVersion !== undefined && (!Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 1)) {
      throw new PancakeTokenConnectorError('INPUT_INVALID', 400, 'expectedVersion must be a positive integer');
    }

    const connection = await this.loadActivePancakeConnection(actor, connectionId);
    this.assertConnectionExecutionMode(connection, executionMode);
    this.assertPageAllowed(actor, connection.pageId, ['validate', 'read']);
    const existingBaseUrl = await this.resolveExistingBaseUrl(actor, connection, executionMode);
    const baseUrl = resolveAllowedPancakeBaseUrl(executionMode, input?.baseUrl ?? existingBaseUrl);

    await probePancakeEndpoint(this.fetcher, baseUrl, connection.pageId, token);

    const nextBundle: PageAccessTokenBundle = {
      strategy: 'page-access-token', pageId: connection.pageId, pageAccessToken: token, baseUrl,
    };
    try {
      const metadata = await this.broker.rotate(actor, connection.id, nextBundle, input?.expectedVersion);
      return {
        connectionId: connection.id, provider: 'pancake', authStrategy: 'page-access-token',
        pageId: connection.pageId, credentialVersion: metadata.credentialVersion, status: 'active',
        executionMode, validatedAt: metadata.rotatedAt,
      };
    } catch (error) { throw this.mapBrokerError(error); }
  }

  async revoke(ctx: AuthContext | null, connectionId: string): Promise<PancakeTokenConnectionResult> {
    const actor = this.requireAdmin(ctx);
    const executionMode = this.requireExecutionMode(actor, ['validate', 'read']);
    this.validateConnectionId(connectionId);

    const connection = await this.callSource(() => this.source.connection(actor, connectionId));
    if (connection.workspaceId !== actor.workspaceId || connection.provider !== 'pancake') {
      throw new PancakeTokenConnectorError('CONNECTION_NOT_FOUND', 404);
    }

    let credentialVersion = 0;
    try {
      credentialVersion = (await this.broker.revoke(actor, connection.id)).credentialVersion;
    } catch (error) {
      if (!(error instanceof CredentialBrokerError && error.code === 'CREDENTIAL_NOT_FOUND')) {
        throw this.mapBrokerError(error);
      }
    }

    await this.callSource(() => this.source.revokeConnection(actor, connection.id));
    return {
      connectionId: connection.id, provider: 'pancake', authStrategy: 'page-access-token',
      pageId: connection.pageId, credentialVersion, status: 'revoked', executionMode,
      validatedAt: this.now().toISOString(),
    };
  }

  async syncConversations(
    ctx: AuthContext | null,
    connectionId: string,
    input: SyncPancakeConversationsInput = {},
  ): Promise<PancakeConversationSyncResult> {
    const actor = this.requireAdmin(ctx);
    const executionMode = this.requireExecutionMode(actor, ['sync']);
    this.validateConnectionId(connectionId);

    const maxPages = input.maxPages ?? DEFAULT_MAX_PANCAKE_PAGINATION_PAGES;
    if (input.limit !== undefined && (!Number.isSafeInteger(input.limit) || input.limit < 1 || input.limit > MAX_CONVERSATIONS_PER_SYNC)) {
      throw new PancakeTokenConnectorError('INPUT_INVALID', 400, `limit must be between 1 and ${MAX_CONVERSATIONS_PER_SYNC}`);
    }
    if (input.conversationId !== undefined && !PAGE_ID_RE.test(input.conversationId)) {
      throw new PancakeTokenConnectorError('INPUT_INVALID', 400, 'conversationId is invalid');
    }
    if (input.maxMessages !== undefined && (!Number.isSafeInteger(input.maxMessages) || input.maxMessages < 1 || input.maxMessages > 100)) {
      throw new PancakeTokenConnectorError('INPUT_INVALID', 400, 'maxMessages must be between 1 and 100');
    }
    if (!Number.isSafeInteger(maxPages) || maxPages < 1 || maxPages > MAX_PANCAKE_PAGINATION_PAGES) {
      throw new PancakeTokenConnectorError('INPUT_INVALID', 400, `maxPages must be between 1 and ${MAX_PANCAKE_PAGINATION_PAGES}`);
    }

    const connection = await this.loadActivePancakeConnection(actor, connectionId);
    const route = this.assertConnectionExecutionMode(connection, executionMode);
    const bounds = resolveScopedPilotResourceBounds({
      workspaceId: actor.workspaceId, connectorId: CONNECTOR_ID, operation: 'sync', env: this.env, now: this.now(),
    });
    const { limit, conversationId, maxMessages } = resolveEnforcedPancakeSyncBounds(bounds, connection.pageId, input);

    let lease: ResolvedCredentialLease<PageAccessTokenBundle>;
    try {
      lease = await this.broker.resolve<PageAccessTokenBundle>({
        workspaceId: actor.workspaceId, connectionId: connection.id, connectorId: CONNECTOR_ID,
        resourceId: connection.pageId, capability: 'sync', executionMode, connectionStatus: connection.status,
      });
    } catch (error) { throw this.mapBrokerError(error); }

    const baseUrl = resolveAllowedPancakeBaseUrl(executionMode, lease.bundle.baseUrl);
    const todayIso = this.now().toISOString().slice(0, 10);
    const effectiveUntil = input.untilDate ?? todayIso;
    const effectiveSince = input.sinceDate ?? (input.syncWindowDays !== undefined
      ? subtractIsoDays(effectiveUntil, Math.max(1, Math.min(365, Math.trunc(input.syncWindowDays))) - 1)
      : undefined);
    const { conversationCount, pagesProcessed, truncated, hasMore, continuationCursor, messages, conversationContexts } = await fetchPancakeConversations(
      this.fetcher, baseUrl, connection.pageId, lease.bundle.pageAccessToken, limit, conversationId, maxMessages, maxPages,
      { sinceDate: effectiveSince, untilDate: input.untilDate, continuationCursor: input.continuationCursor },
    );

    const observedAt = this.now().toISOString();
    const receipts: SourceReceipt[] = [];
    let duplicateReceipts = 0;

    for (const msg of messages) {
      const observation = buildPancakeSourceObservation({
        connectorId: CONNECTOR_ID, pageId: connection.pageId, route, executionMode, observedAt, msg,
      });
      const receipt = await this.callSource(() =>
        this.source.intake(actor, connection.id, observation, { claimResponsibility: false }),
      );
      receipts.push(receipt);
      if (receipt.disposition === 'receipt_duplicate') duplicateReceipts += 1;
    }

    if (this.projectCanonicalCustomer && input.selectedDatasets?.includes('customers') && conversationContexts?.length) {
      for (const env of conversationContexts) {
        if (!env.rawMessagesResponse) continue;
        const mapped = mapPancakeMessagesResponseContext({
          workspaceId: actor.workspaceId, accountId: connection.pageId, pageId: connection.pageId,
          conversationId: env.conversationId, messagesResponse: env.rawMessagesResponse,
          conversation: env.rawConversation, allowContactPii: false,
        });
        const firstIdentity = mapped.customers[0];
        if (!firstIdentity || (!firstIdentity.pageCustomerId && !firstIdentity.psid && !firstIdentity.globalCustomerId)) continue;
        const pc = mapped.conversationContext.pageCustomer;
        await this.projectCanonicalCustomer(actor, {
          identity: firstIdentity,
          name: (typeof pc?.name === 'string' ? pc.name : typeof mapped.convFrom?.name === 'string' ? mapped.convFrom.name : null),
          gender: mapped.gender ?? null, birthday: mapped.birthday ?? null, livesIn: mapped.livesIn ?? null,
          canInbox: mapped.canInbox, avatarUrl: typeof pc?.avatar === 'string' ? pc.avatar : null,
          orderCount: mapped.recentOrders.length || null, recentOrdersSummary: mapped.recentOrders, adClicks: mapped.adClicks,
          phoneNumbers: mapped.recentPhoneNumbers, emails: mapped.recentEmails, tags: [],
          allowUseDataForTrainingAi: mapped.allowUseDataForTrainingAi,
        }).catch(() => undefined);
      }
    }

    const spanDays = effectiveSince
      ? Math.max(1, Math.floor((Date.parse(`${effectiveUntil}T00:00:00.000Z`) - Date.parse(`${effectiveSince}T00:00:00.000Z`)) / 86_400_000) + 1)
      : (input.syncWindowDays ?? 30);
    const dateCoverage: IntegrationSyncDateCoverage | undefined = effectiveSince
      ? Object.freeze({
          historyMode: input.historyMode ?? (input.sinceDate || input.untilDate ? 'custom_range' : spanDays === 7 ? 'preset_7d' : spanDays === 90 ? 'preset_90d' : spanDays === 365 ? 'preset_365d' : 'preset_30d'),
          requestedSince: input.sinceDate ?? effectiveSince, requestedUntil: input.untilDate ?? effectiveUntil,
          effectiveSince, effectiveUntil, effectiveWindowDays: spanDays, boundedByProviderLimit: truncated,
        })
      : undefined;

    return {
      connectionId: connection.id, provider: 'pancake', pageId: connection.pageId, executionMode,
      fetchedConversations: conversationCount, pagesProcessed, truncated, hasMore, continuationCursor,
      ...(dateCoverage ? { dateCoverage } : {}),
      acquiredReceipts: receipts.length - duplicateReceipts, duplicateReceipts,
      completeness: truncated ? 'PARTIAL' : 'UNKNOWN', syncedAt: observedAt, receipts,
    };
  }

  private assertPageAllowed(actor: AuthContext, pageId: string, operations: readonly ScopedPilotReadOperation[]): void {
    for (const operation of operations) {
      const bounds = resolveScopedPilotResourceBounds({
        workspaceId: actor.workspaceId, connectorId: CONNECTOR_ID, operation, env: this.env, now: this.now(),
      });
      if (bounds?.allowedPageIds && !bounds.allowedPageIds.includes(pageId)) {
        throw new PancakeTokenConnectorError('FORBIDDEN', 403, 'Page is not permitted by the workspace scoped pilot allowlist');
      }
    }
  }

  private requireAdmin(ctx: AuthContext | null): AuthContext {
    if (!ctx || !ctx.workspaceId || !ctx.userId) throw new PancakeTokenConnectorError('UNAUTHORIZED', 401);
    if (ctx.isDemo || ctx.role !== 'admin') throw new PancakeTokenConnectorError('FORBIDDEN', 403);
    return ctx;
  }
  private requireExecutionMode(actor: AuthContext, operations: readonly ScopedPilotReadOperation[]): Exclude<ProviderExecutionMode, 'disabled'> {
    let runtime: Pick<RuntimeClassification, 'deploymentMode' | 'providerExecutionMode' | 'liveProvidersAuthorized'>;
    try { runtime = this.resolveRuntime(); }
    catch { throw new PancakeTokenConnectorError('PROVIDER_EXECUTION_DISABLED', 403, 'Runtime classification failed closed'); }
    const resolved = resolveScopedConnectorExecutionMode(runtime, { workspaceId: actor.workspaceId, connectorId: CONNECTOR_ID, operations, env: this.env, now: this.now() });
    if (!resolved) throw new PancakeTokenConnectorError('PROVIDER_EXECUTION_DISABLED', 403, 'Provider execution is disabled');
    return resolved;
  }
  private validatePageId(pageId: unknown): string {
    if (typeof pageId !== 'string' || !PAGE_ID_RE.test(pageId.trim())) throw new PancakeTokenConnectorError('INPUT_INVALID', 400, 'pageId must be a valid identifier');
    return pageId.trim();
  }
  private validateToken(token: unknown): string {
    if (typeof token !== 'string' || token.trim().length < TOKEN_MIN_LENGTH || token.trim().length > TOKEN_MAX_LENGTH || /[\s\x00-\x1f\x7f]/.test(token.trim())) {
      throw new PancakeTokenConnectorError('INPUT_INVALID', 400, 'pageAccessToken format is invalid');
    }
    return token.trim();
  }
  private validateConnectionId(connectionId: unknown): void {
    if (typeof connectionId !== 'string' || !UUID_RE.test(connectionId)) throw new PancakeTokenConnectorError('INPUT_INVALID', 400, 'connectionId must be a valid UUID');
  }
  private assertConnectionExecutionMode(connection: SourceConnection, executionMode: Exclude<ProviderExecutionMode, 'disabled'>): 'pancake-page-api' | 'pancake-synthetic' {
    const expectedRoute = executionMode === 'live' ? 'pancake-page-api' : 'pancake-synthetic';
    if (connection.route !== expectedRoute) throw new PancakeTokenConnectorError('PROVIDER_EXECUTION_DISABLED', 403, 'Connection route does not match active execution mode');
    return expectedRoute;
  }
  private async loadActivePancakeConnection(actor: AuthContext, connectionId: string): Promise<SourceConnection> {
    const connection = await this.callSource(() => this.source.connection(actor, connectionId));
    if (connection.workspaceId !== actor.workspaceId || connection.provider !== 'pancake') throw new PancakeTokenConnectorError('CONNECTION_NOT_FOUND', 404);
    if (connection.status !== 'active') throw new PancakeTokenConnectorError('CONNECTION_REVOKED', 409, 'Connection has been revoked');
    return connection;
  }
  private async resolveExistingBaseUrl(actor: AuthContext, connection: SourceConnection, executionMode: Exclude<ProviderExecutionMode, 'disabled'>): Promise<string> {
    try {
      const lease = await this.broker.resolve<PageAccessTokenBundle>({
        workspaceId: actor.workspaceId, connectionId: connection.id, connectorId: CONNECTOR_ID,
        resourceId: connection.pageId, capability: 'validate', executionMode, connectionStatus: connection.status,
      });
      return lease.bundle.baseUrl;
    } catch (error) { throw this.mapBrokerError(error); }
  }
  private async callSource<T>(fn: () => Promise<T>): Promise<T> {
    try { return await fn(); } catch (error) {
      const mapped = error instanceof SourceIntegrationError ? PANCAKE_SOURCE_ERROR_MAP[error.code] : undefined;
      if (mapped) throw new PancakeTokenConnectorError(mapped[0], mapped[1]);
      throw new PancakeTokenConnectorError('PROVIDER_UNAVAILABLE', 503);
    }
  }
  private mapBrokerError(error: unknown): PancakeTokenConnectorError {
    const mapped = error instanceof CredentialBrokerError ? PANCAKE_BROKER_ERROR_MAP[error.code] : undefined;
    return mapped ? new PancakeTokenConnectorError(mapped[0], mapped[1]) : new PancakeTokenConnectorError('PROVIDER_UNAVAILABLE', 503);
  }
}
