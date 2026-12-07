import { randomUUID } from 'node:crypto';
import type { AuthContext } from '../../ports/auth';
import {
  IntegrationSyncError,
  type ConnectorSyncDispatcherPort,
  type IntegrationSyncJobState,
  type IntegrationSyncMode,
  type IntegrationSyncRequest,
  type IntegrationSyncResponse,
} from '../../ports/integration-sync';
import type { OperatorSyncState } from '../../ports/operator-sync-health';
import type { RuntimeClassification } from '../../ports/runtime-policy';
import { SourceIntegrationError, type SourceConnection } from '../../ports/source-observation';
import { resolveRuntimeClassification } from '../runtime/runtime-policy';

const UUID_RE = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const IDEMPOTENCY_KEY_RE = /^[A-Za-z0-9:._-]{1,128}$/;
const MAX_IDEMPOTENCY_ENTRIES = 500;

export interface IntegrationSyncConnectionReader {
  connection(ctx: AuthContext, id: string): Promise<SourceConnection>;
}

export interface IntegrationSyncHealthItem {
  readonly connectionId: string;
  readonly state: OperatorSyncState;
  readonly localReceiptCount: number | null;
}

export interface IntegrationSyncHealthReader {
  report(ctx: AuthContext | null): Promise<{ readonly items: readonly IntegrationSyncHealthItem[] }>;
}

/**
 * Server-authoritative integration sync trigger (EP-SYNC / UIF-C08).
 * Enforces runtime policy, admin-only non-demo access, workspace-scoped connection
 * status, and dispatches to concrete connector sync handlers; unsupported connectors
 * fail explicitly with 501 SYNC_NOT_SUPPORTED instead of fabricating QUEUED.
 */
export class IntegrationSyncService {
  private readonly idempotencyCache = new Map<string, IntegrationSyncResponse>();

  constructor(
    private readonly connections: IntegrationSyncConnectionReader | null,
    private readonly syncHealth: IntegrationSyncHealthReader | null = null,
    private readonly resolveRuntime: () => Pick<
      RuntimeClassification,
      'deploymentMode' | 'providerExecutionMode' | 'liveProvidersAuthorized'
    > = () => resolveRuntimeClassification(),
    private readonly now: () => Date = () => new Date(),
    private readonly dispatcher: ConnectorSyncDispatcherPort | null = null,
  ) {}

