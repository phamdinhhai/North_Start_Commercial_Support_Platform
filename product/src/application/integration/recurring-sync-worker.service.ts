import { createHash } from 'node:crypto';
import type { AuthContext } from '../../ports/auth';
import { CredentialBrokerError, type ConnectorCredentialMetadata } from '../../ports/connector-credential-bundle';
import {
  InMemoryIntegrationSyncJobStore, IntegrationSyncError,
  type ClaimedSyncJobLease, type ConnectorSyncDispatcherPort, type ConnectorSyncDispatchOutcome,
  type IntegrationSyncJobCounts, type IntegrationSyncJobStorePort,
} from '../../ports/integration-sync';
import {
  DEFAULT_MAX_BACKOFF_SECONDS, InMemoryIntegrationSyncScheduleStore, IntegrationSyncScheduleError,
  MAX_SYNC_INTERVAL_SECONDS, MIN_SYNC_INTERVAL_SECONDS, REAUTH_PAUSE_REASON, createManagedWorkerIdentity,
  type IntegrationSyncScheduleRecord, type IntegrationSyncScheduleStorePort, type ManagedWorkerIdentity,
} from '../../ports/integration-sync-schedule';
import type { RuntimeClassification } from '../../ports/runtime-policy';
import { classifySourceConnection, SourceIntegrationError, type SourceConnection } from '../../ports/source-observation';
import { resolveRuntimeClassification } from '../runtime/runtime-policy';
import {
  hasAnyActiveScopedReadPilot,
  resolveScopedConnectorExecutionMode,
} from './provider-scoped-activation';

const UUID_RE = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu;
const CONNECTOR_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u;
const DEFAULT_BATCH_LIMIT = 10;
const DEFAULT_LEASE_TTL_MS = 180_000;
const DEFAULT_RETRY_BACKOFF_MS = 60_000;

export interface RecurringSyncConnectionReader {
  connection(ctx: AuthContext, id: string): Promise<SourceConnection>;
}
export interface RecurringSyncCredentialInspector {
  inspect(ctx: AuthContext, connectionId: string): Promise<ConnectorCredentialMetadata | null>;
}
export interface UpsertSyncScheduleRequest {
  readonly connectorId?: string;
  readonly intervalSeconds: number;
  readonly enabled?: boolean;
  readonly maxBackoffSeconds?: number;
}
export interface WorkspaceScheduleListResponse {
  readonly workspaceId: string;
  readonly items: readonly IntegrationSyncScheduleRecord[];
}
export interface RecurringSyncBindingScope {
  readonly syncWindowDays?: number;
  readonly selectedDatasets?: readonly string[];
}
export interface RecurringSyncBindingReader {
  getBindingForConnection(workspaceId: string, connectionId: string): Promise<RecurringSyncBindingScope | null>;
}
export interface AdaptiveQueuedJobDrainer {
  drainQueuedJobs(workerId: string, batchLimit: number): Promise<number>;
}
export interface WorkerTickSummary {
  readonly workerId: string;
  readonly tickedAt: string;
  readonly recoveredLeases: number;
  readonly claimedSchedules: number;
  readonly completed: number;
  readonly failed: number;
  readonly pausedForReauth: number;
  readonly skipped: number;
  readonly adaptiveJobsDrained?: number;
}

const fingerprintScheduledSync = (input: {
  readonly connectionId: string; readonly connectorId: string;
  readonly executionMode: 'synthetic' | 'live'; readonly slot: string;
}): string => createHash('sha256').update(JSON.stringify(input)).digest('hex');

function normalizeCounts(outcome: ConnectorSyncDispatchOutcome): IntegrationSyncJobCounts {
  if (outcome.counts) return outcome.counts;
  return {
    pagesProcessed: outcome.state === 'COMPLETED' || outcome.state === 'PARTIAL' ? 1 : 0,
    recordsAcquired: outcome.recordsAcquired, recordsPersisted: outcome.recordsAcquired,
    newlyAdmitted: outcome.recordsAcquired, duplicates: outcome.recordsAcquired === null ? null : 0, failedRecords: 0,
  };
}

