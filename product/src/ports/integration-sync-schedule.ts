/** Durable recurring synchronization schedule & managed worker identity contract (§8). */

const UUID_RE = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu;
const SAFE_ID_RE = /^[^\x00-\x1f\x7f]{1,128}$/u;

export const MIN_SYNC_INTERVAL_SECONDS = 60;
export const MAX_SYNC_INTERVAL_SECONDS = 86_400;
export const DEFAULT_MAX_BACKOFF_SECONDS = 3_600;
export const REAUTH_PAUSE_REASON = 'REAUTHORIZATION_REQUIRED';
export const CLAIM_HOLD_MAX_SECONDS = 300;

/** Narrow per-connection worker identity (§8.2): scoped to one (workspaceId, connectionId) — NEVER blanket admin. */
export interface ManagedWorkerIdentity {
  readonly kind: 'managed-sync-worker';
  readonly workerId: string;
  readonly workspaceId: string;
  readonly connectionId: string;
  readonly managedActorId: string;
  readonly scopedCapabilities: readonly ['sync'];
}

export interface IntegrationSyncScheduleRecord {
  readonly workspaceId: string;
  readonly connectionId: string;
  readonly connectorId: string;
  readonly intervalSeconds: number;
  readonly enabled: boolean;
  readonly paused: boolean;
  readonly pauseReason: string | null;
  readonly nextRunAt: string;
  readonly lastRunAt: string | null;
  readonly lastJobId: string | null;
  readonly consecutiveFailures: number;
  readonly maxBackoffSeconds: number;
  readonly managedActorId: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface UpsertIntegrationSyncScheduleInput {
  readonly workspaceId: string;
  readonly connectionId: string;
  readonly connectorId: string;
  readonly intervalSeconds: number;
  readonly enabled?: boolean;
  readonly maxBackoffSeconds?: number;
  readonly managedActorId: string;
  readonly actorId: string;
  readonly nextRunAt?: string;
}

export interface RecordSyncScheduleOutcomeInput {
  readonly jobId: string | null;
  readonly succeeded: boolean;
  readonly reauthRequired?: boolean;
  readonly pauseReason?: string | null;
  readonly now?: Date;
}

export type IntegrationSyncScheduleErrorCode =
  | 'UNAUTHORIZED' | 'FORBIDDEN' | 'INPUT_INVALID'
  | 'CONNECTION_NOT_FOUND' | 'SCHEDULE_NOT_FOUND'
  | 'REAUTHORIZATION_REQUIRED' | 'SCHEDULE_UNAVAILABLE';

export class IntegrationSyncScheduleError extends Error {
  constructor(readonly code: IntegrationSyncScheduleErrorCode, readonly status: number, message?: string) {
    super(message ?? code);
    this.name = 'IntegrationSyncScheduleError';
  }
}

export interface IntegrationSyncScheduleStorePort {
  upsertSchedule(input: UpsertIntegrationSyncScheduleInput): Promise<IntegrationSyncScheduleRecord>;
  getSchedule(workspaceId: string, connectionId: string): Promise<IntegrationSyncScheduleRecord | null>;
  listWorkspaceSchedules(workspaceId: string): Promise<readonly IntegrationSyncScheduleRecord[]>;
  pauseSchedule(workspaceId: string, connectionId: string, reason: string, actorId: string): Promise<IntegrationSyncScheduleRecord | null>;
  resumeSchedule(workspaceId: string, connectionId: string, actorId: string, nextRunAt?: Date): Promise<IntegrationSyncScheduleRecord | null>;
  claimDueSchedules(now: Date, limit: number): Promise<readonly IntegrationSyncScheduleRecord[]>;
  recordScheduleOutcome(workspaceId: string, connectionId: string, outcome: RecordSyncScheduleOutcomeInput): Promise<IntegrationSyncScheduleRecord | null>;
}

export function createManagedWorkerIdentity(input: {
  readonly workerId: string; readonly workspaceId: string;
  readonly connectionId: string; readonly managedActorId: string;
}): ManagedWorkerIdentity {
  if (!SAFE_ID_RE.test(input.workerId) || !SAFE_ID_RE.test(input.workspaceId) || !UUID_RE.test(input.connectionId) || !SAFE_ID_RE.test(input.managedActorId)) {
    throw new IntegrationSyncScheduleError('INPUT_INVALID', 400, 'Invalid managed worker identity scope');
  }
  return Object.freeze({
    kind: 'managed-sync-worker',
    workerId: input.workerId,
    workspaceId: input.workspaceId,
    connectionId: input.connectionId,
    managedActorId: input.managedActorId,
    scopedCapabilities: Object.freeze(['sync'] as const),
  });
}

export function computeScheduleBackoffSeconds(intervalSeconds: number, consecutiveFailures: number, maxBackoffSeconds: number): number {
  if (consecutiveFailures <= 0) return intervalSeconds;
  return Math.min(intervalSeconds * Math.pow(2, Math.min(consecutiveFailures, 20)), maxBackoffSeconds);
}

const freezeSchedule = (r: IntegrationSyncScheduleRecord): IntegrationSyncScheduleRecord => Object.freeze({ ...r });

/** In-memory IntegrationSyncScheduleStorePort for unit tests and in-memory dev mode ONLY. */
export class InMemoryIntegrationSyncScheduleStore implements IntegrationSyncScheduleStorePort {
  private readonly rows = new Map<string, IntegrationSyncScheduleRecord>();

