/** Server-authoritative integration sync trigger & durable job contract (EP-SYNC / UIF-C08 / §6-§7). */

import { randomUUID } from 'node:crypto';
import type { AuthContext } from './auth';
import type { ProviderExecutionMode } from './runtime-policy';
import type { SourceConnection } from './source-observation';

export type IntegrationSyncTriggerMode = 'initial' | 'manual';
export type IntegrationSyncMode = IntegrationSyncTriggerMode | 'scheduled';
export type IntegrationSyncExecutionMode = Exclude<ProviderExecutionMode, 'disabled'>;
export type IntegrationSyncCompleteness = 'UNKNOWN' | 'PARTIAL' | 'COMPLETE';

/** Truthful semantic synchronization outcome classification (§6). */
export type ConnectorSyncOutcome =
  | 'persisted_new_records'
  | 'replayed_no_new_records'
  | 'empty_provider_result'
  | 'acquisition_preview'
  | 'fetch_only'
  | 'unsupported_destination'
  | 'partial_persistence'
  | 'retryable_failure'
  | 'reauthorization_required';

export type IntegrationSyncJobState =
  | 'REQUESTED'
  | 'QUEUED'
  | 'RUNNING'
  | 'PARTIAL'
  | 'COMPLETED'
  | 'FAILED'
  | 'RETRY_SCHEDULED'
  | 'REAUTHORIZATION_REQUIRED'
  | 'PAUSED';

export interface IntegrationSyncJobCounts {
  readonly pagesProcessed: number;
  readonly recordsAcquired: number | null;
  readonly recordsPersisted: number | null;
  readonly newlyAdmitted: number | null;
  readonly duplicates: number | null;
  readonly failedRecords: number;
}

export interface IntegrationSyncJobRecord {
  readonly syncJobId: string;
  readonly workspaceId: string;
  readonly connectionId: string;
  readonly provider: string;
  readonly connectorId: string | null;
  readonly mode: IntegrationSyncMode;
  readonly executionMode: IntegrationSyncExecutionMode;
  readonly idempotencyKey: string | null;
  readonly requestFingerprint: string;
  readonly state: IntegrationSyncJobState;
  readonly attemptCount: number;
  readonly credentialVersion: number | null;
  readonly counts: IntegrationSyncJobCounts;
  readonly completeness: IntegrationSyncCompleteness;
  readonly errorCode: string | null;
  readonly nextAction: string;
  readonly requestedBy: string;
  readonly requestedAt: string;
  readonly startedAt: string | null;
  readonly finishedAt: string | null;
  readonly nextRetryAt: string | null;
  readonly updatedAt: string;
  readonly continuationCursor?: string | null;
  readonly truncationReason?: string | null;
  readonly dateCoverage?: IntegrationSyncDateCoverage | null;
}

export interface IntegrationSyncJobListResponse {
  readonly workspaceId: string;
  readonly connectionId: string;
  readonly items: readonly IntegrationSyncJobRecord[];
  readonly latestSuccessful: IntegrationSyncJobRecord | null;
  readonly latestFailed: IntegrationSyncJobRecord | null;
}

export const MIN_SYNC_WINDOW_DAYS = 1;
export const MAX_SYNC_WINDOW_DAYS = 365;

export type IntegrationHistoryMode =
  | 'preset_7d'
  | 'preset_30d'
  | 'preset_90d'
  | 'preset_365d'
  | 'custom_range'
  | 'all_available';

export interface IntegrationSyncDateCoverage {
  readonly historyMode: IntegrationHistoryMode;
  readonly requestedSince: string | null;
  readonly requestedUntil: string | null;
  readonly effectiveSince: string;
  readonly effectiveUntil: string;
  readonly effectiveWindowDays: number;
  readonly boundedByProviderLimit: boolean;
}