function isReauthError(error: unknown): boolean {
  if (error instanceof IntegrationSyncError) {
    return error.code === 'REAUTHORIZATION_REQUIRED' || error.code === 'FORBIDDEN' || error.code === 'UNAUTHORIZED';
  }
  if (error instanceof CredentialBrokerError) {
    return ['CREDENTIAL_REVOKED', 'CREDENTIAL_EXPIRED', 'CREDENTIAL_CONNECTION_INACTIVE', 'FORBIDDEN', 'UNAUTHORIZED'].includes(error.code);
  }
  if (error instanceof SourceIntegrationError) {
    return error.code === 'CONNECTION_NOT_FOUND' || error.code === 'FORBIDDEN' || error.code === 'UNAUTHORIZED';
  }
  const code = typeof error === 'object' && error !== null && 'code' in error ? String((error as { code: unknown }).code) : '';
  return ['REAUTHORIZATION_REQUIRED', 'CREDENTIAL_REVOKED', 'CREDENTIAL_EXPIRED', 'CONNECTION_REVOKED'].includes(code);
}

const formatWorkerActor = (workerId: string): string => {
  const cleaned = `worker:${workerId}`.replace(/[\x00-\x1f\x7f]/g, '_');
  return cleaned.length <= 128 ? cleaned : cleaned.slice(0, 128);
};

function credentialMatches(
  metadata: ConnectorCredentialMetadata | null, connection: SourceConnection, connectorId: string,
  mode: 'synthetic' | 'live', now: Date,
): metadata is ConnectorCredentialMetadata {
  return metadata !== null && metadata.workspaceId === connection.workspaceId && metadata.connectionId === connection.id
    && metadata.connectorId === connectorId && metadata.resourceId === connection.pageId
    && metadata.state === 'active' && metadata.revokedAt === null
    && (metadata.expiresAt === null || Date.parse(metadata.expiresAt) > now.getTime())
    && metadata.allowedCapabilities.includes('sync') && metadata.allowedExecutionModes.includes(mode);
}

/**
 * Server-authoritative recurring sync schedule manager & background tick runner (§8.1–8.2).
 * Runs independently of human browser sessions using per-connection ManagedWorkerIdentity,
 * recovers expired job leases on every tick, and auto-pauses on revoked/expired credentials.
 */
export class RecurringSyncWorkerService {
  constructor(
    private readonly connections: RecurringSyncConnectionReader | null,
    private readonly dispatcher: ConnectorSyncDispatcherPort | null,
    private readonly jobStore: IntegrationSyncJobStorePort = new InMemoryIntegrationSyncJobStore(),
    private readonly scheduleStore: IntegrationSyncScheduleStorePort = new InMemoryIntegrationSyncScheduleStore(),
    private readonly credentialInspector: RecurringSyncCredentialInspector | null = null,
    private readonly resolveRuntime: () => Pick<RuntimeClassification, 'deploymentMode' | 'providerExecutionMode' | 'liveProvidersAuthorized'> = () => resolveRuntimeClassification(),
    private readonly now: () => Date = () => new Date(),
    private readonly leaseTtlMs: number = DEFAULT_LEASE_TTL_MS,
    private readonly bindingReader: RecurringSyncBindingReader | null = null,
    private readonly adaptiveJobDrainer: AdaptiveQueuedJobDrainer | null = null,
  ) {}

  async getSchedule(ctx: AuthContext | null, connectionId: string): Promise<IntegrationSyncScheduleRecord> {
    const actor = this.requireAdmin(ctx);
    this.requireUuid(connectionId);
    await this.loadAdminConnection(actor, connectionId);
    const schedule = await this.scheduleStore.getSchedule(actor.workspaceId, connectionId);
    if (!schedule) throw new IntegrationSyncScheduleError('SCHEDULE_NOT_FOUND', 404);
    return schedule;
  }

