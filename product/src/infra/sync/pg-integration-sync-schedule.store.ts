import {
  CLAIM_HOLD_MAX_SECONDS,
  DEFAULT_MAX_BACKOFF_SECONDS,
  InMemoryIntegrationSyncScheduleStore,
  IntegrationSyncScheduleError,
  MAX_SYNC_INTERVAL_SECONDS,
  MIN_SYNC_INTERVAL_SECONDS,
  REAUTH_PAUSE_REASON,
  computeScheduleBackoffSeconds,
  type IntegrationSyncScheduleRecord,
  type IntegrationSyncScheduleStorePort,
  type RecordSyncScheduleOutcomeInput,
  type UpsertIntegrationSyncScheduleInput,
} from '../../ports/integration-sync-schedule';
import {
  resolvePilotStoreMode,
  type PostgresService,
  type SqlExecutor,
} from '../postgres/postgres.service';

export { InMemoryIntegrationSyncScheduleStore };

const UUID_RE = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu;
const SAFE_ID_RE = /^[^\x00-\x1f\x7f]{1,128}$/u;
const ENTITY_TYPE = 'integration-sync-schedule';

interface IntegrationSyncScheduleRow {
  workspace_id: string;
  connection_id: string;
  connector_id: string;
  interval_seconds: number;
  enabled: boolean;
  paused: boolean;
  pause_reason: string | null;
  next_run_at: Date | string;
  last_run_at: Date | string | null;
  last_job_id: string | null;
  consecutive_failures: number;
  max_backoff_seconds: number;
  managed_actor_id: string;
  created_at: Date | string;
  updated_at: Date | string;
}

const toIso = (v: Date | string): string => (v instanceof Date ? v.toISOString() : new Date(v).toISOString());
const toNullableIso = (v: Date | string | null): string | null => (v === null ? null : toIso(v));

function rowToRecord(r: IntegrationSyncScheduleRow): IntegrationSyncScheduleRecord {
  return Object.freeze({
    workspaceId: r.workspace_id,
    connectionId: r.connection_id,
    connectorId: r.connector_id,
    intervalSeconds: r.interval_seconds,
    enabled: r.enabled,
    paused: r.paused,
    pauseReason: r.pause_reason,
    nextRunAt: toIso(r.next_run_at),
    lastRunAt: toNullableIso(r.last_run_at),
    lastJobId: r.last_job_id,
    consecutiveFailures: r.consecutive_failures,
    maxBackoffSeconds: r.max_backoff_seconds,
    managedActorId: r.managed_actor_id,
    createdAt: toIso(r.created_at),
    updatedAt: toIso(r.updated_at),
  });
}

function sanitizeReason(value: string, maxLength = 256): string {
  const cleaned = value.replace(/[\x00-\x1f\x7f]/g, ' ').trim();
  if (!cleaned) return 'PAUSED';
  return cleaned.length <= maxLength ? cleaned : cleaned.slice(0, maxLength);
}

/**
 * Durable PostgreSQL IntegrationSyncScheduleStorePort (migration 044 / §8).
 * Enforces FOR UPDATE SKIP LOCKED due-schedule claiming, exponential backoff,
 * auto-pause on reauthorization required, and secret-free audit records (I-05).
 */