export interface IntegrationSyncRequest {
  readonly idempotencyKey?: string;
  readonly mode?: IntegrationSyncTriggerMode;
  readonly syncWindowDays?: number;
  readonly historyMode?: IntegrationHistoryMode;
  readonly sinceDate?: string;
  readonly untilDate?: string;
  readonly selectedDatasets?: readonly string[];
  readonly continuationCursor?: string | null;
  readonly resumeFromCheckpoint?: boolean;
}

export interface IntegrationSyncResponse {
  readonly syncJobId: string;
  readonly connectionId: string;
  readonly workspaceId: string;
  readonly provider: string;
  readonly connectorId?: string;
  readonly mode: IntegrationSyncMode;
  readonly state: IntegrationSyncJobState;
  readonly executionMode: ProviderExecutionMode;
  readonly completeness: IntegrationSyncCompleteness;
  readonly recordsAcquired: number | null;
  readonly idempotentReplay: boolean;
  readonly requestedAt: string;
  readonly nextAction: string;
  readonly counts?: IntegrationSyncJobCounts;
  readonly attemptCount?: number;
  readonly startedAt?: string | null;
  readonly finishedAt?: string | null;
  readonly errorCode?: string | null;
  readonly syncOutcome?: ConnectorSyncOutcome;
  readonly cursorWatermark?: string | null;
  readonly continuationCursor?: string | null;
  readonly truncationReason?: string | null;
  readonly dateCoverage?: IntegrationSyncDateCoverage;
}

export interface ConnectorSyncDispatchOutcome {
  readonly connectorId: string;
  readonly state: Extract<
    IntegrationSyncJobState,
    'COMPLETED' | 'PARTIAL' | 'RUNNING' | 'FAILED' | 'RETRY_SCHEDULED' | 'REAUTHORIZATION_REQUIRED'
  >;
  readonly recordsAcquired: number | null;
  readonly nextAction: string;
  readonly counts?: IntegrationSyncJobCounts;
  readonly completeness?: IntegrationSyncCompleteness;
  readonly credentialVersion?: number | null;
  readonly errorCode?: string | null;
  readonly nextRetryAt?: string | null;
  readonly syncOutcome?: ConnectorSyncOutcome;
  readonly cursorWatermark?: string | null;
  readonly continuationCursor?: string | null;
  readonly truncated?: boolean;
  readonly truncationReason?: string | null;
  readonly dateCoverage?: IntegrationSyncDateCoverage;
}

export interface ConnectorSyncDispatchRequest {
  readonly mode: IntegrationSyncMode;
  readonly executionMode: IntegrationSyncExecutionMode;
  readonly expectedConnectorId?: string;
  readonly syncWindowDays?: number;
  readonly historyMode?: IntegrationHistoryMode;
  readonly sinceDate?: string;
  readonly untilDate?: string;
  readonly selectedDatasets?: readonly string[];
  readonly continuationCursor?: string | null;
  readonly resumeFromCheckpoint?: boolean;
}

/** Dispatches generic `/v1/integrations/connections/:connectionId/sync` triggers to concrete connectors. */
export interface ConnectorSyncHandler {
  readonly connectorId: string;
  canHandle(ctx: AuthContext, connection: SourceConnection): Promise<boolean> | boolean;
  execute(
    ctx: AuthContext,
    connection: SourceConnection,
    request: ConnectorSyncDispatchRequest,
  ): Promise<ConnectorSyncDispatchOutcome>;
}

export interface ConnectorSyncDispatcherPort {
  canHandle?(ctx: AuthContext, connection: SourceConnection): Promise<boolean>;
  resolveConnectorId?(ctx: AuthContext, connection: SourceConnection): Promise<string | null>;
  dispatch(
    ctx: AuthContext,
    connection: SourceConnection,
    request: ConnectorSyncDispatchRequest,
  ): Promise<ConnectorSyncDispatchOutcome | null>;
}

