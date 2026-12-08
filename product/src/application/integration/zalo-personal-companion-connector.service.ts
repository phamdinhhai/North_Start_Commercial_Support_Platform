import { createHash, timingSafeEqual } from 'node:crypto';
import type { AuthContext } from '../../ports/auth';
import {
  CredentialBrokerError, type ApiKeyBundle, type ConnectorCapability,
  type CredentialBrokerPort, type ResolvedCredentialLease,
} from '../../ports/connector-credential-bundle';
import { IntegrationSyncError, type ConnectorSyncDispatchOutcome, type ConnectorSyncHandler } from '../../ports/integration-sync';
import type { ProviderExecutionMode, RuntimeClassification } from '../../ports/runtime-policy';
import {
  SourceIntegrationError, type SourceConnection, type SourceObservation, type SourceReceipt,
} from '../../ports/source-observation';
import { resolveRuntimeClassification } from '../runtime/runtime-policy';
import type { SourceIntegrationService } from '../source-integration/source-integration.service';
import { AesGcmCredentialBroker, deriveCustodyKeyFromEnv } from './aes-gcm-credential-broker';

export const ZALO_PERSONAL_COMPANION_CONNECTOR_SERVICE = Symbol('ZALO_PERSONAL_COMPANION_CONNECTOR_SERVICE');
export const ZALO_PERSONAL_COMPANION_CONNECTOR_ID = 'zalo-personal-companion';

export type ZaloCompanionMode = 'browser-companion' | 'local-mcp';

const ALLOWED_COMPANION_MODES: ReadonlySet<string> = new Set<ZaloCompanionMode>(['browser-companion', 'local-mcp']);
const UUID_RE = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const ACCOUNT_ALIAS_RE = /^[A-Za-z0-9._:-]{1,128}$/;
const SECRET_MIN_LENGTH = 16;
const SECRET_MAX_LENGTH = 256;
const MAX_MESSAGES_PER_INTAKE = 50;
const MAX_UTTERANCE_LENGTH = 4096;

export type ZaloPersonalCompanionConnectorErrorCode =
  | 'UNAUTHORIZED' | 'FORBIDDEN' | 'INPUT_INVALID' | 'PROVIDER_EXECUTION_DISABLED'
  | 'TOKEN_VALIDATION_FAILED' | 'CONNECTION_NOT_FOUND' | 'CONNECTION_REVOKED'
  | 'CREDENTIAL_REVOKED' | 'CREDENTIAL_VERSION_CONFLICT'
  | 'PROVIDER_UNAVAILABLE' | 'SOURCE_INTEGRATION_DISABLED';

export class ZaloPersonalCompanionConnectorError extends Error {
  constructor(readonly code: ZaloPersonalCompanionConnectorErrorCode, readonly status: number, message?: string) {
    super(message ?? code);
    this.name = 'ZaloPersonalCompanionConnectorError';
  }
}

