import type { AuthContext } from '../../ports/auth';
import {
  CredentialBrokerError,
  type ConnectorCapability,
  type CredentialBrokerPort,
  type PageAccessTokenBundle,
  type ResolvedCredentialLease,
} from '../../ports/connector-credential-bundle';
import type { ProviderExecutionMode, RuntimeClassification } from '../../ports/runtime-policy';
import {
  SourceIntegrationError,
  type SourceConnection,
  type SourceObservation,
  type SourceReceipt,
} from '../../ports/source-observation';
import { resolveRuntimeClassification } from '../runtime/runtime-policy';
import type { SourceIntegrationService } from '../source-integration/source-integration.service';
import { AesGcmCredentialBroker, deriveCustodyKeyFromEnv } from './aes-gcm-credential-broker';
import {
  resolveScopedConnectorExecutionMode,
  type ScopedPilotReadOperation,
} from './provider-scoped-activation';
import {
  defaultPancakeFetcher,
  deterministicPancakeReceiptId,
  discoverPancakePages,
  fetchPancakeConversations,
  PancakeTokenConnectorError,
  probePancakeEndpoint,
  redactSensitiveUrlTokens,
  resolveAllowedPancakeBaseUrl,
  type DiscoveredPancakePage,
  type PancakeHttpFetcher,
} from './pancake-token-http';

export { AesGcmCredentialBroker, deriveCustodyKeyFromEnv } from './aes-gcm-credential-broker';
export {
  PancakeTokenConnectorError,
  redactSensitiveUrlTokens,
  resolveAllowedPancakeBaseUrl,
  type DiscoveredPancakePage,
  type PancakeHttpFetcher,
  type PancakeHttpResponse,
  type PancakeTokenConnectorErrorCode,
} from './pancake-token-http';

export const PANCAKE_TOKEN_CONNECTOR_SERVICE = Symbol('PANCAKE_TOKEN_CONNECTOR_SERVICE');
export const PANCAKE_PAGE_TOKEN_CONNECTOR_ID = 'pancake-page-token-api';

const CONNECTOR_ID = PANCAKE_PAGE_TOKEN_CONNECTOR_ID;
const UUID_RE = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const PAGE_ID_RE = /^[A-Za-z0-9._:-]{1,128}$/;
const TOKEN_MIN_LENGTH = 8;
const TOKEN_MAX_LENGTH = 4096;
const MAX_CONVERSATIONS_PER_SYNC = 100;

export interface DiscoverPancakePagesInput {
  readonly accessToken: string;
  readonly baseUrl?: string;
}

export interface PancakePageDiscoveryResult {
  readonly pages: readonly DiscoveredPancakePage[];
}

export interface ConnectPancakeTokenInput {
  readonly pageId: string;
  readonly pageAccessToken: string;
  readonly baseUrl?: string;
}

export interface RotatePancakeTokenInput {
  readonly pageAccessToken: string;
  readonly baseUrl?: string;
  readonly expectedVersion?: number;
}

export interface SyncPancakeConversationsInput {
  readonly limit?: number;
  /** Exact conversation approved by a bounded pilot. */
  readonly conversationId?: string;
  /** Per-run admitted message budget for a bounded pilot. */
  readonly maxMessages?: number;
}

export interface PancakeTokenConnectionResult {
  readonly connectionId: string;
  readonly provider: 'pancake';
  readonly authStrategy: 'page-access-token';
  readonly pageId: string;
  readonly credentialVersion: number;
  readonly status: 'active' | 'revoked';
  readonly executionMode: Exclude<ProviderExecutionMode, 'disabled'>;
  readonly validatedAt: string;
}

export interface PancakeConversationSyncResult {
  readonly connectionId: string;
  readonly provider: 'pancake';
  readonly pageId: string;
  readonly executionMode: Exclude<ProviderExecutionMode, 'disabled'>;
  readonly fetchedConversations: number;
  readonly acquiredReceipts: number;
  readonly duplicateReceipts: number;
  readonly completeness: 'UNKNOWN';
  readonly syncedAt: string;
  readonly receipts: readonly SourceReceipt[];
}

export interface PancakeTokenConnectorSourcePort {
  createConnection(ctx: AuthContext, input: Pick<SourceConnection, 'provider' | 'route' | 'pageId'>): Promise<SourceConnection>;
  connection(ctx: AuthContext, id: string): Promise<SourceConnection>;
  revokeConnection(ctx: AuthContext, id: string): Promise<SourceConnection>;
  intake(ctx: AuthContext, connectionId: string, value: unknown, options?: { claimResponsibility: boolean }): Promise<SourceReceipt>;
}