  constructor(private readonly now: () => Date = () => new Date()) {}

  private key(workspaceId: string, connectionId: string): string { return `${workspaceId}:${connectionId}`; }

  async upsertSchedule(input: UpsertIntegrationSyncScheduleInput): Promise<IntegrationSyncScheduleRecord> {
    if (
      !UUID_RE.test(input.connectionId) || !SAFE_ID_RE.test(input.connectorId) || !SAFE_ID_RE.test(input.managedActorId) ||
      !Number.isSafeInteger(input.intervalSeconds) || input.intervalSeconds < MIN_SYNC_INTERVAL_SECONDS || input.intervalSeconds > MAX_SYNC_INTERVAL_SECONDS
    ) throw new IntegrationSyncScheduleError('INPUT_INVALID', 400, 'Invalid sync schedule parameters');
    const maxBackoff = input.maxBackoffSeconds ?? DEFAULT_MAX_BACKOFF_SECONDS;
    if (!Number.isSafeInteger(maxBackoff) || maxBackoff < MIN_SYNC_INTERVAL_SECONDS || maxBackoff > MAX_SYNC_INTERVAL_SECONDS) {
      throw new IntegrationSyncScheduleError('INPUT_INVALID', 400, 'maxBackoffSeconds must be between 60 and 86400');
    }
    const nowIso = this.now().toISOString();
    const k = this.key(input.workspaceId, input.connectionId);
    const existing = this.rows.get(k);
    const record = freezeSchedule({
      workspaceId: input.workspaceId, connectionId: input.connectionId, connectorId: input.connectorId,
      intervalSeconds: input.intervalSeconds, enabled: input.enabled ?? existing?.enabled ?? true,
      paused: existing?.paused ?? false, pauseReason: existing?.pauseReason ?? null,
      nextRunAt: input.nextRunAt ?? existing?.nextRunAt ?? nowIso,
      lastRunAt: existing?.lastRunAt ?? null, lastJobId: existing?.lastJobId ?? null,
      consecutiveFailures: existing?.consecutiveFailures ?? 0, maxBackoffSeconds: maxBackoff,
      managedActorId: input.managedActorId, createdAt: existing?.createdAt ?? nowIso, updatedAt: nowIso,
    });
    this.rows.set(k, record);
    return record;
  }

  async getSchedule(workspaceId: string, connectionId: string): Promise<IntegrationSyncScheduleRecord | null> {
    return this.rows.get(this.key(workspaceId, connectionId)) ?? null;
  }