export interface CreateIntegrationSyncJobInput {
  readonly workspaceId: string;
  readonly connectionId: string;
  readonly provider: string;
  readonly connectorId?: string | null;
  readonly mode: IntegrationSyncMode;
  readonly executionMode: IntegrationSyncExecutionMode;
  readonly idempotencyKey?: string | null;
  readonly requestFingerprint: string;
  readonly requestedBy: string;
  readonly nextAction?: string;
}

export interface CreateOrReplaySyncJobResult {
  readonly job: IntegrationSyncJobRecord;
  readonly replay: boolean;
}

export interface ClaimedSyncJobLease {
  readonly job: IntegrationSyncJobRecord;
  readonly leaseToken: string;
  readonly leaseOwner: string;
  readonly leaseUntil: string;
}

export interface CompleteIntegrationSyncJobInput {
  readonly state: Extract<IntegrationSyncJobState, 'COMPLETED' | 'PARTIAL'>;
  readonly connectorId?: string | null;
  readonly credentialVersion?: number | null;
  readonly counts: IntegrationSyncJobCounts;
  readonly completeness?: IntegrationSyncCompleteness;
  readonly errorCode?: string | null;
  readonly nextAction: string;
  readonly continuationCursor?: string | null;
  readonly truncationReason?: string | null;
  readonly dateCoverage?: IntegrationSyncDateCoverage | null;
}

export interface FailIntegrationSyncJobInput {
  readonly state: Extract<IntegrationSyncJobState, 'FAILED' | 'RETRY_SCHEDULED' | 'REAUTHORIZATION_REQUIRED'>;
  readonly connectorId?: string | null;
  readonly credentialVersion?: number | null;
  readonly counts?: IntegrationSyncJobCounts;
  readonly completeness?: IntegrationSyncCompleteness;
  readonly errorCode: string;
  readonly nextRetryAt?: string | null;
  readonly nextAction: string;
}

export interface IntegrationSyncJobStorePort {
  createOrReplayJob(input: CreateIntegrationSyncJobInput): Promise<CreateOrReplaySyncJobResult>;
  claimLease(workspaceId: string, jobId: string, workerOwner: string, ttlMs: number): Promise<ClaimedSyncJobLease | null>;
  renewLease?(workspaceId: string, jobId: string, leaseToken: string, ttlMs: number): Promise<string | null>;
  completeJob(workspaceId: string, jobId: string, leaseToken: string, outcome: CompleteIntegrationSyncJobInput): Promise<IntegrationSyncJobRecord>;
  failJob(workspaceId: string, jobId: string, leaseToken: string, failure: FailIntegrationSyncJobInput): Promise<IntegrationSyncJobRecord>;
  recoverExpiredLeases(now?: Date): Promise<readonly IntegrationSyncJobRecord[]>;
  listConnectionJobs(workspaceId: string, connectionId: string, limit?: number): Promise<IntegrationSyncJobListResponse>;
  getJob(workspaceId: string, jobId: string): Promise<IntegrationSyncJobRecord | null>;
}

export type IntegrationSyncErrorCode =
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'INPUT_INVALID'
  | 'PROVIDER_EXECUTION_DISABLED'
  | 'CONNECTION_NOT_FOUND'
  | 'REAUTHORIZATION_REQUIRED'
  | 'IDEMPOTENCY_CONFLICT'
  | 'SYNC_JOB_NOT_FOUND'
  | 'SYNC_LEASE_CONFLICT'
  | 'SOURCE_INTEGRATION_DISABLED'
  | 'SYNC_NOT_SUPPORTED'
  | 'SYNC_UNAVAILABLE';

export class IntegrationSyncError extends Error {
  constructor(readonly code: IntegrationSyncErrorCode, readonly status: number, message?: string) {
    super(message ?? code);
    this.name = 'IntegrationSyncError';
  }
}