export class PgIntegrationSyncScheduleStore implements IntegrationSyncScheduleStorePort {
  constructor(
    private readonly db: PostgresService,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async upsertSchedule(input: UpsertIntegrationSyncScheduleInput): Promise<IntegrationSyncScheduleRecord> {
    if (
      !UUID_RE.test(input.connectionId) ||
      !SAFE_ID_RE.test(input.connectorId) ||
      !SAFE_ID_RE.test(input.managedActorId) ||
      !SAFE_ID_RE.test(input.actorId) ||
      !Number.isSafeInteger(input.intervalSeconds) ||
      input.intervalSeconds < MIN_SYNC_INTERVAL_SECONDS ||
      input.intervalSeconds > MAX_SYNC_INTERVAL_SECONDS
    ) {
      throw new IntegrationSyncScheduleError('INPUT_INVALID', 400, 'Invalid sync schedule parameters');
    }
    const maxBackoff = input.maxBackoffSeconds ?? DEFAULT_MAX_BACKOFF_SECONDS;
    if (
      !Number.isSafeInteger(maxBackoff) ||
      maxBackoff < MIN_SYNC_INTERVAL_SECONDS ||
      maxBackoff > MAX_SYNC_INTERVAL_SECONDS
    ) {
      throw new IntegrationSyncScheduleError('INPUT_INVALID', 400, 'maxBackoffSeconds must be between 60 and 86400');
    }
    const nowIso = this.now().toISOString();
    const nextRunIso = input.nextRunAt ?? nowIso;
    const enabled = input.enabled ?? true;

    return this.db.withTransaction(async (tx) => {
      const conn = await tx.query<{ id: string }>(
        'SELECT id FROM source_connection WHERE workspace_id = $1 AND id = $2::uuid FOR SHARE',
        [input.workspaceId, input.connectionId],
      );
      if (!conn.rowCount) {
        throw new IntegrationSyncScheduleError('CONNECTION_NOT_FOUND', 404);
      }

      const existing = await tx.query<{ connection_id: string }>(
        'SELECT connection_id FROM integration_sync_schedule WHERE workspace_id = $1 AND connection_id = $2::uuid FOR UPDATE',
        [input.workspaceId, input.connectionId],
      );
      const existed = Boolean(existing.rows[0]);

      const saved = await tx.query<IntegrationSyncScheduleRow>(
        `INSERT INTO integration_sync_schedule (
            workspace_id, connection_id, connector_id, interval_seconds, enabled,
            paused, pause_reason, next_run_at, consecutive_failures,
            max_backoff_seconds, managed_actor_id, created_at, updated_at
          )
          VALUES ($1, $2::uuid, $3, $4, $5, false, NULL, $6::timestamptz, 0, $7, $8, $9::timestamptz, $9::timestamptz)
          ON CONFLICT (workspace_id, connection_id) DO UPDATE SET
            connector_id = EXCLUDED.connector_id,
            interval_seconds = EXCLUDED.interval_seconds,
            enabled = EXCLUDED.enabled,
            max_backoff_seconds = EXCLUDED.max_backoff_seconds,
            managed_actor_id = EXCLUDED.managed_actor_id,
            next_run_at = CASE WHEN $10::boolean THEN EXCLUDED.next_run_at ELSE integration_sync_schedule.next_run_at END,
            updated_at = EXCLUDED.updated_at
          RETURNING *`,
        [
          input.workspaceId,
          input.connectionId,
          input.connectorId,
          input.intervalSeconds,
          enabled,
          nextRunIso,
          maxBackoff,
          input.managedActorId,
          nowIso,
          input.nextRunAt !== undefined,
        ],
      );
      const record = rowToRecord(saved.rows[0]);
      await this.audit(
        tx,
        record,
        input.actorId,
        existed ? 'integration.sync_schedule.updated' : 'integration.sync_schedule.created',
      );
      return record;
    });
  }

  async getSchedule(workspaceId: string, connectionId: string): Promise<IntegrationSyncScheduleRecord | null> {
    if (!UUID_RE.test(connectionId)) return null;
    const res = await this.db.query<IntegrationSyncScheduleRow>(
      'SELECT * FROM integration_sync_schedule WHERE workspace_id = $1 AND connection_id = $2::uuid',
      [workspaceId, connectionId],
    );
    return res.rows[0] ? rowToRecord(res.rows[0]) : null;
  }

  async listWorkspaceSchedules(workspaceId: string): Promise<readonly IntegrationSyncScheduleRecord[]> {
    const res = await this.db.query<IntegrationSyncScheduleRow>(
      `SELECT * FROM integration_sync_schedule
        WHERE workspace_id = $1
        ORDER BY next_run_at ASC, connection_id ASC`,
      [workspaceId],
    );
    return res.rows.map(rowToRecord);
  }

  async pauseSchedule(
    workspaceId: string,
    connectionId: string,
    reason: string,
    actorId: string,
  ): Promise<IntegrationSyncScheduleRecord | null> {
    if (!UUID_RE.test(connectionId)) return null;
    const nowIso = this.now().toISOString();
    const safeReason = sanitizeReason(reason);
    return this.db.withTransaction(async (tx) => {
      const updated = await tx.query<IntegrationSyncScheduleRow>(
        `UPDATE integration_sync_schedule
            SET paused = true, pause_reason = $3, updated_at = $4::timestamptz
          WHERE workspace_id = $1 AND connection_id = $2::uuid
          RETURNING *`,
        [workspaceId, connectionId, safeReason, nowIso],
      );
      if (!updated.rows[0]) return null;
      const record = rowToRecord(updated.rows[0]);
      await this.audit(tx, record, actorId, 'integration.sync_schedule.paused');
      return record;
    });
  }

  async resumeSchedule(
    workspaceId: string,
    connectionId: string,
    actorId: string,
    nextRunAt?: Date,
  ): Promise<IntegrationSyncScheduleRecord | null> {
    if (!UUID_RE.test(connectionId)) return null;
    const nowDate = this.now();
    const nowIso = nowDate.toISOString();
    const nextRunIso = (nextRunAt ?? nowDate).toISOString();
    return this.db.withTransaction(async (tx) => {
      const updated = await tx.query<IntegrationSyncScheduleRow>(
        `UPDATE integration_sync_schedule
            SET paused = false, pause_reason = NULL, consecutive_failures = 0,
                next_run_at = $3::timestamptz, updated_at = $4::timestamptz
          WHERE workspace_id = $1 AND connection_id = $2::uuid
          RETURNING *`,
        [workspaceId, connectionId, nextRunIso, nowIso],
      );
      if (!updated.rows[0]) return null;
      const record = rowToRecord(updated.rows[0]);
      await this.audit(tx, record, actorId, 'integration.sync_schedule.resumed');
      return record;
    });
  }

  async claimDueSchedules(now: Date, limit: number): Promise<readonly IntegrationSyncScheduleRecord[]> {
    const bounded = Math.max(1, Math.min(100, Math.trunc(limit)));
    const nowIso = now.toISOString();
    const res = await this.db.query<IntegrationSyncScheduleRow>(
      `WITH due AS (
          SELECT workspace_id, connection_id
            FROM integration_sync_schedule
           WHERE enabled = true AND paused = false AND next_run_at <= $1::timestamptz
           ORDER BY next_run_at ASC, connection_id ASC
           LIMIT $2
           FOR UPDATE SKIP LOCKED
        )
        UPDATE integration_sync_schedule s
           SET next_run_at = $1::timestamptz + make_interval(secs => LEAST(s.interval_seconds, $3)),
               updated_at = $1::timestamptz
          FROM due
         WHERE s.workspace_id = due.workspace_id AND s.connection_id = due.connection_id
        RETURNING s.*`,
      [nowIso, bounded, CLAIM_HOLD_MAX_SECONDS],
    );
    return res.rows.map(rowToRecord);
  }

  async recordScheduleOutcome(
    workspaceId: string,
    connectionId: string,
    outcome: RecordSyncScheduleOutcomeInput,
  ): Promise<IntegrationSyncScheduleRecord | null> {
    if (!UUID_RE.test(connectionId)) return null;
    if (outcome.jobId !== null && !UUID_RE.test(outcome.jobId)) {
      throw new IntegrationSyncScheduleError('INPUT_INVALID', 400, 'jobId must be a valid UUID or null');
    }
    const nowDate = outcome.now ?? this.now();
    const nowIso = nowDate.toISOString();

    return this.db.withTransaction(async (tx) => {
      const existingRes = await tx.query<IntegrationSyncScheduleRow>(
        `SELECT * FROM integration_sync_schedule
          WHERE workspace_id = $1 AND connection_id = $2::uuid
          FOR UPDATE`,
        [workspaceId, connectionId],
      );
      const current = existingRes.rows[0];
      if (!current) return null;

      const nextFailures = outcome.succeeded ? 0 : current.consecutive_failures + 1;
      const delaySeconds = outcome.succeeded
        ? current.interval_seconds
        : computeScheduleBackoffSeconds(current.interval_seconds, nextFailures, current.max_backoff_seconds);
      const nextRunIso = new Date(nowDate.getTime() + delaySeconds * 1000).toISOString();
      const paused = outcome.reauthRequired ? true : current.paused;
      const pauseReason = outcome.reauthRequired
        ? sanitizeReason(outcome.pauseReason ?? REAUTH_PAUSE_REASON)
        : current.pause_reason;

      const updated = await tx.query<IntegrationSyncScheduleRow>(
        `UPDATE integration_sync_schedule
            SET paused = $3,
                pause_reason = $4,
                consecutive_failures = $5,
                last_run_at = $6::timestamptz,
                last_job_id = COALESCE($7::uuid, last_job_id),
                next_run_at = $8::timestamptz,
                updated_at = $6::timestamptz
          WHERE workspace_id = $1 AND connection_id = $2::uuid
          RETURNING *`,
        [workspaceId, connectionId, paused, pauseReason, nextFailures, nowIso, outcome.jobId, nextRunIso],
      );
      const record = rowToRecord(updated.rows[0]);
      if (outcome.reauthRequired) {
        await this.audit(tx, record, 'managed-sync-worker', 'integration.sync_schedule.auto_paused');
      }
      return record;
    });
  }

  private async audit(
    tx: SqlExecutor,
    schedule: IntegrationSyncScheduleRecord,
    actor: string,
    eventType: string,
  ): Promise<void> {
    const detail = {
      connectionId: schedule.connectionId,
      connectorId: schedule.connectorId,
      intervalSeconds: schedule.intervalSeconds,
      enabled: schedule.enabled,
      paused: schedule.paused,
      pauseReason: schedule.pauseReason,
      consecutiveFailures: schedule.consecutiveFailures,
      maxBackoffSeconds: schedule.maxBackoffSeconds,
      nextRunAt: schedule.nextRunAt,
    };
    await tx.query(
      `INSERT INTO audit_record (entity_type, entity_id, workspace_id, actor, new_value, event_type)
        VALUES ($1, $2, $3, $4, $5::jsonb, $6)`,
      [ENTITY_TYPE, schedule.connectionId, schedule.workspaceId, actor, JSON.stringify(detail), eventType],
    );
  }
}

function requiresDurableScheduleStore(env: NodeJS.ProcessEnv): { readonly required: boolean; readonly label: string } {
  const deployment = (env.DEPLOYMENT_MODE ?? env.APP_MODE ?? env.NODE_ENV ?? 'local').trim().toLowerCase();
  const providerMode = (env.PROVIDER_EXECUTION_MODE ?? '').trim().toLowerCase();
  const durableDeployment = ['pilot', 'staging', 'stage', 'production', 'prod'].includes(deployment);
  return { required: durableDeployment || providerMode === 'live', label: `${deployment || 'unknown'}/${providerMode || 'default'}` };
}

/** Fail-closed factory for IntegrationSyncScheduleStorePort (§8). */
export function createIntegrationSyncScheduleStore(
  db: PostgresService,
  env: NodeJS.ProcessEnv = process.env,
): IntegrationSyncScheduleStorePort {
  if (resolvePilotStoreMode(env) === 'postgres') {
    return new PgIntegrationSyncScheduleStore(db);
  }
  const check = requiresDurableScheduleStore(env);
  if (check.required) {
    throw new IntegrationSyncScheduleError(
      'SCHEDULE_UNAVAILABLE',
      503,
      `Durable PostgreSQL sync schedule store is required in ${check.label} mode`,
    );
  }
  return new InMemoryIntegrationSyncScheduleStore();
}