  async listWorkspaceSchedules(workspaceId: string): Promise<readonly IntegrationSyncScheduleRecord[]> {
    return [...this.rows.values()]
      .filter((r) => r.workspaceId === workspaceId)
      .sort((a, b) => Date.parse(a.nextRunAt) - Date.parse(b.nextRunAt) || a.connectionId.localeCompare(b.connectionId));
  }

  async pauseSchedule(workspaceId: string, connectionId: string, reason: string): Promise<IntegrationSyncScheduleRecord | null> {
    const k = this.key(workspaceId, connectionId);
    const existing = this.rows.get(k);
    if (!existing) return null;
    const updated = freezeSchedule({ ...existing, paused: true, pauseReason: reason.trim() || 'PAUSED', updatedAt: this.now().toISOString() });
    this.rows.set(k, updated);
    return updated;
  }

  async resumeSchedule(workspaceId: string, connectionId: string, _actorId: string, nextRunAt?: Date): Promise<IntegrationSyncScheduleRecord | null> {
    const k = this.key(workspaceId, connectionId);
    const existing = this.rows.get(k);
    if (!existing) return null;
    const nowDate = this.now();
    const updated = freezeSchedule({ ...existing, paused: false, pauseReason: null, consecutiveFailures: 0, nextRunAt: (nextRunAt ?? nowDate).toISOString(), updatedAt: nowDate.toISOString() });
    this.rows.set(k, updated);
    return updated;
  }

  async claimDueSchedules(now: Date, limit: number): Promise<readonly IntegrationSyncScheduleRecord[]> {
    const bounded = Math.max(1, Math.min(100, Math.trunc(limit)));
    const nowMs = now.getTime();
    const due = [...this.rows.values()]
      .filter((r) => r.enabled && !r.paused && Date.parse(r.nextRunAt) <= nowMs)
      .sort((a, b) => Date.parse(a.nextRunAt) - Date.parse(b.nextRunAt) || a.connectionId.localeCompare(b.connectionId))
      .slice(0, bounded);
    return due.map((item) => {
      const holdSeconds = Math.min(item.intervalSeconds, CLAIM_HOLD_MAX_SECONDS);
      const updated = freezeSchedule({ ...item, nextRunAt: new Date(nowMs + holdSeconds * 1000).toISOString(), updatedAt: now.toISOString() });
      this.rows.set(this.key(item.workspaceId, item.connectionId), updated);
      return updated;
    });
  }

  async recordScheduleOutcome(workspaceId: string, connectionId: string, outcome: RecordSyncScheduleOutcomeInput): Promise<IntegrationSyncScheduleRecord | null> {
    const k = this.key(workspaceId, connectionId);
    const existing = this.rows.get(k);
    if (!existing) return null;
    const nowDate = outcome.now ?? this.now();
    const nowIso = nowDate.toISOString();
    const nextFailures = outcome.succeeded ? 0 : existing.consecutiveFailures + 1;
    const delaySeconds = outcome.succeeded
      ? existing.intervalSeconds
      : computeScheduleBackoffSeconds(existing.intervalSeconds, nextFailures, existing.maxBackoffSeconds);
    const updated = freezeSchedule({
      ...existing,
      paused: outcome.reauthRequired ? true : existing.paused,
      pauseReason: outcome.reauthRequired ? (outcome.pauseReason ?? REAUTH_PAUSE_REASON) : existing.pauseReason,
      consecutiveFailures: nextFailures,
      lastRunAt: nowIso,
      lastJobId: outcome.jobId ?? existing.lastJobId,
      nextRunAt: new Date(nowDate.getTime() + delaySeconds * 1000).toISOString(),
      updatedAt: nowIso,
    });
    this.rows.set(k, updated);
    return updated;
  }
}

export const INTEGRATION_SYNC_SCHEDULE_STORE = Symbol('INTEGRATION_SYNC_SCHEDULE_STORE');
export const RECURRING_SYNC_WORKER_SERVICE = Symbol('RECURRING_SYNC_WORKER_SERVICE');