  async listWorkspaceSchedules(ctx: AuthContext | null): Promise<WorkspaceScheduleListResponse> {
    const actor = this.requireAdmin(ctx);
    return { workspaceId: actor.workspaceId, items: await this.scheduleStore.listWorkspaceSchedules(actor.workspaceId) };
  }

  async upsertSchedule(ctx: AuthContext | null, connectionId: string, input: UpsertSyncScheduleRequest): Promise<IntegrationSyncScheduleRecord> {
    const actor = this.requireAdmin(ctx);
    this.requireUuid(connectionId);
    if (input.connectorId !== undefined && (typeof input.connectorId !== 'string' || !CONNECTOR_ID_RE.test(input.connectorId))) {
      throw new IntegrationSyncScheduleError('INPUT_INVALID', 400, 'connectorId is invalid');
    }
    if (!Number.isSafeInteger(input.intervalSeconds) || input.intervalSeconds < MIN_SYNC_INTERVAL_SECONDS || input.intervalSeconds > MAX_SYNC_INTERVAL_SECONDS) {
      throw new IntegrationSyncScheduleError('INPUT_INVALID', 400, 'intervalSeconds must be an integer between 60 and 86400');
    }
    const maxBackoff = input.maxBackoffSeconds ?? DEFAULT_MAX_BACKOFF_SECONDS;
    if (!Number.isSafeInteger(maxBackoff) || maxBackoff < MIN_SYNC_INTERVAL_SECONDS || maxBackoff > MAX_SYNC_INTERVAL_SECONDS) {
      throw new IntegrationSyncScheduleError('INPUT_INVALID', 400, 'maxBackoffSeconds must be an integer between 60 and 86400');
    }
    const connection = await this.loadAdminConnection(actor, connectionId);
    if (connection.status !== 'active') throw new IntegrationSyncScheduleError('REAUTHORIZATION_REQUIRED', 409, 'Connection is not active');
    const resolvedConnectorId = await this.resolveScheduleConnector(actor, connection, input.connectorId);
    return this.scheduleStore.upsertSchedule({
      workspaceId: actor.workspaceId, connectionId: connection.id, connectorId: resolvedConnectorId,
      intervalSeconds: input.intervalSeconds, enabled: input.enabled ?? true, maxBackoffSeconds: maxBackoff,
      managedActorId: actor.userId, actorId: actor.userId,
    });
  }

  async pauseSchedule(ctx: AuthContext | null, connectionId: string, reason = 'PAUSED_BY_ADMIN'): Promise<IntegrationSyncScheduleRecord> {
    const actor = this.requireAdmin(ctx);
    this.requireUuid(connectionId);
    await this.loadAdminConnection(actor, connectionId);
    const paused = await this.scheduleStore.pauseSchedule(actor.workspaceId, connectionId, reason, actor.userId);
    if (!paused) throw new IntegrationSyncScheduleError('SCHEDULE_NOT_FOUND', 404);
    return paused;
  }

  async resumeSchedule(ctx: AuthContext | null, connectionId: string): Promise<IntegrationSyncScheduleRecord> {
    const actor = this.requireAdmin(ctx);
    this.requireUuid(connectionId);
    const connection = await this.loadAdminConnection(actor, connectionId);
    if (connection.status !== 'active') throw new IntegrationSyncScheduleError('REAUTHORIZATION_REQUIRED', 409, 'Connection must be active before resuming schedule');
    const existing = await this.scheduleStore.getSchedule(actor.workspaceId, connectionId);
    if (!existing) throw new IntegrationSyncScheduleError('SCHEDULE_NOT_FOUND', 404);
    await this.resolveScheduleConnector(actor, connection, existing.connectorId);
    const resumed = await this.scheduleStore.resumeSchedule(actor.workspaceId, connectionId, actor.userId, this.now());
    if (!resumed) throw new IntegrationSyncScheduleError('SCHEDULE_NOT_FOUND', 404);
    return resumed;
  }

