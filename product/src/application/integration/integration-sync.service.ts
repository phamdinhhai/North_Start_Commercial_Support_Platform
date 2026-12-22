import { createHash } from 'node:crypto';
import type { AuthContext } from '../../ports/auth';
import {
  InMemoryIntegrationSyncJobStore,
  IntegrationSyncError,
  type ConnectorSyncDispatcherPort,
  type ConnectorSyncDispatchOutcome,
  type IntegrationSyncDateCoverage,
  type IntegrationSyncJobCounts,
  type IntegrationSyncJobListResponse,
  type IntegrationSyncJobRecord,
  type IntegrationSyncJobStorePort,
  type IntegrationSyncRequest,
  type IntegrationSyncResponse,
  type IntegrationSyncTriggerMode,
} from '../../ports/integration-sync';
import { resolveSyncHistoryWindow } from './sync-history-window';
import type { OperatorSyncState } from '../../ports/operator-sync-health';
import type { RuntimeClassification } from '../../ports/runtime-policy';
import { SourceIntegrationError, type SourceConnection } from '../../ports/source-observation';
import { resolveRuntimeClassification } from '../runtime/runtime-policy';
import {
  hasActiveScopedReadPilotForWorkspace,
  resolveScopedConnectorExecutionMode,
} from './provider-scoped-activation';

const UUID_RE = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const IDEMPOTENCY_KEY_RE = /^[A-Za-z0-9:._-]{1,128}$/;
const DEFAULT_WORKER_OWNER = `sync-api:${process.pid}`;
const DEFAULT_LEASE_TTL_MS = 180_000;
const DEFAULT_RETRY_BACKOFF_MS = 60_000;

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

function fingerprintSyncRequest(input: {
  readonly connectionId: string;
  readonly mode: IntegrationSyncTriggerMode;
  readonly executionMode: 'synthetic' | 'live';
  readonly syncWindowDays?: number;
  readonly historyMode?: string;
  readonly sinceDate?: string;
  readonly untilDate?: string;
  readonly selectedDatasets?: readonly string[];
  readonly continuationCursor?: string | null;
}): string {
  return createHash('sha256').update(JSON.stringify(input)).digest('hex');
}

function normalizeDispatchCounts(outcome: ConnectorSyncDispatchOutcome): IntegrationSyncJobCounts {
  if (outcome.counts) return outcome.counts;
  return {
    pagesProcessed: outcome.state === 'COMPLETED' || outcome.state === 'PARTIAL' ? 1 : 0,
    recordsAcquired: outcome.recordsAcquired,
    recordsPersisted: outcome.recordsAcquired,
    newlyAdmitted: outcome.recordsAcquired,
    duplicates: outcome.recordsAcquired === null ? null : 0,
    failedRecords: 0,
  };
}

function jobRecordToResponse(
  job: IntegrationSyncJobRecord,
  idempotentReplay: boolean,
  extras?: { readonly syncOutcome?: ConnectorSyncDispatchOutcome['syncOutcome']; readonly cursorWatermark?: string | null; readonly continuationCursor?: string | null; readonly truncationReason?: string | null; readonly dateCoverage?: IntegrationSyncDateCoverage },
): IntegrationSyncResponse {
  const continuationCursor = extras?.continuationCursor !== undefined ? extras.continuationCursor : job.continuationCursor;
  const truncationReason = extras?.truncationReason !== undefined ? extras.truncationReason : job.truncationReason;
  const dateCoverage = extras?.dateCoverage ?? job.dateCoverage ?? undefined;
  return {
    syncJobId: job.syncJobId, connectionId: job.connectionId, workspaceId: job.workspaceId, provider: job.provider,
    ...(job.connectorId ? { connectorId: job.connectorId } : {}),
    mode: job.mode, state: job.state, executionMode: job.executionMode, completeness: job.completeness,
    recordsAcquired: job.counts.recordsAcquired, idempotentReplay, requestedAt: job.requestedAt, nextAction: job.nextAction,
    counts: job.counts, attemptCount: job.attemptCount, startedAt: job.startedAt, finishedAt: job.finishedAt, errorCode: job.errorCode,
    ...(extras?.syncOutcome !== undefined ? { syncOutcome: extras.syncOutcome } : {}),
    ...(extras?.cursorWatermark !== undefined ? { cursorWatermark: extras.cursorWatermark } : {}),
    ...(continuationCursor !== undefined ? { continuationCursor } : {}),
    ...(truncationReason !== undefined ? { truncationReason } : {}),
    ...(dateCoverage !== undefined ? { dateCoverage } : {}),
  };
}

