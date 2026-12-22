import type { AuthContext } from '../../ports/auth';
import type { CredentialBrokerPort } from '../../ports/connector-credential-bundle';
import {
  IntegrationSyncError,
  type ConnectorSyncDispatcherPort,
  type ConnectorSyncDispatchOutcome,
  type ConnectorSyncDispatchRequest,
  type ConnectorSyncHandler,
  type IntegrationSyncJobCounts,
} from '../../ports/integration-sync';
import { classifySourceConnection, type SourceConnection } from '../../ports/source-observation';
import {
  PANCAKE_PAGE_TOKEN_CONNECTOR_ID,
  PancakeTokenConnectorError,
  type PancakeConversationSyncResult,
  type SyncPancakeConversationsInput,
} from './pancake-token-connector.service';

export interface PancakeTokenSyncExecutor {
  syncConversations(
    ctx: AuthContext | null,
    connectionId: string,
    input?: SyncPancakeConversationsInput,
  ): Promise<PancakeConversationSyncResult>;
}

/**
 * Concrete ConnectorSyncHandler for Pancake direct page-access-token connections.
 * Matches only active Pancake connections that have sealed page-access-token
 * credentials under the canonical connectorId (`pancake-page-token-api`).
 */
export class PancakeTokenSyncHandler implements ConnectorSyncHandler {
  readonly connectorId = PANCAKE_PAGE_TOKEN_CONNECTOR_ID;

  constructor(
    private readonly connector: PancakeTokenSyncExecutor,
    private readonly broker: Pick<CredentialBrokerPort, 'inspect'>,
  ) {}

  async canHandle(ctx: AuthContext, connection: SourceConnection): Promise<boolean> {
    if (connection.provider !== 'pancake') return false;
    const metadata = await this.broker.inspect(ctx, connection.id);
    return metadata !== null
      && metadata.connectorId === this.connectorId
      && metadata.authStrategy === 'page-access-token';
  }