interface InMemoryJobRow {
  record: IntegrationSyncJobRecord;
  leaseOwner: string | null;
  leaseToken: string | null;
  leaseUntilMs: number | null;
}

const DEFAULT_QUEUED_NEXT_ACTION = 'Phiên đồng bộ đã được xếp hàng và sẵn sàng thực thi.';
const LEASE_EXPIRED_NEXT_ACTION = 'Phiên đồng bộ trước đó đã hết hạn lease; sẵn sàng thử lại.';
const SUCCESS_STATES: ReadonlySet<IntegrationSyncJobState> = new Set(['COMPLETED', 'PARTIAL']);
const FAILURE_STATES: ReadonlySet<IntegrationSyncJobState> = new Set(['FAILED', 'RETRY_SCHEDULED', 'REAUTHORIZATION_REQUIRED']);

const freezeCounts = (counts: IntegrationSyncJobCounts): IntegrationSyncJobCounts => Object.freeze({ ...counts });
const freezeJob = (record: IntegrationSyncJobRecord): IntegrationSyncJobRecord =>
  Object.freeze({ ...record, counts: freezeCounts(record.counts) });

/**
 * In-memory IntegrationSyncJobStorePort for unit tests and in-memory dev mode ONLY.
 * Mirrors PgIntegrationSyncJobStore idempotency, running-job reuse, lease fencing, and crash recovery.
 */
export class InMemoryIntegrationSyncJobStore implements IntegrationSyncJobStorePort {
  private readonly rows = new Map<string, InMemoryJobRow>();

  constructor(private readonly now: () => Date = () => new Date()) {}

  async createOrReplayJob(input: CreateIntegrationSyncJobInput): Promise<CreateOrReplaySyncJobResult> {
    const nowMs = this.now().getTime();
    const nowIso = new Date(nowMs).toISOString();
    const idempotencyKey = input.idempotencyKey ?? null;

    if (idempotencyKey !== null) {
      for (const { record } of this.rows.values()) {
        if (record.workspaceId === input.workspaceId && record.connectionId === input.connectionId && record.idempotencyKey === idempotencyKey) {
          if (record.requestFingerprint !== input.requestFingerprint) {
            throw new IntegrationSyncError('IDEMPOTENCY_CONFLICT', 409, 'Khóa idempotency đã được sử dụng với tham số đồng bộ khác.');
          }
          return { job: freezeJob(record), replay: true };
        }
      }
    }

    for (const entry of this.rows.values()) {
      const { record } = entry;
      if (record.workspaceId === input.workspaceId && record.connectionId === input.connectionId && record.state === 'RUNNING' && entry.leaseUntilMs !== null && entry.leaseUntilMs > nowMs) {
        return { job: freezeJob(record), replay: true };
      }
    }

    const record = freezeJob({
      syncJobId: randomUUID(),
      workspaceId: input.workspaceId,
      connectionId: input.connectionId,
      provider: input.provider,
      connectorId: input.connectorId ?? null,
      mode: input.mode,
      executionMode: input.executionMode,
      idempotencyKey,
      requestFingerprint: input.requestFingerprint,
      state: 'QUEUED',
      attemptCount: 0,
      credentialVersion: null,
      counts: { pagesProcessed: 0, recordsAcquired: null, recordsPersisted: null, newlyAdmitted: null, duplicates: null, failedRecords: 0 },
      completeness: 'UNKNOWN',
      errorCode: null,
      nextAction: input.nextAction ?? DEFAULT_QUEUED_NEXT_ACTION,
      requestedBy: input.requestedBy,
      requestedAt: nowIso,
      startedAt: null,
      finishedAt: null,
      nextRetryAt: null,
      updatedAt: nowIso,
    });
    this.rows.set(record.syncJobId, { record, leaseOwner: null, leaseToken: null, leaseUntilMs: null });
    return { job: record, replay: false };
  }