/**
 * Server-authoritative integration sync trigger & durable job readback (EP-SYNC / UIF-C08 / §6-§7).
 *
 * - Persists every sync trigger in IntegrationSyncJobStorePort with durable idempotency,
 *   active RUNNING job reuse, and lease-fenced completion/failure transitions.
 * - Strictly separates historical stream health from per-job execution results (§7):
 *   prior DEGRADED/BLOCKED/FAILED stream health never suppresses a fresh retry job.
 * - Rejects unsupported connectors with 501 SYNC_NOT_SUPPORTED instead of fabricating QUEUED.
 */
export class IntegrationSyncService {
  constructor(
    private readonly connections: IntegrationSyncConnectionReader | null,
    _syncHealth: IntegrationSyncHealthReader | null = null,
    private readonly resolveRuntime: () => Pick<
      RuntimeClassification,
      'deploymentMode' | 'providerExecutionMode' | 'liveProvidersAuthorized'
    > = () => resolveRuntimeClassification(),
    private readonly now: () => Date = () => new Date(),
    private readonly dispatcher: ConnectorSyncDispatcherPort | null = null,
    private readonly jobStore: IntegrationSyncJobStorePort = new InMemoryIntegrationSyncJobStore(now),
    private readonly workerOwner: string = DEFAULT_WORKER_OWNER,
    private readonly leaseTtlMs: number = DEFAULT_LEASE_TTL_MS,
  ) {}

