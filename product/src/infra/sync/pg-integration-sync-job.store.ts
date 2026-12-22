import { randomUUID } from 'node:crypto';
import {
  InMemoryIntegrationSyncJobStore,
  IntegrationSyncError,
  type ClaimedSyncJobLease,
  type CompleteIntegrationSyncJobInput,
  type CreateIntegrationSyncJobInput,
  type CreateOrReplaySyncJobResult,
  type FailIntegrationSyncJobInput,
  type IntegrationSyncCompleteness,
  type IntegrationSyncDateCoverage,
  type IntegrationSyncExecutionMode,
  type IntegrationSyncJobListResponse,
  type IntegrationSyncJobRecord,
  type IntegrationSyncJobState,
  type IntegrationSyncJobStorePort,
  type IntegrationSyncMode,
} from '../../ports/integration-sync';
import type { PostgresService, SqlExecutor } from '../postgres/postgres.service';

export { InMemoryIntegrationSyncJobStore };

const UUID_RE = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu;
const ENTITY_TYPE = 'integration-sync-job';
const DEFAULT_QUEUED_NEXT_ACTION = 'Phiên đồng bộ đã được xếp hàng và sẵn sàng thực thi.';
const LEASE_EXPIRED_NEXT_ACTION = 'Phiên đồng bộ trước đó đã hết hạn lease; sẵn sàng thử lại.';

interface IntegrationSyncJobRow {
  id: string;
  workspace_id: string;
  connection_id: string;
  provider: string;
  connector_id: string | null;
  mode: IntegrationSyncMode;
  execution_mode: IntegrationSyncExecutionMode;
  idempotency_key: string | null;
  request_fingerprint: string;
  state: IntegrationSyncJobState;
  attempt_count: number;
  lease_owner: string | null;
  lease_token: string | null;
  lease_until: Date | string | null;
  credential_version: number | null;
  pages_processed: number;
  records_acquired: number | null;
  records_persisted: number | null;
  newly_admitted: number | null;
  duplicates: number | null;
  failed_records: number;
  completeness: IntegrationSyncCompleteness;
  error_code: string | null;
  next_action: string;
  requested_by: string;
  requested_at: Date | string;
  started_at: Date | string | null;
  finished_at: Date | string | null;
  next_retry_at: Date | string | null;
  updated_at: Date | string;
  continuation_cursor?: string | null;
  truncation_reason?: string | null;
  date_coverage_json?: IntegrationSyncDateCoverage | null;
}

const toIso = (v: Date | string): string => (v instanceof Date ? v.toISOString() : new Date(v).toISOString());
const toNullableIso = (v: Date | string | null): string | null => (v === null ? null : toIso(v));

function rowToRecord(r: IntegrationSyncJobRow): IntegrationSyncJobRecord {
  return Object.freeze({
    syncJobId: r.id,
    workspaceId: r.workspace_id,
    connectionId: r.connection_id,
    provider: r.provider,
    connectorId: r.connector_id,
    mode: r.mode,
    executionMode: r.execution_mode,
    idempotencyKey: r.idempotency_key,
    requestFingerprint: r.request_fingerprint,
    state: r.state,
    attemptCount: r.attempt_count,
    credentialVersion: r.credential_version,
    counts: Object.freeze({
      pagesProcessed: r.pages_processed,
      recordsAcquired: r.records_acquired,
      recordsPersisted: r.records_persisted,
      newlyAdmitted: r.newly_admitted,
      duplicates: r.duplicates,
      failedRecords: r.failed_records,
    }),
    completeness: r.completeness,
    errorCode: r.error_code,
    nextAction: r.next_action,
    requestedBy: r.requested_by,
    requestedAt: toIso(r.requested_at),
    startedAt: toNullableIso(r.started_at),
    finishedAt: toNullableIso(r.finished_at),
    nextRetryAt: toNullableIso(r.next_retry_at),
    updatedAt: toIso(r.updated_at),
    ...(r.continuation_cursor !== undefined ? { continuationCursor: r.continuation_cursor } : {}),
    ...(r.truncation_reason !== undefined ? { truncationReason: r.truncation_reason } : {}),
    ...(r.date_coverage_json !== undefined ? { dateCoverage: r.date_coverage_json } : {}),
  });
}