  async execute(
    ctx: AuthContext,
    connection: SourceConnection,
    request?: ConnectorSyncDispatchRequest,
  ): Promise<ConnectorSyncDispatchOutcome> {
    try {
      const metadata = await this.broker.inspect(ctx, connection.id);
      const synced = await this.connector.syncConversations(ctx, connection.id, {
        ...(request?.syncWindowDays !== undefined ? { syncWindowDays: request.syncWindowDays } : {}),
        ...(request?.historyMode !== undefined ? { historyMode: request.historyMode } : {}),
        ...(request?.sinceDate !== undefined ? { sinceDate: request.sinceDate } : {}),
        ...(request?.untilDate !== undefined ? { untilDate: request.untilDate } : {}),
        ...(request?.selectedDatasets !== undefined ? { selectedDatasets: request.selectedDatasets } : {}),
        ...(request?.continuationCursor !== undefined ? { continuationCursor: request.continuationCursor } : {}),
        ...(request?.resumeFromCheckpoint === true || Boolean(request?.continuationCursor) ? { resumeFromCheckpoint: true } : {}),
      });
      const failedRecords = synced.failedRecords ?? 0;
      const counts: IntegrationSyncJobCounts = {
        pagesProcessed: synced.pagesProcessed ?? 1,
        recordsAcquired: synced.fetchedConversations,
        recordsPersisted: synced.receipts.length,
        newlyAdmitted: synced.acquiredReceipts,
        duplicates: synced.duplicateReceipts,
        failedRecords,
      };
      const isPartial = synced.truncated === true || synced.hasMore === true || failedRecords > 0;
      const truncationReason = failedRecords > 0 ? 'PARTIAL_ERRORS' : isPartial ? 'ACQUISITION_CAP' : 'NONE';
      return {
        connectorId: this.connectorId,
        state: isPartial ? 'PARTIAL' : 'COMPLETED',
        recordsAcquired: synced.fetchedConversations,
        counts,
        completeness: isPartial ? 'PARTIAL' : synced.completeness,
        credentialVersion: metadata?.credentialVersion ?? null,
        truncated: isPartial,
        truncationReason,
        ...(synced.continuationCursor !== undefined ? { continuationCursor: synced.continuationCursor, cursorWatermark: synced.continuationCursor } : {}),
        ...(synced.dateCoverage !== undefined ? { dateCoverage: synced.dateCoverage } : {}),
        nextAction: isPartial
          ? `Đã đồng bộ một phần (${synced.acquiredReceipts} bản ghi mới, ${synced.duplicateReceipts} trùng) từ Pancake; còn thêm lịch sử để tiếp tục bằng continuationCursor.`
          : synced.acquiredReceipts > 0
            ? `Đã đồng bộ ${synced.acquiredReceipts} bản ghi hội thoại mới (${synced.duplicateReceipts} bản ghi trùng) từ Pancake; mở Hộp thư đa kênh để kiểm tra.`
            : synced.duplicateReceipts > 0
              ? `Không có bản ghi mới (${synced.duplicateReceipts} bản ghi trùng đã được đối chiếu); độ đầy đủ vẫn là UNKNOWN.`
              : 'Đã hoàn tất truy vấn Pancake nhưng chưa có bản ghi hội thoại mới; độ đầy đủ vẫn là UNKNOWN.',
      };
    } catch (error) {
      if (error instanceof PancakeTokenConnectorError) {
        if (error.code === 'CREDENTIAL_REVOKED' || error.code === 'CONNECTION_REVOKED') {
          throw new IntegrationSyncError('REAUTHORIZATION_REQUIRED', 409, 'Token Pancake đã bị thu hồi hoặc hết hiệu lực. Cần cấp quyền lại.');
        }
        if (error.code === 'PROVIDER_EXECUTION_DISABLED') {
          throw new IntegrationSyncError('PROVIDER_EXECUTION_DISABLED', 403, error.message);
        }
        if (error.code === 'TOKEN_VALIDATION_FAILED') {
          throw new IntegrationSyncError('REAUTHORIZATION_REQUIRED', 409, 'Token Pancake không còn hợp lệ. Cần xoay vòng hoặc cấp quyền lại.');
        }
        if (error.code === 'UNAUTHORIZED') {
          throw new IntegrationSyncError('UNAUTHORIZED', 401, error.message);
        }
        if (error.code === 'FORBIDDEN') {
          throw new IntegrationSyncError('FORBIDDEN', 403, error.message);
        }
        if (error.code === 'CONNECTION_NOT_FOUND') {
          throw new IntegrationSyncError('CONNECTION_NOT_FOUND', 404, error.message);
        }
        if (error.code === 'SOURCE_INTEGRATION_DISABLED') {
          throw new IntegrationSyncError('SOURCE_INTEGRATION_DISABLED', 404, error.message);
        }
        throw new IntegrationSyncError('SYNC_UNAVAILABLE', error.status >= 500 ? 503 : 502, error.message);
      }
      throw new IntegrationSyncError('SYNC_UNAVAILABLE', 503);
    }
  }
}

/**
 * Registry-backed dispatcher that routes a generic sync trigger to the first
 * matching concrete ConnectorSyncHandler, or returns null when unsupported.
 */
export class CompositeConnectorSyncDispatcher implements ConnectorSyncDispatcherPort {
  constructor(private readonly handlers: readonly ConnectorSyncHandler[]) {}

  async canHandle(ctx: AuthContext, connection: SourceConnection): Promise<boolean> {
    return (await this.resolveConnectorId(ctx, connection)) !== null;
  }

  async resolveConnectorId(ctx: AuthContext, connection: SourceConnection): Promise<string | null> {
    if (!classifySourceConnection(connection.provider, connection.route)) return null;
    for (const handler of this.handlers) {
      if (await handler.canHandle(ctx, connection)) {
        return handler.connectorId;
      }
    }
    return null;
  }

  async dispatch(
    ctx: AuthContext,
    connection: SourceConnection,
    request: ConnectorSyncDispatchRequest,
  ): Promise<ConnectorSyncDispatchOutcome | null> {
    if (!classifySourceConnection(connection.provider, connection.route)) return null;
    if (request.expectedConnectorId) {
      const handler = this.handlers.find((item) => item.connectorId === request.expectedConnectorId);
      return handler && await handler.canHandle(ctx, connection) ? handler.execute(ctx, connection, request) : null;
    }
    for (const handler of this.handlers) {
      if (await handler.canHandle(ctx, connection)) {
        return handler.execute(ctx, connection, request);
      }
    }
    return null;
  }
}