export interface ConnectZaloPersonalCompanionInput {
  readonly accountAlias: string;
  readonly companionMode: ZaloCompanionMode;
  readonly pairingSecret: string;
  readonly ownerApprovalRef: string;
}
export interface RotateZaloPersonalCompanionInput {
  readonly pairingSecret: string;
  readonly companionMode?: ZaloCompanionMode;
  readonly ownerApprovalRef?: string;
  readonly expectedVersion?: number;
}
export interface ZaloCompanionIntakeMessageInput {
  readonly conversationId: string;
  readonly messageId: string;
  readonly utterance: string;
  readonly speaker?: 'customer' | 'staff' | 'unknown';
  readonly displayName?: string;
  readonly occurredAt?: string | null;
  readonly receiptId?: string;
}
export interface ZaloCompanionIntakeInput {
  readonly messages: readonly ZaloCompanionIntakeMessageInput[];
}
export interface ZaloPersonalCompanionConnectionResult {
  readonly connectionId: string;
  readonly provider: 'zalo-personal';
  readonly connectorId: typeof ZALO_PERSONAL_COMPANION_CONNECTOR_ID;
  readonly authStrategy: 'api-key';
  readonly accountAlias: string;
  readonly companionMode: ZaloCompanionMode;
  readonly ownerApprovalRef: string;
  readonly credentialVersion: number;
  readonly status: 'active' | 'revoked';
  readonly executionMode: Exclude<ProviderExecutionMode, 'disabled'>;
  readonly validatedAt: string;
}
export interface ZaloCompanionIntakeResult {
  readonly connectionId: string;
  readonly provider: 'zalo-personal';
  readonly connectorId: typeof ZALO_PERSONAL_COMPANION_CONNECTOR_ID;
  readonly accountAlias: string;
  readonly executionMode: Exclude<ProviderExecutionMode, 'disabled'>;
  readonly receivedMessages: number;
  readonly acquiredReceipts: number;
  readonly duplicateReceipts: number;
  readonly outboundMutationsAttempted: 0;
  readonly completeness: 'UNKNOWN';
  readonly ingestedAt: string;
  readonly receipts: readonly SourceReceipt[];
}
export interface ZaloCompanionCustodyStatus {
  readonly connectionId: string;
  readonly provider: 'zalo-personal';
  readonly connectorId: typeof ZALO_PERSONAL_COMPANION_CONNECTOR_ID;
  readonly accountAlias: string;
  readonly companionMode: ZaloCompanionMode;
  readonly executionMode: Exclude<ProviderExecutionMode, 'disabled'>;
  readonly credentialVersion: number;
  readonly deliveryMode: 'push-only';
  readonly serverPullAttempted: false;
  readonly completeness: 'UNKNOWN';
  readonly checkedAt: string;
}
export interface ZaloPersonalCompanionSourcePort {
  createConnection(ctx: AuthContext, input: Pick<SourceConnection, 'provider' | 'route' | 'pageId'>): Promise<SourceConnection>;
  connection(ctx: AuthContext, id: string): Promise<SourceConnection>;
  revokeConnection(ctx: AuthContext, id: string): Promise<SourceConnection>;
  intake(ctx: AuthContext, connectionId: string, value: unknown, options?: { claimResponsibility: boolean }): Promise<SourceReceipt>;
}
interface ZaloCompanionStoredBundle extends ApiKeyBundle {
  readonly companionMode: ZaloCompanionMode;
  readonly ownerApprovalRef: string;
}

const BROKER_ERROR_MAP: Readonly<Record<string, [ZaloPersonalCompanionConnectorErrorCode, number]>> = {
  CREDENTIAL_REVOKED: ['CREDENTIAL_REVOKED', 403], CREDENTIAL_CONNECTION_INACTIVE: ['CREDENTIAL_REVOKED', 403],
  CREDENTIAL_VERSION_CONFLICT: ['CREDENTIAL_VERSION_CONFLICT', 409], CREDENTIAL_NOT_FOUND: ['CONNECTION_NOT_FOUND', 404],
  FORBIDDEN: ['FORBIDDEN', 403], CREDENTIAL_SCOPE_MISMATCH: ['FORBIDDEN', 403],
  CREDENTIAL_CAPABILITY_DENIED: ['FORBIDDEN', 403], CREDENTIAL_EXECUTION_MODE_DENIED: ['PROVIDER_EXECUTION_DISABLED', 403],
};
const SOURCE_ERROR_MAP: Readonly<Record<string, [ZaloPersonalCompanionConnectorErrorCode, number]>> = {
  CONNECTION_NOT_FOUND: ['CONNECTION_NOT_FOUND', 404], CONNECTION_REVOKED: ['CONNECTION_REVOKED', 409],
  SOURCE_INTEGRATION_DISABLED: ['SOURCE_INTEGRATION_DISABLED', 404], UNAUTHORIZED: ['UNAUTHORIZED', 401],
  FORBIDDEN: ['FORBIDDEN', 403], INPUT_INVALID: ['INPUT_INVALID', 400],
  SOURCE_TRUST_INVALID: ['INPUT_INVALID', 400], SOURCE_NATIVE_INVALID: ['INPUT_INVALID', 400],
  SOURCE_SCOPE_MISMATCH: ['PROVIDER_EXECUTION_DISABLED', 403],
};
const SYNC_ERROR_MAP: Readonly<Record<string, [IntegrationSyncError['code'], number]>> = {
  CREDENTIAL_REVOKED: ['REAUTHORIZATION_REQUIRED', 409], CONNECTION_REVOKED: ['REAUTHORIZATION_REQUIRED', 409],
  TOKEN_VALIDATION_FAILED: ['REAUTHORIZATION_REQUIRED', 409], PROVIDER_EXECUTION_DISABLED: ['PROVIDER_EXECUTION_DISABLED', 403],
  UNAUTHORIZED: ['UNAUTHORIZED', 401], FORBIDDEN: ['FORBIDDEN', 403],
  CONNECTION_NOT_FOUND: ['CONNECTION_NOT_FOUND', 404], SOURCE_INTEGRATION_DISABLED: ['SOURCE_INTEGRATION_DISABLED', 404],
};