function truncateText(value: string, maxLength: number): string {
  const cleaned = value.replace(/[\x00-\x1f\x7f]/g, ' ').trim();
  if (!cleaned) return 'UNKNOWN';
  return cleaned.length <= maxLength ? cleaned : cleaned.slice(0, maxLength);
}

/**
 * Durable PostgreSQL IntegrationSyncJobStorePort (migration 042 / §6-§7).
 * Enforces transactional idempotency, active RUNNING job reuse, lease-token fencing,
 * crash recovery, and secret-free audit records (I-05).
 */
export class PgIntegrationSyncJobStore implements IntegrationSyncJobStorePort {
  constructor(
    private readonly db: PostgresService,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async createOrReplayJob(input: CreateIntegrationSyncJobInput): Promise<CreateOrReplaySyncJobResult> {
    if (!UUID_RE.test(input.connectionId)) {
      throw new IntegrationSyncError('INPUT_INVALID', 400, 'connectionId must be a valid UUID');
    }
    const nowIso = this.now().toISOString();
    const idempotencyKey = input.idempotencyKey ?? null;

    return this.db.withTransaction(async (tx) => {
      const conn = await tx.query<{ id: string }>(
        'SELECT id FROM source_connection WHERE workspace_id = $1 AND id = $2::uuid FOR UPDATE',
        [input.workspaceId, input.connectionId],
      );
      if (!conn.rowCount) throw new IntegrationSyncError('CONNECTION_NOT_FOUND', 404);

      if (idempotencyKey !== null) {
        const existing = await tx.query<IntegrationSyncJobRow>(
          `SELECT * FROM integration_sync_job
            WHERE workspace_id = $1 AND connection_id = $2::uuid AND idempotency_key = $3 LIMIT 1`,
          [input.workspaceId, input.connectionId, idempotencyKey],
        );
        if (existing.rows[0]) {
          if (existing.rows[0].request_fingerprint !== input.requestFingerprint) {
            throw new IntegrationSyncError('IDEMPOTENCY_CONFLICT', 409, 'Khóa idempotency đã được sử dụng với tham số đồng bộ khác.');
          }
          return { job: rowToRecord(existing.rows[0]), replay: true };
        }
      }

      const running = await tx.query<IntegrationSyncJobRow>(
        `SELECT * FROM integration_sync_job
          WHERE workspace_id = $1 AND connection_id = $2::uuid
            AND state = 'RUNNING' AND lease_until > $3::timestamptz
          ORDER BY requested_at DESC, id DESC LIMIT 1`,
        [input.workspaceId, input.connectionId, nowIso],
      );
      if (running.rows[0]) return { job: rowToRecord(running.rows[0]), replay: true };

      const inserted = await tx.query<IntegrationSyncJobRow>(
        `INSERT INTO integration_sync_job (
            id, workspace_id, connection_id, provider, connector_id, mode, execution_mode,
            idempotency_key, request_fingerprint, state, attempt_count, pages_processed,
            failed_records, completeness, next_action, requested_by, requested_at, updated_at
          )
          VALUES ($1::uuid, $2, $3::uuid, $4, $5, $6, $7, $8, $9, 'QUEUED', 0, 0, 0, 'UNKNOWN', $10, $11, $12::timestamptz, $12::timestamptz)
          RETURNING *`,
        [
          randomUUID(),
          input.workspaceId,
          input.connectionId,
          input.provider,
          input.connectorId ?? null,
          input.mode,
          input.executionMode,
          idempotencyKey,
          input.requestFingerprint,
          truncateText(input.nextAction ?? DEFAULT_QUEUED_NEXT_ACTION, 1024),
          input.requestedBy,
          nowIso,
        ],
      );
      const job = rowToRecord(inserted.rows[0]);
      await this.audit(tx, job, input.requestedBy, 'integration.sync_job.queued');
      return { job, replay: false };
    });
  }

  async claimLease(workspaceId: string, jobId: string, workerOwner: string, ttlMs: number): Promise<ClaimedSyncJobLease | null> {
    if (!UUID_RE.test(jobId)) return null;
    if (!workerOwner || workerOwner.length > 128 || /[\x00-\x1f\x7f]/.test(workerOwner) || !Number.isSafeInteger(ttlMs) || ttlMs <= 0) {
      throw new IntegrationSyncError('INPUT_INVALID', 400, 'Invalid lease owner or ttlMs');
    }
    const nowMs = this.now().getTime();
    const nowIso = new Date(nowMs).toISOString();
    const leaseUntil = new Date(nowMs + ttlMs).toISOString();
    const leaseToken = randomUUID();

    const updated = await this.db.query<IntegrationSyncJobRow>(
      `UPDATE integration_sync_job
          SET state = 'RUNNING', attempt_count = attempt_count + 1,
              lease_owner = $3, lease_token = $4::uuid, lease_until = $6::timestamptz,
              started_at = COALESCE(started_at, $5::timestamptz),
              error_code = NULL, next_retry_at = NULL, updated_at = $5::timestamptz
        WHERE workspace_id = $1 AND id = $2::uuid
          AND (
            state = 'QUEUED'
            OR (state = 'RETRY_SCHEDULED' AND (next_retry_at IS NULL OR next_retry_at <= $5::timestamptz))
            OR (state = 'RUNNING' AND (lease_until IS NULL OR lease_until <= $5::timestamptz))
          )
        RETURNING *`,
      [workspaceId, jobId, workerOwner, leaseToken, nowIso, leaseUntil],
    );
    if (!updated.rows[0]) return null;
    return { job: rowToRecord(updated.rows[0]), leaseToken, leaseOwner: workerOwner, leaseUntil };
  }

  async renewLease(workspaceId: string, jobId: string, leaseToken: string, ttlMs: number): Promise<string | null> {
    if (!UUID_RE.test(jobId) || !UUID_RE.test(leaseToken) || !Number.isSafeInteger(ttlMs) || ttlMs <= 0) {
      return null;
    }
    const nowMs = this.now().getTime();
    const nowIso = new Date(nowMs).toISOString();
    const leaseUntil = new Date(nowMs + ttlMs).toISOString();
    const updated = await this.db.query<{ lease_until: Date | string }>(
      `UPDATE integration_sync_job
          SET lease_until = $4::timestamptz, updated_at = $5::timestamptz
        WHERE workspace_id = $1 AND id = $2::uuid AND state = 'RUNNING' AND lease_token = $3::uuid
        RETURNING lease_until`,
      [workspaceId, jobId, leaseToken, leaseUntil, nowIso],
    );
    return updated.rows[0] ? toIso(updated.rows[0].lease_until) : null;
  }

  async completeJob(workspaceId: string, jobId: string, leaseToken: string, outcome: CompleteIntegrationSyncJobInput): Promise<IntegrationSyncJobRecord> {
    if (!UUID_RE.test(jobId) || !UUID_RE.test(leaseToken)) {
      throw new IntegrationSyncError('SYNC_LEASE_CONFLICT', 409, 'Sync job lease is no longer valid');
    }
    const nowIso = this.now().toISOString();
    return this.db.withTransaction(async (tx) => {
      const updated = await tx.query<IntegrationSyncJobRow>(
        `UPDATE integration_sync_job
            SET state = $4, connector_id = COALESCE($5, connector_id),
                credential_version = COALESCE($6, credential_version),
                pages_processed = $7, records_acquired = $8, records_persisted = $9,
                newly_admitted = $10, duplicates = $11, failed_records = $12,
                completeness = $13, error_code = $14, next_action = $15,
                continuation_cursor = $17, truncation_reason = $18, date_coverage_json = $19::jsonb,
                finished_at = $16::timestamptz, next_retry_at = NULL,
                lease_owner = NULL, lease_token = NULL, lease_until = NULL, updated_at = $16::timestamptz
          WHERE workspace_id = $1 AND id = $2::uuid AND state = 'RUNNING' AND lease_token = $3::uuid
          RETURNING *`,
        [
          workspaceId, jobId, leaseToken, outcome.state, outcome.connectorId ?? null,
          outcome.credentialVersion ?? null, outcome.counts.pagesProcessed,
          outcome.counts.recordsAcquired, outcome.counts.recordsPersisted,
          outcome.counts.newlyAdmitted, outcome.counts.duplicates, outcome.counts.failedRecords,
          outcome.completeness ?? 'UNKNOWN', outcome.errorCode ?? null,
          truncateText(outcome.nextAction, 1024), nowIso,
          outcome.continuationCursor ?? null, outcome.truncationReason ?? null,
          outcome.dateCoverage ? JSON.stringify(outcome.dateCoverage) : null,
        ],
      );
      if (!updated.rows[0]) throw new IntegrationSyncError('SYNC_LEASE_CONFLICT', 409, 'Sync job lease is no longer valid');
      const job = rowToRecord(updated.rows[0]);
      await this.audit(tx, job, job.requestedBy, outcome.state === 'PARTIAL' ? 'integration.sync_job.partial' : 'integration.sync_job.completed');
      return job;
    });
  }

  async failJob(workspaceId: string, jobId: string, leaseToken: string, failure: FailIntegrationSyncJobInput): Promise<IntegrationSyncJobRecord> {
    if (!UUID_RE.test(jobId) || !UUID_RE.test(leaseToken)) {
      throw new IntegrationSyncError('SYNC_LEASE_CONFLICT', 409, 'Sync job lease is no longer valid');
    }
    const nowIso = this.now().toISOString();
    const finishedAt = failure.state === 'RETRY_SCHEDULED' ? null : nowIso;
    const nextRetryAt = failure.state === 'RETRY_SCHEDULED' ? (failure.nextRetryAt ?? nowIso) : null;

    return this.db.withTransaction(async (tx) => {
      const updated = await tx.query<IntegrationSyncJobRow>(
        `UPDATE integration_sync_job
            SET state = $4, connector_id = COALESCE($5, connector_id),
                credential_version = COALESCE($6, credential_version),
                pages_processed = COALESCE($7, pages_processed),
                records_acquired = COALESCE($8, records_acquired),
                records_persisted = COALESCE($9, records_persisted),
                newly_admitted = COALESCE($10, newly_admitted),
                duplicates = COALESCE($11, duplicates),
                failed_records = COALESCE($12, failed_records),
                completeness = COALESCE($13, completeness),
                error_code = $14, next_retry_at = $15::timestamptz, next_action = $16,
                finished_at = $17::timestamptz, lease_owner = NULL, lease_token = NULL,
                lease_until = NULL, updated_at = $18::timestamptz
          WHERE workspace_id = $1 AND id = $2::uuid AND state = 'RUNNING' AND lease_token = $3::uuid
          RETURNING *`,
        [
          workspaceId, jobId, leaseToken, failure.state, failure.connectorId ?? null,
          failure.credentialVersion ?? null,
          failure.counts ? failure.counts.pagesProcessed : null,
          failure.counts ? failure.counts.recordsAcquired : null,
          failure.counts ? failure.counts.recordsPersisted : null,
          failure.counts ? failure.counts.newlyAdmitted : null,
          failure.counts ? failure.counts.duplicates : null,
          failure.counts ? failure.counts.failedRecords : null,
          failure.completeness ?? null, truncateText(failure.errorCode, 128),
          nextRetryAt, truncateText(failure.nextAction, 1024), finishedAt, nowIso,
        ],
      );
      if (!updated.rows[0]) throw new IntegrationSyncError('SYNC_LEASE_CONFLICT', 409, 'Sync job lease is no longer valid');
      const job = rowToRecord(updated.rows[0]);
      const eventType =
        failure.state === 'REAUTHORIZATION_REQUIRED'
          ? 'integration.sync_job.reauthorization_required'
          : failure.state === 'RETRY_SCHEDULED'
            ? 'integration.sync_job.retry_scheduled'
            : 'integration.sync_job.failed';
      await this.audit(tx, job, job.requestedBy, eventType);
      return job;
    });
  }

  async recoverExpiredLeases(now: Date = this.now()): Promise<readonly IntegrationSyncJobRecord[]> {
    const nowIso = now.toISOString();
    return this.db.withTransaction(async (tx) => {
      const updated = await tx.query<IntegrationSyncJobRow>(
        `WITH expired AS (
            SELECT id FROM integration_sync_job
             WHERE state = 'RUNNING' AND lease_until < $1::timestamptz
             FOR UPDATE SKIP LOCKED
          )
          UPDATE integration_sync_job j
             SET state = 'RETRY_SCHEDULED', error_code = 'LEASE_EXPIRED',
                 next_retry_at = $1::timestamptz, next_action = $2,
                 lease_owner = NULL, lease_token = NULL, lease_until = NULL, updated_at = $1::timestamptz
            FROM expired WHERE j.id = expired.id
          RETURNING j.*`,
        [nowIso, LEASE_EXPIRED_NEXT_ACTION],
      );
      const jobs = updated.rows.map(rowToRecord);
      for (const job of jobs) {
        await this.audit(tx, job, 'sync-lease-recovery', 'integration.sync_job.lease_recovered');
      }
      return jobs;
    });
  }

  async listConnectionJobs(workspaceId: string, connectionId: string, limit = 20): Promise<IntegrationSyncJobListResponse> {
    if (!UUID_RE.test(connectionId)) {
      throw new IntegrationSyncError('INPUT_INVALID', 400, 'connectionId must be a valid UUID');
    }
    const bounded = Math.max(1, Math.min(100, Math.trunc(limit)));
    const [itemsRes, latestSuccessRes, latestFailedRes] = await Promise.all([
      this.db.query<IntegrationSyncJobRow>(
        `SELECT * FROM integration_sync_job
          WHERE workspace_id = $1 AND connection_id = $2::uuid
          ORDER BY requested_at DESC, id DESC LIMIT $3`,
        [workspaceId, connectionId, bounded],
      ),
      this.db.query<IntegrationSyncJobRow>(
        `SELECT * FROM integration_sync_job
          WHERE workspace_id = $1 AND connection_id = $2::uuid AND state IN ('COMPLETED', 'PARTIAL')
          ORDER BY requested_at DESC, id DESC LIMIT 1`,
        [workspaceId, connectionId],
      ),
      this.db.query<IntegrationSyncJobRow>(
        `SELECT * FROM integration_sync_job
          WHERE workspace_id = $1 AND connection_id = $2::uuid
            AND state IN ('FAILED', 'RETRY_SCHEDULED', 'REAUTHORIZATION_REQUIRED')
          ORDER BY requested_at DESC, id DESC LIMIT 1`,
        [workspaceId, connectionId],
      ),
    ]);
    return {
      workspaceId,
      connectionId,
      items: itemsRes.rows.map(rowToRecord),
      latestSuccessful: latestSuccessRes.rows[0] ? rowToRecord(latestSuccessRes.rows[0]) : null,
      latestFailed: latestFailedRes.rows[0] ? rowToRecord(latestFailedRes.rows[0]) : null,
    };
  }

  async getJob(workspaceId: string, jobId: string): Promise<IntegrationSyncJobRecord | null> {
    if (!UUID_RE.test(jobId)) return null;
    const result = await this.db.query<IntegrationSyncJobRow>(
      'SELECT * FROM integration_sync_job WHERE workspace_id = $1 AND id = $2::uuid',
      [workspaceId, jobId],
    );
    return result.rows[0] ? rowToRecord(result.rows[0]) : null;
  }

  private async audit(tx: SqlExecutor, job: IntegrationSyncJobRecord, actor: string, eventType: string): Promise<void> {
    const detail = {
      syncJobId: job.syncJobId,
      connectionId: job.connectionId,
      provider: job.provider,
      connectorId: job.connectorId,
      mode: job.mode,
      executionMode: job.executionMode,
      state: job.state,
      attemptCount: job.attemptCount,
      credentialVersion: job.credentialVersion,
      counts: job.counts,
      completeness: job.completeness,
      errorCode: job.errorCode,
    };
    await tx.query(
      `INSERT INTO audit_record (entity_type, entity_id, workspace_id, actor, new_value, event_type)
        VALUES ($1, $2, $3, $4, $5::jsonb, $6)`,
      [ENTITY_TYPE, job.syncJobId, job.workspaceId, actor, JSON.stringify(detail), eventType],
    );
  }
}