  async runTick(workerId: string, batchLimit: number = DEFAULT_BATCH_LIMIT): Promise<WorkerTickSummary> {
    const tickNow = this.now();
    const recovered = await this.jobStore.recoverExpiredLeases(tickNow);
    const summary = {
      workerId, tickedAt: tickNow.toISOString(), recoveredLeases: recovered.length,
      claimedSchedules: 0, completed: 0, failed: 0, pausedForReauth: 0, skipped: 0,
    };
    let runtime: Pick<RuntimeClassification, 'deploymentMode' | 'providerExecutionMode' | 'liveProvidersAuthorized'>;
    try { runtime = this.resolveRuntime(); } catch { return Object.freeze(summary); }
    const scopedOnly = runtime.providerExecutionMode === 'disabled';
    if (scopedOnly && !hasAnyActiveScopedReadPilot(['sync'], process.env, tickNow)) {
      return Object.freeze(summary);
    }

    const due = await this.scheduleStore.claimDueSchedules(tickNow, batchLimit);
    summary.claimedSchedules = due.length;
    for (const schedule of due) {
      const effectiveMode = resolveScopedConnectorExecutionMode(runtime, {
        workspaceId: schedule.workspaceId,
        connectorId: schedule.connectorId,
        operations: ['sync'],
        now: tickNow,
      });
      if (!effectiveMode) {
        summary.skipped += 1;
        continue;
      }
      summary[await this.executeSchedule(workerId, schedule, effectiveMode)] += 1;
    }
    let adaptiveJobsDrained = 0;
    if (this.adaptiveJobDrainer) {
      try {
        adaptiveJobsDrained = await this.adaptiveJobDrainer.drainQueuedJobs(workerId, batchLimit);
      } catch {
        adaptiveJobsDrained = 0;
      }
    }
    return Object.freeze({ ...summary, ...(this.adaptiveJobDrainer ? { adaptiveJobsDrained } : {}) });
  }

  private async executeSchedule(
    workerId: string, schedule: IntegrationSyncScheduleRecord, executionMode: 'synthetic' | 'live',
  ): Promise<'completed' | 'failed' | 'pausedForReauth' | 'skipped'> {
    let identity: ManagedWorkerIdentity;
    try {
      identity = createManagedWorkerIdentity({
        workerId, workspaceId: schedule.workspaceId, connectionId: schedule.connectionId, managedActorId: schedule.managedActorId,
      });
    } catch { return 'skipped'; }

    // Scoped strictly to this single (workspaceId, connectionId); independent of any human browser session.
    const dispatchCtx: AuthContext = { workspaceId: identity.workspaceId, userId: identity.managedActorId, role: 'admin', isDemo: false };
    try {
      if (!this.connections) {
        await this.scheduleStore.recordScheduleOutcome(schedule.workspaceId, schedule.connectionId, { jobId: null, succeeded: false, reauthRequired: false, now: this.now() });
        return 'failed';
      }
      const connection = await this.connections.connection(dispatchCtx, identity.connectionId);
      if (connection.workspaceId !== identity.workspaceId || connection.id !== identity.connectionId || connection.status !== 'active') {
        await this.scheduleStore.recordScheduleOutcome(schedule.workspaceId, schedule.connectionId, { jobId: null, succeeded: false, reauthRequired: true, pauseReason: REAUTH_PAUSE_REASON, now: this.now() });
        return 'pausedForReauth';
      }
      const routeHealth = classifySourceConnection(connection.provider, connection.route);
      if (routeHealth !== (executionMode === 'live' ? 'LIVE_READ_ONLY' : 'SYNTHETIC_ONLY')) return 'skipped';
      const meta = await this.credentialInspector?.inspect(dispatchCtx, identity.connectionId) ?? null;
      if (this.credentialInspector && !credentialMatches(meta, connection, schedule.connectorId, executionMode, this.now())) {
        await this.scheduleStore.recordScheduleOutcome(schedule.workspaceId, schedule.connectionId, {
          jobId: null, succeeded: false, reauthRequired: true, pauseReason: REAUTH_PAUSE_REASON, now: this.now(),
        });
        return 'pausedForReauth';
      }
      if (!this.dispatcher) return 'skipped';
      if (typeof this.dispatcher.canHandle === 'function' && !(await this.dispatcher.canHandle(dispatchCtx, connection))) return 'skipped';

      const workerActor = formatWorkerActor(identity.workerId);
      const created = await this.jobStore.createOrReplayJob({
        workspaceId: identity.workspaceId, connectionId: identity.connectionId, provider: connection.provider,
        connectorId: schedule.connectorId, mode: 'scheduled', executionMode,
        idempotencyKey: `sched:${identity.connectionId}:${schedule.nextRunAt}`,
        requestFingerprint: fingerprintScheduledSync({ connectionId: identity.connectionId, connectorId: schedule.connectorId, executionMode, slot: schedule.nextRunAt }),
        requestedBy: workerActor,
      });
      if (created.replay) return 'skipped';
      const lease = await this.jobStore.claimLease(identity.workspaceId, created.job.syncJobId, workerActor, this.leaseTtlMs);
      if (!lease) return 'skipped';
      return await this.runLeasedDispatch(dispatchCtx, connection, schedule, lease, executionMode, meta?.credentialVersion);
    } catch (error) {
      if (error instanceof IntegrationSyncError && error.code === 'SYNC_LEASE_CONFLICT') {
        return 'skipped';
      }
      const reauth = isReauthError(error);
      await this.scheduleStore.recordScheduleOutcome(schedule.workspaceId, schedule.connectionId, {
        jobId: null, succeeded: false, reauthRequired: reauth, pauseReason: reauth ? REAUTH_PAUSE_REASON : null, now: this.now(),
      }).catch(() => undefined);
      return reauth ? 'pausedForReauth' : 'failed';
    }
  }