/**
 * Push-only Local Companion connector for approved Zalo Personal read-only intake.
 * Never performs server-to-Zalo requests or stores Zalo account passwords/cookies.
 */
export class ZaloPersonalCompanionConnectorService {
  constructor(
    private readonly source: ZaloPersonalCompanionSourcePort | SourceIntegrationService,
    private readonly broker: CredentialBrokerPort = new AesGcmCredentialBroker(deriveCustodyKeyFromEnv(process.env, { allowEphemeralTestFallback: true })),
    private readonly resolveRuntime: () => Pick<RuntimeClassification, 'deploymentMode' | 'providerExecutionMode' | 'liveProvidersAuthorized'> = () => resolveRuntimeClassification(),
    private readonly now: () => Date = () => new Date(),
  ) {}

  async validateAndConnect(ctx: AuthContext | null, input: ConnectZaloPersonalCompanionInput): Promise<ZaloPersonalCompanionConnectionResult> {
    const actor = this.requireAdmin(ctx);
    const executionMode = this.requireExecutionMode();
    const accountAlias = this.validateAccountAlias(input?.accountAlias);
    const companionMode = this.validateCompanionMode(input?.companionMode);
    const pairingSecret = this.validatePairingSecret(input?.pairingSecret);
    const ownerApprovalRef = this.validateOwnerApprovalRef(input?.ownerApprovalRef);

    const route: SourceConnection['route'] = executionMode === 'live' ? 'zalo-personal-companion' : 'zalo-personal-synthetic';
    const connection = await this.callSource(() => this.source.createConnection(actor, { provider: 'zalo-personal', route, pageId: accountAlias }));
    const bundle: ZaloCompanionStoredBundle = {
      strategy: 'api-key', apiKey: pairingSecret, keyHeader: 'x-companion-secret',
      accountId: accountAlias, companionMode, ownerApprovalRef,
    };
    const allowedCapabilities: readonly ConnectorCapability[] = ['read', 'validate', 'sync'];
    const metadata = await this.broker.store(actor, {
      workspaceId: actor.workspaceId, connectionId: connection.id, connectorId: ZALO_PERSONAL_COMPANION_CONNECTOR_ID,
      resourceId: accountAlias, bundle, allowedCapabilities, allowedExecutionModes: [executionMode],
    });
    return {
      connectionId: connection.id, provider: 'zalo-personal', connectorId: ZALO_PERSONAL_COMPANION_CONNECTOR_ID,
      authStrategy: 'api-key', accountAlias, companionMode, ownerApprovalRef,
      credentialVersion: metadata.credentialVersion, status: 'active', executionMode, validatedAt: metadata.rotatedAt,
    };
  }

