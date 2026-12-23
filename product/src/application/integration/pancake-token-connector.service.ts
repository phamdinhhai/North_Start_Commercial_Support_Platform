import type { AuthContext } from '../../ports/auth';
import {
  CredentialBrokerError, type ConnectorCapability, type CredentialBrokerPort,
  type PageAccessTokenBundle, type ResolvedCredentialLease,
} from '../../ports/connector-credential-bundle';
import type { ConnectorCheckpointStorePort } from '../../ports/connector-destination';
import type { IntegrationHistoryMode, IntegrationSyncDateCoverage } from '../../ports/integration-sync';
import type { ProviderExecutionMode, RuntimeClassification } from '../../ports/runtime-policy';
import { SourceIntegrationError, type SourceConnection, type SourceReceipt } from '../../ports/source-observation';
import { resolveRuntimeClassification } from '../runtime/runtime-policy';
import type { SourceIntegrationService } from '../source-integration/source-integration.service';
import { AesGcmCredentialBroker, deriveCustodyKeyFromEnv } from './aes-gcm-credential-broker';
import { subtractIsoDays } from './connector-checkpoint-window';
import {
  projectPancakeSyncArtifacts,
  type PancakeCanonicalCustomerProjectorPort,
  type PancakeMediaReferenceRegistrarPort,
} from './pancake-sync-projection.helper';
import { resolveScopedConnectorExecutionMode, resolveScopedPilotResourceBounds, type ScopedPilotReadOperation } from './provider-scoped-activation';
import {
  DEFAULT_MAX_PANCAKE_PAGINATION_PAGES, defaultPancakeFetcher, discoverPancakePages, fetchPancakeConversations,
  fetchPancakePageCustomersDetailed, generatePancakePageAccessTokenDetailed, MAX_PANCAKE_PAGINATION_PAGES,
  PancakeTokenConnectorError, probePancakeEndpoint, resolveAllowedPancakeBaseUrl,
  type DiscoveredPancakePage, type FailedConversationRecord, type PancakeHttpFetcher, type PancakeTokenHint,
  type TruncatedConversationCursor,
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
const MAX_CONVERSATIONS_PER_SYNC = 1000;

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
  readonly resumeFromCheckpoint?: boolean;
}
import {
  buildPancakeDateCoverage, persistPancakeSyncCheckpoint, recordPancakeQuarantine,
  type QuarantinedPancakeRecord,
} from './pancake-token-sync.helpers';
export type { QuarantinedPancakeRecord };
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
  readonly truncatedConversationCursors?: readonly TruncatedConversationCursor[];
  readonly failedConversations?: readonly FailedConversationRecord[];
  readonly failedRecords?: number;
  readonly quarantinedRecords?: readonly QuarantinedPancakeRecord[];
  readonly customersProjected?: number;
  readonly mediaRegistered?: number;
  readonly dateCoverage?: IntegrationSyncDateCoverage;
  readonly acquiredReceipts: number; readonly duplicateReceipts: number;
  readonly completeness: 'UNKNOWN' | 'PARTIAL'; readonly syncedAt: string; readonly receipts: readonly SourceReceipt[];
}
export {
  type PancakeCanonicalCustomerProjectorPort,
  type PancakeMediaReferenceRegistrarPort,
} from './pancake-sync-projection.helper';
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
    private readonly registerMediaReference?: PancakeMediaReferenceRegistrarPort | null,
    private readonly checkpointStore?: ConnectorCheckpointStorePort | null,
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
    const bundle: PageAccessTokenBundle = { strategy: 'page-access-token', pageId, pageAccessToken: token, baseUrl };
    const allowedCapabilities: readonly ConnectorCapability[] = ['read', 'validate', 'sync', 'write'];

    if (executionMode === 'live' && 'listConnections' in this.source && typeof this.source.listConnections === 'function') {
      const existingConns = await this.source.listConnections(actor).catch(() => [] as readonly SourceConnection[]);
      for (const candidate of existingConns) {
        if (candidate.provider !== 'pancake' || candidate.route !== route || candidate.pageId !== pageId || candidate.status !== 'active') continue;
        const meta = await this.broker.inspect(actor, candidate.id).catch(() => null);
        if (meta && meta.connectorId === CONNECTOR_ID && meta.state === 'active') {
          const rotated = await this.broker.rotate(actor, candidate.id, bundle);
          return {
            connectionId: candidate.id, provider: 'pancake', authStrategy: 'page-access-token',
            pageId, credentialVersion: rotated.credentialVersion, status: 'active', executionMode, validatedAt: rotated.rotatedAt,
          };
        }
      }
    }

    const connection = await this.callSource(() =>
      this.source.createConnection(actor, {
        provider: 'pancake', route, pageId,
        ...(input?.pageName ? { pageName: input.pageName } : {}),
        ...(input?.pagePlatform ? { pagePlatform: input.pagePlatform } : {}),
        ...(input?.pageAvatarUrl ? { pageAvatarUrl: input.pageAvatarUrl } : {}),
      }),
    );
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

    const hasExplicitWindow = input.syncWindowDays !== undefined || input.sinceDate !== undefined;
    const defaultMaxPagesForConversation = input.conversationId && input.maxMessages && input.maxMessages > 100
      ? Math.min(MAX_PANCAKE_PAGINATION_PAGES, Math.ceil(input.maxMessages / 30) + 2)
      : DEFAULT_MAX_PANCAKE_PAGINATION_PAGES;
    const maxPages = input.maxPages ?? (hasExplicitWindow ? 25 : defaultMaxPagesForConversation);
    if (input.limit !== undefined && (!Number.isSafeInteger(input.limit) || input.limit < 1 || input.limit > MAX_CONVERSATIONS_PER_SYNC)) {
      throw new PancakeTokenConnectorError('INPUT_INVALID', 400, `limit must be between 1 and ${MAX_CONVERSATIONS_PER_SYNC}`);
    }
    if (input.conversationId !== undefined && !PAGE_ID_RE.test(input.conversationId)) {
      throw new PancakeTokenConnectorError('INPUT_INVALID', 400, 'conversationId is invalid');
    }
    if (input.maxMessages !== undefined && (!Number.isSafeInteger(input.maxMessages) || input.maxMessages < 1 || input.maxMessages > 1000)) {
      throw new PancakeTokenConnectorError('INPUT_INVALID', 400, 'maxMessages must be between 1 and 1000');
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

    const checkpointKey = {
      workspaceId: actor.workspaceId,
      connectionId: connection.id,
      connectorId: CONNECTOR_ID,
      resourceScope: conversationId ? `${connection.pageId}:${conversationId}` : connection.pageId,
    };
    let effectiveCursor = input.continuationCursor ?? null;
    if (effectiveCursor && /^(?:completed|partial):/i.test(effectiveCursor)) {
      effectiveCursor = null;
    }
    if (!effectiveCursor && input.resumeFromCheckpoint === true && this.checkpointStore) {
      const priorCp = await this.checkpointStore.getCheckpoint(checkpointKey).catch(() => null);
      if (priorCp && !/^(?:completed|partial):/i.test(priorCp.cursorWatermark)) {
        effectiveCursor = priorCp.cursorWatermark;
      }
    }

    const includeConversations = !input.selectedDatasets || input.selectedDatasets.length === 0
      || input.selectedDatasets.includes('conversations') || input.selectedDatasets.includes('messages')
      || conversationId !== undefined;
    const includeCustomers = !input.selectedDatasets || input.selectedDatasets.length === 0
      || input.selectedDatasets.includes('customers');

    const fetched = includeConversations
      ? await fetchPancakeConversations(
          this.fetcher, baseUrl, connection.pageId, lease.bundle.pageAccessToken, limit, conversationId, maxMessages, maxPages,
          { sinceDate: effectiveSince, untilDate: input.untilDate, continuationCursor: effectiveCursor },
        )
      : {
          conversationCount: 0, pagesProcessed: 0, truncated: false, hasMore: false, continuationCursor: null,
          messages: [], conversationContexts: [], truncatedConversationCursors: [], failedConversations: [],
        };

    const observedAt = this.now().toISOString();
    const receipts: SourceReceipt[] = [];
    const quarantinedRecords: QuarantinedPancakeRecord[] = [];
    let duplicateReceipts = 0;

    for (const msg of fetched.messages) {
      const observation = buildPancakeSourceObservation({
        connectorId: CONNECTOR_ID, pageId: connection.pageId, route, executionMode, observedAt, msg,
      });
      try {
        const receipt = await this.callSource(() =>
          this.source.intake(actor, connection.id, observation, { claimResponsibility: false }),
        );
        receipts.push(receipt);
        if (receipt.disposition === 'receipt_duplicate') duplicateReceipts += 1;
      } catch (err) {
        if (err instanceof PancakeTokenConnectorError && err.code === 'INPUT_INVALID' && fetched.messages.length > 1) {
          quarantinedRecords.push(await recordPancakeQuarantine({
            actor, connectionId: connection.id, connectorId: CONNECTOR_ID, pageId: connection.pageId,
            route, executionMode, observedAt, msg, reason: err.message || err.code,
            intake: (a, cid, obs, opts) => this.source.intake(a, cid, obs, opts),
          }));
          continue;
        }
        throw err;
      }
    }

    const pageCustomersResult = includeCustomers && !conversationId && this.projectCanonicalCustomer
      && (executionMode === 'live' || !includeConversations)
      ? await fetchPancakePageCustomersDetailed(this.fetcher, baseUrl, connection.pageId, lease.bundle.pageAccessToken, {
          sinceDate: effectiveSince, untilDate: effectiveUntil, maxPages: 10, pageSize: 100,
        })
      : { customers: [], pagesProcessed: 0, truncated: false, errorCode: null };

    const projectionOutcome = await projectPancakeSyncArtifacts({
      actor, pageId: connection.pageId, messages: fetched.messages, conversationContexts: fetched.conversationContexts,
      pageCustomers: pageCustomersResult.customers, includeCustomers,
      projectCanonicalCustomer: this.projectCanonicalCustomer, registerMediaReference: this.registerMediaReference,
    });

    const failedConversations = fetched.failedConversations ?? [];
    const truncatedConversationCursors = fetched.truncatedConversationCursors ?? [];
    const failedRecords = quarantinedRecords.length + failedConversations.length;
    const effectiveTruncated = fetched.truncated || pageCustomersResult.truncated || failedRecords > 0;
    const effectiveHasMore = fetched.hasMore || pageCustomersResult.truncated;
    const newlyAdmitted = receipts.length - duplicateReceipts;

    if (this.checkpointStore) {
      await persistPancakeSyncCheckpoint({
        checkpointStore: this.checkpointStore, workspaceId: actor.workspaceId, connectionId: connection.id,
        connectorId: CONNECTOR_ID, resourceScope: checkpointKey.resourceScope, actorUserId: actor.userId,
        continuationCursor: fetched.continuationCursor, truncated: effectiveTruncated,
        newlyAdmitted, duplicateReceipts, observedAt, now: this.now(),
      });
    }

    const dateCoverage = buildPancakeDateCoverage({
      historyMode: input.historyMode, requestedSince: input.sinceDate, requestedUntil: input.untilDate,
      effectiveSince, effectiveUntil, syncWindowDays: input.syncWindowDays, truncated: effectiveTruncated,
    });

    return {
      connectionId: connection.id, provider: 'pancake', pageId: connection.pageId, executionMode,
      fetchedConversations: fetched.conversationCount,
      pagesProcessed: fetched.pagesProcessed + pageCustomersResult.pagesProcessed,
      truncated: effectiveTruncated, hasMore: effectiveHasMore, continuationCursor: fetched.continuationCursor,
      ...(truncatedConversationCursors.length > 0 ? { truncatedConversationCursors } : {}),
      ...(failedConversations.length > 0 ? { failedConversations } : {}),
      failedRecords,
      ...(quarantinedRecords.length > 0 ? { quarantinedRecords } : {}),
      customersProjected: projectionOutcome.customersProjected,
      mediaRegistered: projectionOutcome.mediaRegistered,
      ...(dateCoverage ? { dateCoverage } : {}),
      acquiredReceipts: newlyAdmitted, duplicateReceipts,
      completeness: effectiveTruncated ? 'PARTIAL' : 'UNKNOWN', syncedAt: observedAt, receipts,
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