  private async runLeasedDispatch(
    dispatchCtx: AuthContext, connection: SourceConnection, schedule: IntegrationSyncScheduleRecord,
    lease: ClaimedSyncJobLease, executionMode: 'synthetic' | 'live', credentialVersion?: number,
  ): Promise<'completed' | 'failed' | 'pausedForReauth' | 'skipped'> {
    const { leaseToken, job: { syncJobId: jobId } } = lease;
    let leaseLost = false;
    const heartbeatIntervalMs = Math.max(25, Math.min(60_000, Math.floor(this.leaseTtlMs / 3)));
    const leaseHeartbeat = typeof this.jobStore.renewLease === 'function'
      ? setInterval(() => {
          void this.jobStore.renewLease?.(schedule.workspaceId, jobId, leaseToken, this.leaseTtlMs)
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
      const current = await this.scheduleStore.getSchedule(schedule.workspaceId, schedule.connectionId);
      const metadata = await this.credentialInspector?.inspect(dispatchCtx, connection.id) ?? null;
      const mode = resolveScopedConnectorExecutionMode(this.resolveRuntime(), {
        workspaceId: schedule.workspaceId, connectorId: schedule.connectorId, operations: ['sync'], now: this.now(),
      });
      if (!current?.enabled || current.paused || current.updatedAt !== schedule.updatedAt
        || current.nextRunAt !== schedule.nextRunAt || current.managedActorId !== schedule.managedActorId
        || current.connectorId !== schedule.connectorId || mode !== executionMode) {
        await this.safeFailJob(schedule.workspaceId, jobId, leaseToken, {
          state: 'FAILED', errorCode: 'SCHEDULE_AUTHORITY_CHANGED', nextAction: 'Scheduled sync admission changed before dispatch.',
        });
        return 'skipped';
      }
      if (this.credentialInspector && (!credentialMatches(metadata, connection, schedule.connectorId, executionMode, this.now())
        || metadata.credentialVersion !== credentialVersion)) {
        await this.safeFailJob(schedule.workspaceId, jobId, leaseToken, {
          state: 'FAILED', errorCode: 'SCHEDULE_AUTHORITY_CHANGED', nextAction: 'Credential changed before dispatch.',
        });
        return 'skipped';
      }
      if (Date.parse(lease.leaseUntil) <= this.now().getTime()) return 'skipped';
      const bindingScope = this.bindingReader
        ? await this.bindingReader.getBindingForConnection(schedule.workspaceId, connection.id).catch(() => null)
        : null;
      const dispatched = await this.dispatcher!.dispatch(dispatchCtx, connection, {
        mode: 'scheduled', executionMode, expectedConnectorId: schedule.connectorId,
        ...(bindingScope?.syncWindowDays !== undefined ? { syncWindowDays: bindingScope.syncWindowDays } : {}),
        ...(bindingScope?.selectedDatasets?.length ? { selectedDatasets: bindingScope.selectedDatasets } : {}),
      });
      if (leaseLost) {
        throw new IntegrationSyncError('SYNC_LEASE_CONFLICT', 409, 'Scheduled worker lease lost during dispatch.');
      }
      if (!dispatched) {
        await this.safeFailJob(schedule.workspaceId, jobId, leaseToken, { state: 'FAILED', errorCode: 'SYNC_NOT_SUPPORTED', nextAction: 'Scheduled sync connector is not supported.' });
        await this.scheduleStore.recordScheduleOutcome(schedule.workspaceId, schedule.connectionId, { jobId, succeeded: false, reauthRequired: false, now: this.now() });
        return 'failed';
      }
      const counts = normalizeCounts(dispatched);
      if (dispatched.state === 'COMPLETED' || dispatched.state === 'PARTIAL') {
        await this.jobStore.completeJob(schedule.workspaceId, jobId, leaseToken, {
          state: dispatched.state, connectorId: dispatched.connectorId, credentialVersion: dispatched.credentialVersion ?? null,
          counts, completeness: dispatched.completeness ?? 'UNKNOWN', errorCode: dispatched.errorCode ?? null, nextAction: dispatched.nextAction,
        });
        await this.scheduleStore.recordScheduleOutcome(schedule.workspaceId, schedule.connectionId, { jobId, succeeded: true, reauthRequired: false, now: this.now() });
        return 'completed';
      }
      const reauth = dispatched.state === 'REAUTHORIZATION_REQUIRED';
      await this.jobStore.failJob(schedule.workspaceId, jobId, leaseToken, {
        state: dispatched.state === 'RUNNING' ? 'RETRY_SCHEDULED' : dispatched.state,
        connectorId: dispatched.connectorId, credentialVersion: dispatched.credentialVersion ?? null,
        counts, completeness: dispatched.completeness ?? 'UNKNOWN', errorCode: dispatched.errorCode ?? dispatched.state,
        nextRetryAt: dispatched.nextRetryAt ?? null, nextAction: dispatched.nextAction,
      });
      await this.scheduleStore.recordScheduleOutcome(schedule.workspaceId, schedule.connectionId, {
        jobId, succeeded: false, reauthRequired: reauth, pauseReason: reauth ? REAUTH_PAUSE_REASON : null, now: this.now(),
      });
      return reauth ? 'pausedForReauth' : 'failed';
    } catch (error) {
      if (error instanceof IntegrationSyncError && error.code === 'SYNC_LEASE_CONFLICT') {
        return 'skipped';
      }
      const reauth = isReauthError(error);
      const nextRetryAt = reauth ? null : new Date(this.now().getTime() + DEFAULT_RETRY_BACKOFF_MS).toISOString();
      await this.safeFailJob(schedule.workspaceId, jobId, leaseToken, {
        state: reauth ? 'REAUTHORIZATION_REQUIRED' : 'RETRY_SCHEDULED',
        errorCode: reauth ? 'REAUTHORIZATION_REQUIRED' : 'SYNC_UNAVAILABLE',
        nextRetryAt,
        nextAction: reauth ? 'Kết nối hoặc thông tin xác thực đã hết hiệu lực; lịch đồng bộ tự động đã tạm dừng.' : 'Đồng bộ định kỳ thất bại tạm thời; sẽ thử lại theo lịch backoff.',
      });
      await this.scheduleStore.recordScheduleOutcome(schedule.workspaceId, schedule.connectionId, {
        jobId, succeeded: false, reauthRequired: reauth, pauseReason: reauth ? REAUTH_PAUSE_REASON : null, now: this.now(),
      });
      return reauth ? 'pausedForReauth' : 'failed';
    } finally {
      if (leaseHeartbeat) clearInterval(leaseHeartbeat);
    }
  }

  private async resolveScheduleConnector(actor: AuthContext, connection: SourceConnection, expected?: string): Promise<string> {
    const metadata = await this.credentialInspector?.inspect(actor, connection.id);
    const connectorId = this.dispatcher?.resolveConnectorId
      ? await this.dispatcher.resolveConnectorId(actor, connection)
      : metadata?.connectorId;
    if (!connectorId) {
      throw new IntegrationSyncScheduleError('SCHEDULE_UNAVAILABLE', 503, 'The connection has no scheduled sync implementation');
    }
    if (expected !== undefined && expected !== connectorId) {
      throw new IntegrationSyncScheduleError('INPUT_INVALID', 400, 'connectorId does not match the connection');
    }
    const mode = resolveScopedConnectorExecutionMode(this.resolveRuntime(), {
      workspaceId: actor.workspaceId, connectorId, operations: ['sync'], now: this.now(),
    });
    if (!mode) throw new IntegrationSyncScheduleError('FORBIDDEN', 403, 'Scheduled sync is disabled for this connection');
    if (this.credentialInspector && !credentialMatches(metadata ?? null, connection, connectorId, mode, this.now())) {
      throw new IntegrationSyncScheduleError('REAUTHORIZATION_REQUIRED', 409, 'A current sync credential is required');
    }
    return connectorId;
  }

  private requireAdmin(ctx: AuthContext | null): AuthContext {
    if (!ctx || !ctx.workspaceId || !ctx.userId) throw new IntegrationSyncScheduleError('UNAUTHORIZED', 401);
    if (ctx.isDemo || ctx.role !== 'admin') throw new IntegrationSyncScheduleError('FORBIDDEN', 403);
    return ctx;
  }

  private requireUuid(connectionId: string): void {
    if (typeof connectionId !== 'string' || !UUID_RE.test(connectionId)) {
      throw new IntegrationSyncScheduleError('INPUT_INVALID', 400, 'connectionId must be a valid UUID');
    }
  }

  private async loadAdminConnection(ctx: AuthContext, connectionId: string): Promise<SourceConnection> {
    if (!this.connections) throw new IntegrationSyncScheduleError('SCHEDULE_UNAVAILABLE', 503);
    try {
      const connection = await this.connections.connection(ctx, connectionId);
      if (connection.workspaceId !== ctx.workspaceId) throw new IntegrationSyncScheduleError('CONNECTION_NOT_FOUND', 404);
      return connection;
    } catch (error) {
      if (error instanceof IntegrationSyncScheduleError) throw error;
      if (error instanceof SourceIntegrationError && error.code === 'CONNECTION_NOT_FOUND') throw new IntegrationSyncScheduleError('CONNECTION_NOT_FOUND', 404);
      throw new IntegrationSyncScheduleError('SCHEDULE_UNAVAILABLE', 503);
    }
  }

  private async safeFailJob(
    workspaceId: string, jobId: string, leaseToken: string,
    failure: { readonly state: 'FAILED' | 'RETRY_SCHEDULED' | 'REAUTHORIZATION_REQUIRED'; readonly errorCode: string; readonly nextRetryAt?: string | null; readonly nextAction: string },
  ): Promise<void> {
    try { await this.jobStore.failJob(workspaceId, jobId, leaseToken, failure); }
    catch (err) { if (err instanceof IntegrationSyncError && err.code === 'SYNC_LEASE_CONFLICT') return; throw err; }
  }
}