  async rotateSecret(ctx: AuthContext | null, connectionId: string, input: RotateZaloPersonalCompanionInput): Promise<ZaloPersonalCompanionConnectionResult> {
    const actor = this.requireAdmin(ctx);
    const executionMode = this.requireExecutionMode();
    this.validateConnectionId(connectionId);
    const pairingSecret = this.validatePairingSecret(input?.pairingSecret);
    if (input?.expectedVersion !== undefined && (!Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 1)) {
      throw new ZaloPersonalCompanionConnectorError('INPUT_INVALID', 400, 'expectedVersion must be a positive integer');
    }
    const connection = await this.loadActiveConnection(actor, connectionId);
    this.assertConnectionExecutionMode(connection, executionMode);
    const lease = await this.resolveLease(actor, connection, 'validate', executionMode);
    const companionMode = input?.companionMode !== undefined ? this.validateCompanionMode(input.companionMode) : lease.bundle.companionMode;
    const ownerApprovalRef = input?.ownerApprovalRef !== undefined ? this.validateOwnerApprovalRef(input.ownerApprovalRef) : lease.bundle.ownerApprovalRef;

    const nextBundle: ZaloCompanionStoredBundle = {
      strategy: 'api-key', apiKey: pairingSecret, keyHeader: 'x-companion-secret',
      accountId: connection.pageId, companionMode, ownerApprovalRef,
    };
    try {
      const metadata = await this.broker.rotate(actor, connection.id, nextBundle, input?.expectedVersion);
      return {
        connectionId: connection.id, provider: 'zalo-personal', connectorId: ZALO_PERSONAL_COMPANION_CONNECTOR_ID,
        authStrategy: 'api-key', accountAlias: connection.pageId, companionMode, ownerApprovalRef,
        credentialVersion: metadata.credentialVersion, status: 'active', executionMode, validatedAt: metadata.rotatedAt,
      };
    } catch (error) { throw this.mapBrokerError(error); }
  }

  async revoke(ctx: AuthContext | null, connectionId: string): Promise<ZaloPersonalCompanionConnectionResult> {
    const actor = this.requireAdmin(ctx);
    const executionMode = this.requireExecutionMode();
    this.validateConnectionId(connectionId);
    const connection = await this.callSource(() => this.source.connection(actor, connectionId));
    if (connection.workspaceId !== actor.workspaceId || connection.provider !== 'zalo-personal') {
      throw new ZaloPersonalCompanionConnectorError('CONNECTION_NOT_FOUND', 404);
    }
    let credentialVersion = 0;
    try { credentialVersion = (await this.broker.revoke(actor, connection.id)).credentialVersion; }
    catch (error) { if (!(error instanceof CredentialBrokerError && error.code === 'CREDENTIAL_NOT_FOUND')) throw this.mapBrokerError(error); }
    await this.callSource(() => this.source.revokeConnection(actor, connection.id));
    return {
      connectionId: connection.id, provider: 'zalo-personal', connectorId: ZALO_PERSONAL_COMPANION_CONNECTOR_ID,
      authStrategy: 'api-key', accountAlias: connection.pageId, companionMode: 'browser-companion', ownerApprovalRef: 'revoked',
      credentialVersion, status: 'revoked', executionMode, validatedAt: this.now().toISOString(),
    };
  }