  async triggerSync(
    ctx: AuthContext | null,
    connectionId: string,
    request: IntegrationSyncRequest = {},
  ): Promise<IntegrationSyncResponse> {
    const actor = this.requireAdmin(ctx);
    if (typeof connectionId !== 'string' || !UUID_RE.test(connectionId)) {
      throw new IntegrationSyncError('INPUT_INVALID', 400, 'connectionId must be a valid UUID');
    }

    const mode: IntegrationSyncTriggerMode = request.mode ?? 'manual';
    if (mode !== 'initial' && mode !== 'manual') {
      throw new IntegrationSyncError('INPUT_INVALID', 400, 'mode must be initial or manual');
    }

    const idempotencyKey = request.idempotencyKey;
    if (idempotencyKey !== undefined && (typeof idempotencyKey !== 'string' || !IDEMPOTENCY_KEY_RE.test(idempotencyKey))) {
      throw new IntegrationSyncError('INPUT_INVALID', 400, 'idempotencyKey is invalid');
    }

    const resolvedHistory = resolveSyncHistoryWindow(request, this.now());
    const syncWindowDays = resolvedHistory.syncWindowDays;
    const selectedDatasets = Array.isArray(request.selectedDatasets)
      ? request.selectedDatasets.filter((d): d is string => typeof d === 'string' && d.trim().length > 0).map((d) => d.trim())
      : undefined;
    const continuationCursor = typeof request.continuationCursor === 'string' && request.continuationCursor.trim()
      ? request.continuationCursor.trim().slice(0, 2048)
      : undefined;

    let runtime: Pick<RuntimeClassification, 'deploymentMode' | 'providerExecutionMode' | 'liveProvidersAuthorized'>;
    try {
      runtime = this.resolveRuntime();
    } catch {
      throw new IntegrationSyncError('PROVIDER_EXECUTION_DISABLED', 403, 'Runtime classification failed closed');
    }

    const disabledWithWorkspacePilot = runtime.providerExecutionMode === 'disabled'
      && hasActiveScopedReadPilotForWorkspace(actor.workspaceId, ['sync'], process.env, this.now(), runtime);
    if (runtime.providerExecutionMode === 'disabled' && !disabledWithWorkspacePilot) {
      throw new IntegrationSyncError(
        'PROVIDER_EXECUTION_DISABLED',
        403,
        'Thực thi nhà cung cấp đang bị tắt trong cấu hình môi trường hiện tại.',
      );
    }

    const connection = await this.loadConnection(actor, connectionId);
    if (connection.status !== 'active') {
      throw new IntegrationSyncError(
        'REAUTHORIZATION_REQUIRED',
        409,
        'Kết nối đã bị thu hồi hoặc không còn hiệu lực. Cần cấp quyền lại trước khi đồng bộ.',
      );
    }

    if (!this.dispatcher) {
      throw new IntegrationSyncError(
        'SYNC_NOT_SUPPORTED',
        501,
        `Kết nối ${connection.provider} chưa có bộ thực thi đồng bộ trực tiếp được hỗ trợ.`,
      );
    }

    let resolvedConnectorId: string | null = null;
    if (this.dispatcher.resolveConnectorId) {
      resolvedConnectorId = await this.dispatcher.resolveConnectorId(actor, connection);
      if (!resolvedConnectorId) {
        throw new IntegrationSyncError(
          'SYNC_NOT_SUPPORTED',
          501,
          `Kết nối ${connection.provider} chưa có bộ thực thi đồng bộ trực tiếp được hỗ trợ.`,
        );
      }
    } else if (typeof this.dispatcher.canHandle === 'function') {
      const supported = await this.dispatcher.canHandle(actor, connection);
      if (!supported) {
        throw new IntegrationSyncError(
          'SYNC_NOT_SUPPORTED',
          501,
          `Kết nối ${connection.provider} chưa có bộ thực thi đồng bộ trực tiếp được hỗ trợ.`,
        );
      }
    }

    const effectiveExecutionMode: 'synthetic' | 'live' =
      runtime.providerExecutionMode === 'disabled'
        ? (() => {
            const scoped = resolvedConnectorId
              ? resolveScopedConnectorExecutionMode(runtime, {
                  workspaceId: actor.workspaceId,
                  connectorId: resolvedConnectorId,
                  operations: ['sync'],
                  now: this.now(),
                })
              : null;
            if (!scoped) {
              throw new IntegrationSyncError(
                'PROVIDER_EXECUTION_DISABLED',
                403,
                'Thực thi nhà cung cấp đang bị tắt cho kết nối hoặc không gian làm việc này.',
              );
            }
            return scoped;
          })()
        : runtime.providerExecutionMode;

    const requestFingerprint = fingerprintSyncRequest({
      connectionId: connection.id,
      mode,
      executionMode: effectiveExecutionMode,
      ...(syncWindowDays !== undefined ? { syncWindowDays } : {}),
      ...(request.historyMode !== undefined ? { historyMode: request.historyMode } : {}),
      ...(request.sinceDate !== undefined ? { sinceDate: request.sinceDate.trim() } : {}),
      ...(request.untilDate !== undefined ? { untilDate: request.untilDate.trim() } : {}),
      ...(selectedDatasets && selectedDatasets.length > 0 ? { selectedDatasets: [...selectedDatasets].sort() } : {}),
      ...(continuationCursor ? { continuationCursor } : {}),
    });

    const created = await this.jobStore.createOrReplayJob({
      workspaceId: actor.workspaceId,
      connectionId: connection.id,
      provider: connection.provider,
      connectorId: resolvedConnectorId,
      mode,
      executionMode: effectiveExecutionMode,
      idempotencyKey: idempotencyKey ?? null,
      requestFingerprint,
      requestedBy: actor.userId,
    });

    if (created.replay) {
      return jobRecordToResponse(created.job, true);
    }

    const lease = await this.jobStore.claimLease(
      actor.workspaceId,
      created.job.syncJobId,
      this.workerOwner,
      this.leaseTtlMs,
    );
    if (!lease) {
      const latest = await this.jobStore.getJob(actor.workspaceId, created.job.syncJobId);
      return jobRecordToResponse(latest ?? created.job, true);
    }

    // Wave J/K P0: Keep active lease alive during long paginated Pancake/TikTok Ads syncs
    // and actively fence this worker if lease renewal fails (returns null -> lease stolen/expired).
    let leaseLost = false;
    const heartbeatIntervalMs = Math.max(25, Math.min(60_000, Math.floor(this.leaseTtlMs / 3)));
    const leaseHeartbeat = typeof this.jobStore.renewLease === 'function'
      ? setInterval(() => {
          void this.jobStore.renewLease?.(actor.workspaceId, lease.job.syncJobId, lease.leaseToken, this.leaseTtlMs)
            .then((renewedUntil) => {
              if (!renewedUntil) {
                leaseLost = true;
                if (leaseHeartbeat) clearInterval(leaseHeartbeat);
              }
            })
            .catch(() => undefined);
        }, heartbeatIntervalMs)
      : null;
    leaseHeartbeat?.unref?.();

    try {
      const dispatched = await this.dispatcher.dispatch(actor, connection, {
        mode,
        executionMode: effectiveExecutionMode,
        ...(resolvedConnectorId ? { expectedConnectorId: resolvedConnectorId } : {}),
        ...(syncWindowDays !== undefined ? { syncWindowDays } : {}),
        historyMode: resolvedHistory.historyMode,
        sinceDate: resolvedHistory.dateCoverage.effectiveSince,
        untilDate: resolvedHistory.dateCoverage.effectiveUntil,
        ...(selectedDatasets && selectedDatasets.length > 0 ? { selectedDatasets } : {}),
        ...(continuationCursor ? { continuationCursor } : {}),
        ...(request.resumeFromCheckpoint === true || Boolean(continuationCursor) ? { resumeFromCheckpoint: true } : {}),
      });

      if (leaseLost) {
        throw new IntegrationSyncError(
          'SYNC_LEASE_CONFLICT',
          409,
          'Lease đồng bộ đã bị thu hồi hoặc chuyển sang worker khác; dừng ghi kết quả cũ.',
        );
      }

      if (!dispatched) {
        const msg = `Kết nối ${connection.provider} chưa có bộ thực thi đồng bộ trực tiếp được hỗ trợ.`;
        await this.safeFailJob(actor.workspaceId, lease.job.syncJobId, lease.leaseToken, {
          state: 'FAILED', connectorId: resolvedConnectorId, errorCode: 'SYNC_NOT_SUPPORTED', nextAction: msg,
        });
        throw new IntegrationSyncError('SYNC_NOT_SUPPORTED', 501, msg);
      }

      const counts = normalizeDispatchCounts(dispatched);

      if (dispatched.state === 'COMPLETED' || dispatched.state === 'PARTIAL') {
        const effectiveState = dispatched.truncated === true ? 'PARTIAL' : dispatched.state;
        const effectiveCompleteness = effectiveState === 'PARTIAL' && dispatched.completeness === 'COMPLETE'
          ? 'PARTIAL'
          : (dispatched.completeness ?? (effectiveState === 'PARTIAL' ? 'PARTIAL' : 'UNKNOWN'));
        const finished = await this.jobStore.completeJob(actor.workspaceId, lease.job.syncJobId, lease.leaseToken, {
          state: effectiveState, connectorId: dispatched.connectorId, credentialVersion: dispatched.credentialVersion ?? null,
          counts, completeness: effectiveCompleteness, errorCode: dispatched.errorCode ?? null, nextAction: dispatched.nextAction,
          continuationCursor: dispatched.continuationCursor ?? null, truncationReason: dispatched.truncationReason ?? (effectiveState === 'PARTIAL' ? 'ACQUISITION_CAP' : 'NONE'), dateCoverage: dispatched.dateCoverage ?? resolvedHistory.dateCoverage,
        });
        return jobRecordToResponse(finished, false, {
          syncOutcome: dispatched.syncOutcome, cursorWatermark: dispatched.cursorWatermark ?? dispatched.continuationCursor,
          continuationCursor: dispatched.continuationCursor ?? finished.continuationCursor ?? null,
          truncationReason: dispatched.truncationReason ?? finished.truncationReason ?? (effectiveState === 'PARTIAL' ? 'ACQUISITION_CAP' : 'NONE'),
          dateCoverage: dispatched.dateCoverage ?? resolvedHistory.dateCoverage,
        });
      }

      if (dispatched.state === 'FAILED' || dispatched.state === 'RETRY_SCHEDULED' || dispatched.state === 'REAUTHORIZATION_REQUIRED') {
        const failed = await this.jobStore.failJob(actor.workspaceId, lease.job.syncJobId, lease.leaseToken, {
          state: dispatched.state, connectorId: dispatched.connectorId, credentialVersion: dispatched.credentialVersion ?? null,
          counts, completeness: dispatched.completeness ?? 'UNKNOWN', errorCode: dispatched.errorCode ?? dispatched.state,
          nextRetryAt: dispatched.nextRetryAt ?? null, nextAction: dispatched.nextAction,
        });
        return jobRecordToResponse(failed, false, { syncOutcome: dispatched.syncOutcome, cursorWatermark: dispatched.cursorWatermark });
      }

      // Async RUNNING connector: lease stays held until worker completes or expires.
      return {
        ...jobRecordToResponse(lease.job, false),
        ...(dispatched.connectorId ? { connectorId: dispatched.connectorId } : {}),
        recordsAcquired: counts.recordsAcquired,
        counts,
        nextAction: dispatched.nextAction,
      };
    } catch (error) {
      if (error instanceof IntegrationSyncError) {
        if (error.code === 'SYNC_LEASE_CONFLICT' || error.code === 'SYNC_NOT_SUPPORTED') {
          throw error;
        }
        const failState =
          error.code === 'REAUTHORIZATION_REQUIRED'
            ? 'REAUTHORIZATION_REQUIRED'
            : error.code === 'SYNC_UNAVAILABLE'
              ? 'RETRY_SCHEDULED'
              : 'FAILED';
        const nextRetryAt =
          failState === 'RETRY_SCHEDULED'
            ? new Date(this.now().getTime() + DEFAULT_RETRY_BACKOFF_MS).toISOString()
            : null;
        await this.safeFailJob(actor.workspaceId, lease.job.syncJobId, lease.leaseToken, {
          state: failState,
          connectorId: resolvedConnectorId,
          errorCode: error.code,
          nextRetryAt,
          nextAction: error.message,
        });
        throw error;
      }

      const nextRetryAt = new Date(this.now().getTime() + DEFAULT_RETRY_BACKOFF_MS).toISOString();
      await this.safeFailJob(actor.workspaceId, lease.job.syncJobId, lease.leaseToken, {
        state: 'RETRY_SCHEDULED',
        connectorId: resolvedConnectorId,
        errorCode: 'SYNC_UNAVAILABLE',
        nextRetryAt,
        nextAction: 'Đồng bộ thất bại do lỗi tạm thời; vui lòng thử lại sau.',
      });
      throw new IntegrationSyncError('SYNC_UNAVAILABLE', 503);
    } finally {
      if (leaseHeartbeat) clearInterval(leaseHeartbeat);
    }
  }