  async claimLease(workspaceId: string, jobId: string, workerOwner: string, ttlMs: number): Promise<ClaimedSyncJobLease | null> {
    if (!workerOwner || workerOwner.length > 128 || !Number.isSafeInteger(ttlMs) || ttlMs <= 0) {
      throw new IntegrationSyncError('INPUT_INVALID', 400, 'Invalid lease owner or ttlMs');
    }
    const entry = this.rows.get(jobId);
    if (!entry || entry.record.workspaceId !== workspaceId) return null;

    const nowMs = this.now().getTime();
    const { state, nextRetryAt } = entry.record;
    const retryReady = nextRetryAt === null || Date.parse(nextRetryAt) <= nowMs;
    const canClaim =
      state === 'QUEUED' ||
      (state === 'RETRY_SCHEDULED' && retryReady) ||
      (state === 'RUNNING' && (entry.leaseUntilMs === null || entry.leaseUntilMs <= nowMs));
    if (!canClaim) return null;

    const nowIso = new Date(nowMs).toISOString();
    const leaseToken = randomUUID();
    const leaseUntilMs = nowMs + ttlMs;
    const leaseUntil = new Date(leaseUntilMs).toISOString();

    entry.leaseOwner = workerOwner;
    entry.leaseToken = leaseToken;
    entry.leaseUntilMs = leaseUntilMs;
    entry.record = freezeJob({
      ...entry.record,
      state: 'RUNNING',
      attemptCount: entry.record.attemptCount + 1,
      errorCode: null,
      nextRetryAt: null,
      startedAt: entry.record.startedAt ?? nowIso,
      updatedAt: nowIso,
    });
    return { job: entry.record, leaseToken, leaseOwner: workerOwner, leaseUntil };
  }

  async renewLease(workspaceId: string, jobId: string, leaseToken: string, ttlMs: number): Promise<string | null> {
    const entry = this.rows.get(jobId);
    if (!entry || entry.record.workspaceId !== workspaceId || entry.record.state !== 'RUNNING' || entry.leaseToken !== leaseToken) {
      return null;
    }
    if (!Number.isSafeInteger(ttlMs) || ttlMs <= 0) return null;
    const nowMs = this.now().getTime();
    entry.leaseUntilMs = nowMs + ttlMs;
    const leaseUntil = new Date(entry.leaseUntilMs).toISOString();
    entry.record = freezeJob({ ...entry.record, updatedAt: new Date(nowMs).toISOString() });
    return leaseUntil;
  }

  async completeJob(workspaceId: string, jobId: string, leaseToken: string, outcome: CompleteIntegrationSyncJobInput): Promise<IntegrationSyncJobRecord> {
    const entry = this.requireActiveLease(workspaceId, jobId, leaseToken);
    const nowIso = this.now().toISOString();
    entry.leaseOwner = null; entry.leaseToken = null; entry.leaseUntilMs = null;
    entry.record = freezeJob({
      ...entry.record, state: outcome.state,
      connectorId: outcome.connectorId ?? entry.record.connectorId,
      credentialVersion: outcome.credentialVersion !== undefined ? outcome.credentialVersion : entry.record.credentialVersion,
      counts: freezeCounts(outcome.counts), completeness: outcome.completeness ?? 'UNKNOWN',
      errorCode: outcome.errorCode ?? null, nextAction: outcome.nextAction,
      continuationCursor: outcome.continuationCursor !== undefined ? outcome.continuationCursor : entry.record.continuationCursor,
      truncationReason: outcome.truncationReason !== undefined ? outcome.truncationReason : entry.record.truncationReason,
      dateCoverage: outcome.dateCoverage !== undefined ? outcome.dateCoverage : entry.record.dateCoverage,
      finishedAt: nowIso, nextRetryAt: null, updatedAt: nowIso,
    });
    return entry.record;
  }