  async companionIntake(
    ctx: AuthContext | null,
    connectionId: string,
    providedSecret: string | undefined,
    input: ZaloCompanionIntakeInput,
  ): Promise<ZaloCompanionIntakeResult> {
    const actor = this.requireAdmin(ctx);
    const executionMode = this.requireExecutionMode();
    this.validateConnectionId(connectionId);
    if (typeof providedSecret !== 'string' || !providedSecret.trim()) {
      throw new ZaloPersonalCompanionConnectorError('TOKEN_VALIDATION_FAILED', 401, 'Missing x-companion-secret header');
    }
    if (!input || !Array.isArray(input.messages) || input.messages.length < 1 || input.messages.length > MAX_MESSAGES_PER_INTAKE) {
      throw new ZaloPersonalCompanionConnectorError('INPUT_INVALID', 400, `messages must contain between 1 and ${MAX_MESSAGES_PER_INTAKE} items`);
    }

    const connection = await this.loadActiveConnection(actor, connectionId);
    const route = this.assertConnectionExecutionMode(connection, executionMode);
    const lease = await this.resolveLease(actor, connection, 'sync', executionMode);
    if (!constantTimeSecretMatch(providedSecret.trim(), lease.bundle.apiKey)) {
      throw new ZaloPersonalCompanionConnectorError('TOKEN_VALIDATION_FAILED', 401, 'Companion pairing secret mismatch');
    }

    const observedAt = this.now().toISOString();
    const receipts: SourceReceipt[] = [];
    let duplicateReceipts = 0;

    for (const msg of input.messages) {
      const normalized = this.validateIntakeMessage(msg);
      const receiptId = normalized.receiptId ?? deterministicCompanionReceiptId(connection.pageId, normalized.conversationId, normalized.messageId);
      const observation: SourceObservation = {
        schemaVersion: 1,
        provider: 'zalo-personal',
        route,
        accountId: connection.pageId,
        synthetic: executionMode !== 'live',
        sourceAuthority: executionMode === 'live' ? 'authorized_live_api' : 'synthetic_fixture',
        completeness: 'UNKNOWN',
        verification: 'UNVERIFIED',
        receiptId,
        native: {
          system: 'zalo-personal',
          pageId: connection.pageId,
          conversationId: normalized.conversationId,
          messageId: normalized.messageId,
          eventId: null,
          revision: null,
        },
        observedAt,
        occurredAt: normalized.occurredAt,
        lifecycle: 'upsert-observed',
        displayName: normalized.displayName,
        rawPayload: {
          utterance: normalized.utterance,
          speaker: normalized.speaker,
          original: {
            connector: ZALO_PERSONAL_COMPANION_CONNECTOR_ID,
            companionMode: lease.bundle.companionMode,
            executionMode,
            conversationId: normalized.conversationId,
            messageId: normalized.messageId,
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
      connectionId: connection.id, provider: 'zalo-personal', connectorId: ZALO_PERSONAL_COMPANION_CONNECTOR_ID,
      accountAlias: connection.pageId, executionMode, receivedMessages: input.messages.length,
      acquiredReceipts: receipts.length - duplicateReceipts, duplicateReceipts,
      outboundMutationsAttempted: 0, completeness: 'UNKNOWN', ingestedAt: observedAt, receipts,
    };
  }

  async checkCompanionCustody(ctx: AuthContext | null, connectionId: string): Promise<ZaloCompanionCustodyStatus> {
    const actor = this.requireAdmin(ctx);
    const executionMode = this.requireExecutionMode();
    this.validateConnectionId(connectionId);
    const connection = await this.loadActiveConnection(actor, connectionId);
    this.assertConnectionExecutionMode(connection, executionMode);
    const lease = await this.resolveLease(actor, connection, 'sync', executionMode);
    return {
      connectionId: connection.id, provider: 'zalo-personal', connectorId: ZALO_PERSONAL_COMPANION_CONNECTOR_ID,
      accountAlias: connection.pageId, companionMode: lease.bundle.companionMode, executionMode,
      credentialVersion: lease.metadata.credentialVersion, deliveryMode: 'push-only', serverPullAttempted: false,
      completeness: 'UNKNOWN', checkedAt: this.now().toISOString(),
    };
  }

  private requireAdmin(ctx: AuthContext | null): AuthContext {
    if (!ctx?.workspaceId || !ctx.userId) throw new ZaloPersonalCompanionConnectorError('UNAUTHORIZED', 401);
    if (ctx.isDemo || ctx.role !== 'admin') throw new ZaloPersonalCompanionConnectorError('FORBIDDEN', 403);
    return ctx;
  }
  private requireExecutionMode(): Exclude<ProviderExecutionMode, 'disabled'> {
    try {
      const runtime = this.resolveRuntime();
      if (runtime.providerExecutionMode === 'disabled') throw new ZaloPersonalCompanionConnectorError('PROVIDER_EXECUTION_DISABLED', 403, 'Provider execution is disabled');
      return runtime.providerExecutionMode;
    } catch (error) {
      if (error instanceof ZaloPersonalCompanionConnectorError) throw error;
      throw new ZaloPersonalCompanionConnectorError('PROVIDER_EXECUTION_DISABLED', 403, 'Runtime classification failed closed');
    }
  }
  private validateAccountAlias(alias: unknown): string {
    if (typeof alias !== 'string' || !ACCOUNT_ALIAS_RE.test(alias.trim())) {
      throw new ZaloPersonalCompanionConnectorError('INPUT_INVALID', 400, 'accountAlias must be a valid identifier');
    }
    return alias.trim();
  }
  private validateCompanionMode(mode: unknown): ZaloCompanionMode {
    if (typeof mode !== 'string' || !ALLOWED_COMPANION_MODES.has(mode)) {
      throw new ZaloPersonalCompanionConnectorError('INPUT_INVALID', 400, 'companionMode must be browser-companion or local-mcp');
    }
    return mode as ZaloCompanionMode;
  }
  private validatePairingSecret(secret: unknown): string {
    if (typeof secret !== 'string' || secret.trim().length < SECRET_MIN_LENGTH || secret.trim().length > SECRET_MAX_LENGTH || /[\s\x00-\x1f\x7f]/.test(secret.trim())) {
      throw new ZaloPersonalCompanionConnectorError('INPUT_INVALID', 400, `pairingSecret must be ${SECRET_MIN_LENGTH}-${SECRET_MAX_LENGTH} non-whitespace characters`);
    }
    return secret.trim();
  }
  private validateOwnerApprovalRef(ref: unknown): string {
    if (typeof ref !== 'string' || ref.trim().length < 3 || ref.trim().length > 128 || /[\x00-\x1f\x7f]/.test(ref.trim())) {
      throw new ZaloPersonalCompanionConnectorError('INPUT_INVALID', 400, 'ownerApprovalRef must be 3-128 characters');
    }
    return ref.trim();
  }
  private validateConnectionId(connectionId: unknown): void {
    if (typeof connectionId !== 'string' || !UUID_RE.test(connectionId)) throw new ZaloPersonalCompanionConnectorError('INPUT_INVALID', 400, 'connectionId must be a valid UUID');
  }
  private validateIntakeMessage(msg: ZaloCompanionIntakeMessageInput): {
    readonly conversationId: string; readonly messageId: string; readonly utterance: string;
    readonly speaker: 'customer' | 'staff' | 'unknown'; readonly displayName: string;
    readonly occurredAt: string | null; readonly receiptId: string | null;
  } {
    const conversationId = extractSafeId(msg?.conversationId);
    const messageId = extractSafeId(msg?.messageId);
    if (!conversationId || !messageId || typeof msg?.utterance !== 'string') {
      throw new ZaloPersonalCompanionConnectorError('INPUT_INVALID', 400, 'Each message requires conversationId, messageId, and utterance');
    }
    const speaker = msg.speaker ?? 'customer';
    if (!['customer', 'staff', 'unknown'].includes(speaker)) {
      throw new ZaloPersonalCompanionConnectorError('INPUT_INVALID', 400, 'Invalid speaker value');
    }
    const displayName = (typeof msg.displayName === 'string' ? msg.displayName.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 128) : '') || `Zalo ${conversationId}`;
    const occurredAt = msg.occurredAt === undefined || msg.occurredAt === null ? null : normalizeTimestamp(msg.occurredAt);
    if (msg.occurredAt !== undefined && msg.occurredAt !== null && occurredAt === null) {
      throw new ZaloPersonalCompanionConnectorError('INPUT_INVALID', 400, 'occurredAt must be a valid ISO timestamp or null');
    }
    const receiptId = msg.receiptId !== undefined ? extractSafeId(msg.receiptId) : null;
    if (msg.receiptId !== undefined && !receiptId) {
      throw new ZaloPersonalCompanionConnectorError('INPUT_INVALID', 400, 'receiptId is invalid');
    }
    const utterance = msg.utterance.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '').slice(0, MAX_UTTERANCE_LENGTH);
    return { conversationId, messageId, utterance, speaker, displayName, occurredAt, receiptId };
  }
  private assertConnectionExecutionMode(connection: SourceConnection, executionMode: Exclude<ProviderExecutionMode, 'disabled'>): 'zalo-personal-companion' | 'zalo-personal-synthetic' {
    const expectedRoute = executionMode === 'live' ? 'zalo-personal-companion' : 'zalo-personal-synthetic';
    if (connection.route !== expectedRoute) throw new ZaloPersonalCompanionConnectorError('PROVIDER_EXECUTION_DISABLED', 403, 'Connection route does not match active execution mode');
    return expectedRoute;
  }
  private async loadActiveConnection(actor: AuthContext, connectionId: string): Promise<SourceConnection> {
    const connection = await this.callSource(() => this.source.connection(actor, connectionId));
    if (connection.workspaceId !== actor.workspaceId || connection.provider !== 'zalo-personal') throw new ZaloPersonalCompanionConnectorError('CONNECTION_NOT_FOUND', 404);
    if (connection.status !== 'active') throw new ZaloPersonalCompanionConnectorError('CONNECTION_REVOKED', 409, 'Connection has been revoked');
    return connection;
  }
  private async resolveLease(actor: AuthContext, connection: SourceConnection, capability: ConnectorCapability, executionMode: Exclude<ProviderExecutionMode, 'disabled'>): Promise<ResolvedCredentialLease<ZaloCompanionStoredBundle>> {
    try {
      return await this.broker.resolve<ZaloCompanionStoredBundle>({
        workspaceId: actor.workspaceId, connectionId: connection.id, connectorId: ZALO_PERSONAL_COMPANION_CONNECTOR_ID,
        resourceId: connection.pageId, capability, executionMode, connectionStatus: connection.status,
      });
    } catch (error) { throw this.mapBrokerError(error); }
  }
  private async callSource<T>(fn: () => Promise<T>): Promise<T> {
    try { return await fn(); } catch (error) {
      const mapped = error instanceof SourceIntegrationError ? SOURCE_ERROR_MAP[error.code] : undefined;
      if (mapped) throw new ZaloPersonalCompanionConnectorError(mapped[0], mapped[1]);
      throw new ZaloPersonalCompanionConnectorError('PROVIDER_UNAVAILABLE', 503);
    }
  }
  private mapBrokerError(error: unknown): ZaloPersonalCompanionConnectorError {
    const mapped = error instanceof CredentialBrokerError ? BROKER_ERROR_MAP[error.code] : undefined;
    return mapped ? new ZaloPersonalCompanionConnectorError(mapped[0], mapped[1]) : new ZaloPersonalCompanionConnectorError('PROVIDER_UNAVAILABLE', 503);
  }
}

export class ZaloPersonalCompanionSyncHandler implements ConnectorSyncHandler {
  readonly connectorId = ZALO_PERSONAL_COMPANION_CONNECTOR_ID;
  constructor(
    private readonly connector: Pick<ZaloPersonalCompanionConnectorService, 'checkCompanionCustody'>,
    private readonly broker: Pick<CredentialBrokerPort, 'inspect'>,
  ) {}