  async listJobs(
    ctx: AuthContext | null,
    connectionId: string,
    limit = 20,
  ): Promise<IntegrationSyncJobListResponse> {
    const actor = this.requireAdmin(ctx);
    if (typeof connectionId !== 'string' || !UUID_RE.test(connectionId)) {
      throw new IntegrationSyncError('INPUT_INVALID', 400, 'connectionId must be a valid UUID');
    }
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
      throw new IntegrationSyncError('INPUT_INVALID', 400, 'limit must be an integer between 1 and 100');
    }

    await this.loadConnection(actor, connectionId);
    return this.jobStore.listConnectionJobs(actor.workspaceId, connectionId, limit);
  }

  async getJob(
    ctx: AuthContext | null,
    jobId: string,
  ): Promise<IntegrationSyncJobRecord> {
    const actor = this.requireAdmin(ctx);
    if (typeof jobId !== 'string' || !UUID_RE.test(jobId)) {
      throw new IntegrationSyncError('INPUT_INVALID', 400, 'jobId must be a valid UUID');
    }

    const job = await this.jobStore.getJob(actor.workspaceId, jobId);
    if (!job) {
      throw new IntegrationSyncError('SYNC_JOB_NOT_FOUND', 404);
    }
    return job;
  }

  private requireAdmin(ctx: AuthContext | null): AuthContext {
    if (!ctx || !ctx.workspaceId || !ctx.userId) {
      throw new IntegrationSyncError('UNAUTHORIZED', 401);
    }
    if (ctx.isDemo || ctx.role !== 'admin') {
      throw new IntegrationSyncError('FORBIDDEN', 403);
    }
    return ctx;
  }

  private async loadConnection(ctx: AuthContext, connectionId: string): Promise<SourceConnection> {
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
    return connection;
  }

  private async safeFailJob(
    workspaceId: string,
    jobId: string,
    leaseToken: string,
    failure: {
      readonly state: 'FAILED' | 'RETRY_SCHEDULED' | 'REAUTHORIZATION_REQUIRED';
      readonly connectorId?: string | null;
      readonly errorCode: string;
      readonly nextRetryAt?: string | null;
      readonly nextAction: string;
    },
  ): Promise<void> {
    try {
      await this.jobStore.failJob(workspaceId, jobId, leaseToken, failure);
    } catch (err) {
      if (err instanceof IntegrationSyncError && err.code === 'SYNC_LEASE_CONFLICT') {
        return;
      }
      throw err;
    }
  }
}