  async failJob(workspaceId: string, jobId: string, leaseToken: string, failure: FailIntegrationSyncJobInput): Promise<IntegrationSyncJobRecord> {
    const entry = this.requireActiveLease(workspaceId, jobId, leaseToken);
    const nowIso = this.now().toISOString();
    entry.leaseOwner = null;
    entry.leaseToken = null;
    entry.leaseUntilMs = null;
    entry.record = freezeJob({
      ...entry.record,
      state: failure.state,
      connectorId: failure.connectorId ?? entry.record.connectorId,
      credentialVersion: failure.credentialVersion !== undefined ? failure.credentialVersion : entry.record.credentialVersion,
      counts: failure.counts ? freezeCounts(failure.counts) : entry.record.counts,
      completeness: failure.completeness ?? entry.record.completeness,
      errorCode: failure.errorCode,
      nextRetryAt: failure.state === 'RETRY_SCHEDULED' ? (failure.nextRetryAt ?? nowIso) : null,
      nextAction: failure.nextAction,
      finishedAt: failure.state === 'RETRY_SCHEDULED' ? null : nowIso,
      updatedAt: nowIso,
    });
    return entry.record;
  }

  async recoverExpiredLeases(now: Date = this.now()): Promise<readonly IntegrationSyncJobRecord[]> {
    const nowMs = now.getTime();
    const nowIso = now.toISOString();
    const recovered: IntegrationSyncJobRecord[] = [];
    for (const entry of this.rows.values()) {
      if (entry.record.state === 'RUNNING' && entry.leaseUntilMs !== null && entry.leaseUntilMs < nowMs) {
        entry.leaseOwner = null;
        entry.leaseToken = null;
        entry.leaseUntilMs = null;
        entry.record = freezeJob({
          ...entry.record,
          state: 'RETRY_SCHEDULED',
          errorCode: 'LEASE_EXPIRED',
          nextRetryAt: nowIso,
          nextAction: LEASE_EXPIRED_NEXT_ACTION,
          updatedAt: nowIso,
        });
        recovered.push(entry.record);
      }
    }
    return recovered;
  }

  async listConnectionJobs(workspaceId: string, connectionId: string, limit = 20): Promise<IntegrationSyncJobListResponse> {
    const bounded = Math.max(1, Math.min(100, Math.trunc(limit)));
    const matching = [...this.rows.values()]
      .map((entry) => entry.record)
      .filter((job) => job.workspaceId === workspaceId && job.connectionId === connectionId)
      .sort((a, b) => Date.parse(b.requestedAt) - Date.parse(a.requestedAt) || b.syncJobId.localeCompare(a.syncJobId));
    return {
      workspaceId,
      connectionId,
      items: matching.slice(0, bounded),
      latestSuccessful: matching.find((job) => SUCCESS_STATES.has(job.state)) ?? null,
      latestFailed: matching.find((job) => FAILURE_STATES.has(job.state)) ?? null,
    };
  }

  async getJob(workspaceId: string, jobId: string): Promise<IntegrationSyncJobRecord | null> {
    const entry = this.rows.get(jobId);
    return entry && entry.record.workspaceId === workspaceId ? entry.record : null;
  }

  private requireActiveLease(workspaceId: string, jobId: string, leaseToken: string): InMemoryJobRow {
    const entry = this.rows.get(jobId);
    if (!entry || entry.record.workspaceId !== workspaceId || entry.record.state !== 'RUNNING' || entry.leaseToken !== leaseToken) {
      throw new IntegrationSyncError('SYNC_LEASE_CONFLICT', 409, 'Sync job lease is no longer valid');
    }
    return entry;
  }
}

export const INTEGRATION_SYNC_SERVICE = Symbol('INTEGRATION_SYNC_SERVICE');
export const CONNECTOR_SYNC_DISPATCHER = Symbol('CONNECTOR_SYNC_DISPATCHER');
export const INTEGRATION_SYNC_JOB_STORE = Symbol('INTEGRATION_SYNC_JOB_STORE');