  async triggerSync(
    ctx: AuthContext | null,
    connectionId: string,
    request: IntegrationSyncRequest = {},
  ): Promise<IntegrationSyncResponse> {
    if (!ctx || !ctx.workspaceId || !ctx.userId) {
      throw new IntegrationSyncError('UNAUTHORIZED', 401);
    }
    if (ctx.isDemo || ctx.role !== 'admin') {
      throw new IntegrationSyncError('FORBIDDEN', 403);
    }
    if (typeof connectionId !== 'string' || !UUID_RE.test(connectionId)) {
      throw new IntegrationSyncError('INPUT_INVALID', 400, 'connectionId must be a valid UUID');
    }

    const mode: IntegrationSyncMode = request.mode ?? 'manual';
    if (mode !== 'initial' && mode !== 'manual') {
      throw new IntegrationSyncError('INPUT_INVALID', 400, 'mode must be initial or manual');
    }

    const idempotencyKey = request.idempotencyKey;
    if (idempotencyKey !== undefined && (typeof idempotencyKey !== 'string' || !IDEMPOTENCY_KEY_RE.test(idempotencyKey))) {
      throw new IntegrationSyncError('INPUT_INVALID', 400, 'idempotencyKey is invalid');
    }

    let runtime: Pick<RuntimeClassification, 'deploymentMode' | 'providerExecutionMode' | 'liveProvidersAuthorized'>;
    try {
      runtime = this.resolveRuntime();
    } catch {
      throw new IntegrationSyncError('PROVIDER_EXECUTION_DISABLED', 403, 'Runtime classification failed closed');
    }

    if (runtime.providerExecutionMode === 'disabled') {
      throw new IntegrationSyncError(
        'PROVIDER_EXECUTION_DISABLED',
        403,
        'Thực thi nhà cung cấp đang bị tắt trong cấu hình môi trường hiện tại.',
      );
    }

    if (!this.connections) {
      throw new IntegrationSyncError('SYNC_UNAVAILABLE', 503);
    }

    let connection: SourceConnection;
    try {
      connection = await this.connections.connection(ctx, connectionId);
    } catch (error) {
      if (error instanceof SourceIntegrationError) {
        if (error.code === 'CONNECTION_NOT_FOUND') {
          throw new IntegrationSyncError('CONNECTION_NOT_FOUND', 404);
        }
        if (error.code === 'SOURCE_INTEGRATION_DISABLED') {
          throw new IntegrationSyncError('SOURCE_INTEGRATION_DISABLED', 404);
        }
        if (error.code === 'UNAUTHORIZED') {
          throw new IntegrationSyncError('UNAUTHORIZED', 401);
        }
        if (error.code === 'FORBIDDEN') {
          throw new IntegrationSyncError('FORBIDDEN', 403);
        }
      }
      throw new IntegrationSyncError('SYNC_UNAVAILABLE', 503);
    }

    if (connection.workspaceId !== ctx.workspaceId) {
      throw new IntegrationSyncError('CONNECTION_NOT_FOUND', 404);
    }

    if (connection.status !== 'active') {
      throw new IntegrationSyncError(
        'REAUTHORIZATION_REQUIRED',
        409,
        'Kết nối đã bị thu hồi hoặc không còn hiệu lực. Cần cấp quyền lại trước khi đồng bộ.',
      );
    }

    const cacheKey = idempotencyKey ? `${ctx.workspaceId}:${connectionId}:${mode}:${idempotencyKey}` : null;
    if (cacheKey) {
      const cached = this.idempotencyCache.get(cacheKey);
      if (cached) {
        return { ...cached, idempotentReplay: true };
      }
    }

    const observedStream = await this.lookupSyncHealth(ctx, connectionId);
    const observedOutcome = this.deriveObservedHealthOutcome(connection, observedStream);

    let state: IntegrationSyncJobState;
    let recordsAcquired: number | null;
    let nextAction: string;
    let connectorId: string | undefined;

    if (observedOutcome) {
      ({ state, recordsAcquired, nextAction } = observedOutcome);
    } else {
      const dispatched = this.dispatcher
        ? await this.dispatcher.dispatch(ctx, connection, { mode, executionMode: runtime.providerExecutionMode })
        : null;
      if (!dispatched) {
        throw new IntegrationSyncError(
          'SYNC_NOT_SUPPORTED',
          501,
          `Kết nối ${connection.provider} chưa có bộ thực thi đồng bộ trực tiếp được hỗ trợ.`,
        );
      }
      ({ connectorId, state, recordsAcquired, nextAction } = dispatched);
    }

    const response: IntegrationSyncResponse = {
      syncJobId: randomUUID(),
      connectionId: connection.id,
      workspaceId: ctx.workspaceId,
      provider: connection.provider,
      ...(connectorId ? { connectorId } : {}),
      mode,
      state,
      executionMode: runtime.providerExecutionMode,
      completeness: 'UNKNOWN',
      recordsAcquired,
      idempotentReplay: false,
      requestedAt: this.now().toISOString(),
      nextAction,
    };

    if (cacheKey) {
      if (this.idempotencyCache.size >= MAX_IDEMPOTENCY_ENTRIES) {
        const oldestKey = this.idempotencyCache.keys().next().value;
        if (oldestKey !== undefined) this.idempotencyCache.delete(oldestKey);
      }
      this.idempotencyCache.set(cacheKey, response);
    }

    return response;
  }

  private async lookupSyncHealth(
    ctx: AuthContext,
    connectionId: string,
  ): Promise<IntegrationSyncHealthItem | null> {
    if (!this.syncHealth) return null;
    try {
      const report = await this.syncHealth.report(ctx);
      return report.items.find(item => item.connectionId === connectionId) ?? null;
    } catch {
      return null;
    }
  }

  private deriveObservedHealthOutcome(
    connection: SourceConnection,
    stream: IntegrationSyncHealthItem | null,
  ): {
    readonly state: IntegrationSyncJobState;
    readonly recordsAcquired: number | null;
    readonly nextAction: string;
  } | null {
    if (!stream) return null;
    const recordsAcquired = stream.localReceiptCount ?? connection.delivery?.receiptCount ?? null;

    if (stream.state === 'REVOKED' || stream.state === 'AUTHORIZATION_PENDING') {
      return {
        state: 'REAUTHORIZATION_REQUIRED',
        recordsAcquired,
        nextAction: 'Cấp quyền lại cho kết nối trước khi tiếp tục đồng bộ.',
      };
    }

    if (stream.state === 'BLOCKED' || stream.state === 'DEGRADED') {
      return {
        state: 'FAILED',
        recordsAcquired,
        nextAction: 'Kiểm tra lỗi luồng đồng bộ trong Trung tâm tích hợp và thử lại sau khi khắc phục.',
      };
    }

    if (stream.state === 'SYNCING') {
      return {
        state: 'RUNNING',
        recordsAcquired,
        nextAction: 'Luồng đồng bộ đang hoạt động; theo dõi bản ghi thực tế tại các mô-đun đích.',
      };
    }

    return null;
  }
}