  async canHandle(ctx: AuthContext, connection: SourceConnection): Promise<boolean> {
    if (connection.provider !== 'zalo-personal') return false;
    const meta = await this.broker.inspect(ctx, connection.id);
    return meta !== null && meta.connectorId === this.connectorId && meta.authStrategy === 'api-key';
  }

  async execute(ctx: AuthContext, connection: SourceConnection): Promise<ConnectorSyncDispatchOutcome> {
    try {
      const status = await this.connector.checkCompanionCustody(ctx, connection.id);
      return {
        connectorId: this.connectorId, state: 'COMPLETED', recordsAcquired: 0,
        counts: { pagesProcessed: 0, recordsAcquired: 0, recordsPersisted: 0, newlyAdmitted: 0, duplicates: 0, failedRecords: 0 },
        completeness: status.completeness, credentialVersion: status.credentialVersion,
        nextAction: 'Local Companion Zalo cá nhân hoạt động theo cơ chế đẩy chỉ đọc (/companion-intake); máy chủ không chủ động kéo dữ liệu từ Zalo; độ đầy đủ là UNKNOWN.',
      };
    } catch (error) {
      const mapped = error instanceof ZaloPersonalCompanionConnectorError ? SYNC_ERROR_MAP[error.code] : undefined;
      if (mapped) throw new IntegrationSyncError(mapped[0], mapped[1], (error as Error).message);
      throw new IntegrationSyncError('SYNC_UNAVAILABLE', 503);
    }
  }
}

export function constantTimeSecretMatch(provided: string, expected: string): boolean {
  const a = createHash('sha256').update(provided, 'utf8').digest();
  const b = createHash('sha256').update(expected, 'utf8').digest();
  return timingSafeEqual(a, b);
}
function deterministicCompanionReceiptId(accountAlias: string, conversationId: string, messageId: string): string {
  return `zp-cmp-${createHash('sha256').update(`${accountAlias}\0${conversationId}\0${messageId}`, 'utf8').digest('hex').slice(0, 32)}`;
}
function extractSafeId(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return !trimmed || trimmed.length > 200 || /[\x00-\x1f\x7f]/.test(trimmed) ? null : trimmed;
}
function normalizeTimestamp(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}