/**
 * P0 Pancake Direct Page-Access-Token Connector Service (UIF-02).
 * Connects Pancake pages via direct page_access_token without forcing OAuth,
 * validates against a bounded read-only endpoint, seals credentials via AES-256-GCM,
 * binds via SourceIntegrationService, and acquires conversations into Inbox.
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
  ) {}

  async discoverPages(ctx: AuthContext | null, input: DiscoverPancakePagesInput): Promise<PancakePageDiscoveryResult> {
    const actor = this.requireAdmin(ctx);
    const executionMode = this.requireExecutionMode(actor, ['discover']);
    const token = this.validateToken(input?.accessToken);
    const baseUrl = resolveAllowedPancakeBaseUrl(executionMode, input?.baseUrl);
    const pages = await discoverPancakePages(this.fetcher, baseUrl, token);
    return { pages };
  }

  async validateAndConnect(ctx: AuthContext | null, input: ConnectPancakeTokenInput): Promise<PancakeTokenConnectionResult> {
    const actor = this.requireAdmin(ctx);
    const executionMode = this.requireExecutionMode(actor, ['validate', 'read']);
    const pageId = this.validatePageId(input?.pageId);
    const token = this.validateToken(input?.pageAccessToken);
    const baseUrl = resolveAllowedPancakeBaseUrl(executionMode, input?.baseUrl);

    await probePancakeEndpoint(this.fetcher, baseUrl, pageId, token);

    const route: SourceConnection['route'] = executionMode === 'live' ? 'pancake-page-api' : 'pancake-synthetic';
    const connection = await this.callSource(() =>
      this.source.createConnection(actor, { provider: 'pancake', route, pageId }),
    );
    const bundle: PageAccessTokenBundle = { strategy: 'page-access-token', pageId, pageAccessToken: token, baseUrl };
    const allowedCapabilities: readonly ConnectorCapability[] = ['read', 'validate', 'sync'];
    const metadata = await this.broker.store(actor, {
      workspaceId: actor.workspaceId,
      connectionId: connection.id,
      connectorId: CONNECTOR_ID,
      resourceId: pageId,
      bundle,
      allowedCapabilities,
      allowedExecutionModes: [executionMode],
    });

    return {
      connectionId: connection.id,
      provider: 'pancake',
      authStrategy: 'page-access-token',
      pageId,
      credentialVersion: metadata.credentialVersion,
      status: 'active',
      executionMode,
      validatedAt: metadata.rotatedAt,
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
    const existingBaseUrl = await this.resolveExistingBaseUrl(actor, connection, executionMode);
    const baseUrl = resolveAllowedPancakeBaseUrl(executionMode, input?.baseUrl ?? existingBaseUrl);

    await probePancakeEndpoint(this.fetcher, baseUrl, connection.pageId, token);

    const nextBundle: PageAccessTokenBundle = {
      strategy: 'page-access-token',
      pageId: connection.pageId,
      pageAccessToken: token,
      baseUrl,
    };
    try {
      const metadata = await this.broker.rotate(actor, connection.id, nextBundle, input?.expectedVersion);
      return {
        connectionId: connection.id,
        provider: 'pancake',
        authStrategy: 'page-access-token',
        pageId: connection.pageId,
        credentialVersion: metadata.credentialVersion,
        status: 'active',
        executionMode,
        validatedAt: metadata.rotatedAt,
      };
    } catch (error) {
      throw this.mapBrokerError(error);
    }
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
      connectionId: connection.id,
      provider: 'pancake',
      authStrategy: 'page-access-token',
      pageId: connection.pageId,
      credentialVersion,
      status: 'revoked',
      executionMode,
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
    const limit = input.limit ?? 20;
    const conversationId = input.conversationId;
    const maxMessages = input.maxMessages ?? 20;
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_CONVERSATIONS_PER_SYNC) {
      throw new PancakeTokenConnectorError('INPUT_INVALID', 400, `limit must be between 1 and ${MAX_CONVERSATIONS_PER_SYNC}`);
    }
    if (conversationId !== undefined && !PAGE_ID_RE.test(conversationId)) {
      throw new PancakeTokenConnectorError('INPUT_INVALID', 400, 'conversationId is invalid');
    }
    if (!Number.isSafeInteger(maxMessages) || maxMessages < 1 || maxMessages > 20) {
      throw new PancakeTokenConnectorError('INPUT_INVALID', 400, 'maxMessages must be between 1 and 20');
    }
    if (conversationId !== undefined && limit !== 1) {
      throw new PancakeTokenConnectorError('INPUT_INVALID', 400, 'conversation-targeted sync requires limit=1');
    }

    const connection = await this.loadActivePancakeConnection(actor, connectionId);
    const route = this.assertConnectionExecutionMode(connection, executionMode);
    let lease: ResolvedCredentialLease<PageAccessTokenBundle>;
    try {
      lease = await this.broker.resolve<PageAccessTokenBundle>({
        workspaceId: actor.workspaceId,
        connectionId: connection.id,
        connectorId: CONNECTOR_ID,
        resourceId: connection.pageId,
        capability: 'sync',
        executionMode,
        connectionStatus: connection.status,
      });
    } catch (error) {
      throw this.mapBrokerError(error);
    }

    const baseUrl = resolveAllowedPancakeBaseUrl(executionMode, lease.bundle.baseUrl);
    const { conversationCount, messages } = await fetchPancakeConversations(
      this.fetcher,
      baseUrl,
      connection.pageId,
      lease.bundle.pageAccessToken,
      limit,
      conversationId,
      maxMessages,
    );

    const observedAt = this.now().toISOString();
    const receipts: SourceReceipt[] = [];
    let duplicateReceipts = 0;

    for (const msg of messages) {
      const observation: SourceObservation = {
        schemaVersion: 1,
        provider: 'pancake',
        route,
        accountId: connection.pageId,
        synthetic: executionMode !== 'live',
        sourceAuthority: executionMode === 'live' ? 'authorized_live_api' : 'synthetic_fixture',
        completeness: 'UNKNOWN',
        verification: 'UNVERIFIED',
        receiptId: deterministicPancakeReceiptId(connection.pageId, msg.conversationId, msg.messageId),
        native: {
          system: 'pancake',
          pageId: connection.pageId,
          conversationId: msg.conversationId,
          messageId: msg.messageId,
          eventId: null,
          revision: null,
        },
        observedAt,
        occurredAt: msg.occurredAt,
        lifecycle: 'upsert-observed',
        displayName: msg.displayName,
        rawPayload: {
          utterance: msg.utterance,
          speaker: msg.speaker,
          original: {
            connector: CONNECTOR_ID,
            authStrategy: 'page-access-token',
            executionMode,
            conversationId: msg.conversationId,
            messageId: msg.messageId,
          },
        },
      };
      const receipt = await this.callSource(() =>
        this.source.intake(actor, connection.id, observation, { claimResponsibility: false }),
      );
      receipts.push(receipt);
      if (receipt.disposition === 'receipt_duplicate') duplicateReceipts += 1;
    }

    return {
      connectionId: connection.id,
      provider: 'pancake',
      pageId: connection.pageId,
      executionMode,
      fetchedConversations: conversationCount,
      acquiredReceipts: receipts.length - duplicateReceipts,
      duplicateReceipts,
      completeness: 'UNKNOWN',
      syncedAt: observedAt,
      receipts,
    };
  }

  private requireAdmin(ctx: AuthContext | null): AuthContext {
    if (!ctx || !ctx.workspaceId || !ctx.userId) throw new PancakeTokenConnectorError('UNAUTHORIZED', 401);
    if (ctx.isDemo || ctx.role !== 'admin') throw new PancakeTokenConnectorError('FORBIDDEN', 403);
    return ctx;
  }

  private requireExecutionMode(
    actor: AuthContext,
    operations: readonly ScopedPilotReadOperation[],
  ): Exclude<ProviderExecutionMode, 'disabled'> {
    let runtime: Pick<RuntimeClassification, 'deploymentMode' | 'providerExecutionMode' | 'liveProvidersAuthorized'>;
    try {
      runtime = this.resolveRuntime();
    } catch {
      throw new PancakeTokenConnectorError('PROVIDER_EXECUTION_DISABLED', 403, 'Runtime classification failed closed');
    }
    const resolved = resolveScopedConnectorExecutionMode(runtime, {
      workspaceId: actor.workspaceId,
      connectorId: CONNECTOR_ID,
      operations,
      now: this.now(),
    });
    if (!resolved) {
      throw new PancakeTokenConnectorError('PROVIDER_EXECUTION_DISABLED', 403, 'Provider execution is disabled');
    }
    return resolved;
  }

  private validatePageId(pageId: unknown): string {
    if (typeof pageId !== 'string' || !PAGE_ID_RE.test(pageId.trim())) {
      throw new PancakeTokenConnectorError('INPUT_INVALID', 400, 'pageId must be a valid identifier');
    }
    return pageId.trim();
  }

  private validateToken(token: unknown): string {
    if (
      typeof token !== 'string' || token.trim().length < TOKEN_MIN_LENGTH ||
      token.trim().length > TOKEN_MAX_LENGTH || /[\s\x00-\x1f\x7f]/.test(token.trim())
    ) {
      throw new PancakeTokenConnectorError('INPUT_INVALID', 400, 'pageAccessToken format is invalid');
    }
    return token.trim();
  }

  private validateConnectionId(connectionId: unknown): void {
    if (typeof connectionId !== 'string' || !UUID_RE.test(connectionId)) {
      throw new PancakeTokenConnectorError('INPUT_INVALID', 400, 'connectionId must be a valid UUID');
    }
  }

  private assertConnectionExecutionMode(
    connection: SourceConnection,
    executionMode: Exclude<ProviderExecutionMode, 'disabled'>,
  ): 'pancake-page-api' | 'pancake-synthetic' {
    const expectedRoute = executionMode === 'live' ? 'pancake-page-api' : 'pancake-synthetic';
    if (connection.route !== expectedRoute) {
      throw new PancakeTokenConnectorError(
        'PROVIDER_EXECUTION_DISABLED',
        403,
        'Connection route does not match active execution mode',
      );
    }
    return expectedRoute;
  }

  private async loadActivePancakeConnection(actor: AuthContext, connectionId: string): Promise<SourceConnection> {
    const connection = await this.callSource(() => this.source.connection(actor, connectionId));
    if (connection.workspaceId !== actor.workspaceId || connection.provider !== 'pancake') {
      throw new PancakeTokenConnectorError('CONNECTION_NOT_FOUND', 404);
    }
    if (connection.status !== 'active') {
      throw new PancakeTokenConnectorError('CONNECTION_REVOKED', 409, 'Connection has been revoked');
    }
    return connection;
  }

  private async resolveExistingBaseUrl(
    actor: AuthContext,
    connection: SourceConnection,
    executionMode: Exclude<ProviderExecutionMode, 'disabled'>,
  ): Promise<string> {
    try {
      const lease = await this.broker.resolve<PageAccessTokenBundle>({
        workspaceId: actor.workspaceId,
        connectionId: connection.id,
        connectorId: CONNECTOR_ID,
        resourceId: connection.pageId,
        capability: 'validate',
        executionMode,
        connectionStatus: connection.status,
      });
      return lease.bundle.baseUrl;
    } catch (error) {
      throw this.mapBrokerError(error);
    }
  }

  private async callSource<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (error) {
      if (error instanceof SourceIntegrationError) {
        if (error.code === 'CONNECTION_NOT_FOUND') throw new PancakeTokenConnectorError('CONNECTION_NOT_FOUND', 404);
        if (error.code === 'CONNECTION_REVOKED') throw new PancakeTokenConnectorError('CONNECTION_REVOKED', 409);
        if (error.code === 'SOURCE_INTEGRATION_DISABLED') throw new PancakeTokenConnectorError('SOURCE_INTEGRATION_DISABLED', 404);
        if (error.code === 'UNAUTHORIZED') throw new PancakeTokenConnectorError('UNAUTHORIZED', 401);
        if (error.code === 'FORBIDDEN') throw new PancakeTokenConnectorError('FORBIDDEN', 403);
        if (error.code === 'INPUT_INVALID' || error.code === 'SOURCE_TRUST_INVALID' || error.code === 'SOURCE_NATIVE_INVALID') {
          throw new PancakeTokenConnectorError('INPUT_INVALID', 400);
        }
        if (error.code === 'SOURCE_SCOPE_MISMATCH') {
          throw new PancakeTokenConnectorError('PROVIDER_EXECUTION_DISABLED', 403);
        }
      }
      throw new PancakeTokenConnectorError('PROVIDER_UNAVAILABLE', 503);
    }
  }

  private mapBrokerError(error: unknown): PancakeTokenConnectorError {
    if (error instanceof CredentialBrokerError) {
      if (error.code === 'CREDENTIAL_REVOKED' || error.code === 'CREDENTIAL_CONNECTION_INACTIVE') {
        return new PancakeTokenConnectorError('CREDENTIAL_REVOKED', 403);
      }
      if (error.code === 'CREDENTIAL_VERSION_CONFLICT') return new PancakeTokenConnectorError('CREDENTIAL_VERSION_CONFLICT', 409);
      if (error.code === 'CREDENTIAL_NOT_FOUND') return new PancakeTokenConnectorError('CONNECTION_NOT_FOUND', 404);
      if (error.code === 'FORBIDDEN' || error.code === 'CREDENTIAL_SCOPE_MISMATCH' || error.code === 'CREDENTIAL_CAPABILITY_DENIED') {
        return new PancakeTokenConnectorError('FORBIDDEN', 403);
      }
      if (error.code === 'CREDENTIAL_EXECUTION_MODE_DENIED') return new PancakeTokenConnectorError('PROVIDER_EXECUTION_DISABLED', 403);
    }
    return new PancakeTokenConnectorError('PROVIDER_UNAVAILABLE', 503);
  }
}
